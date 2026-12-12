import React, { useCallback, useContext, useMemo, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View, Platform, Text, Modal, TouchableOpacity } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import type { PointRecordType, LineRecordType, PolygonRecordType } from '../../types';
import MapView, { PMTile, PROVIDER_GOOGLE, UrlTile } from 'react-native-maps';
// @ts-ignore
import ScaleBar from 'react-native-scale-bar';
import { COLOR, TILE_FOLDER } from '../../constants/AppConstants';
import { Button } from '../atoms';
import { Pressable } from '../atoms/Pressable';
import { HomeButtons } from '../organisms/HomeButtons';
import { CurrentMarker } from '../organisms/HomeCurrentMarker';
import { HomeTrackFocusMarker } from '../organisms/HomeTrackFocusMarker';
import { HomeTrackPhotoMarkers } from '../organisms/HomeTrackPhotoMarkers';
import { HomeTrackPhotoModal } from '../organisms/HomeTrackPhotoModal';
import { HomeModalGnssAveraging } from '../organisms/HomeModalGnssAveraging';
import { HomeMeasure } from '../organisms/HomeMeasure';
import { HomeMeasureBanner } from '../organisms/HomeMeasureBanner';
import { HomeViewshedBanner } from '../organisms/HomeViewshedBanner';
import { HomeTerrain3DVistaBanner } from '../organisms/HomeTerrain3DVistaBanner';
import { HomeViewshedPreview } from '../organisms/HomeViewshedPreview';
import { HomeSeaLabels } from '../organisms/HomeSeaLabels';
import { HomePeakLabels } from '../organisms/HomePeakLabels';
import { isPeaksUrl } from '../../utils/peaks/peak2dLabels';
import { Point } from '../organisms/HomePoint';
import { Line } from '../organisms/HomeLine';
import { Polygon } from '../organisms/HomePolygon';
import { DownloadArea } from '../organisms/HomeDownloadArea';
import { HomeZoomButton } from '../organisms/HomeZoomButton';
import { HomeTerrain3D } from '../organisms/HomeTerrain3D';
import { HomeTerrain3DButtons } from '../organisms/HomeTerrain3DButtons';
import { terrain3dVistaStore } from '../../utils/terrain3d/vistaStore';
import { HomeTerrainControl } from '../organisms/HomeTerrainControl';
import { HomeAttributionText } from '../organisms/HomeAttributionText';
import { HomeDrawTools } from '../organisms/HomeDrawTools';

import { HomeCompassRose } from '../organisms/HomeCompassRose';
import { HomeAccountButton } from '../organisms/HomeAccountButton';

import { HomeGPSButton } from '../organisms/HomeGPSButton';
import { MemberMarker } from '../organisms/HomeMemberMarker';
import { SvgView } from '../organisms/HomeSvgView';
import { HomeProjectButtons } from '../organisms/HomeProjectButtons';
import { BottomSheetContent } from '../organisms/BottomSheetContent';
import { Loading } from '../molecules/Loading';
import { useModalYieldingToDialog } from '../molecules/StyledDialog';
import { t } from '../../i18n/config';
import { DEM_MAPTERHORN_MAP_ID } from '../../constants/DemSources';
import { useWindow } from '../../hooks/useWindow';
import { useTerrain3dSupport } from '../../hooks/useTerrain3dSupport';
import { useSelector } from 'react-redux';
import { RootState } from '../../store';
import { getMapGesturesEnabled } from '../../utils/General';
import { withTileSignature } from '../../utils/TileSignature';
import { getPmtileMaximumNativeZ } from '../../utils/pmtileProps';
import { getPmtileKey, getUrlTileKey } from '../../utils/pmtileKey';
import { TileMapType, TileRegionType, PaperOrientationType, PaperSizeType, ScaleType } from '../../types';
import { MapViewContext } from '../../contexts/MapView';
import { DrawingToolsContext } from '../../contexts/DrawingTools';
import { SVGDrawingContext } from '../../contexts/SVGDrawing';
import { PDFExportContext } from '../../contexts/PDFExport';
import { LocationTrackingContext } from '../../contexts/LocationTracking';
import { ProjectContext } from '../../contexts/Project';
import { TileManagementContext } from '../../contexts/TileManagement';
import { MapMemoContext } from '../../contexts/MapMemo';
import { DataSelectionContext } from '../../contexts/DataSelection';
import { AppStateContext } from '../../contexts/AppState';
import { useBottomSheetNavigation } from '../../contexts/BottomSheetNavigationContext';
import HomeProjectLabel from '../organisms/HomeProjectLabel';
import { HomeMapMemoTools } from '../organisms/HomeMapMemoTools';
import { MapMemoView } from '../organisms/HomeMapMemoView';
import { HomePopup } from '../organisms/HomePopup';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import BottomSheet, { BottomSheetView } from '@gorhom/bottom-sheet';
import { useAnimatedStyle, useSharedValue, interpolate, ReduceMotion } from 'react-native-reanimated';
import { PDFArea } from '../organisms/HomePDFArea';
import { HomePDFButtons } from '../organisms/HomePDFButtons';
import { HomeModalColorPicker } from '../organisms/HomeModalColorPicker';
// import { HomeInfoToolButton } from '../organisms/HomeInfoToolButton';
import { TrackLog } from '../organisms/HomeTrackLog';
import { HomeDownloadButtons } from '../organisms/HomeDownloadButtons';
import { HomeTileMapSelector } from '../organisms/HomeTileMapSelector';
import { useViewportBounds } from '../../hooks/useViewportBounds';
import { HomePoiPopup } from '../organisms/HomePoiPopup';
import { HomeTrackPointPopup } from '../organisms/HomeTrackPointPopup';
import { isPdfTileMap } from '../../utils/pdfTileMap';

interface TileMapsProps {
  tileMaps: TileMapType[];
  isOffline: boolean;
}

// タイル描画を独立コンポーネント化（React.memo）。
// GPS位置の毎秒更新でHomeが再レンダリングされても、tileMaps/isOfflineが
// 変わらなければ再レンダリングされず、Fabric(New Arch)のchild再マウントループ
// （featuresの破壊によりレイヤーが非表示にできなくなる問題）を防ぐ。
const TileMaps = React.memo(({ tileMaps, isOffline }: TileMapsProps) => {
  // 署名付きタイル配信の署名。問い合わせ直しても更新の時期（期限の7日前）までは前の署名を据え置くので
  // （mergeTileSignaturesAction）、署名込みURLが変わるのは取得・更新・失効のときだけで、
  // memoの効果も、keyによる作り直しの頻度も問題にならない。
  // tileMap.url自体は書き換えず描画直前に合成する（保存・共有される地図に署名を残さないため）。
  // 合成したURLはkeyに入れ、署名の取得・失効でネイティブの部品を作り直させる（pmtileKey.ts）
  const tileSignatures = useSelector((state: RootState) => state.tileSignatures);
  const pmtileUrlTemplate = (tileMap: TileMapType) =>
    withTileSignature(tileMap.url, tileSignatures).replace('pmtiles://', '');
  const pmtileStyleURL = (tileMap: TileMapType) =>
    tileMap.styleURL ? withTileSignature(tileMap.styleURL, tileSignatures) : tileMap.styleURL;
  const urlTileTemplate = (tileMap: TileMapType) =>
    isPdfTileMap(tileMap)
      ? 'file://dummy/{z}/{x}/{y}.png'
      : withTileSignature(tileMap.url, tileSignatures);
  return (
    <>
      {tileMaps
        .slice(0)
        .reverse()
        .map((tileMap: TileMapType, mapIndex: number) =>
          // 山名（peaks://）はタイルではないので描かない（HomePeakLabelsがMarkerで重ねる）
          tileMap.visible && !tileMap.isGroup && tileMap.url && !isPeaksUrl(tileMap.url) ? (
            tileMap.url.startsWith('pmtiles://') ||
            tileMap.url.includes('.pmtiles') ||
            tileMap.url.includes('.pbf') ? (
              <PMTile
                key={getPmtileKey(tileMap, pmtileUrlTemplate(tileMap), pmtileStyleURL(tileMap), isOffline)}
                urlTemplate={pmtileUrlTemplate(tileMap)}
                styleURL={pmtileStyleURL(tileMap)}
                flipY={false}
                opacity={1 - tileMap.transparency}
                //tileSize={256} rasterは256、vectorは512で固定
                minimumZ={0}
                maximumZ={22}
                zIndex={mapIndex}
                doubleTileSize={false}
                //offlineで通常のタイルの場合、ダウンロードしたレベルの16にセットする。vectorタイルなら18
                maximumNativeZ={getPmtileMaximumNativeZ(tileMap, isOffline)}
                tileCachePath={`${TILE_FOLDER}/${tileMap.id}`}
                //tileCacheMaxAge={604800}
                offlineMode={isOffline}
                isVector={tileMap.isVector}
              />
            ) : (
              <UrlTile
                key={getUrlTileKey(tileMap, urlTileTemplate(tileMap), isOffline, Platform.OS)}
                urlTemplate={urlTileTemplate(tileMap)}
                flipY={tileMap.flipY}
                opacity={1 - tileMap.transparency}
                tileSize={tileMap.tileSize ? tileMap.tileSize : 256}
                minimumZ={tileMap.minimumZ}
                maximumZ={tileMap.maximumZ}
                zIndex={mapIndex}
                doubleTileSize={tileMap.highResolutionEnabled}
                maximumNativeZ={
                  //offlineで通常のタイルの場合、ダウンロードしたレベルの16にセットする
                  isOffline &&
                  !isPdfTileMap(tileMap) &&
                  tileMap.overzoomThreshold > 16
                    ? 16
                    : tileMap.overzoomThreshold
                }
                tileCachePath={`${TILE_FOLDER}/${tileMap.id}`}
                offlineMode={isOffline}
              />
            )
          ) : null
        )}
    </>
  );
});

export default function HomeScreen() {
  //console.log('render HomeScreen');

  // Local state for direction line visibility
  const [showDirectionLine, setShowDirectionLine] = useState(false);
  const [showMapSelector, setShowMapSelector] = useState(false);

  // TileManagementContext
  const {
    downloadMode,
    tileMaps,
    savedTileSize,
    isDownloading,
    downloadArea,
    savedArea,
    downloadProgress,
    selectedTileMapIds,
    isDownloadPossible,
    pressDownloadTiles,
    pressStopDownloadTiles,
    pressDeleteTiles,
  } = useContext(TileManagementContext);

  //停止確認ダイアログや失敗通知が出ている間は進捗モーダルを引っ込める（iOSのModal二枚制約）
  const downloadModalVisible = useModalYieldingToDialog(isDownloading);

  // 選択した地図のsavedAreaのみ表示
  const filteredSavedArea = useMemo(() => {
    // 「すべての地図」が選択されている場合は全て表示
    if (selectedTileMapIds.length === 0) {
      return savedArea;
    }
    // 選択された地図のsavedAreaのみ表示
    return savedArea.filter((area) => selectedTileMapIds.includes(area.tileMapId));
  }, [savedArea, selectedTileMapIds]);

  // MapMemoContext
  const {
    currentMapMemoTool,
    visibleMapMemoColor,
    colorPickerColor,
    isPencilModeActive,
    setVisibleMapMemoColor,
    selectPenColor,
  } = useContext(MapMemoContext);

  // DataSelectionContext
  const { pointDataSet, lineDataSet, polygonDataSet, selectedRecord, isEditingRecord } =
    useContext(DataSelectionContext);

  // isEditingLayer, isEditingMap from Redux
  const isEditingLayer = useSelector((state: RootState) => state.settings.isEditingLayer);
  const isEditingMap = useSelector((state: RootState) => state.settings.isEditingMap);

  // AppStateContext
  const { isOffline, restored, attribution, isLoading, gotoMaps, gotoHome, bottomSheetRef, onCloseBottomSheet, onSheetIndexChange } =
    useContext(AppStateContext);

  // BottomSheetNavigationContext
  const { setIsBottomSheetOpen, currentRouteName, bottomSheetRef: navSheetRef } = useBottomSheetNavigation();

  // 実際のBottomSheetをAppStateのrefとナビゲーションContextのrefの両方に接続する
  // （ContextのsnapToIndex/closeBottomSheetが実シートに効くようにするため）
  const setBottomSheetRefs = useCallback(
    (instance: BottomSheet | null) => {
      bottomSheetRef.current = instance;
      navSheetRef.current = instance;
    },
    [bottomSheetRef, navSheetRef]
  );

  // SVGDrawingContext
  const { isPencilTouch } = useContext(SVGDrawingContext);

  // MapViewContext
  const {
    mapViewRef,
    mapType,
    gpsState,
    currentLocation,
    isLocationStale,
    azimuth,
    headingUp,
    zoom,
    zoomDecimal,
    onRegionChangeMapView,
    onRegionChangingMapView,
    mapRotateEnabled,
    onDragMapView,
    pressZoomIn,
    pressZoomOut,
    pressCompass,
    pressGPS,
    openGpsSettings,
    panResponder,
    isDrawLineVisible,
    setPoiInfo,
    isTerrainActive,
    toggleTerrain,
  } = useContext(MapViewContext);

  // DrawingToolsContext
  const { featureButton, currentDrawTool, onDragEndPoint } = useContext(DrawingToolsContext);

  // PDFExportContext
  const {
    exportPDFMode,
    pdfArea,
    pdfOrientation,
    pdfPaperSize,
    pdfScale,
    pdfTileMapZoomLevel,
    pressExportPDF,
    pressPDFSettingsOpen,
    pdfProgress,
    cancelExportPDF,
  } = useContext(PDFExportContext);

  // LocationTrackingContext
  const { trackingState, trackMetadata, memberLocations, editPositionMode, editPositionLayer, editPositionRecord } =
    useContext(LocationTrackingContext);

  // ProjectContext
  const { projectName, isSynced, isShowingProjectButtons, isSettingProject, pressProjectLabel } =
    useContext(ProjectContext);
  //console.log(Platform.Version);
  const layers = useSelector((state: RootState) => state.layers);
  const insets = useSafeAreaInsets();
  const { mapRegion, windowHeight, isLandscape, windowWidth } = useWindow();
  // WebGPU非対応端末（Vulkanのない古いAndroid等）では3Dボタンを出さない
  const terrain3dSupported = useTerrain3dSupport();
  // 眺望中か。activeだけを見て、高さ・画角の変更でページ全体が再レンダリングされないようにする
  const vistaActive = useSyncExternalStore(
    terrain3dVistaStore.subscribe,
    () => terrain3dVistaStore.getSnapshot().active
  );
  const { bounds } = useViewportBounds(mapRegion);

  const navigationHeaderHeight = useMemo(
    () => (downloadMode || exportPDFMode ? 56 + insets.top : 0),
    [downloadMode, exportPDFMode, insets.top]
  );

  const scrollEnabled = useMemo(
    () =>
      getMapGesturesEnabled({
        currentMapMemoTool,
        currentDrawTool,
        isPencilModeActive,
        isPencilTouch,
      }),
    [currentDrawTool, currentMapMemoTool, isPencilModeActive, isPencilTouch]
  );

  const styles = StyleSheet.create({
    container: {
      alignItems: 'center',
      flex: 1,
      justifyContent: 'center',
    },
    headerRight: {
      alignItems: 'center',
      flexDirection: 'row',
      justifyContent: 'flex-end',
      marginRight: 10,
    },
    map: {
      ...StyleSheet.absoluteFill,
      minHeight: 1,
      minWidth: 1,
    },
    scaleBar: {
      bottom: 80,
      left: 65,
      position: 'absolute',
    },
    scaleBarLandscape: {
      bottom: 60,
      left: 65,
      position: 'absolute',
    },
  });
  //console.log('Home');
  // 方角線の表示切り替え。コンパスボタンの長押しで呼ばれる。
  // 以前は現在地マーカーのnative onPressを使っていたが、MapViewのPanResponderと
  // タッチ認識が競合してタップを取りこぼすため、確実に反応するボタン操作に変更した。
  const toggleDirectionLine = useCallback(() => {
    setShowDirectionLine((prev) => !prev);
  }, []);

  const headerRightButton = useCallback(() => {
    if (exportPDFMode) {
      return (
        <View style={[styles.headerRight, { marginRight: -10 }]}>
          <Button testID="home-pdf-header-settings" name="cog" onPress={pressPDFSettingsOpen} labelText={t('Home.label.pdfsettings')} />
        </View>
      );
    } else {
      return (
        <View style={styles.headerRight}>
          <View style={{ width: 80, alignItems: 'flex-end' }}>
            <Text testID="home-download-size" style={{ marginHorizontal: 5 }}>{savedTileSize}MB</Text>
          </View>
          {!isDownloading && (
            <Button testID="home-download-delete" name="delete" onPress={pressDeleteTiles} size={18} backgroundColor={COLOR.DARKRED} />
          )}
        </View>
      );
    }
  }, [isDownloading, exportPDFMode, styles.headerRight, pressPDFSettingsOpen, savedTileSize, pressDeleteTiles]);

  const snapPoints = useMemo(() => ['10%', '50%', '100%'], []);
  const animatedIndex = useSharedValue(0);

  //シートの中身に与えられる最大の高さ
  const fullSheetHeight = windowHeight - 20 - insets.top - insets.bottom;

  //シート位置ごとの中身の高さ。Reanimated 4ではuseAnimatedStyleのheightが子のレイアウト制約に
  //ならず（親は縮んでも子はflex:1が効かず中身の高さのまま）、シート内のScrollViewが
  //frame=contentになってスクロールできなくなる。そのためUIスレッドのアニメーションではなく、
  //onChange（スナップ確定）でReactの通常スタイルとして高さを与える。
  //アニメーションはduration:0（瞬間スナップ）なので、追従の遅れは見えない
  const snapContentHeights = useMemo(
    () => [fullSheetHeight / 10, fullSheetHeight / 2, fullSheetHeight],
    [fullSheetHeight]
  );
  const [sheetContentHeight, setSheetContentHeight] = useState(fullSheetHeight);

  const customHandlePadding = useAnimatedStyle(() => {
    return {
      paddingTop: interpolate(animatedIndex.value, [0, 1, 2], [0, 0, insets.top]),
    };
  });

  const customHandle = useCallback(() => {
    return (
      <View
        style={{
          height: 40,
          justifyContent: 'center',
          alignItems: 'center',
          flexDirection: 'row',
        }}
      >
        <View
          style={{
            backgroundColor: COLOR.GRAY4,
            borderRadius: 2.5,
            width: 30,
            height: 4,
            alignSelf: 'center',
          }}
        />
        {/* 編集中だけ隠すと、保存した瞬間に指の位置へこのボタンが現れてそのまま押されてしまう
            （シートが勝手に閉じる原因になっていた）。常に表示し、編集中の誤操作は
            onCloseBottomSheetの確認ダイアログで防ぐ */}
        <Pressable
          testID="sheet-close"
          style={{
            position: 'absolute',
            right: 0,
            top: 0,
            width: 70,
            height: 40,
            justifyContent: 'center',
            alignItems: 'center',
          }}
          onPress={() => onCloseBottomSheet(currentRouteName)}
        >
          <Text style={{ fontSize: 40, color: COLOR.GRAY3, lineHeight: 40 }}>×</Text>
        </Pressable>
      </View>
    );
  }, [onCloseBottomSheet, currentRouteName]);

  // ダウンロードモード用ヘッダー
  const renderDownloadHeader = () => (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        height: 56 + insets.top,
        paddingTop: insets.top,
        backgroundColor: COLOR.MAIN,
        paddingHorizontal: 10,
      }}
    >
      <View style={{ flex: 0, minWidth: 40, justifyContent: 'center' }}>
        <TouchableOpacity testID="home-download-back" style={{ padding: 5 }} onPress={gotoMaps}>
          <MaterialCommunityIcons name="chevron-left" size={28} color={COLOR.BLACK} />
        </TouchableOpacity>
      </View>
      <View style={{ flex: 1, paddingHorizontal: 10 }}>
        <Pressable
          testID="home-download-map-select"
          style={{
            backgroundColor: COLOR.WHITE,
            borderRadius: 5,
            padding: 10,
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
          onPress={() => setShowMapSelector(true)}
        >
          <Text numberOfLines={1} style={{ flex: 1 }}>
            {selectedTileMapIds.length === 0
              ? t('Home.download.allMaps')
              : selectedTileMapIds.length === 1
              ? selectedTileMapIds[0] === DEM_MAPTERHORN_MAP_ID
                ? t('Home.download.demViewshed')
                : tileMaps?.find((m) => m.id === selectedTileMapIds[0])?.name || t('Home.download.allMaps')
              : `${selectedTileMapIds.length} ${t('Home.download.mapsSelected', '個の地図')}`}
          </Text>
          <Text style={{ marginLeft: 8 }}>▼</Text>
        </Pressable>
      </View>
      <View
        style={{
          flex: 0,
          minWidth: 40,
          flexDirection: 'row',
          justifyContent: 'flex-end',
          alignItems: 'center',
        }}
      >
        {headerRightButton()}
      </View>
    </View>
  );

  // PDFエクスポートモード用ヘッダー
  const renderPDFHeader = () => (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        height: 56 + insets.top,
        paddingTop: insets.top,
        backgroundColor: COLOR.MAIN,
      }}
    >
      <View style={{ flex: 1.5, justifyContent: 'center' }}>
        <TouchableOpacity testID="home-pdf-header-back" style={{ padding: 5 }} onPress={() => gotoHome()}>
          <MaterialCommunityIcons name="chevron-left" size={28} color={COLOR.BLACK} />
        </TouchableOpacity>
      </View>
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
        <Text style={{ fontSize: 16 }}>{t('Home.navigation.exportPDF', 'PDF')}</Text>
      </View>
      <View
        style={{
          flex: 1.5,
          flexDirection: 'row',
          justifyContent: 'flex-end',
          alignItems: 'center',
          paddingRight: 10,
        }}
      >
        {headerRightButton()}
      </View>
    </View>
  );

  //console.log('isPencilTouch', isPencilTouch);
  //console.log('isFinger', isMapMemoDrawTool(currentMapMemoTool) && isPencilModeActive && !isPencilTouch);
  //console.log(mapMemoEditingLine.length);
  return !restored ? null : (
    <GestureHandlerRootView style={{ flex: 1 }}>
      {/* Custom Headers */}
      {downloadMode && renderDownloadHeader()}
      {exportPDFMode && !downloadMode && renderPDFHeader()}
      <View style={[styles.container, { flexDirection: isLandscape ? 'row' : 'column' }]}>
        <View
          style={{
            justifyContent: 'center',
            zIndex: 0,
            elevation: 0,
            height: windowHeight - navigationHeaderHeight,
            width: windowWidth,
          }}
        >
          {/************** Member Location ****************** */}
          {isSynced &&
            memberLocations.map((memberLocation) => (
              <MemberMarker key={memberLocation.uid} memberLocation={memberLocation} />
            ))}
          <Loading
            visible={isLoading}
            text={pdfProgress?.text ?? ''}
            onCancel={pdfProgress?.cancelable ? cancelExportPDF : undefined}
          />
          <HomeModalColorPicker
            color={colorPickerColor}
            modalVisible={visibleMapMemoColor}
            withAlpha={true}
            pressSelectColorOK={selectPenColor}
            pressSelectColorCancel={() => setVisibleMapMemoColor(false)}
          />
          {!isTerrainActive && <MapMemoView />}
          <HomePopup />
          {/* 長押しメニューは3Dでも出す（項目はHomePoiPopup側で3D用に出し分ける） */}
          <HomePoiPopup />
          <HomeMeasureBanner />
          <HomeViewshedBanner />
          <HomeTerrain3DVistaBanner />
          {!isTerrainActive && <HomeTrackPointPopup />}
          <HomeTrackPhotoModal />
          <HomeModalGnssAveraging />
          {!isTerrainActive && isDrawLineVisible && <SvgView />}

          {/************** 3D地形ビュー（isTerrainActive時はMapViewと差し替え） ****************** */}
          {isTerrainActive && <HomeTerrain3D />}
          {!isTerrainActive && (
          <MapView
            ref={mapViewRef as React.RefObject<MapView>}
            provider={PROVIDER_GOOGLE}
            style={styles.map}
            initialRegion={mapRegion}
            onRegionChange={onRegionChangingMapView}
            onRegionChangeComplete={onRegionChangeMapView}
            showsUserLocation={false}
            showsMyLocationButton={false}
            showsCompass={false}
            rotateEnabled={mapRotateEnabled && scrollEnabled}
            pitchEnabled={false}
            zoomEnabled={scrollEnabled}
            scrollEnabled={scrollEnabled}
            moveOnMarkerPress={false}
            //@ts-ignore
            mapType={mapType}
            onPanDrag={onDragMapView}
            onPoiClick={(e) => {
              const poi = e.nativeEvent;
              // デバッグ用: POIイベントの内容を確認
              // console.log('POI clicked:', poi);
              setPoiInfo({
                coordinate: poi.coordinate,
                placeId: poi.placeId,
                name: poi.name,
                // positionが含まれていない場合は、座標から画面位置を計算する必要がある
                position: poi.position,
              });
            }}
            {...panResponder.panHandlers}
          >
            {/************** Current Marker ****************** */}
            {(gpsState !== 'off' || trackingState !== 'off') && currentLocation && (
              <CurrentMarker
                currentLocation={currentLocation}
                azimuth={azimuth}
                headingUp={headingUp}
                showDirectionLine={showDirectionLine}
                isStale={isLocationStale}
              />
            )}
            {/************** Track Focus Marker (軌跡サマリー連動) ****************** */}
            <HomeTrackFocusMarker />
            {/************** Track Photos (軌跡上の写真、時刻照合) ****************** */}
            <HomeTrackPhotoMarkers bounds={bounds} />
            {/************** Measure (二点間距離測定) ****************** */}
            <HomeMeasure />
            {/* 表示を正しく更新するには順番とzIndexが重要。
                Android(Google Maps)は宣言順が後の要素を上に描画するため、タイル地図を
                フィーチャ(Point/Line/Polygon)より先に宣言してフィーチャを上に表示する。
                iOSはzIndexで順序付けされるため、この順序でも従来どおり正しく重なる。 */}
            {/************* TILE MAP ******************** */}
            <TileMaps tileMaps={tileMaps} isOffline={isOffline} />
            {/* GEBCO海底地形図の島名・海底地形名（焼き込みではなくMarkerで鮮明に表示） */}
            <HomeSeaLabels tileMaps={tileMaps} bounds={bounds} zoom={zoom} />
            {/* 地図一覧の「山名」（▲＋山名＋標高） */}
            <HomePeakLabels tileMaps={tileMaps} bounds={bounds} zoom={zoom} />
            {/************** Point Line Polygon ****************** */}
            {pointDataSet.map((d) => {
              const layer = layers.find((v) => v.id === d.layerId);
              if (!layer?.visible) return null;

              return (
                <Point
                  key={`${d.layerId}-${d.userId}`}
                  data={d.data as PointRecordType[]}
                  layer={layer}
                  zoom={zoom}
                  zoomDecimal={zoomDecimal}
                  editPositionMode={editPositionMode}
                  editPositionLayer={editPositionLayer}
                  editPositionRecord={editPositionRecord}
                  currentDrawTool={currentDrawTool}
                  selectedRecord={selectedRecord}
                  onDragEndPoint={onDragEndPoint}
                  bounds={bounds}
                />
              );
            })}

            <TrackLog metadata={trackMetadata} />
            {lineDataSet.map((d) => {
              const layer = layers.find((v) => v.id === d.layerId);
              if (!layer?.visible) return null;

              return (
                <Line
                  key={`${d.layerId}-${d.userId}`}
                  data={d.data as LineRecordType[]}
                  layer={layer}
                  zoom={zoom}
                  zIndex={101}
                  selectedRecord={selectedRecord}
                  bounds={bounds}
                  zoomDecimal={zoomDecimal}
                />
              );
            })}
            {polygonDataSet.map((d) => {
              const layer = layers.find((v) => v.id === d.layerId);
              if (!layer?.visible) return null;

              return (
                <Polygon
                  key={`${d.layerId}-${d.userId}`}
                  data={d.data as PolygonRecordType[]}
                  layer={layer}
                  zoom={zoom}
                  zIndex={100}
                  selectedRecord={selectedRecord}
                  bounds={bounds}
                />
              );
            })}
            {/************** Viewshed Preview (可視領域の仮表示) ****************** */}
            <HomeViewshedPreview />
            {/************* download mode ******************** */}
            {downloadMode && (
              <DownloadArea
                //Contextの型はcoordsが配列だが、中身は常に四隅の4点（TileRegionTypeと同じ形）
                downloadArea={downloadArea as TileRegionType}
                savedArea={filteredSavedArea}
                onPress={pressDownloadTiles}
              />
            )}
            {/************* exportPDF mode ******************** */}
            {exportPDFMode && <PDFArea pdfArea={pdfArea} />}
          </MapView>
          )}
          {mapRegion && (
            <View
              style={[
                isLandscape ? styles.scaleBarLandscape : styles.scaleBar,
                { bottom: downloadMode || exportPDFMode ? 40 : 65 + insets.bottom },
              ]}
            >
              <ScaleBar zoom={zoomDecimal - 1} latitude={mapRegion.latitude} left={0} bottom={0} />
            </View>
          )}

          {/* 眺望中は地図のズームを隠し、ズーム（望遠・広角）は眺望のボタン列で行う（Webと同じ） */}
          {!vistaActive && (
            <HomeZoomButton
              zoom={zoom}
              left={10}
              zoomIn={pressZoomIn}
              zoomOut={pressZoomOut}
              showHeader={downloadMode || exportPDFMode}
            />
          )}
          {!(downloadMode || exportPDFMode) && featureButton === 'NONE' && toggleTerrain !== undefined && terrain3dSupported && (
            <HomeTerrainControl
              // GPSボタン（top=190、横向き180）の直下に同じ丸ボタンとして並べる
              top={insets.top + (isLandscape ? 230 : 240)}
              left={9 + insets.left}
              isTerrainActive={isTerrainActive ?? false}
              toggleTerrain={toggleTerrain}
            />
          )}
          {isTerrainActive && (
            <HomeTerrain3DButtons top={insets.top + (isLandscape ? 280 : 290)} left={10 + insets.left} />
          )}

          {!downloadMode && !exportPDFMode && (isShowingProjectButtons || isSettingProject) && <HomeProjectButtons />}
          {projectName === undefined || downloadMode || exportPDFMode ? null : (
            <HomeProjectLabel name={projectName} onPress={pressProjectLabel} />
          )}

          {downloadMode || exportPDFMode ? null : <HomeAccountButton />}

          {!(downloadMode || exportPDFMode) && (
            <HomeCompassRose
              // 3D中は盤面をカメラの方位と連動させる（Nが画面上の北を指す）
              azimuth={azimuth}
              isTerrainActive={!!isTerrainActive}
              headingUp={headingUp}
              onPressCompass={pressCompass}
              onLongPressCompass={toggleDirectionLine}
            />
          )}
          {!(downloadMode || exportPDFMode) && <HomeGPSButton gpsState={gpsState} onPressGPS={pressGPS} onOpenGpsSettings={openGpsSettings} />}
          {<HomeAttributionText bottom={1 + insets.bottom} attribution={attribution} />}
          {/* HomeInfoToolButtonを非表示にする
          {!(downloadMode || exportPDFMode || editPositionMode) && <HomeInfoToolButton />}
          */}
          {!(downloadMode || exportPDFMode || isTerrainActive) && featureButton !== 'NONE' && featureButton !== 'MEMO' && (
            <HomeDrawTools />
          )}
          {!(downloadMode || exportPDFMode || isTerrainActive) && featureButton === 'MEMO' && <HomeMapMemoTools />}
          {!(downloadMode || exportPDFMode || editPositionMode) && <HomeButtons />}
          {downloadMode && (
            <>
              {showMapSelector && (
                <HomeTileMapSelector
                  onConfirm={() => setShowMapSelector(false)}
                  onCancel={() => setShowMapSelector(false)}
                />
              )}
              <HomeDownloadButtons
                isDownloadPossible={isDownloadPossible}
                downloading={isDownloading}
                onPress={pressDownloadTiles}
              />
            </>
          )}
          {exportPDFMode && (
            <HomePDFButtons
              pdfTileMapZoomLevel={pdfTileMapZoomLevel}
              pdfOrientation={pdfOrientation as PaperOrientationType}
              pdfPaperSize={pdfPaperSize as PaperSizeType}
              pdfScale={pdfScale as ScaleType}
              onPress={pressExportPDF}
              pressPDFSettingsOpen={pressPDFSettingsOpen}
            />
          )}
        </View>
      </View>

      <Modal visible={downloadModalVisible} transparent animationType="fade">
        <View
          style={{
            flex: 1,
            backgroundColor: COLOR.SAVING_OVERLAY,
            justifyContent: 'center',
            alignItems: 'center',
          }}
        >
          <View
            style={{
              backgroundColor: COLOR.WHITE,
              borderRadius: 10,
              padding: 30,
              alignItems: 'center',
              minWidth: 200,
            }}
          >
            <Text style={{ fontSize: 18, fontWeight: 'bold', color: COLOR.BLACK }}>
              {t('Home.download.downloading', 'ダウンロード中')}
            </Text>
            <View style={{ marginVertical: 20, alignItems: 'center', minHeight: 80 }}>
              <Text style={{ fontSize: 16, color: COLOR.GRAY3, marginBottom: 8, textAlign: 'center' }}>
                {downloadProgress.substring(0, downloadProgress.lastIndexOf(' '))}
              </Text>
              <Text testID="home-download-progress" style={{ fontSize: 36, fontWeight: 'bold', color: COLOR.BLACK }}>
                {downloadProgress.substring(downloadProgress.lastIndexOf(' ') + 1)}
              </Text>
            </View>
            <Button
              testID="home-download-stop"
              name="pause"
              onPress={pressStopDownloadTiles}
              backgroundColor={COLOR.DARKRED}
              labelText={t('Home.download.stop', '停止')}
            />
          </View>
        </View>
      </Modal>

      <BottomSheet
        ref={setBottomSheetRefs}
        index={-1}
        snapPoints={snapPoints}
        //下スワイプはシートが閉じたあとにonCloseが来るため、確認ダイアログで「いいえ」を
        //選んでも中身が一度アンマウントされて編集内容が失われる。編集中は禁止し、
        //閉じる操作は確認が先に出る×ボタンに任せる
        enablePanDownToClose={!isEditingRecord && !isEditingLayer && !isEditingMap}
        //中身のドラッグでシートを動かさない（高さ変更・閉じるはハンドルで行う）。
        //ライブラリは「シートが最上段に一致したときだけ中身のスクロールを解除」する作りだが、
        //その判定が位置の完全一致（useScrollableのSHEET_STATE.EXTENDED）で、duration:0の
        //瞬間スナップや指のドラッグ後にはズレて解除されず、スクロール不能のまま固着する。
        //falseにするとBottomSheetScrollViewは常時アンロックになり、この問題を迂回できる
        enableContentPanningGesture={false}
        //既定(true)だとiOSではシート全体が「Bottom Sheet」という1つの要素になり、中の一覧やボタンを
        //VoiceOverやE2E（Maestro）から個別に辿れない
        accessible={false}
        animateOnMount={false}
        animatedIndex={animatedIndex}
        onClose={() => onCloseBottomSheet(currentRouteName)}
        onChange={(index) => {
          onSheetIndexChange(index);
          setIsBottomSheetOpen(index >= 0);
          //中身の高さをスナップ位置に合わせる（閉じたときは直前の高さのまま。見えないので問題ない）
          if (index >= 0 && snapContentHeights[index] !== undefined) {
            setSheetContentHeight(snapContentHeights[index]);
          }
        }}
        handleComponent={customHandle}
        enableDynamicSizing={false}
        animationConfigs={{ duration: 0 }}
        overrideReduceMotion={ReduceMotion.Always}
        style={[
          {
            marginLeft: isLandscape ? '50%' : '0%',
            width: isLandscape ? '50%' : '100%',
          },
          customHandlePadding,
        ]}
      >
        <BottomSheetView style={{ flex: 1 }}>
          {/* 高さは必ず数値で与える（未指定だと中身の自然な高さ＝数千pxでレイアウトが確定し、
              シートの位置計算が壊れる）。値はonChangeでスナップ位置に追従する */}
          <View style={{ height: sheetContentHeight, overflow: 'hidden' }}>
            <BottomSheetContent />
          </View>
        </BottomSheetView>
      </BottomSheet>
    </GestureHandlerRootView>
  );
}
