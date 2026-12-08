/**
 * Claudeコネクタ（connector/src/survey.ts）が作るプロジェクトの中身を、アプリの決まりで確かめる。
 * コネクタはアプリのプリセット変換・既定の地図・固定レイヤを写して持っているので、食い違えばここで落ちる。
 */
import { LAYER_PRESETS, MAP_PRESETS } from '../../constants/Presets';
import { layersInitialState } from '../../modules/layers';
import type { LayerType, TileMapType } from '../../types';
import { calcCentroid } from '../Coords';
import { checkLayerInputs, isLayerType } from '../Layer';
import { createLayerFromPreset } from '../Preset';
import { dropUnsafeTileMaps } from '../tileMapId';
import { mapTypeFromTileMaps } from '../baseMapType';
import { JP } from '../../constants/Maps';
import {
  areaRecords,
  buildSurvey,
  layerFromPreset,
  type SurveyCatalog,
  type SurveyDraftInput,
} from '../../../connector/src/survey';

const catalog = { maps: MAP_PRESETS, layers: LAYER_PRESETS } as unknown as SurveyCatalog;

/** id は採番し直すので、比べるときは外す */
const withoutIds = (layer: LayerType) => {
  const { id: _id, dictionaryFieldId: _d, ...rest } = layer;
  return {
    ...rest,
    field: layer.field.map(({ id: _fid, codeFieldId, ...f }) => ({
      ...f,
      codeField: codeFieldId ? layer.field.find((c) => c.id === codeFieldId)?.name : undefined,
    })),
    dictionaryField: layer.field.find((f) => f.id === layer.dictionaryFieldId)?.name,
  };
};

const input: SurveyDraftInput = {
  name: '調査',
  layers: [
    ...LAYER_PRESETS.map((p) => ({ preset: p.presetId })),
    {
      name: '独自',
      type: 'POINT',
      fields: [
        { name: '番号', format: 'SERIAL' },
        { name: '区分', format: 'LIST', choices: ['A', 'B'] },
        { name: '状況', format: 'CHECK', choices: ['x', 'y'] },
        { name: '天気', format: 'RADIO', choices: ['晴', '雨'] },
        { name: '写真', format: 'PHOTO' },
      ],
    },
  ],
  maps: MAP_PRESETS.map((p) => ({ preset: p.presetId })),
  area: {
    source: 'user-file',
    geometry: {
      type: 'MultiPolygon',
      coordinates: [
        [
          [
            [141.8, 39.6],
            [141.82, 39.6],
            [141.82, 39.62],
            [141.8, 39.62],
          ],
          [
            [141.805, 39.605],
            [141.81, 39.605],
            [141.81, 39.61],
            [141.805, 39.605],
          ],
        ],
        [
          [
            [141.9, 39.7],
            [141.91, 39.7],
            [141.91, 39.71],
            [141.9, 39.7],
          ],
        ],
      ],
    },
  },
};

describe('コネクタが作るプロジェクトの中身はアプリの決まりに合う', () => {
  const built = buildSurvey(input, catalog);
  const layers = built.settings.layers as unknown as LayerType[];

  test('すべてのレイヤが、アプリのレイヤの形と入力の検査を通る', () => {
    for (const layer of layers) {
      expect(isLayerType(layer)).toBe(true);
      expect(checkLayerInputs(layer)).toEqual({ isOK: true, message: '' });
    }
  });

  test('プリセットの変換はアプリの createLayerFromPreset と同じ結果になる（idを除く）', () => {
    for (const preset of LAYER_PRESETS) {
      const app = createLayerFromPreset(preset, 'x').layer;
      const connector = layerFromPreset(preset as never).layer as unknown as LayerType;
      expect(JSON.parse(JSON.stringify(withoutIds(connector)))).toEqual(JSON.parse(JSON.stringify(withoutIds(app))));
    }
  });

  test('メモと軌跡はアプリの固定レイヤと同じ（項目のidを除く）', () => {
    for (const id of ['memo', 'track']) {
      const app = layersInitialState.find((l) => l.id === id)!;
      const connector = layers.find((l) => l.id === id)!;
      const { name: _an, ...appRest } = withoutIds(app);
      const { name: _cn, ...connectorRest } = withoutIds(connector);
      expect(connectorRest).toEqual(appRest);
    }
  });

  test('地図はアプリの検査で落ちず、背景の種類は一覧から導いたものと同じ', () => {
    const tileMaps = built.settings.tileMaps as unknown as TileMapType[];
    expect(dropUnsafeTileMaps(tileMaps)).toHaveLength(tileMaps.length);
    expect(tileMaps.every((m) => typeof m.url === 'string')).toBe(true);
    expect(built.settings.mapType).toBe(mapTypeFromTileMaps(tileMaps));
    expect(new Set(tileMaps.map((m) => m.id)).size).toBe(tileMaps.length);
  });

  test('既定の地図はアプリの日本語の既定（地理院）と同じ', () => {
    const defaults = buildSurvey({ ...input, maps: undefined }, catalog).settings.tileMaps;
    for (const m of JP) expect(defaults.find((d) => d.id === m.id)).toEqual(m);
  });

  test('初期表示範囲は数値がそろっている（開くときに使う）', () => {
    const r = built.settings.mapRegion;
    for (const v of [r.latitude, r.longitude, r.latitudeDelta, r.longitudeDelta, r.zoom]) expect(Number.isFinite(v)).toBe(true);
  });

  test('調査範囲の記録は閉じた環で、重心はアプリの calcCentroid と同じ', () => {
    const records = areaRecords(built.area!, '範囲', 'uid', 1);
    expect(records).toHaveLength(2);
    for (const r of records) {
      expect(r.coords[0]).toEqual(r.coords[r.coords.length - 1]);
      expect(r.centroid).toEqual(calcCentroid(r.coords));
      expect(r.visible).toBe(true);
    }
    expect(Object.keys(records[0].holes ?? {})).toEqual(['hole0']);
  });
});
