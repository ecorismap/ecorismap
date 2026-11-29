//@ts-ignore
import { EThree } from '@virgilsecurity/e3kit-browser';
import { ProjectType } from '../../types';
import { decryptSharedFile, encryptSharedFile } from './e3kit-browser';
import { splitStringsIntoChunksOfLen } from '../../utils/General';
import { FUNC_ENCRYPTION } from '../../constants/AppConstants';
import { gzip, unzip } from '../../utils/Zip';
import { gzipFile, unzipFile } from '../../utils/Zip';
import { auth, functions, httpsCallable } from '../firebase/firebase';
import { loadIdentityPrivateKey } from '../crypto/keyStorage';

//ToDo バックアップUI
//キーのリセット処理UI

let eThree: EThree;

/** API整合のための関数。Web版は findUsers をキャッシュしていないため実体は何もしない。 */
export const clearPublicKeyCache = () => {
  // no-op (Web版はキャッシュなし)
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
  const getToken = httpsCallable(functions, 'getVirgilJwt');
  //@ts-ignore
  const initializeFunction = () => getToken().then((result) => result.data.token);
  // ネイティブ版と同じ30秒の上限。上限が無いと、応答が返らないときに呼び出し元（ログイン・一覧の取得）が
  // 読み込み中のまま止まる
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('E3Kit initialization timeout')), 30000);
  });
  try {
    return await Promise.race([EThree.initialize(initializeFunction), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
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
      eThree = await createEThree();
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
  if (!FUNC_ENCRYPTION) return { isOK: true, state: '' };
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
    console.log(e);
    // 失敗したインスタンスを残すと isInitialized() が true になり、復元・登録の案内へ進めなくなる
    eThree = undefined as unknown as EThree;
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
    await eThree.cleanup();
    return { isOK: true };
  } catch (e) {
    console.log(e);
    return { isOK: false };
  }
};

// e3kit-browser の既定の保存先（EThree.prepareConstructorParams の DEFAULT_STORAGE_NAME /
// DEFAULT_GROUP_STORAGE_NAME）。グループ側は level-js が 'level-js-' を前置する。
const VIRGIL_IDB_NAMES = ['.virgil-local-storage', 'level-js-.virgil-group-storage'];

const deleteIndexedDb = (name: string) =>
  new Promise<void>((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => resolve();
      req.onerror = () => {
        console.log('[purgeLocalKeys] delete error', name, req.error);
        resolve();
      };
      // 他タブ等の接続が残っていると blocked になる。削除要求は接続が閉じた時点で実行されるため、
      // ここでは待たずに続行する（ログアウト処理を止めない）。
      req.onblocked = () => {
        console.log('[purgeLocalKeys] delete blocked', name);
        resolve();
      };
    } catch (e) {
      console.log('[purgeLocalKeys] delete exception', name, e);
      resolve();
    }
  });

/**
 * 明示的ログアウト専用のローカル鍵削除フォールバック。
 * cleanupEncryptKey() は eThree 未初期化（再読み込み直後など）だと何も消さないため、
 * そのときだけ IndexedDB の保存実体を直接削除する。初期化済みなら cleanup が消しているので触らない。
 */
export const purgeLocalKeys = async (): Promise<void> => {
  if (!FUNC_ENCRYPTION) return;
  if (eThree !== undefined) return;
  if (typeof indexedDB === 'undefined') return;
  await Promise.all(VIRGIL_IDB_NAMES.map(deleteIndexedDb));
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
  try {
    if (!FUNC_ENCRYPTION) {
      return JSON.parse(unzip(dataString[0]));
    }

    // 照会名義は groupOwnerUid（チケットの保管名義＝プロジェクトオーナー）。
    // userId はデータ所有者で、署名検証（findUsers）にのみ使う。
    const { isOK, group } = await loadGroup(groupId, groupOwnerUid ?? userId);
    if (!isOK || group === undefined) {
      throw new Error('no group for encryption');
    }
    const publicKey = await eThree.findUsers(userId);
    const dataArray = await Promise.all(
      dataString.map((d) => group.decrypt(d, publicKey, encryptedAt) as Promise<string>)
    );
    const data = JSON.parse(dataArray.join(''));
    return data;
  } catch (e) {
    console.log(e);
    //一部のメンバーのデータがローテーションのため復号できない場合がある。
    //他の処理は継続させるためにundefineを返す。
    return undefined;
  }
};

/**
 * DEK 秘密鍵を指定メンバーの公開鍵でラップする（Web版）。詳細は e3kit.ts を参照。
 */
export const wrapDEKForMember = async (dekPrivateKeyB64: string, memberUid: string): Promise<string> => {
  if (!FUNC_ENCRYPTION) return dekPrivateKeyB64;
  if (!(await ensureGroupCrypto())) throw new Error('E3Kit not initialized');
  const memberCard = await eThree.findUsers(memberUid);
  const wrapped = await eThree.authEncrypt(dekPrivateKeyB64, memberCard);
  return wrapped as string;
};

/**
 * 自分宛てにラップされた DEK 秘密鍵を開封する（Web版）。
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
    const wrapperCard = await eThree.findUsers(wrapperUid);
    const dekPrivateKeyB64 = await eThree.authDecrypt(wrapped, wrapperCard, encryptedAt);
    return dekPrivateKeyB64 as string;
  } catch (e) {
    console.log('[unwrapDEK] error', e);
    return undefined;
  }
};

export const encryptFileEThreeRN = () => {};
export const encryptFileEThree = async (uri: string) => {
  try {
    if (!FUNC_ENCRYPTION) return { encdata: await gzipFile(uri), key: '' };
    const response = await fetch(uri);
    const blob = await response.blob();
    const { encryptedSharedFile, fileKey } = await encryptSharedFile(blob);

    return {
      encdata: encryptedSharedFile,
      key: fileKey,
    };
  } catch (e) {
    console.log(e);
    return { encdata: undefined, key: undefined };
  }
};

export const decryptFileEThreeRN = () => {};
export const decryptFileEThree = async (file: Blob, key: string) => {
  try {
    if (!FUNC_ENCRYPTION) return { decdata: await unzipFile(file) };
    const decryptedData = await decryptSharedFile(file, key);
    return { decdata: decryptedData };
  } catch (e) {
    console.log(e);
    return { decdata: undefined };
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

export const loadGroup = async (groupId: string, owner: ProjectType['ownerUid']) => {
  if (!FUNC_ENCRYPTION) return { isOK: true };
  try {
    if (!(await ensureGroupCrypto())) return { isOK: false };
    //console.log(groupId, owner);
    let group = await eThree.getGroup(groupId);
    if (group === null) {
      const ownerCard = await eThree.findUsers(owner);
      group = await eThree.loadGroup(groupId, ownerCard);
    } else {
      await group.update();
    }
    return { isOK: true, group };
  } catch (e: any) {
    console.log('loadGroup error:', e);
    return { isOK: false, group: undefined };
  }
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
    const card = await eThree.findUsers(userId);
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
    .catch((e: any) => {
      if (e.name === 'PrivateKeyNoBackupError') return false;
      if (e.name === 'WrongKeyknoxPasswordError') return true;
      throw e;
    });
};

export const hasRegisterdUser = async (userId: string | null) => {
  if (userId === null) return false;
  if (!FUNC_ENCRYPTION) {
    return true;
  } else {
    if (!(await ensureEThreeInstance())) throw new Error('E3Kit not initialized');
    return eThree
      .findUsers(userId)
      .then(() => true)
      .catch((e: any) => {
        if (e.name === 'UsersNotFoundError') return false;
        throw e;
      });
  }
};
