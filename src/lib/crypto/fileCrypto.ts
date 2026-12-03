import { virgilCrypto } from 'react-native-virgil-crypto';
import { Buffer } from 'buffer';
import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { FUNC_ENCRYPTION } from '../../constants/AppConstants';
import { compressFileToTempUri, decompressFileToTempUri } from '../../utils/Zip';

/**
 * ファイル（写真・辞書・PDF）の暗号化（ネイティブ版）。
 * ファイルごとに使い捨ての鍵ペアを作り、端末内の暗号ライブラリで暗号化する。通信はしない。
 * 鍵（秘密鍵のbase64）は呼び出し側がプロジェクトのデータと一緒に保存する。
 */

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
