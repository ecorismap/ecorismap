import {
  getKeyMigrationState,
  migrateIdentityKey,
  restoreIdentityKeyV2,
  registerIdentityV2,
  markMigrated,
  clearMigratedMarker,
  markKeyResetPending,
  isKeyResetPending,
  findLocalKeyMatchingLedger,
  beginNewIdentityKey,
  hasPendingNewKey,
} from '../../crypto/migration';
import * as publicKeys from '../../firebase/publicKeys';
import * as backup from '../../crypto/backup';
import * as keyStorage from '../../crypto/keyStorage';
import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('../../firebase/publicKeys', () => ({
  publishPublicKeyToLedger: jest.fn(),
  getPublicKeyFromLedger: jest.fn(),
  fetchPublicKeyHistoryFromLedger: jest.fn(),
}));
jest.mock('../../crypto/identity', () => ({
  extractPublicKeyB64: jest.fn(),
  generateIdentityKeyPair: jest.fn(),
}));
jest.mock('../../crypto/backup', () => ({
  getKeyBackupStatus: jest.fn(),
  createKeyBackup: jest.fn(),
  restoreKeyBackup: jest.fn(),
}));
jest.mock('../../crypto/keyStorage', () => ({
  loadIdentityPrivateKey: jest.fn(),
  saveIdentityPrivateKey: jest.fn(),
  deleteIdentityPrivateKey: jest.fn(),
  loadPendingIdentityPrivateKey: jest.fn(),
  savePendingIdentityPrivateKey: jest.fn(),
  deletePendingIdentityPrivateKey: jest.fn(),
}));

const mockPublish = publicKeys.publishPublicKeyToLedger as jest.MockedFunction<
  typeof publicKeys.publishPublicKeyToLedger
>;
const mockGetLedger = publicKeys.getPublicKeyFromLedger as jest.MockedFunction<
  typeof publicKeys.getPublicKeyFromLedger
>;
const mockFetchHistory = publicKeys.fetchPublicKeyHistoryFromLedger as jest.MockedFunction<
  typeof publicKeys.fetchPublicKeyHistoryFromLedger
>;

const identityMock = require('../../crypto/identity');
const mockExtractPublicKey = identityMock.extractPublicKeyB64 as jest.Mock;
const mockGetStatus = backup.getKeyBackupStatus as jest.MockedFunction<typeof backup.getKeyBackupStatus>;
const mockCreateBackup = backup.createKeyBackup as jest.MockedFunction<typeof backup.createKeyBackup>;
const mockRestoreBackup = backup.restoreKeyBackup as jest.MockedFunction<typeof backup.restoreKeyBackup>;
const mockLoadKey = keyStorage.loadIdentityPrivateKey as jest.MockedFunction<typeof keyStorage.loadIdentityPrivateKey>;
const mockSaveKey = keyStorage.saveIdentityPrivateKey as jest.MockedFunction<typeof keyStorage.saveIdentityPrivateKey>;
const mockLoadPending = keyStorage.loadPendingIdentityPrivateKey as jest.MockedFunction<
  typeof keyStorage.loadPendingIdentityPrivateKey
>;

const UID = 'testUid1';
const NEW_KEY_PAIR = { privateKey: 'NEW_PRIV_B64', publicKey: 'NEW_PUB_B64' };
// テストでは秘密鍵文字列の PRIV→PUB 置換を公開鍵の導出とみなす
const derivePublicKey = (privateKey: string) => Promise.resolve(privateKey.replace('PRIV', 'PUB'));
// 8月のシーディングで台帳に入っている、まだ移行していない利用者
const SEEDED_LEDGER = { publicKey: 'PUB_B64', keyVersion: 1 } as Awaited<ReturnType<typeof publicKeys.getPublicKeyFromLedger>>;
// createdAt は判定に使わないため空のダミーで足りる
const ledgerOf = (publicKey: string, keyVersion: number): publicKeys.LedgerPublicKey => ({
  publicKey,
  keyVersion,
  createdAt: {} as unknown as publicKeys.LedgerPublicKey['createdAt'],
});

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  mockExtractPublicKey.mockImplementation(derivePublicKey);
  mockGetLedger.mockResolvedValue(undefined);
  mockFetchHistory.mockResolvedValue({ isOK: true, history: [] });
  mockLoadKey.mockResolvedValue(undefined);
  mockLoadPending.mockResolvedValue(undefined);
});

describe('getKeyMigrationState', () => {
  it('マーカー+ローカル鍵あり: サーバー照会せず migrated', async () => {
    await markMigrated(UID);
    mockLoadKey.mockResolvedValue('PRIV_B64');
    const result = await getKeyMigrationState(UID);
    expect(result.state).toBe('migrated');
    expect(mockGetStatus).not.toHaveBeenCalled();
  });

  it('マーカーがあってもローカル鍵が無ければサーバー照会からやり直す', async () => {
    await markMigrated(UID);
    mockLoadKey.mockResolvedValue(undefined);
    mockGetStatus.mockResolvedValue({ isOK: true, status: { exists: false } });
    mockGetLedger.mockResolvedValue(SEEDED_LEDGER);
    const result = await getKeyMigrationState(UID);
    expect(result.state).toBe('needs-migration');
    expect(mockGetStatus).toHaveBeenCalled();
  });

  it('サーバー未移行（台帳にはいる＝旧方式で登録済み）: needs-migration', async () => {
    mockLoadKey.mockResolvedValue(undefined);
    mockGetStatus.mockResolvedValue({ isOK: true, status: { exists: false } });
    mockGetLedger.mockResolvedValue(SEEDED_LEDGER);
    const result = await getKeyMigrationState(UID);
    expect(result.state).toBe('needs-migration');
  });

  it('KMSバックアップも台帳の公開鍵も無ければ not-registered', async () => {
    mockGetStatus.mockResolvedValue({ isOK: true, status: { exists: false } });
    mockGetLedger.mockResolvedValue(undefined);
    const result = await getKeyMigrationState(UID);
    expect(result.state).toBe('not-registered');
  });

  it('台帳を読めなかったときは未登録と決めつけず needs-migration', async () => {
    mockGetStatus.mockResolvedValue({ isOK: true, status: { exists: false } });
    mockGetLedger.mockRejectedValue(new Error('offline'));
    const result = await getKeyMigrationState(UID);
    expect(result.state).toBe('needs-migration');
  });

  it('サーバー移行済み+ローカル鍵あり: migrated になりマーカーが書かれる', async () => {
    mockLoadKey.mockResolvedValue('PRIV_B64');
    mockGetStatus.mockResolvedValue({ isOK: true, status: { exists: true } });
    const result = await getKeyMigrationState(UID);
    expect(result.state).toBe('migrated');
    expect(await AsyncStorage.getItem(`keyMigrated:${UID}`)).toBe('true');
  });

  it('サーバー移行済み+端末に鍵なし: migrated-need-restore（lockedUntil付き）', async () => {
    mockLoadKey.mockResolvedValue(undefined);
    mockGetStatus.mockResolvedValue({ isOK: true, status: { exists: true, lockedUntil: 12345 } });
    const result = await getKeyMigrationState(UID);
    expect(result).toEqual({ state: 'migrated-need-restore', lockedUntil: 12345 });
  });

  it('サーバー照会失敗: error', async () => {
    mockLoadKey.mockResolvedValue(undefined);
    mockGetStatus.mockResolvedValue({ isOK: false, message: 'backup-error' });
    const result = await getKeyMigrationState(UID);
    expect(result.state).toBe('error');
  });

  it('マーカーがあってもローカル鍵が台帳と違えば（他端末でリセット済み）復元へ誘導する', async () => {
    await markMigrated(UID);
    mockLoadKey.mockResolvedValue('PRIV_B64');
    mockGetLedger.mockResolvedValue(ledgerOf('NEW_PUB_B64', 2));
    const result = await getKeyMigrationState(UID);
    expect(result).toEqual({ state: 'migrated-need-restore', reason: 'stale-local-key' });
  });

  it('マーカー+鍵が台帳と一致+この世代のバックアップ確認済みならサーバー照会しない', async () => {
    await markMigrated(UID);
    await AsyncStorage.setItem(`keyBackupVerified:${UID}`, '2');
    mockLoadKey.mockResolvedValue('PRIV_B64');
    mockGetLedger.mockResolvedValue(ledgerOf('PUB_B64', 2));
    const result = await getKeyMigrationState(UID);
    expect(result.state).toBe('migrated');
    expect(mockGetStatus).not.toHaveBeenCalled();
  });

  it('マーカー+鍵が台帳と一致でも、バックアップ世代が台帳より古ければ再バックアップを促す', async () => {
    await markMigrated(UID);
    mockLoadKey.mockResolvedValue('PRIV_B64');
    mockGetLedger.mockResolvedValue(ledgerOf('PUB_B64', 2));
    mockGetStatus.mockResolvedValue({ isOK: true, status: { exists: true, keyVersion: 1 } });
    const result = await getKeyMigrationState(UID);
    expect(result).toEqual({ state: 'needs-backup', reason: 'backup-stale' });
  });

  it('バックアップ世代が台帳と一致すれば確認済みとして記録し、次回はサーバー照会しない', async () => {
    await markMigrated(UID);
    mockLoadKey.mockResolvedValue('PRIV_B64');
    mockGetLedger.mockResolvedValue(ledgerOf('PUB_B64', 2));
    mockGetStatus.mockResolvedValue({ isOK: true, status: { exists: true, keyVersion: 2 } });
    expect((await getKeyMigrationState(UID)).state).toBe('migrated');
    expect(await AsyncStorage.getItem(`keyBackupVerified:${UID}`)).toBe('2');
    mockGetStatus.mockClear();
    expect((await getKeyMigrationState(UID)).state).toBe('migrated');
    expect(mockGetStatus).not.toHaveBeenCalled();
  });

  it('バックアップ世代が台帳より新しい（他端末が更新途中）なら上書きを促さない', async () => {
    mockLoadKey.mockResolvedValue('PRIV_B64');
    mockGetLedger.mockResolvedValue(ledgerOf('PUB_B64', 2));
    mockGetStatus.mockResolvedValue({ isOK: true, status: { exists: true, keyVersion: 3 } });
    const result = await getKeyMigrationState(UID);
    expect(result.state).toBe('migrated');
    expect(await AsyncStorage.getItem(`keyBackupVerified:${UID}`)).toBeNull();
  });

  it('マーカー+鍵ありで台帳を取得できない（オフライン）ときは締め出さず migrated', async () => {
    await markMigrated(UID);
    mockLoadKey.mockResolvedValue('PRIV_B64');
    mockGetLedger.mockRejectedValue(new Error('offline'));
    const result = await getKeyMigrationState(UID);
    expect(result.state).toBe('migrated');
    expect(mockGetStatus).not.toHaveBeenCalled();
  });

  it('マーカー+鍵が台帳と一致・世代未確認でサーバー照会に失敗しても締め出さず migrated', async () => {
    await markMigrated(UID);
    mockLoadKey.mockResolvedValue('PRIV_B64');
    mockGetLedger.mockResolvedValue(ledgerOf('PUB_B64', 2));
    mockGetStatus.mockResolvedValue({ isOK: false, message: 'backup-error' });
    const result = await getKeyMigrationState(UID);
    expect(result.state).toBe('migrated');
  });

  describe('鍵リセットの中断', () => {
    it('リセット中で、作りかけの新鍵が台帳と違えば、旧鍵の復元ではなくバックアップ再開へ', async () => {
      await markKeyResetPending(UID);
      mockLoadPending.mockResolvedValue(NEW_KEY_PAIR.privateKey);
      mockGetLedger.mockResolvedValue(ledgerOf('PUB_B64', 1));
      mockGetStatus.mockResolvedValue({ isOK: true, status: { exists: true, keyVersion: 1 } });
      const result = await getKeyMigrationState(UID);
      expect(result).toEqual({ state: 'needs-backup', reason: 'reset-pending' });
      expect(await isKeyResetPending(UID)).toBe(true);
    });

    it('台帳publishまで済みでもKMSの世代が古ければリセット中のまま', async () => {
      await markKeyResetPending(UID);
      mockLoadPending.mockResolvedValue(NEW_KEY_PAIR.privateKey);
      mockGetLedger.mockResolvedValue(ledgerOf('NEW_PUB_B64', 2));
      mockGetStatus.mockResolvedValue({ isOK: true, status: { exists: true, keyVersion: 1 } });
      const result = await getKeyMigrationState(UID);
      expect(result).toEqual({ state: 'needs-backup', reason: 'reset-pending' });
    });

    it('作りかけの新鍵が端末に無ければ、マーカーを消して通常判定（台帳・KMSに残る鍵の復元）へ', async () => {
      await markKeyResetPending(UID);
      mockLoadKey.mockResolvedValue(undefined);
      mockGetStatus.mockResolvedValue({ isOK: true, status: { exists: true, keyVersion: 1 } });
      const result = await getKeyMigrationState(UID);
      expect(result.state).toBe('migrated-need-restore');
      expect(await isKeyResetPending(UID)).toBe(false);
    });
  });
});

describe('findLocalKeyMatchingLedger', () => {
  it('台帳と一致する保管領域の鍵と台帳の世代を返す', async () => {
    mockLoadKey.mockResolvedValue('PRIV_B64');
    mockGetLedger.mockResolvedValue(ledgerOf('PUB_B64', 4));
    expect(await findLocalKeyMatchingLedger(UID)).toEqual({ privateKey: 'PRIV_B64', keyVersion: 4 });
  });

  it('一致する鍵が無ければ undefined（古い鍵で再バックアップさせない）', async () => {
    mockLoadKey.mockResolvedValue('PRIV_B64');
    mockGetLedger.mockResolvedValue(ledgerOf('NEW_PUB_B64', 2));
    expect(await findLocalKeyMatchingLedger(UID)).toBeUndefined();
  });
});

describe('migrateIdentityKey', () => {
  it('正常系: 保管領域の鍵→KMSバックアップ→台帳publish→保存→マーカーの順で完了する', async () => {
    mockLoadKey.mockResolvedValue('PRIV_B64');
    mockGetLedger.mockResolvedValue(undefined);
    mockPublish.mockResolvedValue({ isOK: true, message: '', keyVersion: 1 });
    mockCreateBackup.mockResolvedValue({ isOK: true, message: '' });

    const result = await migrateIdentityKey(UID, '123789');
    expect(result.isOK).toBe(true);
    // Card は付けない（外部サービスへ照会しない）
    expect(mockPublish).toHaveBeenCalledWith(UID, 'PUB_B64', undefined);
    // 台帳で次に付く世代を先に決めてバックアップし、その後にpublishする
    expect(mockCreateBackup).toHaveBeenCalledWith('123789', 'PRIV_B64', 1);
    expect(mockCreateBackup.mock.invocationCallOrder[0]).toBeLessThan(mockPublish.mock.invocationCallOrder[0]);
    expect(mockSaveKey).toHaveBeenCalledWith(UID, 'PRIV_B64');
    expect(await AsyncStorage.getItem(`keyMigrated:${UID}`)).toBe('true');
  });

  it('ローカル鍵が無ければ失敗する（マーカーは書かれない）', async () => {
    const result = await migrateIdentityKey(UID, '123789');
    expect(result).toEqual({ isOK: false, message: 'migrate-no-local-key' });
    expect(mockPublish).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(`keyMigrated:${UID}`)).toBeNull();
  });

  it('台帳publish失敗で中断する（マーカーは書かれない）', async () => {
    mockLoadKey.mockResolvedValue('PRIV_B64');
    mockCreateBackup.mockResolvedValue({ isOK: true, message: '' });
    mockPublish.mockResolvedValue({ isOK: false, message: 'failPublishPublicKey' });
    const result = await migrateIdentityKey(UID, '123789');
    expect(result.isOK).toBe(false);
    expect(await AsyncStorage.getItem(`keyMigrated:${UID}`)).toBeNull();
  });

  it('KMSバックアップ失敗で中断し、台帳は更新しない（マーカーは書かれない）', async () => {
    mockLoadKey.mockResolvedValue('PRIV_B64');
    mockCreateBackup.mockResolvedValue({ isOK: false, message: 'backup-error' });
    const result = await migrateIdentityKey(UID, '123789');
    expect(result.isOK).toBe(false);
    expect(mockPublish).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(`keyMigrated:${UID}`)).toBeNull();
  });

  it('台帳を読めないと keyVersion を決められないので何もせず失敗する', async () => {
    mockLoadKey.mockResolvedValue('PRIV_B64');
    mockGetLedger.mockRejectedValue(new Error('offline'));
    const result = await migrateIdentityKey(UID, '123789');
    expect(result.isOK).toBe(false);
    expect(mockCreateBackup).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('台帳と同じ鍵なら現行世代のままバックアップし直す（再バックアップ）', async () => {
    mockLoadKey.mockResolvedValue('PRIV_B64');
    mockGetLedger.mockResolvedValue(ledgerOf('PUB_B64', 3));
    mockCreateBackup.mockResolvedValue({ isOK: true, message: '' });
    mockPublish.mockResolvedValue({ isOK: true, message: '', keyVersion: 3 });
    const result = await migrateIdentityKey(UID, '123789');
    expect(result.isOK).toBe(true);
    expect(mockCreateBackup).toHaveBeenCalledTimes(1);
    expect(mockCreateBackup).toHaveBeenCalledWith('123789', 'PRIV_B64', 3);
    expect(await AsyncStorage.getItem(`keyBackupVerified:${UID}`)).toBe('3');
  });

  it('publish後の世代が予測と違えば、その世代でバックアップし直す', async () => {
    mockLoadKey.mockResolvedValue('PRIV_B64');
    mockGetLedger.mockResolvedValue(undefined);
    mockCreateBackup.mockResolvedValue({ isOK: true, message: '' });
    mockPublish.mockResolvedValue({ isOK: true, message: '', keyVersion: 2 });
    const result = await migrateIdentityKey(UID, '123789');
    expect(result.isOK).toBe(true);
    expect(mockCreateBackup).toHaveBeenNthCalledWith(1, '123789', 'PRIV_B64', 1);
    expect(mockCreateBackup).toHaveBeenNthCalledWith(2, '123789', 'PRIV_B64', 2);
  });

  it('保管領域の鍵が台帳の現行鍵と違えば（古い鍵）、台帳を巻き戻さないよう拒否する', async () => {
    mockLoadKey.mockResolvedValue('PRIV_B64');
    mockGetLedger.mockResolvedValue(ledgerOf('NEW_PUB_B64', 2));
    const result = await migrateIdentityKey(UID, '123789');
    expect(result).toEqual({ isOK: false, message: 'migrate-stale-local-key' });
    expect(mockCreateBackup).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('保管領域の鍵が鍵として読めなければ拒否する', async () => {
    mockLoadKey.mockResolvedValue('BROKEN');
    mockExtractPublicKey.mockRejectedValue(new Error('invalid key'));
    const result = await migrateIdentityKey(UID, '123789');
    expect(result).toEqual({ isOK: false, message: 'migrate-stale-local-key' });
    expect(mockCreateBackup).not.toHaveBeenCalled();
  });

  it('鍵リセット中は保管領域の旧鍵を使わず作りかけの新鍵を載せ、完了でリセット中マーカーを消す', async () => {
    await markKeyResetPending(UID);
    mockLoadPending.mockResolvedValue(NEW_KEY_PAIR.privateKey);
    mockLoadKey.mockResolvedValue('PRIV_B64');
    mockGetLedger.mockResolvedValue(ledgerOf('PUB_B64', 1));
    mockCreateBackup.mockResolvedValue({ isOK: true, message: '' });
    mockPublish.mockResolvedValue({ isOK: true, message: '', keyVersion: 2 });
    const result = await migrateIdentityKey(UID, '123789');
    expect(result.isOK).toBe(true);
    expect(mockCreateBackup).toHaveBeenCalledWith('123789', 'NEW_PRIV_B64', 2);
    expect(mockPublish).toHaveBeenCalledWith(UID, 'NEW_PUB_B64', undefined);
    expect(mockSaveKey).toHaveBeenCalledWith(UID, 'NEW_PRIV_B64');
    expect(await isKeyResetPending(UID)).toBe(false);
  });

  it('鍵リセット中に作りかけの新鍵が見えなければ、旧鍵で代用せず失敗する', async () => {
    await markKeyResetPending(UID);
    mockLoadKey.mockResolvedValue('PRIV_B64');
    const result = await migrateIdentityKey(UID, '123789');
    expect(result).toEqual({ isOK: false, message: 'migrate-no-local-key' });
    expect(mockCreateBackup).not.toHaveBeenCalled();
    expect(await isKeyResetPending(UID)).toBe(true);
  });

  it('バックアップ後にpublishが失敗したらリセット中マーカーは残る（次回やり直させる）', async () => {
    await markKeyResetPending(UID);
    mockLoadPending.mockResolvedValue(NEW_KEY_PAIR.privateKey);
    mockGetLedger.mockResolvedValue(ledgerOf('PUB_B64', 1));
    mockCreateBackup.mockResolvedValue({ isOK: true, message: '' });
    mockPublish.mockResolvedValue({ isOK: false, message: 'failPublishPublicKey' });
    const result = await migrateIdentityKey(UID, '123789');
    expect(result.isOK).toBe(false);
    expect(await isKeyResetPending(UID)).toBe(true);
  });
});

describe('restoreIdentityKeyV2', () => {
  it('正常系: 台帳と一致する鍵を復元→保管領域へ保存→マーカー', async () => {
    mockRestoreBackup.mockResolvedValue({ isOK: true, privateKey: 'PRIV_B64', keyVersion: 1 });
    mockGetLedger.mockResolvedValue(ledgerOf('PUB_B64', 1));
    const result = await restoreIdentityKeyV2(UID, '123789');
    expect(result.isOK).toBe(true);
    expect(mockSaveKey).toHaveBeenCalledWith(UID, 'PRIV_B64');
    expect(await AsyncStorage.getItem(`keyMigrated:${UID}`)).toBe('true');
  });

  it('鍵として読めないblobは backup-error で保存しない', async () => {
    mockRestoreBackup.mockResolvedValue({ isOK: true, privateKey: 'BROKEN', keyVersion: 1 });
    mockExtractPublicKey.mockRejectedValue(new Error('invalid key'));
    const result = await restoreIdentityKeyV2(UID, '123789');
    expect(result).toEqual({ isOK: false, message: 'backup-error' });
    expect(mockSaveKey).not.toHaveBeenCalled();
  });

  it('復元した鍵が台帳の現行鍵と違えば backup-stale で、保存もマーカーもしない', async () => {
    mockRestoreBackup.mockResolvedValue({ isOK: true, privateKey: 'PRIV_B64', keyVersion: 1 });
    mockGetLedger.mockResolvedValue(ledgerOf('NEW_PUB_B64', 2));
    const result = await restoreIdentityKeyV2(UID, '123789');
    expect(result).toEqual({ isOK: false, message: 'backup-stale' });
    expect(mockSaveKey).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(`keyMigrated:${UID}`)).toBeNull();
  });

  it('バックアップが台帳より1世代新しい（publish前に中断）なら台帳へpublishして完了させる', async () => {
    mockRestoreBackup.mockResolvedValue({ isOK: true, privateKey: 'NEW_PRIV_B64', keyVersion: 3 });
    mockGetLedger.mockResolvedValue(ledgerOf('PUB_B64', 2));
    mockPublish.mockResolvedValue({ isOK: true, message: '', keyVersion: 3 });
    const result = await restoreIdentityKeyV2(UID, '123789');
    expect(result).toEqual({ isOK: true, message: '' });
    expect(mockPublish).toHaveBeenCalledWith(UID, 'NEW_PUB_B64', undefined, 3);
    expect(mockSaveKey).toHaveBeenCalledWith(UID, 'NEW_PRIV_B64');
    expect(await AsyncStorage.getItem(`keyMigrated:${UID}`)).toBe('true');
    expect(await AsyncStorage.getItem(`keyBackupVerified:${UID}`)).toBe('3');
  });

  it('1世代新しいバックアップでも台帳publishに失敗したら保存せず再試行用のメッセージを返す', async () => {
    mockRestoreBackup.mockResolvedValue({ isOK: true, privateKey: 'NEW_PRIV_B64', keyVersion: 3 });
    mockGetLedger.mockResolvedValue(ledgerOf('PUB_B64', 2));
    mockPublish.mockResolvedValue({ isOK: false, message: 'failPublishPublicKey' });
    const result = await restoreIdentityKeyV2(UID, '123789');
    expect(result).toEqual({ isOK: false, message: 'backup-ledger-publish-failed' });
    expect(mockSaveKey).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(`keyMigrated:${UID}`)).toBeNull();
  });

  it('1世代新しいバックアップでも台帳の世代が並行して進んでいたら backup-stale', async () => {
    mockRestoreBackup.mockResolvedValue({ isOK: true, privateKey: 'NEW_PRIV_B64', keyVersion: 3 });
    mockGetLedger.mockResolvedValue(ledgerOf('PUB_B64', 2));
    mockPublish.mockResolvedValue({ isOK: false, message: 'ledger-version-conflict' });
    const result = await restoreIdentityKeyV2(UID, '123789');
    expect(result).toEqual({ isOK: false, message: 'backup-stale' });
    expect(mockSaveKey).not.toHaveBeenCalled();
  });

  it('1世代新しくても履歴にある（退避済みの旧鍵）なら台帳を巻き戻さず backup-stale', async () => {
    mockRestoreBackup.mockResolvedValue({ isOK: true, privateKey: 'NEW_PRIV_B64', keyVersion: 3 });
    mockGetLedger.mockResolvedValue(ledgerOf('PUB_B64', 2));
    mockFetchHistory.mockResolvedValue({ isOK: true, history: ['NEW_PUB_B64'] });
    const result = await restoreIdentityKeyV2(UID, '123789');
    expect(result).toEqual({ isOK: false, message: 'backup-stale' });
    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockSaveKey).not.toHaveBeenCalled();
  });

  it('1世代新しくても履歴を取得できなければpublishせず再試行させる', async () => {
    mockRestoreBackup.mockResolvedValue({ isOK: true, privateKey: 'NEW_PRIV_B64', keyVersion: 3 });
    mockGetLedger.mockResolvedValue(ledgerOf('PUB_B64', 2));
    mockFetchHistory.mockResolvedValue({ isOK: false });
    const result = await restoreIdentityKeyV2(UID, '123789');
    expect(result).toEqual({ isOK: false, message: 'backup-ledger-publish-failed' });
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('2世代以上新しいバックアップは台帳とつながらないので backup-stale', async () => {
    mockRestoreBackup.mockResolvedValue({ isOK: true, privateKey: 'NEW_PRIV_B64', keyVersion: 4 });
    mockGetLedger.mockResolvedValue(ledgerOf('PUB_B64', 2));
    const result = await restoreIdentityKeyV2(UID, '123789');
    expect(result).toEqual({ isOK: false, message: 'backup-stale' });
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('台帳未登録でバックアップが世代1なら台帳を作成して完了する', async () => {
    mockRestoreBackup.mockResolvedValue({ isOK: true, privateKey: 'PRIV_B64', keyVersion: 1 });
    mockGetLedger.mockResolvedValue(undefined);
    mockPublish.mockResolvedValue({ isOK: true, message: '', keyVersion: 1 });
    const result = await restoreIdentityKeyV2(UID, '123789');
    expect(result.isOK).toBe(true);
    expect(mockPublish).toHaveBeenCalledWith(UID, 'PUB_B64', undefined, 1);
    expect(await AsyncStorage.getItem(`keyBackupVerified:${UID}`)).toBe('1');
  });

  it('台帳未登録で台帳作成に失敗しても従来どおり復元は成功扱い（確認済みにはしない）', async () => {
    mockRestoreBackup.mockResolvedValue({ isOK: true, privateKey: 'PRIV_B64', keyVersion: 1 });
    mockGetLedger.mockResolvedValue(undefined);
    mockPublish.mockResolvedValue({ isOK: false, message: 'failPublishPublicKey' });
    const result = await restoreIdentityKeyV2(UID, '123789');
    expect(result.isOK).toBe(true);
    expect(mockSaveKey).toHaveBeenCalledWith(UID, 'PRIV_B64');
    expect(await AsyncStorage.getItem(`keyBackupVerified:${UID}`)).toBeNull();
  });

  it('台帳を取得できない（オフライン）ときは従来どおり復元し、確認済みにはしない', async () => {
    mockRestoreBackup.mockResolvedValue({ isOK: true, privateKey: 'PRIV_B64', keyVersion: 1 });
    mockGetLedger.mockRejectedValue(new Error('offline'));
    const result = await restoreIdentityKeyV2(UID, '123789');
    expect(result.isOK).toBe(true);
    expect(mockSaveKey).toHaveBeenCalledWith(UID, 'PRIV_B64');
    expect(await AsyncStorage.getItem(`keyBackupVerified:${UID}`)).toBeNull();
  });

  it('誤PIN: メッセージとlockedUntilを伝搬する', async () => {
    mockRestoreBackup.mockResolvedValue({ isOK: false, message: 'backup-locked', lockedUntil: 999 });
    const result = await restoreIdentityKeyV2(UID, '123789');
    expect(result).toEqual({ isOK: false, message: 'backup-locked', lockedUntil: 999 });
    expect(mockSaveKey).not.toHaveBeenCalled();
  });
});

describe('端末内での鍵生成（新規登録・鍵リセット）', () => {
  const mockSavePending = keyStorage.savePendingIdentityPrivateKey as jest.MockedFunction<
    typeof keyStorage.savePendingIdentityPrivateKey
  >;
  const mockDeletePending = keyStorage.deletePendingIdentityPrivateKey as jest.MockedFunction<
    typeof keyStorage.deletePendingIdentityPrivateKey
  >;
  const mockDeleteKey = keyStorage.deleteIdentityPrivateKey as jest.MockedFunction<
    typeof keyStorage.deleteIdentityPrivateKey
  >;
  const mockGenerate = identityMock.generateIdentityKeyPair as jest.Mock;

  beforeEach(() => {
    // 作りかけの鍵の置き場を、保存したものがそのまま読めるようにする
    let pending: string | undefined;
    mockSavePending.mockImplementation(async (_uid, key) => {
      pending = key;
    });
    mockLoadPending.mockImplementation(async () => pending);
    mockDeletePending.mockImplementation(async () => {
      pending = undefined;
    });
    mockGenerate.mockResolvedValue(NEW_KEY_PAIR);
    mockCreateBackup.mockResolvedValue({ isOK: true, message: '' });
  });

  describe('beginNewIdentityKey', () => {
    it('鍵を端末内で作って作りかけに置き、現行の鍵とマーカーを捨て、リセット中の印を立てる', async () => {
      await markMigrated(UID);
      expect(await beginNewIdentityKey(UID)).toEqual({ isOK: true });
      expect(mockSavePending).toHaveBeenCalledWith(UID, 'NEW_PRIV_B64');
      expect(mockDeleteKey).toHaveBeenCalledWith(UID);
      expect(await AsyncStorage.getItem(`keyMigrated:${UID}`)).toBeNull();
      expect(await isKeyResetPending(UID)).toBe(true);
      expect(await hasPendingNewKey(UID)).toBe(true);
    });

    it('鍵を置けなければ、印だけを残さない', async () => {
      mockSavePending.mockRejectedValue(new Error('keychain'));
      expect(await beginNewIdentityKey(UID)).toEqual({ isOK: false });
      expect(await isKeyResetPending(UID)).toBe(false);
    });
  });

  describe('registerIdentityV2', () => {
    it('端末内で作った鍵を世代1でKMSへバックアップして台帳へ載せる', async () => {
      mockPublish.mockResolvedValue({ isOK: true, message: '', keyVersion: 1 });
      const result = await registerIdentityV2(UID, '123789');
      expect(result.isOK).toBe(true);
      expect(mockCreateBackup).toHaveBeenCalledWith('123789', 'NEW_PRIV_B64', 1);
      expect(mockPublish).toHaveBeenCalledWith(UID, 'NEW_PUB_B64', undefined);
      expect(mockSaveKey).toHaveBeenCalledWith(UID, 'NEW_PRIV_B64');
      expect(await isKeyResetPending(UID)).toBe(false);
      expect(await hasPendingNewKey(UID)).toBe(false);
    });

    it('鍵を作れなければ中断する', async () => {
      mockGenerate.mockRejectedValue(new Error('crypto'));
      const result = await registerIdentityV2(UID, '123789');
      expect(result).toEqual({ isOK: false, message: 'regist-failed' });
      expect(mockCreateBackup).not.toHaveBeenCalled();
    });

    it('前回の登録が途中で止まっていれば、鍵を作り直さずその鍵で続ける', async () => {
      mockPublish.mockResolvedValueOnce({ isOK: false, message: 'failPublishPublicKey' });
      expect((await registerIdentityV2(UID, '123789')).isOK).toBe(false);
      expect(await isKeyResetPending(UID)).toBe(true);

      mockPublish.mockResolvedValue({ isOK: true, message: '', keyVersion: 1 });
      expect((await registerIdentityV2(UID, '123789')).isOK).toBe(true);
      expect(mockGenerate).toHaveBeenCalledTimes(1);
      expect(mockSaveKey).toHaveBeenCalledWith(UID, 'NEW_PRIV_B64');
    });
  });

  describe('鍵リセット', () => {
    it('作りかけの新鍵を、台帳の次の世代としてバックアップして載せる（旧世代は台帳側で退避される）', async () => {
      mockGetLedger.mockResolvedValue({ publicKey: 'PUB_B64', keyVersion: 2 } as Awaited<
        ReturnType<typeof publicKeys.getPublicKeyFromLedger>
      >);
      mockPublish.mockResolvedValue({ isOK: true, message: '', keyVersion: 3 });
      await beginNewIdentityKey(UID);
      const result = await migrateIdentityKey(UID, '123789');
      expect(result.isOK).toBe(true);
      expect(mockCreateBackup).toHaveBeenCalledWith('123789', 'NEW_PRIV_B64', 3);
      expect(await hasPendingNewKey(UID)).toBe(false);
    });

    it('バックアップの前に中断したら、次回はバックアップのやり直しへ誘導する', async () => {
      mockGetLedger.mockResolvedValue({ publicKey: 'PUB_B64', keyVersion: 2 } as Awaited<
        ReturnType<typeof publicKeys.getPublicKeyFromLedger>
      >);
      await beginNewIdentityKey(UID);
      const state = await getKeyMigrationState(UID);
      expect(state).toEqual({ state: 'needs-backup', reason: 'reset-pending' });
    });

    describe('中断したあと、別の端末（Web版など）でやり直した場合', () => {
      const ledgerOfKey = (publicKey: string, keyVersion: number) =>
        ({ publicKey, keyVersion } as Awaited<ReturnType<typeof publicKeys.getPublicKeyFromLedger>>);

      it('別の端末がリセットを完了していたら、こちらの作りかけを捨てて、そのPINでの復元へ回す', async () => {
        mockGetLedger.mockResolvedValue(ledgerOfKey('PUB_B64', 2));
        await beginNewIdentityKey(UID);
        // 別の端末が、別の新しい鍵で世代3へ進めた
        mockGetLedger.mockResolvedValue(ledgerOfKey('OTHER_PUB_B64', 3));
        mockGetStatus.mockResolvedValue({ isOK: true, status: { exists: true, keyVersion: 3 } });
        const state = await getKeyMigrationState(UID);
        expect(state.state).toBe('migrated-need-restore');
        expect(await isKeyResetPending(UID)).toBe(false);
        expect(await hasPendingNewKey(UID)).toBe(false);
      });

      it('PINの入力まで進んでいても、追い越されていたら台帳を上書きしない', async () => {
        mockGetLedger.mockResolvedValue(ledgerOfKey('PUB_B64', 2));
        await beginNewIdentityKey(UID);
        mockGetLedger.mockResolvedValue(ledgerOfKey('OTHER_PUB_B64', 3));
        const result = await migrateIdentityKey(UID, '123789');
        expect(result).toEqual({ isOK: false, message: 'key-reset-superseded' });
        expect(mockCreateBackup).not.toHaveBeenCalled();
        expect(mockPublish).not.toHaveBeenCalled();
        expect(await hasPendingNewKey(UID)).toBe(false);
      });

      it('登録の途中で止まり、別の端末で登録を済ませた場合も、こちらの作りかけを捨てる', async () => {
        mockGetLedger.mockResolvedValue(undefined);
        await beginNewIdentityKey(UID);
        mockGetLedger.mockResolvedValue(ledgerOfKey('OTHER_PUB_B64', 1));
        mockGetStatus.mockResolvedValue({ isOK: true, status: { exists: true, keyVersion: 1 } });
        const state = await getKeyMigrationState(UID);
        expect(state.state).toBe('migrated-need-restore');
        expect(await hasPendingNewKey(UID)).toBe(false);
      });

      it('台帳が進んでいなければ（誰もやり直していない）、作りかけを捨てずに続きから再開する', async () => {
        mockGetLedger.mockResolvedValue(ledgerOfKey('PUB_B64', 2));
        await beginNewIdentityKey(UID);
        const state = await getKeyMigrationState(UID);
        expect(state).toEqual({ state: 'needs-backup', reason: 'reset-pending' });
        expect(await hasPendingNewKey(UID)).toBe(true);
      });

      it('KMSへ載せたあと中断し、別の端末でのPIN復元が台帳への登録を完了させていたら、PINを聞き直さず採用する', async () => {
        mockGetLedger.mockResolvedValue(ledgerOfKey('PUB_B64', 2));
        await beginNewIdentityKey(UID);
        // 別の端末が、こちらと同じ新しい鍵を世代3として台帳へ載せた
        mockGetLedger.mockResolvedValue(ledgerOfKey('NEW_PUB_B64', 3));
        mockGetStatus.mockResolvedValue({ isOK: true, status: { exists: true, keyVersion: 3 } });
        mockLoadKey.mockImplementation(async () =>
          mockSaveKey.mock.calls.length > 0 ? (mockSaveKey.mock.calls[0][1] as string) : undefined
        );
        const state = await getKeyMigrationState(UID);
        expect(state.state).toBe('migrated');
        expect(mockSaveKey).toHaveBeenCalledWith(UID, 'NEW_PRIV_B64');
      });

      it('鍵を作った時点で台帳を読めなかったときは、追い越しを判定せず続きから再開する', async () => {
        mockGetLedger.mockRejectedValueOnce(new Error('offline'));
        await beginNewIdentityKey(UID);
        mockGetLedger.mockResolvedValue(ledgerOfKey('OTHER_PUB_B64', 3));
        const state = await getKeyMigrationState(UID);
        expect(state).toEqual({ state: 'needs-backup', reason: 'reset-pending' });
      });
    });

    it('台帳・KMSとも新鍵で済んでいれば、印と作りかけの鍵を片付けて通常判定へ', async () => {
      await beginNewIdentityKey(UID);
      mockGetLedger.mockResolvedValue({ publicKey: 'NEW_PUB_B64', keyVersion: 3 } as Awaited<
        ReturnType<typeof publicKeys.getPublicKeyFromLedger>
      >);
      mockGetStatus.mockResolvedValue({ isOK: true, status: { exists: true, keyVersion: 3 } });
      mockLoadKey.mockResolvedValue('NEW_PRIV_B64');
      const state = await getKeyMigrationState(UID);
      expect(state.state).toBe('migrated');
      expect(await isKeyResetPending(UID)).toBe(false);
      expect(await hasPendingNewKey(UID)).toBe(false);
    });
  });
});

describe('マーカー管理', () => {
  it('markMigrated/clearMigratedMarkerが対で機能する', async () => {
    await markMigrated(UID);
    expect(await AsyncStorage.getItem(`keyMigrated:${UID}`)).toBe('true');
    await clearMigratedMarker(UID);
    expect(await AsyncStorage.getItem(`keyMigrated:${UID}`)).toBeNull();
  });
});
