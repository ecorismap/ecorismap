/***
 * ブラウザで、ファイルごとの使い捨ての鍵ペアでファイルを暗号化する（Web版の写真・辞書・PDF）。
 * 計算は端末内の virgil-crypto だけで行い、通信はしない。もとは E3Kit の次の実装を参考にしたもの
 * https://github.com/VirgilSecurity/virgil-e3kit-js/blob/22e867b5efe3057274640e817da09572f275023c/packages/e3kit-browser/src/EThree.ts
 */
import { VirgilCrypto, initCrypto } from 'virgil-crypto';
import { Buffer } from 'buffer';
import { processFile, onChunkCallback } from './processFile';

// virgil-cryptoの初期化状態を管理
let isVirgilCryptoInitialized = false;

// virgil-cryptoを初期化する関数
async function ensureVirgilCryptoInitialized() {
  if (!isVirgilCryptoInitialized) {
    try {
      await initCrypto();
      isVirgilCryptoInitialized = true;
      console.log('VirgilCrypto initialized successfully');
    } catch (error) {
      console.error('Failed to initialize VirgilCrypto:', error);
      // 既に初期化されている場合のエラーは無視
      if (error && typeof error === 'object' && 'message' in error) {
        const message = error.message;
        if (typeof message === 'string' && (message.includes('already initialized') || message.includes('global instances'))) {
          isVirgilCryptoInitialized = true;
        } else {
          throw error;
        }
      }
    }
  }
}

// virgil-crypto が返す Buffer と、受け取るデータの型（E3Kitの型定義に頼らず、ここで必要な分だけ定義する）
export type NodeBuffer = InstanceType<typeof globalThis.Buffer>;
export type Data = Uint8Array | string;
const toData = (value: ArrayBuffer | string): Data => {
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  return value;
};

export const encryptSharedFile = async (file: File | Blob) => {
  //if (!FUNC_ENCRYPTION) return { encryptedSharedFile: file, fileKey: '' };
  const chunkSize = 64 * 1024;
  
  // virgil-cryptoを初期化
  await ensureVirgilCryptoInitialized();
  
  const virgilCrypto = new VirgilCrypto();
  const keypair = virgilCrypto.generateKeys();
  const streamCipher = virgilCrypto.createStreamCipher(keypair.publicKey);

  const encryptedChunksPromise = new Promise<NodeBuffer[]>((resolve, reject) => {
    const encryptedChunks: NodeBuffer[] = [];
    encryptedChunks.push(streamCipher.start());

    const onChunkCallback: onChunkCallback = (chunk) => {
      encryptedChunks.push(streamCipher.update(toData(chunk)));
    };

    const onFinishCallback = () => {
      encryptedChunks.push(streamCipher.final());
      resolve(encryptedChunks);
    };

    const onErrorCallback = (err: unknown) => {
      reject(err);
      streamCipher.dispose();
    };

    processFile({
      file,
      chunkSize,
      onChunkCallback,
      onFinishCallback,
      onErrorCallback,
    });
  });

  const encryptedChunks = await encryptedChunksPromise;
  const encryptedSharedFile = new Blob(encryptedChunks.map((chunk) => new Uint8Array(chunk)), { type: file.type });
  const exportedKey = virgilCrypto.exportPrivateKey(keypair.privateKey);

  return {
    encryptedSharedFile,
    fileKey: Buffer.from(new Uint8Array(exportedKey)).toString('base64'),
  };
};

export const decryptSharedFile = async (file: File | Blob, fileKey: string) => {
  //if (!FUNC_ENCRYPTION) return file;
  
  // virgil-cryptoを初期化
  await ensureVirgilCryptoInitialized();
  
  const virgilCrypto = new VirgilCrypto();
  const chunkSize = 64 * 1024;

  const privateKey = virgilCrypto.importPrivateKey(fileKey);
  const streamDecipher = virgilCrypto.createStreamDecipher(privateKey);

  const decryptedChunksPromise = new Promise<NodeBuffer[]>((resolve, reject) => {
    const decryptedChunks: NodeBuffer[] = [];

    const onChunkCallback: onChunkCallback = (chunk) => {
      decryptedChunks.push(streamDecipher.update(toData(chunk)));
    };

    const onFinishCallback = () => {
      decryptedChunks.push(streamDecipher.final());
      streamDecipher.dispose();
      resolve(decryptedChunks);
    };

    const onErrorCallback = (err: unknown) => {
      streamDecipher.dispose();
      reject(err);
    };

    processFile({
      file,
      chunkSize,
      onChunkCallback,
      onFinishCallback,
      onErrorCallback,
    });
  });

  const decryptedFile = await decryptedChunksPromise;

  return new Blob(decryptedFile.map((chunk) => new Uint8Array(chunk)), { type: file.type });
};
