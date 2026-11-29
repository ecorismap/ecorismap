import { initCrypto, VirgilCrypto } from 'virgil-crypto';

/**
 * PINバックアップの中身を開ける（アプリの identity.web.ts の decryptWithKeyMaterial と同じ）。
 * 確認用スクリプト専用。コネクタ本体はPINを扱わない（設計書3章）ので src/ には置かない。
 * 呼ぶ前に src/crypto.ts の initializeCrypto() で wasm を初期化しておくこと。
 */
export const decryptWithKeyMaterial = async (encB64: string, keyMaterialB64: string): Promise<string> => {
  await initCrypto();
  const vc = new VirgilCrypto();
  const keyPair = vc.generateKeysFromKeyMaterial(Buffer.from(keyMaterialB64, 'base64'));
  return vc.decrypt(Buffer.from(encB64, 'base64'), keyPair.privateKey).toString('utf8');
};
