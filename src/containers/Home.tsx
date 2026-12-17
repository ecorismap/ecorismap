import React, { useContext, useEffect, useState, useMemo, useCallback, useRef } from 'react';
import {
  AppState as RNAppState,
  AppStateStatus,
  GestureResponderEvent,
  Platform,
  PanResponderInstance,
  PanResponder,
  View,
  ActivityIndicator,
  StyleSheet,
  Text,
} from 'react-native';
import MapView, { Region } from 'react-native-maps';
import {
  FeatureButtonType,
  DrawToolType,
  MapMemoToolGroupType,
  MapMemoToolType,
  LayerType,
  RecordType,
  InfoToolType,
  PoiInfoType,
  MapLocationInfoType,
  TrackPointInfoType,
  LineRecordType,
  TileMapType,
  LocationStateType,
  LocationType,
  ArrowStyleType,
  PenWidthType,
} from '../types';
import Home from '../components/pages/Home';
import { Alert } from '../components/atoms/Alert';
import {
  AddLocationPointConfirmAsync,
  AlertAsync,
  ConfirmAsync,
  waitForModalTransition,
} from '../components/molecules/AlertAsync';
import { dropInactiveExternalLocation, isExternalFixActive } from '../lib/gnss/externalGnssStore';
import { buildHomeDownloadMergeInput, getHomeDownloadFetchModes } from '../utils/homeDownload';
import {
  leaveHomeWithTrackingGuard,
  leaveWithTrackingGuard,
  registerTrackingLeaveHandler,
  stopAndSaveTrack,
  waitUntil,
} from '../utils/trackingLeaveGuard';
import { requestGnssAveragingAsync } from '../hooks/useGnssAveraging';
import { useExternalGnssAutoConnect } from '../hooks/useExternalGnssAutoConnect';
import { useExternalGnssRawLogging } from '../hooks/useExternalGnssStatus';
import { isLocationInUse } from '../lib/gnss/autoReconnect';
import { shallowEqual, useSelector, useDispatch, useStore } from 'react-redux';
import { backupBeforeReplace } from '../utils/backupBeforeReplace';
import { RootState, AppDispatch } from '../store';
import { useTiles } from '../hooks/useTiles';
import { useRecord } from '../hooks/useRecord';
import { Props_Home } from '../routes';
import { useMapView } from '../hooks/useMapView';
import { useLocation } from '../hooks/useLocation';
import { useSyncLocation } from '../hooks/useSyncLocation';
import { useAccount } from '../hooks/useAccount';
import { useGoogleAccount } from '../hooks/useGoogleAccount';
import { MapRef, ViewState } from 'react-map-gl/maplibre';
import { useProject } from '../hooks/useProject';
import {
  getExt,
  isEraserTool,
  isHandwritingTool,
  isLineTool,
  isMapMemoDrawTool,
  isPlotTool,
  isPointTool,
  isPolygonTool,
} from '../utils/General';
import { getEventTimestamp } from '../utils/OneEuroFilter';
import { runTrackingPress } from '../utils/trackingPress';
import { t } from '../i18n/config';
import { COLOR } from '../constants/AppConstants';
import { editSettingsAction } from '../modules/settings';
import { useTutrial } from '../hooks/useTutrial';
import { HomeModalTermsOfUse } from '../components/organisms/HomeModalTermsOfUse';
import { HomeModalUpdateInfo } from '../components/organisms/HomeModalUpdateInfo';
import { usePointTool } from '../hooks/usePointTool';
import { useDrawTool } from '../hooks/useDrawTool';
import { MapViewContext } from '../contexts/MapView';
import { MapViewStableContext } from '../contexts/MapViewStable';
import { DrawingToolsContext, DragEndEvent } from '../contexts/DrawingTools';
import { getErrorMessage } from '../utils/errorInfo';
import { PDFExportContext } from '../contexts/PDFExport';
import { LocationTrackingContext } from '../contexts/LocationTracking';
import { ProjectContext } from '../contexts/Project';
import { SVGDrawingContext } from '../contexts/SVGDrawing';
import { TileManagementContext } from '../contexts/TileManagement';
import {
  boundsFromCoords,
  estimateDownloadTileCount,
  tileMapsForDownloadScreen,
  DOWNLOAD_TILE_COUNT_CONFIRM,
  DOWNLOAD_TILE_COUNT_LIMIT,
  ESTIMATED_TILE_SIZE_MB,
} from '../utils/tileDownloadHelpers';
import { hasIrreplaceableTiles, removeTileCacheEntries } from '../utils/tileCacheCleanup';
import { usePmtilesZoomRanges } from '../hooks/usePmtilesZoomRanges';
import { getDemTileMap } from '../utils/demTileDownload';
import { MapMemoContext } from '../contexts/MapMemo';
import { DataSelectionContext } from '../contexts/DataSelection';
import { InfoToolContext } from '../contexts/InfoTool';
import { AppStateContext } from '../contexts/AppState';
import { useGeoFile } from '../hooks/useGeoFile';
import { ensureEncryptionReady } from '../lib/crypto/readiness';
import { hasAuthSession } from '../lib/firebase/sign-in';
import { reloginRequiredMessage, useAuthSessionLost } from '../hooks/useAuthSessionLost';
import { getReceivedFiles, deleteReceivedFiles, exportFileFromData, exportFileFromUri } from '../utils/File';
import { getDropedFile } from '../utils/File.web';
import { groupShapefileSets } from '../utils/shapefileSet';
import { useMapMemo } from '../hooks/useMapMemo';
import { useVectorTile } from '../hooks/useVectorTile';
import { useWindow } from '../hooks/useWindow';
import {
  xyArrayToLatLonObjects,
  xyToLatLon,
  calcDegreeRadius,
  findNearestTrackPoint,
  latLonToXY,
} from '../utils/Coords';
import { isTerrain3DHandle } from '../utils/terrain3d/types';
import { setVistaHeadingFollow, terrain3dVistaStore } from '../utils/terrain3d/vistaStore';
import { isMapRotated, mapHeadingStore } from '../utils/mapHeadingStore';
import { isMapView } from '../utils/Map';
import { substituteGoogleBasemaps } from '../utils/terrain3d/googleBasemapSubstitute';
import { buildMapAttribution } from '../utils/mapAttribution';
import { generateLabel, getColor, resolveCodeField, toCodeFieldValue } from '../utils/Layer';
import { hex2rgba, hsv2rgbaString } from '../utils/Color';
import { penWidthTypeToNumber } from '../utils/penWidth';
import { getAllTrackPoints } from '../utils/Location';
import { TRACK_PHOTO_TAP_RADIUS_PX, clusterTrackPhotos, spiderOffsets } from '../utils/trackPhoto';
import BottomSheet from '@gorhom/bottom-sheet';
import { useNetInfo } from '@react-native-community/netinfo';
import {
  BottomSheetNavigationProvider,
  NavigateToHomeParams,
  BottomSheetScreenName,
  BottomSheetScreenParams,
  useBottomSheetNavigation,
} from '../contexts/BottomSheetNavigationContext';

import { usePDF } from '../hooks/usePDF';
import { waitForImages } from '../utils/pdfExport/waitForImages';
import { printAndCloseWindow } from '../utils/pdfExport/printWindow';
import { CancelToken, PdfCancelledError } from '../utils/pdfExport/runTasks';
import { shareWithFileName } from '../utils/pdfExport/shareFile';
import { PDF_TILE_WARNING_COUNT } from '../utils/pdfExport/tiles';
import { HomeModalPDFSettings } from '../components/organisms/HomeModalPDFSettings';
import { HomeModalViewshedSettings } from '../components/organisms/HomeModalViewshedSettings';
import { calcViewshedPreview } from '../utils/viewshedPreview';
import dayjs from 'dayjs';
import { HomeModalMapMemoSettings } from '../components/organisms/HomeModalMapMemoSettings';
import { HomeModalInfoPicker } from '../components/organisms/HomeModalInfoPicker';
import { HomeModalLayerSelect } from '../components/organisms/HomeModalLayerSelect';
import { useEditableLayerSelection } from '../hooks/useEditableLayerSelection';
import { TEMPLATE_LAYER, updateLayerAction } from '../modules/layers';
import { updateRecordsAction, updateRecordsLocallyAction } from '../modules/dataSet';
import { ulid } from 'ulid';
import { Position } from 'geojson';
import { useMaps } from '../hooks/useMaps';
import { useRepository } from '../hooks/useRepository';
import { ConflictResolverModal } from '../components/organisms/HomeModalConflictResolver';
import { selectNonDeletedDataSet } from '../modules/selectors';
import { TrackFocusProvider, TrackFocusSetterContext } from '../contexts/TrackFocus';
import { isTrackReplayEngaged } from '../utils/trackReplayStore';
import { TrackPhotoProvider, TrackPhotoContext } from '../contexts/TrackPhoto';
import { MeasureContext, MeasureProvider } from '../contexts/Measure';
import { ViewshedContext, ViewshedProvider } from '../contexts/Viewshed';
import { useLayers } from '../hooks/useLayers';
import { usePendingPhotoCapture } from '../hooks/usePendingPhotoCapture';
import { createTapDragTracker, isDragDistance, shouldHandleAsTap } from '../utils/tapDragTracker';
import { toMemoZoom } from '../utils/memoZoom';
import { nextHisyouPenState, PenSettingsType } from '../utils/hisyouPenRestore';

//タッチ開始からこの時間内に2本目の指が着いたらピンチ意図とみなす（2本指の着地ずれの許容時間）
const PINCH_INTENT_DURATION_MS = 300;

// 地図へドロップしたシェープファイル（1組の合計）とZIPの上限。レイヤ画面のインポートと揃える
const DROP_SHAPEFILE_MAX_KB = 100000;

// 内部コンポーネント - BottomSheetNavigationProvider の内側で使用
//Web: 押された場所が、地図に載っているmaplibreの操作ボタン（.maplibregl-ctrl）の上かどうか
const isOnMapControl = (event: GestureResponderEvent): boolean => {
  if (Platform.OS !== 'web') return false;
  const target = event.nativeEvent.target as unknown as { closest?: (selector: string) => unknown } | null;
  return typeof target?.closest === 'function' && target.closest('.maplibregl-ctrl') != null;
};

function HomeContainersInner({ navigation, route }: Props_Home) {
  const [restored] = useState(true);
  const mapViewRef = useRef<MapView | MapRef | null>(null);
  const bottomSheetRef = useRef<BottomSheet>(null);
  //予約したシートのクローズ。開く操作が入ったら取り消す（開いた直後に閉じられるのを防ぐ）
  const sheetCloseTimerRef = useRef<NodeJS.Timeout | null>(null);
  //onChangeで受け取る実際の位置。-1が閉じた状態
  const lastSheetIndexRef = useRef(-1);
  const openSheetRetryRef = useRef<NodeJS.Timeout | null>(null);
  //こちらから閉じた場合に立てる。閉じ終わったあとに届くonCloseで確認ダイアログを
  //二度出さないために使う（シートが開いたら解除する）
  const isClosingBySelfRef = useRef(false);

  // BottomSheetNavigationContext からナビゲーション関数を取得
  const {
    navigate: bottomSheetNavigate,
    currentScreen: bottomSheetCurrentScreen,
    isBottomSheetOpen,
    setIsBottomSheetOpen,
  } = useBottomSheetNavigation();

  const cancelPendingSheetClose = useCallback(() => {
    if (sheetCloseTimerRef.current !== null) {
      clearTimeout(sheetCloseTimerRef.current);
      sheetCloseTimerRef.current = null;
    }
  }, []);

  const closeSheet = useCallback(() => {
    cancelPendingSheetClose();
    isClosingBySelfRef.current = true;
    bottomSheetRef.current?.close();
  }, [cancelPendingSheetClose]);

  //地図の移動などを見せてから閉じたい場合に使う。予約中に開く操作があれば取り消される
  const closeSheetLater = useCallback(
    (delay: number) => {
      cancelPendingSheetClose();
      sheetCloseTimerRef.current = setTimeout(() => {
        sheetCloseTimerRef.current = null;
        isClosingBySelfRef.current = true;
        bottomSheetRef.current?.close();
      }, delay);
    },
    [cancelPendingSheetClose]
  );

  const openSheet = useCallback(
    (index: number) => {
      cancelPendingSheetClose();
      //開く指示を出した時点でフラグを立てる。ライブラリが「すでにその位置」と判断して
      //onChangeを出さない場合でも、中身がローディング表示のまま残らないようにする
      setIsBottomSheetOpen(true);
      const sheet = bottomSheetRef.current;
      if (sheet === null) {
        //シートが作り直されている最中はrefが空になる。そのまま捨てると「タップしても
        //何も起きない」状態になるため、戻ってくるのを少し待って開き直す
        if (openSheetRetryRef.current !== null) clearTimeout(openSheetRetryRef.current);
        let remaining = 10;
        const retry = () => {
          openSheetRetryRef.current = null;
          //待っている間にシートが開かれていたら、その位置を尊重して何もしない
          //（勝手に元の位置へ戻してしまうため）
          if (lastSheetIndexRef.current >= 0) return;
          if (bottomSheetRef.current !== null) {
            bottomSheetRef.current.snapToIndex(index);
            return;
          }
          remaining -= 1;
          if (remaining > 0) openSheetRetryRef.current = setTimeout(retry, 100);
        };
        openSheetRetryRef.current = setTimeout(retry, 100);
        return;
      }
      sheet.snapToIndex(index);
      //ライブラリは「行き先が現在と同じ」と判断すると何もしないため、内部状態が実際の位置と
      //ずれていると開かないことがある。開けていなければ別の位置を指定してやり直す
      if (openSheetRetryRef.current !== null) clearTimeout(openSheetRetryRef.current);
      openSheetRetryRef.current = setTimeout(() => {
        openSheetRetryRef.current = null;
        if (lastSheetIndexRef.current < 0) bottomSheetRef.current?.expand();
      }, 150);
    },
    [cancelPendingSheetClose, setIsBottomSheetOpen]
  );

  //実際に位置が変わったことを記録する（pages/Home.tsxのonChangeから呼ばれる）
  const onSheetIndexChange = useCallback((index: number) => {
    lastSheetIndexRef.current = index;
    //開いたら「こちらから閉じた」状態は終わり。取りこぼした場合もここで解除される
    if (index >= 0) isClosingBySelfRef.current = false;
    //開いたのを確認できたら、開き直しの予約は役目を終えている。残しておくと、直後に閉じたときに
    //予約が「まだ開いていない」と判断してシートを開き直す
    if (index >= 0 && openSheetRetryRef.current !== null) {
      clearTimeout(openSheetRetryRef.current);
      openSheetRetryRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (sheetCloseTimerRef.current !== null) clearTimeout(sheetCloseTimerRef.current);
      if (openSheetRetryRef.current !== null) clearTimeout(openSheetRetryRef.current);
    };
  }, []);
  //タッチ中の最大変位でタップ/ドラッグを判定する（時間で解除されるフラグは使わない。
  //地図を動かして指を止めてから離すとタップ扱いになり、指の真下の地物が選択される不具合の原因だった）
  const tapDragTrackerRef = useRef(createTapDragTracker());
  //直近の2本指ジェスチャーが終わった時刻（Date.now）。直後の単発タップを抑止する
  const lastMultiTouchEndRef = useRef(0);
  // タッチ開始時刻。直後に2本目の指が着いた場合はピンチ意図とみなしGrantで加えた点を取り消す
  const touchStartTimeRef = useRef(0);
  // このタッチに2本目の指が関与したか。指が動かないズーム系ジェスチャー（2本指タップ・その場ピンチ）は
  // Moveイベントが発火せず2本指検出を通らないため、タッチ開始時にも記録してリリース時に地図操作として扱う
  const multiTouchSeenRef = useRef(false);
  //2本指検出時の後始末（描きかけの取り消し・中断等）を1ジェスチャー1回に限定するフラグ。
  //毎フレーム再実行すると冪等でない処理（cancelHandwritingStroke等）が二重適用される
  const multiTouchHandledRef = useRef(false);
  const longPressTimerRef = useRef<NodeJS.Timeout | null>(null);
  //ズームボタン後に描きかけを確実に再表示するためのフォールバックタイマー
  const zoomRestoreTimerRef = useRef<NodeJS.Timeout | null>(null);
  //地図移動ツールに切り替える前のツール。もう一度押したときの戻り先
  const toolBeforeMoveRef = useRef<DrawToolType | undefined>(undefined);
  //同じ戻り先を画面にも出す（持ち替え中の道具ボタンを「一時停止中」の見た目にするため）。
  //判定は同期で読むrefで行い、こちらは表示専用
  const [toolBeforeMove, setToolBeforeMove] = useState<DrawToolType | undefined>(undefined);
  const rememberToolBeforeMove = useCallback((value: DrawToolType | undefined) => {
    toolBeforeMoveRef.current = value;
    setToolBeforeMove(value);
  }, []);
  // 長押しポップアップが表示されたタッチでは、リリース時のフィーチャー選択を抑止する
  const longPressFiredRef = useRef(false);
  // iOS Google MapsでonPanDragが発火しないため、PanResponder側でGPS追従解除を行う用のref
  const gpsStateRef = useRef<LocationStateType>('off');
  const toggleGPSRef = useRef<((state: LocationStateType) => Promise<void>) | null>(null);

  const dispatch = useDispatch<AppDispatch>();
  // 二点間距離測定の状態（長押しポップアップから開始、タップでB点設定）
  const { isMeasuring, setMeasureB, endMeasure } = useContext(MeasureContext);
  // 軌跡上の写真マーカー（タップ判定はMarkerのonPressではなくここの画面タップヒットテストで行う）
  const { trackPhotos, setSelectedPhoto, expandedClusterId, setExpandedClusterId } = useContext(TrackPhotoContext);
  // 軌跡サマリーのフォーカス地点（時刻ポップアップとマーカーの表示元）。地図を動かしたら解除する
  // 値ではなくsetterだけを購読する（フォーカスが動くたびにHome全体を作り直さないため）
  const setTrackFocusPoint = useContext(TrackFocusSetterContext);
  const tileMaps = useSelector((state: RootState) => state.tileMaps);
  const user = useSelector((state: RootState) => state.user);
  const tileRegions = useSelector((state: RootState) => state.settings.tileRegions, shallowEqual);
  const projectName = useSelector((state: RootState) => state.settings.projectName, shallowEqual);
  const projectId = useSelector((state: RootState) => state.settings.projectId, shallowEqual);
  const mapType = useSelector((state: RootState) => state.settings.mapType, shallowEqual);
  const isOffline = useSelector((state: RootState) => state.settings.isOffline, shallowEqual);
  const isEditingRecord = useSelector((state: RootState) => state.settings.isEditingRecord, shallowEqual);
  const isEditingLayer = useSelector((state: RootState) => state.settings.isEditingLayer, shallowEqual);
  const isEditingMap = useSelector((state: RootState) => state.settings.isEditingMap, shallowEqual);
  const memberLocations = useSelector((state: RootState) => state.settings.memberLocation, shallowEqual);

  const layers = useSelector((state: RootState) => state.layers);
  const dataSet = useSelector(selectNonDeletedDataSet);
  const fullDataSet = useSelector((state: RootState) => state.dataSet);

  // SplitScreen のルート名を追跡
  const [currentSplitRoute, setCurrentSplitRoute] = useState<string>('Layers');
  const routeName = currentSplitRoute;

  // ボトムシートが開いた後にselectRecordを実行するためのペンディング状態
  const pendingSelectRecord = useRef<{ layerId: string; feature: RecordType } | null>(null);

  // navigateToSplit 関数（BottomSheetNavigationContext の navigate を使用）
  const navigateToSplit = useCallback(
    <T extends BottomSheetScreenName>(screen: T, params?: BottomSheetScreenParams[T]) => {
      bottomSheetNavigate(screen, params);
    },
    [bottomSheetNavigate]
  );

  //Androidでカメラ起動中にActivityが破棄された場合の撮影結果の回収とデータ編集画面の復帰
  usePendingPhotoCapture({ navigateToSplit, openSheet });

  const { importGeoFile, importShapefile } = useGeoFile();
  const { runTutrial } = useTutrial();
  const { zoom, zoomDecimal, zoomIn, zoomOut, changeMapRegion, syncMapHeading } = useMapView(mapViewRef);
  const { isConnected } = useNetInfo();

  // 複数地図選択状態
  const [selectedTileMapIds, setSelectedTileMapIds] = useState<string[]>([]);

  // 表示する地図の選択状態
  const [selectedDisplayTileMapId, setSelectedDisplayTileMapId] = useState<string | null>(null);

  //タイルのダウンロード関連
  const {
    isDownloading,
    downloadArea,
    savedArea,
    downloadProgress,
    savedTileSize,
    downloadTiles,
    downloadMultipleTiles,
    stopDownloadTiles,
  } = useTiles(route.params?.tileMap, selectedTileMapIds, tileMaps);

  //位置データの操作、作成関連
  const {
    pointDataSet,
    lineDataSet,
    polygonDataSet,
    selectedRecord,
    selectRecord,
    unselectRecord,
    checkRecordEditable,
    checkRecordsModifiable,
    activePointLayer,
    activeLineLayer,
    activePolygonLayer,
    calculateStorageSize,
    setIsEditingRecord,
  } = useRecord();
  const { changeActiveLayer } = useLayers();
  const {
    drawLine,
    editingLineXY,
    selectLine,
    isEditingDraw,
    isEditingObject,
    isSelectedDraw,
    hasStandaloneSymbol,
    currentDrawTool,
    currentPointTool,
    currentLineTool,
    currentPolygonTool,
    featureButton,
    isDrawLineVisible,
    visibleInfoPicker,
    isInfoToolActive,
    currentInfoTool,
    isPencilTouch,
    isTerrainActive,
    setDrawTool,
    setPointTool,
    setLineTool,
    setPolygonTool,
    setFeatureButton,
    saveLine,
    savePolygon,
    deleteDraw,
    undoDraw,
    redoDraw,
    isUndoable: isDrawUndoable,
    isRedoable: isDrawRedoable,
    finishEditObject,
    selectSingleFeature,
    selectSingleFeatureByLatLon,
    showDrawLine,
    hideDrawLine,
    resetDrawTools,
    revertErasedSymbols,
    toggleTerrain,
    setVisibleInfoPicker,
    setCurrentInfoTool,
    isAreaSelected,
    featuresTransformAngle,
    handleGrantSelect,
    handleMoveSelect,
    handleReleaseSelect,
    handleGrantPlot,
    handleMovePlot,
    handleReleasePlotPoint,
    handleReleasePlotLinePolygon,
    handwritingSubTool,
    setHandwritingSubTool,
    symbolDetailField,
    selectSymbolDetail,
    handleGrantHandwriting,
    convertSelectionToHandwriting,
    switchSelectionToSplit,
    convertSessionToPlot,
    applySelectionStylePreview,
    handleMoveHandwriting,
    handleReleaseHandwriting,
    commitHandwritingStroke,
    cancelHandwritingStroke,
    cancelPlotGrant,
    handleGrantSplitLine,
    getPXY,
    savePoint,
    selectObjectByFeature,
    checkSplitLine,
    setInfoToolActive,
  } = useDrawTool(mapViewRef.current);

  const {
    activeMemoLayer,
    visibleMapMemoColor,
    visibleMapMemoSettings,
    mapMemoSettingsTab,
    currentMapMemoTool,
    currentPenWidth,
    penColor,
    penWidth,
    mapMemoEditingLine,
    mapMemoEditingLineLatLon,
    isPencilModeActive,
    isUndoable,
    isRedoable,
    mapMemoLines,
    snapWithLine,
    arrowStyle,
    isStraightStyle,
    setMapMemoTool,
    setPenWidth,
    setVisibleMapMemoColor,
    setVisibleMapMemoSettings,
    setMapMemoSettingsTab,
    setArrowStyle,
    selectPenColor,
    restorePenColor,
    handleGrantMapMemo,
    handleMoveMapMemo,
    handleReleaseMapMemo,
    pressUndoMapMemo,
    pressRedoMapMemo,
    clearMapMemoHistory,
    pauseMapMemoDrawing,
    flushPausedPenStroke,
    flushMapMemoBeforeLeave,
    setPencilModeActive,
    setSnapWithLine,
    setIsStraightStyle,
  } = useMapMemo(mapViewRef.current);
  const { importPdfFile, importPmtilesFile, updatePmtilesURL } = useMaps();
  const { addCurrentPoint, resetPointPosition, updatePointPosition, getCurrentPoint } = usePointTool();
  //現在位置、GPS関連
  const {
    currentLocation,
    isLocationStale,
    gpsState,
    trackingState,
    headingUp,
    azimuth,
    trackMetadata,
    savingTrackStatus,
    toggleGPS,
    toggleTracking,
    toggleHeadingUp,
    checkUnsavedTrackLog,
    saveTrackLog,
    confirmLocationPermission,
    confirmLocationAccuracy,
    updateLocationFromWebGeolocate,
    endWebGeolocate,
  } = useLocation(mapViewRef);
  //現在位置の共有関連
  const { uploadLocation } = useSyncLocation(projectId);

  //Account関連
  const { logout, deleteLocalEncryptKeys } = useAccount();
  //Google Drive接続状態（起動時のサイレント再接続を含む）
  const { googleAccountEmail, disconnectGoogleAccount } = useGoogleAccount();
  //Project Buttons関連
  const {
    isSettingProject,
    isOwnerAdmin,
    isSynced,
    project,
    projectRegion,
    uploadData,
    syncPosition,
    clearProject,
    saveProjectSetting,
    isProjectSettingCurrent,
  } = useProject();

  const [isShowingProjectButtons, setIsShowingProjectButtons] = useState(false);

  const {
    isPDFSettingsVisible,
    pdfArea,
    pdfOrientation,
    pdfPaperSize,
    pdfScale,
    pdfOrientations,
    pdfPaperSizes,
    pdfScales,
    pdfTileMapZoomLevel,
    pdfTileMapZoomLevels,
    outputVRT,
    outputDataPDF,
    setPdfOrientation,
    setPdfPaperSize,
    setPdfScale,
    generatePDF,
    generateVRT,
    generateDataPDF,
    setIsPDFSettingsVisible,
    setPdfTileMapZoomLevel,
    setOutputVRT,
    setOutputDataPDF,
    pdfMapNotices,
    pdfTileCount,
  } = usePDF();

  const {
    conflictState,
    handleSelect,
    handleBulkSelect,
    fetchPublicData,
    fetchPrivateData,
    fetchTemplateData,
    createMergedDataSet,
    fetchOwnDataVersions,
  } = useRepository();

  const { vectorTileInfo, getVectorTileInfo, openVectorTileInfo, closeVectorTileInfo } = useVectorTile();
  const { mapSize, mapRegion, isLandscape } = useWindow();

  const [isLoading, setIsLoading] = useState(false);
  const [poiInfo, setPoiInfo] = useState<PoiInfoType | null>(null);
  const [mapLocationInfo, setMapLocationInfo] = useState<MapLocationInfoType | null>(null);
  const [trackPointInfo, setTrackPointInfo] = useState<TrackPointInfoType | null>(null);
  const [pendingSplitPosition, setPendingSplitPosition] = useState<Position | null>(null);
  // 可視領域作成ダイアログ（対象座標がセットされている間表示）
  const [viewshedTarget, setViewshedTarget] = useState<LocationType | null>(null);
  const [viewshedDistanceKm, setViewshedDistanceKm] = useState('3');
  const [viewshedObserverHeight, setViewshedObserverHeight] = useState('2');
  // 長押し位置の近くの既存ポイント（スナップ候補）と、それを中心に使うかの選択
  const [viewshedSnapPoint, setViewshedSnapPoint] = useState<{ coordinate: LocationType; name: string } | null>(null);
  const [viewshedUseSnap, setViewshedUseSnap] = useState(true);
  const { addViewshedResult, hasViewshedPreview } = useContext(ViewshedContext);
  const attribution = useMemo(() => {
    // 3D（ネイティブ）ではGoogleの基本地図を地理院タイルに置き換えて描くので、出典もそれに合わせる
    const nativeTerrain = Platform.OS !== 'web' && !!isTerrainActive;
    const shownTileMaps = nativeTerrain ? substituteGoogleBasemaps(tileMaps) : tileMaps;
    // 可視領域は標高タイルの加工物、ネイティブの3D・眺望は地形を標高タイルで描くので、標高データの出典も併記する。
    // Webの3Dはmaplibreの出典表示が raster-dem ソースの © Mapterhorn を出すので足さない
    return buildMapAttribution(shownTileMaps, {
      viewshed: hasViewshedPreview,
      terrain: nativeTerrain,
      demAttribution: t('common.demAttribution'),
      terrainAttribution: t('common.demAttributionShort'),
    });
  }, [tileMaps, hasViewshedPreview, isTerrainActive]);

  const downloadMode = useMemo(
    () => route.params?.tileMap !== undefined || route.params?.mode === 'download',
    [route.params?.tileMap, route.params?.mode]
  );
  const downloadTileMapName = useMemo(() => route.params?.tileMap?.name || '', [route.params?.tileMap]);
  const exportPDFMode = useMemo(() => route.params?.mode === 'exportPDF', [route.params?.mode]);

  // ネットワーク状態に基づく効果的なオフライン判定
  // 手動のisOffline設定とネットワーク接続状態の両方を考慮
  const effectiveOffline = useMemo(() => {
    // 手動でオフラインモードが設定されている場合は常にオフライン
    if (isOffline) return true;

    // ネットワーク接続状態をチェック（nullの場合はオンラインと仮定）
    if (isConnected === false) return true;

    // それ以外はオンライン
    return false;
  }, [isOffline, isConnected]);

  /******************************* */
  const downloadData = useCallback(
    async ({ isAdmin = false, shouldPhotoDownload = false }) => {
      if (project === undefined) throw new Error(t('hooks.message.unknownError'));

      //ログアウト後にバックアップ復元した状態（Redux上はログイン済みだが認証セッションなし）では
      //サーバー同期できないため、再ログインを案内する
      if (user.uid && !hasAuthSession()) {
        throw new Error(reloginRequiredMessage(user.uid));
      }
      // 暗号を使える状態か（端末に現行の鍵があるか）
      if (user.uid) {
        const { isOK: readyOK, message: readyMessage } = await ensureEncryptionReady();
        if (!readyOK) {
          throw new Error(`${t('hooks.message.failedInitializeEncrypt')}${readyMessage ? `: ${readyMessage}` : ''}`);
        }
      }
      // 自分のクラウドのデータも取り、同じアカウントの別端末の変更を取り込む（同期監査 L4）。手元の自分のデータとは
      // createMergedDataSet の競合解決で合わせる（手元にしか無い・手元の方が新しい記録は残す）。
      // 版は取得の前に読む（取得の後に読むと、取り込んでいない新しい版を基準値にしてしまう）
      const fetchedAt = Date.now();
      const ownVersions = await fetchOwnDataVersions(project);
      if (ownVersions === undefined) throw new Error(t('hooks.message.cannotVerifyOwnCloudDataForDownload'));
      //PUBLICは全員分、PRIVATEは管理者が全員分を取るとき以外は自分の分だけを取得する
      const modes = getHomeDownloadFetchModes(isAdmin);
      const [publicRes, privateRes, templateRes] = await Promise.all([
        fetchPublicData(project, shouldPhotoDownload, modes.public),
        fetchPrivateData(project, shouldPhotoDownload, modes.private),
        fetchTemplateData(project, shouldPhotoDownload),
      ]);
      if (!publicRes.isOK || !privateRes.isOK || !templateRes.isOK) {
        throw new Error(publicRes.message || privateRes.message || templateRes.message);
      }
      //自分の分は手元の版を渡し、クラウドの自分の分は ownCloud として手元と合わせる。管理者が全員分を取らなかったときは
      //他人の分を消さない（utils/homeDownload）
      const mergedDataResult = await createMergedDataSet(
        buildHomeDownloadMergeInput({
          projectId: project.id,
          fetchedAt,
          ownVersions,
          publicRes,
          privateRes,
          templateRes,
          localDataSet: fullDataSet,
          layers,
          ownUserId: user.uid,
          isAdmin,
          isOwnerAdmin,
        })
      );
      if (!mergedDataResult.isOK) throw new Error(mergedDataResult.message);
      return { warning: mergedDataResult.warning };
    },
    [
      createMergedDataSet,
      fetchOwnDataVersions,
      fetchPrivateData,
      fetchPublicData,
      fetchTemplateData,
      fullDataSet,
      isOwnerAdmin,
      layers,
      project,
      user.uid,
    ]
  );

  /*************** onXXXXMapView *********************/

  const onCloseBottomSheet = useCallback(
    async (currentRouteName?: string) => {
      // currentRouteNameが渡された場合はそれを使用、なければrouteNameを使用
      //closeSheet()で閉じた結果として届いたonCloseは、確認も後片付けも済んでいるので何もしない
      if (isClosingBySelfRef.current) {
        isClosingBySelfRef.current = false;
        return;
      }
      const effectiveRouteName = currentRouteName ?? routeName;
      if (effectiveRouteName === 'DataEdit') {
        if (isEditingRecord) {
          const ret = await ConfirmAsync(t('DataEdit.confirm.gotoBack'));
          if (ret) {
            setIsEditingRecord(false);
            unselectRecord();
            //ToDo 写真の削除処理はどうする？
          } else {
            openSheet(2);
            return;
          }
        } else {
          if (route.params?.mode !== 'editPosition') unselectRecord();
        }
      } else if (effectiveRouteName === 'LayerEdit') {
        if (isEditingLayer) {
          const ret = await ConfirmAsync(t('LayerEdit.confirm.gotoBack'));
          if (ret) {
            dispatch(editSettingsAction({ isEditingLayer: false }));
          } else {
            openSheet(2);
            return;
          }
        }
      } else if (effectiveRouteName === 'MapEdit') {
        if (isEditingMap) {
          const ret = await ConfirmAsync(t('MapEdit.confirm.gotoBack'));
          if (ret) {
            dispatch(editSettingsAction({ isEditingMap: false }));
          } else {
            openSheet(2);
            return;
          }
        }
      }
      closeSheet();
    },
    [
      closeSheet,
      openSheet,
      dispatch,
      isEditingLayer,
      isEditingMap,
      isEditingRecord,
      route.params?.mode,
      routeName,
      setIsEditingRecord,
      unselectRecord,
    ]
  );

  // ダウンロードモードに入った時にBottomSheetを閉じる
  useEffect(() => {
    if (downloadMode) {
      closeSheet();
    }
  }, [closeSheet, downloadMode]);

  // PanResponder内から最新のgpsState/toggleGPSを参照するためのref同期
  useEffect(() => {
    gpsStateRef.current = gpsState;
  }, [gpsState]);
  useEffect(() => {
    toggleGPSRef.current = toggleGPS;
  }, [toggleGPS]);

  // ボトムシートが開いた後にpendingSelectRecordを処理
  // マーカーの色変更とボトムシートのアニメーションの競合（IllegalStateException）を避けるため
  // アニメーション完了を待つために遅延を追加
  useEffect(() => {
    if (isBottomSheetOpen && pendingSelectRecord.current) {
      const { layerId, feature } = pendingSelectRecord.current;
      pendingSelectRecord.current = null;
      // ボトムシートのアニメーションが完全に完了するまで待つ
      const timer = setTimeout(() => {
        selectRecord(layerId, feature);
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [isBottomSheetOpen, selectRecord]);

  const onRegionChangeMapView = useCallback(
    (region: Region | ViewState) => {
      changeMapRegion(region);
      // 地図が動いたら描きかけの画面座標は必ず作り直す。表示中かどうかで条件分けすると、
      // 先にimmediateで表示した場合（2本指タップのズーム等）に再計算フラグが消費済みになり、
      // 移動前の画面座標のまま取り残されて別の場所に描かれてしまう
      showDrawLine();
      closeVectorTileInfo();
      setPoiInfo(null);
      setMapLocationInfo(null);
      setTrackPointInfo(null);
      // 再生中のフォーカスは進行位置そのものなので消さない
      if (!isTrackReplayEngaged()) setTrackFocusPoint(null);
      setExpandedClusterId(null);
    },
    [
      changeMapRegion,
      closeVectorTileInfo,
      showDrawLine,
      setPoiInfo,
      setMapLocationInfo,
      setTrackFocusPoint,
      setExpandedClusterId,
    ]
  );

  // const getGeologyInfo = useCallback(async (latlon: Position) => {
  //   const url = `https://gbank.gsj.jp/seamless/v2/api/1.0/legend.json?point=${latlon[1]},${latlon[0]}`;
  //   const response = await fetch(url);
  //   if (response.ok) {
  //     const json = await response.json();
  //     if (json.symbol !== null) {
  //       return {
  //         記号: json.symbol,
  //         大区分: json.group_ja,
  //         形成時代: json.formationAge_ja,
  //         岩相: json.lithology_ja,
  //         出典: '「20万分の1日本シームレス地質図V2（©産総研地質調査総合センター）」',
  //       };
  //     }
  //   }
  // }, []);

  const getVectorTileInfoForWeb = useCallback((xy: Position) => {
    const map_ = (mapViewRef.current as MapRef).getMap();
    //@ts-ignore
    const features = map_.queryRenderedFeatures(xy);
    const vectorTileFeatures = features.filter((feature) => {
      const layer = map_.getLayer(feature.layer.id);
      //@ts-ignore
      return layer && layer.source && map_.getSource(layer.source).type === 'vector';
    });
    const properties = vectorTileFeatures
      ? vectorTileFeatures.map((f) => f.properties).filter((v) => v !== undefined)
      : [];
    return properties;
  }, []);

  const getInfoOfMap = useCallback(
    async (latlon: Position, xy: Position) => {
      let properties: { [key: string]: unknown }[];

      //vectorTileの情報を取得
      if (Platform.OS === 'web') {
        properties = getVectorTileInfoForWeb(xy);
      } else {
        properties = await getVectorTileInfo(latlon, zoom);
      }
      // Todo 設定で地質図の表示を選択できるようにする
      // //地質図の情報を取得
      // const geologyInfo = await getGeologyInfo(latlon);
      // if (geologyInfo) {
      //   properties = [...properties, geologyInfo];
      // }

      if (properties === undefined) {
        closeVectorTileInfo();
      } else {
        //console.log(properties, position);
        openVectorTileInfo(properties, xy);
      }
    },
    [closeVectorTileInfo, getVectorTileInfo, getVectorTileInfoForWeb, openVectorTileInfo, zoom]
  );

  // 移動中のregionイベント。ヘディングアップ中の方位はセンサー側が握っているので、
  // それ以外（手で回転中・北へ戻すアニメーション中）だけ地図の方位を盤面とマーカーへ流す
  const onRegionChangingMapView = useCallback(() => {
    if (Platform.OS === 'web' || headingUp) return;
    syncMapHeading();
  }, [headingUp, syncMapHeading]);

  // 2D地図の手動回転。作図・情報ツールやDL範囲・PDF範囲は画面が北が上の前提なので回せない
  // （それらに入るときはtoggleHeadingUp(false)で北へ戻している）。ヘディングアップ中は方位をセンサーが握る
  const mapRotateEnabled =
    featureButton === 'NONE' && !isInfoToolActive && !headingUp && !downloadMode && !exportPDFMode;

  const onDragMapView = useCallback(async () => {
    //console.log('onDragMapView');
    // ref経由で参照することで、PanResponder側で先に追従解除済みなら二重呼び出しを回避（Android対策）
    if (gpsStateRef.current === 'follow') {
      await toggleGPSRef.current?.('show');
    }
    setPoiInfo(null);
    setMapLocationInfo(null);
    setTrackPointInfo(null);
    // 再生中の地図操作は一時停止扱い（3D側で依頼が飛ぶ）。進行位置は残す
    if (!isTrackReplayEngaged()) setTrackFocusPoint(null);
    setExpandedClusterId(null);
  }, [setPoiInfo, setMapLocationInfo, setTrackFocusPoint, setExpandedClusterId]);

  const togglePencilMode = useCallback(() => {
    runTutrial('PENCILMODE');
    setPencilModeActive(!isPencilModeActive);
  }, [isPencilModeActive, runTutrial, setPencilModeActive]);

  // 長押し位置の近く（40px以内）にある表示中の既存ポイントを探す（可視領域の中心へのスナップ候補）
  const findNearestVisiblePoint = useCallback(
    (pXY: Position): { coordinate: LocationType; name: string } | undefined => {
      const SNAP_RADIUS_PX = 40;
      let nearest: { coordinate: LocationType; name: string } | undefined;
      let nearestDist = SNAP_RADIUS_PX;
      for (const layer of layers) {
        if (layer.type !== 'POINT' || !layer.visible) continue;
        for (const data of pointDataSet) {
          if (data.layerId !== layer.id) continue;
          for (const record of data.data) {
            if (!record.visible || (record as RecordType).deleted || record.coords === undefined) continue;
            const coords = record.coords as LocationType;
            const xy = latLonToXY([coords.longitude, coords.latitude], mapRegion, mapSize, mapViewRef.current);
            const dist = Math.hypot(xy[0] - pXY[0], xy[1] - pXY[1]);
            if (dist < nearestDist) {
              nearestDist = dist;
              const label = generateLabel(layer, record);
              nearest = { coordinate: coords, name: label !== '' ? label : layer.name };
            }
          }
        }
      }
      return nearest;
    },
    [layers, pointDataSet, mapRegion, mapSize]
  );

  // 長押しポップアップの「可視領域を作成」から呼ばれ、設定ダイアログを開く
  const pressCreateViewshed = useCallback(
    (coordinate: LocationType, snapPoint?: { coordinate: LocationType; name: string }) => {
      setViewshedTarget(coordinate);
      setViewshedSnapPoint(snapPoint ?? null);
      setViewshedUseSnap(true);
    },
    []
  );

  const pressViewshedOK = useCallback(async () => {
    if (viewshedTarget === null) return;
    const distanceKm = parseFloat(viewshedDistanceKm);
    const observerHeight = parseFloat(viewshedObserverHeight);
    if (isNaN(distanceKm) || distanceKm < 0.1 || distanceKm > 100) {
      await AlertAsync(t('Home.alert.viewshedDistanceRange'));
      return;
    }
    if (isNaN(observerHeight) || observerHeight < 0 || observerHeight > 1000) {
      await AlertAsync(t('Home.alert.viewshedHeightRange'));
      return;
    }
    // スナップ候補があり選択が維持されていれば、既存ポイントの正確な座標を中心にし、
    // ポイント名を観測点レコードの備考に記録する
    const snapped = viewshedUseSnap && viewshedSnapPoint !== null ? viewshedSnapPoint : null;
    const observer = snapped ? snapped.coordinate : viewshedTarget;
    setViewshedTarget(null);
    setViewshedSnapPoint(null);
    setIsLoading(true);
    try {
      const { isOK, message, result } = await calcViewshedPreview(observer, distanceKm, observerHeight);
      setIsLoading(false);
      if (isOK && result !== undefined) {
        addViewshedResult(result);
      } else {
        await AlertAsync(message);
      }
    } catch (e) {
      setIsLoading(false);
      await AlertAsync(getErrorMessage(e));
    }
  }, [
    viewshedTarget,
    viewshedDistanceKm,
    viewshedObserverHeight,
    viewshedUseSnap,
    viewshedSnapPoint,
    addViewshedResult,
  ]);

  const pressViewshedCancel = useCallback(() => {
    setViewshedTarget(null);
    setViewshedSnapPoint(null);
  }, []);

  //編集レイヤ選択ダイアログの「新規レイヤを作成」からLayerEditへ遷移する
  const onRequestCreateLayer = useCallback(
    (featureType: 'POINT' | 'LINE' | 'POLYGON') => {
      openSheet(2);
      navigateToSplit('LayerEdit', {
        previous: 'Layers',
        targetLayer: { ...TEMPLATE_LAYER, id: ulid(), type: featureType },
        isEdited: true,
      });
    },
    [navigateToSplit, openSheet]
  );

  //編集レイヤの確認・切替（描画ツール選択時のチェックとツールバーのチップから使う）
  const { layerSelectProps, ensureEditableLayer, openLayerSwitcher } = useEditableLayerSelection({
    onRequestCreateLayer,
  });

  /**
   * 作図ツール選択時の編集可否チェック。
   * 編集レイヤがなければ選択ダイアログで選ばせてactive化し、非表示なら表示確認をしてそのまま続行できる
   */
  const checkEditableLayerForDraw = useCallback(
    async (type: 'POINT' | 'LINE' | 'POLYGON') => ensureEditableLayer(type),
    [ensureEditableLayer]
  );

  /**
   * マップメモの編集可否チェック（設定モーダルを開く前やツール選択時に使う）。
   * マップメモはアクティブなラインレイヤに保存されるため、LINEレイヤの選択フローに統合
   */
  const checkEditableMapMemo = useCallback(async () => ensureEditableLayer('MEMO'), [ensureEditableLayer]);

  //編集レイヤ（ツールパレットの組み立てに使う）
  const editingLayer = useMemo(() => {
    switch (featureButton) {
      case 'LINE':
        return activeLineLayer;
      case 'POLYGON':
        return activePolygonLayer;
      default:
        return undefined;
    }
  }, [activeLineLayer, activePolygonLayer, featureButton]);

  //区分を選ぶパレット（植生図）で「次に描く区分」を決める。色分けに使うフィールドの既定値を
  //書き換えるので、手書きでもプロットでも新しく作るレコードにその区分が入る
  //選択肢を新しく足す。色分けに使うフィールドなら色も一緒に入れて、そのまま次に描く値にする
  const addFieldValue = useCallback(
    (fieldName: string, value: string, color: string, code: string) => {
      if (editingLayer === undefined) return;
      const field = editingLayer.field.find((f) => f.name === fieldName);
      if (field === undefined) return;
      if ((field.list ?? []).some((item) => item.value === value)) return;
      dispatch(
        updateLayerAction({
          ...editingLayer,
          colorStyle:
            fieldName === editingLayer.colorStyle.fieldName
              ? { ...editingLayer.colorStyle, colorList: [...editingLayer.colorStyle.colorList, { value, color }] }
              : editingLayer.colorStyle,
          field: editingLayer.field.map((f) =>
            f.name === fieldName
              ? {
                  ...f,
                  //customFieldValueは選択肢のコード（「<属性名>コード」へ一緒に入る）
                  list: [...(f.list ?? []), { value, isOther: false, customFieldValue: code }],
                  defaultValue: value,
                }
              : f
          ),
        })
      );
    },
    [dispatch, editingLayer]
  );

  //区分の名前・色を変える。名前を変えた場合は、その区分で保存済みのレコードの値も置き換える
  //（置き換えないと色分けから外れて透明になり、集計もばらける）
  const updateFieldValue = useCallback(
    (fieldName: string, oldValue: string, newValue: string, color: string, code: string) => {
      if (editingLayer === undefined || newValue === '') return;
      dispatch(
        updateLayerAction({
          ...editingLayer,
          colorStyle:
            fieldName === editingLayer.colorStyle.fieldName
              ? {
                  ...editingLayer.colorStyle,
                  colorList: editingLayer.colorStyle.colorList.map((c) =>
                    c.value === oldValue ? { value: newValue, color } : c
                  ),
                }
              : editingLayer.colorStyle,
          field: editingLayer.field.map((f) =>
            f.name === fieldName
              ? {
                  ...f,
                  list: (f.list ?? []).map((item) =>
                    item.value === oldValue ? { ...item, value: newValue, customFieldValue: code } : item
                  ),
                  defaultValue: f.defaultValue === oldValue ? newValue : f.defaultValue,
                }
              : f
          ),
        })
      );
      if (newValue === oldValue) return;
      fullDataSet
        .filter((d) => d.layerId === editingLayer.id)
        .forEach((d) => {
          const targets = d.data.filter((record) => record.field[fieldName] === oldValue);
          if (targets.length === 0) return;
          // 他人・テンプレートの名義の写しは手元の表示をそろえるだけ（アップロードされず、取得で元に戻る）。
          // 所有権の規則（modules/recordOwnership）を通すと、管理者なら区分名の変更だけで全員分を引き継いでしまう
          const updateAction =
            d.userId === undefined || d.userId === user.uid ? updateRecordsAction : updateRecordsLocallyAction;
          dispatch(
            updateAction({
              layerId: d.layerId,
              userId: d.userId,
              // 値を書き換えたので更新日時も進める（同期で書き換え前の版に負けないように）
              data: targets.map((record) => ({
                ...record,
                field: { ...record.field, [fieldName]: newValue },
                updatedAt: Date.now(),
              })),
            })
          );
        });
    },
    [dispatch, editingLayer, fullDataSet, user.uid]
  );

  //区分を選択肢から消す。保存済みのレコードの値はそのまま残す（消すとデータが失われるため）
  const deleteFieldValue = useCallback(
    (fieldName: string, value: string) => {
      if (editingLayer === undefined) return;
      dispatch(
        updateLayerAction({
          ...editingLayer,
          colorStyle:
            fieldName === editingLayer.colorStyle.fieldName
              ? {
                  ...editingLayer.colorStyle,
                  colorList: editingLayer.colorStyle.colorList.filter((c) => c.value !== value),
                }
              : editingLayer.colorStyle,
          field: editingLayer.field.map((f) =>
            f.name === fieldName
              ? {
                  ...f,
                  list: (f.list ?? []).filter((item) => item.value !== value),
                  defaultValue: f.defaultValue === value ? undefined : f.defaultValue,
                }
              : f
          ),
        })
      );
    },
    [dispatch, editingLayer]
  );

  //植生図で区分未選択のままツールを押したとき、先に選択モーダルで選んでもらうための保留ツール
  const [pendingPaletteDrawTool, setPendingPaletteDrawTool] = useState<DrawToolType | undefined>(undefined);

  //色分けに使う区分が未選択か。選択直後はclosureのレイヤが古いことがあるので最新の状態で判定する
  const isPaletteColorValueEmpty = useCallback(
    (layerId: string): boolean =>
      dispatch((_thunkDispatch: AppDispatch, getState: () => RootState) => {
        const layer = getState().layers.find((l) => l.id === layerId);
        if (layer === undefined || layer.colorStyle.colorType !== 'CATEGORIZED') return false;
        const field = layer.field.find((f) => f.name === layer.colorStyle.fieldName);
        if (field === undefined) return false;
        return typeof field.defaultValue !== 'string' || field.defaultValue === '';
      }),
    [dispatch]
  );

  //属性を未選択へ戻す（確定後に次の個体を選び直すため）
  const clearPaletteFieldValues = useCallback(
    (layerId: string) => {
      dispatch((thunkDispatch: AppDispatch, getState: () => RootState) => {
        const layer = getState().layers.find((l) => l.id === layerId);
        if (layer === undefined) return;
        //選択肢と一緒に入るコードも戻す（区分なしなのに前のコードが残ったまま描かれるのを防ぐ）
        const codeFieldIds = layer.field
          .map((f) => resolveCodeField(layer, f)?.id)
          .filter((id): id is string => id !== undefined);
        const shouldClear = (f: LayerType['field'][0]) => f.list !== undefined || codeFieldIds.includes(f.id);
        if (!layer.field.some((f) => shouldClear(f) && (f.defaultValue ?? '') !== '')) return;
        thunkDispatch(
          updateLayerAction({
            ...layer,
            field: layer.field.map((f) => (shouldClear(f) ? { ...f, defaultValue: '' } : f)),
          })
        );
      });
    },
    [dispatch]
  );

  //植生図の区分は、タブ（ポイント/ライン/ポリゴン/メモ）や編集レイヤを切り替えたら未選択へ戻す。
  //ツールボタン（追加⇔手書き等）の持ち替えではリセットしない（同じ区分を続けて描く）
  const prevEditingLayerRef = useRef<{ id: string; toolPalette?: LayerType['toolPalette'] } | undefined>(undefined);
  //飛翔図のレイヤへ入る直前のペン設定。離れたらこれへ戻す（作図監査 E-L10）
  const currentPenSettingsRef = useRef<PenSettingsType>({ penColor, currentPenWidth, arrowStyle });
  currentPenSettingsRef.current = { penColor, currentPenWidth, arrowStyle };
  const penBeforeHisyouRef = useRef<PenSettingsType | undefined>(undefined);
  useEffect(() => {
    const prev = prevEditingLayerRef.current;
    if (prev !== undefined && prev.id !== editingLayer?.id) {
      if (prev.toolPalette === 'VEGETATION') clearPaletteFieldValues(prev.id);
    }
    //飛翔図のパレットはペンに設定（太さ・矢印・種名の色）を焼き込む。普通のラインレイヤには
    //それらを変えるボタンが無いため、持ち越すと矢印付きのまま直せなくなる。
    //（矢印は色分けが個別でないレイヤでもレコードへ保存される）。離れたら入る前の設定へ戻す
    const { saved, restore } = nextHisyouPenState(
      prev?.toolPalette,
      editingLayer?.toolPalette,
      currentPenSettingsRef.current,
      penBeforeHisyouRef.current
    );
    penBeforeHisyouRef.current = saved;
    if (restore !== undefined) {
      setArrowStyle(restore.arrowStyle);
      setPenWidth(restore.currentPenWidth);
      restorePenColor(restore.penColor);
    }
    prevEditingLayerRef.current =
      editingLayer === undefined ? undefined : { id: editingLayer.id, toolPalette: editingLayer.toolPalette };
  }, [editingLayer, clearPaletteFieldValues, restorePenColor, setArrowStyle, setPenWidth]);

  const selectFieldValues = useCallback(
    (values: { [fieldName: string]: string }) => {
      const layerId = editingLayer?.id;
      if (layerId === undefined) return;
      //選択肢の追加直後など、closureのレイヤが古いことがあるので最新のレイヤへ反映する
      dispatch((thunkDispatch: AppDispatch, getState: () => RootState) => {
        const layer = getState().layers.find((l) => l.id === layerId);
        if (layer === undefined) return;
        //レイヤ設定で「コードの入れ先」を決めてあるフィールドは、選択肢のコードを一緒に入れる。
        //植生図で区分を選ぶだけで区分コードが入る
        const codeValues: { [fieldId: string]: string | number } = {};
        Object.entries(values).forEach(([name, value]) => {
          const field = layer.field.find((f) => f.name === name);
          if (field === undefined) return;
          const codeField = resolveCodeField(layer, field);
          if (codeField === undefined) return;
          const item = field.list?.find((i) => i.value === value);
          codeValues[codeField.id] = toCodeFieldValue(item?.customFieldValue, codeField.format);
        });
        thunkDispatch(
          updateLayerAction({
            ...layer,
            field: layer.field.map((f) => {
              if (values[f.name] !== undefined) return { ...f, defaultValue: values[f.name] };
              if (codeValues[f.id] !== undefined) return { ...f, defaultValue: codeValues[f.id] };
              return f;
            }),
          })
        );
      });
    },
    [dispatch, editingLayer?.id]
  );

  //ツールバーのチップに表示する編集レイヤ名
  const editingLayerName = useMemo(() => {
    switch (featureButton) {
      case 'POINT':
        return activePointLayer?.name;
      case 'LINE':
        return activeLineLayer?.name;
      //メモは専用レイヤに固定なので、切り替え先のない保存先として名前だけ出す
      case 'MEMO':
        return activeMemoLayer?.name;
      case 'POLYGON':
        return activePolygonLayer?.name;
      default:
        return undefined;
    }
  }, [activeLineLayer?.name, activeMemoLayer?.name, activePointLayer?.name, activePolygonLayer?.name, featureButton]);

  //チップタップで編集レイヤを切り替える。作図中は破棄確認をしてから
  const pressEditingLayerButton = useCallback(async () => {
    if (featureButton === 'NONE') return;
    if (isEditingDraw || isEditingObject) {
      const ret = await ConfirmAsync(t('Home.confirm.discard'));
      if (!ret) return;
      revertErasedSymbols();
      resetDrawTools();
      setDrawTool('NONE');
    }
    await openLayerSwitcher(featureButton);
  }, [
    featureButton,
    isEditingDraw,
    isEditingObject,
    openLayerSwitcher,
    resetDrawTools,
    revertErasedSymbols,
    setDrawTool,
  ]);

  const selectMapMemoTool = useCallback(
    async (value: MapMemoToolType | undefined) => {
      setInfoToolActive(false);
      //中断中/描きかけのペンストロークが見えないまま残らないよう、切替前に確定して保存する
      flushPausedPenStroke();
      if (value === undefined) {
        setMapMemoTool('NONE');
      } else {
        //どのツールもマップメモの内容を書き換えるため、ブラシ・スタンプ・消しゴム含め全てで編集可否を確認する
        //（プロジェクト実行中のロック等も選択時に検出する）
        if (!(await checkEditableMapMemo())) return;
        //編集選択の選択状態が残っていれば破棄する。破棄なので未確定の記号削除も戻す（作図監査 E-M11）
        revertErasedSymbols();
        resetDrawTools();
        setDrawTool('NONE');
        setMapMemoTool(value);
      }
    },
    [
      checkEditableMapMemo,
      flushPausedPenStroke,
      resetDrawTools,
      revertErasedSymbols,
      setDrawTool,
      setInfoToolActive,
      setMapMemoTool,
    ]
  );

  const selectInfoTool = useCallback(
    async (value: InfoToolType | undefined) => {
      if (value === undefined) {
        setInfoToolActive(false);
        toggleTerrain(true);
      } else {
        setInfoToolActive(true);
        setCurrentInfoTool(value);
        toggleTerrain(false);
        if (Platform.OS !== 'web') await toggleHeadingUp(false);
      }
      flushPausedPenStroke();
      //作図の破棄にあたるので、未確定の記号削除も戻す（作図監査 E-M11）
      revertErasedSymbols();
      resetDrawTools();
      setDrawTool('NONE');
      setMapMemoTool('NONE');
    },
    [
      flushPausedPenStroke,
      resetDrawTools,
      revertErasedSymbols,
      setCurrentInfoTool,
      setDrawTool,
      setInfoToolActive,
      setMapMemoTool,
      toggleHeadingUp,
      toggleTerrain,
    ]
  );

  /************** select button ************/

  const closeMapMemoSettings = useCallback(() => {
    setVisibleMapMemoSettings(false);
  }, [setVisibleMapMemoSettings]);

  /**
   * 手書きペン用に設定モーダルを開く。編集可否はツール選択時に確認済みのためそのまま開く
   */
  const openHandwritingSettingsTab = useCallback(
    (tab: MapMemoToolGroupType) => {
      setMapMemoSettingsTab(tab);
      setVisibleMapMemoSettings(true);
    },
    [setMapMemoSettingsTab, setVisibleMapMemoSettings]
  );

  //アクティブレイヤの色分けが「個別（_strokeColor参照）」か。
  //trueなら色・太さボタンを常時表示し、通常の作図（プロット・フリーハンド）にも現在の色・太さを反映する
  const isIndividualStyleLayer = useMemo(() => {
    const layer =
      featureButton === 'LINE' ? activeLineLayer : featureButton === 'POLYGON' ? activePolygonLayer : undefined;
    return (
      layer !== undefined &&
      layer.colorStyle.colorType === 'INDIVIDUAL' &&
      layer.colorStyle.fieldName === '__CUSTOM' &&
      layer.colorStyle.customFieldValue === '_strokeColor'
    );
  }, [activeLineLayer, activePolygonLayer, featureButton]);

  //個別色レイヤへの通常作図で新規レコードに反映する現在の色・太さ（saveLine/savePolygonに渡す）
  const currentDrawStyle = useMemo(
    () => ({
      strokeColor: penColor,
      strokeWidth: penWidth,
      //LINEでは矢印設定も通常作図（プロット）の新規レコードへ反映する
      strokeStyle: featureButton === 'LINE' ? arrowStyle : 'NONE',
      stamp: '',
      zoom: toMemoZoom(mapRegion.zoom),
    }),
    [penColor, penWidth, arrowStyle, featureButton, mapRegion.zoom]
  );

  //手書きペンの描画スタイル。レイヤの色分けが個別なら現在のペン設定、
  //そうでなければレイヤのスタイルに従う（単一色はその色、それ以外は無彩色でプレビューし、保存時に色・太さは書かない）
  const handwritingPenStyleParam = useMemo(() => {
    if (isIndividualStyleLayer) {
      return { strokeColor: penColor, strokeWidth: penWidth, arrowStyle, isStraightStyle, snapWithLine };
    }
    const layer = featureButton === 'POLYGON' ? activePolygonLayer : activeLineLayer;
    const strokeColor =
      layer !== undefined && layer.colorStyle.colorType === 'SINGLE'
        ? (hex2rgba(layer.colorStyle.color) ?? 'rgba(0,0,0,0.7)')
        : 'rgba(0,0,0,0.7)';
    return {
      strokeColor,
      strokeWidth: layer?.colorStyle.lineWidth ?? 1.5,
      arrowStyle,
      isStraightStyle,
      snapWithLine,
    };
  }, [
    isIndividualStyleLayer,
    penColor,
    penWidth,
    arrowStyle,
    isStraightStyle,
    snapWithLine,
    featureButton,
    activeLineLayer,
    activePolygonLayer,
  ]);

  //編集選択（タップ選択・なげなわ）中に色・太さ・矢印を変更したか（項目別）。
  //操作した項目だけを確定時に選択オブジェクトへ反映する（プロパティパネル方式）。
  //形だけの変形や、太さだけ変えたときに色まで塗り替わらないようにするためのフラグ
  const selectionStyleChanged = useRef({ color: false, width: false, arrow: false });
  const prevSelectionStyle = useRef({ penColor, penWidth, arrowStyle });
  useEffect(() => {
    if (isSelectedDraw || isAreaSelected) {
      if (prevSelectionStyle.current.penColor !== penColor) selectionStyleChanged.current.color = true;
      if (prevSelectionStyle.current.penWidth !== penWidth) selectionStyleChanged.current.width = true;
      if (prevSelectionStyle.current.arrowStyle !== arrowStyle) selectionStyleChanged.current.arrow = true;
    } else {
      selectionStyleChanged.current = { color: false, width: false, arrow: false };
    }
    prevSelectionStyle.current = { penColor, penWidth, arrowStyle };
  }, [penColor, penWidth, arrowStyle, isSelectedDraw, isAreaSelected]);

  //スタイル設定モーダルからの変更を直接マークするラッパー。
  //選択オブジェクトの値からグローバル設定と同じ値へ変更した場合、stateが変わらず
  //上のeffectの差分検知では拾えないため（例: 連続して複数のオブジェクトに同じ矢印を設定）。
  //マークと同時に画面上の選択オブジェクトへ即時反映する（キャンセルで元に戻る）
  //新規手書きの描画済みストロークにもプレビューを効かせる（編集選択に限らずセッション中は反映）
  const canPreviewSelectionStyle = isSelectedDraw || isEditingDraw || isEditingObject;
  const setPenWidthMarked = useCallback(
    (width: PenWidthType) => {
      if (isSelectedDraw) selectionStyleChanged.current.width = true;
      if (canPreviewSelectionStyle) {
        applySelectionStylePreview({ strokeWidth: penWidthTypeToNumber(width) });
      }
      setPenWidth(width);
    },
    [applySelectionStylePreview, canPreviewSelectionStyle, isSelectedDraw, setPenWidth]
  );
  const setArrowStyleMarked = useCallback(
    (style: ArrowStyleType) => {
      if (isSelectedDraw) selectionStyleChanged.current.arrow = true;
      if (canPreviewSelectionStyle) applySelectionStylePreview({ strokeStyle: style });
      setArrowStyle(style);
    },
    [applySelectionStylePreview, canPreviewSelectionStyle, isSelectedDraw, setArrowStyle]
  );
  const selectPenColorMarked = useCallback(
    (hue: number, sat: number, val: number, alpha: number) => {
      if (isSelectedDraw) selectionStyleChanged.current.color = true;
      if (canPreviewSelectionStyle) applySelectionStylePreview({ strokeColor: hsv2rgbaString(hue, sat, val, alpha) });
      selectPenColor(hue, sat, val, alpha);
    },
    [applySelectionStylePreview, canPreviewSelectionStyle, isSelectedDraw, selectPenColor]
  );

  //単一オブジェクト選択中はそのオブジェクトの色・太さを設定UIの初期値にする（プロパティパネル方式）。
  //選択しただけではペンのグローバル設定は変えない（設定UIを開いたときだけ初期値として現れる）
  const selectedSingleObjectStyle = (() => {
    if (!isSelectedDraw) return undefined;
    const selected = drawLine.current.filter((line) => line.record !== undefined);
    if (selected.length !== 1) return undefined;
    const field = selected[0].record!.field;
    const color = typeof field._strokeColor === 'string' && field._strokeColor !== '' ? field._strokeColor : undefined;
    const width = typeof field._strokeWidth === 'number' ? field._strokeWidth : undefined;
    const widthType: PenWidthType | undefined =
      width === undefined
        ? undefined
        : width <= 3
          ? 'PEN_THIN'
          : width <= 7
            ? 'PEN_MEDIUM'
            : width <= 14
              ? 'PEN_THICK'
              : 'PEN_EXTRA_THICK';
    //_strokeStyleはブラシ種別も入るため、矢印値のときだけ初期表示に使う
    const objArrowStyle: ArrowStyleType | undefined =
      field._strokeStyle === 'NONE' || field._strokeStyle === 'ARROW_END' || field._strokeStyle === 'ARROW_BOTH'
        ? field._strokeStyle
        : undefined;
    return { color, widthType, arrowStyle: objArrowStyle };
  })();
  const colorPickerColor = selectedSingleObjectStyle?.color ?? penColor;

  const selectFeatureButton = useCallback(
    (value: FeatureButtonType) => {
      //中断中/描きかけのペンストロークが見えないまま残らないよう、タブ切替前に確定して保存する
      flushPausedPenStroke();
      //以降は作図の描きかけを破棄する。画面のタブボタンから押されたときは
      //pressFeatureButton側で確認を取ってからここへ来る
      setDrawTool('NONE');
      setMapMemoTool('NONE');
      toggleTerrain(value === 'NONE');
      setFeatureButton(value);
      //描きかけの破棄なので、このセッションで消した保存済みの行動記号も戻す（キャンセルと同じ扱い）
      revertErasedSymbols();
      resetDrawTools();
      clearMapMemoHistory();
      if (Platform.OS !== 'web') toggleHeadingUp(false);
    },
    [
      flushPausedPenStroke,
      setDrawTool,
      setMapMemoTool,
      toggleTerrain,
      setFeatureButton,
      revertErasedSymbols,
      resetDrawTools,
      clearMapMemoHistory,
      toggleHeadingUp,
    ]
  );

  //画面のタブボタン用。作図の描きかけがあれば破棄してよいか確認する
  //（位置編集の終了や軌跡記録の開始など、プログラムから切り替える場合は確認しない）
  //破棄確認は「画面に残っている描きかけ（座標を持つオブジェクト）」があるかで判断する。
  //フラグ（isEditingDraw）は点を置いた時点で立ったまま元に戻しても下がらないため、
  //何も無くなった後にも「変更を破棄しますか？」が出てしまう
  const hasUnsavedDrawing = useCallback(() => drawLine.current.some((line) => line.xy.length > 0), [drawLine]);

  const pressFeatureButton = useCallback(
    async (value: FeatureButtonType) => {
      if (hasUnsavedDrawing()) {
        const ret = await ConfirmAsync(t('Home.confirm.discard'));
        if (!ret) return;
      }
      selectFeatureButton(value);
    },
    [hasUnsavedDrawing, selectFeatureButton]
  );

  //位置編集を終えた直後にもう一度「位置」を押すと、遅らせている後始末が次の位置編集の最中に走り、
  //作図ボタンが全部消えて抜けられなくなる。次の位置編集に入るときに取り消せるよう控えておく
  const finishEditPositionTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const finishEditPosition = useCallback(
    async (skipConfirm = false) => {
      // 座標がある場合は確認メッセージを表示（skipConfirmがtrueの場合はスキップ）
      if (!skipConfirm && route.params?.withCoord) {
        const ret = await ConfirmAsync(t('Home.confirm.discardEditPosition'));
        if (!ret) return;
      }

      openSheet(2);
      if (finishEditPositionTimerRef.current !== undefined) clearTimeout(finishEditPositionTimerRef.current);
      finishEditPositionTimerRef.current = setTimeout(() => {
        finishEditPositionTimerRef.current = undefined;
        //onPressMapViewでInfoToolがアクティブになるのを防ぐためSetTimeoutで遅延させる
        selectFeatureButton('NONE');
      }, 500);

      navigation.setParams({ mode: undefined });
    },
    [openSheet, navigation, route.params?.withCoord, selectFeatureButton]
  );

  const addLocationPoint = useCallback(async () => {
    if (Platform.OS === 'web') {
      // Web版はGeolocateControl（地図の現在地ボタン）経由のライブ現在地のみ使用できる。
      // BackgroundGeolocationのフォールバック取得が無いため、現在地未取得なら中断する
      if (gpsState === 'off' || currentLocation === null) {
        await AlertAsync(t('Home.alert.gps'));
        return;
      }
    } else if (gpsState === 'off' && trackingState === 'off') {
      await AlertAsync(t('Home.alert.gps'));
      return;
    }

    // データ編集の「位置を編集」から来たときは、新しいポイントを作らず編集中のポイントの位置を現在地にする
    const editTarget =
      route.params?.mode === 'editPosition' && route.params.layer !== undefined && route.params.record !== undefined
        ? { layer: route.params.layer, record: route.params.record }
        : undefined;
    if (editTarget) {
      //他のメンバー・テンプレートの記録の位置は、管理者以外は変えられない（同期監査 L1。データ編集の「位置」と同じ扱い）
      const modifiable = checkRecordsModifiable(editTarget.layer, [editTarget.record], 'edit');
      if (!modifiable.isOK) {
        await AlertAsync(modifiable.message);
        finishEditPosition(true);
        return;
      }
    }
    const confirmMessage = t(editTarget ? 'Home.confirm.updateLocationPoint' : 'Home.confirm.addLocationPoint');

    // 確認アラートを表示（スマホでは平均化測位も選べる。外部GNSS受信機の使用中はその位置、それ以外は内蔵GPSを平均する）
    let averaged: LocationType | undefined;
    if (Platform.OS !== 'web') {
      const choice = await AddLocationPointConfirmAsync(confirmMessage, editTarget !== undefined);
      if (choice === 'cancel') return;
      if (choice === 'average') {
        await waitForModalTransition();
        averaged = await requestGnssAveragingAsync(isExternalFixActive() ? 'external' : 'internal');
        if (averaged === undefined) return;
      }
    } else {
      const ret = await ConfirmAsync(confirmMessage);
      if (!ret) {
        return;
      }
    }

    // GPS ON（follow/show）または軌跡記録中は、保持済みのライブ現在地を渡す。
    // 記録中に getCurrentPosition を呼ぶとiOSで古い位置（軌跡開始地点）が返る不具合の回避。
    // 衛星捕捉中（stale=キャッシュ位置表示中）は古い座標を登録しないよう渡さない
    // （従来この時間帯はcurrentLocationがnullだったため挙動維持）。
    // 外部GNSS受信機の切断・途絶後に残った外部位置も渡さず、測り直す（軌跡監査 T-L11）。
    const preferred =
      averaged ??
      ((gpsState !== 'off' || trackingState === 'on') && !isLocationStale
        ? dropInactiveExternalLocation(currentLocation)
        : undefined);
    if (editTarget) {
      const location = preferred ?? (await getCurrentPoint());
      if (!location) {
        await AlertAsync(t('hooks.message.turnOnGPS'));
        return;
      }
      updatePointPosition(editTarget.layer, editTarget.record, location);
      finishEditPosition(true);
      return;
    }
    const { isOK, message, layer, record } = await addCurrentPoint(preferred);
    if (!isOK || layer === undefined || record === undefined) {
      await AlertAsync(message);
    } else {
      openSheet(2);

      navigateToSplit?.('DataEdit', {
        previous: 'Data',
        targetData: record,
        targetLayer: layer,
      });
    }
  }, [
    openSheet,
    addCurrentPoint,
    currentLocation,
    isLocationStale,
    gpsState,
    navigateToSplit,
    trackingState,
    route.params?.mode,
    route.params?.layer,
    route.params?.record,
    getCurrentPoint,
    updatePointPosition,
    finishEditPosition,
    checkRecordsModifiable,
  ]);

  const handleAddLocationPoint = useCallback(async () => {
    await addLocationPoint();
  }, [addLocationPoint]);

  //編集のキャンセル。ドローツールをオフにする操作と同じ後始末を行う。
  //現在のツールに依存しないので、地図移動ツールへ持ち替えている間のキャンセルでも使える
  const cancelDraw = useCallback(async () => {
    //描きかけが画面に残っているときだけ確認する（フラグではなく中身で判断する）
    if (hasUnsavedDrawing()) {
      const ret = await ConfirmAsync(t('Home.confirm.discard'));
      if (!ret) return;
    }
    //行動記号の削除だけはタップ時点でストアへ確定しているので、キャンセルでは戻してから捨てる（作図監査 E-M11）
    revertErasedSymbols();
    resetDrawTools();
    setDrawTool('NONE');
    rememberToolBeforeMove(undefined);
    //飛翔図は1本＝1個体なので、やめたときも属性を未選択へ戻して選び直してもらう
    if (editingLayer?.toolPalette === 'HISYOU') clearPaletteFieldValues(editingLayer.id);
    if (route.params?.mode === 'editPosition') finishEditPosition(true);
  }, [
    clearPaletteFieldValues,
    editingLayer?.id,
    editingLayer?.toolPalette,
    finishEditPosition,
    hasUnsavedDrawing,
    rememberToolBeforeMove,
    resetDrawTools,
    revertErasedSymbols,
    route.params?.mode,
    setDrawTool,
  ]);

  const selectDrawTool = useCallback(
    async (value: DrawToolType) => {
      setInfoToolActive(false);
      if (isPointTool(value) || isLineTool(value) || isPolygonTool(value)) {
        if (currentDrawTool === value) {
          //ドローツールをオフ（編集のキャンセルもここを通る）
          await cancelDraw();
        } else {
          //ドローツールをオン

          if (isPointTool(value)) {
            if (!(await checkEditableLayerForDraw('POINT'))) return;

            //現在地ポイントは確認して即レコードを追加する操作なので、
            //ツールとして選択状態にはしない（setDrawToolを呼ばずに終了する）
            if (value === 'ADD_LOCATION_POINT') {
              await handleAddLocationPoint();
              return;
            }
            //await runTutrial(`POINTTOOL_${value}`);
          } else if (isLineTool(value)) {
            if (!(await checkEditableLayerForDraw('LINE'))) return;
            //await runTutrial(`LINETOOL_${value}`);
          } else if (isPolygonTool(value)) {
            if (!(await checkEditableLayerForDraw('POLYGON'))) return;
            //植生図は区分未選択のまま描き始めないよう、先に選択モーダルを開く（選んだらこのツールを有効にする）。
            //編集選択からの持ち替えは既存オブジェクトの続きなので開かない
            if (
              editingLayer?.toolPalette === 'VEGETATION' &&
              !isSelectedDraw &&
              !isEditingDraw &&
              !isEditingObject &&
              isPaletteColorValueEmpty(editingLayer.id)
            ) {
              setPendingPaletteDrawTool(value);
              return;
            }
            //await runTutrial(`POLYGONTOOL_${value}`);
          }

          //編集選択で選択済み・追加（プロット）で作成中のオブジェクトがあれば、手書きセッションの
          //ストロークに変換して手書きと同じ編集挙動（頂点マーカーなし・なぞって修正）にする
          if (isHandwritingTool(value) && (isSelectedDraw || isEditingDraw || isEditingObject)) {
            convertSelectionToHandwriting(handwritingPenStyleParam);
          }
          //逆に手書きセッションのストロークがあれば、プロット編集（ノード編集）へ変換する
          if (
            (value === 'PLOT_LINE' || value === 'PLOT_POLYGON') &&
            (isSelectedDraw || isEditingDraw || isEditingObject)
          ) {
            convertSessionToPlot(featureButton);
          }

          //LINEタブの消しゴム（メモツール）が残っていれば解除する（相互排他）。
          //描きかけのメモがあれば捨てずに確定してから解除する
          flushPausedPenStroke();
          setMapMemoTool('NONE');
          setDrawTool(value);
        }
      } else if (value === 'SELECT') {
        if (currentDrawTool === value) {
          //選択の解除は作図の破棄にあたるので、未確定の記号削除も戻す（作図監査 E-M11）
          revertErasedSymbols();
          resetDrawTools();
          setDrawTool('NONE');
        } else {
          if (featureButton === 'LINE') {
            if (!(await checkEditableLayerForDraw('LINE'))) return;
          } else if (featureButton === 'POLYGON') {
            if (!(await checkEditableLayerForDraw('POLYGON'))) return;
          } else if (featureButton === 'MEMO') {
            //マップメモの編集選択。描画ツールは解除する
            if (!(await checkEditableMapMemo())) return;
          }
          //消しゴム等のメモツールが残っていれば解除する（相互排他）
          flushPausedPenStroke();
          setMapMemoTool('NONE');
          setDrawTool(value);
          //await runTutrial('SELECTIONTOOL');
        }
      } else {
        if (value === 'MOVE') {
          if (currentDrawTool === value) {
            //もう一度押したら地図移動に切り替える前のツールへ戻す。
            //編集中に「押した同じボタンで戻れない」と、元のツールを探して押す必要があり気づきにくい
            setDrawTool(toolBeforeMoveRef.current ?? 'NONE');
            rememberToolBeforeMove(undefined);
          } else {
            //戻り先を覚えておく（作図・編集用のツールのときだけ。NONE等は覚えない）
            rememberToolBeforeMove(
              isPlotTool(currentDrawTool) || isHandwritingTool(currentDrawTool) || currentDrawTool === 'SELECT'
                ? currentDrawTool
                : undefined
            );
            setDrawTool(value);
          }
        }
      }
    },
    [
      cancelDraw,
      checkEditableLayerForDraw,
      checkEditableMapMemo,
      flushPausedPenStroke,
      isPaletteColorValueEmpty,
      editingLayer?.id,
      editingLayer?.toolPalette,
      convertSelectionToHandwriting,
      convertSessionToPlot,
      currentDrawTool,
      featureButton,
      handleAddLocationPoint,
      handwritingPenStyleParam,
      isEditingDraw,
      isEditingObject,
      isSelectedDraw,
      rememberToolBeforeMove,
      resetDrawTools,
      revertErasedSymbols,
      setDrawTool,
      setInfoToolActive,
      setMapMemoTool,
    ]
  );

  /**************** press ******************/

  const pressUndoDraw = useCallback(async () => {
    const finished = undoDraw();
    if (route.params?.mode === 'editPosition') {
      if (finished) finishEditPosition(true);
    }
  }, [finishEditPosition, route.params?.mode, undoDraw]);

  const pressRedoDraw = useCallback(() => {
    redoDraw();
  }, [redoDraw]);

  //undo/redoの統一ハンドラ。メモモードの通常時はメモ書き込み履歴、
  //それ以外（作図モード、メモの編集選択操作中）は作図編集のundoを使う
  const usesDrawHistory =
    (featureButton !== 'MEMO' && !isEraserTool(currentMapMemoTool)) || currentDrawTool === 'SELECT' || isSelectedDraw;
  const isUndoAvailable = usesDrawHistory ? isDrawUndoable : isUndoable;
  const isRedoAvailable = usesDrawHistory ? isDrawRedoable : isRedoable;
  const pressUndo = useCallback(async () => {
    if (usesDrawHistory) {
      await pressUndoDraw();
    } else {
      pressUndoMapMemo();
    }
  }, [pressUndoDraw, pressUndoMapMemo, usesDrawHistory]);
  const pressRedo = useCallback(() => {
    if (usesDrawHistory) {
      pressRedoDraw();
    } else {
      pressRedoMapMemo();
    }
  }, [pressRedoDraw, pressRedoMapMemo, usesDrawHistory]);

  const pressSaveDraw = useCallback(async () => {
    let result;
    //プロパティパネル方式: 選択中に操作した項目（色・太さ）だけを選択オブジェクトへ反映する。
    //操作していなければ形だけの変形（スタイル保持）。設定UIを開くと選択オブジェクトの値が初期表示される
    const applyStyleToSelected = isSelectedDraw ? { ...selectionStyleChanged.current } : undefined;
    if (featureButton === 'POINT') {
      result = savePoint();
    } else if (featureButton === 'LINE' || featureButton === 'MEMO') {
      //マップメモの編集選択もラインレコードとして保存する
      result = saveLine(currentDrawStyle, applyStyleToSelected);
    } else if (featureButton === 'POLYGON') {
      result = savePolygon(currentDrawStyle, applyStyleToSelected);
    }
    selectionStyleChanged.current = { color: false, width: false, arrow: false };
    if (result === undefined) return false;
    const { isOK, message, layer, recordSet } = result;
    if (!isOK) {
      Alert.alert('', message);
      return false;
    }
    // console.log('🔍 pressSaveDraw - layer:', layer?.name, 'type:', layer?.type, 'id:', layer?.id);
    //手書きも確定でツールをオフにする（新規バッチ・編集選択とも）。DataEditオープンは下の共通処理
    setDrawTool('NONE');
    //飛翔図は1本＝1個体なので、確定したら種名・性別・齢を未選択へ戻して選び直してもらう
    if (layer?.toolPalette === 'HISYOU') clearPaletteFieldValues(layer.id);
    if (route.params?.mode === 'editPosition') {
      navigation.setParams({ mode: undefined });
    }
    // 編集選択の場合はボトムシートを開かない。
    // 飛翔図・植生図は続けて何本・何面も描くので、確定のたびにデータ編集が開くと作業が途切れる
    if (
      !isSelectedDraw &&
      layer !== undefined &&
      layer.toolPalette === undefined &&
      recordSet !== undefined &&
      recordSet.length > 0
    ) {
      openSheet(2);
      navigateToSplit?.('DataEdit', {
        previous: 'Data',
        targetData: recordSet[0],
        targetLayer: layer,
      });
    }
    return true;
  }, [
    clearPaletteFieldValues,
    currentDrawStyle,
    openSheet,
    featureButton,
    isSelectedDraw,
    navigation,
    navigateToSplit,
    route.params?.mode,
    savePoint,
    saveLine,
    savePolygon,
    setDrawTool,
  ]);

  // ダウンロード対象の地図リスト（選択地図 > 全地図 > 従来の単一地図）
  // 可視領域用DEM（疑似地図・Redux tileMaps非登録）は、明示選択時と「すべての地図」時に合成して含める
  const downloadTargetMaps = useMemo(() => {
    if (selectedTileMapIds.length > 0 || route.params?.mode === 'download') {
      // 選択画面と同じ条件（isDownloadableTileMap）で絞る。「すべての地図」はダウンロード可能な全ての地図
      return tileMapsForDownloadScreen(tileMaps, selectedTileMapIds, getDemTileMap());
    }
    return route.params?.tileMap !== undefined ? [route.params.tileMap] : [];
  }, [route.params?.mode, route.params?.tileMap, selectedTileMapIds, tileMaps]);

  // PMTiles はアーカイブのズーム範囲だけを、ヘッダーの種別（ベクタ/ラスタ）で決めた上限まで取るので、
  // 見積もりもヘッダーの範囲と種別で数える
  const pmtilesArchiveInfos = usePmtilesZoomRanges(downloadTargetMaps);

  // ズームレベルではなく推定タイル数でダウンロード可否を判定する（地図ごとの実際の取得範囲に自動で追従）
  const estimatedTileCount = useMemo(
    () =>
      estimateDownloadTileCount(
        boundsFromCoords(downloadArea.coords),
        downloadTargetMaps,
        pmtilesArchiveInfos.zoomRanges,
        pmtilesArchiveInfos.isVectors
      ),
    [downloadArea.coords, downloadTargetMaps, pmtilesArchiveInfos]
  );
  const isDownloadPossible = estimatedTileCount <= DOWNLOAD_TILE_COUNT_LIMIT;

  const pressDownloadTiles = useCallback(async () => {
    if (estimatedTileCount > DOWNLOAD_TILE_COUNT_LIMIT) {
      await AlertAsync(t('Home.alert.tooManyTiles'));
      return;
    }
    if (estimatedTileCount > DOWNLOAD_TILE_COUNT_CONFIRM) {
      const estimatedMB = Math.round(estimatedTileCount * ESTIMATED_TILE_SIZE_MB);
      const ok = await ConfirmAsync(
        t('Home.confirm.downloadTiles', {
          tileCount: estimatedTileCount.toLocaleString(),
          size: estimatedMB.toLocaleString(),
        })
      );
      if (!ok) return;
    }

    if (selectedTileMapIds.length > 0 || route.params?.mode === 'download') {
      await downloadMultipleTiles(zoom, downloadTargetMaps);
    } else {
      // 従来の単一地図ダウンロード
      downloadTiles(zoom);
    }
  }, [
    downloadTargetMaps,
    downloadTiles,
    downloadMultipleTiles,
    estimatedTileCount,
    route.params?.mode,
    selectedTileMapIds,
    zoom,
  ]);

  const pressStopDownloadTiles = useCallback(() => {
    stopDownloadTiles();
  }, [stopDownloadTiles]);

  const pressCompass = useCallback(async () => {
    if (isInfoToolActive) return;
    if (featureButton !== 'NONE') return;
    // 3D中はヘディングアップにせず、タップで北が上に戻るだけにする
    if (Platform.OS !== 'web' && isTerrainActive) {
      // 眺望中だけは、視線の方位を端末の向きに合わせるモードを入切する。
      // 解除しても北へは戻さない（見ていた方角のまま止める）。
      // 眺望は選んだ地点に立つ視点で現在地を使わないので、GPSは起動しない
      if (terrain3dVistaStore.getSnapshot().active) {
        if (headingUp) {
          await toggleHeadingUp(false, false);
          return;
        }
        if ((await confirmLocationPermission()) !== 'granted') return;
        await toggleHeadingUp(true);
        return;
      }
      const handle = mapViewRef.current;
      if (isTerrain3DHandle(handle)) handle.animateCamera({ heading: 0 }, { duration: 300 });
      return;
    }
    // 手で回した地図はタップで北へ戻すだけにする（3Dと同じ）。ヘディングアップへは北が上の状態から入る
    if (!headingUp && isMapRotated(mapHeadingStore.getSnapshot())) {
      const handle = mapViewRef.current;
      if (isMapView(handle)) handle.animateCamera({ heading: 0 }, { duration: 300 });
      return;
    }
    if (headingUp) {
      // オフは権限チェック・GPSサービス再同期を通さず即座に北向きへ戻す。
      // GPS状態は変更しない（follow中にshowへ降格させない）。
      await toggleHeadingUp(false);
      return;
    }
    if ((await confirmLocationPermission()) !== 'granted') return;
    // 回転（heading購読）を先に開始し、GPSサービス起動の完了を待たせない
    await toggleHeadingUp(true);
    await toggleGPS('show');
  }, [
    confirmLocationPermission,
    featureButton,
    headingUp,
    isInfoToolActive,
    isTerrainActive,
    mapViewRef,
    toggleGPS,
    toggleHeadingUp,
  ]);

  // 3D表示に入ったらヘディングアップを解除する（3D中は回転をユーザー操作に委ねる。
  // 3D中はpressCompassが北向きリセットになるため再有効化もされない）。
  // 眺望中にコンパスボタンで入れたものは解除しない
  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (isTerrainActive && headingUp && !terrain3dVistaStore.getSnapshot().active) toggleHeadingUp(false);
  }, [isTerrainActive, headingUp, toggleHeadingUp]);

  // 眺望の見回しジェスチャへ、方位をセンサーが握っているかを伝える
  useEffect(() => {
    setVistaHeadingFollow(headingUp);
  }, [headingUp]);

  // 眺望を終えたら（3Dを抜けた場合も含む）方位の追従を解除する。
  // 眺望の状態はストア購読にとどめ、Homeを再レンダリングさせない
  useEffect(() => {
    if (Platform.OS === 'web' || !headingUp) return;
    return terrain3dVistaStore.subscribe(() => {
      if (!terrain3dVistaStore.getSnapshot().active) toggleHeadingUp(false, false);
    });
  }, [headingUp, toggleHeadingUp]);

  // 軌跡ボタンの処理中フラグ（runTrackingPress を参照）。開始は再入を防ぎ、停止は開始の処理中でも受け付ける
  const trackingPressFlagsRef = useRef({ starting: { current: false }, stopping: { current: false } });

  const pressTracking = useCallback(async () => {
    if (Platform.OS === 'web') {
      await AlertAsync(t('Home.alert.trackWeb'));
      return;
    }
    //runTutrial('HOME_BTN_TRACK');
    await runTrackingPress({
      trackingState,
      flags: trackingPressFlagsRef.current,
      messages: {
        confirmStart: t('Home.confirm.track_start'),
        confirmStop: t('Home.confirm.track'),
        busy: t('Home.alert.trackBusy'),
      },
      // プロジェクト設定の編集中は記録を始められない（軌跡監査 T-M9）。記録中に設定へ入る経路は記録ガードが止める
      startBlockedMessage: isSettingProject ? t('Home.alert.trackDisabledWhileSettingProject') : undefined,
      checkUnsavedTrackLog,
      confirm: ConfirmAsync,
      alert: AlertAsync,
      waitForModalTransition,
      confirmLocationPermission,
      confirmLocationAccuracy: () => confirmLocationAccuracy('tracking'),
      toggleGPS,
      toggleTracking,
      saveTrackLog,
      onStarted: () => {
        //描きかけがあるときはタブを閉じない。閉じると描きかけが黙って破棄されるうえ、
        //ツール状態だけ残って操作不能にもなる。軌跡の記録と作図は同時にできるので、
        //そのまま描き続けて確定してもらう
        if (!hasUnsavedDrawing()) selectFeatureButton('NONE');
      },
      // 保存に成功したら軌跡サマリーを表示する
      onSaved: (layer, record) => {
        openSheet(isLandscape ? 2 : 1);
        navigateToSplit('TrackSummary', {
          layerId: layer.id,
          recordId: record.id,
          userId: record.userId,
          previous: 'Home',
        });
      },
    });
  }, [
    openSheet,
    checkUnsavedTrackLog,
    confirmLocationPermission,
    confirmLocationAccuracy,
    isSettingProject,
    isLandscape,
    navigateToSplit,
    saveTrackLog,
    hasUnsavedDrawing,
    selectFeatureButton,
    toggleGPS,
    toggleTracking,
    trackingState,
  ]);

  // 軌跡の記録中にプロジェクトの切替・終了・ログアウトをするときの停止・保存・アップロード（trackingLeaveGuard、同期監査 M13）。
  // 他の画面からも呼ばれるため、最新の状態と関数をrefで渡す
  const store = useStore<RootState>();
  const uploadSavedTrackLayer = useCallback(
    async (layerId: string) => {
      if (project === undefined) return { isOK: false, message: t('hooks.message.unknownError') };
      if (isConnected === false) return { isOK: false, message: t('Home.alert.noInternet') };
      if (user.uid && !hasAuthSession()) return { isOK: false, message: reloginRequiredMessage(user.uid) };
      if (user.uid) {
        const { isOK: readyOK, message: readyMessage } = await ensureEncryptionReady();
        if (!readyOK) {
          return {
            isOK: false,
            message: `${t('hooks.message.failedInitializeEncrypt')}${readyMessage ? `: ${readyMessage}` : ''}`,
          };
        }
      }
      setIsLoading(true);
      try {
        const result = await uploadData({ layerIds: [layerId] });
        // 軌跡レイヤを送らなかった知らせ（設定の食い違い・クラウドから消えたレイヤを上げ直さない等）は、
        // 軌跡がクラウドに無いままなので失敗として扱う（軌跡レイヤに写真は無いので写真の警告は出ない）
        if (result.isOK && result.warning) return { isOK: false, message: result.warning };
        return { isOK: result.isOK, message: result.message };
      } finally {
        setIsLoading(false);
      }
    },
    [isConnected, project, uploadData, user.uid]
  );
  const savedTrackLayerIdRef = useRef<string | undefined>(undefined);
  const trackingLeaveRef = useRef({
    trackingState,
    projectName,
    isSettingProject,
    saveTrackLog,
    toggleTracking,
    toggleGPS,
    fullDataSet,
    uploadSavedTrackLayer,
  });
  trackingLeaveRef.current = {
    trackingState,
    projectName,
    isSettingProject,
    saveTrackLog,
    toggleTracking,
    toggleGPS,
    fullDataSet,
    uploadSavedTrackLayer,
  };
  useEffect(() => {
    if (Platform.OS === 'web') return;
    return registerTrackingLeaveHandler({
      isTracking: () => trackingLeaveRef.current.trackingState === 'on',
      getContext: () => ({
        projectName: trackingLeaveRef.current.projectName,
        isRunningProject: !trackingLeaveRef.current.isSettingProject,
      }),
      stopAndSave: () =>
        stopAndSaveTrack({
          toggleTracking: trackingLeaveRef.current.toggleTracking,
          toggleGPS: trackingLeaveRef.current.toggleGPS,
          saveTrackLog: trackingLeaveRef.current.saveTrackLog,
          onSaved: (layerId) => {
            savedTrackLayerIdRef.current = layerId;
          },
        }),
      uploadTrack: async () => {
        const layerId = savedTrackLayerIdRef.current;
        savedTrackLayerIdRef.current = undefined;
        if (layerId === undefined) return { isOK: true, message: '' };
        // アップロードは描画時点の手元のデータを送るので、保存した軌跡がこの画面の描画に反映されるのを待つ
        const synced = await waitUntil(() => trackingLeaveRef.current.fullDataSet === store.getState().dataSet);
        if (!synced) return { isOK: false, message: t('hooks.message.unknownError') };
        return await trackingLeaveRef.current.uploadSavedTrackLayer(layerId);
      },
    });
  }, [store]);

  const pressGPS = useCallback(async () => {
    //runTutrial('HOME_BTN_GPS');
    if (gpsState === 'off') {
      if ((await confirmLocationPermission()) !== 'granted') return;
      // 「おおよその位置」なら正確な位置を求める（軌跡監査 T-M5）。設定を開いたらGPSは入れない
      if (!(await confirmLocationAccuracy('gps'))) return;
      await toggleGPS('follow');
    } else if (gpsState === 'follow') {
      if (trackingState === 'on') {
        await AlertAsync(t('Home.alert.gpsWithTrack'));
        return;
      }
      await toggleGPS('off');
    } else if (gpsState === 'show') {
      await toggleGPS('follow');
    }
  }, [confirmLocationAccuracy, confirmLocationPermission, gpsState, toggleGPS, trackingState]);

  const pressDeleteTiles = useCallback(async () => {
    const ret = await ConfirmAsync(t('Home.confirm.deleteTiles'));
    if (!ret) return;

    let mapsToDelete: TileMapType[] = [];

    // 選択された地図を削除
    // 選択肢に出ていない地図（PDF・取り込み地図など）は対象にしない（選択画面と同じ条件）
    if (selectedTileMapIds.length > 0 || (downloadMode && route.params?.mode === 'download')) {
      mapsToDelete = tileMapsForDownloadScreen(tileMaps, selectedTileMapIds, getDemTileMap());
    } else if (route.params?.tileMap !== undefined) {
      // 従来の単一地図削除（後方互換性のため）
      mapsToDelete = [route.params.tileMap];
    }

    // 取り直せるタイルだけを消す。style.json・boundary.json は地図の表示に使い続けるので残し、
    // 取り直す経路の無い PDF 地図のタイルは個別指定でも消さない（タイル監査 M-H2）
    mapsToDelete = mapsToDelete.filter((map) => !hasIrreplaceableTiles(map));
    for (const map of mapsToDelete) {
      try {
        await removeTileCacheEntries(map.id);
      } catch (error) {
        // エラーは無視
      }
    }

    // tileRegionsを一括削除
    const mapIdsToDelete = mapsToDelete.map((m) => m.id);
    const newTileRegions = tileRegions.filter((region) => !mapIdsToDelete.includes(region.tileMapId));
    dispatch(editSettingsAction({ tileRegions: newTileRegions }));
  }, [dispatch, downloadMode, route.params?.tileMap, route.params?.mode, selectedTileMapIds, tileRegions, tileMaps]);

  const toggleTileMapSelection = useCallback((tileMapId: string) => {
    setSelectedTileMapIds((prev) => {
      if (prev.includes(tileMapId)) {
        return prev.filter((id) => id !== tileMapId);
      } else {
        return [...prev, tileMapId];
      }
    });
  }, []);

  const pressLogout = useCallback(async () => {
    // 記録中なら、ログアウトの確認まで了承されてから止めて今の名義・プロジェクトへ保存・アップロードする
    // （キャンセルなら記録を続けたまま何もしない）
    const ret = await leaveWithTrackingGuard('logout', () =>
      ConfirmAsync(
        isSettingProject
          ? t('Home.confirm.discardLogout')
          : googleAccountEmail !== undefined
            ? t('Home.confirm.logoutWithGoogle')
            : t('Home.confirm.logout')
      )
    );
    if (!ret) return;
    // 閉じる前の自動バックアップを作れなかったら、鍵を消す前に続けるかを尋ねる（永続化監査 S-L2）
    if (!(await backupBeforeReplace(store.getState(), 'projectClose'))) return;

    // ローカルの暗号化鍵一式を削除（uidを参照するためlogoutより前に実行。エラーでも続行）
    await deleteLocalEncryptKeys();

    clearProject();
    await logout();
    // LOGOUT=すべてサインアウト。組織ログアウト後にGoogle接続だけ残ると
    // アカウントボタンが接続済み表示のままになり「ログアウトできていない」ように見えるため
    if (googleAccountEmail !== undefined) {
      await disconnectGoogleAccount();
    }
    navigation.navigate('Home');
  }, [
    clearProject,
    deleteLocalEncryptKeys,
    disconnectGoogleAccount,
    googleAccountEmail,
    isSettingProject,
    logout,
    navigation,
    store,
  ]);

  //ズーム後の描きかけ再表示はregion変化イベントの再計算に任せるが、上限・下限でクランプされた場合や
  //refが無効な場合はイベントが来ず非表示のまま固着するため、フォールバックで必ず再表示する
  //（既に再表示済みならno-op。位置編集中もズームボタンは押せるため、ここが漏れると
  //「ポイントが見えないのに確定ボタンだけ出ている」状態になる）
  const scheduleDrawLineRestore = useCallback(() => {
    if (zoomRestoreTimerRef.current) clearTimeout(zoomRestoreTimerRef.current);
    zoomRestoreTimerRef.current = setTimeout(() => {
      zoomRestoreTimerRef.current = null;
      showDrawLine({ immediate: true });
    }, 400);
  }, [showDrawLine]);

  const pressZoomIn = useCallback(() => {
    hideDrawLine();
    zoomIn();
    scheduleDrawLineRestore();
  }, [hideDrawLine, scheduleDrawLineRestore, zoomIn]);

  const pressZoomOut = useCallback(() => {
    hideDrawLine();
    zoomOut();
    scheduleDrawLineRestore();
  }, [hideDrawLine, scheduleDrawLineRestore, zoomOut]);

  /******************* project buttons ************************** */

  const pressProjectLabel = useCallback(() => {
    setIsShowingProjectButtons(!isShowingProjectButtons);
  }, [isShowingProjectButtons]);

  const pressJumpProject = useCallback(() => {
    navigation.navigate('Home', {
      jumpTo: projectRegion,
      previous: 'Home',
      mode: 'jumpTo',
    });
  }, [navigation, projectRegion]);

  const pressDownloadData = useCallback(async () => {
    try {
      const ret = await ConfirmAsync(t('Home.confirm.download'));
      if (!ret) return;
      if (!isConnected) {
        await AlertAsync(t('Home.alert.noInternet'));
        return;
      }
      let isAdmin = false;
      if (isOwnerAdmin) {
        const resp = await ConfirmAsync(t('Home.confirm.downloadAllUserData'));
        if (resp) isAdmin = true;
      }
      setIsLoading(true);
      //写真はひとまずダウンロードしない。（プロジェクトの一括か個別で十分）
      const { warning } = await downloadData({ isAdmin, shouldPhotoDownload: false });
      setIsLoading(false);
      await AlertAsync(warning ? `${t('Home.alert.download')}\n${warning}` : t('Home.alert.download'));
    } catch (e) {
      setIsLoading(false);
      await AlertAsync(getErrorMessage(e));
    }
  }, [downloadData, isConnected, isOwnerAdmin]);

  const pressUploadData = useCallback(async () => {
    try {
      const ret = await ConfirmAsync(t('Home.confirm.upload'));
      if (!ret) return;
      if (!isConnected) {
        await AlertAsync(t('Home.alert.noInternet'));
        return;
      }
      setIsLoading(true);
      //ログアウト後にバックアップ復元した状態（Redux上はログイン済みだが認証セッションなし）では
      //サーバー同期できないため、再ログインを案内する
      if (user.uid && !hasAuthSession()) {
        await AlertAsync(reloginRequiredMessage(user.uid));
        setIsLoading(false);
        return;
      }
      // 暗号を使える状態か（端末に現行の鍵があるか）
      if (user.uid) {
        const { isOK: readyOK, message: readyMessage } = await ensureEncryptionReady();
        if (!readyOK) {
          await AlertAsync(`${t('hooks.message.failedInitializeEncrypt')}${readyMessage ? `: ${readyMessage}` : ''}`);
          setIsLoading(false);
          return;
        }
      }

      const { isOK, message, warning } = await uploadData();
      setIsLoading(false);
      if (!isOK) {
        // キャンセル時など message が空の場合は不要なダイアログを出さない
        if (message) await AlertAsync(message);
      } else if (warning) {
        await AlertAsync(warning);
      } else {
        await AlertAsync(t('Home.alert.upload'));
      }
    } catch (e) {
      setIsLoading(false);
      await AlertAsync(getErrorMessage(e));
    }
  }, [isConnected, uploadData, user.uid]);

  const pressSyncPosition = useCallback(() => {
    if (isSynced === false) {
      Alert.alert('', t('Home.alert.sync'));
    }
    syncPosition(!isSynced);
  }, [isSynced, syncPosition]);

  const pressCloseProject = useCallback(async () => {
    // 記録中なら、終了の確認まで了承されてから止めて保存・アップロードする（キャンセルなら記録を続けたまま何もしない）
    const ret = await leaveWithTrackingGuard('closeProject', () => ConfirmAsync(t('Home.confirm.closeProject')));
    // 閉じる前の自動バックアップを作れなかったら続けるかを尋ねる。clearProject の中の保存は直後の重複として飛ばされる（永続化監査 S-L2）
    if (ret && (await backupBeforeReplace(store.getState(), 'projectClose'))) {
      //Layersに戻らないとwebでエラー（白く）なる
      navigateToSplit?.('Layers');
      clearProject();
      setIsShowingProjectButtons(false);
    }
  }, [clearProject, navigateToSplit, store]);

  const pressSaveProjectSetting = useCallback(async () => {
    try {
      // 記録中なら、保存の確認まで了承されてから止めて保存する（キャンセルなら記録を続けたまま何もしない）
      const proceed = await leaveWithTrackingGuard('closeProject', async () => {
        const ret = await ConfirmAsync(t('Home.confirm.saveProject'));
        if (!ret) return false;
        // 開いた後に別の端末（別の管理者、同じ管理者のスマホとWeb）が設定を保存していたら、黙って上書きせずに確かめる。
        // そのまま保存すると、相手が足したレイヤ・地図・共通データの変更が後勝ちで消える
        setIsLoading(true);
        const isCurrent = await isProjectSettingCurrent();
        setIsLoading(false);
        if (!isCurrent) {
          await waitForModalTransition();
          const overwrite = await ConfirmAsync(t('Home.confirm.settingsChangedElsewhere'), {
            true: t('Home.confirm.overwriteSettings'),
            false: t('common.cancel'),
          });
          if (!overwrite) return false;
        }
        return true;
      });
      if (!proceed) return;
      setIsLoading(true);
      const warning = await saveProjectSetting();
      setIsLoading(false);
      await AlertAsync(warning ? `${t('Home.alert.saveProject')}\n${warning}` : t('Home.alert.saveProject'));
      navigateToSplit?.('Layers');
      clearProject();
      navigation.navigate('ProjectEdit', { previous: 'Projects', project: project!, isNew: false });
    } catch (e) {
      setIsLoading(false);
      await AlertAsync(getErrorMessage(e));
    }
  }, [clearProject, isProjectSettingCurrent, navigateToSplit, navigation, project, saveProjectSetting]);

  const pressDiscardProjectSetting = useCallback(async () => {
    const ret = await leaveWithTrackingGuard('closeProject', () => ConfirmAsync(t('Home.confirm.discardProject')));
    if (ret && (await backupBeforeReplace(store.getState(), 'projectClose'))) {
      navigateToSplit?.('Layers');
      clearProject();
      navigation.navigate('ProjectEdit', { previous: 'Projects', project: project!, isNew: false });
    }
  }, [clearProject, navigateToSplit, navigation, project, store]);
  /****************** goto ****************************/

  // 別の画面へ移るとこの画面がアンマウントされ、軌跡の記録（useLocation）の購読と記録ガードの handler が外れる。
  // 記録中は移る前に止めて保存させ、キャンセルや保存・アップロードの失敗なら移らない（軌跡監査 T-H1）
  // マップメモの中断中・保存待ちの線も、アンマウントで消えないよう移る直前に保存する（作図監査 E-L7）
  // 作図の描きかけも、キャンセルと同じく確認してから捨てる。行動記号の削除はタップ時点で確定しているので戻す（E-M11）。
  // 確認は軌跡の停止より先に出し、やめたときに記録だけ止まらないようにする
  const leaveHome = useCallback(
    async (navigate: () => void) => {
      const isDiscarding = hasUnsavedDrawing();
      if (isDiscarding && !(await ConfirmAsync(t('Home.confirm.discard')))) return;
      await leaveHomeWithTrackingGuard(() => {
        revertErasedSymbols();
        resetDrawTools();
        //キャンセルと同じく、捨てた飛翔図の属性は選び直してもらう
        if (isDiscarding && editingLayer?.toolPalette === 'HISYOU') clearPaletteFieldValues(editingLayer.id);
        flushMapMemoBeforeLeave();
        navigate();
      });
    },
    [
      clearPaletteFieldValues,
      editingLayer?.id,
      editingLayer?.toolPalette,
      flushMapMemoBeforeLeave,
      hasUnsavedDrawing,
      resetDrawTools,
      revertErasedSymbols,
    ]
  );

  // セッションが切れたときのログインし直し。LOGOUT（鍵を消して手元も閉じる）を通さずにログイン画面へ送る（A-L4）
  const gotoRelogin = useCallback(async () => {
    await leaveHome(() => {
      navigation.navigate('Account', {
        accountFormState: 'loginUserAccount',
        message: t('Account.message.sessionExpired'),
      });
    });
  }, [leaveHome, navigation]);
  const { promptReloginIfSessionLost } = useAuthSessionLost(gotoRelogin);

  const gotoProjects = useCallback(async () => {
    // セッションが切れていると一覧は汎用の権限エラーになるので、先にログインし直しを案内する
    if (await promptReloginIfSessionLost()) return;
    await leaveHome(() => {
      navigation.navigate('Projects');
    });
  }, [leaveHome, navigation, promptReloginIfSessionLost]);

  const gotoAccount = useCallback(async () => {
    await leaveHome(() => {
      navigation.navigate('AccountSettings', {
        previous: 'Home',
      });
    });
  }, [leaveHome, navigation]);

  const gotoLogin = useCallback(async () => {
    await leaveHome(() => {
      navigation.navigate('Account', {
        accountFormState: 'selectLoginMethod',
      });
    });
  }, [leaveHome, navigation]);

  const gotoLayers = useCallback(async () => {
    if (isEditingRecord) {
      AlertAsync(t('Home.alert.discardChanges'));
      return;
    }
    navigation.setParams({ mode: undefined });
    // Data または DataEdit 画面が開いている場合は BottomSheet を開くだけ
    if (bottomSheetCurrentScreen.name !== 'Data' && bottomSheetCurrentScreen.name !== 'DataEdit') {
      navigateToSplit?.('Layers');
    }
    openSheet(2);
  }, [openSheet, isEditingRecord, navigation, navigateToSplit, bottomSheetCurrentScreen.name]);

  const gotoMaps = useCallback(async () => {
    if (isEditingRecord) {
      AlertAsync(t('Home.alert.discardChanges'));
      return;
    }
    navigation.setParams({ tileMap: undefined, mode: undefined });
    // 先にナビゲーションを完了させてからBottomSheetを開く（ちらつき防止）
    navigateToSplit?.('Maps');
    openSheet(2);
  }, [openSheet, isEditingRecord, navigation, navigateToSplit]);

  const gotoSettings = useCallback(async () => {
    navigateToSplit?.('Settings', {
      previous: 'Home',
    });
    openSheet(2);
  }, [openSheet, navigateToSplit]);

  // 設定→GPSの設定の順に積み、戻るボタンで設定画面に戻れるようにする
  const openGpsSettings = useCallback(() => {
    navigateToSplit?.('Settings', { previous: 'Home' });
    navigateToSplit?.('GpsSettings', { previous: 'Settings' });
    openSheet(2);
  }, [openSheet, navigateToSplit]);

  // 前回の外部GNSS受信機へ自動で接続し直す。GPSがOFFで軌跡もRAWも記録していなければ、バックグラウンドでは切り離す
  const isGnssRawLogging = useExternalGnssRawLogging();
  useExternalGnssAutoConnect(isLocationInUse(gpsState, trackingState, isGnssRawLogging));

  const pressDisconnectDrive = useCallback(async () => {
    const ret = await ConfirmAsync(t('GoogleDriveProjects.confirm.disconnect'));
    if (!ret) return;
    await disconnectGoogleAccount();
  }, [disconnectGoogleAccount]);

  const gotoDriveProjects = useCallback(async () => {
    navigateToSplit?.('GoogleDriveProjects', { previous: 'Home' });
    openSheet(2);
  }, [openSheet, navigateToSplit]);

  const gotoHome = useCallback(
    (params?: NavigateToHomeParams) => {
      navigation.navigate('Home', {
        previous: params?.previous || 'Home',
        mode: params?.mode,
        tileMap: params?.tileMap,
        jumpTo: params?.jumpTo,
        layer: params?.layer,
        record: params?.record,
        withCoord: params?.withCoord,
      });
    },
    [navigation]
  );

  //PDF作成中の進捗表示と中止（モバイルのタイル取得）
  const [pdfProgress, setPdfProgress] = useState<{ text: string; cancelable: boolean } | undefined>(undefined);
  const pdfCancelRef = useRef<CancelToken | undefined>(undefined);
  const cancelExportPDF = useCallback(() => {
    if (!pdfCancelRef.current) return;
    pdfCancelRef.current.cancelled = true;
    //取得中のタイルが終わるまで少し待つので、その間は中止中と示してボタンを消す
    //（消さないと、すぐ下にあるPDFボタンを押し直してしまう）
    setPdfProgress({ text: t('Home.label.pdfCancelling'), cancelable: false });
  }, []);

  const pressExportPDF = useCallback(async () => {
    const fileName = `ecorismap_map_${dayjs().format('YYYYMMDD_HHmmss')}.pdf`;
    const data = { dataSet, layers };

    //タイルが多すぎると時間がかかり、モバイルはメモリ不足で失敗する恐れがあるので先に確認する
    if (pdfTileCount > PDF_TILE_WARNING_COUNT) {
      const ok = await ConfirmAsync(t('Home.confirm.pdfManyTiles', { count: pdfTileCount }));
      if (!ok) return;
    }

    //表示中なのにPDFに載らない地図を先に知らせる（白紙や欠けたPDFの不意打ちを防ぐ）
    if (pdfMapNotices.length > 0) {
      const list = pdfMapNotices.map((m) => `・${m.name}（${t(`Home.pdfUnprintable.${m.reason}`)}）`).join('\n');
      const ok = await ConfirmAsync(t('Home.confirm.pdfUnprintableMaps', { maps: list }));
      if (!ok) return;
    }

    if (Platform.OS === 'web') {
      //ポップアップブロックを避けるため、タイル取得を待たずにユーザー操作の直後にウィンドウを開いておく
      const mapWindow = window.open('', '_blank');
      if (mapWindow === null) {
        await AlertAsync(t('Home.alert.pdfPopupBlocked'));
        return;
      }
      mapWindow.document.write(`<p style="font-family: Arial">${t('Home.label.pdfGenerating')}</p>`);
      setIsLoading(true);
      try {
        if (outputVRT) await exportFileFromData(generateVRT(fileName), fileName.replace('.pdf', '.vrt'));
        const result = await generatePDF(data, mapWindow);
        if (result === null) throw new Error('generatePDF failed');
      } catch (e) {
        console.error(e);
        mapWindow.close();
        setIsLoading(false);
        await AlertAsync(t('Home.alert.failExportPDF'));
        return;
      }
      //タイル画像の読み込みを待ち、読み込めなかったタイルを取り除いてから印刷する
      await waitForImages(mapWindow.document.images);
      setIsLoading(false);
      mapWindow.document.title = fileName;
      await printAndCloseWindow(mapWindow);

      if (outputDataPDF) {
        //印刷ダイアログの後はユーザー操作が切れてポップアップがブロックされるため、確認ボタンの操作で開く
        const ok = await ConfirmAsync(t('Home.confirm.openDataPDF'));
        if (!ok) return;
        const dataWindow = window.open('', '_blank');
        if (dataWindow === null) {
          await AlertAsync(t('Home.alert.pdfPopupBlocked'));
          return;
        }
        if ((await generateDataPDF(data, dataWindow)) === null) {
          dataWindow.close();
          await AlertAsync(t('Home.alert.failExportPDF'));
          return;
        }
        await waitForImages(dataWindow.document.images);
        dataWindow.document.title = fileName.replace('_map_', '_data_');
        await printAndCloseWindow(dataWindow);
      }
      return;
    }

    const cancel: CancelToken = { cancelled: false };
    pdfCancelRef.current = cancel;
    const generatingText = t('Home.label.pdfGenerating');
    setPdfProgress({ text: generatingText, cancelable: true });
    setIsLoading(true);
    try {
      if (outputVRT) await exportFileFromData(generateVRT(fileName), fileName.replace('.pdf', '.vrt'));
      const mapUri = await generatePDF(data, undefined, {
        cancel,
        isOffline: effectiveOffline,
        onProgress: (done, total) =>
          setPdfProgress({ text: `${generatingText}\n${done} / ${total}`, cancelable: true }),
      });
      //ここから先（データ一覧・共有）は中止できないので中止ボタンを消す
      setPdfProgress(undefined);
      const dataUri = outputDataPDF ? await generateDataPDF(data) : undefined;
      if (typeof mapUri !== 'string' || dataUri === null) throw new Error('generatePDF failed');
      const sharePDF = (uri: string, name: string) =>
        shareWithFileName(uri, name, (namedUri) => exportFileFromUri(namedUri, name, { mimeType: 'application/pdf' }));
      const mapResult = await sharePDF(mapUri, fileName);
      const dataResult =
        typeof dataUri === 'string' ? await sharePDF(dataUri, fileName.replace('_map_', '_data_')) : undefined;
      setIsLoading(false);
      if (mapResult === 'saved' || dataResult === 'saved') await AlertAsync(t('Home.alert.exportPDF'));
    } catch (e) {
      setIsLoading(false);
      //中止はユーザーの操作なので失敗として知らせない
      if (e instanceof PdfCancelledError) return;
      console.error(e);
      await AlertAsync(t('Home.alert.failExportPDF'));
    } finally {
      setPdfProgress(undefined);
      pdfCancelRef.current = undefined;
    }
  }, [
    dataSet,
    effectiveOffline,
    generateDataPDF,
    generatePDF,
    generateVRT,
    layers,
    outputDataPDF,
    outputVRT,
    pdfMapNotices,
    pdfTileCount,
  ]);

  const pressPDFSettingsOpen = useCallback(() => {
    setIsPDFSettingsVisible(true);
  }, [setIsPDFSettingsVisible]);

  const onDragEndPoint = useCallback(
    async (e: DragEndEvent, layer: LayerType, feature: RecordType) => {
      const coordinate =
        Platform.OS === 'web' ? { longitude: e.lngLat!.lng, latitude: e.lngLat!.lat } : e.nativeEvent.coordinate;
      //他のメンバー・テンプレートの記録を動かしてよいか（同期監査 L1）。だめなら元の位置に戻して理由を出す。
      //戻さないと、ストアは変わらない（modules/recordOwnership が受け付けない）のにマーカーだけが動いた位置に残る
      const modifiable = checkRecordsModifiable(layer, [feature], 'edit');
      if (!modifiable.isOK) {
        resetPointPosition(layer, feature);
        await AlertAsync(modifiable.message);
        return;
      }
      const ret = await ConfirmAsync(t('Home.confirm.drag'));
      if (!ret) {
        resetPointPosition(layer, feature);
        return;
      }
      const checkResult = checkRecordEditable(layer);

      if (!checkResult.isOK) {
        if (checkResult.message === t('hooks.message.noEditMode')) {
          // 編集モードでない場合、確認ダイアログを表示
          const confirmResult = await ConfirmAsync(t('hooks.confirmEditModeMessage'));
          if (!confirmResult) return;
          // 編集モードにする
          changeActiveLayer(layer);
        } else {
          resetPointPosition(layer, feature);
          await AlertAsync(checkResult.message);
          return;
        }
      }
      updatePointPosition(layer, feature, coordinate);
      if (route.params?.mode === 'editPosition') {
        finishEditPosition(true);
      }
    },
    [
      changeActiveLayer,
      checkRecordEditable,
      checkRecordsModifiable,
      finishEditPosition,
      resetPointPosition,
      route.params?.mode,
      updatePointPosition,
    ]
  );

  const getInfoOfFeature = useCallback(
    async (event: GestureResponderEvent) => {
      if (isEditingRecord) {
        await AlertAsync(t('Home.alert.discardChanges'));
        return false;
      }
      setTrackPointInfo(null);

      // 軌跡サマリー表示中の写真マーカーのタップ判定。
      // 重なる写真はグループ化されているため、複数枚グループはまず引き出し線つきで展開し、
      // 展開後のサムネイルをタップで拡大表示する。
      // クラスタリングは表示側（HomeTrackPhotoMarkers）と同一の入力・ロジックで行い判定を一致させる
      if (Platform.OS !== 'web' && trackPhotos.length > 0) {
        const pXY = getPXY(event);
        const items = trackPhotos.map((photo) => {
          const [x, y] = latLonToXY([photo.longitude, photo.latitude], mapRegion, mapSize, mapViewRef.current);
          return { assetId: photo.assetId, x, y };
        });
        const clusters = clusterTrackPhotos(items);
        const photoById = new Map(trackPhotos.map((p) => [p.assetId, p]));

        // 展開中グループがあれば引き出し先のサムネイル位置を優先判定
        const expandedCluster = clusters.find((c) => c.id === expandedClusterId && c.assetIds.length > 1);
        if (expandedCluster !== undefined) {
          const offsets = spiderOffsets(expandedCluster.assetIds.length);
          let nearestPhoto = null as (typeof trackPhotos)[number] | null;
          let nearestDist = TRACK_PHOTO_TAP_RADIUS_PX;
          for (let i = 0; i < expandedCluster.assetIds.length; i++) {
            const dist = Math.hypot(
              expandedCluster.x + offsets[i].dx - pXY[0],
              expandedCluster.y + offsets[i].dy - pXY[1]
            );
            if (dist <= nearestDist) {
              nearestDist = dist;
              nearestPhoto = photoById.get(expandedCluster.assetIds[i]) ?? null;
            }
          }
          if (nearestPhoto !== null) {
            setSelectedPhoto(nearestPhoto);
            return false; // 写真を表示したので他のヒットテストは行わない
          }
          // 展開中に他の場所をタップしたら折りたたむ（このタップは他のヒットテストに回さない）
          setExpandedClusterId(null);
          return false;
        }

        let nearestCluster = null as (typeof clusters)[number] | null;
        let nearestDist = TRACK_PHOTO_TAP_RADIUS_PX;
        for (const cluster of clusters) {
          const dist = Math.hypot(cluster.x - pXY[0], cluster.y - pXY[1]);
          if (dist <= nearestDist) {
            nearestDist = dist;
            nearestCluster = cluster;
          }
        }
        if (nearestCluster !== null) {
          if (nearestCluster.assetIds.length > 1) {
            setExpandedClusterId(nearestCluster.id);
          } else {
            const photo = photoById.get(nearestCluster.id);
            if (photo !== undefined) setSelectedPhoto(photo);
          }
          return false; // 写真グループを処理したので他のヒットテストは行わない
        }
      }

      const { layer, feature, recordSet, recordIndex } = selectSingleFeature(event);

      if (layer === undefined || feature === undefined || recordSet === undefined || recordIndex === undefined) {
        // editPositionモード中は選択を外さない
        if (route.params?.mode !== 'editPosition') {
          unselectRecord();
        }
        // 記録中の軌跡ログはレコード化前でselectSingleFeatureの対象外のため、別途ヒットテストする。
        // 保存済み軌跡と同様に、時刻ポップアップとあわせてサマリー（記録中はライブ更新）を開く
        if (Platform.OS !== 'web' && trackMetadata.totalPoints > 0) {
          const pXY = getPXY(event);
          const latlon = xyToLatLon(pXY, mapRegion, mapSize, mapViewRef.current);
          const radius = calcDegreeRadius(2000, mapRegion, mapSize);
          const nearest = findNearestTrackPoint(getAllTrackPoints(), latlon, radius);
          const timestamp = nearest?.interpolatedTimestamp ?? nearest?.point.timestamp;
          if (nearest !== undefined && timestamp !== undefined) {
            setTrackPointInfo({
              coordinate: { latitude: nearest.point.latitude, longitude: nearest.point.longitude },
              timestamp,
              altitude: nearest.point.altitude,
              speed: nearest.point.speed,
              accuracy: nearest.point.accuracy,
              fixQuality: nearest.point.fixQuality,
              ellipsoidHeight: nearest.point.ellipsoidHeight,
            });
            openSheet(isLandscape ? 2 : 1);
            navigateToSplit('TrackSummary', {
              recording: true,
              previous: 'Home',
              initialFocusLatLon: { latitude: nearest.point.latitude, longitude: nearest.point.longitude },
            });
            return false; // ポップアップとサマリーを表示したのでgetInfoOfMapは実行しない
          }
        }
        return true; // 何も見つからなかったのでtrueを返す
      }

      // 保存済み軌跡（trackレイヤ）はDataEditを開かず、タップ位置に最も近い軌跡上の地点の時刻ポップアップのみ表示する
      // （timestampがない軌跡は従来どおりDataEditへフォールバック）
      // ヒットテストはReduxのcoords（timestamp保持済み）を使うためWebでも動作する
      if (layer.id === 'track' && layer.type === 'LINE') {
        const lineFeature = feature as LineRecordType;
        if (lineFeature.coords !== undefined) {
          const pXY = getPXY(event);
          const latlon = xyToLatLon(pXY, mapRegion, mapSize, mapViewRef.current);
          const radius = calcDegreeRadius(2000, mapRegion, mapSize);
          const nearest = findNearestTrackPoint(lineFeature.coords, latlon, radius);
          const timestamp = nearest?.interpolatedTimestamp ?? nearest?.point.timestamp;
          if (nearest !== undefined && timestamp !== undefined) {
            setTrackPointInfo({
              coordinate: { latitude: nearest.point.latitude, longitude: nearest.point.longitude },
              timestamp,
              altitude: nearest.point.altitude,
              speed: nearest.point.speed,
              accuracy: nearest.point.accuracy,
              fixQuality: nearest.point.fixQuality,
              ellipsoidHeight: nearest.point.ellipsoidHeight,
              ownerName: lineFeature.displayName ?? undefined,
              ownerColor: getColor(layer, lineFeature),
            });
            // タップと同時にサマリーを開き、タップ地点を初期フォーカスにする
            openSheet(isLandscape ? 2 : 1);
            navigateToSplit('TrackSummary', {
              layerId: layer.id,
              recordId: lineFeature.id,
              userId: lineFeature.userId,
              previous: 'Home',
              initialFocusLatLon: { latitude: nearest.point.latitude, longitude: nearest.point.longitude },
            });
            return false; // サマリーを表示したのでDataEditへは遷移しない
          }
        }
      }

      // selectRecordを遅延実行するためにペンディング状態に保存
      // ボトムシートが開いた後にselectRecordを実行することで、
      // マーカーの色変更とボトムシートのアニメーションの競合を避ける
      pendingSelectRecord.current = { layerId: layer.id, feature: { ...feature } };

      // 先にボトムシートを開く
      if (isLandscape) {
        openSheet(2);
      } else {
        openSheet(1);
      }
      navigateToSplit?.('DataEdit', {
        previous: 'Data',
        targetData: { ...feature },
        targetLayer: { ...layer },
      });
      return false; // フィーチャーが見つかったのでfalseを返す
    },
    [
      openSheet,
      isEditingRecord,
      isLandscape,
      navigateToSplit,
      route.params?.mode,
      selectSingleFeature,
      unselectRecord,
      trackMetadata.totalPoints,
      trackPhotos,
      setSelectedPhoto,
      expandedClusterId,
      setExpandedClusterId,
      getPXY,
      mapRegion,
      mapSize,
    ]
  );

  // 3Dビューのタップ用。緯度経度で地物のヒットテストを行い、2Dのタップと同じUI
  // （軌跡=サマリー表示、その他=DataEditシート）を開く。
  // 何も見つからなければtrueを返す（呼び出し側でベクタタイル情報の取得へ進む）
  const getInfoOfFeatureAt = useCallback(
    async (latlon: Position): Promise<boolean> => {
      if (isEditingRecord) {
        await AlertAsync(t('Home.alert.discardChanges'));
        return false;
      }
      setTrackPointInfo(null);

      const { layer, feature } = selectSingleFeatureByLatLon(latlon);

      if (layer === undefined || feature === undefined) {
        unselectRecord();
        // 記録中の軌跡ログはレコード化前でselectSingleFeatureの対象外のため、別途ヒットテストする
        if (trackMetadata.totalPoints > 0) {
          const radius = calcDegreeRadius(2000, mapRegion, mapSize);
          const nearest = findNearestTrackPoint(getAllTrackPoints(), latlon, radius);
          const timestamp = nearest?.interpolatedTimestamp ?? nearest?.point.timestamp;
          if (nearest !== undefined && timestamp !== undefined) {
            openSheet(isLandscape ? 2 : 1);
            navigateToSplit('TrackSummary', {
              recording: true,
              previous: 'Home',
              initialFocusLatLon: { latitude: nearest.point.latitude, longitude: nearest.point.longitude },
            });
            return false;
          }
        }
        return true;
      }

      // 保存済み軌跡（trackレイヤ）はDataEditを開かず軌跡サマリーを開く（2Dと同じ）
      if (layer.id === 'track' && layer.type === 'LINE') {
        const lineFeature = feature as LineRecordType;
        if (lineFeature.coords !== undefined) {
          const radius = calcDegreeRadius(2000, mapRegion, mapSize);
          const nearest = findNearestTrackPoint(lineFeature.coords, latlon, radius);
          const timestamp = nearest?.interpolatedTimestamp ?? nearest?.point.timestamp;
          if (nearest !== undefined && timestamp !== undefined) {
            openSheet(isLandscape ? 2 : 1);
            navigateToSplit('TrackSummary', {
              layerId: layer.id,
              recordId: lineFeature.id,
              userId: lineFeature.userId,
              previous: 'Home',
              initialFocusLatLon: { latitude: nearest.point.latitude, longitude: nearest.point.longitude },
            });
            return false;
          }
        }
      }

      // selectRecordはボトムシートが開いた後に実行する（2Dと同じ競合回避）
      pendingSelectRecord.current = { layerId: layer.id, feature: { ...feature } };
      openSheet(isLandscape ? 2 : 1);
      navigateToSplit?.('DataEdit', {
        previous: 'Data',
        targetData: { ...feature },
        targetLayer: { ...layer },
      });
      return false;
    },
    [
      isEditingRecord,
      isLandscape,
      mapRegion,
      mapSize,
      navigateToSplit,
      openSheet,
      selectSingleFeatureByLatLon,
      setTrackPointInfo,
      trackMetadata.totalPoints,
      unselectRecord,
    ]
  );

  // 描画・メモツールの起動や位置編集モードへの遷移時は距離測定を自動終了する。
  // 作図パネルを開いただけ（ツール未選択）では長押しメニューから測定を始められるので終了しない。
  // 条件は長押しメニューの表示条件（handlePanResponderGrant）と揃える
  useEffect(() => {
    const isToolActive =
      (featureButton !== 'NONE' && currentDrawTool !== 'NONE') ||
      featureButton === 'MEMO' ||
      currentMapMemoTool !== 'NONE';
    if (isMeasuring && (isToolActive || route.params?.mode === 'editPosition')) {
      endMeasure();
    }
  }, [isMeasuring, featureButton, currentDrawTool, currentMapMemoTool, route.params?.mode, endMeasure]);

  const handlePanResponderGrant = useCallback(
    async (event: GestureResponderEvent) => {
      //@ts-ignore
      isPencilTouch.current = !!event.nativeEvent.altitudeAngle;
      //前ジェスチャーの状態が残らないよう、早期returnより前にリセットする
      multiTouchSeenRef.current = event.nativeEvent.touches.length >= 2;
      multiTouchHandledRef.current = false;
      //terminate後にonRegionChangeCompleteが来なかった場合の自己回復。
      //新しいタッチの時点では地図は静止しているため、描きかけの即時再表示が安全にできる
      if (!isDrawLineVisible) showDrawLine({ immediate: true });
      if (!event.nativeEvent.touches.length) return;

      const pXY = getPXY(event);

      // ドラッグ開始位置とタッチ開始時刻を記録
      tapDragTrackerRef.current.start(pXY[0], pXY[1]);
      touchStartTimeRef.current = getEventTimestamp(event);

      // 新しいタッチの開始時に長押し発火フラグをリセット
      longPressFiredRef.current = false;

      // 長押しタイマーをクリア（既存のタイマーがある場合）
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
      }

      // 長押し検出タイマーを開始（800ms）
      // ドローツールが開いていても、特定のツールが選択されていない場合は長押しを有効にする
      // editPositionモード中と2本指タッチでは長押しを無効にする
      if (
        !isMeasuring &&
        !multiTouchSeenRef.current &&
        (featureButton === 'NONE' || currentDrawTool === 'NONE') &&
        currentMapMemoTool === 'NONE' &&
        featureButton !== 'MEMO' &&
        route.params?.mode !== 'editPosition'
      ) {
        longPressTimerRef.current = setTimeout(async () => {
          // 長押しが検出された場合、地図の位置でGoogle Mapsへのポップアップを表示
          const xy = pXY;
          const latLonArray = xyArrayToLatLonObjects([xy], mapRegion, mapSize, mapViewRef.current);
          if (latLonArray && latLonArray.length > 0) {
            longPressFiredRef.current = true;
            setMapLocationInfo({
              coordinate: {
                latitude: latLonArray[0].latitude,
                longitude: latLonArray[0].longitude,
              },
              position: { x: xy[0], y: xy[1] },
              // 近くの既存ポイントがあれば可視領域の中心へのスナップ候補として保持
              snapPoint: findNearestVisiblePoint(xy),
            });
          }
        }, 800);
      }

      //if (route.params?.mode === 'editPosition') hideDrawLine();
      if (isPencilModeActive && isPencilTouch.current === false) {
        //ペンロック中の指タッチは地図操作（scrollEnabledは静的条件で既に有効）。
        //手書きの描きかけがあれば確定し、地図が動く間は描きかけを隠す
        commitHandwritingStroke();
        hideDrawLine();
      } else if (currentDrawTool === 'MOVE') {
        hideDrawLine();
      } else if (currentDrawTool === 'SELECT') {
        //なげなわ選択の開始
        handleGrantSelect(pXY);
      } else if (currentDrawTool === 'SPLIT_LINE') {
        const isOK = checkSplitLine(pXY);
        if (isOK) {
          // 確認ダイアログを表示するため、位置を保存してuseEffectで処理
          setPendingSplitPosition(pXY);
          return; // 他の処理をスキップ
        }
      } else if (isPlotTool(currentDrawTool)) {
        handleGrantPlot(pXY);
      } else if (isHandwritingTool(currentDrawTool)) {
        handleGrantHandwriting(pXY, handwritingPenStyleParam);
      } else if (featureButton === 'MEMO' || (featureButton === 'LINE' && isEraserTool(currentMapMemoTool))) {
        //LINEタブでも手書きの消しゴム（メモの消しゴム）を使えるようにする
        //（ペンロック中の指タッチは上の分岐で地図操作になるため、ここに来るのは描画するタッチのみ）
        handleGrantMapMemo(event);
      }
    },
    [
      checkSplitLine,
      commitHandwritingStroke,
      currentDrawTool,
      currentMapMemoTool,
      featureButton,
      getPXY,
      handleGrantHandwriting,
      handleGrantMapMemo,
      handleGrantPlot,
      handleGrantSelect,
      handwritingPenStyleParam,
      hideDrawLine,
      isDrawLineVisible,
      isPencilModeActive,
      isPencilTouch,
      route.params?.mode,
      showDrawLine,
      mapRegion,
      mapSize,
      setMapLocationInfo,
      findNearestVisiblePoint,
      isMeasuring,
    ]
  );
  const handlePanResponderMove = useCallback(
    //@ts-ignore
    (event: GestureResponderEvent, gesture) => {
      if (!event.nativeEvent.touches.length) return;
      const pXY = getPXY(event);

      // 地図をドラッグしていることを検出（閾値を一度超えたら離すまでドラッグのまま）
      if (currentDrawTool === 'NONE' && currentMapMemoTool === 'NONE' && !isPlotTool(currentDrawTool)) {
        const becameDrag = tapDragTrackerRef.current.move(pXY[0], pXY[1]);
        if (becameDrag) {
          // ドラッグ開始時にGPS追従モードを解除（iOS Google MapsのonPanDrag不発火対策）
          if (gpsStateRef.current === 'follow') {
            toggleGPSRef.current?.('show');
          }

          // 長押しタイマーをクリア（移動が検出されたため）
          if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
          }
        }
      }

      //地図が処理するタッチ（MOVEツール・ペンロック中の指ドラッグ）では描画処理をしない
      if (currentDrawTool === 'MOVE' || (isPencilModeActive && isPencilTouch.current === false)) {
        return;
      }
      if (gesture.numberActiveTouches === 2 || event.nativeEvent.touches.length >= 2) {
        //パームリジェクション: ペンロック中にPencilで描画している最中の指・手のひらは完全に無視する。
        //multiTouchSeenRefを戻すことで、指が離れた後もPencilの描画を続けられる
        if (isPencilModeActive && isPencilTouch.current === true) {
          multiTouchSeenRef.current = false;
          return;
        }
        multiTouchSeenRef.current = true;
        //後始末は1ジェスチャー1回だけ。毎フレーム再実行すると冪等でない処理
        //（cancelHandwritingStroke等）が二重適用され、無関係な描きかけが消える
        if (multiTouchHandledRef.current) return;
        multiTouchHandledRef.current = true;
        //タッチ開始直後の2本目着地はピンチ意図とみなし、1本目のGrantで拾った点を取り消す
        const isPinchIntentFromStart = getEventTimestamp(event) - touchStartTimeRef.current < PINCH_INTENT_DURATION_MS;
        if (isPinchIntentFromStart) {
          cancelHandwritingStroke();
        } else {
          //手書きの描きかけがあれば確定してから地図操作へ（描きかけの消失防止）
          commitHandwritingStroke();
        }
        //プロットはGrantで追加・移動したノードを取り消す（タップ確定はリリース時のため）
        cancelPlotGrant();
        //なげなわ選択の描きかけは破棄する
        if (currentDrawTool === 'SELECT') selectLine.current = [];
        //長押しタイマーが残っているとピンチ中に発火するためクリア
        if (longPressTimerRef.current) {
          clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
        }
        //ペンで描画中はストロークを破棄せず中断し、後で続きを描けるようにする
        pauseMapMemoDrawing(isPinchIntentFromStart);
        //2本指を地図操作へ引き渡すことはしない（地図ジェスチャーの可否はscrollEnabled等のpropsで
        //静的に決まる）。ツールON中の2本指はここまでの後始末だけして無視する。
        //地図を動かしたいときは地図移動ツールへの持ち替え（メモはツールをオフに）で行う
      } else if (isMapMemoDrawTool(currentMapMemoTool)) {
        //2本指が関与したジェスチャーでは、指を1本離した後の残り指で描かない
        if (!multiTouchSeenRef.current) handleMoveMapMemo(event);
      } else if (currentDrawTool === 'SELECT') {
        //2本指が関与したジェスチャーでは、指を1本離した後の残り指でなげなわを伸ばさない
        if (!multiTouchSeenRef.current) handleMoveSelect(pXY);
      } else if (isPlotTool(currentDrawTool)) {
        //2本指が関与したジェスチャーでは、指を1本離した後の残り指でノードを動かさない
        if (!multiTouchSeenRef.current) handleMovePlot(pXY);
      } else if (isHandwritingTool(currentDrawTool)) {
        //2本指が関与したジェスチャーでは、指を1本離した後の残り指で描かない
        if (!multiTouchSeenRef.current) handleMoveHandwriting(pXY, getEventTimestamp(event));
      }
    },
    [
      cancelHandwritingStroke,
      cancelPlotGrant,
      commitHandwritingStroke,
      currentDrawTool,
      currentMapMemoTool,
      getPXY,
      handleMoveHandwriting,
      handleMoveMapMemo,
      handleMovePlot,
      handleMoveSelect,
      selectLine,
      isPencilModeActive,
      isPencilTouch,
      pauseMapMemoDrawing,
    ]
  );

  const pressDeleteDraw = useCallback(async () => {
    if (drawLine.current.length === 0) return;
    const ret = await ConfirmAsync(t('DataEdit.confirm.deleteData'));
    if (ret) {
      const { isOK, message, layer } = deleteDraw();

      if (!isOK || layer === undefined) {
        await AlertAsync(message);
        return;
      }
      closeSheet();
      navigateToSplit?.('Data', { targetLayer: layer });
    }
  }, [closeSheet, deleteDraw, drawLine, navigateToSplit]);

  const handlePanResponderRelease = useCallback(
    async (event: GestureResponderEvent) => {
      //ペンロック中の指タッチは地図操作なので、情報取得タップ等を発火させない（リセット前に判定を取る）
      const wasPencilFingerTouch = isPencilModeActive && isPencilTouch.current === false;
      isPencilTouch.current = undefined;

      const pXY = getPXY(event);

      //ドラッグ距離（タップかドラッグかの判定用）。離した位置ではなくタッチ中の最大変位なので、
      //動かして戻した場合や、動かして止めてから離した場合もドラッグとして扱う
      const dragDistance = tapDragTrackerRef.current.release(pXY[0], pXY[1]);
      const isDragGesture = isDragDistance(dragDistance);

      // 長押しタイマーをクリア
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }

      if (route.params?.mode === 'editPosition') showDrawLine();

      //同時リフト時はchangedTouchesに複数入るため、記録漏れの保険としてここでも確認する
      const wasMultiTouch = multiTouchSeenRef.current || (event.nativeEvent.changedTouches?.length ?? 0) >= 2;
      multiTouchSeenRef.current = false;
      multiTouchHandledRef.current = false;

      if (wasPencilFingerTouch || wasMultiTouch) {
        //地図操作のタッチ（ペンロックの指）と2本指が関与したタッチでは描画を確定しない。
        //指が動かないズーム（2本指タップ・その場ピンチ）はMoveの2本指検出を通らないため、ここでも取り消す
        if (wasMultiTouch) {
          commitHandwritingStroke();
          pauseMapMemoDrawing();
        }
        //Grantで置いたプロットがlatlon未確定のまま残ると位置なしレコードとして保存されてしまうため、
        //ここでも必ず取り消す（Moveで取り消し済みなら無害）
        cancelPlotGrant();
        //なげなわの描きかけの残骸が画面に残らないようクリアする
        selectLine.current = [];
        //描きかけを再表示する（地図が動いた場合はmapRegion更新時に位置を再計算して表示される）
        showDrawLine({ immediate: true });
        lastMultiTouchEndRef.current = Date.now();
        longPressFiredRef.current = false;
        return;
      } else if (currentDrawTool === 'MOVE') {
        //タップだけ（地図が動いていない）ならregion変化イベントが来ず再計算が発火しないため即時再表示する。
        //ドラッグ時に即時表示すると旧位置のxyのまま再計算フラグが消費され、パン後にずれて固着するため、
        //従来どおりregion変化後の再計算で表示する
        showDrawLine(isDragGesture ? undefined : { immediate: true });
        return;
      } else if (currentDrawTool === 'SELECT') {
        handleReleaseSelect(pXY);
      } else if (currentDrawTool === 'PLOT_POINT' || currentDrawTool === 'ADD_LOCATION_POINT') {
        handleReleasePlotPoint();
      } else if (currentDrawTool === 'PLOT_LINE' || currentDrawTool === 'PLOT_POLYGON') {
        const finished = handleReleasePlotLinePolygon(pXY);
        if (finished) {
          if (route.params?.mode === 'editPosition') {
            const result = currentDrawTool === 'PLOT_LINE' ? saveLine(currentDrawStyle) : savePolygon(currentDrawStyle);
            const { isOK, message } = result;
            if (!isOK) {
              await AlertAsync(message);
              return;
            }
            finishEditPosition(true);
          } else {
            const result = currentDrawTool === 'PLOT_LINE' ? saveLine(currentDrawStyle) : savePolygon(currentDrawStyle);
            const { isOK, message, layer, recordSet } = result;
            if (!isOK) {
              await AlertAsync(message);
              return;
            }
            setDrawTool('NONE');
            //飛翔図・植生図は続けて描くのでデータ編集は開かない
            if (
              layer !== undefined &&
              layer.toolPalette === undefined &&
              recordSet !== undefined &&
              recordSet.length > 0
            ) {
              openSheet(2);
              navigateToSplit?.('DataEdit', {
                previous: 'Data',
                targetData: recordSet[0],
                targetLayer: layer,
              });
            }
          }
        }
      } else if (isHandwritingTool(currentDrawTool)) {
        handleReleaseHandwriting();
      } else if (currentDrawTool === 'SPLIT_LINE') {
        // 分割ツールの場合はリリース時に何もしない（確認ダイアログはGrantで処理）
        return;
      } else if (currentMapMemoTool !== 'NONE') {
        handleReleaseMapMemo(event);
      } else if (
        shouldHandleAsTap({
          dragDistance,
          longPressFired: longPressFiredRef.current,
          lastMultiTouchEnd: lastMultiTouchEndRef.current,
          now: Date.now(),
        })
      ) {
        //地図を動かしておらず、長押しポップアップも出しておらず、2本指ジェスチャーの直後でもない
        //純粋なタップのみ情報取得する（ピンチで遅れて離れた指が単発タップとして再認識される対策）
        if (isMeasuring) {
          // 測定モード中はタップ位置をB点に設定（再タップで置換）。情報取得ポップアップは抑制する。
          // 近く（40px以内）に表示中の既存ポイントがあればそのポイントへスナップする（起点と同じ規則）
          const snapPoint = findNearestVisiblePoint(pXY);
          if (snapPoint !== undefined) {
            setMeasureB(snapPoint.coordinate);
          } else {
            const latLonArray = xyArrayToLatLonObjects([pXY], mapRegion, mapSize, mapViewRef.current);
            if (latLonArray && latLonArray.length > 0) {
              setMeasureB({ latitude: latLonArray[0].latitude, longitude: latLonArray[0].longitude });
            }
          }
        } else {
          // 地図をドラッグしておらず、長押しポップアップを表示していない場合のみ情報取得
          // まずgetInfoOfFeatureを実行し、何も見つからなければgetInfoOfMapを実行
          const noFeatureFound = await getInfoOfFeature(event);
          if (noFeatureFound) {
            // フィーチャーが見つからなかった場合、かつ長押しポップアップが表示されていない場合のみgetInfoOfMapを実行
            if (!mapLocationInfo) {
              const xy = pXY;
              const latLonArray = xyArrayToLatLonObjects([xy], mapRegion, mapSize, mapViewRef.current);
              if (latLonArray && latLonArray.length > 0) {
                const latlon: Position = [latLonArray[0].longitude, latLonArray[0].latitude];
                await getInfoOfMap(latlon, xy);
              }
            }
          }
        }
      }
      // 長押し発火フラグをリセット
      longPressFiredRef.current = false;
    },
    [
      openSheet,
      cancelPlotGrant,
      commitHandwritingStroke,
      currentDrawStyle,
      currentDrawTool,
      currentMapMemoTool,
      finishEditPosition,
      getInfoOfFeature,
      getInfoOfMap,
      getPXY,
      pauseMapMemoDrawing,
      handleReleaseHandwriting,
      handleReleaseMapMemo,
      handleReleasePlotLinePolygon,
      handleReleasePlotPoint,
      handleReleaseSelect,
      isPencilModeActive,
      isPencilTouch,
      mapLocationInfo,
      mapRegion,
      mapSize,
      navigateToSplit,
      route.params,
      saveLine,
      savePolygon,
      selectLine,
      setDrawTool,
      showDrawLine,
      isMeasuring,
      setMeasureB,
      findNearestVisiblePoint,
    ]
  );

  const handlePanResponderTerminate = useCallback(() => {
    //地図側のネイティブジェスチャー（ピンチズーム等）にタッチが奪われた場合の後始末。
    //Grantで拾った点を取り消し、実質的な描きかけは保全する（リリースは呼ばれない）
    commitHandwritingStroke();
    cancelPlotGrant();
    pauseMapMemoDrawing();
    //リリースが呼ばれないため、ここで再表示を予約しないと描きかけが非表示のまま固着する
    //（地図がジェスチャーを取った後はmapRegionが更新されるので、再計算後に表示される）
    showDrawLine();
    isPencilTouch.current = undefined;
    tapDragTrackerRef.current.cancel();
    if (multiTouchSeenRef.current) lastMultiTouchEndRef.current = Date.now();
    multiTouchSeenRef.current = false;
    multiTouchHandledRef.current = false;
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressFiredRef.current = false;
  }, [cancelPlotGrant, commitHandwritingStroke, isPencilTouch, pauseMapMemoDrawing, showDrawLine]);

  const recordMultiTouch = useCallback((event: GestureResponderEvent) => {
    //2本目の指の着地はGrantを再発火しないため、ここで記録する（指が動かないズーム対策）
    if (event.nativeEvent.touches.length >= 2) {
      multiTouchSeenRef.current = true;
      //2本指では長押しポップアップを出さない
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    }
    //Web: 地図の上に載っている操作ボタン（拡大・縮小・コンパス・現在地）は地図の一部として同じViewに入っている。
    //ここで受け取ると、道具を持っているときにボタンの位置へ点や線が描かれてしまうので、ボタンに任せる
    return !isOnMapControl(event);
  }, []);

  const panResponder: PanResponderInstance = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: recordMultiTouch,
        onMoveShouldSetPanResponder: (event) => !isOnMapControl(event),
        onPanResponderStart: recordMultiTouch,
        onPanResponderGrant: handlePanResponderGrant,
        onPanResponderMove: handlePanResponderMove,
        onPanResponderRelease: handlePanResponderRelease,
        onPanResponderTerminate: handlePanResponderTerminate,
      }),
    [
      handlePanResponderGrant,
      handlePanResponderMove,
      handlePanResponderRelease,
      handlePanResponderTerminate,
      recordMultiTouch,
    ]
  );

  // editPosition用の遅延実行状態
  const [pendingEditPosition, setPendingEditPosition] = useState<{
    layer: LayerType;
    record: RecordType;
    featureType: FeatureButtonType;
    withCoord?: boolean;
  } | null>(null);

  // pendingEditPositionが設定されたら、mapRegion更新後に実行
  useEffect(() => {
    if (pendingEditPosition) {
      const { layer, record, featureType, withCoord } = pendingEditPosition;
      // 少し遅延を入れて確実にmapRegionが更新されてから実行
      const timer = setTimeout(() => {
        if (featureType === 'POINT') {
          // 位置なしレコードも編集対象として登録し、タップで設定した位置を既存レコードへ保存する
          selectObjectByFeature(layer, record, withCoord);
          setDrawTool('PLOT_POINT');
        } else if (featureType === 'LINE' || featureType === 'POLYGON') {
          // DataEditからの編集時は座標を再計算
          selectObjectByFeature(layer, record, true);
          setDrawTool(featureType === 'LINE' ? 'PLOT_LINE' : 'PLOT_POLYGON');
        }
        setPendingEditPosition(null);
      }, 100);

      return () => clearTimeout(timer);
    }
  }, [pendingEditPosition, mapRegion, selectObjectByFeature, setDrawTool]);

  // 分割確認ダイアログの処理
  const isSplitConfirmingRef = useRef(false);
  useEffect(() => {
    if (pendingSplitPosition === null) return;
    if (isSplitConfirmingRef.current) return; // 既に確認中なら何もしない

    isSplitConfirmingRef.current = true;

    const confirmAndSplit = async () => {
      const confirmed = await ConfirmAsync(t('Home.confirm.splitLine'));
      if (confirmed) {
        handleGrantSplitLine(pendingSplitPosition);
        if (route.params?.mode === 'editPosition') finishEditPosition(true);
        setDrawTool('NONE');
      }
      setPendingSplitPosition(null);
      isSplitConfirmingRef.current = false;
    };

    confirmAndSplit();
  }, [pendingSplitPosition, handleGrantSplitLine, route.params?.mode, finishEditPosition, setDrawTool]);

  useEffect(() => {
    //coordsは深いオブジェクトのため値を変更しても変更したとみなされない。

    // console.log('jump', route.params?.jumpTo);
    //console.log('previous', route.params?.previous);
    // console.log('tileMap', route.params?.tileMap);
    //console.log('mode', route.params?.mode);

    if (route.params?.previous === 'Home') {
      //プロジェクトのホームにジャンプする場合
      changeMapRegion(route.params.jumpTo, true);
      closeSheetLater(500);
    } else if (route.params?.previous === 'Settings') {
      //ecorismapを読み込んだときにプロジェクトのホームにジャンプする場合
      changeMapRegion(route.params.jumpTo, true);
      closeSheetLater(500);
      //toggleTerrain(false);
      if (Platform.OS !== 'web') toggleHeadingUp(false);
    } else if (route.params?.previous === 'Projects') {
      closeSheetLater(300);
    } else if (route.params?.previous === 'AccountSettings') {
      closeSheetLater(300);
    } else if (route.params?.previous === 'ProjectEdit') {
      //プロジェクトを開くときにプロジェクトのホームにジャンプする場合
      changeMapRegion(route.params.jumpTo, true);
      closeSheetLater(300);
    } else if (route.params?.previous === 'Data') {
      //絞り込んだデータの範囲にジャンプする場合
      changeMapRegion(route.params.jumpTo, true);
      openSheet(0);
    } else if (route.params?.previous === 'DataEdit') {
      if (route.params?.mode === 'jumpTo') {
        //データの範囲にジャンプする場合
        changeMapRegion(route.params.jumpTo, true);
        if (isLandscape) {
          openSheet(0);
        } else {
          openSheet(0);
        }
      } else if (route.params?.mode === 'editPosition') {
        if (route.params?.layer === undefined || route.params?.record === undefined) return;

        const layer = route.params.layer;
        const record = route.params.record;
        const featureType = layer.type as FeatureButtonType;
        const jumpTo = route.params.jumpTo;

        // UI準備
        closeSheetLater(300);
        if (finishEditPositionTimerRef.current !== undefined) {
          clearTimeout(finishEditPositionTimerRef.current);
          finishEditPositionTimerRef.current = undefined;
        }
        selectFeatureButton(featureType);
        setInfoToolActive(false);

        // まずマップを移動
        if (jumpTo) {
          changeMapRegion(jumpTo, true);
          // mapRegion更新後に編集モードを開始するため、pendingEditPositionを設定
          setPendingEditPosition({ layer, record, featureType, withCoord: route.params?.withCoord });
        } else {
          // jumpToがない場合はすぐに編集モードを開始（座標再計算なし）
          if (featureType === 'POINT') {
            // 位置なしレコードも編集対象として登録し、タップで設定した位置を既存レコードへ保存する
            selectObjectByFeature(layer, record, false);
            setDrawTool('PLOT_POINT');
          } else if (featureType === 'LINE' || featureType === 'POLYGON') {
            selectObjectByFeature(layer, record, false);
            setDrawTool(featureType === 'LINE' ? 'PLOT_LINE' : 'PLOT_POLYGON');
          }
        }
      }
    } else if (route.params?.previous === 'Maps') {
      if (route.params?.tileMap || route.params?.mode === 'download') {
        //ダウンロード画面を開いた場合
        closeSheetLater(500);
        toggleTerrain(false);
        if (Platform.OS !== 'web') toggleHeadingUp(false);
      } else if (route.params?.jumpTo) {
        //PDFの範囲にジャンプする場合
        closeSheetLater(300);
        toggleTerrain(false);
        if (Platform.OS !== 'web') toggleHeadingUp(false);
        changeMapRegion(route.params.jumpTo, true);
      } else {
        openSheet(2);
      }
    }
    //プロジェクトのホームにジャンプする時にjumpToをリセットしないと更新されないので必要
    navigation.setParams({ jumpTo: undefined, previous: undefined });

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.params?.jumpTo, route.params?.previous, route.params?.tileMap, route.params?.mode]);

  const onDrop = useCallback(
    async (acceptedFiles: File[]) => {
      if (Platform.OS !== 'web') return;
      const droppedFiles = await getDropedFile(acceptedFiles);
      if (droppedFiles.length > 0) {
        let allOK = true;
        // シェープファイルは同じ名前の .shp・.dbf・.prj などを1組にまとめて取り込む。それ以外は1ファイルずつ
        const { sets, orphans, others: files } = groupShapefileSets(droppedFiles);
        if (orphans.length > 0) {
          await AlertAsync(t('hooks.message.shapefileNeedsShp'));
          allOK = false;
        }
        for (const set of sets) {
          const parts = Object.values(set.parts);
          if (parts.some((part) => part.size === undefined)) {
            await AlertAsync(t('hooks.message.cannotGetFileSize'));
            allOK = false;
            continue;
          }
          if (parts.reduce((total, part) => total + (part.size ?? 0), 0) / 1024 > DROP_SHAPEFILE_MAX_KB) {
            await AlertAsync(t('hooks.message.cannotImportData'));
            allOK = false;
            continue;
          }
          const result = await importShapefile(parts);
          const notes = result.isOK
            ? result.message
                .split('\n')
                .filter((line) => line !== '' && line !== t('hooks.message.receiveFile'))
                .join('\n')
            : result.message;
          if (notes !== '') await AlertAsync(`${set.name}:${notes}`);
          if (!result.isOK) allOK = false;
        }
        for (const file of files) {
          const ext = getExt(file.name)?.toLowerCase();
          if (
            !(
              ext === 'gpx' ||
              ext === 'geojson' ||
              ext === 'kml' ||
              ext === 'kmz' ||
              ext === 'zip' ||
              ext === 'csv' ||
              ext === 'pdf' ||
              ext === 'pmtiles'
            )
          ) {
            await AlertAsync(t('hooks.message.wrongExtension'));
            allOK = false;
            continue;
          }

          if (file.size === undefined) {
            await AlertAsync(t('hooks.message.cannotGetFileSize'));
            allOK = false;
            continue;
          }
          const maxKB = ext === 'zip' ? DROP_SHAPEFILE_MAX_KB : ext === 'pdf' || ext === 'pmtiles' ? 30000 : 5000;
          if (file.size / 1024 > maxKB) {
            await AlertAsync(t('hooks.message.cannotImportData'));
            allOK = false;
            continue;
          }
          let result;

          if (ext === 'pdf') {
            setIsLoading(true);
            result = await importPdfFile(file.uri, file.name);
            setIsLoading(false);
            gotoMaps();
          } else if (ext === 'pmtiles') {
            setIsLoading(true);
            result = await importPmtilesFile(file.uri, file.name);
            setIsLoading(false);
            gotoMaps();
          } else {
            result = await importGeoFile(file.uri, file.name);
            // 成功時もmessageに「一部除外」「写真の欠落」の件数が付くことがある。最後の完了通知とは別にファイル単位で伝える
            const notes = result.isOK
              ? result.message
                  .split('\n')
                  .filter((line) => line !== '' && line !== t('hooks.message.receiveFile'))
                  .join('\n')
              : '';
            if (notes !== '') await AlertAsync(`${file.name}:${notes}`);
          }
          if (!result.isOK) {
            await AlertAsync(`${file.name}:${result.message}`);
            allOK = false;
          }
        }
        if (allOK) await AlertAsync(t('hooks.message.receiveFile'));
      } else {
        await AlertAsync(t('hooks.message.cannotGetFileSize'));
      }
    },
    [gotoMaps, importGeoFile, importPdfFile, importPmtilesFile, importShapefile]
  );

  useEffect(() => {
    //Web版は自分の位置は共有しない。取得はする。
    //衛星捕捉中（stale=キャッシュ位置表示中）は古い位置をメンバーへ配信しない。
    if (Platform.OS !== 'web' && !isLocationStale) {
      uploadLocation(currentLocation);
    }
  }, [currentLocation, isLocationStale, uploadLocation]);

  useEffect(() => {
    //編集中にアプリを落とした場合に再起動時に編集を破棄する
    setIsEditingRecord(false);
    dispatch(editSettingsAction({ isEditingLayer: false, isEditingMap: false }));

    if (Platform.OS === 'web') return;

    //起動時に読み込む場合

    (async () => {
      await importExternalFiles();
      const size = await calculateStorageSize();
      //console.log('size', size, 'MB');
      if (size > 15) {
        await AlertAsync(`${Math.floor(size)}MB > 15MB \n ${t('Home.alert.storage')}`);
      }
    })();

    //バックグラウンド時に読み込む場合
    const subscription = RNAppState.addEventListener('change', async (nextAppState: AppStateStatus) => {
      if (nextAppState === 'active') {
        await importExternalFiles();
        const size = await calculateStorageSize();
        //console.log('size', size, 'MB');
        if (size > 15) {
          await AlertAsync(`${Math.floor(size)}MB > 15MB \n ${t('Home.alert.storage')}`);
        }
      }
    });
    return () => {
      subscription.remove();
    };

    async function importExternalFiles() {
      const files = await getReceivedFiles();
      if (files === undefined) return;
      const file = files.find((f) => {
        const ext = getExt(f.name)?.toLowerCase();
        if (ext === 'gpx' || ext === 'geojson' || ext === 'csv') return true;
      });
      if (file === undefined) return;
      if (file.size === undefined) {
        await AlertAsync(t('hooks.message.cannotGetFileSize'));
        return;
      }
      if (file.size / 1024 > 3000) {
        await AlertAsync(t('hooks.message.cannotImportData'));
        return;
      }
      const { message } = await importGeoFile(file.uri, file.name);
      if (message !== '') await AlertAsync(message);
      await deleteReceivedFiles(files);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // クリーンアップ処理: タイマーをクリア
  useEffect(() => {
    return () => {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  // POIタップの制御用関数
  const setPoiInfoWithControl = useCallback(
    (poi: PoiInfoType | null) => {
      // ドローツールが開いていても、特定のツールが選択されていない場合はPOIタップを有効にする
      if ((featureButton === 'NONE' || currentDrawTool === 'NONE') && currentMapMemoTool === 'NONE') {
        setPoiInfo(poi);
      }
    },
    [featureButton, currentDrawTool, currentMapMemoTool]
  );

  // MapViewContextの値をメモ化
  const mapViewContextValue = useMemo(
    () => ({
      mapViewRef,
      mapType,
      zoom,
      zoomDecimal,
      onRegionChangeMapView,
      onRegionChangingMapView,
      mapRotateEnabled,
      onDragMapView,
      onDrop,
      pressZoomIn,
      pressZoomOut,
      pressCompass,
      headingUp,
      azimuth,
      currentLocation: currentLocation
        ? {
            latitude: currentLocation.latitude,
            longitude: currentLocation.longitude,
            altitude: currentLocation.altitude ?? undefined,
            accuracy: currentLocation.accuracy ?? undefined,
          }
        : null,
      isLocationStale,
      gpsState,
      pressGPS,
      openGpsSettings,
      updateLocationFromWebGeolocate,
      endWebGeolocate,
      panResponder,
      isDrawLineVisible,
      isTerrainActive,
      toggleTerrain,
      poiInfo,
      setPoiInfo: setPoiInfoWithControl,
      mapLocationInfo,
      setMapLocationInfo,
      trackPointInfo,
      setTrackPointInfo,
      pressCreateViewshed,
    }),
    [
      mapViewRef,
      mapType,
      zoom,
      zoomDecimal,
      onRegionChangeMapView,
      onRegionChangingMapView,
      mapRotateEnabled,
      onDragMapView,
      onDrop,
      pressZoomIn,
      pressZoomOut,
      pressCompass,
      headingUp,
      azimuth,
      currentLocation,
      isLocationStale,
      gpsState,
      pressGPS,
      openGpsSettings,
      updateLocationFromWebGeolocate,
      endWebGeolocate,
      panResponder,
      isDrawLineVisible,
      isTerrainActive,
      toggleTerrain,
      poiInfo,
      setPoiInfoWithControl,
      mapLocationInfo,
      setMapLocationInfo,
      trackPointInfo,
      pressCreateViewshed,
    ]
  );

  // 3D地形ビュー向け: 位置・方位を含まない安定値だけのコンテキスト
  // （MapViewContextはGPS更新のたびに作り直されるため、描画ループを持つ3Dでは使えない）
  const mapViewStableContextValue = useMemo(
    () => ({ mapViewRef, zoom, zoomDecimal, onDragMapView, setMapLocationInfo }),
    [mapViewRef, zoom, zoomDecimal, onDragMapView, setMapLocationInfo]
  );

  // DrawingToolsContextの値をメモ化（SVG描画要素を除外）
  //地図移動へ一時的に持ち替えている間、持ち替え前の道具（戻り先）。それ以外はundefined
  const pausedDrawTool = currentDrawTool === 'MOVE' ? toolBeforeMove : undefined;
  const drawingToolsContextValue = useMemo(
    () => ({
      // Drawing states (grouped for better memoization)
      drawingState: {
        isEditingDraw,
        isEditingObject,
        isSelectedDraw,
        hasStandaloneSymbol,
      },

      // Current tools (grouped for better memoization)
      currentTools: {
        featureButton,
        currentDrawTool,
        currentPointTool,
        currentLineTool,
        currentPolygonTool,
        pausedDrawTool,
      },

      // Tool actions (stable references)
      selectFeatureButton,
      pressFeatureButton,
      selectDrawTool,
      setPointTool,
      setLineTool,
      setPolygonTool,

      // Drawing actions (stable references)
      onDragEndPoint,
      pressUndoDraw,
      pressRedoDraw,
      isUndoable: isDrawUndoable,
      isRedoable: isDrawRedoable,
      pressUndo,
      pressRedo,
      isUndoAvailable,
      isRedoAvailable,
      pressSaveDraw,
      cancelDraw,
      pressDeleteDraw,
      finishEditObject,
      resetDrawTools,

      // Editing layer chip
      editingLayerName,
      editingLayer,
      selectFieldValues,
      addFieldValue,
      updateFieldValue,
      deleteFieldValue,
      pendingPaletteDrawTool,
      setPendingPaletteDrawTool,
      pressEditingLayerButton,

      //個別色レイヤ（色・太さボタンの常時表示と通常作図への反映）
      isIndividualStyleLayer,
      //単一オブジェクト選択中の太さ（太さパレットの初期値）
      selectedObjectWidthType: selectedSingleObjectStyle?.widthType,
      selectedObjectArrowStyle: selectedSingleObjectStyle?.arrowStyle,
      switchSelectionToSplit,
      //手書きペンのサブツールと設定モーダル
      handwritingSubTool,
      setHandwritingSubTool,
      symbolDetailField,
      selectSymbolDetail,
      openHandwritingSettingsTab,

      // Backward compatibility (to be deprecated gradually)
      isEditingDraw,
      isEditingObject,
      isAreaSelected,
      isSelectedDraw,
      hasStandaloneSymbol,
      featureButton,
      currentDrawTool,
      currentPointTool,
      currentLineTool,
      currentPolygonTool,
      pausedDrawTool,
    }),
    [
      isEditingDraw,
      isEditingObject,
      isAreaSelected,
      isSelectedDraw,
      hasStandaloneSymbol,
      featureButton,
      currentDrawTool,
      currentPointTool,
      currentLineTool,
      currentPolygonTool,
      pausedDrawTool,
      selectFeatureButton,
      pressFeatureButton,
      selectDrawTool,
      setPointTool,
      setLineTool,
      setPolygonTool,
      onDragEndPoint,
      pressUndoDraw,
      pressRedoDraw,
      isDrawUndoable,
      isDrawRedoable,
      pressUndo,
      pressRedo,
      isUndoAvailable,
      isRedoAvailable,
      pressSaveDraw,
      cancelDraw,
      pressDeleteDraw,
      finishEditObject,
      resetDrawTools,
      editingLayerName,
      editingLayer,
      selectFieldValues,
      addFieldValue,
      updateFieldValue,
      deleteFieldValue,
      pendingPaletteDrawTool,
      pressEditingLayerButton,
      isIndividualStyleLayer,
      selectedSingleObjectStyle?.widthType,
      selectedSingleObjectStyle?.arrowStyle,
      switchSelectionToSplit,
      handwritingSubTool,
      setHandwritingSubTool,
      symbolDetailField,
      selectSymbolDetail,
      openHandwritingSettingsTab,
    ]
  );

  // PDFExportContextの値をメモ化
  const pdfExportContextValue = useMemo(
    () => ({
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
    }),
    [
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
    ]
  );

  // LocationTrackingContextの値をメモ化
  const locationTrackingContextValue = useMemo(
    () => ({
      trackingState,
      trackMetadata,
      memberLocations,
      pressTracking,
      pressSyncPosition,
      editPositionMode: route.params?.mode === 'editPosition',
      editPositionLayer: route.params?.layer,
      editPositionRecord: route.params?.record,
      finishEditPosition,
    }),
    [
      trackingState,
      trackMetadata,
      memberLocations,
      pressTracking,
      pressSyncPosition,
      route.params?.mode,
      route.params?.layer,
      route.params?.record,
      finishEditPosition,
    ]
  );

  // ProjectContextの値をメモ化
  const projectContextValue = useMemo(
    () => ({
      projectName,
      isSynced,
      isShowingProjectButtons,
      isSettingProject,
      pressProjectLabel,
      pressJumpProject,
      pressDownloadData,
      pressCloseProject,
      pressUploadData,
      pressSaveProjectSetting,
      pressDiscardProjectSetting,
      gotoProjects,
      gotoAccount,
      gotoLogin,
      pressLogout,
      googleAccountEmail,
      pressDisconnectDrive,
      gotoDriveProjects,
    }),
    [
      projectName,
      isSynced,
      isShowingProjectButtons,
      isSettingProject,
      pressProjectLabel,
      pressJumpProject,
      pressDownloadData,
      pressCloseProject,
      pressUploadData,
      pressSaveProjectSetting,
      pressDiscardProjectSetting,
      gotoProjects,
      gotoAccount,
      gotoLogin,
      pressLogout,
      googleAccountEmail,
      pressDisconnectDrive,
      gotoDriveProjects,
    ]
  );

  // SVGDrawingContextの値（RefObjectがあるためメモ化しない）
  const svgDrawingContextValue = {
    featuresTransformAngle,
    // Drawing tools SVG data
    drawLine,
    editingLine: editingLineXY,
    selectLine,

    // MapMemo SVG data
    mapMemoEditingLine: mapMemoEditingLine.current,
    mapMemoEditingLineLatLon: mapMemoEditingLineLatLon.current,
    mapViewRef: mapViewRef.current,
    isPencilTouch: isPencilTouch.current,
  };

  // TileManagementContextの値をメモ化
  const tileManagementContextValue = useMemo(
    () => ({
      downloadMode,
      downloadTileMapName,
      tileMaps,
      savedTileSize,
      isDownloading,
      downloadArea,
      savedArea,
      downloadProgress,
      selectedTileMapIds,
      selectedDisplayTileMapId,
      isDownloadPossible,
      toggleTileMapSelection,
      setSelectedDisplayTileMapId,
      pressDownloadTiles,
      pressStopDownloadTiles,
      pressDeleteTiles,
    }),
    [
      downloadMode,
      downloadTileMapName,
      tileMaps,
      savedTileSize,
      isDownloading,
      downloadArea,
      savedArea,
      downloadProgress,
      selectedTileMapIds,
      selectedDisplayTileMapId,
      isDownloadPossible,
      toggleTileMapSelection,
      pressDownloadTiles,
      pressStopDownloadTiles,
      pressDeleteTiles,
    ]
  );

  // MapMemoContextの値をメモ化
  const mapMemoContextValue = useMemo(
    () => ({
      currentMapMemoTool,
      visibleMapMemoColor,
      currentPenWidth,
      penColor,
      colorPickerColor,
      penWidth,
      isPencilModeActive,
      isUndoable,
      isRedoable,
      mapMemoLines,
      arrowStyle,
      setArrowStyle: setArrowStyleMarked,
      isStraightStyle,
      setIsStraightStyle,
      selectMapMemoTool,
      setPenWidth: setPenWidthMarked,
      setVisibleMapMemoColor,
      selectPenColor: selectPenColorMarked,
      pressUndoMapMemo,
      pressRedoMapMemo,
      togglePencilMode,
    }),
    [
      currentMapMemoTool,
      visibleMapMemoColor,
      currentPenWidth,
      penColor,
      colorPickerColor,
      penWidth,
      isPencilModeActive,
      isUndoable,
      isRedoable,
      mapMemoLines,
      arrowStyle,
      setArrowStyleMarked,
      isStraightStyle,
      setIsStraightStyle,
      selectMapMemoTool,
      setPenWidthMarked,
      setVisibleMapMemoColor,
      selectPenColorMarked,
      pressUndoMapMemo,
      pressRedoMapMemo,
      togglePencilMode,
    ]
  );

  // DataSelectionContextの値をメモ化
  const dataSelectionContextValue = useMemo(
    () => ({
      pointDataSet,
      lineDataSet,
      polygonDataSet,
      selectedRecord,
      isEditingRecord,
    }),
    [pointDataSet, lineDataSet, polygonDataSet, selectedRecord, isEditingRecord]
  );

  // InfoToolContextの値をメモ化
  const infoToolContextValue = useMemo(
    () => ({
      currentInfoTool,
      isInfoToolActive,
      vectorTileInfo,
      selectInfoTool,
      setVisibleInfoPicker,
      setInfoToolActive,
      closeVectorTileInfo,
      getInfoOfMap,
      getInfoOfFeatureAt,
    }),
    [
      currentInfoTool,
      isInfoToolActive,
      vectorTileInfo,
      selectInfoTool,
      getInfoOfMap,
      getInfoOfFeatureAt,
      setVisibleInfoPicker,
      setInfoToolActive,
      closeVectorTileInfo,
    ]
  );

  // AppStateContextの値をメモ化
  const appStateContextValue = useMemo(
    () => ({
      isOffline: effectiveOffline, // effectiveOfflineを使用
      restored,
      attribution,
      isLoading,
      setLoading: setIsLoading,
      user,
      gotoMaps,
      gotoSettings,
      gotoLayers,
      gotoHome,
      onSplitRouteChange: setCurrentSplitRoute,
      bottomSheetRef,
      onCloseBottomSheet,
      onSheetIndexChange,
      updatePmtilesURL,
    }),
    [
      effectiveOffline, // isOfflineの代わりにeffectiveOfflineを依存配列に含める
      restored,
      attribution,
      isLoading,
      user,
      gotoMaps,
      gotoSettings,
      gotoLayers,
      gotoHome,
      setIsLoading,
      bottomSheetRef,
      onCloseBottomSheet,
      onSheetIndexChange,
      updatePmtilesURL,
    ]
  );

  return (
    <MapViewContext.Provider value={mapViewContextValue}>
      <MapViewStableContext.Provider value={mapViewStableContextValue}>
        <DrawingToolsContext.Provider value={drawingToolsContextValue}>
          <PDFExportContext.Provider value={pdfExportContextValue}>
            <LocationTrackingContext.Provider value={locationTrackingContextValue}>
              <ProjectContext.Provider value={projectContextValue}>
                <SVGDrawingContext.Provider value={svgDrawingContextValue}>
                  <TileManagementContext.Provider value={tileManagementContextValue}>
                    <MapMemoContext.Provider value={mapMemoContextValue}>
                      <DataSelectionContext.Provider value={dataSelectionContextValue}>
                        <InfoToolContext.Provider value={infoToolContextValue}>
                          <AppStateContext.Provider value={appStateContextValue}>
                            <Home />
                            <HomeModalTermsOfUse />
                            <HomeModalUpdateInfo />
                            <HomeModalMapMemoSettings
                              visible={visibleMapMemoSettings}
                              mode={featureButton === 'MEMO' ? 'MEMO' : 'DRAW_LINE'}
                              handwritingSubTool={handwritingSubTool}
                              selectHandwritingSubTool={setHandwritingSubTool}
                              tab={mapMemoSettingsTab}
                              currentMapMemoTool={currentMapMemoTool}
                              currentPenWidth={currentPenWidth}
                              arrowStyle={arrowStyle}
                              isStraightStyle={isStraightStyle}
                              snapWithLine={snapWithLine}
                              selectMapMemoTool={selectMapMemoTool}
                              selectMapMemoPenWidth={setPenWidth}
                              selectMapMemoArrowStyle={setArrowStyle}
                              selectMapMemoStraightStyle={setIsStraightStyle}
                              selectMapMemoSnapWithLine={setSnapWithLine}
                              setTab={setMapMemoSettingsTab}
                              close={closeMapMemoSettings}
                            />
                            <HomeModalInfoPicker
                              modalVisible={visibleInfoPicker}
                              currentInfoTool={currentInfoTool}
                              selectInfoTool={selectInfoTool}
                              setVisibleInfoPicker={setVisibleInfoPicker}
                            />
                            <HomeModalLayerSelect {...layerSelectProps} />
                            <HomeModalPDFSettings
                              visible={isPDFSettingsVisible}
                              pdfOrientation={pdfOrientation}
                              pdfPaperSize={pdfPaperSize}
                              pdfScale={pdfScale}
                              pdfOrientations={pdfOrientations}
                              pdfPaperSizes={pdfPaperSizes}
                              pdfScales={pdfScales}
                              pdfTileMapZoomLevel={pdfTileMapZoomLevel}
                              pdfTileMapZoomLevels={pdfTileMapZoomLevels}
                              outputVRT={outputVRT}
                              outputDataPDF={outputDataPDF}
                              setPdfOrientation={setPdfOrientation}
                              setPdfPaperSize={setPdfPaperSize}
                              setPdfScale={setPdfScale}
                              setPdfTileMapZoomLevel={setPdfTileMapZoomLevel}
                              setOutputVRT={setOutputVRT}
                              setOutputDataPDF={setOutputDataPDF}
                              pressOK={() => setIsPDFSettingsVisible(false)}
                            />
                            <HomeModalViewshedSettings
                              visible={viewshedTarget !== null}
                              distanceKm={viewshedDistanceKm}
                              observerHeight={viewshedObserverHeight}
                              setDistanceKm={setViewshedDistanceKm}
                              setObserverHeight={setViewshedObserverHeight}
                              snapName={viewshedSnapPoint?.name}
                              useSnapPoint={viewshedUseSnap}
                              setUseSnapPoint={setViewshedUseSnap}
                              pressOK={pressViewshedOK}
                              pressCancel={pressViewshedCancel}
                            />
                            {conflictState.visible && conflictState.queue.length > 0 && (
                              <ConflictResolverModal
                                visible={conflictState.visible}
                                candidates={conflictState.queue[0].candidates}
                                id={conflictState.queue[0].id}
                                onSelect={handleSelect}
                                onBulkSelect={handleBulkSelect}
                              />
                            )}
                            {savingTrackStatus.isSaving && (
                              <View style={styles.savingIndicator}>
                                <View style={styles.savingIndicatorContent}>
                                  <ActivityIndicator size="large" color={COLOR.PROGRESS_BAR_FILL} />
                                  <Text style={styles.savingIndicatorText}>{savingTrackStatus.message}</Text>
                                  {savingTrackStatus.phase !== '' && (
                                    <View style={styles.progressBar}>
                                      <View
                                        style={[
                                          styles.progressBarFill,
                                          {
                                            width: `${
                                              savingTrackStatus.phase === 'merging'
                                                ? 25
                                                : savingTrackStatus.phase === 'filtering'
                                                  ? 50
                                                  : savingTrackStatus.phase === 'cleaning'
                                                    ? 75
                                                    : savingTrackStatus.phase === 'saving'
                                                      ? 90
                                                      : 0
                                            }%`,
                                          },
                                        ]}
                                      />
                                    </View>
                                  )}
                                </View>
                              </View>
                            )}
                          </AppStateContext.Provider>
                        </InfoToolContext.Provider>
                      </DataSelectionContext.Provider>
                    </MapMemoContext.Provider>
                  </TileManagementContext.Provider>
                </SVGDrawingContext.Provider>
              </ProjectContext.Provider>
            </LocationTrackingContext.Provider>
          </PDFExportContext.Provider>
        </DrawingToolsContext.Provider>
      </MapViewStableContext.Provider>
    </MapViewContext.Provider>
  );
}

const styles = StyleSheet.create({
  savingIndicator: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: COLOR.SAVING_OVERLAY,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 9999,
  },
  savingIndicatorContent: {
    backgroundColor: COLOR.WHITE,
    borderRadius: 10,
    padding: 20,
    minWidth: 250,
    alignItems: 'center',
    shadowColor: COLOR.BLACK,
    shadowOffset: {
      width: 0,
      height: 2,
    },
    shadowOpacity: 0.25,
    shadowRadius: 3.84,
    elevation: 5,
  },
  savingIndicatorText: {
    marginTop: 10,
    fontSize: 16,
    color: COLOR.TEXT_DARK,
    textAlign: 'center',
  },
  progressBar: {
    marginTop: 15,
    height: 6,
    width: 200,
    backgroundColor: COLOR.PROGRESS_BAR_BG,
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: COLOR.PROGRESS_BAR_FILL,
    borderRadius: 3,
  },
});

// 外部コンポーネント - BottomSheetNavigationProvider でラップ
export default function HomeContainers(props: Props_Home) {
  // ルート変更を追跡するためのstate（HomeContainersInnerで使用）
  const [, setCurrentSplitRoute] = useState<string>('Layers');

  // gotoHome用のナビゲーション関数
  const handleNavigateToHome = useCallback(
    (params?: NavigateToHomeParams) => {
      props.navigation.navigate('Home', {
        previous: params?.previous || 'Home',
        mode: params?.mode,
        tileMap: params?.tileMap,
        jumpTo: params?.jumpTo,
        layer: params?.layer,
        record: params?.record,
        withCoord: params?.withCoord,
      });
    },
    [props.navigation]
  );

  return (
    <ViewshedProvider>
      <MeasureProvider>
        <TrackFocusProvider>
          <TrackPhotoProvider>
            <BottomSheetNavigationProvider onRouteChange={setCurrentSplitRoute} onNavigateToHome={handleNavigateToHome}>
              <HomeContainersInner {...props} />
            </BottomSheetNavigationProvider>
          </TrackPhotoProvider>
        </TrackFocusProvider>
      </MeasureProvider>
    </ViewshedProvider>
  );
}
