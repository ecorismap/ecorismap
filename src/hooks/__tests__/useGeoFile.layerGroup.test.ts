/**
 * グループを中身ごと書き出したZIPの往復（generateExportLayerGroupData → importGeoFile）
 */
jest.mock('firebase/auth', () => ({ getAuth: jest.fn(() => ({})) }));
jest.mock('firebase/firestore', () => ({ getFirestore: jest.fn(() => ({})) }));
jest.mock('firebase/storage', () => ({ getStorage: jest.fn(() => ({})) }));
jest.mock('firebase/app-check', () => ({ initializeAppCheck: jest.fn(), ReCaptchaEnterpriseProvider: jest.fn() }));
jest.mock('firebase/app', () => ({ getApp: jest.fn(() => ({})), initializeApp: jest.fn(() => ({})) }));
jest.mock('firebase/functions', () => ({ getFunctions: jest.fn(() => ({})), httpsCallable: jest.fn() }));
jest.mock('../../lib/firebase/firebase', () => ({ auth: {}, db: {}, storage: {}, firestore: {}, functions: {} }));
jest.mock('../../lib/firebase/storage', () => ({ uploadPhoto: jest.fn(), downloadFile: jest.fn(), deletePhoto: jest.fn() }));
jest.mock('../../components/molecules/AlertAsync', () => ({ ConfirmAsync: jest.fn(), DuplicateLayerConfirmAsync: jest.fn() }));
jest.mock('expo-image-manipulator', () => ({
  manipulateAsync: jest.fn(async () => ({ uri: 'blob:thumb', width: 1, height: 1, base64: 'abc' })),
  SaveFormat: { JPEG: 'jpeg' },
}));
let mockZip: unknown;
jest.mock('../../utils/Zip', () => ({ unzipFromUri: jest.fn(async () => mockZip) }));
jest.mock('../../utils/SQLite', () => ({
  importDictionary: jest.fn(async () => undefined),
  exportDatabase: jest.fn(async (layerId: string) => `sqlite-of-${layerId}`),
}));
jest.mock('../../utils/dictionaryFetchMark', () => ({ clearDictionaryFetchMarks: jest.fn(async () => undefined) }));

const mockDispatch = jest.fn();
let mockState: { settings: object; user: object; layers: unknown[] };
jest.mock('react-redux', () => ({
  useDispatch: () => mockDispatch,
  useSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));

import JSZip from 'jszip';
import { act, renderHook } from '@testing-library/react-hooks';
import { useGeoFile } from '../useGeoFile';
import { DuplicateLayerConfirmAsync } from '../../components/molecules/AlertAsync';
import { importDictionary } from '../../utils/SQLite';
import { TEMPLATE_LAYER } from '../../modules/layers';
import { FieldType, LayerType, RecordType } from '../../types';

const { Platform, Image } = require('react-native');

const layerOf = (id: string, name: string, type: LayerType['type'], field: unknown[]): LayerType => ({
  ...TEMPLATE_LAYER,
  id,
  name,
  type,
  permission: 'PRIVATE',
  groupId: 'GROUP',
  expanded: false,
  field: field as FieldType[],
});
const recordOf = (id: string, coords: unknown, field: object) =>
  ({ id, userId: undefined, displayName: null, visible: true, redraw: false, coords, field } as unknown as RecordType);
const item = (value: string) => ({ value, isOther: false, customFieldValue: '' });
const photo = (id: string, uri: string) => [{ id, name: 'same.jpg', uri, url: null, key: null, width: 1, height: 1, thumbnail: null }];

const group = { ...layerOf('GROUP', '調査A', 'LAYERGROUP', []), groupId: undefined };
// 名前の順と一覧の順が逆になるようにしておく
const parent = layerOf('PARENT', 'Z地点', 'POINT', [
  { id: 'P1', name: '名称', format: 'STRING' },
  { id: 'P2', name: '写真', format: 'PHOTO' },
  { id: 'P3', name: '記録', format: 'REFERENCE', list: [item('CHILD'), item('親'), item('_id')] },
  { id: 'P4', name: '外部', format: 'REFERENCE', list: [item('OUTSIDE'), item('親'), item('_id')] },
]);
const child = layerOf('CHILD', 'A記録', 'NONE', [
  { id: 'C1', name: '親', format: 'STRING' },
  { id: 'C2', name: '写真', format: 'PHOTO' },
  { id: 'C3', name: '種名', format: 'STRING_DICTIONARY' },
]);
const line = layerOf('LINE', 'メモ', 'LINE', [{ id: 'L1', name: '名称', format: 'STRING' }]);
const children = [parent, child, line];
const xy = (longitude: number) => ({ latitude: 35, longitude });
const records: Record<string, RecordType[]> = {
  PARENT: [recordOf('R1', xy(139), { 名称: '地点1', 写真: photo('PH1', 'uri-parent'), 記録: 'R1', 外部: '' })],
  CHILD: [recordOf('R2', undefined, { 親: 'R1', 写真: photo('PH2', 'uri-child'), 種名: 'ブナ' })],
  LINE: [
    recordOf('R3', [xy(139), xy(140)], { 名称: '線', _group: '' }),
    recordOf('R4', [xy(139), xy(141)], { 名称: '子の線', _group: 'R3' }),
  ],
};

const exportZip = async (withData: boolean, prefix = '') => {
  const { result } = renderHook(() => useGeoFile());
  const files = await result.current.generateExportLayerGroupData(
    group,
    children,
    '調査A_日時',
    withData ? (id) => records[id] : undefined
  );
  const zip = new JSZip();
  // ZIP内の順番に頼っていないことを確かめるため、逆順に入れる
  for (const f of [...files].reverse()) {
    const photoId = (f as { photoId?: string }).photoId;
    zip.file(`${prefix}${f.folder === '' ? '' : `${f.folder}/`}${photoId ? `${photoId}/` : ''}${f.name}`, f.data);
  }
  return zip;
};

const importZip = async (zip: JSZip) => {
  mockZip = zip;
  const { result } = renderHook(() => useGeoFile());
  let ret: { isOK: boolean; message: string } | undefined;
  await act(async () => {
    ret = await result.current.importGeoFile('uri', 'group.zip');
  });
  const actions = mockDispatch.mock.calls.map(([action]) => action);
  return {
    ret,
    layers: actions.filter((a) => a.type === 'layers/addLayerAction').map((a) => a.payload as LayerType),
    data: actions
      .filter((a) => a.type === 'dataSet/addDataAction')
      .flatMap((a) => a.payload as { layerId: string; data: RecordType[] }[]),
  };
};

describe('グループの書き出しと取り込み', () => {
  const blobTexts: Blob[] = [];
  const originalCreate = URL.createObjectURL;
  beforeEach(() => {
    Platform.OS = 'web';
    mockDispatch.mockClear();
    (importDictionary as jest.Mock).mockClear();
    mockState = { settings: { projectId: undefined }, user: { uid: undefined, displayName: null }, layers: [] };
    blobTexts.length = 0;
    URL.createObjectURL = jest.fn((b: Blob) => `blob:${blobTexts.push(b)}`) as typeof URL.createObjectURL;
    jest
      .spyOn(Image, 'getSize')
      .mockImplementation((...args: unknown[]) => (args[1] as (w: number, h: number) => void)(4, 3));
  });
  afterEach(() => {
    URL.createObjectURL = originalCreate;
  });

  it('グループと中のレイヤが、並び順のまま新しいidで追加される', async () => {
    const { ret, layers } = await importZip(await exportZip(true));
    expect(ret?.isOK).toBe(true);
    expect(layers.map((l) => l.name)).toEqual(['調査A', 'Z地点', 'A記録', 'メモ']);
    expect(layers[0]).toMatchObject({ type: 'LAYERGROUP', expanded: true, groupId: undefined });
    expect(layers.slice(1).every((l) => l.groupId === layers[0].id && l.expanded === true)).toBe(true);
    expect(layers.some((l) => ['GROUP', 'PARENT', 'CHILD', 'LINE'].includes(l.id))).toBe(false);
  });

  it('データ・写真・辞書が戻り、同じ名前の写真をレイヤ間で取り違えない', async () => {
    const { layers, data } = await importZip(await exportZip(true));
    expect(data.map((d) => d.layerId)).toEqual(layers.slice(1).map((l) => l.id));
    expect(data[0].data[0].field['名称']).toBe('地点1');
    // 位置情報なしのレイヤも、写真とidが戻る
    expect(data[1].data[0]).toMatchObject({ id: 'R2', coords: undefined });
    expect(data[1].data[0].field['種名']).toBe('ブナ');
    expect(data[0].data[0].field['写真']).toHaveLength(1);
    expect(data[1].data[0].field['写真']).toHaveLength(1);
    // blobの大きさ（uri-parent=10文字、uri-child=9文字）で、どちらのレイヤの写真かを見分ける
    expect(blobTexts.map((b) => b.size)).toEqual([10, 9]);
    expect(importDictionary).toHaveBeenCalledTimes(1);
    expect((importDictionary as jest.Mock).mock.calls[0][1]).toEqual({ CHILD: layers[2].id });
  });

  it('グループ内の参照は新しいレイヤを指し、グループ外の参照は変えない', async () => {
    const { layers } = await importZip(await exportZip(true));
    expect(layers[1].field[2].list?.[0].value).toBe(layers[2].id);
    expect(layers[1].field[3].list?.[0].value).toBe('OUTSIDE');
  });

  it('元のレイヤが手元に残っていれば、確認を出さずにレコードidを振り直し、参照と親子を保つ', async () => {
    mockState.layers = [line];
    const { data } = await importZip(await exportZip(true));
    expect(DuplicateLayerConfirmAsync).not.toHaveBeenCalled();
    const parentRecord = data[0].data[0];
    expect(parentRecord.id).not.toBe('R1');
    expect(parentRecord.field['記録']).toBe(parentRecord.id);
    expect(data[1].data[0].field['親']).toBe(parentRecord.id);
    expect(data[2].data[0].id).not.toBe('R3');
    expect(data[2].data[1].field._group).toBe(data[2].data[0].id);
  });

  it('設定のみなら、レイヤと辞書だけが入りデータは入らない', async () => {
    const zip = await exportZip(false);
    expect(Object.keys(zip.files).filter((f) => /\.(geojson|csv|jpg)$/.test(f))).toEqual([]);
    const { ret, layers, data } = await importZip(zip);
    expect(ret?.isOK).toBe(true);
    expect(layers).toHaveLength(4);
    expect(data).toEqual([]);
    expect(importDictionary).toHaveBeenCalledTimes(1);
  });

  it('解凍して圧縮し直し、全体が1つのフォルダに入ったZIPも読める', async () => {
    const { layers } = await importZip(await exportZip(true, 'group_調査A/'));
    expect(layers.map((l) => l.name)).toEqual(['調査A', 'Z地点', 'A記録', 'メモ']);
  });

  it('途中のレイヤが壊れていたら、何も追加しない', async () => {
    const zip = await exportZip(true);
    zip.file('03_メモ/メモ.geojson', '{"type":');
    const { ret, layers, data } = await importZip(zip);
    expect(ret?.isOK).toBe(false);
    expect(layers).toEqual([]);
    expect(data).toEqual([]);
    expect(importDictionary).not.toHaveBeenCalled();
  });

  it('グループだけの従来のZIPは、これまでどおりグループだけを追加する', async () => {
    const zip = new JSZip();
    zip.file('調査A.json', JSON.stringify(group));
    const { layers } = await importZip(zip);
    expect(layers.map((l) => l.name)).toEqual(['調査A']);
  });
});
