/**
 * 同期監査（docs/SYNC_AUDIT_2026-11.md）の M11・L12 の回帰テスト（設定の保存と辞書）。
 * - M11: 辞書は版付きのパスへ書き、設定の書き込みに成功してから古い版を消す。手元に辞書表が無いレイヤは上げない。
 *        辞書を取得できなければ利用者に知らせる
 * - L12: 設定から消えたレイヤのクラウドのデータを、設定の書き込みに成功してから片付ける（利用者の削除と確かめられたときだけ）
 */
jest.mock('@react-native-firebase/auth', () => ({
  __esModule: true,
  getAuth: jest.fn(() => ({ currentUser: { uid: 'test-user' } })),
  default: {},
}));
jest.mock('@react-native-firebase/app', () => ({ __esModule: true, getApp: jest.fn().mockReturnValue({}) }));
jest.mock('@react-native-firebase/functions', () => ({ __esModule: true, getFunctions: jest.fn().mockReturnValue({}) }));
jest.mock('@react-native-firebase/app-check', () => ({
  __esModule: true,
  default: jest.fn(),
  initializeAppCheck: jest.fn(),
  getToken: jest.fn(),
  getAppCheck: jest.fn().mockReturnValue({ activate: jest.fn(), setTokenAutoRefreshEnabled: jest.fn() }),
  ReactNativeFirebaseAppCheckProvider: jest.fn(() => ({ configure: jest.fn() })),
}));
jest.mock('@react-native-firebase/firestore', () => ({ __esModule: true, getFirestore: jest.fn().mockReturnValue({}) }));
jest.mock('@react-native-firebase/storage', () => ({ __esModule: true, getStorage: jest.fn().mockReturnValue({}) }));
jest.mock('i18next', () => ({
  __esModule: true,
  default: { use: jest.fn().mockReturnThis(), init: jest.fn().mockReturnThis(), language: 'ja' },
}));
jest.mock('../../i18n/config', () => ({ t: jest.fn((key: string) => key) }));
jest.mock('../../modules/tileMaps', () => ({
  createTileMapsInitialState: jest.fn(() => []),
  tileMapsInitialState: [],
  setTileMapsAction: jest.fn((payload: unknown) => ({ type: 'tileMaps/setTileMapsAction', payload })),
}));
jest.mock('../../utils/SQLite', () => ({
  exportDatabase: jest.fn(async () => 'file:///tmp/dict.sqlite'),
  hasDictionaryTables: jest.fn(async () => true),
  importDictionary: jest.fn(async () => undefined),
}));
jest.mock('../../utils/projectBackup', () => ({ saveProjectBackup: jest.fn() }));
jest.mock('../../utils/tileSourceCleanup', () => ({ discardStaleTileSources: jest.fn() }));

import React from 'react';
import { renderHook, act } from '@testing-library/react-hooks';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { useRepository } from '../useRepository';
import * as projectStore from '../../lib/firebase/firestore';
import * as projectStorage from '../../lib/firebase/storage';
import * as AlertAsyncModule from '../../components/molecules/AlertAsync';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { clearDictionaryFetchMarks } from '../../utils/dictionaryFetchMark';
import { exportDatabase, hasDictionaryTables, importDictionary } from '../../utils/SQLite';
import type { LayerType, ProjectSettingsType, TileMapType } from '../../types';
import { discardStaleTileSources } from '../../utils/tileSourceCleanup';

const mockedHasDictionaryTables = hasDictionaryTables as jest.Mock;
const mockedExportDatabase = exportDatabase as jest.Mock;
const mockedImportDictionary = importDictionary as jest.Mock;

const project = { id: 'proj1' } as never;
const dictField = { id: 'f1', name: 'species', format: 'STRING_DICTIONARY', list: [], defaultValue: '' };
const layer = (id: string, extra: Partial<LayerType> = {}): LayerType =>
  ({ id, name: id.toUpperCase(), type: 'POINT', permission: 'PRIVATE', field: [], ...extra } as unknown as LayerType);
const settingsOf = (layers: LayerType[]): ProjectSettingsType =>
  ({ layers, tileMaps: [], mapType: 'none', mapRegion: {}, plugins: {}, updatedAt: 'x' } as unknown as ProjectSettingsType);

const makeStore = (layers: LayerType[]) => {
  const initialState = {
    user: { uid: 'test-user', email: 'a@b.c', displayName: 'U' },
    dataSet: [],
    layers,
    settings: { isSettingProject: true, updatedAt: '2026-11-22T00:00:00.000Z', mapRegion: {}, mapType: 'none', plugins: {} },
    tileMaps: [],
    dataSync: {},
    projects: [],
  };
  const store = configureStore({
    reducer: {
      user: (state = initialState.user) => state,
      dataSet: (state = initialState.dataSet) => state,
      layers: (state = initialState.layers) => state,
      settings: (state = initialState.settings) => state,
      tileMaps: (state = initialState.tileMaps) => state,
      dataSync: (state = initialState.dataSync) => state,
      projects: (state = initialState.projects) => state,
    } as never,
    preloadedState: initialState as never,
  });
  store.dispatch = jest.fn() as never;
  return store;
};
const renderWithStore = (store: ReturnType<typeof makeStore>) =>
  renderHook(() => useRepository(), {
    wrapper: (props: { children?: React.ReactNode }) => <Provider store={store}>{props.children}</Provider>,
  });

/** 呼ばれた順の記録（設定の書き込みと、辞書・データの削除の前後を確かめる） */
const calls: string[] = [];
let uploadSettingsSpy: jest.SpyInstance;
let alertSpy: jest.SpyInstance;

const setup = (opts: { cloudLayers: LayerType[]; localLayers: LayerType[]; settingsOK?: boolean; current?: boolean }) => {
  jest.spyOn(projectStore, 'downloadProjectSettings').mockResolvedValue({
    isOK: true,
    message: '',
    data: settingsOf(opts.cloudLayers),
  });
  jest.spyOn(projectStore, 'isSettingsUpdatedAtCurrent').mockResolvedValue(opts.current ?? true);
  uploadSettingsSpy = jest.spyOn(projectStore, 'uploadProjectSettings').mockImplementation(async () => {
    calls.push('settings');
    return opts.settingsOK === false
      ? { isOK: false, message: 'failSettings', timestamp: undefined }
      : { isOK: true, message: '', timestamp: new Date(1000) };
  });
  jest.spyOn(projectStore, 'updateLayerDataPermission').mockResolvedValue({ isOK: true, message: '' } as never);
  jest.spyOn(projectStore, 'deleteData').mockImplementation(async (_p, layerId) => {
    calls.push(`deleteData:${layerId}`);
    return { isOK: true, message: '' };
  });
  jest.spyOn(projectStorage, 'deleteProjectPDF').mockResolvedValue(undefined as never);
  jest.spyOn(projectStorage, 'deleteProjectStyle').mockResolvedValue(undefined as never);
  jest.spyOn(projectStorage, 'uploadDictionary').mockImplementation(async (_p, layerId, _d, version) => {
    calls.push(`uploadDictionary:${layerId}:${version}`);
    return { isOK: true, message: '', key: 'NEWKEY', encdata: 'ENC' as unknown as Blob };
  });
  jest.spyOn(projectStorage, 'uploadDictionaryLegacyCopy').mockImplementation(async (_p, layerId) => {
    calls.push(`legacyCopy:${layerId}`);
    return { isOK: true, message: '' };
  });
  jest.spyOn(projectStorage, 'deleteDictionaryFile').mockImplementation(async (_p, layerId, version) => {
    calls.push(`deleteDictionaryFile:${layerId}:${version}`);
    return { isOK: true, message: '' };
  });
  jest.spyOn(projectStorage, 'deleteLayerPhotos').mockImplementation(async (_p, layerId) => {
    calls.push(`deleteLayerPhotos:${layerId}`);
    return { isOK: true, message: '' };
  });
  jest.spyOn(projectStorage, 'deleteLayerDictionaries').mockImplementation(async (_p, layerId) => {
    calls.push(`deleteLayerDictionaries:${layerId}`);
    return { isOK: true, message: '' };
  });
  return renderWithStore(makeStore(opts.localLayers));
};

const savedLayers = (): LayerType[] => (uploadSettingsSpy.mock.calls[0][2] as ProjectSettingsType).layers;

beforeEach(async () => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  await AsyncStorage.clear();
  calls.length = 0;
  mockedHasDictionaryTables.mockResolvedValue(true);
  mockedExportDatabase.mockResolvedValue('file:///tmp/dict.sqlite');
  alertSpy = jest.spyOn(AlertAsyncModule, 'AlertAsync').mockResolvedValue(undefined as never);
});

describe('M11: 辞書を版付きのパスへ書き、設定の書き込みに成功してから古い版を消す', () => {
  const cloudDictLayer = layer('d1', { field: [dictField], dictionaryKey: 'OLDKEY', dictionaryVersion: 'v-old' } as never);
  const localDictLayer = layer('d1', { field: [dictField], dictionaryKey: 'OLDKEY', dictionaryVersion: 'v-old' } as never);

  test('新しい版の鍵と版を設定に書き、成功したあとで旧形式へ写して古い版を消す', async () => {
    const { result } = setup({ cloudLayers: [cloudDictLayer], localLayers: [localDictLayer] });
    let res: { isOK: boolean } | undefined;
    await act(async () => {
      res = await result.current.uploadProjectSettings(project);
    });
    expect(res?.isOK).toBe(true);
    const saved = savedLayers()[0];
    expect(saved.dictionaryKey).toBe('NEWKEY');
    expect(saved.dictionaryVersion).toEqual(expect.any(String));
    expect(saved.dictionaryVersion).not.toBe('v-old');
    expect(calls).toEqual([
      `uploadDictionary:d1:${saved.dictionaryVersion}`,
      'settings',
      'legacyCopy:d1',
      'deleteDictionaryFile:d1:v-old',
    ]);
  });

  test('設定の書き込みに失敗したら、古い版を消さず旧形式へも写さない（設定が指す辞書と鍵の組を壊さない）', async () => {
    const { result } = setup({ cloudLayers: [cloudDictLayer], localLayers: [localDictLayer], settingsOK: false });
    let res: { isOK: boolean; message: string } | undefined;
    await act(async () => {
      res = await result.current.uploadProjectSettings(project);
    });
    expect(res).toEqual({ isOK: false, message: 'failSettings' });
    expect(calls.filter((c) => c.startsWith('legacyCopy') || c.startsWith('deleteDictionaryFile'))).toEqual([]);
  });

  test('旧形式（版の無い）設定から保存したときは、旧形式のファイルを消さずに上書きの写しだけ作る', async () => {
    const legacyLayer = layer('d1', { field: [dictField], dictionaryKey: 'OLDKEY' } as never);
    const { result } = setup({ cloudLayers: [legacyLayer], localLayers: [legacyLayer] });
    await act(async () => {
      await result.current.uploadProjectSettings(project);
    });
    expect(calls.filter((c) => c.startsWith('deleteDictionaryFile'))).toEqual([]);
    expect(calls).toContain('legacyCopy:d1');
  });

  test('手元に辞書表が無いレイヤは上げず、クラウドの設定にある鍵と版を保つ', async () => {
    mockedHasDictionaryTables.mockResolvedValue(false);
    // 手元のレイヤは鍵を持っていない（例: 開く途中で辞書を取得できなかった）
    const localWithoutKey = layer('d1', { field: [dictField] } as never);
    const { result } = setup({ cloudLayers: [cloudDictLayer], localLayers: [localWithoutKey] });
    await act(async () => {
      await result.current.uploadProjectSettings(project);
    });
    expect(projectStorage.uploadDictionary).not.toHaveBeenCalled();
    expect(mockedExportDatabase).not.toHaveBeenCalled();
    expect(savedLayers()[0]).toMatchObject({ dictionaryKey: 'OLDKEY', dictionaryVersion: 'v-old' });
    expect(calls.filter((c) => c.startsWith('deleteDictionaryFile') || c.startsWith('legacyCopy'))).toEqual([]);
  });

  test('辞書の書き出しが例外になっても保存を止めず、クラウドの鍵と版を保つ', async () => {
    mockedExportDatabase.mockRejectedValue(new Error('export failed'));
    const { result } = setup({ cloudLayers: [cloudDictLayer], localLayers: [localDictLayer] });
    let res: { isOK: boolean } | undefined;
    await act(async () => {
      res = await result.current.uploadProjectSettings(project);
    });
    expect(res?.isOK).toBe(true);
    expect(alertSpy).toHaveBeenCalledWith('hooks.message.failUploadDictionary');
    expect(savedLayers()[0]).toMatchObject({ dictionaryKey: 'OLDKEY', dictionaryVersion: 'v-old' });
  });

  test('辞書のアップロードに失敗したら、クラウドの鍵と版を保つ', async () => {
    const { result } = setup({ cloudLayers: [cloudDictLayer], localLayers: [localDictLayer] });
    (projectStorage.uploadDictionary as unknown as jest.SpyInstance).mockResolvedValue({
      isOK: false,
      message: 'failUpload',
      key: undefined,
      encdata: undefined,
    });
    await act(async () => {
      await result.current.uploadProjectSettings(project);
    });
    expect(alertSpy).toHaveBeenCalledWith('failUpload');
    expect(savedLayers()[0]).toMatchObject({ dictionaryKey: 'OLDKEY', dictionaryVersion: 'v-old' });
    expect(calls.filter((c) => c.startsWith('deleteDictionaryFile'))).toEqual([]);
  });

  test('辞書を取得できなかったレイヤを利用者に知らせ、版を渡して読む', async () => {
    jest.spyOn(projectStore, 'downloadProjectSettings').mockResolvedValue({
      isOK: true,
      message: '',
      data: settingsOf([cloudDictLayer, layer('d2', { field: [dictField], dictionaryKey: 'K2' } as never)]),
    });
    const downloadSpy = jest
      .spyOn(projectStorage, 'downloadDictionary')
      .mockImplementation(async (_p, layerId) =>
        layerId === 'd1' ? { isOK: false, message: 'x' } : { isOK: true, message: '', data: '' }
      );
    const { result } = renderWithStore(makeStore([]));
    await act(async () => {
      await result.current.downloadProjectSettings(project);
    });
    expect(downloadSpy).toHaveBeenCalledWith('proj1', 'd1', 'OLDKEY', 'v-old');
    expect(downloadSpy).toHaveBeenCalledWith('proj1', 'd2', 'K2', undefined);
    expect(mockedImportDictionary).toHaveBeenCalledTimes(1);
    expect(alertSpy).toHaveBeenCalledWith('hooks.message.failDownloadDictionaries');
  });

  describe('同じ内容の辞書は取り直さない', () => {
    const settingsWith = (overrides: object) =>
      jest.spyOn(projectStore, 'downloadProjectSettings').mockResolvedValue({
        isOK: true,
        message: '',
        data: settingsOf([layer('d1', { field: [dictField], dictionaryKey: 'OLDKEY', dictionaryVersion: 'v-old', ...overrides } as never)]),
      });
    const open = async () => {
      const { result } = renderWithStore(makeStore([]));
      await act(async () => {
        await result.current.downloadProjectSettings(project);
      });
    };
    let downloadSpy: jest.SpyInstance;
    beforeEach(async () => {
      await AsyncStorage.clear();
      downloadSpy = jest.spyOn(projectStorage, 'downloadDictionary').mockResolvedValue({ isOK: true, message: '', data: '' });
    });

    test('鍵と版が同じで表が手元にあれば、2回目は取り直さない', async () => {
      settingsWith({});
      await open();
      await open();
      expect(downloadSpy).toHaveBeenCalledTimes(1);
      expect(mockedImportDictionary).toHaveBeenCalledTimes(1);
      expect(alertSpy).not.toHaveBeenCalled();
    });

    test('版が同じでも鍵が変わっていれば取り直す（更新前のアプリで保存された辞書）', async () => {
      settingsWith({});
      await open();
      settingsWith({ dictionaryKey: 'NEWKEY' });
      await open();
      expect(downloadSpy).toHaveBeenCalledTimes(2);
      expect(downloadSpy).toHaveBeenLastCalledWith('proj1', 'd1', 'NEWKEY', 'v-old');
    });

    test('版が変わっていれば取り直す', async () => {
      settingsWith({});
      await open();
      settingsWith({ dictionaryKey: 'NEWKEY', dictionaryVersion: 'v-new' });
      await open();
      expect(downloadSpy).toHaveBeenCalledTimes(2);
    });

    test('表が手元に無ければ取り直す（データを初期化したあとなど）', async () => {
      settingsWith({});
      await open();
      mockedHasDictionaryTables.mockResolvedValue(false);
      await open();
      expect(downloadSpy).toHaveBeenCalledTimes(2);
    });

    test('手元の辞書を書き換えて印が消えていれば取り直す', async () => {
      settingsWith({});
      await open();
      await clearDictionaryFetchMarks('d1');
      await open();
      expect(downloadSpy).toHaveBeenCalledTimes(2);
    });

    test('取り込みに失敗したら取得済みにせず、次も取り直す', async () => {
      settingsWith({});
      mockedImportDictionary.mockRejectedValueOnce(new Error('broken'));
      jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      await open();
      expect(alertSpy).toHaveBeenCalledWith('hooks.message.failDownloadDictionaries');
      await open();
      expect(downloadSpy).toHaveBeenCalledTimes(2);
    });

    test('取得に失敗したら、前に付いていた印も残さない（古い内容のまま取得済みにしない）', async () => {
      settingsWith({});
      await open();
      settingsWith({ dictionaryKey: 'NEWKEY' });
      downloadSpy.mockResolvedValueOnce({ isOK: false, message: 'x' });
      await open();
      // 設定が元の鍵に戻っても、取得に失敗した間に何が起きたか分からないので取り直す
      settingsWith({});
      await open();
      expect(downloadSpy).toHaveBeenCalledTimes(3);
    });
  });

  test('辞書をすべて取得できたら知らせない', async () => {
    jest.spyOn(projectStore, 'downloadProjectSettings').mockResolvedValue({
      isOK: true,
      message: '',
      data: settingsOf([cloudDictLayer]),
    });
    jest.spyOn(projectStorage, 'downloadDictionary').mockResolvedValue({ isOK: true, message: '', data: '' });
    const { result } = renderWithStore(makeStore([]));
    await act(async () => {
      await result.current.downloadProjectSettings(project);
    });
    expect(alertSpy).not.toHaveBeenCalled();
  });
});

describe('L12: 設定から消えたレイヤのクラウドのデータを片付ける', () => {
  const kept = layer('kept');
  const gone = layer('gone', { permission: 'COMMON' } as never);
  const group = layer('grp', { type: 'LAYERGROUP' } as never);
  const track = layer('track', { type: 'LINE' } as never);

  test('旧設定にあって新設定に無いレイヤの doc・写真・辞書を、設定の書き込みのあとで消す', async () => {
    const { result } = setup({ cloudLayers: [kept, gone], localLayers: [kept] });
    await act(async () => {
      await result.current.uploadProjectSettings(project);
    });
    expect(calls).toEqual(['settings', 'deleteData:gone', 'deleteLayerPhotos:gone', 'deleteLayerDictionaries:gone']);
    // 権限・利用者を問わずレイヤの全 doc を消す
    expect(projectStore.deleteData).toHaveBeenCalledWith('proj1', 'gone');
    expect(projectStorage.deleteLayerPhotos).toHaveBeenCalledWith('proj1', 'gone');
  });

  test('グループと軌跡のレイヤは、設定から消えていても片付けない', async () => {
    const { result } = setup({ cloudLayers: [kept, group, track], localLayers: [kept] });
    await act(async () => {
      await result.current.uploadProjectSettings(project);
    });
    expect(projectStore.deleteData).not.toHaveBeenCalled();
    expect(projectStorage.deleteLayerPhotos).not.toHaveBeenCalled();
  });

  test('開いた後に別の端末が設定を保存していたら（足されたレイヤかもしれないので）片付けない', async () => {
    const { result } = setup({ cloudLayers: [kept, gone], localLayers: [kept], current: false });
    await act(async () => {
      await result.current.uploadProjectSettings(project);
    });
    expect(uploadSettingsSpy).toHaveBeenCalled();
    expect(projectStore.deleteData).not.toHaveBeenCalled();
  });

  test('確かめられないときも片付けない', async () => {
    const { result } = setup({ cloudLayers: [kept, gone], localLayers: [kept] });
    jest.spyOn(projectStore, 'isSettingsUpdatedAtCurrent').mockRejectedValue(new Error('offline'));
    await act(async () => {
      await result.current.uploadProjectSettings(project);
    });
    expect(projectStore.deleteData).not.toHaveBeenCalled();
  });

  test('設定の書き込みに失敗したら片付けない', async () => {
    const { result } = setup({ cloudLayers: [kept, gone], localLayers: [kept], settingsOK: false });
    await act(async () => {
      await result.current.uploadProjectSettings(project);
    });
    expect(projectStore.deleteData).not.toHaveBeenCalled();
  });

  test('旧設定を取得できなかったら片付けない', async () => {
    const { result } = setup({ cloudLayers: [], localLayers: [kept] });
    jest
      .spyOn(projectStore, 'downloadProjectSettings')
      .mockResolvedValue({ isOK: false, message: 'fail' } as never);
    await act(async () => {
      await result.current.uploadProjectSettings(project);
    });
    expect(projectStore.isSettingsUpdatedAtCurrent).not.toHaveBeenCalled();
    expect(projectStore.deleteData).not.toHaveBeenCalled();
  });
});

// タイル監査 M-H6: 管理者が地図の取得元を差し替えていたら、同じIDの旧ソースのタイルを地図の差し替え前に捨てる
describe('M-H6: プロジェクト設定の反映で、取得元が変わった地図の旧タイルを捨てる', () => {
  test('設定の地図一覧を渡して片付けを済ませてから、地図一覧を差し替える', async () => {
    const order: string[] = [];
    (discardStaleTileSources as jest.Mock).mockImplementation(async () => {
      order.push('discard');
      return [];
    });
    const tileMaps = [{ id: 'M1', url: 'https://example.com/2024/{z}/{x}/{y}.png', name: 'M1' } as TileMapType];
    jest.spyOn(projectStore, 'downloadProjectSettings').mockResolvedValue({
      isOK: true,
      message: '',
      data: { ...settingsOf([]), tileMaps },
    });
    const store = makeStore([]);
    (store.dispatch as unknown as jest.Mock).mockImplementation((action: { type: string }) => {
      order.push(action.type);
      return action;
    });
    const { result } = renderWithStore(store);
    await act(async () => {
      await result.current.downloadProjectSettings(project);
    });
    expect(discardStaleTileSources).toHaveBeenCalledWith(expect.objectContaining({ getState: store.getState }), tileMaps);
    expect(order.indexOf('discard')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('discard')).toBeLessThan(order.indexOf('tileMaps/setTileMapsAction'));
  });
});

// 共通（COMMON）レイヤは実行中のプロジェクトでは管理者しか編集できないので、開いた時点では編集レイヤにしない
describe('プロジェクトを開くとき、COMMONレイヤを編集レイヤにしない', () => {
  test('COMMONだけ active を外し、以前の書き間違いで残った activate キーを取り除く', async () => {
    const stale = { activate: false } as Record<string, unknown>;
    jest.spyOn(projectStore, 'downloadProjectSettings').mockResolvedValue({
      isOK: true,
      message: '',
      data: settingsOf([
        layer('common', { permission: 'COMMON', active: true, ...stale } as never),
        layer('own', { permission: 'PUBLIC', active: true, ...stale } as never),
      ]),
    });
    const store = makeStore([]);
    const { result } = renderWithStore(store);
    await act(async () => {
      await result.current.downloadProjectSettings(project);
    });
    const setLayers = (store.dispatch as unknown as jest.Mock).mock.calls
      .map(([action]) => action as { type: string; payload: LayerType[] })
      .find((action) => action.type === 'layers/setLayersAction');
    const byId = (id: string) => setLayers?.payload.find((l) => l.id === id);
    expect(byId('common')?.active).toBe(false);
    expect(byId('own')?.active).toBe(true);
    expect(byId('common')).not.toHaveProperty('activate');
    expect(byId('own')).not.toHaveProperty('activate');
  });

  test('設定モードで開くときは、管理者がCOMMONを編集するので active を保存された状態のまま残す', async () => {
    jest.spyOn(projectStore, 'downloadProjectSettings').mockResolvedValue({
      isOK: true,
      message: '',
      data: settingsOf([
        layer('editing', { permission: 'COMMON', active: true }),
        layer('notEditing', { permission: 'COMMON', active: false }),
      ]),
    });
    const store = makeStore([]);
    const { result } = renderWithStore(store);
    await act(async () => {
      await result.current.downloadProjectSettings(project, { isSetting: true });
    });
    const setLayers = (store.dispatch as unknown as jest.Mock).mock.calls
      .map(([action]) => action as { type: string; payload: LayerType[] })
      .find((action) => action.type === 'layers/setLayersAction');
    const byId = (id: string) => setLayers?.payload.find((l) => l.id === id);
    expect(byId('editing')?.active).toBe(true);
    expect(byId('notEditing')?.active).toBe(false);
  });
});

// 設定は管理者やClaudeコネクタが書ける。端末ごとの設定の名前の項目が入っていても、開いた人の端末へは取り込まない
describe('プロジェクトを開くとき、決まった項目だけを端末の設定へ取り込む', () => {
  test('mapType・mapRegion・plugins・updatedAt 以外は取り込まない', async () => {
    jest.spyOn(projectStore, 'downloadProjectSettings').mockResolvedValue({
      isOK: true,
      message: '',
      data: {
        ...settingsOf([]),
        mapRegion: { latitude: 40, longitude: 141, latitudeDelta: 0.1, longitudeDelta: 0.1, zoom: 12 },
        gpsAccuracy: 'LOW',
        proximityAlert: { enabled: true },
        isOffline: true,
      } as unknown as ProjectSettingsType,
    });
    const store = makeStore([]);
    const { result } = renderWithStore(store);
    await act(async () => {
      await result.current.downloadProjectSettings(project);
    });
    const edit = (store.dispatch as unknown as jest.Mock).mock.calls
      .map(([action]) => action as { type: string; payload: Record<string, unknown> })
      .find((action) => action.type === 'settings/editSettingsAction');
    expect(Object.keys(edit?.payload ?? {}).sort()).toEqual(['mapRegion', 'mapType', 'plugins', 'projectRegion', 'updatedAt']);
    expect(edit?.payload.mapRegion).toMatchObject({ latitude: 40, longitude: 141 });
  });
});
