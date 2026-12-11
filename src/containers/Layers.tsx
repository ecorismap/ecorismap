import React, { useCallback, useState } from 'react';
import { ulid } from 'ulid';
import { LayerType } from '../types';
import Layers from '../components/pages/Layers';
import { TEMPLATE_LAYER, MEMO_LAYER_ID } from '../modules/layers';
import { useLayers } from '../hooks/useLayers';
import { AlertAsync } from '../components/molecules/AlertAsync';
import { useTutrial } from '../hooks/useTutrial';
import { t } from '../i18n/config';
import { LayersContext } from '../contexts/Layers';
import { usePermission } from '../hooks/usePermission';
import { clearPickerInbox } from '../utils/File';
import * as DocumentPicker from 'expo-document-picker';
import { useGeoFile } from '../hooks/useGeoFile';
import { getExt } from '../utils/General';
import { isShapefileImportSupported } from '../utils/Shapefile';
import { groupShapefileSets } from '../utils/shapefileSet';
import { useBottomSheetNavigation } from '../contexts/BottomSheetNavigationContext';
import { TextInputDialog } from '../components/molecules/TextInputDialog';

export default function LayerContainer() {
  //console.log('render LayerContainer');
  const { navigate } = useBottomSheetNavigation();

  const {
    layers,
    filterdLayers,
    changeExpand,
    changeLabel,
    changeVisible,
    changeCustomLabel,
    changeActiveLayer,
    addLayerGroup,
    changeLayerOrder,
    updateLayersOrder,
    onDragBegin,
  } = useLayers();
  const { isRunningProject } = usePermission();
  const { importGeoFile, importShapefile } = useGeoFile();
  const { runTutrial } = useTutrial();
  const [groupNameDialogVisible, setGroupNameDialogVisible] = useState(false);

  const layersRef = React.useRef(layers);
  React.useEffect(() => {
    layersRef.current = layers;
  }, [layers]);

  const pressLayerOrder = useCallback(
    (layer: LayerType, direction: 'up' | 'down') => {
      const index = layersRef.current.findIndex((l) => l.id === layer.id);
      if (index === -1) return;
      changeLayerOrder(index, direction);
    },
    [changeLayerOrder]
  );

  const pressImportLayerAndData = useCallback(async () => {
    await runTutrial('LAYERS_BTN_IMPORT');

    // Web版はシェープファイル（.shp と .dbf・.prj など）をまとめて選べるよう、複数選択にする
    const file = await DocumentPicker.getDocumentAsync(isShapefileImportSupported ? { multiple: true } : {});
    await clearPickerInbox();
    if (file.assets === null) return;
    const { sets, orphans, others } = isShapefileImportSupported
      ? groupShapefileSets(file.assets)
      : { sets: [], orphans: [], others: file.assets };
    if (orphans.length > 0) {
      await AlertAsync(t('hooks.message.shapefileNeedsShp'));
      return;
    }
    for (const asset of others) {
      const ext = getExt(asset.name)?.toLowerCase();
      if (
        !(
          ext === 'gpx' ||
          ext === 'geojson' ||
          ext === 'kml' ||
          ext === 'kmz' ||
          ext === 'zip' ||
          ext === 'csv' ||
          ext === 'json'
        )
      ) {
        await AlertAsync(t('hooks.message.wrongExtension'));
        return;
      }
      if (ext === 'json' && isRunningProject) {
        await AlertAsync(t('hooks.message.cannotInRunningProject'));
        return;
      }
    }
    const items = [
      ...others.map((asset) => ({
        name: asset.name,
        sizes: [asset.size],
        run: () => importGeoFile(asset.uri, asset.name),
      })),
      ...sets.map((set) => {
        const parts = Object.values(set.parts);
        return { name: set.name, sizes: parts.map((part) => part.size), run: () => importShapefile(parts) };
      }),
    ];
    for (const item of items) {
      if (item.sizes.some((size) => size === undefined)) {
        await AlertAsync(t('hooks.message.cannotGetFileSize'));
        return;
      }
      if (item.sizes.reduce<number>((total, size) => total + (size ?? 0), 0) / 1024 > 100000) {
        await AlertAsync(t('hooks.message.cannotImportData'));
        return;
      }
    }
    for (const item of items) {
      const { message } = await item.run();
      // 複数まとめて取り込んだときは、どのファイルの結果か分かるように名前を付ける
      if (message !== '') await AlertAsync(items.length > 1 ? `${item.name}:${message}` : message);
    }
  }, [importGeoFile, importShapefile, isRunningProject, runTutrial]);

  const gotoLayerEditForAdd = useCallback(() => {
    if (isRunningProject) {
      AlertAsync(t('hooks.message.cannotInRunningProject'));
      return;
    }
    navigate('LayerEdit', {
      previous: 'Layers',
      targetLayer: { ...TEMPLATE_LAYER, id: ulid() },
      isEdited: true,
    });
  }, [isRunningProject, navigate]);

  const pressAddLayerGroup = useCallback(() => {
    if (isRunningProject) {
      AlertAsync(t('hooks.message.cannotInRunningProject'));
      return;
    }
    setGroupNameDialogVisible(true);
  }, [isRunningProject]);

  const submitLayerGroupName = useCallback(
    (name: string) => {
      setGroupNameDialogVisible(false);
      addLayerGroup(name);
    },
    [addLayerGroup]
  );

  const cancelLayerGroupName = useCallback(() => {
    setGroupNameDialogVisible(false);
  }, []);

  const gotoLayerEdit = useCallback(
    (layer: LayerType) => {
      navigate('LayerEdit', {
        previous: 'Layers',
        targetLayer: { ...layer },
        isEdited: false,
      });
    },
    [navigate]
  );

  const gotoData = useCallback(
    (layer: LayerType) => {
      navigate('Data', {
        targetLayer: { ...layer },
      });
    },
    [navigate]
  );

  const gotoColorStyle = useCallback(
    (layer: LayerType) => {
      //メモは色分けを「個別（_strokeColor）」で固定する固定レイヤなのでスタイル画面を開かない
      if (layer.id === MEMO_LAYER_ID) return;
      navigate('LayerEditFeatureStyle', {
        targetLayer: { ...layer },
        isEdited: false,
        previous: 'Layers',
      });
    },
    [navigate]
  );

  const layersContextValue = React.useMemo(
    () => ({
      layers,
      filterdLayers,
      changeExpand,
      changeVisible,
      changeLabel,
      changeCustomLabel,
      changeActiveLayer,
      pressLayerOrder,
      gotoLayerEditForAdd,
      pressAddLayerGroup,
      pressImportLayerAndData,
      gotoData,
      gotoLayerEdit,
      gotoColorStyle,
      updateLayersOrder,
      onDragBegin,
    }),
    [
      changeActiveLayer,
      changeCustomLabel,
      changeExpand,
      changeLabel,
      changeVisible,
      filterdLayers,
      gotoColorStyle,
      gotoData,
      gotoLayerEdit,
      gotoLayerEditForAdd,
      layers,
      onDragBegin,
      pressAddLayerGroup,
      pressImportLayerAndData,
      pressLayerOrder,
      updateLayersOrder,
    ]
  );

  return (
    <LayersContext.Provider value={layersContextValue}>
      <Layers />
      <TextInputDialog
        visible={groupNameDialogVisible}
        title={t('common.addGroup')}
        placeholder={t('common.inputGroupName')}
        presenceKey="layer-group-name"
        onSubmit={submitLayerGroupName}
        onCancel={cancelLayerGroupName}
      />
    </LayersContext.Provider>
  );
}
