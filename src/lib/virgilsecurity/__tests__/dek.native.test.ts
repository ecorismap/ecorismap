/**
 * dek.ts（ネイティブ版）の復号で、暗号文をライブラリへどう渡すかのテスト。
 * 暗号の計算そのものはネイティブ側なので、ここではライブラリを差し替えて、渡し方と結果の組み立てだけを確かめる。
 */
import { Buffer } from 'buffer';
import { virgilCrypto } from 'react-native-virgil-crypto';
import { decryptWithDEK, encryptWithDEK } from '../dek';

// 差し替えの「暗号」: 平文(utf8)の Buffer をそのまま返す／受け取る。文字列で受け取ったら base64 として読む
// （実物のライブラリも、文字列は base64 として、Buffer はそのまま扱う）
jest.mock('react-native-virgil-crypto', () => {
  const { Buffer: B } = jest.requireActual('buffer');
  return {
    virgilCrypto: {
      importPrivateKey: jest.fn((raw: unknown) => ({ raw })),
      importPublicKey: jest.fn((raw: unknown) => ({ raw })),
      encrypt: jest.fn((data: string) => B.from(data, 'utf8')),
      decrypt: jest.fn((data: unknown) => (typeof data === 'string' ? B.from(data, 'base64') : B.from(data as Uint8Array))),
    },
  };
});

const mockDecrypt = virgilCrypto.decrypt as unknown as jest.Mock;
const defaultDecrypt = mockDecrypt.getMockImplementation();

beforeEach(() => {
  jest.clearAllMocks();
  mockDecrypt.mockImplementation(defaultDecrypt);
});

describe('decryptWithDEK（ネイティブ版）', () => {
  it('暗号文は base64 の文字列のまま渡す（Buffer に展開して渡さない）', async () => {
    const encdata = await encryptWithDEK({ name: 'P', note: 'あいう' }, 'PUB');

    const data = await decryptWithDEK(encdata, 'PRIV');

    expect(data).toEqual({ name: 'P', note: 'あいう' });
    expect(mockDecrypt).toHaveBeenCalledTimes(encdata.length);
    mockDecrypt.mock.calls.forEach(([chunk], i) => {
      expect(typeof chunk).toBe('string');
      expect(chunk).toBe(encdata[i]);
    });
  });

  it('複数のチャンクに分かれたデータも、順につないで元に戻す', async () => {
    const big = { text: 'あ'.repeat(30000), list: Array.from({ length: 500 }, (_, i) => ({ i })) };
    const encdata = await encryptWithDEK(big, 'PUB');
    expect(encdata.length).toBeGreaterThan(1);

    expect(await decryptWithDEK(encdata, 'PRIV')).toEqual(big);
  });

  it('文字列のままでは読めなかったチャンクは、Buffer に展開して渡し直す', async () => {
    const encdata = await encryptWithDEK({ name: 'P' }, 'PUB');
    mockDecrypt.mockImplementation((data: unknown) => {
      if (typeof data === 'string') throw new Error('invalid base64');
      return Buffer.from(data as Uint8Array);
    });

    expect(await decryptWithDEK(encdata, 'PRIV')).toEqual({ name: 'P' });
    expect(mockDecrypt).toHaveBeenCalledTimes(encdata.length * 2);
    expect(Buffer.isBuffer(mockDecrypt.mock.calls[1][0])).toBe(true);
  });

  it('どちらの渡し方でも復号できなければ、これまでどおり例外を投げる', async () => {
    mockDecrypt.mockImplementation(() => {
      throw new Error('wrong key');
    });

    await expect(decryptWithDEK(['AAAA'], 'PRIV')).rejects.toThrow('wrong key');
  });
});
