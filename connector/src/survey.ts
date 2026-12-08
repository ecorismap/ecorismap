import { ulid } from 'ulid';

/**
 * 調査用プロジェクトの中身（地図・野帳のレイヤ・調査範囲・初期表示範囲）を組み立てる。書き込みはしない（writer.ts）。
 * アプリの次の処理を写している。食い違うとアプリで開けなくなるので、変えるときは両方を見ること
 * （アプリ側との突き合わせは src/utils/__tests__/connectorSurvey.test.ts）。
 * - プリセットの変換: src/utils/Preset.ts の createLayerFromPreset / createTileMapFromPreset
 * - 既定の地図: src/constants/Maps.tsx の createInitialTileMaps('ja')
 * - 固定レイヤ（メモ・軌跡）: src/modules/layers.ts の layersInitialState
 * - 背景の種類: src/utils/baseMapType.ts の mapTypeFromTileMaps
 * - 面の重心: src/utils/Coords.ts の calcCentroid（閉じ点を含む全頂点の単純平均）
 */

export class SurveyInputError extends Error {}

// ---- 型（アプリの src/types/index.d.ts の LayerType・FieldType・TileMapType のうち、ここで作る部分） ----

export type ListItem = { value: string; isOther: boolean; customFieldValue: string };
export type SurveyField = {
  id: string;
  name: string;
  format: string;
  list?: ListItem[];
  defaultValue?: string | number;
  useLastValue?: boolean;
  useDictionaryAdd?: boolean;
  codeFieldId?: string;
};
export type ColorStyle = {
  colorType: string;
  transparency: number | boolean;
  color: string;
  fieldName: string;
  customFieldValue: string;
  colorRamp: string;
  colorList: { value: string; color: string }[];
  lineWidth?: number;
};
export type SurveyLayer = {
  id: string;
  name: string;
  type: 'POINT' | 'LINE' | 'POLYGON' | 'NONE';
  permission: 'PRIVATE' | 'PUBLIC' | 'COMMON';
  colorStyle: ColorStyle;
  label: string;
  customLabel?: string;
  visible: boolean;
  active: boolean;
  field: SurveyField[];
  dictionaryFieldId?: string;
  toolPalette?: string;
};
export type SurveyTileMap = {
  id: string;
  name: string;
  url: string;
  attribution: string;
  maptype: string;
  visible: boolean;
  transparency: number;
  overzoomThreshold: number;
  highResolutionEnabled: boolean;
  minimumZ: number;
  maximumZ: number;
  flipY: boolean;
  [key: string]: unknown;
};
export type Region = { latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number; zoom: number };
export type SurveySettings = {
  layers: SurveyLayer[];
  tileMaps: SurveyTileMap[];
  mapType: 'standard' | 'satellite' | 'hybrid' | 'terrain' | 'none';
  mapRegion: Region;
  plugins: Record<string, never>;
};
type LatLng = { latitude: number; longitude: number };
export type AreaRecord = {
  id: string;
  userId: string;
  displayName: string | null;
  visible: true;
  redraw: false;
  coords: LatLng[];
  holes?: { [key: string]: LatLng[] };
  centroid: LatLng;
  field: { [name: string]: string };
  updatedAt: number;
  uploaded: true;
};

type PresetField = Omit<SurveyField, 'id' | 'codeFieldId'> & { dictionary?: string[]; codeFieldName?: string };
export type LayerPreset = {
  presetId: string;
  presetName: string;
  layer: Omit<SurveyLayer, 'id' | 'field' | 'dictionaryFieldId'> & { field: PresetField[] };
};
export type MapPreset = { presetId: string; presetName: string; map: Omit<SurveyTileMap, 'id'> };
export type SurveyCatalog = { maps: MapPreset[]; layers: LayerPreset[] };

// ---- 入力 ----

export type Permission = 'PRIVATE' | 'PUBLIC' | 'COMMON';
export type SurveyMapInput = { preset?: string; name?: string; url?: string; attribution?: string; visible?: boolean };
export type SurveyFieldInput = { name: string; format: string; choices?: string[] };
export type SurveyLayerInput = {
  preset?: string;
  name?: string;
  type?: 'POINT' | 'LINE' | 'POLYGON' | 'NONE';
  permission?: Permission;
  fields?: SurveyFieldInput[];
};
export type AreaSource = 'user-file' | 'user-coordinates' | 'place-name';
export type SurveyAreaInput = {
  source: AreaSource;
  /** GeoJSON の Polygon・MultiPolygon（Feature・FeatureCollection に包まれていてもよい） */
  geometry?: unknown;
  /** [西, 南, 東, 北]（経度・緯度） */
  bbox?: number[];
  center?: LatLng;
  zoom?: number;
  name?: string;
};
export type SurveyDraftInput = {
  name: string;
  abstract?: string;
  maps?: SurveyMapInput[];
  layers: SurveyLayerInput[];
  area: SurveyAreaInput;
};

// ---- 上限 ----

const MAX_NAME = 100;
const MAX_ABSTRACT = 2000;
const MAX_MAPS = 15;
const MAX_LAYERS = 20;
const MAX_FIELDS = 60;
const MAX_CHOICES = 200;
const MAX_AREA_PARTS = 50;
// 調査範囲は1つの記録の束（1文書・1MiB未満）に収める。頂点1つが JSON で約60字、暗号化で約1.4倍
export const MAX_AREA_VERTICES = 5000;

/** 独自の野帳で使える項目の形式（辞書・表・参照など、別の準備が要るものは除く）。 */
export const CUSTOM_FIELD_FORMATS = [
  'STRING',
  'STRING_MULTI',
  'SERIAL',
  'DATETIME',
  'DATESTRING',
  'TIMESTRING',
  'TIMERANGE',
  'INTEGER',
  'DECIMAL',
  'NUMBERRANGE',
  'LIST',
  'RADIO',
  'CHECK',
  'PHOTO',
] as const;
const CHOICE_FORMATS = new Set(['LIST', 'RADIO', 'CHECK']);

export const PERMISSION_TEXT: { [K in Permission]: string } = {
  PRIVATE: '記録した本人と管理者（オーナーを含む）だけが見られる',
  PUBLIC: 'メンバー全員が全員の記録を見られる（直せるのは記録した本人と管理者）',
  COMMON: 'メンバー全員が見られ、管理者だけが記録・編集できる',
};

// ---- 地図 ----

/** アプリの既定の地図（日本語の新規プロジェクト）。id は固定（アプリと同じ）。 */
const BUILTIN_MAPS: SurveyTileMap[] = [
  {
    id: 'hillshademap',
    name: '陰影起伏図',
    url: 'https://cyberjapandata.gsi.go.jp/xyz/hillshademap/{z}/{x}/{y}.png',
    attribution: '国土地理院',
    maptype: 'none',
    visible: true,
    transparency: 0.7,
    overzoomThreshold: 16,
    highResolutionEnabled: false,
    minimumZ: 0,
    maximumZ: 17,
    flipY: false,
  },
  {
    id: 'std',
    name: '地理院地図',
    url: 'https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png',
    attribution: '国土地理院',
    maptype: 'none',
    visible: true,
    transparency: 0,
    overzoomThreshold: 18,
    highResolutionEnabled: true,
    minimumZ: 0,
    maximumZ: 22,
    flipY: false,
  },
  {
    id: 'hybrid',
    name: '衛星画像',
    url: '',
    attribution: 'Google',
    maptype: 'hybrid',
    visible: false,
    transparency: 0,
    overzoomThreshold: 22,
    highResolutionEnabled: false,
    minimumZ: 0,
    maximumZ: 22,
    flipY: false,
  },
  {
    id: 'standard',
    name: '標準地図',
    url: '',
    attribution: 'Google',
    maptype: 'standard',
    visible: false,
    transparency: 0,
    overzoomThreshold: 22,
    highResolutionEnabled: false,
    minimumZ: 0,
    maximumZ: 22,
    flipY: false,
  },
];
const BUILTIN_TEXT: { [id: string]: string } = {
  hillshademap: '国土地理院の陰影起伏図（半透明で重ねる）',
  std: '国土地理院の地理院地図',
  hybrid: '衛星画像（スマホはGoogle、Web版はMapTiler）。背景として切り替える',
  standard: '標準地図（スマホはGoogle、Web版はMapTiler）。背景として切り替える',
};

/** 背景の地図種別を、標準地図・衛星画像の表示から決める（アプリの mapTypeFromTileMaps と同じ）。 */
const mapTypeFromTileMaps = (tileMaps: SurveyTileMap[]): SurveySettings['mapType'] => {
  const standard = tileMaps.find((m) => m.id === 'standard');
  const hybrid = tileMaps.find((m) => m.id === 'hybrid');
  if (standard === undefined && hybrid === undefined) return 'none';
  if (standard?.visible) return 'standard';
  if (hybrid?.visible) return 'hybrid';
  return 'none';
};

/**
 * 独自のタイルURLを確かめる。設定に入るとメンバー全員の端末がそこへ表示範囲（z/x/y）を送るので、
 * https の普通のホスト名だけにする（IPアドレス・localhost・社内向けの名前・ユーザー情報・ポート指定は断る）
 */
export const customTileHost = (url: string): string | undefined => {
  if (/\s/.test(url)) return undefined;
  let parsed: URL;
  try {
    // {z} などの波かっこはURLとして解析できるよう、確かめる間だけ置き換える
    parsed = new URL(url.replace(/\{(z|x|y|-y)\}/g, '0'));
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '' || parsed.port !== '') return undefined;
  const host = parsed.hostname.toLowerCase();
  if (!host.includes('.') || host.endsWith('.local') || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.lan')) return undefined;
  if (/^[\d.]+$/.test(host) || host.startsWith('[')) return undefined;
  const path = url.slice(url.indexOf(parsed.hostname) + parsed.hostname.length);
  if (!(path.includes('{z}') && path.includes('{x}') && (path.includes('{y}') || path.includes('{-y}')))) return undefined;
  return host;
};

export type MapSource = { kind: 'builtin' | 'preset'; preset: string } | { kind: 'custom'; url: string; host: string };
// 背景になる（不透明で地図全体を覆う）地図。これが1つも表示されていなければ知らせる
const BASE_MAP_KEYS = new Set(['std', 'hybrid', 'standard', 'preset-map-seamlessphoto', 'preset-map-gazo1']);

const buildMaps = (
  inputs: SurveyMapInput[] | undefined,
  catalog: SurveyCatalog,
  sources: Map<string, MapSource>
): SurveyTileMap[] => {
  if (inputs === undefined || inputs.length === 0) {
    // アプリの新規プロジェクトと同じ（陰影起伏図＋地理院地図。衛星画像・標準地図は背景の切り替え用に非表示で置く）
    for (const m of BUILTIN_MAPS) sources.set(m.id, { kind: 'builtin', preset: m.id });
    return BUILTIN_MAPS.map((m) => ({ ...m }));
  }
  if (inputs.length > MAX_MAPS) throw new SurveyInputError(`地図は${MAX_MAPS}件までです`);
  const maps: SurveyTileMap[] = [];
  const seen = new Set<string>();
  for (const input of inputs) {
    if (input.preset !== undefined) {
      const key = input.preset;
      if (seen.has(key)) throw new SurveyInputError(`地図「${key}」が重複しています`);
      seen.add(key);
      const builtin = BUILTIN_MAPS.find((m) => m.id === key);
      if (builtin) {
        maps.push({ ...builtin, visible: input.visible ?? (key === 'hybrid' || key === 'standard' ? false : true) });
        sources.set(builtin.id, { kind: 'builtin', preset: key });
        continue;
      }
      const preset = catalog.maps.find((p) => p.presetId === key);
      if (!preset) throw new SurveyInputError(`地図のプリセット「${key}」はありません（list_survey_presets の maps から選んでください）`);
      const id = ulid();
      maps.push({ ...(structuredClone(preset.map) as SurveyTileMap), id, visible: input.visible ?? true });
      sources.set(id, { kind: 'preset', preset: key });
      continue;
    }
    const name = input.name?.trim() ?? '';
    const url = input.url?.trim() ?? '';
    if (name === '' || url === '') throw new SurveyInputError('独自の地図には name と url が要ります（プリセットなら preset）');
    const host = customTileHost(url);
    if (host === undefined) {
      throw new SurveyInputError(
        `地図「${name}」のURLは、{z}/{x}/{y} を含む https のタイルURLにしてください（IPアドレス・localhost・ポート指定・ユーザー情報付きは使えません）`
      );
    }
    if (seen.has(url)) throw new SurveyInputError(`地図「${name}」が重複しています`);
    seen.add(url);
    const id = ulid();
    sources.set(id, { kind: 'custom', url, host });
    maps.push({
      id,
      name,
      url,
      attribution: input.attribution?.trim() ?? '',
      maptype: 'none',
      visible: input.visible ?? true,
      transparency: 0,
      overzoomThreshold: 18,
      highResolutionEnabled: false,
      minimumZ: 0,
      maximumZ: 22,
      flipY: false,
    });
  }
  // 背景（衛星画像・標準地図）の切り替えはこの2件で行うので、指定が無くても非表示で置いておく
  // Web版は一覧の先頭ほど上に描き、衛星画像・標準地図は不透明なので、アプリの既定と同じく必ず末尾に置く
  const bases = ['hybrid', 'standard'].map((id) => {
    const found = maps.find((m) => m.id === id);
    if (found) return found;
    sources.set(id, { kind: 'builtin', preset: id });
    return { ...BUILTIN_MAPS.find((m) => m.id === id)!, visible: false };
  });
  return [...maps.filter((m) => m.id !== 'hybrid' && m.id !== 'standard'), ...bases];
};

// ---- レイヤ ----

const CUSTOM_COLORS = [
  'rgba(229,57,53,1)',
  'rgba(30,136,229,1)',
  'rgba(67,160,71,1)',
  'rgba(251,140,0,1)',
  'rgba(142,36,170,1)',
  'rgba(0,137,123,1)',
  'rgba(109,76,65,1)',
  'rgba(216,27,96,1)',
];
const isCodeTargetFormat = (format: string) => format === 'STRING' || format === 'STRING_MULTI' || format === 'INTEGER' || format === 'DECIMAL';

export type LayerNote = { dictionaryWordsOmitted: { field: string; words: number }[] };

/** アプリの createLayerFromPreset と同じ変換（辞書の語は今は載せず、語数だけ返す）。 */
export const layerFromPreset = (preset: LayerPreset): { layer: SurveyLayer; note: LayerNote } => {
  const source = structuredClone(preset.layer);
  const note: LayerNote = { dictionaryWordsOmitted: [] };
  let dictionaryFieldId: string | undefined;
  const codeFieldNames: (string | undefined)[] = [];
  const field: SurveyField[] = source.field.map((f) => {
    const { dictionary, codeFieldName, ...rest } = f;
    const id = ulid();
    codeFieldNames.push(codeFieldName);
    if (rest.format === 'STRING_DICTIONARY' && dictionary !== undefined && dictionary.length > 0) {
      note.dictionaryWordsOmitted.push({ field: rest.name, words: dictionary.length });
    }
    if ((rest.format === 'STRING_DICTIONARY' || rest.format === 'STRING_DYNAMIC') && rest.useDictionaryAdd && dictionaryFieldId === undefined) {
      dictionaryFieldId = id;
    }
    return { ...rest, id };
  });
  field.forEach((f, i) => {
    const codeFieldName = codeFieldNames[i];
    if (codeFieldName === undefined) return;
    const codeField = field.find((c) => c.name === codeFieldName);
    if (codeField !== undefined && codeField.id !== f.id && isCodeTargetFormat(codeField.format)) f.codeFieldId = codeField.id;
  });
  const layer: SurveyLayer = { ...source, id: ulid(), field, active: false, visible: true };
  if (dictionaryFieldId !== undefined) layer.dictionaryFieldId = dictionaryFieldId;
  return { layer, note };
};

const validateChoices = (layerName: string, field: SurveyFieldInput): ListItem[] | undefined => {
  if (!CHOICE_FORMATS.has(field.format)) {
    if (field.choices !== undefined && field.choices.length > 0) {
      throw new SurveyInputError(`「${layerName}」の項目「${field.name}」（${field.format}）には選択肢を付けられません（LIST・RADIO・CHECK だけ）`);
    }
    return undefined;
  }
  const choices = (field.choices ?? []).map((c) => c.trim());
  if (choices.length === 0) throw new SurveyInputError(`「${layerName}」の項目「${field.name}」（${field.format}）には選択肢（choices）が要ります`);
  if (choices.length > MAX_CHOICES) throw new SurveyInputError(`「${layerName}」の項目「${field.name}」の選択肢は${MAX_CHOICES}件までです`);
  if (choices.some((c) => c === '')) throw new SurveyInputError(`「${layerName}」の項目「${field.name}」に空の選択肢があります`);
  if (new Set(choices).size !== choices.length) throw new SurveyInputError(`「${layerName}」の項目「${field.name}」の選択肢が重複しています`);
  // チェックボックスは選んだ値を「,」でつないで1つの文字列に持つので、選択肢に「,」があると読み戻せない
  if (field.format === 'CHECK' && choices.some((c) => c.includes(','))) {
    throw new SurveyInputError(`「${layerName}」の項目「${field.name}」（CHECK）の選択肢に半角カンマ（,）は使えません。「・」などに置き換えてください`);
  }
  return choices.map((value) => ({ value, isOther: false, customFieldValue: '' }));
};

const customLayer = (input: SurveyLayerInput, index: number): SurveyLayer => {
  const name = input.name?.trim() ?? '';
  if (name === '') throw new SurveyInputError('独自のレイヤには name が要ります（プリセットなら preset）');
  if (input.type === undefined) throw new SurveyInputError(`レイヤ「${name}」の type（POINT・LINE・POLYGON・NONE）を指定してください`);
  const inputs = input.fields ?? [];
  if (inputs.length === 0) throw new SurveyInputError(`レイヤ「${name}」に項目（fields）がありません`);
  if (inputs.length > MAX_FIELDS) throw new SurveyInputError(`レイヤ「${name}」の項目は${MAX_FIELDS}件までです`);
  const names = new Set<string>();
  const field: SurveyField[] = inputs.map((f) => {
    const fieldName = f.name.trim();
    if (fieldName === '' || fieldName === '_id' || fieldName.startsWith('_')) {
      throw new SurveyInputError(`レイヤ「${name}」の項目名「${f.name}」は使えません（空・先頭が _ の名前は不可）`);
    }
    if (names.has(fieldName)) throw new SurveyInputError(`レイヤ「${name}」の項目名「${fieldName}」が重複しています`);
    names.add(fieldName);
    if (!(CUSTOM_FIELD_FORMATS as readonly string[]).includes(f.format)) {
      throw new SurveyInputError(`レイヤ「${name}」の項目「${fieldName}」の形式 ${f.format} は使えません（${CUSTOM_FIELD_FORMATS.join('・')}）`);
    }
    const list = validateChoices(name, { ...f, name: fieldName });
    return { id: ulid(), name: fieldName, format: f.format, ...(list ? { list } : {}) };
  });
  const labelField = field.find((f) => f.format === 'SERIAL') ?? field.find((f) => f.format === 'STRING' || f.format === 'LIST');
  const label = labelField?.name ?? '';
  return {
    id: ulid(),
    name,
    type: input.type,
    permission: input.permission ?? 'PUBLIC',
    colorStyle: {
      colorType: 'SINGLE',
      transparency: 0.2,
      color: CUSTOM_COLORS[index % CUSTOM_COLORS.length],
      fieldName: label,
      customFieldValue: '',
      colorRamp: 'RANDOM',
      colorList: [],
      ...(input.type === 'LINE' || input.type === 'POLYGON' ? { lineWidth: 1.5 } : {}),
    },
    label,
    visible: true,
    active: false,
    field,
  };
};

/** アプリの固定レイヤ（メモ・軌跡）。設定に無いと、軌跡の送信が「設定に無いレイヤ」として止まる。 */
const fixedLayers = (): SurveyLayer[] => [
  {
    id: 'memo',
    name: 'メモ',
    type: 'LINE',
    permission: 'PRIVATE',
    colorStyle: {
      colorType: 'INDIVIDUAL',
      transparency: 0.2,
      color: '#ff0000',
      fieldName: '__CUSTOM',
      customFieldValue: '_strokeColor',
      colorRamp: 'RANDOM',
      colorList: [],
      lineWidth: 1.5,
    },
    label: '',
    visible: true,
    active: false,
    field: [],
  },
  {
    id: 'track',
    name: '軌跡',
    type: 'LINE',
    permission: 'PRIVATE',
    colorStyle: {
      colorType: 'SINGLE',
      transparency: 0.2,
      color: '#0000FFee',
      fieldName: 'name',
      customFieldValue: '',
      colorRamp: 'RANDOM',
      colorList: [],
      lineWidth: 4,
    },
    label: 'name',
    visible: true,
    active: false,
    field: [
      { id: ulid(), name: 'name', format: 'SERIAL' },
      { id: ulid(), name: 'time', format: 'DATETIME' },
      { id: ulid(), name: 'cmt', format: 'STRING' },
    ],
  },
];

export const AREA_LAYER_NAME = '調査範囲';
const areaLayer = (): SurveyLayer => ({
  id: ulid(),
  name: AREA_LAYER_NAME,
  type: 'POLYGON',
  // 全員に見せ、管理者だけが直せるようにする（メンバーが誤って範囲を動かさないように）
  permission: 'COMMON',
  colorStyle: {
    colorType: 'SINGLE',
    transparency: 0.2,
    color: '#ff00ff',
    fieldName: '名称',
    customFieldValue: '',
    colorRamp: 'RANDOM',
    colorList: [],
    lineWidth: 3,
  },
  label: '名称',
  visible: true,
  active: false,
  field: [
    { id: ulid(), name: '名称', format: 'STRING' },
    { id: ulid(), name: '備考', format: 'STRING' },
  ],
});

// ---- 調査範囲 ----

type Ring = number[][];
type PolygonCoords = Ring[];

const isPosition = (p: unknown): p is number[] =>
  Array.isArray(p) && p.length >= 2 && typeof p[0] === 'number' && typeof p[1] === 'number' && Number.isFinite(p[0]) && Number.isFinite(p[1]);

/** GeoJSON（Polygon・MultiPolygon、Feature・FeatureCollection・GeometryCollection 包み）から面の配列を取り出す。 */
export const polygonsOf = (geometry: unknown): PolygonCoords[] => {
  const out: PolygonCoords[] = [];
  const visit = (g: unknown) => {
    const obj = g as { type?: unknown; coordinates?: unknown; geometry?: unknown; features?: unknown; geometries?: unknown } | null;
    if (obj === null || typeof obj !== 'object') throw new SurveyInputError('調査範囲（geometry）は GeoJSON で渡してください');
    switch (obj.type) {
      case 'Polygon':
        out.push(obj.coordinates as PolygonCoords);
        return;
      case 'MultiPolygon':
        for (const p of obj.coordinates as PolygonCoords[]) out.push(p);
        return;
      case 'Feature':
        visit(obj.geometry);
        return;
      case 'FeatureCollection':
        if (!Array.isArray(obj.features)) throw new SurveyInputError('FeatureCollection に features がありません');
        obj.features.forEach(visit);
        return;
      case 'GeometryCollection':
        if (!Array.isArray(obj.geometries)) throw new SurveyInputError('GeometryCollection に geometries がありません');
        obj.geometries.forEach(visit);
        return;
      default:
        throw new SurveyInputError(`調査範囲には面（Polygon・MultiPolygon）を渡してください（${String(obj.type)} は使えません）`);
    }
  };
  visit(geometry);
  return out;
};

/** 環を検査して閉じる（最初の点＝最後の点）。経度・緯度の範囲と、3点以上あることを確かめる。 */
const closeRing = (ring: unknown, label: string): LatLng[] => {
  if (!Array.isArray(ring) || !ring.every(isPosition)) throw new SurveyInputError(`${label}の座標が [経度, 緯度] の並びになっていません`);
  const pts = (ring as number[][]).map(([lon, lat]) => {
    if (lon < -180 || lon > 180 || lat < -90 || lat > 90) {
      throw new SurveyInputError(`${label}に範囲外の座標があります（[経度, 緯度] の順か確かめてください）`);
    }
    return { latitude: lat, longitude: lon };
  });
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (first && last && (first.latitude !== last.latitude || first.longitude !== last.longitude)) pts.push({ ...first });
  // 続けて同じ点が並ぶものは1つにまとめる（重なった点だけの面を作らない）
  const deduped = pts.filter((p, i) => i === 0 || p.latitude !== pts[i - 1].latitude || p.longitude !== pts[i - 1].longitude);
  if (deduped.length < 4 || new Set(deduped.slice(0, -1).map((p) => `${p.longitude},${p.latitude}`)).size < 3) {
    throw new SurveyInputError(`${label}の頂点が足りません（異なる3点以上が要ります）`);
  }
  return deduped;
};

/** 点が環の内側（境界を含む）にあるか（交差数による判定）。 */
const pointInRing = (p: LatLng, ring: LatLng[]): boolean => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.longitude === p.longitude && a.latitude === p.latitude) return true;
    if (a.latitude > p.latitude !== b.latitude > p.latitude) {
      const x = ((b.longitude - a.longitude) * (p.latitude - a.latitude)) / (b.latitude - a.latitude) + a.longitude;
      if (p.longitude === x) return true;
      if (p.longitude < x) inside = !inside;
    }
  }
  return inside;
};

const centroidOf = (coords: LatLng[]): LatLng => ({
  longitude: coords.reduce((p, c) => p + c.longitude, 0) / coords.length,
  latitude: coords.reduce((p, c) => p + c.latitude, 0) / coords.length,
});

/** 面積（m²）の近似。範囲の中心の緯度で平面に写して測る（調査範囲の大きさを確かめる目安）。 */
const ringAreaM2 = (ring: LatLng[], lat0: number): number => {
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const ky = 110540;
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const a = ring[i];
    const b = ring[i + 1];
    sum += a.longitude * kx * (b.latitude * ky) - b.longitude * kx * (a.latitude * ky);
  }
  return Math.abs(sum) / 2;
};

export type BuiltArea = {
  parts: { coords: LatLng[]; holes: LatLng[][] }[];
  bbox: [number, number, number, number];
  vertices: number;
  areaM2: number;
};

export const buildArea = (input: SurveyAreaInput): BuiltArea | undefined => {
  const hasShape = input.geometry !== undefined || input.bbox !== undefined;
  if (input.source === 'place-name' && hasShape) {
    // 地名からClaudeが推し量った境界を、調査範囲として残さない
    throw new SurveyInputError(
      '地名から作った範囲は調査範囲（面）にできません。地名のときは center（地図を最初に表示する位置）だけを指定してください。' +
        '範囲を残すには、利用者から範囲のファイルか座標をもらってください'
    );
  }
  if (input.geometry !== undefined && input.bbox !== undefined) throw new SurveyInputError('geometry と bbox は、どちらか一方を指定してください');
  let polygons: PolygonCoords[];
  if (input.geometry !== undefined) {
    polygons = polygonsOf(input.geometry);
  } else if (input.bbox !== undefined) {
    const [w, s, e, n] = input.bbox;
    if (input.bbox.length !== 4 || ![w, s, e, n].every((v) => Number.isFinite(v)) || w >= e || s >= n) {
      throw new SurveyInputError('bbox は [西の経度, 南の緯度, 東の経度, 北の緯度] で、西<東・南<北にしてください');
    }
    polygons = [[[[w, s], [e, s], [e, n], [w, n], [w, s]]]];
  } else {
    return undefined;
  }
  if (polygons.length === 0) throw new SurveyInputError('調査範囲に面がありません');
  if (polygons.length > MAX_AREA_PARTS) throw new SurveyInputError(`調査範囲の面は${MAX_AREA_PARTS}個までです`);
  const parts = polygons.map((rings, i) => {
    if (!Array.isArray(rings) || rings.length === 0) throw new SurveyInputError(`調査範囲の${i + 1}つ目の面が空です`);
    const label = polygons.length > 1 ? `調査範囲の${i + 1}つ目の面` : '調査範囲';
    const coords = closeRing(rings[0], `${label}の外周`);
    const holes = rings.slice(1).map((h, j) => closeRing(h, `${label}の${j + 1}つ目の穴`));
    const lat0 = coords[0].latitude;
    if (ringAreaM2(coords, lat0) < 1) throw new SurveyInputError(`${label}の外周の面積がほぼ0です（点が一直線に並んでいないか確かめてください）`);
    holes.forEach((hole, j) => {
      if (!hole.every((p) => pointInRing(p, coords)) || ringAreaM2(hole, lat0) >= ringAreaM2(coords, lat0)) {
        throw new SurveyInputError(
          `${label}の${j + 2}つ目の環が外周の内側にありません。2つ目以降の環は穴として扱います。別の面なら MultiPolygon にしてください`
        );
      }
    });
    return { coords, holes };
  });
  const all = parts.flatMap((p) => [...p.coords, ...p.holes.flat()]);
  if (all.length > MAX_AREA_VERTICES) {
    throw new SurveyInputError(`調査範囲の頂点が多すぎます（${all.length}点、上限${MAX_AREA_VERTICES}点）。形を簡略化してから渡してください`);
  }
  const lons = all.map((p) => p.longitude);
  const lats = all.map((p) => p.latitude);
  const bbox: [number, number, number, number] = [
    lons.reduce((a, b) => Math.min(a, b)),
    lats.reduce((a, b) => Math.min(a, b)),
    lons.reduce((a, b) => Math.max(a, b)),
    lats.reduce((a, b) => Math.max(a, b)),
  ];
  if (bbox[2] - bbox[0] > 5 || bbox[3] - bbox[1] > 5) {
    throw new SurveyInputError('調査範囲が広すぎます（経度・緯度で5度を超えています）。座標の順（[経度, 緯度]）や単位を確かめてください');
  }
  const lat0 = (bbox[1] + bbox[3]) / 2;
  const areaM2 = parts.reduce((sum, p) => sum + ringAreaM2(p.coords, lat0) - p.holes.reduce((h, ring) => h + ringAreaM2(ring, lat0), 0), 0);
  return { parts, bbox, vertices: all.length, areaM2 };
};

// アプリの deltaToZoom は画面の幅で決まる。ここでは一般的なスマホの画面（幅390pt・高さ844pt）を仮定する。
// 調査範囲が見えるかは、下から出る一覧に隠れない高さ（約350pt）で確かめる
const ASSUMED_WINDOW_WIDTH = 390;
const ASSUMED_WINDOW_HEIGHT = 844;
const ASSUMED_VISIBLE_HEIGHT = 350;
const zoomForLongitudeDelta = (lonDelta: number) =>
  Math.min(18, Math.max(1, Math.floor(Math.log2((360 * ASSUMED_WINDOW_WIDTH) / 256 / lonDelta))));
const longitudeDeltaForZoom = (zoom: number) => (360 * ASSUMED_WINDOW_WIDTH) / 256 / 2 ** zoom;

/**
 * 中心とズームから、保存する表示範囲を作る。latitudeDelta・longitudeDelta は、Web版が開いた直後の間引きに使うので、
 * 実際に画面に映る範囲より狭くならないようにする（縦は画面の高さ・緯度での縮みを見込む）
 */
const regionFor = (latitude: number, longitude: number, zoom: number, minLonDelta = 0, minLatDelta = 0): Region => {
  const longitudeDelta = Math.max(longitudeDeltaForZoom(zoom), minLonDelta);
  const cosLat = Math.max(Math.cos((latitude * Math.PI) / 180), 0.01);
  const latitudeDelta = Math.max((longitudeDelta * cosLat * ASSUMED_WINDOW_HEIGHT) / ASSUMED_WINDOW_WIDTH, minLatDelta);
  return { latitude, longitude, latitudeDelta, longitudeDelta, zoom };
};

export const buildRegion = (input: SurveyAreaInput, area: BuiltArea | undefined): Region => {
  if (area) {
    const [w, s, e, n] = area.bbox;
    const latitude = (s + n) / 2;
    // 範囲の周りに少し余白を取り、東西と南北の両方が収まるズームにする（南北の幅は緯度で横幅に換算する）
    const lonSpan = Math.max((e - w) * 1.3, 0.002);
    const latSpan = Math.max((n - s) * 1.3, 0.002);
    const cosLat = Math.max(Math.cos((latitude * Math.PI) / 180), 0.01);
    const needed = Math.max(lonSpan, ((latSpan / cosLat) * ASSUMED_WINDOW_WIDTH) / ASSUMED_VISIBLE_HEIGHT);
    return regionFor(latitude, (w + e) / 2, zoomForLongitudeDelta(needed), lonSpan, latSpan);
  }
  const c = input.center;
  if (!c || !Number.isFinite(c.latitude) || !Number.isFinite(c.longitude) || Math.abs(c.latitude) > 90 || Math.abs(c.longitude) > 180) {
    throw new SurveyInputError('調査範囲（geometry か bbox）か、地図を最初に表示する位置（center）を指定してください');
  }
  return regionFor(c.latitude, c.longitude, Math.min(18, Math.max(1, Math.round(input.zoom ?? 14))));
};

export const areaRecords = (area: BuiltArea, name: string, userId: string, now: number): AreaRecord[] =>
  area.parts.map((part, i) => ({
    id: ulid(),
    userId,
    displayName: null,
    visible: true,
    redraw: false,
    coords: part.coords,
    ...(part.holes.length > 0 ? { holes: Object.fromEntries(part.holes.map((h, j) => [`hole${j}`, h])) } : {}),
    centroid: centroidOf(part.coords),
    field: { 名称: area.parts.length > 1 ? `${name} ${i + 1}` : name, 備考: '' },
    updatedAt: now,
    uploaded: true,
  }));

// ---- 全体 ----

export type BuiltSurvey = {
  name: string;
  abstract: string;
  settings: SurveySettings;
  area: BuiltArea | undefined;
  areaName: string;
  areaLayerId: string | undefined;
  notes: { layer: string; dictionaryWordsOmitted: { field: string; words: number }[] }[];
  mapSources: Map<string, MapSource>;
  customLayerIds: Set<string>;
  warnings: string[];
};

export const buildSurvey = (input: SurveyDraftInput, catalog: SurveyCatalog): BuiltSurvey => {
  const name = input.name.trim();
  if (name === '') throw new SurveyInputError('プロジェクト名（name）を指定してください');
  if (name.length > MAX_NAME) throw new SurveyInputError(`プロジェクト名は${MAX_NAME}文字までです`);
  const abstract = (input.abstract ?? '').trim();
  if (abstract.length > MAX_ABSTRACT) throw new SurveyInputError(`概要は${MAX_ABSTRACT}文字までです`);
  if (input.layers.length === 0) throw new SurveyInputError('野帳のレイヤ（layers）を1つ以上指定してください');
  if (input.layers.length > MAX_LAYERS) throw new SurveyInputError(`レイヤは${MAX_LAYERS}件までです`);

  const notes: BuiltSurvey['notes'] = [];
  const customLayerIds = new Set<string>();
  const layers = input.layers.map((l, i) => {
    let layer: SurveyLayer;
    if (l.preset !== undefined) {
      const preset = catalog.layers.find((p) => p.presetId === l.preset);
      if (!preset) throw new SurveyInputError(`レイヤのプリセット「${l.preset}」はありません（list_survey_presets の layers から選んでください）`);
      if (l.fields !== undefined || l.type !== undefined) {
        throw new SurveyInputError(`プリセット「${preset.presetName}」の項目や種類は変えられません（name と permission だけ指定できます）`);
      }
      const converted = layerFromPreset(preset);
      layer = converted.layer;
      if (converted.note.dictionaryWordsOmitted.length > 0) notes.push({ layer: l.name?.trim() || layer.name, ...converted.note });
      if (l.name !== undefined && l.name.trim() !== '') layer.name = l.name.trim();
      if (l.permission !== undefined) layer.permission = l.permission;
    } else {
      layer = customLayer(l, i);
      customLayerIds.add(layer.id);
    }
    return layer;
  });

  const area = buildArea(input.area);
  const region = buildRegion(input.area, area);
  const areaName = input.area.name?.trim() || AREA_LAYER_NAME;
  const area_ = area ? areaLayer() : undefined;
  const all = [...layers, ...(area_ ? [area_] : []), ...fixedLayers()];
  const names = new Set<string>();
  for (const l of all) {
    if (names.has(l.name)) throw new SurveyInputError(`レイヤ名「${l.name}」が重複しています（「${AREA_LAYER_NAME}」「メモ」「軌跡」は予約済み）`);
    names.add(l.name);
  }
  const mapSources = new Map<string, MapSource>();
  const tileMaps = buildMaps(input.maps, catalog, mapSources);
  const warnings: string[] = [];
  const visibleKeys = tileMaps
    .filter((m) => m.visible)
    .map((m) => mapSources.get(m.id))
    .map((src) => (src === undefined ? '' : src.kind === 'custom' ? 'custom' : src.preset));
  if (!visibleKeys.some((k) => k === 'custom' || BASE_MAP_KEYS.has(k))) {
    warnings.push('背景になる地図（地理院地図・衛星画像・標準地図・地理院写真）が表示されていません。重ねる地図だけでは下地が無いので、std などを足すことを勧めます');
  }
  for (const src of mapSources.values()) {
    if (src.kind === 'custom') warnings.push(`独自の地図は、メンバー全員の端末が ${src.host} へ地図の表示範囲を送って取得します。信頼できる配信元か確かめてください`);
  }
  return {
    name,
    abstract,
    settings: { layers: all, tileMaps, mapType: mapTypeFromTileMaps(tileMaps), mapRegion: region, plugins: {} },
    area,
    areaName,
    areaLayerId: area_?.id,
    notes,
    mapSources,
    customLayerIds,
    warnings,
  };
};

// ---- 一覧と要約（Claudeに見せる形） ----

export const catalogSummary = (catalog: SurveyCatalog) => ({
  maps: [
    ...BUILTIN_MAPS.map((m) => ({ preset: m.id, name: m.name, description: BUILTIN_TEXT[m.id] ?? '' })),
    ...catalog.maps.map((p) => ({ preset: p.presetId, name: p.presetName, description: `出典: ${p.map.attribution}` })),
  ],
  defaultMaps: BUILTIN_MAPS.map((m) => `${m.name}${m.visible ? '' : '（非表示）'}`),
  layers: catalog.layers.map((p) => ({
    preset: p.presetId,
    name: p.presetName,
    type: p.layer.type,
    permission: p.layer.permission,
    fields: p.layer.field.map((f) => ({
      name: f.name,
      format: f.format,
      ...(f.list && f.list.length > 0 ? { choices: f.list.length } : {}),
      ...(f.dictionary && f.dictionary.length > 0 ? { dictionaryWords: f.dictionary.length } : {}),
    })),
  })),
  customFieldFormats: CUSTOM_FIELD_FORMATS,
  permissions: PERMISSION_TEXT,
});

export const surveySummary = (built: BuiltSurvey) => {
  const { settings, area } = built;
  const userLayers = settings.layers.filter((l) => l.id !== 'memo' && l.id !== 'track' && l.id !== built.areaLayerId);
  return {
    name: built.name,
    abstract: built.abstract,
    maps: settings.tileMaps.map((m) => {
      const src = built.mapSources.get(m.id);
      return {
        name: m.name,
        visible: m.visible,
        attribution: m.attribution,
        ...(src?.kind === 'custom' ? { url: src.url } : src ? { preset: src.preset } : {}),
      };
    }),
    layers: userLayers.map((l) => ({
      name: l.name,
      type: l.type,
      permission: `${l.permission}（${PERMISSION_TEXT[l.permission]}）`,
      fields: l.field.map((f) => {
        const list = f.list ?? [];
        if (list.length === 0) return `${f.name}: ${f.format}`;
        // 独自のレイヤの選択肢はClaudeが作ったものなので、中身を見て確かめられるようにする
        if (!built.customLayerIds.has(l.id)) return `${f.name}: ${f.format}（選択肢${list.length}）`;
        const shown = list.slice(0, 30).map((c) => c.value).join('／');
        return `${f.name}: ${f.format}（${shown}${list.length > 30 ? ` ほか${list.length - 30}件` : ''}）`;
      }),
    })),
    surveyArea: area
      ? {
          layer: `${AREA_LAYER_NAME}（COMMON: ${PERMISSION_TEXT.COMMON}）`,
          name: built.areaName,
          parts: area.parts.length,
          vertices: area.vertices,
          areaHa: Math.round(area.areaM2 / 100) / 100,
          bbox: area.bbox,
        }
      : null,
    initialView: {
      latitude: Math.round(settings.mapRegion.latitude * 1e6) / 1e6,
      longitude: Math.round(settings.mapRegion.longitude * 1e6) / 1e6,
      zoom: settings.mapRegion.zoom,
    },
    alsoAdded: ['メモ（地図への書き込み）', '軌跡（GPSの記録）'],
  };
};
