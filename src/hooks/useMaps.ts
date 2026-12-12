import { useCallback, useMemo, useState } from 'react';
import * as FileSystem from 'expo-file-system/legacy';
import { ulid } from 'ulid';
import { TILE_FOLDER } from '../constants/AppConstants';
import { boundaryType, TileMapItemType, TileMapType } from '../types';
import { Platform } from 'react-native';
import { shallowEqual, useDispatch, useSelector } from 'react-redux';
import { editSettingsAction } from '../modules/settings';
import { RootState, AppDispatch } from '../store';
import { addTileMapAction, deleteTileMapAction, setTileMapsAction, updateTileMapAction } from '../modules/tileMaps';
import { cloneDeep } from 'lodash';
import { isTileMapType, isValidMapListURL, parseMapListCsv } from '../utils/Map';
import { t } from '../i18n/config';
import { AlertAsync } from '../components/molecules/AlertAsync';
import { decodeUri } from '../utils/File.web';
import { blobToBase64 } from '../utils/blob';
import { convert, warpedFileType } from 'react-native-gdalwarp';
import { webMercatorToLatLon } from '../utils/Coords';
import { Buffer } from 'buffer';
import { unlink, exportFileFromData } from '../utils/File';
import { withTileSignature } from '../utils/TileSignature';
import { convertPDFToGeoTiff } from '../utils/PDF';
import { db } from '../utils/db';
import { saveStyleToPmtilesDb } from '../utils/pmtilesLocalStore';
import { parseStyleLayers } from '../utils/vectorStyleFile';
import { withTimeout } from '../utils/promiseTimeout';
import { getErrorMessage } from '../utils/errorInfo';
import { findPdfPageMaps } from '../utils/pdfTileMap';
import { isSharedPdfMap, mapExportNotice, prepareMapsForExport } from '../utils/mapExport';
import { clearRefetchableTileCache, clearWebTileCache, regionsAfterTileCacheClear } from '../utils/tileCacheCleanup';
import { discardStaleTileSources } from '../utils/tileSourceCleanup';
import { clearAllDemCaches } from '../utils/demSource';
import { clearTerrainTextureCache } from '../utils/terrain3d/textureDiskCache';
import { clearPmtileProviders } from '../utils/terrain3d/pmtileRasterizer';
import { generateTilesFromPDF } from '../utils/PDF';
import * as pmtiles from 'pmtiles';
import * as projectStorage from '../lib/firebase/storage';
import dayjs from 'dayjs';
import sanitize from 'sanitize-filename';

const PDF_PROGRESS = {
  idle: 0,
  downloadStart: 0,
  downloadEnd: 45,
  convertStart: 50,
  convertEnd: 100,
} as const;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const formatProgress = (value: number) => Math.round(value).toString();

const PMTILES_HEADER_TIMEOUT_MS = 5000;

type ReadStyleFileResult = { isOK: true; message: ''; style: string } | { isOK: false; message: string };

export type UseMapsReturnType = {
  progress: string;
  mapListURL: string;
  mapList: TileMapItemType[];
  maps: TileMapType[];
  editedMap: TileMapType;
  isOffline: boolean;
  isMapEditorOpen: boolean;
  filterdMaps: TileMapType[];
  changeVisible: (visible: boolean, tileMap: TileMapType) => void;
  changeMapOrder: (tileMap: TileMapType, direction: 'up' | 'down') => void;
  toggleOnline: () => void;
  deleteMap: (deletedTileMap: TileMapType) => Promise<{
    isOK: boolean;
    message: string;
  }>;
  openEditMap: (editTileMap: TileMapType | null) => {
    isOK: boolean;
    message: string;
  };
  closeEditMap: () => void;
  saveMap: (newTileMap: TileMapType) => void;
  fetchMapList: (signal: AbortSignal) => Promise<{
    isOK: boolean;
    message: string;
  }>;
  saveMapListURL: (url: string) => void;
  readStyleFile: (uri: string) => Promise<ReadStyleFileResult>;
  saveStyleFile: (mapId: string, style: string) => Promise<{ isOK: boolean; message: string }>;
  importMapFile: (
    uri: string,
    name: string,
    ext: string,
    id?: string,
    key?: string
  ) => Promise<{
    isOK: boolean;
    message: string;
  }>;
  importPdfFile: (
    uri: string,
    name: string,
    id?: string
  ) => Promise<{
    isOK: boolean;
    message: string;
  }>;
  importPmtilesFile: (
    uri: string,
    name: string,
    id?: string
  ) => Promise<{
    isOK: boolean;
    message: string;
  }>;
  clearTileCache: () => Promise<void>;
  clearTiles: (tileMap_: TileMapType) => Promise<void>;
  updatePmtilesURL: () => Promise<void>;

  changeExpand: (expanded: boolean, tileMap: TileMapType) => void;
  getPmtilesBoundary: (url: string) => Promise<{
    header: pmtiles.Header | undefined;
    boundary: boundaryType | undefined;
  }>;
  updateMapOrder: (data: TileMapType[], from: number, to: number) => void;
  onDragBegin: (tileMap: TileMapType) => void;
  exportSingleMap: (tileMap: TileMapType) => Promise<{ isOK: boolean; message: string }>;
};

export const useMaps = (): UseMapsReturnType => {
  const dispatch = useDispatch<AppDispatch>();
  const isOffline = useSelector((state: RootState) => state.settings.isOffline, shallowEqual);
  const mapListURL = useSelector((state: RootState) => state.settings.mapListURL, shallowEqual);
  const maps = useSelector((state: RootState) => state.tileMaps);
  const tileRegions = useSelector((state: RootState) => state.settings.tileRegions, shallowEqual);
  // 署名付き配信のPDFに対応する。既存のBasic認証(URLのuserinfo)とは排他ではなく併用できる。
  const tileSignatures = useSelector((state: RootState) => state.tileSignatures);
  const [editedMap, setEditedMap] = useState({} as TileMapType);
  const [isMapEditorOpen, setMapEditorOpen] = useState(false);
  const [progress, setProgress] = useState(formatProgress(PDF_PROGRESS.idle));
  const mapList = useSelector((state: RootState) => state.settings.mapList, shallowEqual);

  const filterdMaps = useMemo(
    () =>
      maps.filter((map) => {
        if (map.isGroup) return true;
        if (!map.groupId) return true;
        // 親グループのexpanded状態を確認
        const parentGroup = maps.find((m) => m.id === map.groupId);
        return parentGroup?.expanded === true;
      }),
    [maps]
  );

  const fetchMapList = useCallback(
    async (signal: AbortSignal) => {
      //console.log('###', mapListURL);
      dispatch(editSettingsAction({ mapList: [] }));
      if (mapListURL === undefined) return { isOK: true, message: '' };
      if (!isValidMapListURL(mapListURL)) {
        return { isOK: false, message: t('hooks.message.inputMaplistURL') };
      }
      try {
        const response = await fetch(mapListURL, { signal: signal });
        // 公開停止・権限なしのときは HTML のエラーページが返り、「データ形式が不正」と誤って案内してしまう
        if (!response.ok) return { isOK: false, message: t('hooks.message.failGetData') };
        const csv = await response.text();
        let parsed: ReturnType<typeof parseMapListCsv>;
        try {
          parsed = parseMapListCsv(csv);
        } catch (e) {
          // 引用符が閉じていないなど
          return { isOK: false, message: t('hooks.message.invalidDataFormat') };
        }
        const { items: mapListArray, invalidCount } = parsed;
        if (mapListArray.length === 0 && invalidCount > 0) {
          return { isOK: false, message: t('hooks.message.invalidDataFormat') };
        }
        if (mapListArray.length > 50) {
          return { isOK: false, message: t('hooks.message.tooManyMapList') };
        }
        dispatch(editSettingsAction({ mapList: mapListArray }));
        if (invalidCount > 0) {
          return { isOK: false, message: t('hooks.message.someInvalidMapList', { count: invalidCount }) };
        }
        return { isOK: true, message: '' };
      } catch (error) {
        if (typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError') {
          //console.log('Aborted!!');
          return { isOK: true, message: '' };
        }
        //console.log(error);
        return { isOK: false, message: t('hooks.message.failGetData') };
      }
    },
    [dispatch, mapListURL]
  );

  const clearTiles = useCallback(
    async (tileMap_: TileMapType) => {
      if (Platform.OS === 'web') {
        await db.geotiff.delete(tileMap_.id);
        await db.pmtiles.delete(tileMap_.id);
      } else {
        const { uri } = await FileSystem.getInfoAsync(`${TILE_FOLDER}/${tileMap_.id}/`);
        if (uri) {
          await FileSystem.deleteAsync(uri);
          const newTileRegions = tileRegions.filter((tileRegion) => tileRegion.tileMapId !== tileMap_.id);
          dispatch(editSettingsAction({ tileRegions: newTileRegions }));
        }
      }
    },
    [dispatch, tileRegions]
  );

  // 取り直せるタイルだけを消す。PDF 地図のタイル・取り込んだスタイル・boundary.json・Web の取り込み実体は
  // 取り直す経路が無く、「キャッシュ」の操作で地図が壊れるため残す（タイル監査 M-H2）
  const clearTileCache = useCallback(async () => {
    // 標高タイル（Mapterhorn・オンライン DEM）も配信元から取り直せるキャッシュ。
    // 3D のテクスチャは一時的な失敗で付いた「タイルなし」の印もここでしか消せない（M-M7）
    // これらを消せなくても地図タイルのクリアは続ける
    try {
      await clearAllDemCaches();
    } catch (e) {
      console.warn('clearAllDemCaches failed:', e);
    }
    if (Platform.OS === 'web') {
      await clearWebTileCache();
      return;
    }
    try {
      await clearTerrainTextureCache();
      await clearPmtileProviders();
    } catch (e) {
      console.warn('clear 3D caches failed:', e);
    }
    await dispatch(async (thunkDispatch, getState) => {
      const clearedIds = await clearRefetchableTileCache((getState() as RootState).tileMaps);
      // 削除中に変わった記録を巻き戻さないよう、消し終えてから最新の記録を読む
      const { tileRegions: latestRegions } = (getState() as RootState).settings;
      thunkDispatch(editSettingsAction({ tileRegions: regionsAfterTileCacheClear(latestRegions, clearedIds) }));
    });
  }, [dispatch]);

  const changeVisible = useCallback(
    (visible: boolean, tileMap: TileMapType) => {
      dispatch((thunkDispatch, getState) => {
        // getState()から最新のmapsを取得（stale closure対策）
        const currentMaps = (getState() as RootState).tileMaps;
        const newTileMaps = cloneDeep(currentMaps);
        const index = newTileMaps.findIndex(({ id }: TileMapType) => id === tileMap.id);
        newTileMaps[index].visible = visible;

        const groupTileMapId = currentMaps[index].id;
        newTileMaps.forEach((item: TileMapType) => {
          if (item.groupId === groupTileMapId) {
            item.visible = visible;
          }
        });

        //標準を可視。衛星を不可視に
        if (newTileMaps[index].id === 'standard' && newTileMaps[index].visible) {
          thunkDispatch(editSettingsAction({ mapType: newTileMaps[index].maptype }));
          newTileMaps.find((tileMap_: TileMapType) => tileMap_.id === 'hybrid')!.visible = false;
          //衛星を可視。標準を不可視に
        } else if (newTileMaps[index].id === 'hybrid' && newTileMaps[index].visible) {
          thunkDispatch(editSettingsAction({ mapType: newTileMaps[index].maptype }));
          newTileMaps.find((tileMap_: TileMapType) => tileMap_.id === 'standard')!.visible = false;
          //標準を不可視
        } else if (newTileMaps[index].id === 'standard' && newTileMaps[index].visible === false) {
          thunkDispatch(editSettingsAction({ mapType: 'none' }));
          //衛星を不可視
        } else if (newTileMaps[index].id === 'hybrid' && newTileMaps[index].visible === false) {
          thunkDispatch(editSettingsAction({ mapType: 'none' }));
        }
        thunkDispatch(setTileMapsAction(newTileMaps));
      });
    },
    [dispatch]
  );

  const changeExpand = useCallback(
    (expanded: boolean, tileMap: TileMapType) => {
      dispatch((thunkDispatch, getState) => {
        const currentMaps = (getState() as RootState).tileMaps;
        const currentMap = currentMaps.find((m: TileMapType) => m.id === tileMap.id);
        if (!currentMap) return;

        const newTileMaps = currentMaps.map((item: TileMapType) => {
          if (item.id === currentMap.id) {
            return { ...item, expanded };
          }
          if (currentMap.isGroup && item.groupId === currentMap.id) {
            return { ...item, expanded };
          }
          return item;
        });
        thunkDispatch(setTileMapsAction(newTileMaps));
      });
    },
    [dispatch]
  );

  const changeMapOrder = useCallback(
    (tileMap: TileMapType, direction: 'up' | 'down') => {
      dispatch((thunkDispatch, getState) => {
        const newTileMaps = cloneDeep((getState() as RootState).tileMaps);
        const index = newTileMaps.findIndex(({ id }: TileMapType) => id === tileMap.id);

        if (direction === 'up') {
          if (index === 0) return;
          const currentTileMap = newTileMaps[index];
          const previousTileMap = newTileMaps[index - 1];
          if (currentTileMap.isGroup) {
            const childTileMaps = newTileMaps.filter((item: TileMapType) => item.groupId === currentTileMap.id);
            const childTileMapCount = childTileMaps.length;
            if (previousTileMap.groupId === undefined) {
              newTileMaps.splice(index, 1 + childTileMapCount);
              newTileMaps.splice(index - 1, 0, currentTileMap, ...childTileMaps);
            } else {
              const groupParentIndex = newTileMaps.findIndex((item: TileMapType) => item.id === previousTileMap.groupId);
              if (groupParentIndex !== -1) {
                newTileMaps.splice(index, 1 + childTileMapCount);
                newTileMaps.splice(groupParentIndex, 0, currentTileMap, ...childTileMaps);
              }
            }
            thunkDispatch(setTileMapsAction(newTileMaps));
            return;
          } else {
            if (previousTileMap.isGroup && currentTileMap.groupId !== previousTileMap.id) {
              currentTileMap.groupId = previousTileMap.id;
              currentTileMap.expanded = previousTileMap.expanded;
              thunkDispatch(setTileMapsAction(newTileMaps));
              return;
            } else if (previousTileMap.groupId && currentTileMap.groupId !== previousTileMap.groupId) {
              currentTileMap.groupId = previousTileMap.groupId;
              currentTileMap.expanded = previousTileMap.expanded;
              thunkDispatch(setTileMapsAction(newTileMaps));
              return;
            } else if (previousTileMap.isGroup && currentTileMap.groupId) {
              const groupParentIndex = newTileMaps.findIndex((item: TileMapType) => item.id === currentTileMap.groupId);
              if (groupParentIndex !== -1) {
                currentTileMap.groupId = undefined;
                newTileMaps.splice(index, 1);
                newTileMaps.splice(groupParentIndex, 0, currentTileMap);
                thunkDispatch(setTileMapsAction(newTileMaps));
                return;
              }
            }
          }
          [newTileMaps[index], newTileMaps[index - 1]] = [newTileMaps[index - 1], newTileMaps[index]];
          thunkDispatch(setTileMapsAction(newTileMaps));
        } else if (direction === 'down') {
          const currentTileMap = newTileMaps[index];
          if (currentTileMap.isGroup) {
            const childTileMaps = newTileMaps.filter((item: TileMapType) => item.groupId === currentTileMap.id);
            const childTileMapCount = childTileMaps.length;
            const groupEndIndex = index + childTileMapCount;
            if (groupEndIndex >= newTileMaps.length - 3) {
              return;
            }
            const groupToMove = newTileMaps.slice(index, groupEndIndex + 1);
            const nextItemIndex = groupEndIndex + 1;
            const nextItem = newTileMaps[nextItemIndex];
            let endOfNextBlockIndex;
            if (nextItem.isGroup) {
              const nextGroupChildren = newTileMaps.filter((item: TileMapType) => item.groupId === nextItem.id);
              endOfNextBlockIndex = nextItemIndex + nextGroupChildren.length;
            } else {
              endOfNextBlockIndex = nextItemIndex;
            }
            let insertionIndex = endOfNextBlockIndex + 1;
            newTileMaps.splice(index, 1 + childTileMapCount);
            if (index < insertionIndex) {
              insertionIndex -= 1 + childTileMapCount;
            }
            newTileMaps.splice(insertionIndex, 0, ...groupToMove);
            thunkDispatch(setTileMapsAction(newTileMaps));
            return;
          } else {
            const nextTileMap = newTileMaps[index + 1];
            if (nextTileMap.isGroup && currentTileMap.groupId !== nextTileMap.id) {
              currentTileMap.groupId = nextTileMap.id;
              currentTileMap.expanded = nextTileMap.expanded;
              newTileMaps.splice(index, 1);
              newTileMaps.splice(index + 1, 0, currentTileMap);
              thunkDispatch(setTileMapsAction(newTileMaps));
              return;
            } else if (nextTileMap.groupId && currentTileMap.groupId !== nextTileMap.groupId) {
              currentTileMap.groupId = nextTileMap.groupId;
              const parent = newTileMaps.find((l: TileMapType) => l.id === nextTileMap.groupId);
              if (parent) currentTileMap.expanded = parent.expanded;
              newTileMaps.splice(index, 1);
              newTileMaps.splice(index, 0, currentTileMap);
              thunkDispatch(setTileMapsAction(newTileMaps));
              return;
            } else if (currentTileMap.groupId && (!nextTileMap || nextTileMap.groupId !== currentTileMap.groupId)) {
              const currentGroupId = currentTileMap.groupId;
              currentTileMap.groupId = undefined;
              let groupLastIndex = -1;
              for (let i = newTileMaps.length - 1; i >= 0; i--) {
                if (i !== index && newTileMaps[i].groupId === currentGroupId) {
                  groupLastIndex = i;
                  break;
                }
              }
              if (groupLastIndex !== -1) {
                const tileMapToMove = newTileMaps.splice(index, 1)[0];
                const insertionIndex = index < groupLastIndex ? groupLastIndex : groupLastIndex + 1;
                newTileMaps.splice(insertionIndex, 0, tileMapToMove);
                thunkDispatch(setTileMapsAction(newTileMaps));
                return;
              }
            } else if (index === newTileMaps.length - 3) {
              return;
            }
          }
          const tileMapToMove = newTileMaps[index];
          const nextTileMap = newTileMaps[index + 1];
          [newTileMaps[index], newTileMaps[index + 1]] = [nextTileMap, tileMapToMove];
          thunkDispatch(setTileMapsAction(newTileMaps));
        }
      });
    },
    [dispatch]
  );

  const updateMapOrder = useCallback(
    (data: TileMapType[], from: number, to: number) => {
      if (from === to) return;
      if (to > data.length - 2) return;
      if (from > data.length - 3) return;

      dispatch((thunkDispatch, getState) => {
        // getState()から最新のmapsを取得（stale closure対策）
        const currentMaps = (getState() as RootState).tileMaps;
        const draggedTileMap = data[from];
        const targetTileMap = to > 0 ? data[to - 1] : undefined;
        const fromIndex = currentMaps.findIndex(({ id }: TileMapType) => id === data[from].id);
        const toIndex = currentMaps.findIndex(({ id }: TileMapType) => id === data[to].id);
        const newMaps = cloneDeep(currentMaps);

        //ドラッグするものがグループ親の場合
        if (draggedTileMap.isGroup) {
          //グループの中には移動できない
          if (targetTileMap && targetTileMap.expanded && (targetTileMap.isGroup || targetTileMap.groupId)) {
            return;
          } else {
            //グループごと移動する
            const groupTileMaps = newMaps.filter(
              (tileMap: TileMapType) => tileMap.id === draggedTileMap.id || tileMap.groupId === draggedTileMap.id
            );
            newMaps.splice(fromIndex, groupTileMaps.length);
            const fixedToIndex = toIndex > fromIndex ? toIndex - groupTileMaps.length : toIndex;
            // groupTileMapsはすでにdeep cloneされているのでそのまま使う
            newMaps.splice(fixedToIndex, 0, ...groupTileMaps);
          }
          //ドラッグするものがグループの子要素の場合
        } else if (draggedTileMap.groupId) {
          // 子要素の場合は新しいオブジェクトとして挿入
          newMaps.splice(fromIndex, 1);
          const fixedToIndex = toIndex > fromIndex ? toIndex - 1 : toIndex;
          newMaps.splice(fixedToIndex, 0, draggedTileMap);
          //グループの中で移動する場合
          if (
            targetTileMap &&
            targetTileMap.expanded &&
            ((targetTileMap.isGroup && targetTileMap.id === draggedTileMap.groupId) ||
              (targetTileMap.groupId && targetTileMap.groupId === draggedTileMap.groupId))
          ) {
            // 何もしない
          } else if (
            targetTileMap &&
            targetTileMap.expanded &&
            ((targetTileMap.isGroup && targetTileMap.id !== draggedTileMap.groupId) ||
              (targetTileMap.groupId && targetTileMap.groupId !== draggedTileMap.groupId))
          ) {
            // 別のグループに移動
            newMaps[fixedToIndex] = {
              ...newMaps[fixedToIndex],
              groupId: targetTileMap.isGroup ? targetTileMap.id : targetTileMap.groupId,
              expanded: targetTileMap.expanded,
            };
          } else {
            // グループの外に移動
            newMaps[fixedToIndex] = {
              ...newMaps[fixedToIndex],
              groupId: undefined,
            };
          }
        } else {
          //グループに属していない場合
          newMaps.splice(fromIndex, 1);
          const fixedToIndex = toIndex > fromIndex ? toIndex - 1 : toIndex;
          newMaps.splice(fixedToIndex, 0, draggedTileMap);
          if (targetTileMap && targetTileMap.expanded && (targetTileMap.isGroup || targetTileMap.groupId)) {
            newMaps[fixedToIndex] = {
              ...newMaps[fixedToIndex],
              groupId: targetTileMap.isGroup ? targetTileMap.id : targetTileMap.groupId,
              expanded: targetTileMap.expanded,
            };
          }
          //グループに入らない場合は何もしない
        }

        thunkDispatch(setTileMapsAction(newMaps));
      });
    },
    [dispatch]
  );

  const onDragBegin = useCallback(
    (tileMap: TileMapType) => {
      dispatch((thunkDispatch, getState) => {
        // ドラッグ開始時の処理
        //ドラッグしたものがグループの場合、グループの展開を閉じる
        // getState()から最新のmapsを取得（stale closure対策）
        const currentMaps = (getState() as RootState).tileMaps;
        const index = currentMaps.findIndex(({ id }: TileMapType) => id === tileMap.id);
        const item = currentMaps[index];
        if (item.isGroup) {
          const newMaps = currentMaps.map((map: TileMapType) => {
            if (map.groupId === item.id || map.id === item.id) {
              return { ...map, expanded: false };
            }
            return map;
          });
          thunkDispatch(setTileMapsAction(newMaps));
        }
      });
    },
    [dispatch]
  );

  const exportSingleMap = useCallback(async (tileMap: TileMapType) => {
    // 共有の鍵とトークン付き URL を外部へ出さない（M-L14）
    if (isSharedPdfMap(tileMap)) {
      return { isOK: false, message: t('hooks.message.cannotExportSharedPdfMap') };
    }
    const plan = prepareMapsForExport([tileMap]);
    const notice = mapExportNotice(plan, t);
    if (notice !== '') await AlertAsync(notice);
    const time = dayjs().format('YYYY-MM-DD_HH-mm-ss');
    const mapData = JSON.stringify(plan.maps[0], null, 2);
    // ZIP処理と同様にUnicode正規化を追加
    const fileName = `map_${sanitize(tileMap.name).normalize('NFC')}_${time}.json`;
    const result = await exportFileFromData(mapData, fileName);
    if (result === 'error') {
      return { isOK: false, message: t('hooks.message.failExport') };
    } else if (result === 'saved') {
      return { isOK: true, message: t('hooks.message.successExportMaps') };
    } else {
      // shared=共有シートの結果は取得不能、cancelled=キャンセル。どちらもメッセージなし
      return { isOK: true, message: '' };
    }
  }, []);

  const toggleOnline = useCallback(() => {
    dispatch(editSettingsAction({ isOffline: !isOffline }));
  }, [dispatch, isOffline]);

  const deleteMap = useCallback(
    async (deletedTileMap: TileMapType) => {
      if (deletedTileMap.isGroup) {
        const childTileMaps = maps
          .map((tileMap) => {
            if (tileMap.groupId === deletedTileMap.id) {
              return { ...tileMap, groupId: undefined };
            }
            return tileMap;
          })
          .filter((tileMap) => tileMap.id !== deletedTileMap.id);
        dispatch(setTileMapsAction(childTileMaps));
        setMapEditorOpen(false);
        return { isOK: true, message: '' };
      } else {
        clearTiles(deletedTileMap);
        dispatch(deleteTileMapAction(deletedTileMap));
        setMapEditorOpen(false);
        return { isOK: true, message: '' };
      }
    },
    [clearTiles, dispatch, maps]
  );

  const openEditMap = useCallback((editTileMap: TileMapType | null) => {
    let newTileMap: TileMapType;
    if (editTileMap === null) {
      newTileMap = {
        id: ulid(),
        name: '',
        url: '',
        attribution: '',
        maptype: 'none',
        visible: true,
        transparency: 0,
        overzoomThreshold: 18,
        highResolutionEnabled: false,
        minimumZ: 0,
        maximumZ: 22,
        flipY: false,
      };
    } else {
      newTileMap = cloneDeep(editTileMap);
    }

    setEditedMap(newTileMap);
    setMapEditorOpen(true);
    return { isOK: true, message: '' };
  }, []);

  const closeEditMap = () => {
    setMapEditorOpen(false);
  };

  const saveMap = useCallback(
    (newTileMap: TileMapType) => {
      dispatch((thunkDispatch, getState) => {
        //新規だったら追加、編集だったら置き換え
        // getState()から最新のmapsを取得（stale closure対策）
        const currentMaps = (getState() as RootState).tileMaps;
        const index = currentMaps.findIndex(({ id }: TileMapType) => id === newTileMap.id);
        if (index === -1) {
          thunkDispatch(addTileMapAction(newTileMap));
        } else {
          thunkDispatch(updateTileMapAction(newTileMap));
        }
      });
      setMapEditorOpen(false);
    },
    [dispatch]
  );

  const saveMapListURL = useCallback(
    (url: string) => {
      dispatch(editSettingsAction({ mapListURL: url }));
    },
    [dispatch]
  );

  // 読み取って確かめるだけで、端末には書かない。書くのは地図を保存したとき（saveStyleFile）。
  // 読み込んだ時点で書くと、保存せずに戻っても前のスタイルに戻せない
  const readStyleFile = useCallback(async (uri: string): Promise<ReadStyleFileResult> => {
    try {
      const style = Platform.OS === 'web' ? await decodeUri(uri) : await FileSystem.readAsStringAsync(uri);
      if (parseStyleLayers(style) === undefined) return { isOK: false, message: t('hooks.message.invalidStyleFile') };
      return { isOK: true, message: '', style };
    } catch (e) {
      console.log(e);
      return { isOK: false, message: t('hooks.message.failReceiveFile') };
    }
  }, []);

  const saveStyleFile = useCallback(async (mapId: string, style: string) => {
    try {
      if (Platform.OS === 'web') {
        await saveStyleToPmtilesDb(mapId, style);
      } else {
        await FileSystem.makeDirectoryAsync(`${TILE_FOLDER}/${mapId}`, { intermediates: true });
        await FileSystem.writeAsStringAsync(`${TILE_FOLDER}/${mapId}/style.json`, style);
      }
      return { isOK: true, message: '' };
    } catch (e) {
      console.log(e);
      return { isOK: false, message: t('hooks.message.failSaveFile') };
    }
  }, []);

  const updatePmtilesURL = useCallback(async () => {
    //URL.createObjectURLはセッションごとにリセットされるため、再度生成する必要がある
    if (Platform.OS !== 'web') return;
    // Note: This is an async function, so we need to get the current state directly
    // We use a simple dispatch pattern here since each update is independent
    dispatch(async (thunkDispatch, getState) => {
      const currentMaps = (getState() as RootState).tileMaps;
      const failedMaps: string[] = [];
      for (const tileMap of currentMaps) {
        try {
          if (tileMap.url && tileMap.url.startsWith('pmtiles://')) {
            const pmtile = await db.pmtiles.get(tileMap.id);
            if (pmtile && pmtile.blob) {
              const url = 'pmtiles://' + URL.createObjectURL(pmtile.blob);
              thunkDispatch(updateTileMapAction({ ...tileMap, url }));
            }
          }
        } catch (e) {
          console.log(e);
          failedMaps.push(tileMap.name);
        }
      }
      // 起動時に呼ばれるためアラート連発を避け、失敗をまとめて1回だけ通知する
      if (failedMaps.length > 0) {
        await AlertAsync(`${t('hooks.message.failUpdatePmtilesURL')}\n${failedMaps.join('\n')}`);
      }
    });
  }, [dispatch]);

  const importJsonMapFile = useCallback(
    async (uri: string) => {
      try {
        const jsonStrings = Platform.OS === 'web' ? await decodeUri(uri) : await FileSystem.readAsStringAsync(uri);
        const json = JSON.parse(jsonStrings);

        // 配列形式の場合（従来の全体インポート）
        if (Array.isArray(json)) {
          const isValid = json.every((tileMap) => isTileMapType(tileMap));
          if (!isValid) {
            return { isOK: false, message: t('hooks.message.invalidDataFormat') };
          }
          dispatch(setTileMapsAction(json));
          await updatePmtilesURL();
          return { isOK: true, message: t('hooks.message.receiveFile') };
        }
        // オブジェクト形式の場合（個別地図）
        else if (typeof json === 'object' && json !== null && json.id) {
          const isValid = isTileMapType(json);
          if (!isValid) {
            return { isOK: false, message: t('hooks.message.invalidDataFormat') };
          }

          // 既存の地図があれば更新、なければ追加
          const existingMapIndex = maps.findIndex((m) => m.id === json.id);
          if (existingMapIndex !== -1) {
            // 同じIDのまま取得元が変わったら、旧ソースのタイルを地図を差し替える前に捨てる（M-H6）
            await dispatch(async (thunkDispatch, getState) => {
              await discardStaleTileSources({ getState: () => getState() as RootState, dispatch: thunkDispatch }, [
                json,
              ]);
            });
            dispatch(updateTileMapAction(json));
            return { isOK: true, message: t('hooks.message.updateMap') };
          } else {
            dispatch(addTileMapAction(json));
            return { isOK: true, message: t('hooks.message.addMap') };
          }
        } else {
          return { isOK: false, message: t('hooks.message.invalidDataFormat') };
        }
      } catch (e) {
        return { isOK: false, message: getErrorMessage(e) + '\n' + t('hooks.message.failReceiveFile') };
      }
    },
    [dispatch, maps, updatePmtilesURL]
  );

  const calculateZoomLevel = (pdfTopCoord: number, pdfBottomCoord: number, imageHeight: number) => {
    const coordPerPixel = (pdfTopCoord - pdfBottomCoord) / imageHeight;
    const earthCircumference = Math.PI * 2 * 6378137;
    return Math.round(Math.log2(earthCircumference / coordPerPixel / 256)) - 1;
  };

  const importPdfFileBody = useCallback(
    async (uri: string, name: string, id?: string) => {
      let outputFiles: warpedFileType[] = [];
      if (Platform.OS === 'web') {
        outputFiles = await convertPDFToGeoTiff(uri);
      } else {
        const result = await convert(uri.replace('file://', '')).catch((e) => {
          console.error('Error processing PDF:', e);
          return { outputFiles: [] };
        });
        outputFiles = result.outputFiles;
      }
      if (outputFiles.length === 0) {
        return { isOK: false, message: t('hooks.message.failReceiveFile') };
      }
      setProgress(formatProgress(PDF_PROGRESS.convertStart));

      // 地図の項目からダウンロードし直したときは、前回作ったページ地図を置き換える（押すたびに増やさない）（M-M11）
      const mapsAtImport = dispatch((_d, getState) => (getState() as RootState).tileMaps);
      const sourceMap = id === undefined ? undefined : mapsAtImport.find((m) => m.id === id);
      // 共有されたページ地図は pdf:// で PDF 全体を指す。押したページだけを作り、その地図自身を置き換える
      // （全ページを作ると押すたびにページ数分の地図が増える）
      const ownPage = sourceMap?.pdfPage;
      if (ownPage !== undefined && outputFiles.length > 1) {
        const ownFile = outputFiles[ownPage - 1];
        if (ownFile === undefined) return { isOK: false, message: t('hooks.message.failReceiveFile') };
        outputFiles = [ownFile];
      }
      const totalPages = outputFiles.length;
      const previousPages =
        sourceMap === undefined ? new Map<number, TileMapType>() : findPdfPageMaps(mapsAtImport, sourceMap);
      const reusedPageIds = new Set<string>();
      for (let page = 1; page <= totalPages; page++) {
        const outputFile = outputFiles[page - 1];
        const previousPage = totalPages > 1 ? previousPages.get(page) : undefined;
        const mapId = totalPages > 1 ? previousPage?.id ?? ulid() : id ?? ulid();
        if (previousPage !== undefined) {
          reusedPageIds.add(previousPage.id);
          // 前回のページのタイルが残ると、基準ズームが変わったときに古いタイルが混ざる
          if (Platform.OS !== 'web') await FileSystem.deleteAsync(`${TILE_FOLDER}/${mapId}`, { idempotent: true });
        }
        const pdfImage = 'file://' + outputFile.uri;

        const { y: pdfTopCoord } = outputFile.topLeft;
        const { y: pdfBottomCoord } = outputFile.bottomRight;
        //const imageWidth = outputFile.width;
        const imageHeight = outputFile.height;
        const topLeftLatLon = webMercatorToLatLon(outputFile.topLeft);
        const bottomRightLatLon = webMercatorToLatLon(outputFile.bottomRight);
        const coordPerPixel = (pdfTopCoord - pdfBottomCoord) / imageHeight;
        const baseZoomLevel = calculateZoomLevel(pdfTopCoord, pdfBottomCoord, imageHeight);
        const tileSize = 512;
        const minimumZ = 3;
        const boundary = {
          center: {
            latitude: (topLeftLatLon.latitude + bottomRightLatLon.latitude) / 2,
            longitude: (topLeftLatLon.longitude + bottomRightLatLon.longitude) / 2,
          },
          zoom: baseZoomLevel - 1,
          bounds: {
            north: topLeftLatLon.latitude,
            south: bottomRightLatLon.latitude,
            west: topLeftLatLon.longitude,
            east: bottomRightLatLon.longitude,
          },
        };
        const boundaryJson = JSON.stringify(boundary);
        //console.log('width', imageWidth, 'height', imageHeight);
        if (Platform.OS === 'web') {
          await db.geotiff.put({ mapId, blob: outputFile.blob!, boundary: boundaryJson, pdf: uri });
        } else {
          //タイル生成完了前にdispatchするとタイルレイヤーが空の状態で再マウントされ、
          //存在しないタイルが「タイルなし」として確定キャッシュされて表示されないため、生成完了を待つ。
          const pageStart =
            PDF_PROGRESS.convertStart + ((page - 1) / totalPages) * (PDF_PROGRESS.convertEnd - PDF_PROGRESS.convertStart);
          const pageEnd =
            PDF_PROGRESS.convertStart + (page / totalPages) * (PDF_PROGRESS.convertEnd - PDF_PROGRESS.convertStart);
          await generateTilesFromPDF(
            pdfImage,
            outputFile,
            mapId,
            tileSize,
            minimumZ,
            baseZoomLevel,
            coordPerPixel,
            (ratio) => setProgress(formatProgress(pageStart + ratio * (pageEnd - pageStart)))
          );
          //${TILE_FOLDER}/${mapId}/boundary.jsonに保存.
          const boundaryUri = `${TILE_FOLDER}/${mapId}/boundary.json`;
          await FileSystem.writeAsStringAsync(boundaryUri, boundaryJson);
        }

        const tileMap: TileMapType = {
          id: mapId,
          name: name,
          url: `file://${name}`,
          attribution: 'PDF',
          maptype: 'none',
          visible: true,
          transparency: 0,
          overzoomThreshold: baseZoomLevel,
          highResolutionEnabled: false,
          minimumZ: minimumZ,
          maximumZ: 22,
          flipY: false,
          tileSize: tileSize,
          boundary,
        };
        if (totalPages > 1) {
          //複数ページの場合は名前を変える
          tileMap.name = `${name}_page${page.toString().padStart(2, '0')}`;
          if (id !== undefined) {
            tileMap.pdfSourceId = id;
            tileMap.pdfPage = page;
          }
          if (previousPage !== undefined) {
            // 利用者が変えた名前・透過度・表示・グループは引き継ぐ
            tileMap.name = previousPage.name;
            tileMap.transparency = previousPage.transparency;
            tileMap.visible = previousPage.visible;
            tileMap.groupId = previousPage.groupId;
            tileMap.redraw = !previousPage.redraw;
            dispatch(updateTileMapAction(tileMap));
          } else {
            dispatch(addTileMapAction(tileMap));
          }
        } else if (id === undefined) {
          //単ページでローカル読み込みの場合は新規追加
          dispatch(addTileMapAction(tileMap));
        } else if (id) {
          //単ページでファイルダウンロードの場合は置き換え
          dispatch((thunkDispatch, getState) => {
            const currentMaps = (getState() as RootState).tileMaps;
            const index = currentMaps.findIndex((item: TileMapType) => item.id === id);
            const oldTileMap = currentMaps[index];
            tileMap.name = oldTileMap.name;
            tileMap.url = oldTileMap.url;
            tileMap.attribution = oldTileMap.attribution;
            tileMap.transparency = oldTileMap.transparency;
            tileMap.encryptKey = oldTileMap.encryptKey;
            tileMap.pdfSourceId = oldTileMap.pdfSourceId;
            tileMap.pdfPage = oldTileMap.pdfPage;
            tileMap.groupId = oldTileMap.groupId;
            tileMap.redraw = !oldTileMap.redraw;
            thunkDispatch(updateTileMapAction(tileMap));
          });
        }

        const convertProgress =
          PDF_PROGRESS.convertStart + (page / totalPages) * (PDF_PROGRESS.convertEnd - PDF_PROGRESS.convertStart);
        setProgress(formatProgress(convertProgress));
      }
      // ページ数が減った・単ページになった場合、前回のページ地図の残りを片付ける
      for (const stalePage of previousPages.values()) {
        if (reusedPageIds.has(stalePage.id)) continue;
        dispatch(deleteTileMapAction(stalePage));
        if (Platform.OS === 'web') {
          await db.geotiff.delete(stalePage.id).catch(() => undefined);
        } else {
          await FileSystem.deleteAsync(`${TILE_FOLDER}/${stalePage.id}`, { idempotent: true }).catch(() => undefined);
        }
      }
      setProgress(formatProgress(PDF_PROGRESS.idle)); //次回のための初期値

      return { isOK: true, message: t('hooks.message.receiveFile') };
    },
    [dispatch]
  );

  //失敗・例外で途中の進捗が残ると、次の取り込みの処理中表示が最初から途中の%を出すため必ず戻す
  const importPdfFile = useCallback(
    async (uri: string, name: string, id?: string) => {
      try {
        return await importPdfFileBody(uri, name, id);
      } finally {
        setProgress(formatProgress(PDF_PROGRESS.idle));
      }
    },
    [importPdfFileBody]
  );

  const getPmtilesBoundary = useCallback(
    async (url: string): Promise<{ header: pmtiles.Header | undefined; boundary: boundaryType | undefined }> => {
      try {
        // 保護レイヤのヘッダー取得にも署名が要る（地図名タップでの範囲ジャンプ等）
        const sourceUrl = withTileSignature(url, tileSignatures).replace('pmtiles://', '');
        // ネイティブで読めるのは配信元から取れるものだけ。オフラインでは取りに行かない
        if (Platform.OS !== 'web' && (isOffline || !/^https?:\/\//.test(sourceUrl))) {
          return { header: undefined, boundary: undefined };
        }
        const pmtile = new pmtiles.PMTiles(sourceUrl);
        // 弱電波で応答が来なくても、地図の保存や範囲の移動を待たせ続けない
        const header = await withTimeout(pmtile.getHeader(), PMTILES_HEADER_TIMEOUT_MS);
        return {
          header: header,
          boundary: {
            center: {
              latitude: header.centerLat,
              longitude: header.centerLon,
            },
            zoom: Math.floor((header.maxZoom + header.minZoom) / 2),
            bounds: {
              north: header.maxLat,
              south: header.minLat,
              west: header.minLon,
              east: header.maxLon,
            },
          },
        };
      } catch (e) {
        return { header: undefined, boundary: undefined };
      }
    },
    [isOffline, tileSignatures]
  );

  const importPmtilesFile = useCallback(
    async (uri: string, name: string, id?: string) => {
      // ネイティブはヘッダーを読めず必ず失敗するため、数百MBにもなるコピーを作る前に断る
      if (Platform.OS !== 'web') {
        return { isOK: false, message: t('hooks.message.pmtilesNotSupportedOnMobile') };
      }
      const mapId = id === undefined ? ulid() : id;
      let url;
      let blob;
      if (Platform.OS === 'web') {
        const response = await fetch(uri);
        blob = await response.blob();
        url = URL.createObjectURL(blob);
      } else {
        url = `${TILE_FOLDER}/${mapId}/${name}`;
        await FileSystem.makeDirectoryAsync(`${TILE_FOLDER}/${mapId}`, { intermediates: true });
        await FileSystem.copyAsync({ from: uri, to: url });
      }
      const { header, boundary } = await getPmtilesBoundary(url);
      if (header === undefined || boundary === undefined) {
        // 失敗した地図は一覧に載らず利用者が消す手段がないため、コピーをここで片付ける
        if (Platform.OS === 'web') {
          URL.revokeObjectURL(url);
        } else {
          // 既存地図の置き換え時はディレクトリに既存の資産があるため、コピーしたファイルだけを消す
          const target = id === undefined ? `${TILE_FOLDER}/${mapId}` : url;
          await FileSystem.deleteAsync(target, { idempotent: true }).catch(() => undefined);
        }
        return { isOK: false, message: t('hooks.message.failReceiveFile') };
      }
      //console.log('AAA', metadata);
      //console.log('BBB', header);

      if (Platform.OS === 'web') {
        try {
          await db.pmtiles.put({ mapId, blob: blob, boundary: JSON.stringify(boundary), style: undefined });
        } catch (e) {
          // 容量超過（QuotaExceededError）など。一覧に載らない地図の blob: を残さない（M-M10）
          console.error('importPmtilesFile put error:', e);
          URL.revokeObjectURL(url);
          return { isOK: false, message: t('hooks.message.failReceiveFile') };
        }
      } else {
        const boundaryUri = `${TILE_FOLDER}/${mapId}/boundary.json`;
        await FileSystem.writeAsStringAsync(boundaryUri, JSON.stringify(boundary));
      }

      const tileMap: TileMapType = {
        id: mapId,
        name: name,
        url: 'pmtiles://' + url,
        attribution: 'pmtiles',
        maptype: 'none',
        visible: true,
        transparency: 0,
        overzoomThreshold: header.maxZoom,
        highResolutionEnabled: false,
        minimumZ: header.minZoom,
        maximumZ: header.maxZoom,
        flipY: false,
        tileSize: 512,
        isVector: header.tileType === 1,
      };
      dispatch(addTileMapAction(tileMap));
      return { isOK: true, message: t('hooks.message.receiveFile') };
    },
    [dispatch, getPmtilesBoundary]
  );
  const importMapFileBody = useCallback(
    async (uri: string, name: string, ext: string, id?: string, key?: string) => {
      //設定ファイルの場合
      if (ext === 'json') return importJsonMapFile(uri);
      //PDFでローカルファイルでWebブラウザの場合
      if (ext === 'pmtiles') return importPmtilesFile(uri, name, id);
      if (ext === 'pdf' && uri.startsWith('data:')) {
        return importPdfFile(uri, name, id);
      }
      //PDFでローカルファイルでモバイルの場合
      if (ext === 'pdf' && uri.startsWith('file://')) {
        return await importPdfFile(uri, name, id);
      }
      //PDFでWebからダウンロードする場合
      if ((ext === 'pdf' && uri.startsWith('http')) || uri.startsWith('pdf://')) {
        //uriからbasicauth部分を取得
        let dataUri = '';
        const auth = uri.split('@')[0].split('//')[1];
        const options = auth ? 'Basic' + ' ' + Buffer.from(auth).toString('base64') : '';
        const tempPdf = `${FileSystem.cacheDirectory}${ulid()}.pdf`;
        const updateDownloadProgress = (ratio: number) => {
          if (!Number.isFinite(ratio)) return;
          const clampedRatio = clamp(ratio, 0, 1);
          const range = PDF_PROGRESS.downloadEnd - PDF_PROGRESS.downloadStart;
          const value = PDF_PROGRESS.downloadStart + clampedRatio * range;
          setProgress(formatProgress(value));
        };
        updateDownloadProgress(0);
        //firebaseからダウンロードする場合
        if (uri.startsWith('pdf://')) {
          const downloadUrl = uri.replace('pdf://', '');
          if (!key) return { isOK: false, message: t('hooks.message.failReceiveFile') };
          const result = await projectStorage.downloadPDF(downloadUrl, key, updateDownloadProgress);
          if (!result.isOK || result.data === undefined) {
            return { isOK: false, message: t('hooks.message.failReceiveFile') };
          }
          dataUri = result.data;
        } else if (Platform.OS === 'ios' || Platform.OS === 'android') {
          const downloadUrl = withTileSignature(uri, tileSignatures);
          const download = FileSystem.createDownloadResumable(
            downloadUrl,
            tempPdf,
            {
              headers: { Authorization: options },
            },
            (downloadProgress) => {
              const { totalBytesExpectedToWrite, totalBytesWritten } = downloadProgress;
              if (!totalBytesExpectedToWrite) return;
              updateDownloadProgress(totalBytesWritten / totalBytesExpectedToWrite);
            }
          );
          const response = await download.downloadAsync();
          if (!response || response.status !== 200) {
            return { isOK: false, message: t('hooks.message.failReceiveFile') };
          }
          updateDownloadProgress(1);
          dataUri = response.uri;
        } else if (Platform.OS === 'web') {
          try {
            const noAuthUri = withTileSignature(uri.replace(/^(https?:\/\/)([^:]+):([^@]+)@/, '$1'), tileSignatures);
            const response = await fetch(noAuthUri, {
              mode: 'cors',
              headers: {
                Authorization: options,
              },
            });

            if (!response.ok) {
              return { isOK: false, message: t('hooks.message.failReceiveFile') };
            }
            let blob: Blob;
            const contentLengthHeader = response.headers.get('content-length');
            if (response.body && contentLengthHeader) {
              const totalBytes = parseInt(contentLengthHeader, 10);
              if (Number.isFinite(totalBytes) && totalBytes > 0) {
                const reader = response.body.getReader();
                const chunks: Uint8Array[] = [];
                let loaded = 0;
                while (true) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  if (value) {
                    chunks.push(value);
                    loaded += value.length;
                    updateDownloadProgress(loaded / totalBytes);
                  }
                }
                blob = new Blob(chunks as BlobPart[]);
              } else {
                blob = await response.blob();
              }
            } else {
              blob = await response.blob();
            }
            updateDownloadProgress(1);
            const base64 = await blobToBase64(blob);
            dataUri = `data:application/pdf;base64,${base64}`;
          } catch (error) {
            console.error('PDF download error:', error);
            // CORSエラーの可能性が高い
            return { isOK: false, message: t('hooks.message.corsError') };
          }
        }
        const result = await importPdfFile(dataUri, name, id);
        unlink(tempPdf);
        return result;
      }

      return { isOK: false, message: '' };
    },
    [importJsonMapFile, importPdfFile, importPmtilesFile, tileSignatures]
  );

  //PDFのダウンロードに失敗して途中で戻ったときも、ダウンロードの進捗を次回へ持ち越さない
  const importMapFile = useCallback(
    async (uri: string, name: string, ext: string, id?: string, key?: string) => {
      try {
        return await importMapFileBody(uri, name, ext, id, key);
      } finally {
        setProgress(formatProgress(PDF_PROGRESS.idle));
      }
    },
    [importMapFileBody]
  );

  return {
    progress,
    mapListURL,
    mapList,
    maps,
    editedMap,
    isOffline,
    isMapEditorOpen,
    filterdMaps,
    changeVisible,
    changeMapOrder,
    toggleOnline,
    deleteMap,
    openEditMap,
    closeEditMap,
    saveMap,
    fetchMapList,
    saveMapListURL,
    importMapFile,
    importPdfFile,
    importPmtilesFile,
    readStyleFile,
    saveStyleFile,
    clearTileCache,
    clearTiles,
    updatePmtilesURL,
    changeExpand,
    getPmtilesBoundary,
    updateMapOrder,
    onDragBegin,
    exportSingleMap,
  } as const;
};
