import layerPresets from '../../src/presets/layerPresets.json' with { type: 'json' };
import mapPresets from '../../src/presets/mapPresets.json' with { type: 'json' };
import type { SurveyCatalog } from './survey.js';

/**
 * アプリに同梱しているプリセット（src/presets/*.json）を、そのまま取り込む（二重管理にしない）。
 * 変換の処理はアプリ側が画面部品とつながっていて読めないので、survey.ts に写してある
 */
export const PRESET_CATALOG: SurveyCatalog = {
  maps: mapPresets as unknown as SurveyCatalog['maps'],
  layers: layerPresets as unknown as SurveyCatalog['layers'],
};
