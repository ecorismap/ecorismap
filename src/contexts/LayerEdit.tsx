import { createContext } from 'react';
import { FeatureType, FormatType, LayerType, ToolPaletteType } from '../types';

interface LayerEditContextType {
  layer: LayerType;
  isEdited: boolean;
  isNewLayer: boolean;
  canChangePermission: boolean;
  onChangeLayerName: (val: string) => void;
  submitLayerName: () => void;
  onChangeFeatureType: (itemValue: FeatureType) => void;
  /** このレイヤで選べる専用ツール。プリセットから作ったレイヤ以外は undefined */
  availableToolPalette: ToolPaletteType | undefined;
  onChangeToolPalette: (value: ToolPaletteType | undefined) => void;
  onChangeFieldOrder: (index: number, direction: 'up' | 'down') => void;
  onChangeFieldName: (index: number, val: string) => void;
  onChangeOption: (index: number, val: boolean) => void;
  submitFieldName: (index: number) => void;
  onChangeFieldFormat: (index: number, itemValue: FormatType) => void;
  changePermission: (val: 'PRIVATE' | 'PUBLIC' | 'COMMON') => void;
  pressSaveLayer: () => void;
  pressDeleteField: (id: number) => void;
  pressAddField: () => void;
  pressDeleteLayer: () => void;
  gotoLayerEditFeatureStyle: () => void;
  gotoLayerEditFieldItem: (fieldIndex: number, fieldItem: LayerType['field'][0]) => void;
  gotoBack: () => void;
  pressExportLayer: () => void;
  onChangeLayerPreset: (presetId: string) => void;
}

export const LayerEditContext = createContext({} as LayerEditContextType);
