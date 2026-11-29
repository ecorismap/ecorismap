import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authDecryptWithKeys, authEncryptWithKeys, decryptWithDEK, encryptWithDEK, generateKeyPair, isDEKKeyPair } from '../src/crypto.js';

test('DEKで暗号化したものを復号できる（2万字を超えると分割される）', async () => {
  const dek = await generateKeyPair();
  const data = { text: 'あ'.repeat(45000) };
  const encdata = await encryptWithDEK(data, dek.publicKey);
  assert.equal(encdata.length, 3);
  assert.deepEqual(await decryptWithDEK(encdata, dek.privateKey), data);
});

test('包んだ人の公開鍵が違えば開けない', async () => {
  const [wrapper, member, other] = await Promise.all([generateKeyPair(), generateKeyPair(), generateKeyPair()]);
  const wrapped = await authEncryptWithKeys('dek', wrapper.privateKey, member.publicKey);
  assert.equal(await authDecryptWithKeys(wrapped, member.privateKey, [wrapper.publicKey]), 'dek');
  await assert.rejects(authDecryptWithKeys(wrapped, member.privateKey, [other.publicKey]));
});

test('対でないDEKは見分けられる', async () => {
  const [a, b] = await Promise.all([generateKeyPair(), generateKeyPair()]);
  assert.equal(await isDEKKeyPair(a.privateKey, a.publicKey), true);
  assert.equal(await isDEKKeyPair(a.privateKey, b.publicKey), false);
  assert.equal(await isDEKKeyPair('壊れた値', a.publicKey), false);
});

test('初期化のあと fetch は元に戻っている', async () => {
  await generateKeyPair();
  assert.equal(typeof globalThis.fetch, 'function');
});
