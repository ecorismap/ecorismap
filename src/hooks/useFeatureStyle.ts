import { useState, useEffect, useRef, useMemo, useCallback } from 'react';

import { COLORTYPE, COLORRAMP, COLOR } from '../constants/AppConstants';
import { ColorRampType, ColorStyle, ColorTypesType, LayerType, FeatureType } from '../types';
import { ItemValue } from '@react-native-picker/picker/typings/Picker';
import { shallowEqual, useDispatch, useSelector } from 'react-redux';
import { RootState } from '../store';
import { cloneDeep } from 'lodash';
import { getRandomColor, hsv2rgbaString, parseColor, setColorAlpha } from '../utils/Color';
import { TRACK_LAYER_ID, updateLayerAction } from '../modules/layers';
import { t } from '../i18n/config';
import { selectDataSetForLayer } from '../modules/selectors';
import { applyColorStyle } from '../utils/Layer';
import { hasToolPalette } from '../constants/ToolPalette';
import { useFeatureFlags } from './useFeatureFlags';

export type UseFeatureStyleReturnType = {
  isEdited: boolean;
  isCustom: boolean;
  customFieldValue: string;
  colorStyle: ColorStyle;
  colorTypes: ColorTypesType[];
  colorTypeLabels: string[];
  colorRamps: ColorRampType[];
  colorRampLabels: string[];
  fieldValues: string[];
  fieldLabels: string[];
  layerType: FeatureType;
  modalVisible: boolean;
  setIsCustom: React.Dispatch<React.SetStateAction<boolean>>;
  changeCustomFieldValue: (value: string) => void;
  changeColorType: (itemValue: ItemValue) => void;
  changeTransparency: (value: boolean) => void;
  changeLineWidth: (value: number) => void;
  colorListTransparency: number;
  changeColorListTransparency: (value: number) => void;
  changeFieldName: (itemValue: ItemValue) => void;
  changeColorRamp: (itemValue: ItemValue) => void;
  changeValue: (index: number, value: string) => void;
  pressSelectSingleColor: () => void;
  pressSelectValueColor: (index: number) => void;
  addValue: () => void;
  deleteValue: (id: number) => void;
  reloadValue: () => void;
  selectColor: (hue: number, sat: number, val: number, alpha: number) => void;
  selectColorCancel: () => void;
  saveColorStyle: () => void;
};

export const useFeatureStyle = (layer_: LayerType, isEdited_: boolean): UseFeatureStyleReturnType => {
  const { hisyouTool } = useFeatureFlags();
  const dispatch = useDispatch();
  // メモ化されたセレクターを使用
  const layerDataSet = useSelector((state: RootState) => selectDataSetForLayer(state, layer_.id));
  const projectId = useSelector((state: RootState) => state.settings.projectId, shallowEqual);

  // 複雑な計算を useMemo でメモ化
  const allUserData = useMemo(() => layerDataSet.flatMap((d) => d.data), [layerDataSet]);

  const displayNames = useMemo(
    () =>
      layerDataSet
        .map((d) => d.data.length > 0 && d.data[0].displayName)
        .filter((v): v is string => typeof v === 'string'),
    [layerDataSet]
  );

  const [colorStyle, setColorStyle] = useState<ColorStyle>(layer_.colorStyle);
  const [targetLayer, setTargetLayer] = useState<LayerType>(layer_);
  const [isEdited, setIsEdited] = useState(isEdited_);
  const [modalVisible, setModalVisible] = useState(false);
  const [isCustom, setIsCustom] = useState(false);
  const [customFieldValue, setCustomFieldValue] = useState('');
  const colorListIndex = useRef(0);

  const fieldValues: string[] = useMemo(
    () => [
      ...targetLayer.field.reduce<string[]>((a, b) => (b.format !== 'PHOTO' ? [...a, b.name] : [...a]), ['']),
      '__CUSTOM',
    ],
    [targetLayer.field]
  );
  const fieldLabels: string[] = useMemo(
    () => [
      ...targetLayer.field.reduce<string[]>((a, b) => (b.format !== 'PHOTO' ? [...a, b.name] : [...a]), ['']),
      t('common.custom'),
    ],
    [targetLayer.field]
  );
  const colorRamps = useMemo(() => Object.keys(COLORRAMP) as ColorRampType[], []);
  const colorRampLabels = useMemo(() => Object.values(COLORRAMP), []);
  // USERはプロジェクトのdisplayNameで色分けするため、プロジェクト外では機能しない。
  // ただし設定済みのレイヤでピッカーの選択値が消えないよう、選択中は残す
  const colorTypes = useMemo(() => {
    let types = Object.keys(COLORTYPE) as ColorTypesType[];
    if (projectId === undefined && colorStyle.colorType !== 'USER') {
      types = types.filter((type) => type !== 'USER');
    }
    //個別（_strokeColor）はストロークごとに色を変える飛翔図・植生図のための設定。
    //それ以外のレイヤでは色を書き込む経路が無く、選んでも全てフォールバックの色になるだけなので出さない。
    //ただし設定済みのレイヤでピッカーの選択値が消えないよう、選択中は残す（切り替えれば消える）
    const isPaletteLayer = hasToolPalette(layer_.toolPalette, layer_.type, hisyouTool);
    if (!isPaletteLayer && colorStyle.colorType !== 'INDIVIDUAL') {
      types = types.filter((type) => type !== 'INDIVIDUAL');
    }
    //測位品質は頂点ごとの外部GNSSの測位品質で塗り分ける軌跡専用の設定。他のレイヤは品質を持たない
    if (layer_.id !== TRACK_LAYER_ID && colorStyle.colorType !== 'GNSS_QUALITY') {
      types = types.filter((type) => type !== 'GNSS_QUALITY');
    }
    return types;
  }, [colorStyle.colorType, hisyouTool, layer_.id, layer_.toolPalette, layer_.type, projectId]);
  const colorTypeLabels = useMemo(() => colorTypes.map((type) => COLORTYPE[type]), [colorTypes]);
  const layerType = useMemo(() => layer_.type, [layer_.type]);
  useEffect(() => {
    setTargetLayer(layer_);
    setIsEdited(isEdited_);
  }, [isEdited_, layer_]);

  useEffect(() => {
    setColorStyle(layer_.colorStyle);
    setTargetLayer(layer_);
    setIsCustom(layer_.colorStyle.fieldName === '__CUSTOM');
    setCustomFieldValue(layer_.colorStyle.customFieldValue);
  }, [layer_, layer_.colorStyle]);

  const changeColorType = useCallback(
    (itemValue: ItemValue) => {
      if (colorStyle.colorType === itemValue) return;
      //マップメモのペン使用でINDIVIDUALに切り替えられていた場合、退避した色分け設定をここで復元する
      if (colorStyle.colorType === 'INDIVIDUAL' && colorStyle.savedFieldName !== undefined) {
        const fieldName = colorStyle.savedFieldName;
        setIsCustom(fieldName === '__CUSTOM');
        setColorStyle({
          ...colorStyle,
          colorType: itemValue as ColorTypesType,
          fieldName,
          customFieldValue: colorStyle.savedCustomFieldValue ?? '',
          savedFieldName: undefined,
          savedCustomFieldValue: undefined,
        });
      } else if (itemValue === 'INDIVIDUAL') {
        //個別はストローク自身の色（_strokeColor）を参照する固定運用。フィールド名の選択は不要。
        //元の色分け設定は退避し、カラータイプを戻したときに復元する
        setIsCustom(false);
        setColorStyle({
          ...colorStyle,
          colorType: 'INDIVIDUAL',
          fieldName: '__CUSTOM',
          customFieldValue: '_strokeColor',
          savedFieldName: colorStyle.savedFieldName ?? colorStyle.fieldName,
          savedCustomFieldValue: colorStyle.savedCustomFieldValue ?? colorStyle.customFieldValue,
        });
      } else {
        setColorStyle({ ...colorStyle, colorType: itemValue as ColorTypesType });
      }
      setIsEdited(true);
    },
    [colorStyle]
  );

  const changeTransparency = useCallback(
    (value: boolean) => {
      setColorStyle({ ...colorStyle, transparency: value });
      setIsEdited(true);
    },
    [colorStyle]
  );

  //カラーリスト全体の透過（0〜1、大きいほど透明。地図の「透過」と同じ向き）。色ごとに違うときは0を示す
  const colorListTransparency = useMemo(() => {
    const values = new Set(
      colorStyle.colorList.map(({ color }) => Math.round((1 - (parseColor(color)?.a ?? 1)) * 10) / 10)
    );
    return values.size === 1 ? [...values][0] : 0;
  }, [colorStyle.colorList]);

  const changeColorListTransparency = useCallback(
    (value: number) => {
      //1 - 0.7 が 0.30000000000000004 になるのを避ける
      const alpha = Math.round((1 - value) * 100) / 100;
      setColorStyle({
        ...colorStyle,
        colorList: colorStyle.colorList.map((item) => ({ ...item, color: setColorAlpha(item.color, alpha) })),
      });
      setIsEdited(true);
    },
    [colorStyle]
  );

  const changeLineWidth = useCallback(
    (value: number) => {
      if (colorStyle.lineWidth !== value) {
        setColorStyle({ ...colorStyle, lineWidth: value });
        setIsEdited(true);
      }
    },
    [colorStyle]
  );

  const changeFieldName = useCallback(
    (itemValue: ItemValue) => {
      if (colorStyle.fieldName !== itemValue) {
        const fieldName = itemValue === t('common.custom') ? '__CUSTOM' : (itemValue as string);
        setIsCustom(fieldName === '__CUSTOM');
        setColorStyle({ ...colorStyle, fieldName });
        setIsEdited(true);
      }
    },
    [colorStyle]
  );

  const changeColorRamp = useCallback(
    (itemValue: ItemValue) => {
      if (colorStyle.colorRamp !== itemValue) {
        setColorStyle({ ...colorStyle, colorRamp: itemValue as ColorRampType });
        setIsEdited(true);
      }
    },
    [colorStyle]
  );

  const changeValue = useCallback(
    (index: number, value: string) => {
      const newColorStyle = cloneDeep(colorStyle);
      newColorStyle.colorList[index].value = value;
      setColorStyle(newColorStyle);
      setIsEdited(true);
    },
    [colorStyle]
  );

  const changeCustomFieldValue = useCallback(
    (value: string) => {
      setColorStyle({ ...colorStyle, customFieldValue: value });
      setCustomFieldValue(value);
      setIsEdited(true);
    },
    [colorStyle]
  );

  const pressSelectSingleColor = useCallback(() => {
    colorListIndex.current = -1;
    setModalVisible(true);
  }, []);

  const pressSelectValueColor = useCallback((index: number) => {
    colorListIndex.current = index;
    setModalVisible(true);
  }, []);

  const addValue = useCallback(() => {
    const newColorStyle = cloneDeep(colorStyle);
    newColorStyle.colorList.push({ value: '', color: COLOR.WHITE });
    setColorStyle(newColorStyle);
    setIsEdited(true);
  }, [colorStyle]);

  const deleteValue = useCallback(
    (id: number) => {
      //カラーリストの削除
      const newColorStyle = cloneDeep(colorStyle);
      newColorStyle.colorList.splice(id, 1);
      setColorStyle(newColorStyle);
      setIsEdited(true);
    },
    [colorStyle]
  );

  const reloadValue = useCallback(() => {
    let valueList: (string | number)[] = [];
    if (colorStyle.colorType === 'CATEGORIZED') {
      if (colorStyle.fieldName === '__CUSTOM') {
        const customFieldNames = colorStyle.customFieldValue.split('|');

        const valueListArray = customFieldNames.map((name) =>
          Array.from(
            new Set(
              allUserData
                .map((data) => data !== undefined && data.field[name])
                .filter((v): v is string | number => typeof v === 'string' || typeof v === 'number')
            )
          )
        );
        valueList = valueListArray.reduce((a, b) => a.flatMap((x) => b.map((y) => `${x}|${y}`)));
      } else {
        //選択肢を持つフィールド（リスト・ラジオ）は、データがまだ無くても候補を取り込めるよう
        //選択肢そのものを先に並べる。そのあとに実データの値を足す（区分表から色を割り当てるため）
        const field = targetLayer.field.find((f) => f.name === colorStyle.fieldName);
        const listValues = (field?.list ?? []).filter((item) => !item.isOther && item.value !== '').map((item) => item.value);
        const dataValues = allUserData
          .map((data) => data !== undefined && data.field[colorStyle.fieldName])
          .filter((v): v is string | number => typeof v === 'string' || typeof v === 'number');
        valueList = Array.from(new Set([...listValues, ...dataValues]));
      }
    } else if (colorStyle.colorType === 'USER') {
      valueList = displayNames;
    }
    const newColorStyle = cloneDeep(colorStyle);
    //区分が増減したときは、既に色を決めてある値はその色を残す（区分を足しただけで全部の色が変わると困る）。
    //区分が変わらないときは色の振り直しとみなし、押すたびに全ての色をランダムに変える
    const previousColors = new Map(colorStyle.colorList.map(({ value, color }) => [value, color]));
    const isSameValues =
      valueList.length === previousColors.size && valueList.every((value) => previousColors.has(value));
    newColorStyle.colorList = valueList.map((value) => ({
      value,
      color: (!isSameValues && previousColors.get(value)) || getRandomColor(),
    }));
    setColorStyle(newColorStyle);
    setIsEdited(true);
  }, [allUserData, colorStyle, displayNames, targetLayer.field]);

  const selectColor = useCallback(
    (hue: number, sat: number, val: number, alpha: number) => {
      setModalVisible(!modalVisible);
      const rgbaString = hsv2rgbaString(hue, sat, val, alpha);

      const newColorStyle = cloneDeep(colorStyle);
      if (colorListIndex.current === -1) {
        newColorStyle.color = rgbaString;
      } else {
        newColorStyle.colorList[colorListIndex.current].color = rgbaString;
      }
      setColorStyle(newColorStyle);
      setIsEdited(true);
    },
    [colorStyle, modalVisible]
  );

  const selectColorCancel = useCallback(() => {
    setModalVisible(false);
  }, []);

  const saveColorStyle = useCallback(() => {
    dispatch(updateLayerAction(applyColorStyle(targetLayer, colorStyle)));
    setIsEdited(false);
  }, [colorStyle, dispatch, targetLayer]);

  return {
    isEdited,
    isCustom,
    customFieldValue,
    colorStyle,
    colorTypes,
    colorTypeLabels,
    colorRamps,
    colorRampLabels,
    fieldValues,
    fieldLabels,
    layerType,
    modalVisible,
    setIsCustom,
    changeCustomFieldValue,
    changeColorType,
    changeTransparency,
    changeLineWidth,
    colorListTransparency,
    changeColorListTransparency,
    changeFieldName,
    changeColorRamp,
    changeValue,
    pressSelectSingleColor,
    pressSelectValueColor,
    selectColor,
    selectColorCancel,
    addValue,
    deleteValue,
    reloadValue,
    saveColorStyle,
  };
};
