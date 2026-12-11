/**
 * useGeoFile のシェープファイル取り込み（Web版のみ）。GDALでの変換はモックし、取り込みの経路と通知を確かめる
 */
jest.mock('firebase/auth', () => ({ getAuth: jest.fn(() => ({})) }));
jest.mock('firebase/firestore', () => ({ getFirestore: jest.fn(() => ({})) }));
jest.mock('firebase/storage', () => ({ getStorage: jest.fn(() => ({})) }));
jest.mock('firebase/app-check', () => ({
  initializeAppCheck: jest.fn(),
  ReCaptchaEnterpriseProvider: jest.fn(),
}));
jest.mock('firebase/app', () => ({ getApp: jest.fn(() => ({})), initializeApp: jest.fn(() => ({})) }));
jest.mock('firebase/functions', () => ({ getFunctions: jest.fn(() => ({})), httpsCallable: jest.fn() }));
jest.mock('../../lib/firebase/firebase', () => ({
  auth: {},
  db: {},
  storage: {},
  firestore: {},
  functions: {},
  initialize: jest.fn(),
}));
jest.mock('../../lib/firebase/storage', () => ({ uploadPhoto: jest.fn(), downloadFile: jest.fn(), deletePhoto: jest.fn() }));

jest.mock('../../components/molecules/AlertAsync', () => ({
  ConfirmAsync: jest.fn(),
  DuplicateLayerConfirmAsync: jest.fn(),
}));

const mockConvert = jest.fn();
jest.mock('../../utils/Shapefile', () => ({
  isShapefileImportSupported: true,
  convertShapefileToGeoJson: (parts: unknown) => mockConvert(parts),
}));

import { renderHook, act } from '@testing-library/react-hooks';
import JSZip from 'jszip';
import { Buffer } from 'buffer';
import { useGeoFile } from '../useGeoFile';
import { RecordType, UserType } from '../../types';
import { t } from '../../i18n/config';

let mockDispatch = jest.fn();
let mockSelector = jest.fn();

jest.mock('react-redux', () => ({
  useDispatch: () => mockDispatch,
  useSelector: () => mockSelector(),
}));

jest.mock('expo-file-system/legacy', () => ({
  readAsStringAsync: jest.fn(() => Promise.resolve('')),
}));

const { Platform } = require('react-native');

const user: UserType = { uid: '0', email: 'a@example.com', displayName: 'tester', photoURL: '' };

const toDataUri = (bytes: Uint8Array | string) =>
  `data:application/octet-stream;base64,${Buffer.from(bytes as Uint8Array).toString('base64')}`;

const pointGeoJson = (coordinates: number[][]) => ({
  type: 'FeatureCollection',
  features: coordinates.map((position, i) => ({
    type: 'Feature',
    properties: { name: `p${i}` },
    geometry: { type: 'Point', coordinates: position },
  })),
});

const addedRecords = (): RecordType[] =>
  mockDispatch.mock.calls
    .map((call) => call[0])
    .filter((action) => action.type === 'dataSet/addDataAction')
    .flatMap((action) => action.payload.flatMap((p: { data: RecordType[] }) => p.data));

const addedLayerNames = (): string[] =>
  mockDispatch.mock.calls
    .map((call) => call[0])
    .filter((action) => action.type === 'layers/addLayerAction')
    .map((action) => action.payload.name);

const originalFetch = global.fetch;

describe('useGeoFile シェープファイルの取り込み', () => {
  beforeEach(() => {
    Platform.OS = 'web';
    mockDispatch = jest.fn();
    // projectId, user, layers の順に参照される
    mockSelector = jest.fn().mockReturnValueOnce('0').mockReturnValueOnce(user).mockReturnValueOnce([]);
    mockConvert.mockReset();
    // data URI を読む。jestの実行環境のfetchに頼らない
    global.fetch = jest.fn(async (uri: string) => ({
      arrayBuffer: async () => {
        const bytes = Buffer.from(uri.split(',').pop() ?? '', 'base64');
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      },
    })) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  test('1組のファイルをまとめて変換に渡し、.shp の名前のレイヤとして取り込む', async () => {
    mockConvert.mockResolvedValue({ geojson: pointGeoJson([[139.7, 35.6]]), hasPrj: true });
    const { result } = renderHook(() => useGeoFile());
    let ret: { isOK: boolean; message: string } | undefined;
    await act(async () => {
      ret = await result.current.importShapefile([
        { uri: toDataUri('DBF'), name: 'road.dbf' },
        { uri: toDataUri('SHP'), name: 'road.shp' },
        { uri: toDataUri('PRJ'), name: 'road.prj' },
      ]);
    });
    expect(ret).toEqual({ isOK: true, message: t('hooks.message.receiveFile') });
    const parts = mockConvert.mock.calls[0][0];
    expect(Object.keys(parts).sort()).toEqual(['dbf', 'prj', 'shp']);
    expect(Buffer.from(parts.shp).toString()).toBe('SHP');
    expect(Buffer.from(parts.dbf).toString()).toBe('DBF');
    expect(addedLayerNames()).toEqual(['road.shp']);
    expect(addedRecords()).toHaveLength(1);
  });

  test('.shp 単体は importGeoFile でも取り込める', async () => {
    mockConvert.mockResolvedValue({ geojson: pointGeoJson([[139.7, 35.6]]), hasPrj: false });
    const { result } = renderHook(() => useGeoFile());
    let ret: { isOK: boolean; message: string } | undefined;
    await act(async () => {
      ret = await result.current.importGeoFile(toDataUri('SHP'), 'road.shp');
    });
    expect(ret?.isOK).toBe(true);
    expect(Object.keys(mockConvert.mock.calls[0][0])).toEqual(['shp']);
  });

  test('.prj が無く座標が緯度経度の範囲外なら、座標系が分からないと伝える', async () => {
    mockConvert.mockResolvedValue({ geojson: pointGeoJson([[-12345.6, -34567.8]]), hasPrj: false });
    const { result } = renderHook(() => useGeoFile());
    let ret: { isOK: boolean; message: string } | undefined;
    await act(async () => {
      ret = await result.current.importShapefile([{ uri: toDataUri('SHP'), name: 'road.shp' }]);
    });
    expect(ret?.isOK).toBe(false);
    expect(ret?.message).toContain(t('hooks.message.noImportableData'));
    expect(ret?.message).toContain(t('hooks.message.shapefileNoPrj'));
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  test('変換に失敗したら失敗として返す', async () => {
    mockConvert.mockRejectedValue(new Error('gdal error'));
    const { result } = renderHook(() => useGeoFile());
    let ret: { isOK: boolean; message: string } | undefined;
    await act(async () => {
      ret = await result.current.importShapefile([{ uri: toDataUri('SHP'), name: 'road.shp' }]);
    });
    expect(ret?.isOK).toBe(false);
    expect(ret?.message).toContain('gdal error');
  });

  test('.shp が無い組は受け付けない', async () => {
    const { result } = renderHook(() => useGeoFile());
    let ret: { isOK: boolean; message: string } | undefined;
    await act(async () => {
      ret = await result.current.importShapefile([{ uri: toDataUri('DBF'), name: 'road.dbf' }]);
    });
    expect(ret?.isOK).toBe(false);
    expect(mockConvert).not.toHaveBeenCalled();
  });

  test('ZIP内のシェープファイルを組ごとに取り込み、macOSの付加ファイルは無視する', async () => {
    mockConvert.mockImplementation(async () => ({ geojson: pointGeoJson([[139.7, 35.6]]), hasPrj: true }));
    const zip = new JSZip();
    zip.file('data/road.shp', 'SHP1');
    zip.file('data/road.dbf', 'DBF1');
    zip.file('data/river.SHP', 'SHP2');
    zip.file('__MACOSX/data/._road.shp', 'meta');
    const uri = toDataUri(await zip.generateAsync({ type: 'uint8array' }));

    const { result } = renderHook(() => useGeoFile());
    let ret: { isOK: boolean; message: string } | undefined;
    await act(async () => {
      ret = await result.current.importGeoFile(uri, 'data.zip');
    });
    expect(ret).toEqual({ isOK: true, message: t('hooks.message.receiveFile') });
    expect(mockConvert).toHaveBeenCalledTimes(2);
    expect(addedLayerNames().sort()).toEqual(['river.SHP', 'road.shp']);
    const roadParts = mockConvert.mock.calls.map((call) => call[0]).find((parts) => parts.dbf !== undefined);
    expect(Buffer.from(roadParts.shp).toString()).toBe('SHP1');
    expect(Buffer.from(roadParts.dbf).toString()).toBe('DBF1');
  });
});
