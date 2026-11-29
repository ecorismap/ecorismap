import { EThree } from '@virgilsecurity/e3kit-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';
import { ProjectType } from '../../types';
import { virgilCrypto } from 'react-native-virgil-crypto';
import { Buffer } from 'buffer';
import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { splitStringsIntoChunksOfLen } from '../../utils/General';
import { FUNC_ENCRYPTION } from '../../constants/AppConstants';
import { compressFileToTempUri, decompressFileToTempUri, gzip, unzip } from '../../utils/Zip';
import { auth, functions, httpsCallable, firebaseReady } from '../firebase/firebase';
import { loadIdentityPrivateKey } from '../crypto/keyStorage';

let eThree: EThree;

// 公開鍵のキャッシュ（findUsersのPromiseをキャッシュして並列呼び出しを防ぐ）
const publicKeyCache = new Map<string, Promise<any>>();
// グループのキャッシュ（loadGroupのPromiseをキャッシュして並列呼び出しを防ぐ）
const groupCache = new Map<string, Promise<{ isOK: boolean; group?: any }>>();

export const clearPublicKeyCache = () => {
  publicKeyCache.clear();
  groupCache.clear();
};

// キャッシュ付きfindUsers
const findUsersWithCache = async (userId: string): Promise<any> => {
  const cached = publicKeyCache.get(userId);
  if (cached) {
    return cached;
  }
  const promise = eThree.findUsers(userId);
  publicKeyCache.set(userId, promise);
  // 失敗を保持すると通信が一度途切れただけで以後ずっと失敗するため、rejectされたら捨てて再試行可能にする
  promise.catch(() => {
    if (publicKeyCache.get(userId) === promise) publicKeyCache.delete(userId);
  });
  return promise;
};

// ---------------------------------------------------------------------------
// 必要になったときだけの初期化（脱Virgil）
// 鍵の状態（登録済みか・端末に鍵があるか・バックアップがあるか）は台帳とKMSで判定するので
//（src/lib/crypto/readiness.ts）、移行済みの利用者は initializeUser を通らない。
// eThree が要るのは旧グループ暗号と、台帳に無い相手のCard照会だけ。その入口でここを呼ぶ。
// initializeUser と違い、Virgil への登録・バックアップの照会はしない。
// ---------------------------------------------------------------------------

// 端末に鍵があることまで確かめたインスタンス。別のインスタンスに替わったら確かめ直す
let groupReadyInstance: EThree | undefined;
let instancePromise: Promise<boolean> | undefined;
let instanceFailedAt = 0;
// 作れなかった直後に、チャンクごと・メンバーごとに作り直しを試みて待たせないための間隔
const INSTANCE_RETRY_MS = 60000;

const createEThree = async (): Promise<EThree> => {
  await firebaseReady;
  const getToken = httpsCallable(functions, 'getVirgilJwt');
  //@ts-ignore
  const initializeFunction = () => getToken().then((result) => result.data.token);
  // タイムアウトを設定（30秒）
  const timeoutPromise = new Promise((_, reject) =>
    setTimeout(() => reject(new Error('E3Kit initialization timeout')), 30000)
  );
  //@ts-ignore
  return (await Promise.race([EThree.initialize(initializeFunction, { AsyncStorage }), timeoutPromise])) as EThree;
};

/**
 * 現在のユーザーの eThree を用意する（端末の鍵は問わない）。Virgil への照会はしない。
 * Card照会の前と、e3kit 側に残っている鍵を取り出す前（exportLocalIdentityKey）に使う。
 */
export const ensureEThreeInstance = async (): Promise<boolean> => {
  const uid = auth?.currentUser?.uid;
  if (!uid) return false;
  if (eThree !== undefined && eThree.identity === uid) return true;
  if (instancePromise) return instancePromise;
  if (Date.now() - instanceFailedAt < INSTANCE_RETRY_MS) return false;
  instancePromise = (async () => {
    try {
      const created = await createEThree();
      clearPublicKeyCache();
      eThree = created;
      return true;
    } catch (e) {
      console.log('[ensureEThreeInstance] error', e);
      instanceFailedAt = Date.now();
      return false;
    }
  })().finally(() => {
    instancePromise = undefined;
  });
  return instancePromise;
};

/**
 * 旧グループ暗号を使える状態にする（eThree があり、端末に識別鍵がある）。
 * 移行済みの端末で e3kit 側に鍵が無ければ、新しい保管領域の鍵を書き写す（同じ鍵。形式も同じ）。
 */
export const ensureGroupCrypto = async (): Promise<boolean> => {
  if (!FUNC_ENCRYPTION) return true;
  if (eThree !== undefined && groupReadyInstance === eThree) return true;
  if (!(await ensureEThreeInstance())) return false;
  try {
    const instance = eThree;
    if (!(await instance.hasLocalPrivateKey())) {
      const stored = await loadIdentityPrivateKey(instance.identity);
      if (stored === undefined) return false;
      await instance.keyEntryStorage.save({ name: instance.identity, value: stored });
    }
    groupReadyInstance = instance;
    return true;
  } catch (e) {
    console.log('[ensureGroupCrypto] error', e);
    return false;
  }
};

/**
 * eThree があり、端末に識別鍵があることまで確かめてあるか。
 * isInitialized() はインスタンスの有無しか見ないので、Card照会のためだけに作ったインスタンス
 *（鍵なし）でも true になる。「鍵があるので先へ進んでよい」の判定にはこちらを使う。
 */
export const isKeyReady = (): boolean => {
  if (!FUNC_ENCRYPTION) return true;
  return eThree !== undefined && groupReadyInstance === eThree;
};

export const isInitialized = (): boolean => {
  if (!FUNC_ENCRYPTION) return true;
  if (eThree === undefined) return false;
  
  try {
    // eThreeが実際に有効かどうか同期的にチェック
    // 注: hasLocalPrivateKeyは非同期なので、ここでは基本的なチェックのみ
    // 詳細なチェックはinitializeUser内で行われる
    return eThree !== undefined && typeof eThree.encrypt === 'function';
  } catch (e) {
    return false;
  }
};

export const initializeUser = async (userId: string) => {
  if (!FUNC_ENCRYPTION) return { isOK: true, message: '' };
  // 強制ログアウト経路ではインスタンスが破棄されないため、別アカウントでログインすると
  // 前ユーザー名義の eThree が残る（前ユーザーの鍵で署名・復号してしまう）。
  // ローカル鍵は消さずに（同一端末で戻ったとき再入力不要にするため）参照とキャッシュだけ捨てて作り直す。
  // 照合先は引数ではなくFirebaseの現ユーザー: 呼び出し側の一部(useE3kitGroup)は project.ownerUid を渡すため、
  // 引数と比べるとメンバーがプロジェクトを開くたびに再初期化されてしまう。
  const currentUid = auth?.currentUser?.uid;
  if (eThree !== undefined && currentUid !== undefined && eThree.identity !== currentUid) {
    eThree = undefined as unknown as EThree;
    clearPublicKeyCache();
  }
  // eThreeが既に正常に初期化されているかチェック
  if (eThree !== undefined) {
    try {
      // ローカル鍵の有無まで確認する（呼び出し成功だけで正常と判定すると、
      // 鍵なしセッションでisOK:trueを返してしまい後続の復号が全滅する）
      const hasKey = await eThree.hasLocalPrivateKey();
      if (hasKey) {
        groupReadyInstance = eThree;
        return { isOK: true, message: '' };
      }
      // 鍵がない場合はフル初期化パスで正確な状態(not-localkey等)を判定させる
      eThree = undefined as any;
    } catch (e) {
      // eThreeが無効な場合は再初期化を続行
      console.log('eThree is invalid, reinitializing...');
      eThree = undefined as any;
    }
  }
  try {
    eThree = await createEThree();

    const hasRegistered = await hasRegisterdUser(userId);
    if (!hasRegistered) {
      return { isOK: false, message: 'not-registered' };
    }

    const hasPrivateKey = await eThree.hasLocalPrivateKey();
    if (!hasPrivateKey) {
      return { isOK: false, message: 'not-localkey' };
    }

    const hasBackup = await hasPrivateKeyBackup();
    if (!hasBackup) {
      return { isOK: false, message: 'not-backup' };
    }

    groupReadyInstance = eThree;
    return { isOK: true, message: '' };
  } catch (e: any) {
    console.log('[initializeUser] Error:', e);
    // エラー時はeThreeをクリア
    eThree = undefined as any;
    return { isOK: false, message: e.message || e };
  }
};

export const registEncrypt = async (backupPassword: string) => {
  if (!FUNC_ENCRYPTION) return { isOK: true };
  try {
    if (!(await ensureEThreeInstance())) throw new Error('E3Kit not initialized');
    await eThree.register();
    await eThree.backupPrivateKey(backupPassword);
    return { isOK: true };
  } catch (e) {
    console.log(e);
    return { isOK: false };
  }
};

export const backupEncryptKey = async (backupPassword: string) => {
  if (!FUNC_ENCRYPTION) return { isOK: true };
  try {
    if (!(await ensureEThreeInstance())) throw new Error('E3Kit not initialized');
    await eThree.backupPrivateKey(backupPassword);
    return { isOK: true };
  } catch (e) {
    console.log(e);
    return { isOK: false };
  }
};

export const cleanupEncryptKey = async () => {
  if (!FUNC_ENCRYPTION) return { isOK: true };
  try {
    if (eThree && typeof eThree.cleanup === 'function') {
      await eThree.cleanup();
    }
    // E3Kitの状態をリセット
    eThree = undefined as any;
    return { isOK: true };
  } catch (e) {
    console.log('[cleanupEncryptKey] Error:', e);
    // エラーが発生しても状態をリセット
    eThree = undefined as any;
    return { isOK: false };
  }
};

/**
 * 明示的ログアウト専用の確実なローカル鍵削除フォールバック。
 * cleanupEncryptKey() は eThree 未初期化（再起動直後・オフライン等）だと何も消さないため、
 * e3kit-native の保存実体（Keychainの単一service + AsyncStorageのグループチケット）を直接削除する。
 * 鍵はKeyknox/KMSバックアップから復元可能なので、消しすぎても次回PIN入力が必要になる以上の影響はない。
 * 注: serviceは全identity共有のため、同一端末の別アカウントのe3kitローカル鍵も消える（PINで復元可能）。
 */
export const purgeLocalKeys = async (): Promise<void> => {
  if (!FUNC_ENCRYPTION) return;
  try {
    await Keychain.resetGenericPassword({ service: 'com.virgilsecurity.keys' });
  } catch (e) {
    console.log('[purgeLocalKeys] keychain error', e);
  }
  try {
    const keys = await AsyncStorage.getAllKeys();
    const groupKeys = keys.filter((k) => k.includes('.virgil-group-storage'));
    if (groupKeys.length > 0) await AsyncStorage.multiRemove(groupKeys);
  } catch (e) {
    console.log('[purgeLocalKeys] group storage error', e);
  }
  eThree = undefined as any;
};

export const deleteEncryptKey = async () => {
  if (!FUNC_ENCRYPTION) return { isOK: true };
  try {
    if (!(await ensureEThreeInstance())) throw new Error('E3Kit not initialized');
    await eThree.resetPrivateKeyBackup();
    await eThree.unregister();
    return { isOK: true };
  } catch (e) {
    console.log(e);
    return { isOK: false };
  }
};

export const resetEncryptKey = async () => {
  if (!FUNC_ENCRYPTION) return { isOK: true };
  try {
    if (!(await ensureEThreeInstance())) throw new Error('E3Kit not initialized');
    await eThree.resetPrivateKeyBackup();
    await eThree.cleanup();
    await eThree.rotatePrivateKey();
    return { isOK: true };
  } catch (e) {
    console.log(e);
    return { isOK: false };
  }
};

export const restoreEncryptKey = async (backupPassword: string): Promise<{ isOK: boolean; message: string }> => {
  if (!FUNC_ENCRYPTION) return { isOK: true, message: '' };
  try {
    if (!(await ensureEThreeInstance())) throw new Error('E3Kit not initialized');
    await eThree.restorePrivateKey(backupPassword);
    return { isOK: true, message: '' };
  } catch (e: any) {
    console.log(e);
    if (e?.name === 'WrongKeyknoxPasswordError') return { isOK: false, message: 'wrong-password' };
    return { isOK: false, message: 'error' };
  }
};

export const changeEncryptPassword = async (oldPassword: string, newPassword: string) => {
  if (!FUNC_ENCRYPTION) return { isOK: true };
  try {
    if (!(await ensureEThreeInstance())) throw new Error('E3Kit not initialized');
    await eThree.changePassword(oldPassword, newPassword);
    return { isOK: true };
  } catch (e) {
    console.log(e);
    return { isOK: false };
  }
};

export const verifyEncryptPassword = async (password: string): Promise<{ isOK: boolean; message: string }> => {
  if (!FUNC_ENCRYPTION) return { isOK: true, message: '' };
  try {
    if (!(await ensureEThreeInstance())) throw new Error('E3Kit not initialized');
    // 同一パスワードのchangePasswordはkeyknoxのpull(=検証)+再pushになるため、PINの検証として使える
    await eThree.changePassword(password, password);
    return { isOK: true, message: '' };
  } catch (e: any) {
    console.log(e);
    if (e?.name === 'WrongKeyknoxPasswordError') return { isOK: false, message: 'wrong-password' };
    return { isOK: false, message: 'error' };
  }
};

export const encryptEThree = async (data: any, userId: string, groupId: string, groupOwnerUid?: string) => {
  try {
    if (!FUNC_ENCRYPTION) {
      return [gzip(JSON.stringify(data))];
    }

    if (!(await ensureGroupCrypto())) {
      throw new Error('E3Kit not initialized');
    }

    // グループチケットは作成者（プロジェクトオーナー）名義で保管されるため、照会名義には
    // groupOwnerUid を使う。userId（データ所有者）で照会すると本人がオーナーの場合しか見つからない。
    const { isOK, group } = await loadGroup(groupId, groupOwnerUid ?? userId);
    if (!isOK || group === undefined) {
      throw new Error('no group for encryption');
    }
    const dataString = JSON.stringify(data);
    //e3kitで暗号化は30000バイトの制限がある。文字列のlengthと違うので安全に20000にしてある
    const dataArray = splitStringsIntoChunksOfLen(dataString, 20000);
    return await Promise.all(dataArray.map((d) => group.encrypt(d) as Promise<string>));
  } catch (e: any) {
    //暗号化できない場合はdecと違い問題なのでエラーを返す
    throw new Error(e.message);
  }
};

export const decryptEThree = async (
  encryptedAt: Date,
  dataString: string[],
  userId: string,
  groupId: string,
  groupOwnerUid?: string
) => {
  // const perfStart = performance.now();
  try {
    if (!FUNC_ENCRYPTION) {
      return JSON.parse(unzip(dataString[0]));
    }

    // eThreeを用意できない場合（Virgilに届かない・端末に鍵が無い）はundefinedを返す
    if (!(await ensureGroupCrypto())) {
      console.log('[decryptEThree] E3Kit not initialized');
      return undefined;
    }

    // const loadGroupStart = performance.now();
    // 復号化は読み取りのみなのでskipUpdate=trueで高速化。
    // 照会名義は groupOwnerUid（チケットの保管名義＝プロジェクトオーナー）。
    // userId はデータ所有者で、署名検証（findUsers）にのみ使う。
    const { isOK, group } = await loadGroup(groupId, groupOwnerUid ?? userId, true);
    // const loadGroupEnd = performance.now();
    if (!isOK || group === undefined) {
      throw new Error('no group for encryption');
    }

    // 公開鍵をキャッシュから取得（Promiseをキャッシュして並列呼び出しを1回に集約）
    // const findUsersStart = performance.now();
    // const cacheHit = publicKeyCache.has(userId);
    const publicKey = await findUsersWithCache(userId);
    // const findUsersEnd = performance.now();

    // const decryptStart = performance.now();
    const dataArray = await Promise.all(
      dataString.map((d) => group.decrypt(d, publicKey, encryptedAt) as Promise<string>)
    );
    // const decryptEnd = performance.now();

    const data = JSON.parse(dataArray.join(''));
    // const perfEnd = performance.now();
    // console.log(`[PERF] decryptEThree(${groupId.slice(0, 8)}): total=${(perfEnd - perfStart).toFixed(0)}ms, loadGroup=${(loadGroupEnd - loadGroupStart).toFixed(0)}ms, findUsers=${(findUsersEnd - findUsersStart).toFixed(0)}ms${cacheHit ? '(cached)' : ''}, decrypt=${(decryptEnd - decryptStart).toFixed(0)}ms`);
    return data;
  } catch (e) {
    console.log(e);
    //一部のメンバーのデータがローテーションのため復号できない場合がある。
    //他の処理は継続させるためにundefineを返す。
    return undefined;
  }
};

/**
 * DEK（プロジェクトデータ鍵）の秘密鍵を、指定メンバーの公開鍵でラップする。
 * eThree.authEncrypt を使うため、現ユーザー（ラップ実行者＝管理者）の署名付きで暗号化され、
 * メンバーは authDecrypt で開封できる。保存側は wrapperUid と encryptedAt を併せて記録すること。
 * @returns ラップ済み文字列（base64）。
 */
export const wrapDEKForMember = async (dekPrivateKeyB64: string, memberUid: string): Promise<string> => {
  if (!FUNC_ENCRYPTION) return dekPrivateKeyB64;
  if (!(await ensureGroupCrypto())) throw new Error('E3Kit not initialized');
  const memberCard = await findUsersWithCache(memberUid);
  const wrapped = await eThree.authEncrypt(dekPrivateKeyB64, memberCard);
  return wrapped as string;
};

/**
 * 自分宛てにラップされた DEK 秘密鍵を開封する。
 * @param wrapped ラップ済み文字列
 * @param wrapperUid ラップを実行したユーザー（署名検証用）
 * @param encryptedAt ラップ時刻（ラップ実行者の鍵ローテーション対応）
 * @returns DEK 秘密鍵（base64）。開封できない場合は undefined。
 */
export const unwrapDEK = async (
  wrapped: string,
  wrapperUid: string,
  encryptedAt?: Date
): Promise<string | undefined> => {
  if (!FUNC_ENCRYPTION) return wrapped;
  if (!(await ensureGroupCrypto())) {
    console.log('[unwrapDEK] E3Kit not initialized');
    return undefined;
  }
  try {
    const wrapperCard = await findUsersWithCache(wrapperUid);
    const dekPrivateKeyB64 = await eThree.authDecrypt(wrapped, wrapperCard, encryptedAt);
    return dekPrivateKeyB64 as string;
  } catch (e) {
    console.log('[unwrapDEK] error', e);
    return undefined;
  }
};

export const encryptFileEThree = async (
  uri: string
): Promise<
  | {
      encdata: Blob | File;
      key: undefined;
    }
  | {
      encdata: Blob | File;
      key: string;
    }
  | {
      encdata: undefined;
      key: undefined;
    }
> => {
  // Blobを扱うWeb専用の経路。ネイティブは encryptFileEThreeRN を使う。黙って undefined を返すと
  // 呼び出し側で「暗号化失敗」と区別できず原因が埋もれるため、誤って呼ばれたら明示的に失敗させる。
  throw new Error(`encryptFileEThree is web-only (native: use encryptFileEThreeRN, uri length=${uri.length})`);
};
// 暗号化ファイルの出力先。iOSのreact-native-virgil-cryptoはoutputPath省略時に拡張子なしの一時ファイルを作る
//（Androidは入力の拡張子を引き継ぐ）。RNFB StorageのiOS版はputFileのcontentTypeを拡張子だけで決め、
// metadataで渡したcontentTypeも上書きするため、拡張子が無いとapplication/octet-streamになり
// Storage Rules（写真はimage/png・image/jpegのみ）で拒否される。iOSもAndroidと同じく入力の拡張子を付ける
export const encryptedOutputPath = (inputUri: string): string | undefined => {
  if (Platform.OS !== 'ios') return undefined;
  const fileName = inputUri.split(/[?#]/)[0].split('/').pop() ?? '';
  const dot = fileName.lastIndexOf('.');
  const ext = dot > 0 ? fileName.slice(dot + 1) : '';
  const suffix = /^[A-Za-z0-9]{1,8}$/.test(ext) ? `.${ext}` : '';
  const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${FileSystem.cacheDirectory}enc_${id}${suffix}`;
};

export const encryptFileEThreeRN = async (uri: string) => {
  try {
    if (!FUNC_ENCRYPTION) {
      const zipUri = await compressFileToTempUri(uri);
      return { encUri: zipUri, key: '' };
    }
    const keypair = virgilCrypto.generateKeys();
    const encryptedFilePath = await virgilCrypto.encryptFile({
      inputPath: uri,
      outputPath: encryptedOutputPath(uri),
      publicKeys: keypair.publicKey,
    });

    return {
      encUri: encryptedFilePath,
      key: Buffer.from(virgilCrypto.exportPrivateKey(keypair.privateKey) as Uint8Array).toString('base64'),
    };
  } catch (e) {
    console.log(e);
    return { encUri: undefined, key: undefined };
  }
};
export const decryptFileEThree = async (
  file: Blob,
  key: string
): Promise<
  | {
      decdata: Blob;
    }
  | {
      decdata: undefined;
    }
> => {
  // encryptFileEThree と同じ理由で、ネイティブから誤って呼ばれたら明示的に失敗させる。
  throw new Error(
    `decryptFileEThree is web-only (native: use decryptFileEThreeRN, size=${file.size}, hasKey=${key !== ''})`
  );
};

export const decryptFileEThreeRN = async (uri: string, key: string) => {
  try {
    if (!FUNC_ENCRYPTION) {
      const unzipUri = await decompressFileToTempUri(uri);
      return { decUri: unzipUri };
    }
    const decryptedFilePath = await virgilCrypto.decryptFile({
      inputPath: uri,
      outputPath: undefined,
      privateKey: virgilCrypto.importPrivateKey(key),
    });
    return { decUri: decryptedFilePath };
  } catch (e) {
    console.log(e);
    return { decUri: undefined };
  }
};

export const createGroup = async (groupId: string, members: ProjectType['membersUid']) => {
  if (!FUNC_ENCRYPTION) return { isOK: true };
  try {
    if (!(await ensureEThreeInstance())) throw new Error('E3Kit not initialized');
    const participants = await eThree.findUsers(members);
    await eThree.createGroup(groupId, participants);
    return { isOK: true };
  } catch (e) {
    return { isOK: false };
  }
};

export const deleteGroup = async (groupId: string) => {
  if (!FUNC_ENCRYPTION) return { isOK: true };
  try {
    if (!(await ensureEThreeInstance())) throw new Error('E3Kit not initialized');
    await eThree.deleteGroup(groupId);
    return { isOK: true };
  } catch (e) {
    return { isOK: false };
  }
};

export const addGroupMembers = async (groupId: string, ownerUid: string, membersUid: string[]) => {
  if (!FUNC_ENCRYPTION) return { isOK: true };
  try {
    if (!(await ensureEThreeInstance())) throw new Error('E3Kit not initialized');
    const newParticipant = await eThree.findUsers(membersUid);
    const { isOK, group } = await loadGroup(groupId, ownerUid);
    if (!isOK || group === undefined) {
      return { isOK: false };
    }
    await group.add(newParticipant);
    return { isOK: true };
  } catch (e) {
    console.log(e);
    if (`${e}`.indexOf('Participant(s) have already been added') !== -1) return { isOK: true };
    return { isOK: false };
  }
};

export const reAddGroupMember = async (groupId: string, ownerUid: string, memberUid: string) => {
  if (!FUNC_ENCRYPTION) return { isOK: true };
  try {
    if (!(await ensureEThreeInstance())) throw new Error('E3Kit not initialized');
    const newParticipant = await eThree.findUsers(memberUid);
    const { isOK, group } = await loadGroup(groupId, ownerUid);
    if (!isOK || group === undefined) {
      return { isOK: false };
    }

    await group.reAdd(newParticipant);
    return { isOK: true };
  } catch (e) {
    console.log(e);
    return { isOK: false };
  }
};

export const deleteGroupMembers = async (groupId: string, ownerUid: string, membersUid: string[]) => {
  if (!FUNC_ENCRYPTION) return { isOK: true };
  try {
    if (!(await ensureEThreeInstance())) throw new Error('E3Kit not initialized');
    const existingParticipant = await eThree.findUsers(membersUid);
    const { isOK, group } = await loadGroup(groupId, ownerUid);
    if (!isOK || group === undefined) {
      return { isOK: false };
    }

    await group.remove(existingParticipant);
    return { isOK: true };
  } catch (e: any) {
    console.log(e);
    if (e.name === 'UsersNotFoundError') {
      return { isOK: true };
    } else if (`${e}`.indexOf('Attempted to remove non-existent group participants') !== -1) {
      return { isOK: true };
    } else {
      return { isOK: false };
    }
  }
};

// 内部のloadGroup実装（キャッシュなし）
const loadGroupInternal = async (
  groupId: string,
  owner: ProjectType['ownerUid'],
  skipUpdate = false
): Promise<{ isOK: boolean; group?: any }> => {
  if (!FUNC_ENCRYPTION) return { isOK: true };
  try {
    if (!(await ensureGroupCrypto())) return { isOK: false, group: undefined };
    //console.log(groupId, owner);
    let group = await eThree.getGroup(groupId);
    if (group === null) {
      const ownerCard = await findUsersWithCache(owner);
      group = await eThree.loadGroup(groupId, ownerCard);
    } else if (!skipUpdate) {
      // skipUpdate=trueの場合、group.update()をスキップして高速化
      await group.update();
    }
    return { isOK: true, group };
  } catch (e: any) {
    console.log('loadGroup error:', e);
    return { isOK: false, group: undefined };
  }
};

// キャッシュ付きloadGroup（並列呼び出しを1回に集約）
// skipUpdate=true: プロジェクト一覧取得など、読み取りのみの場合に高速化
export const loadGroup = async (
  groupId: string,
  owner: ProjectType['ownerUid'],
  skipUpdate = false
): Promise<{ isOK: boolean; group?: any }> => {
  if (!FUNC_ENCRYPTION) return { isOK: true };

  const cacheKey = `${groupId}:${owner}:${skipUpdate}`;
  const cached = groupCache.get(cacheKey);
  if (cached) {
    return cached;
  }
  const promise = loadGroupInternal(groupId, owner, skipUpdate);
  groupCache.set(cacheKey, promise);
  // loadGroupInternal は例外を isOK:false に変換して返す。失敗結果を保持すると再試行できないため捨てる
  promise.then(
    (result) => {
      if (!result.isOK && groupCache.get(cacheKey) === promise) groupCache.delete(cacheKey);
    },
    () => {
      if (groupCache.get(cacheKey) === promise) groupCache.delete(cacheKey);
    }
  );
  return promise;
};

/**
 * ローカル保管中の識別鍵ペアを base64 でエクスポートする（脱Virgil移行用）。
 * e3kit は秘密鍵を keyEntryStorage に name=identity(uid)・value=base64 で保存している。
 * eThree 未初期化・鍵なし・エラー時は undefined。
 */
export const exportLocalIdentityKey = async (
  userId: string
): Promise<{ privateKey: string; publicKey: string } | undefined> => {
  if (!FUNC_ENCRYPTION) return undefined;
  try {
    if (!eThree) return undefined;
    const entry = await eThree.keyEntryStorage.load(userId);
    if (!entry) return undefined;
    const privateKey = eThree.virgilCrypto.importPrivateKey(entry.value);
    const publicKey = eThree.virgilCrypto.extractPublicKey(privateKey);
    return {
      privateKey: entry.value,
      publicKey: eThree.virgilCrypto.exportPublicKey(publicKey).toString('base64'),
    };
  } catch (e) {
    console.log('[exportLocalIdentityKey] error', e);
    return undefined;
  }
};

/**
 * 識別秘密鍵を e3kit のローカル鍵ストレージへ書き込む（脱Virgil移行用）。
 * KMSバックアップから復元した端末で、旧グループ暗号の dual-read を旧PINなしで
 * 動かすために使う（e3kit は keyEntryStorage の鍵をそのまま利用できる）。
 */
export const importLocalIdentityKey = async (userId: string, privateKeyB64: string): Promise<boolean> => {
  if (!FUNC_ENCRYPTION) return false;
  try {
    if (!eThree) return false;
    const existing = await eThree.keyEntryStorage.load(userId);
    if (existing) return true; // 既にあれば触らない
    await eThree.keyEntryStorage.save({ name: userId, value: privateKeyB64 });
    return true;
  } catch (e) {
    console.log('[importLocalIdentityKey] error', e);
    return false;
  }
};

/** 自分のVirgilカードのエクスポート文字列を返す（台帳の監査用フィールド向け）。 */
export const exportOwnCard = async (userId: string): Promise<string | undefined> => {
  if (!FUNC_ENCRYPTION) return undefined;
  try {
    if (!eThree) return undefined;
    const card = await findUsersWithCache(userId);
    return eThree.cardManager.exportCardAsString(card);
  } catch (e) {
    console.log('[exportOwnCard] error', e);
    return undefined;
  }
};

export const hasPrivateKeyBackup = async () => {
  if (!FUNC_ENCRYPTION) return true;
  // This code is taken from a comment on vigril slack
  // we use underscore because we enforce the backup PIN will always be at least 4 chars
  return eThree
    .restorePrivateKey('_')
    .then(() => true)
    .catch((e) => {
      if (e.name === 'PrivateKeyNoBackupError') return false;
      if (e.name === 'WrongKeyknoxPasswordError') return true;
      throw e;
    });
};

export const hasRegisterdUser = async (userId: string | null) => {
  if (userId === null) return false;
  if (!FUNC_ENCRYPTION) {
    //ToDo 登録ユーザーのチェックはできるはず。
    return true;
  } else {
    if (!(await ensureEThreeInstance())) throw new Error('E3Kit not initialized');
    return eThree
      .findUsers(userId)
      .then(() => true)
      .catch((e) => {
        if (e.name === 'UsersNotFoundError') return false;
        throw e;
      });
  }
};
