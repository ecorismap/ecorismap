import React, { useCallback, useRef, useState } from 'react';
import { useStore } from 'react-redux';
import LayerEdit from '../components/pages/LayerEdit';
import { AlertAsync, ChoiceAsync, ConfirmAsync, waitForModalTransition } from '../components/molecules/AlertAsync';
import { Loading } from '../components/molecules/Loading';
import { MEMO_LAYER_ID } from '../modules/layers';
import { selectNonDeletedDataSet } from '../modules/selectors';
import { RootState } from '../store';
import { discardPendingLayerPreset, useLayerEdit } from '../hooks/useLayerEdit';
import { useBottomSheetNavigation, useBottomSheetRoute } from '../contexts/BottomSheetNavigationContext';
import { FieldType, LayerType } from '../types';
import { Alert } from '../components/atoms/Alert';
import { t } from '../i18n/config';
import { LayerEditContext } from '../contexts/LayerEdit';
import { checkLayerInputs } from '../utils/Layer';
import { usePermission } from '../hooks/usePermission';
import { exportGeoFile } from '../utils/File';
import { ExportCancelledError } from '../utils/zipProgress';
import { MAX_BACKUP_LABEL_LENGTH, truncateForFileName } from '../utils/General';
import { useGeoFile } from '../hooks/useGeoFile';
import dayjs from 'dayjs';
import { getLayerSaveConfirmMessage } from '../utils/layerSaveConfirm';

export default function LayerEditContainer() {
  const { navigate } = useBottomSheetNavigation();
  const { params } = useBottomSheetRoute<'LayerEdit'>();
  const {
    targetLayer,
    isEdited,
    isNewLayer,
    canChangePermission,
    unmigratedCloudFieldNames,
    lostFieldValueCount,
    saveLayer,
    deleteLayer,
    deleteLayerPhotos,
    changeLayerName,
    submitLayerName,
    changeFeatureType,
    availableToolPalette,
    changeToolPalette,
    changePermission,
    changeFieldOrder,
    changeFieldName,
    changeOption,
    submitFieldName,
    changeFieldFormat,
    deleteField,
    addField,
    applyLayerPreset,
  } = useLayerEdit(
    params!.targetLayer,
    params!.isEdited,
    params?.fieldIndex,
    params?.itemValues,
    params?.colorStyle,
    params?.useLastValue,
    params?.codeFieldId
  );
  const { isRunningProject } = usePermission();
  const { generateExportGeoData, generateExportLayerGroupData } = useGeoFile();
  const store = useStore<RootState>();
  const exportCancelRef = useRef<{ cancelled: boolean } | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<number>();

  const pressSaveLayer = useCallback(async () => {
    if (isRunningProject) {
      AlertAsync(t('hooks.message.cannotInRunningProject'));
      return;
    }
    const checkLayerInputsResult = checkLayerInputs(targetLayer);
    if (!checkLayerInputsResult.isOK) {
      Alert.alert('', checkLayerInputsResult.message);
      return;
    }
    //属性の値は名前をキーに持つ。改名・型変更は手元のデータにしか反映されず、メンバーのクラウドデータは移行されない。
    //形式を戻しても消えた値は戻らないので、個人データでも件数を示して確認する
    const confirmMessage = getLayerSaveConfirmMessage(unmigratedCloudFieldNames, lostFieldValueCount);
    if (confirmMessage !== undefined) {
      const ret = await ConfirmAsync(confirmMessage);
      if (!ret) return;
    }
    saveLayer();
  }, [isRunningProject, lostFieldValueCount, saveLayer, targetLayer, unmigratedCloudFieldNames]);

  const pressDeleteLayer = useCallback(async () => {
    if (isRunningProject) {
      await AlertAsync(t('hooks.message.cannotInRunningProject'));
      return;
    }
    const ret = await ConfirmAsync(t('LayerEdit.confirm.deleteLayer'));
    if (ret) {
      await deleteLayer();
      await deleteLayerPhotos();
      navigate('Layers', undefined);
    }
  }, [deleteLayer, deleteLayerPhotos, isRunningProject, navigate]);

  // グループは中のレイヤごと書き出す。取り込むと同じ構成のグループが追加される
  const exportLayerGroup = useCallback(
    async (children: LayerType[]) => {
      if (exportCancelRef.current !== null) return;
      const cancel = { cancelled: false };
      exportCancelRef.current = cancel;
      try {
        const choice = await ChoiceAsync(
          '',
          t('LayerEdit.confirm.exportGroup', { name: targetLayer.name, count: children.length }),
          [
            { key: 'withData', text: t('LayerEdit.label.exportGroupWithData') },
            { key: 'settingsOnly', text: t('LayerEdit.label.exportGroupSettingsOnly') },
          ]
        );
        if (choice === undefined) return;
        await waitForModalTransition();
        setExportProgress(undefined);
        setIsExporting(true);

        const dataSet = selectNonDeletedDataSet(store.getState());
        const getRecords = (layerId: string) => dataSet.filter((d) => d.layerId === layerId).flatMap((d) => d.data);
        const label = truncateForFileName(targetLayer.name, MAX_BACKUP_LABEL_LENGTH);
        const fileNameBase = `${label}_${dayjs().format('YYYY-MM-DD_HH-mm-ss')}`;
        const exportData = await generateExportLayerGroupData(
          targetLayer,
          children,
          fileNameBase,
          choice === 'withData' ? getRecords : undefined
        );
        const result = await exportGeoFile(exportData, `group_${fileNameBase}`, 'zip', undefined, {
          cancel,
          onProgress: (percent) => setExportProgress(Math.floor(percent)),
        });
        if (result === 'saved') await AlertAsync(t('hooks.message.successExportData'));
        else if (result === 'error') await AlertAsync(t('hooks.message.failExport'));
      } catch (error) {
        // 自分で中止したときは失敗のメッセージを出さない
        if (!(error instanceof ExportCancelledError)) await AlertAsync(t('hooks.message.failExport'));
      } finally {
        exportCancelRef.current = null;
        setIsExporting(false);
      }
    },
    [generateExportLayerGroupData, store, targetLayer]
  );

  const cancelExport = useCallback(() => {
    if (exportCancelRef.current !== null) exportCancelRef.current.cancelled = true;
  }, []);

  const pressExportLayer = useCallback(async () => {
    if (targetLayer.type === 'LAYERGROUP') {
      const children = store.getState().layers.filter((layer) => layer.groupId === targetLayer.id);
      if (children.length > 0) {
        await exportLayerGroup(children);
        return;
      }
    }
    const time = dayjs().format('YYYY-MM-DD_HH-mm-ss');
    // レイヤ名はzip名（=Windows展開時のフォルダ名）と内部ファイル名の2か所に入るため、
    // バックアップzipと同じ42文字上限でMAX_PATH超過を防ぐ
    const layerNameLabel = truncateForFileName(targetLayer.name, MAX_BACKUP_LABEL_LENGTH);
    const fileNameBase = `${layerNameLabel}_${time}`;
    const exportData = await generateExportGeoData(targetLayer, [], fileNameBase, {
      settingsOnly: true,
      exportDictionary: true,
    });
    const result = await exportGeoFile(exportData, `layer_${layerNameLabel}_${time}`, 'zip');
    if (result === 'error') await AlertAsync(t('hooks.message.failExport'));
  }, [exportLayerGroup, generateExportGeoData, store, targetLayer]);

  const gotoLayerEditFeatureStyle = useCallback(() => {
    //メモは色分けを「個別（_strokeColor）」で固定する固定レイヤなのでスタイル画面を開かない
    if (targetLayer.id === MEMO_LAYER_ID) return;
    navigate('LayerEditFeatureStyle', {
      targetLayer: { ...targetLayer },
      isEdited: isEdited,
    });
  }, [isEdited, navigate, targetLayer]);

  const gotoLayerEditFieldItem = useCallback(
    (fieldIndex: number, fieldItem: FieldType) => {
      navigate('LayerEditFieldItem', {
        targetLayer: { ...targetLayer },
        fieldIndex: fieldIndex,
        fieldItem: fieldItem,
        isEdited: isEdited,
      });
    },
    [isEdited, navigate, targetLayer]
  );

  const gotoBack = useCallback(async () => {
    if (isEdited) {
      const ret = await ConfirmAsync(t('LayerEdit.confirm.gotoBack'));
      if (ret) {
        discardPendingLayerPreset(targetLayer.id);
        navigate('Layers', undefined);
      }
    } else {
      navigate('Layers', undefined);
    }
  }, [isEdited, navigate, targetLayer.id]);

  const layersContextValue = React.useMemo(
    () => ({
      layer: targetLayer,
      isEdited,
      isNewLayer,
      onChangeLayerName: changeLayerName,
      submitLayerName,
      onChangeFeatureType: changeFeatureType,
      availableToolPalette,
      onChangeToolPalette: changeToolPalette,
      onChangeFieldOrder: changeFieldOrder,
      onChangeFieldName: changeFieldName,
      canChangePermission,
      changePermission,
      onChangeOption: changeOption,
      submitFieldName,
      onChangeFieldFormat: changeFieldFormat,
      pressSaveLayer,
      pressDeleteField: deleteField,
      pressAddField: addField,
      pressDeleteLayer,
      gotoLayerEditFeatureStyle,
      gotoLayerEditFieldItem,
      gotoBack,
      pressExportLayer,
      onChangeLayerPreset: applyLayerPreset,
    }),
    [
      addField,
      applyLayerPreset,
      availableToolPalette,
      changeFeatureType,
      changeToolPalette,
      changeFieldFormat,
      changeFieldName,
      changeFieldOrder,
      changeLayerName,
      changeOption,
      canChangePermission,
      changePermission,
      deleteField,
      gotoBack,
      gotoLayerEditFeatureStyle,
      gotoLayerEditFieldItem,
      isEdited,
      isNewLayer,
      pressDeleteLayer,
      pressExportLayer,
      pressSaveLayer,
      submitFieldName,
      submitLayerName,
      targetLayer,
    ]
  );

  return (
    <LayerEditContext.Provider value={layersContextValue}>
      <LayerEdit />
      <Loading
        visible={isExporting}
        text={
          exportProgress === undefined
            ? t('Data.message.exporting')
            : t('Data.message.exportingZip', { percent: exportProgress })
        }
        onCancel={cancelExport}
      />
    </LayerEditContext.Provider>
  );
}
