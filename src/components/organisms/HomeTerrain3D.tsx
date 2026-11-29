/**
 * ネイティブ3D地形ビュー。
 *
 * isTerrainActive時にMapViewの代わりに表示され、自作エンジン（src/utils/terrain3d/）で
 * DEM地形＋表示中ラスタタイルを描画する。ジェスチャは
 * 1本指パン / ピンチズーム / 2本指回転 / 2本指縦ドラッグ（チルト）。
 * カメラはジェスチャ終了時にmapRegionへ同期し、2D復帰時に視点が引き継がれる。
 */
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, LayoutChangeEvent, PixelRatio, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Canvas, CanvasRef, RNCanvasContext } from 'react-native-webgpu';
import { useDispatch, useSelector } from 'react-redux';
import { RootState } from '../../store';
import { editSettingsAction } from '../../modules/settings';
import { TileMapType } from '../../types';
import { withTileSignature } from '../../utils/TileSignature';
import { getPmtileMaximumNativeZ } from '../../utils/pmtileProps';
import { isDemProtocolUrl, isReliefUrl, toDemUrl } from '../../utils/terrainShading';
import { isPeaksUrl } from '../../utils/peaks/peak2dLabels';
import { reliefStyleFromUrl } from '../../utils/colorRelief';
import { substituteGoogleBasemaps } from '../../utils/terrain3d/googleBasemapSubstitute';
import { DataOverlaySpec, TerrainScene } from '../../utils/terrain3d/TerrainScene';
import { parseColorToRgba } from '../../utils/terrain3d/colorUtils';
import { MERCATOR_CIRCUMFERENCE } from '../../utils/terrain3d/coords';
import { getColor, getLineWidthAtZoom, getLineWidth, isGnssQualityColored } from '../../utils/Layer';
import { LineRecordType, PointRecordType, PolygonRecordType } from '../../types';
import { splitTrackFixSegments } from '../../utils/Location';
import { HomeTerrain3DPoints } from './HomeTerrain3DPoints';
import { HomeVistaPeakLabels } from './HomeVistaPeakLabels';
import { HomeTerrain3DPeakLabels } from './HomeTerrain3DPeakLabels';
import { createScenePeakProjector } from '../../utils/peaks/peakProjector';
import { HomeTerrain3DTrack } from './HomeTerrain3DTrack';
import { HomeTerrain3DViewshed } from './HomeTerrain3DViewshed';
import { HomeTerrain3DCurrentMarker } from './HomeTerrain3DCurrentMarker';
import { HomeTerrain3DFocusMarker } from './HomeTerrain3DFocusMarker';
import { HomeTerrain3DMeasure } from './HomeTerrain3DMeasure';
import { MeasureContext } from '../../contexts/Measure';
import { HomeTerrain3DPerf } from './HomeTerrain3DPerf';
import { DataSelectionContext } from '../../contexts/DataSelection';
import { AppStateContext } from '../../contexts/AppState';
import { InfoToolContext } from '../../contexts/InfoTool';
import { cameraToRegion, restartCameraFromScene } from '../../utils/terrain3d/coords';
import { shouldLeaveVistaForJump } from '../../utils/terrain3d/externalCameraMove';
import {
  LONG_PRESS_MAX_MOVE_DP,
  LONG_PRESS_MS,
  MAX_PITCH_DEG,
  MAX_TERRAIN_LAYERS,
  REGION_SYNC_THROTTLE_MS,
  REPLAY_ENTER_MS,
  REPLAY_PITCH_DEG,
  VISTA_DURATION_MS,
  VISTA_EYE_HEIGHT_M,
  VISTA_MAX_PITCH_DEG,
} from '../../utils/terrain3d/constants';
import { LayerSpec, Terrain3DCameraState, Terrain3DHandle } from '../../utils/terrain3d/types';
import { deltaToZoom } from '../../utils/Coords';
import { useWindow } from '../../hooks/useWindow';
import { MapViewStableContext } from '../../contexts/MapViewStable';
import { terrain3dHeadingStore } from '../../utils/terrain3d/headingStore';
import { isVistaHeadingFollow, takePendingVista, terrain3dVistaStore } from '../../utils/terrain3d/vistaStore';
import { requestTrackReplayPause } from '../../utils/trackReplayStore';
import { replayEyeDistanceM } from '../../utils/terrain3d/replayCamera';
import { selectTerrain3DPoints } from '../../utils/terrain3d/terrain3dPoints';
import { createInteractionSyncGate, setTerrain3DRegionProvider } from '../../utils/terrain3d/regionSyncStore';
import { getTerrainDevice } from '../../utils/terrain3d/webgpuSupport';
import MapView from 'react-native-maps';
import { MapRef } from 'react-map-gl/maplibre';
import { isPdfTileMap } from '../../utils/pdfTileMap';

/**
 * 開発時の検証: ポイントの緯度経度にGPUで十字を描く。
 *
 * Reactで重ねるドットと、GPUが地形へ貼る十字を見比べるための仕掛け。
 * ずれの原因が「JS側の標高」か「地形テクスチャ」かを切り分けられる。
 * 常時は要らないのでfalse。調査するときだけtrueにする
 */
const DEBUG_POINT_CROSS = false;

/**
 * 開発時の検証: fps・JS時間・GPU待ち・DEMデコード枚数などを画面に重ねる。
 *
 * 実機ではMetroのコンソールを見られない場面が多く、性能や
 * タイル・標高まわりを調べるときだけtrueにする（計測ログ自体は常に出ている）
 */
const DEBUG_PERF_HUD = false;

/** 3Dでドレープ描画するライン・ポリゴンの上限件数（超過分は表示しない） */
const MAX_OVERLAY_FEATURES = 200;
/** ポリゴン塗りの不透明度（2Dの塗りに近い控えめな値） */
const POLYGON_FILL_ALPHA = 0.35;
/** 距離測定の終点を表示中のポイントへスナップする距離[dp]（2DのfindNearestVisiblePointと同じ40px） */
const MEASURE_SNAP_DP = 40;
/** 2Dから眺望で来たとき、足元の標高が取れるまで待つ間隔と上限 */
const VISTA_WAIT_INTERVAL_MS = 200;
const VISTA_WAIT_TIMEOUT_MS = 15000;

/** 表示中tileMapsから3Dで描けるレイヤを抽出する（配列末尾が最下層） */
export const selectTerrainLayers = (
  tileMaps: TileMapType[],
  tileSignatures: RootState['tileSignatures'],
  isOffline: boolean
): LayerSpec[] => {
  // Googleの標準地図・衛星写真（URLなし）は地理院タイルに置き換えて描く
  const drawable = substituteGoogleBasemaps(tileMaps).filter((tileMap) => {
    if (!tileMap.visible || tileMap.isGroup || !tileMap.url) return false;
    const url = tileMap.url;
    // PDF・陰影（hillshade://）は非対応（陰影はライティングで代替）。
    // 段彩（relief://）はJSで生成して貼る。GEBCOスタイルなら地形も海底モードになる。
    // PMTiles・pbf（ベクタ含む）は2Dと同じネイティブラスタライザで描画する
    if (isPdfTileMap(tileMap)) return false;
    if (isDemProtocolUrl(url) && !isReliefUrl(url)) return false;
    // 山名（peaks://）はタイルではない（3Dでは眺望の山名ラベルが代わりになる）
    if (isPeaksUrl(url)) return false;
    return true;
  });
  // tileMapsは先頭ほど上に表示される。上位MAX_TERRAIN_LAYERS枚を採用し、下層から並べる
  return drawable
    .slice(0, MAX_TERRAIN_LAYERS)
    .reverse()
    .map((tileMap) => {
      const isPmtiles =
        tileMap.url.startsWith('pmtiles://') || tileMap.url.includes('.pmtiles') || tileMap.url.includes('.pbf');
      // オーバーズーム開始は2DのPMTile/UrlTile propsと同じ式
      const maximumNativeZ = getPmtileMaximumNativeZ(tileMap, isOffline);
      if (isReliefUrl(tileMap.url)) {
        return {
          id: tileMap.id,
          urlTemplate: toDemUrl(withTileSignature(tileMap.url, tileSignatures)),
          relief: { style: reliefStyleFromUrl(tileMap.url) },
          opacity: 1 - tileMap.transparency,
          minimumZ: tileMap.minimumZ,
          maximumZ: tileMap.maximumZ,
          maximumNativeZ,
          offlineMode: isOffline,
          flipY: tileMap.flipY,
        };
      }
      return {
        id: tileMap.id,
        urlTemplate: withTileSignature(tileMap.url, tileSignatures).replace('pmtiles://', ''),
        isPmtiles,
        isVector: !!tileMap.isVector,
        styleURL: tileMap.styleURL ? withTileSignature(tileMap.styleURL, tileSignatures) : undefined,
        opacity: 1 - tileMap.transparency,
        // 2DのPMTile描画（minimumZ=0/maximumZ=22固定）に合わせ、範囲はアーカイブ任せにする
        minimumZ: isPmtiles ? 0 : tileMap.minimumZ,
        maximumZ: isPmtiles ? 22 : tileMap.maximumZ,
        maximumNativeZ,
        offlineMode: isOffline,
        flipY: isPmtiles ? false : tileMap.flipY,
      };
    });
};

const getVistaActive = () => terrain3dVistaStore.getSnapshot().active;

export const HomeTerrain3D = React.memo(() => {
  const dispatch = useDispatch();
  const { mapRegion, windowHeight, windowWidth } = useWindow();
  // 位置・方位を含むMapViewContextではなく安定値だけのコンテキストを購読する
  // （GPS更新のたびに再レンダリングされると描画ループとジェスチャを阻害するため）
  const stableContext = useContext(MapViewStableContext);
  const { onDragMapView, mapViewRef, setMapLocationInfo } = stableContext;
  // 眺望中はカメラをmapRegionへ保存しないので、mapRegion由来のズームは眺望に入る前の値のまま残る。
  // 線幅（メルカトルm換算）や山名・ラベルの出し分けは眺望のカメラのズームで決める
  // （眺望前のz13〜14のままだと、地上1.7mの視点ではラインが数十m幅の帯になって視界を塞ぐ）
  const vistaActive = useSyncExternalStore(terrain3dVistaStore.subscribe, getVistaActive);
  const [vistaCameraZoom, setVistaCameraZoom] = useState<number | null>(null);
  const zoom = vistaActive && vistaCameraZoom !== null ? vistaCameraZoom : stableContext.zoom;
  const overlayStableContext = useMemo(
    () => (zoom === stableContext.zoom ? stableContext : { ...stableContext, zoom }),
    [stableContext, zoom]
  );
  const { pointDataSet, lineDataSet, polygonDataSet, selectedRecord } = useContext(DataSelectionContext);
  const tileMaps = useSelector((state: RootState) => state.tileMaps);
  const tileSignatures = useSelector((state: RootState) => state.tileSignatures);
  const layers = useSelector((state: RootState) => state.layers);
  const { isOffline } = useContext(AppStateContext);
  const { getInfoOfMap, closeVectorTileInfo, getInfoOfFeatureAt } = useContext(InfoToolContext);
  const { isMeasuring, setMeasureB } = useContext(MeasureContext);
  const sceneRef = useRef<TerrainScene | null>(null);
  // ポイントオーバーレイへ渡す用（初期化は非同期のためrefでは購読開始が間に合わない）
  const [sceneState, setSceneState] = useState<TerrainScene | null>(null);
  const peakProjector = useMemo(
    () => (sceneState === null ? null : createScenePeakProjector(sceneState)),
    [sceneState]
  );
  const canvasRef = useRef<CanvasRef>(null);
  /** getContextはビューのレイアウト確定後でないとサイズが取れない */
  const [canvasLaidOut, setCanvasLaidOut] = useState(false);
  /** デバイスロストからの再初期化トリガー */
  const [deviceGeneration, setDeviceGeneration] = useState(0);
  /** onLayoutで実測したキャンバスのdpサイズ */
  const canvasLayoutRef = useRef({ width: 0, height: 0 });
  const gpuRef = useRef<{ device: GPUDevice; context: RNCanvasContext; format: GPUTextureFormat } | null>(null);
  const rafRef = useRef<number | null>(null);
  const handleRef = useRef<Terrain3DHandle | null>(null);
  const lastSyncRef = useRef(0);
  /** 直近にmapRegionへ同期したカメラ状態（無変化のdispatchを弾く） */
  const lastSyncedCameraRef = useRef<Terrain3DCameraState | null>(null);
  /** animate()が仕掛けた同期タイマー（追従中に何重にも積まない） */
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 間引きで捨てた同期の後追いタイマー（最後の位置を取りこぼさない） */
  const trailingSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** ジェスチャ中に来た同期を指を離すまで持ち越す（操作中のdispatchがジェスチャを止めるため） */
  const interactionSyncGateRef = useRef(createInteractionSyncGate());
  /** context.configure 済みのデバイスとコンテキスト（デバイスロスト後の作り直しで構成し直す） */
  const configuredGpuRef = useRef<{ device: GPUDevice; context: RNCanvasContext } | null>(null);
  // ジェスチャコールバックから最新値を参照するためのref
  const viewportRef = useRef({ width: windowWidth, height: windowHeight });
  viewportRef.current = { width: windowWidth, height: windowHeight };

  const terrainLayers = useMemo(
    () => selectTerrainLayers(tileMaps, tileSignatures, isOffline),
    [tileMaps, tileSignatures, isOffline]
  );
  const layersRef = useRef(terrainLayers);

  // 可視レイヤのライン・ポリゴンをドレープ描画の指定へ変換する
  const dataOverlaySpecs = useMemo(() => {
    const specs: DataOverlaySpec[] = [];
    // 線幅(px)→メルカトルm換算（整数ズーム単位で再計算し、再構築の頻発を避ける）
    const pxToMercator = MERCATOR_CIRCUMFERENCE / (256 * Math.pow(2, zoom));
    let featureCount = 0;
    for (const dataSet of lineDataSet) {
      const layer = layers.find((v) => v.id === dataSet.layerId);
      if (!layer?.visible) continue;
      for (const record of dataSet.data as LineRecordType[]) {
        if (!record.visible || !Array.isArray(record.coords) || record.coords.length < 2) continue;
        if (featureCount >= MAX_OVERLAY_FEATURES) break;
        featureCount++;
        const rgba = parseColorToRgba(getColor(layer, record));
        const widthMeters = Math.max(2, getLineWidthAtZoom(layer, record, zoom)) * pxToMercator;
        specs.push({
          id: `line-${dataSet.layerId}-${record.id}`,
          kind: 'line',
          coords: record.coords,
          color: rgba,
          widthMeters,
        });
        // カラータイプ「測位品質」の軌跡は2Dと同じく外部GNSSのFIX/FLOAT区間を品質色で上に重ねる
        if (isGnssQualityColored(layer)) {
          splitTrackFixSegments(record.coords).forEach((segment, index) => {
            specs.push({
              id: `line-fix-${dataSet.layerId}-${record.id}-${index}`,
              kind: 'line',
              coords: segment.coordinates,
              color: parseColorToRgba(segment.color, rgba),
              widthMeters,
            });
          });
        }
      }
    }
    for (const dataSet of polygonDataSet) {
      const layer = layers.find((v) => v.id === dataSet.layerId);
      if (!layer?.visible) continue;
      for (const record of dataSet.data as PolygonRecordType[]) {
        if (!record.visible || !Array.isArray(record.coords) || record.coords.length < 3) continue;
        if (featureCount >= MAX_OVERLAY_FEATURES) break;
        featureCount++;
        const rgba = parseColorToRgba(getColor(layer, record));
        // 2D(HomePolygon)と同じく、塗りなし設定のレイヤは輪郭線だけを描く
        if (!layer.colorStyle.transparency) {
          specs.push({
            id: `polygon-${dataSet.layerId}-${record.id}`,
            kind: 'polygon',
            coords: record.coords,
            holes: record.holes,
            color: [rgba[0], rgba[1], rgba[2], rgba[3] * POLYGON_FILL_ALPHA],
          });
        }
        // 輪郭線（外周リングを閉じたリボン）
        specs.push({
          id: `polygon-outline-${dataSet.layerId}-${record.id}`,
          kind: 'line',
          coords: [...record.coords, record.coords[0]],
          color: rgba,
          widthMeters: Math.max(2, getLineWidth(layer, record)) * pxToMercator,
        });
      }
    }
    // 開発時の検証用: ポイントと同じ緯度経度にGPUが描く十字を置く。
    // Reactで重ねる赤ドットと、GPUが地形に貼る十字がずれるなら原因はオーバーレイ側、
    // 両方が地図(ラスタ)からずれるならテクスチャ側、と切り分けられる
    if (__DEV__ && DEBUG_POINT_CROSS) {
      const d = 0.00025;
      let n = 0;
      for (const dataSet of pointDataSet) {
        for (const record of dataSet.data as PointRecordType[]) {
          if (!record.visible || record.coords === undefined || n >= 20) continue;
          n++;
          const { latitude: lat, longitude: lon } = record.coords;
          const w = 3 * pxToMercator;
          specs.push({
            id: `dbg-h-${record.id}`,
            kind: 'line',
            coords: [
              { latitude: lat, longitude: lon - d },
              { latitude: lat, longitude: lon },
              { latitude: lat, longitude: lon + d },
            ],
            color: [0, 0, 1, 1],
            widthMeters: w,
          });
          specs.push({
            id: `dbg-v-${record.id}`,
            kind: 'line',
            coords: [
              { latitude: lat - d, longitude: lon },
              { latitude: lat, longitude: lon },
              { latitude: lat + d, longitude: lon },
            ],
            color: [0, 0, 1, 1],
            widthMeters: w,
          });
        }
      }
    }
    return specs;
  }, [lineDataSet, polygonDataSet, pointDataSet, layers, zoom]);
  const dataOverlaySpecsRef = useRef(dataOverlaySpecs);

  // カメラ→mapRegion同期（ジェスチャ終了時・スロットル付き）。
  // dispatchはHomeツリー全体の再レンダリングを起こすため、実質変化がなければ打たない
  // （GPS追従のanimateCameraが位置更新のたびに呼ばれるため、これがないと常時再レンダリングになる）
  const syncRegion = useCallback(
    (force = false) => {
      const scene = sceneRef.current;
      if (scene === null) return;
      // 眺望中のカメラ（水平近い俯角・視線の先の注視点）はmapRegionへ保存しない。
      // 保存すると再読み込みでその位置・ズームの2Dが開く。眺望に入る前の表示範囲を残す
      // （眺望から3Dを抜けるときはgetTerrain3DRegionが立ち位置を渡し、眺望を解けばここが再開する）
      if (scene.isVistaActive) {
        setVistaCameraZoom(Math.floor(scene.controller.getState().zoom));
        return;
      }
      if (interactionSyncGateRef.current.shouldDefer(force, scene.interacting)) return;
      const now = Date.now();
      if (!force && now - lastSyncRef.current < REGION_SYNC_THROTTLE_MS) {
        // 捨てた分は間引き明けに1回だけ同期し直す。後追いが無いと、ズームボタンや慣性の
        // 最終位置がmapRegionへ届かず、2Dへ戻したときに古い位置で開く
        if (trailingSyncTimerRef.current === null) {
          trailingSyncTimerRef.current = setTimeout(() => {
            trailingSyncTimerRef.current = null;
            syncRegionRef.current(false);
          }, REGION_SYNC_THROTTLE_MS - (now - lastSyncRef.current));
        }
        return;
      }
      interactionSyncGateRef.current.markSynced();
      const camera = scene.controller.getState();
      const prev = lastSyncedCameraRef.current;
      if (prev !== null) {
        // 緯度経度の差は画面px換算で見る（ズームが浅いほど大きな移動まで無視してよい）
        const pxPerDeg = (256 * Math.pow(2, camera.zoom)) / 360;
        const movedPx = Math.hypot(camera.longitude - prev.longitude, camera.latitude - prev.latitude) * pxPerDeg;
        if (
          movedPx < 0.5 &&
          Math.abs(camera.zoom - prev.zoom) < 0.001 &&
          Math.abs(camera.heading - prev.heading) < 0.5 &&
          Math.abs(camera.pitch - prev.pitch) < 0.5
        ) {
          return;
        }
      }
      lastSyncRef.current = now;
      lastSyncedCameraRef.current = camera;
      const { width, height } = viewportRef.current;
      dispatch(editSettingsAction({ mapRegion: cameraToRegion(camera, width, height) }));
    },
    [dispatch]
  );
  const syncRegionRef = useRef(syncRegion);
  syncRegionRef.current = syncRegion;

  const initScene = useCallback(
    (device: GPUDevice, context: RNCanvasContext, presentationFormat: GPUTextureFormat) => {
      // デバイスロスト等で作り直す場合に備え、旧シーンとループを確実に破棄する
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      const layout = canvasLayoutRef.current;
      // デバイスロストからの作り直しでは、3Dに入った地点ではなく直前のカメラ位置から再開する
      // （眺望の水平視線は通常の上限まで戻す）
      const prevScene = sceneRef.current;
      const prevCamera =
        prevScene === null ? null : restartCameraFromScene(prevScene.controller.getState(), prevScene.vistaEye);
      const initialRegion =
        prevCamera === null
          ? mapRegion
          : cameraToRegion(prevCamera, viewportRef.current.width, viewportRef.current.height);
      sceneRef.current?.dispose();
      const scene = new TerrainScene({ device, context, presentationFormat }, initialRegion, layout.height);
      scene.setViewportSize(layout.width, layout.height);
      // 慣性やアニメーションの止まった位置をmapRegionへ（間引きは後追いタイマーが補う）
      scene.onCameraSettled = () => syncRegionRef.current(false);
      sceneRef.current = scene;
      setSceneState(scene);
      scene.setLayers(layersRef.current);
      scene.setDataOverlays(dataOverlaySpecsRef.current);
      const loop = (t: number) => {
        scene.frame(t, false);
        rafRef.current = requestAnimationFrame(loop);
      };
      rafRef.current = requestAnimationFrame(loop);

      // MapView互換のカメラ操作面をmapViewRefへ差し込む。
      // これでズームボタン(useMapView)やGPS追従・ヘディングアップ(useLocation)が3Dでも効く
      const animate = (
        target: { center?: { latitude: number; longitude: number }; heading?: number; zoom?: number; pitch?: number },
        duration: number,
        // 眺望中は水平より上も向けるよう、ピッチ上限を広げる
        maxPitchDeg = scene.isVistaActive ? VISTA_MAX_PITCH_DEG : MAX_PITCH_DEG
      ) => {
        // リプレイ追従中は注視点をリプレイが握っている。GPS追従（useLocationの
        // animateCamera）が毎回の位置更新でcenterを書きに来るので、ここで落とす
        if (scene.isReplayActive && target.center !== undefined) {
          const { center, ...rest } = target;
          void center;
          target = rest;
        }
        scene.controller.animateTo(target, duration, performance.now(), maxPitchDeg);
        scene.markDirty();
        // アニメーション完了後にmapRegionへ同期（ズーム表記等の更新）。
        // GPS追従は位置更新のたびにanimateCameraを呼ぶため、未消化のタイマーがあれば積み増さない。
        // ここはスロットルを効かせる（force=false）: 追従中に毎回dispatchすると
        // mapRegionを購読しているHome全体が秒間十数回作り直される
        if (syncTimerRef.current !== null) return;
        syncTimerRef.current = setTimeout(() => {
          syncTimerRef.current = null;
          syncRegionRef.current(false);
        }, duration + 80);
      };
      // 3Dの外からのジャンプ（中心を伴う移動）は、眺望中なら眺望を解いてから動かす（V-L3）。
      // 解かないと次のフレームで注視点が立ち位置から導出し直され、移動が打ち消される
      const leaveVistaForJump = (target: { center?: { latitude: number; longitude: number } }) => {
        if (shouldLeaveVistaForJump(scene.isVistaActive, target)) scene.clearVista(performance.now());
      };
      const handle: Terrain3DHandle = {
        isTerrain3D: true,
        animateCamera: (camera, opts) => animate(camera, opts?.duration ?? 300),
        animateToRegion: (region, duration = 300) => {
          leaveVistaForJump({ center: { latitude: region.latitude, longitude: region.longitude } });
          const targetZoom =
            region.latitudeDelta !== undefined && region.longitudeDelta !== undefined
              ? deltaToZoom(viewportRef.current.width, {
                  latitudeDelta: region.latitudeDelta,
                  longitudeDelta: region.longitudeDelta,
                }).decimalZoom
              : undefined;
          animate({ center: { latitude: region.latitude, longitude: region.longitude }, zoom: targetZoom }, duration);
        },
        getCamera: async () => {
          const state = scene.controller.getState();
          return {
            center: { latitude: state.latitude, longitude: state.longitude },
            heading: state.heading,
            zoom: state.zoom,
            pitch: state.pitch,
          };
        },
        setCamera: (camera) => {
          leaveVistaForJump(camera);
          animate(camera, 0);
        },
        moveToVista: (latitude, longitude, followCurrent = false) => {
          const moved = scene.moveToVista(
            latitude,
            longitude,
            VISTA_EYE_HEIGHT_M,
            performance.now(),
            VISTA_DURATION_MS,
            followCurrent
          );
          // 眺望に入れていればsyncRegionは何もしない（眺望のカメラは保存しない）。
          // 入れなかったときに、寄せた注視点をmapRegionへ反映する
          if (moved) setTimeout(() => syncRegionRef.current(true), VISTA_DURATION_MS + 80);
          return moved;
        },
        projectToScreen: (latitude, longitude) => scene.projectToScreen(latitude, longitude),
        changeVistaFov: (step) => {
          scene.changeVistaFov(step);
        },
        changeVistaHeight: (step) => {
          if (scene.changeVistaHeight(step)) syncRegionRef.current(true);
        },
        clearVista: () => {
          scene.clearVista(performance.now());
          syncRegionRef.current(true);
        },
        startReplay: (start, totalKm) => {
          scene.startReplay(
            start,
            replayEyeDistanceM(totalKm),
            REPLAY_PITCH_DEG,
            REPLAY_ENTER_MS,
            performance.now()
          );
        },
        setReplayTarget: (latitude, longitude, bearingDeg) => scene.setReplayTarget(latitude, longitude, bearingDeg),
        endReplay: () => {
          scene.stopReplay();
          // 追従をやめた位置をmapRegionへ反映する（2Dへ戻したときの視点）
          syncRegionRef.current(true);
        },
        isReplayFollowing: () => scene.isReplayActive,
        // 連打で積み上がるよう、進行中のアニメーションの到達点を基準に足す。
        // 眺望中も符号は変えない（反転するとアイコンと画面の回り方が逆になると指摘があった）
        rotateBy: (deltaDeg) => animate({ heading: scene.controller.targetHeading + deltaDeg }, 250),
        pitchBy: (deltaDeg) => animate({ pitch: scene.controller.targetPitch + deltaDeg }, 250),
        zoomBy: (deltaZoom) => animate({ zoom: scene.controller.targetZoom + deltaZoom }, 200),
      };
      handleRef.current = handle;
      (mapViewRef as React.MutableRefObject<MapView | MapRef | Terrain3DHandle | null>).current = handle;
    },
    // mapRegionは起動時の初期視点としてのみ使う（以後はカメラが真）
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  /**
   * 描画バッファをビューの実サイズ（物理ピクセル）へ合わせる。回転・レイアウト変更のたびに呼ぶ。
   * サイズはonLayoutの実測値を使う（canvas.clientWidthはレイアウト途中で0を返すことがあり、
   * それを信じると描画バッファが1x1に潰れて画面が真っ黒になる）
   */
  const resizeCanvas = useCallback(() => {
    const gpu = gpuRef.current;
    const layout = canvasLayoutRef.current;
    if (gpu === null || layout.width <= 0 || layout.height <= 0) return;
     
    const canvas = gpu.context.canvas as any;
    const width = Math.round(layout.width * PixelRatio.get());
    const height = Math.round(layout.height * PixelRatio.get());
    const configured = configuredGpuRef.current;
    // デバイスロスト後の作り直しは寸法が同じでも新しいデバイスで構成し直す
    // （旧デバイスのサーフェスのまま描くと固まる）
    const sameGpu = configured !== null && configured.device === gpu.device && configured.context === gpu.context;
    if (sameGpu && canvas.width === width && canvas.height === height) return;
    canvas.width = width;
    canvas.height = height;
    gpu.context.configure({ device: gpu.device, format: gpu.format, alphaMode: 'opaque' });
    configuredGpuRef.current = { device: gpu.device, context: gpu.context };
    sceneRef.current?.markDirty();
  }, []);

  const onCanvasLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const { width, height } = e.nativeEvent.layout;
      if (width <= 0 || height <= 0) return;
      canvasLayoutRef.current = { width, height };
      // 投影・逆投影は画面全体ではなくキャンバスの実寸を基準にする
      // （食い違うとドットの位置とタップ位置がずれる）
      sceneRef.current?.setViewportSize(width, height);
      setCanvasLaidOut(true);
      resizeCanvas();
    },
    [resizeCanvas]
  );

  // GPUデバイスとキャンバスコンテキストの初期化（非同期のため、レイアウト確定後）
  useEffect(() => {
    if (!canvasLaidOut) return;
    let cancelled = false;
    (async () => {
      const device = await getTerrainDevice();
      if (cancelled || device === null) return;
      const context = canvasRef.current?.getContext('webgpu') ?? null;
      if (cancelled || context === null) return;
      const format = navigator.gpu.getPreferredCanvasFormat();
      gpuRef.current = { device, context, format };
      resizeCanvas();
      if (cancelled) {
        gpuRef.current = null;
        return;
      }
      // デバイスを失った場合は作り直す（getTerrainDevice側もキャッシュを捨てている）
      device.lost.then(() => {
        if (!cancelled) setDeviceGeneration((n) => n + 1);
      });
      initScene(device, context, format);
    })();
    return () => {
      cancelled = true;
    };
  }, [canvasLaidOut, deviceGeneration, initScene, resizeCanvas]);

  // カメラ方位をコンパス盤面へ通知する（描画フレーム毎・間引き付き）。
  // 外部ストア経由なので、再レンダリングはコンパス盤面だけに閉じる
  useEffect(() => {
    if (sceneState === null) return;
    let lastSent = -999;
    let lastSentMs = 0;
    const emit = (force = false) => {
      const heading = sceneState.controller.getState().heading;
      const now = Date.now();
      const delta = Math.abs(((heading - lastSent + 540) % 360) - 180);
      if (!force && (delta < 1 || now - lastSentMs < 100)) return;
      lastSent = heading;
      lastSentMs = now;
      terrain3dHeadingStore.set(heading);
    };
    emit(true);
    return sceneState.addFrameListener(() => emit());
  }, [sceneState]);

  // 2Dの長押しメニューから眺望を選んで3Dへ来た場合は、その地点の眺望へ移す。
  // 立ち位置の標高は足元のDEMタイルが届くまで取れないので、先に注視点を寄せて待つ
  useEffect(() => {
    if (sceneState === null) return;
    const pending = takePendingVista();
    const handle = handleRef.current;
    if (pending === null || handle === null) return;
    handle.setCamera({ center: { latitude: pending.latitude, longitude: pending.longitude } });
    const startMs = Date.now();
    const timer = setInterval(() => {
      if (
        handle.moveToVista(pending.latitude, pending.longitude, pending.followCurrent) ||
        Date.now() - startMs > VISTA_WAIT_TIMEOUT_MS
      ) {
        clearInterval(timer);
      }
    }, VISTA_WAIT_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [sceneState]);

  // レイヤ構成の変化を反映
  useEffect(() => {
    layersRef.current = terrainLayers;
    sceneRef.current?.setLayers(terrainLayers);
  }, [terrainLayers]);

  // ライン・ポリゴンデータの変化を反映
  useEffect(() => {
    dataOverlaySpecsRef.current = dataOverlaySpecs;
    sceneRef.current?.setDataOverlays(dataOverlaySpecs);
  }, [dataOverlaySpecs]);

  // ビューポートサイズの変化は onLayout（setViewportSize）で反映する。
  // 画面サイズではなくキャンバスの実寸が要るため、ここでは何もしない

  // バックグラウンドで描画ループを停止（電池対策）。
  // 'inactive' は通知センターを開いた等の一時状態（iOSシミュレータではウィンドウが
  // 最前面でない間ずっとこれになる）で、ここで止めると操作しても描画されなくなるため
  // 止めるのは 'background' のときだけにする
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'background') {
        if (rafRef.current === null && sceneRef.current !== null) {
          // 復帰時はサーフェスが作り直されている場合があるので、描画前にサイズを合わせ直す
          resizeCanvas();
          const loop = (t: number) => {
            sceneRef.current?.frame(t, false);
            rafRef.current = requestAnimationFrame(loop);
          };
          sceneRef.current.markDirty();
          rafRef.current = requestAnimationFrame(loop);
        }
      } else if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    });
    return () => sub.remove();
  }, [resizeCanvas]);

  // 破棄
  useEffect(() => {
    // 3Dを抜ける瞬間（toggleTerrain）に、間引きで未同期のカメラ位置も読めるようにする
    const unregisterRegion = setTerrain3DRegionProvider(() => {
      const scene = sceneRef.current;
      if (scene === null) return null;
      const { width, height } = viewportRef.current;
      // 眺望中のカメラ中心は視線の先（z16で約1.8km先）なので、バナーから抜けたときと同じく
      // 立ち位置を中心にした範囲を渡す（V-M8）
      return cameraToRegion(restartCameraFromScene(scene.controller.getState(), scene.vistaEye), width, height);
    });
    return () => {
      unregisterRegion();
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (syncTimerRef.current !== null) clearTimeout(syncTimerRef.current);
      if (trailingSyncTimerRef.current !== null) clearTimeout(trailingSyncTimerRef.current);
      // 自分が差し込んだファサードだけを外す（2D復帰時はMapViewのrefが上書きする）
      const refMut = mapViewRef as React.MutableRefObject<MapView | MapRef | Terrain3DHandle | null>;
      if (refMut.current === handleRef.current) refMut.current = null;
      handleRef.current = null;
      sceneRef.current?.dispose();
      sceneRef.current = null;
      configuredGpuRef.current = null;
      // デバイスは次回の3D表示で再利用するためここでは破棄しない（webgpuSupportが保持）
      gpuRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const infoRef = useRef({ getInfoOfMap, closeVectorTileInfo, getInfoOfFeatureAt });
  infoRef.current = { getInfoOfMap, closeVectorTileInfo, getInfoOfFeatureAt };
  // タップのポイント画面ピック用（ジェスチャコールバックから最新値を参照）
  const pickDataRef = useRef({ pointDataSet, layers, selectedRecord });
  pickDataRef.current = { pointDataSet, layers, selectedRecord };
  // 長押しメニューの表示（ジェスチャのuseMemoを張り替えずに最新のsetterを呼ぶ）
  const longPressRef = useRef(setMapLocationInfo);
  longPressRef.current = setMapLocationInfo;
  // 距離測定中のタップは終点の指定になる（ジェスチャのuseMemoを張り替えずに最新値を見る）
  const measureRef = useRef({ isMeasuring, setMeasureB });
  measureRef.current = { isMeasuring, setMeasureB };

  const gestures = useMemo(() => {
    // 長押し: 2Dと同じ長押しメニュー（HomePoiPopup）をその場に出す。
    // 閾値・キャンセル条件は2D（containers/Home.tsx）に合わせる。
    // タップはmaxDuration(300)なので競合せず、指が動けばpanが勝って自動的に消える
    const longPress = Gesture.LongPress()
      .runOnJS(true)
      .minDuration(LONG_PRESS_MS)
      .maxDistance(LONG_PRESS_MAX_MOVE_DP)
      .onStart((e) => {
        const scene = sceneRef.current;
        if (!scene) return;
        const latlon = scene.unprojectToLatLon(e.x, e.y);
        if (latlon === null) return; // 空を指した
        infoRef.current.closeVectorTileInfo();
        longPressRef.current({
          coordinate: { latitude: latlon.latitude, longitude: latlon.longitude },
          position: { x: e.x, y: e.y },
        });
      });
    // タップ: 地形上の地点へ逆投影し、2Dと同じ経路でベクタタイル情報をポップアップ表示する
    const tap = Gesture.Tap()
      .runOnJS(true)
      .maxDuration(300)
      .onEnd((e, success) => {
        if (!success) return;
        const scene = sceneRef.current;
        if (!scene) return;
        // 地形に当たらなくても（遠方・空）、描かれているドットは選べるようにする
        const latlon = scene.unprojectToLatLon(e.x, e.y);
        const position = latlon === null ? null : [latlon.longitude, latlon.latitude];
        const { pointDataSet: pickPoints, layers: pickLayers, selectedRecord: pickSelected } = pickDataRef.current;
        if (measureRef.current.isMeasuring) {
          // 距離測定中はタップ位置を終点にする（再タップで置換）。情報のポップアップは出さない。
          // 2Dと同じく、近く（40dp以内）に表示中のポイントがあればそこへスナップする
          let snapped: { latitude: number; longitude: number } | null = null;
          let snapDp = MEASURE_SNAP_DP;
          for (const entry of selectTerrain3DPoints(pickPoints, pickLayers, pickSelected)) {
            const screen = scene.projectToScreen(entry.latitude, entry.longitude);
            if (screen === null) continue;
            const d = Math.hypot(screen.x - e.x, screen.y - e.y);
            if (d < snapDp) {
              snapDp = d;
              snapped = { latitude: entry.latitude, longitude: entry.longitude };
            }
          }
          const target = snapped ?? (latlon === null ? null : { latitude: latlon.latitude, longitude: latlon.longitude });
          if (target !== null) measureRef.current.setMeasureB(target);
          return;
        }
        // ポイントは画面上の距離で先にピックする（描画と同じ投影を使うため、
        // 俯瞰時の標高サンプル誤差で緯度経度判定が外れてもドットに確実に当たる）。
        // 対象は表示と同じ選定（上限件数で打ち切った集合）。描いていない点を選ばない
        let pickPosition = position;
        let bestDp = 20;
        for (const entry of selectTerrain3DPoints(pickPoints, pickLayers, pickSelected)) {
          const screen = scene.projectToScreen(entry.latitude, entry.longitude);
          if (screen === null) continue;
          const d = Math.hypot(screen.x - e.x, screen.y - e.y);
          if (d < bestDp) {
            bestDp = d;
            pickPosition = [entry.longitude, entry.latitude];
          }
        }
        if (pickPosition === null) return;
        // 2Dと同じ優先順: レイヤの地物（ポイント/ライン/ポリゴン/軌跡）を先にヒットテストし、
        // 何も見つからなければベクタタイル（PMTiles）の属性ポップアップへ
        // （地形上の位置が無いときはベクタタイルを引かない）
        infoRef.current
          .getInfoOfFeatureAt(pickPosition)
          .then((notFound) => {
            if (notFound && position !== null) return infoRef.current.getInfoOfMap(position, [e.x, e.y]);
          })
          .catch(() => undefined);
      });
    // 操作中はポイントの再投影などを止めるため、開始・終了をシーンへ知らせる
    // （onBegin/onFinalizeは失敗した場合も対で呼ばれるのでカウンタが狂わない）
    const markBegin = () => {
      // 再生中に地図へ触れたら一時停止する。追従だけ止めると進行位置が画面外へ
      // 消えていき、戻す手段がなくなる（動画プレイヤーと同じ挙動にする）
      requestTrackReplayPause();
      sceneRef.current?.beginInteraction();
      // 間引き明けの後追い同期がジェスチャ中に走らないよう、指を離すまで持ち越す
      if (trailingSyncTimerRef.current !== null) {
        clearTimeout(trailingSyncTimerRef.current);
        trailingSyncTimerRef.current = null;
        interactionSyncGateRef.current.markPending();
      }
    };
    const markFinalize = () => {
      const scene = sceneRef.current;
      if (scene === null) return;
      scene.endInteraction();
      if (interactionSyncGateRef.current.takePending(scene.interacting)) syncRegionRef.current(false);
    };
    const pan = Gesture.Pan()
      .runOnJS(true)
      .maxPointers(1)
      .onBegin(markBegin)
      .onFinalize(markFinalize)
      .onStart(() => {
        sceneRef.current?.controller.stopInertia();
        infoRef.current.closeVectorTileInfo();
        onDragMapView();
      })
      .onChange((e) => {
        const scene = sceneRef.current;
        if (!scene) return;
        // 眺望中はその場で見回す（立ち位置は動かさない）
        if (scene.isVistaActive) scene.lookByScreenDelta(e.changeX, e.changeY, isVistaHeadingFollow());
        else {
          scene.controller.panByScreenDelta(e.changeX, e.changeY);
          scene.markDirty();
        }
      })
      .onEnd((e) => {
        const scene = sceneRef.current;
        if (!scene) return;
        // 見回しに慣性は付けない（立ち位置が動かないので流れる意味がなく、視界だけが滑る）
        if (!scene.isVistaActive) scene.controller.startPanInertia(e.velocityX / 1000, e.velocityY / 1000);
        syncRegion(true);
      });
    const pinch = Gesture.Pinch()
      .runOnJS(true)
      .onBegin(markBegin)
      .onFinalize(markFinalize)
      .onStart(() => infoRef.current.closeVectorTileInfo())
      .onChange((e) => {
        const scene = sceneRef.current;
        if (!scene) return;
        // 眺望中は立ち位置を動かさず、画角を変える（双眼鏡のように遠くを大きく見る）
        if (scene.isVistaActive) scene.zoomVistaByScale(e.scaleChange);
        else scene.controller.zoomByScale(e.scaleChange);
        scene.markDirty();
      })
      .onEnd(() => syncRegion(true));
    const rotation = Gesture.Rotation()
      .runOnJS(true)
      .onBegin(markBegin)
      .onFinalize(markFinalize)
      .onChange((e) => {
        const scene = sceneRef.current;
        if (!scene) return;
        // 眺望で方位を端末の向きに合わせている間は、方位をセンサーに任せる
        if (scene.isVistaActive && isVistaHeadingFollow()) return;
        // 2本指を時計回りに回すと地図が反時計回りに回る（2D地図と同じ感覚）
        scene.controller.rotateBy((-e.rotationChange * 180) / Math.PI);
        scene.markDirty();
      })
      .onEnd(() => syncRegion(true));
    const tilt = Gesture.Pan()
      .runOnJS(true)
      .minPointers(2)
      .maxPointers(2)
      .onBegin(markBegin)
      .onFinalize(markFinalize)
      .onChange((e) => {
        const scene = sceneRef.current;
        if (!scene) return;
        // 眺望中は2本指の傾きを使わない（見上げ・見下ろしは1本指の上下ドラッグ。Webの眺望と同じ）。
        // ピンチ中の指の上下のぶれでも発火し、通常3Dのピッチ上限で水平の視線が一気に地面へ向いてしまう
        if (scene.isVistaActive) return;
        // 2本指で上へドラッグ=倒す（maplibreと同じ）
        scene.controller.pitchBy(-e.changeY * 0.3);
        scene.markDirty();
      })
      .onEnd(() => syncRegion(true));
    // タップは移動系ジェスチャとRace構成にする（Simultaneousだとパン中もタップ判定が発火する）
    return Gesture.Race(longPress, tap, Gesture.Simultaneous(pan, pinch, rotation, tilt));
  }, [onDragMapView, syncRegion]);

  return (
    <MapViewStableContext.Provider value={overlayStableContext}>
      <View style={styles.container}>
        {/* GestureDetectorはCanvasへ直接付けるとタッチを受け取れないことがあるため、
          素のViewを挟んでそちらにハンドラを付ける（collapsable=falseでViewを残す） */}
        <GestureDetector gesture={gestures}>
          <View style={styles.gl} collapsable={false} onLayout={onCanvasLayout}>
            <Canvas ref={canvasRef} style={styles.gl} />
          </View>
        </GestureDetector>
        {/* 眺望中の山名。調査データのポイントを隠さないよう、ポイントより奥に置く */}
        <HomeVistaPeakLabels projector={peakProjector} />
        {/* 通常の3Dの山名（地図一覧の「山名」表示中・眺望でないとき） */}
        <HomeTerrain3DPeakLabels scene={sceneState} />
        <HomeTerrain3DPoints scene={sceneState} />
        {/* 軌跡はGPU（シーンのオーバーレイ系統）へ指定を流すだけで、画面出力は持たない */}
        <HomeTerrain3DTrack scene={sceneState} />
        <HomeTerrain3DViewshed scene={sceneState} />
        {/* 軌跡サマリーのカーソル位置（グラフをなぞる・リプレイ中の進行位置） */}
        <HomeTerrain3DFocusMarker scene={sceneState} />
        {/* 距離測定の線（GPU）と端点 */}
        <HomeTerrain3DMeasure scene={sceneState} />
        {/* 現在地はポイントより手前に置く（2DのCURRENT_MARKER_ZINDEXと同じ扱い） */}
        <HomeTerrain3DCurrentMarker scene={sceneState} />
        {DEBUG_PERF_HUD && <HomeTerrain3DPerf />}
      </View>
    </MapViewStableContext.Provider>
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  gl: {
    flex: 1,
  },
});
