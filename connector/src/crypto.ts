import { initCrypto, VirgilCrypto } from 'virgil-crypto';

/**
 * 識別鍵とDEKの暗号処理。
 * アプリの src/lib/crypto/identity.web.ts と src/lib/virgilsecurity/dek.web.ts を写したもの
 * （アプリ側は React Native 向けの import を含み Node でそのまま読めないため。形式は同一）。
 * 本実装では共通モジュールへ切り出して両方から使う（docs/CLAUDE_CONNECTOR_DESIGN.md 7章）。
 */

const CHUNK_LEN = 20000;

export type ExportedKeyPair = { publicKey: string; privateKey: string };

let cryptoInstance: VirgilCrypto | undefined;
const getCrypto = async (): Promise<VirgilCrypto> => {
  if (!cryptoInstance) {
    // virgil-crypto の wasm 読み込みは、fetch があるとブラウザと見なしてファイルパスを fetch しようとして失敗する。
    // 初期化の間だけ fetch を隠して、Node のファイル読み込みに回す
    const originalFetch = globalThis.fetch;
    (globalThis as { fetch?: typeof fetch }).fetch = undefined;
    try {
      await initCrypto();
    } finally {
      globalThis.fetch = originalFetch;
    }
    cryptoInstance = new VirgilCrypto();
  }
  return cryptoInstance;
};

/** wasm の初期化を先に済ませる（fetch を隠す区間を、通信が始まる前に終わらせるため起動時に呼ぶ）。 */
export const initializeCrypto = async (): Promise<void> => {
  await getCrypto();
};

export const generateKeyPair = async (): Promise<ExportedKeyPair> => {
  const vc = await getCrypto();
  const keyPair = vc.generateKeys();
  return {
    publicKey: vc.exportPublicKey(keyPair.publicKey).toString('base64'),
    privateKey: vc.exportPrivateKey(keyPair.privateKey).toString('base64'),
  };
};

/** DEK秘密鍵をメンバー宛てに包む（seed用。アプリの authEncryptWithKeys と同じ）。 */
export const authEncryptWithKeys = async (
  payload: string,
  myPrivateKeyB64: string,
  recipientPublicKeyB64: string
): Promise<string> => {
  const vc = await getCrypto();
  const myPrivateKey = vc.importPrivateKey(Buffer.from(myPrivateKeyB64, 'base64'));
  const myPublicKey = vc.extractPublicKey(myPrivateKey);
  const recipientPublicKey = vc.importPublicKey(Buffer.from(recipientPublicKeyB64, 'base64'));
  return vc.signAndEncrypt(payload, myPrivateKey, [recipientPublicKey, myPublicKey], true).toString('base64');
};

/** 自分宛てに包まれたものを開け、包んだ人の署名を確かめる。合わなければ例外。 */
export const authDecryptWithKeys = async (
  wrapped: string,
  myPrivateKeyB64: string,
  wrapperPublicKeyB64s: string[]
): Promise<string> => {
  const vc = await getCrypto();
  const myPrivateKey = vc.importPrivateKey(Buffer.from(myPrivateKeyB64, 'base64'));
  const wrapperPublicKeys = wrapperPublicKeyB64s.map((b64) => vc.importPublicKey(Buffer.from(b64, 'base64')));
  return vc.decryptAndVerify(Buffer.from(wrapped, 'base64'), myPrivateKey, wrapperPublicKeys).toString('utf8');
};

/**
 * DEK秘密鍵が、プロジェクトに平文で置かれたDEK公開鍵と対になっているか。
 * keys/{uid} はメンバーも書けるため、開封できただけでは本物のDEKとは限らない。
 */
export const isDEKKeyPair = async (dekPrivateKeyB64: string, dekPublicKeyB64: string): Promise<boolean> => {
  try {
    const vc = await getCrypto();
    const privateKey = vc.importPrivateKey(Buffer.from(dekPrivateKeyB64, 'base64'));
    const derived = vc.exportPublicKey(vc.extractPublicKey(privateKey));
    return derived.toString('base64') === Buffer.from(dekPublicKeyB64, 'base64').toString('base64');
  } catch {
    return false;
  }
};

/** seed用。アプリの encryptWithDEK と同じ（JSON→2万字ごとに分割→それぞれ暗号化）。 */
export const encryptWithDEK = async (data: unknown, dekPublicKeyB64: string): Promise<string[]> => {
  const vc = await getCrypto();
  const publicKey = vc.importPublicKey(Buffer.from(dekPublicKeyB64, 'base64'));
  const dataString = JSON.stringify(data);
  const chunks: string[] = [];
  for (let i = 0; i < dataString.length; i += CHUNK_LEN) chunks.push(dataString.slice(i, i + CHUNK_LEN));
  return chunks.map((chunk) => vc.encrypt(chunk, publicKey).toString('base64'));
};

export const decryptWithDEK = async <T = unknown>(encdata: string[], dekPrivateKeyB64: string): Promise<T> => {
  const vc = await getCrypto();
  const privateKey = vc.importPrivateKey(Buffer.from(dekPrivateKeyB64, 'base64'));
  const parts = encdata.map((chunk) => vc.decrypt(Buffer.from(chunk, 'base64'), privateKey).toString('utf8'));
  return JSON.parse(parts.join('')) as T;
};

/** 秘密鍵から公開鍵（base64）を求める。受け取った鍵が公開鍵台帳の現行鍵と対かを確かめるのに使う。 */
export const extractPublicKeyB64 = async (privateKeyB64: string): Promise<string> => {
  const vc = await getCrypto();
  const privateKey = vc.importPrivateKey(Buffer.from(privateKeyB64, 'base64'));
  return vc.exportPublicKey(vc.extractPublicKey(privateKey)).toString('base64');
};

/**
 * 写真などのファイルを、ファイルごとの秘密鍵（記録の中の key・base64）で復号する。
 * アプリの src/lib/crypto/sharedFileCrypto.ts の decryptSharedFile と同じ（64KBずつ流し込む）。
 * 端末（ネイティブ）で暗号化したファイルも、Web版はこの方法で読んでいる。
 */
export const decryptFileWithKey = async (data: Uint8Array, fileKeyB64: string): Promise<Buffer> => {
  const vc = await getCrypto();
  const privateKey = vc.importPrivateKey(Buffer.from(fileKeyB64, 'base64'));
  const decipher = vc.createStreamDecipher(privateKey);
  try {
    // 型定義の版（アプリ側のテストからも読まれる）に左右されないよう、Uint8Array として扱う
    const parts: Uint8Array[] = [];
    const CHUNK = 64 * 1024;
    for (let i = 0; i < data.length; i += CHUNK) parts.push(new Uint8Array(decipher.update(data.subarray(i, i + CHUNK) as unknown as Buffer)));
    parts.push(new Uint8Array(decipher.final()));
    return Buffer.concat(parts);
  } finally {
    decipher.dispose();
  }
};

/** seed用。ファイルごとの鍵を作って暗号化する（アプリの encryptSharedFile と同じ）。 */
export const encryptFileWithNewKey = async (data: Uint8Array): Promise<{ encrypted: Buffer; fileKey: string }> => {
  const vc = await getCrypto();
  const keyPair = vc.generateKeys();
  const cipher = vc.createStreamCipher(keyPair.publicKey);
  try {
    const parts: Uint8Array[] = [new Uint8Array(cipher.start())];
    const CHUNK = 64 * 1024;
    for (let i = 0; i < data.length; i += CHUNK) parts.push(new Uint8Array(cipher.update(data.subarray(i, i + CHUNK) as unknown as Buffer)));
    parts.push(new Uint8Array(cipher.final()));
    return { encrypted: Buffer.concat(parts), fileKey: vc.exportPrivateKey(keyPair.privateKey).toString('base64') };
  } finally {
    cipher.dispose();
  }
};
