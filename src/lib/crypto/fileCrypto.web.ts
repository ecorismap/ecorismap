import { decryptSharedFile, encryptSharedFile } from './sharedFileCrypto';
import { FUNC_ENCRYPTION } from '../../constants/AppConstants';
import { gzipFile, unzipFile } from '../../utils/Zip';

/**
 * ファイル（写真・辞書・PDF）の暗号化（Web版）。詳細は fileCrypto.ts を参照。
 */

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
