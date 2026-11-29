/**
 * Claudeコネクタ（connector/）が、アプリの書いた暗号文を読めることの突き合わせ。
 * コネクタはアプリの暗号処理を写して持っている（connector/src/crypto.ts・chunks.ts）ため、
 * アプリ側の実装（identity.web / dek.web / selectCompleteGenerationDocs）と食い違えば、ここで落ちる。
 * native 版との形式の互換は identityCrypto.compat.test.ts が担保している。
 */
import { generateIdentityKeyPair, authEncryptWithKeys, authDecryptWithKeys } from '../../crypto/identity.web';
import { createProjectDEK, encryptWithDEK, decryptWithDEK, isDEKKeyPair } from '../../virgilsecurity/dek.web';
import * as connector from '../../../../connector/src/crypto';
import { assembleChunkGroups, selectCompleteGenerationDocs as connectorSelect } from '../../../../connector/src/chunks';
import type { DataFS as ConnectorDataFS } from '../../../../connector/src/types';

const nodeUtil = require('util');

beforeAll(() => {
  // jest-expo の TextDecoder は utf-16le 非対応のため Node 標準実装へ差し替え（wasm初期化用）
  (global as any).TextDecoder = nodeUtil.TextDecoder;
  (global as any).TextEncoder = nodeUtil.TextEncoder;
});

// 分割（2万字ごと）をまたぐ大きさで、日本語・絵文字（サロゲートペア）を含む記録
const records = Array.from({ length: 300 }, (_, i) => ({
  id: `record-${i}`,
  userId: 'uid',
  displayName: '調査員🦅',
  visible: true,
  redraw: false,
  coords: { latitude: 35 + i * 0.001, longitude: 139 + i * 0.001, altitude: null },
  field: { 種名: i % 2 === 0 ? 'オオタカ' : 'ノスリ', 個体数: i, メモ: '林縁を旋回𠮷' },
  updatedAt: 1764374400000 + i,
}));

describe('アプリが書いた暗号文をコネクタが読める', () => {
  test('DEKで暗号化したデータ（複数チャンク）', async () => {
    const dek = await createProjectDEK();
    const encdata = await encryptWithDEK({ data: records }, dek.publicKey);
    expect(encdata.length).toBeGreaterThan(1);
    expect(await connector.decryptWithDEK(encdata, dek.privateKey)).toEqual({ data: records });
  });

  test('メンバー宛てに包んだDEKを開け、包んだ人を検証できる', async () => {
    const admin = await generateIdentityKeyPair();
    const member = await generateIdentityKeyPair();
    const other = await generateIdentityKeyPair();
    const dek = await createProjectDEK();

    const wrapped = await authEncryptWithKeys(dek.privateKey, admin.privateKey, member.publicKey);
    expect(await connector.authDecryptWithKeys(wrapped, member.privateKey, [admin.publicKey])).toBe(dek.privateKey);
    await expect(connector.authDecryptWithKeys(wrapped, member.privateKey, [other.publicKey])).rejects.toBeDefined();
    await expect(connector.authDecryptWithKeys(wrapped, other.privateKey, [admin.publicKey])).rejects.toBeDefined();
  });

  test('鍵の開封からデータの復号までを通す', async () => {
    const admin = await generateIdentityKeyPair();
    const member = await generateIdentityKeyPair();
    const dek = await createProjectDEK();
    const wrapped = await authEncryptWithKeys(dek.privateKey, admin.privateKey, member.publicKey);
    const encdata = await encryptWithDEK({ name: '猛禽類調査', abstract: '' }, dek.publicKey);

    const opened = await connector.authDecryptWithKeys(wrapped, member.privateKey, [admin.publicKey]);
    expect(await connector.isDEKKeyPair(opened, dek.publicKey)).toBe(true);
    expect(await connector.decryptWithDEK(encdata, opened)).toEqual({ name: '猛禽類調査', abstract: '' });
  });
});

describe('コネクタの写しがアプリと同じ結果を返す', () => {
  test('逆向き（コネクタが書いたものをアプリが読む）', async () => {
    const admin = await connector.generateKeyPair();
    const member = await connector.generateKeyPair();
    const dek = await connector.generateKeyPair();
    const wrapped = await connector.authEncryptWithKeys(dek.privateKey, admin.privateKey, member.publicKey);
    const encdata = await connector.encryptWithDEK({ data: records }, dek.publicKey);

    expect(await authDecryptWithKeys(wrapped, member.privateKey, [admin.publicKey])).toBe(dek.privateKey);
    expect(await decryptWithDEK(encdata, dek.privateKey)).toEqual({ data: records });
    // 分割位置もアプリと同じ（同じ入力なら同じチャンク数）
    expect(encdata.length).toBe((await encryptWithDEK({ data: records }, dek.publicKey)).length);
  });

  test('DEKの対の判定', async () => {
    const a = await createProjectDEK();
    const b = await createProjectDEK();
    for (const [priv, pub] of [
      [a.privateKey, a.publicKey],
      [a.privateKey, b.publicKey],
      ['broken', a.publicKey],
    ]) {
      expect(await connector.isDEKKeyPair(priv, pub)).toBe(await isDEKKeyPair(priv, pub));
    }
  });
});

describe('世代の選択がアプリと同じ', () => {
  // firestore.ts は Firebase の初期化を伴うので、必要な関数だけを実体のまま取り出す
  const { selectCompleteGenerationDocs: appSelect } = jest.requireActual('../../firebase/firestore') as {
    selectCompleteGenerationDocs: <T extends { data: () => unknown }>(docs: T[]) => T[];
  };

  // 再現できる乱数（失敗したとき同じ並びで調べられるように）
  const random = (() => {
    let seed = 20261129;
    return () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
  })();
  const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)];

  const randomDocs = (): ConnectorDataFS[] =>
    Array.from({ length: 1 + Math.floor(random() * 14) }, (_, i) => {
      const chunkCount = pick([undefined, 1, 2, 3]);
      return {
        userId: pick(['u1', 'u2']),
        layerId: pick(['l1', 'l2']),
        permission: pick(['PUBLIC', 'COMMON', 'PRIVATE'] as const),
        encdata: [`doc-${i}`],
        encryptedAt: { seconds: pick([10, 20, 30]), nanoseconds: pick([0, 500]) },
        chunkIndex: pick([undefined, 0, 1, 2]),
        ...(chunkCount !== undefined ? { chunkCount } : {}),
      };
    });

  test('書きかけ・消し損ね・古い形式が混ざった500通りで、採用するdocが一致する', () => {
    for (let round = 0; round < 500; round++) {
      const docs = randomDocs();
      const fromApp = appSelect(docs.map((d) => ({ data: () => d }))).map((snap) => (snap.data() as ConnectorDataFS).encdata[0]);
      const fromConnector = connectorSelect(docs).map((d) => d.encdata[0]);
      expect(fromConnector).toEqual(fromApp);
    }
  });

  test('連結の順番は chunkIndex 順', () => {
    const base = { userId: 'u', layerId: 'l', permission: 'PUBLIC' as const, encryptedAt: { seconds: 1, nanoseconds: 0 }, chunkCount: 3 };
    const docs = [2, 0, 1].map((chunkIndex) => ({ ...base, chunkIndex, encdata: [`c${chunkIndex}a`, `c${chunkIndex}b`] }));
    expect(assembleChunkGroups(docs)[0].encdata).toEqual(['c0a', 'c0b', 'c1a', 'c1b', 'c2a', 'c2b']);
  });
});
