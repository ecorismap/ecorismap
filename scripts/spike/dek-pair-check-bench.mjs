// registerProjectKey がサーバーで行う「DEK秘密鍵と dekPublicKey が対か」の確認の速さを測る試作。
// 設計は docs/SERVER_MANAGED_KEY_DESIGN.md の3章・9章。
// 鍵はアプリと同じ virgil-crypto 4.2.2 で作り、次の2通りで確かめる:
//   A. functions が持っている virgil-crypto 5.x（wasmの初期化が要る）
//   B. Node標準の crypto だけ（Virgilなし）
// 実行（アプリのリポジトリ直下から、Node 22で）: node scripts/spike/dek-pair-check-bench.mjs
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import path from 'node:path';

const appRequire = createRequire(path.resolve('package.json'));
const funcRequire = createRequire(path.resolve('../functions/package.json'));
const ms = (from) => Number(process.hrtime.bigint() - from) / 1e6;
const N = 200;

// --- 鍵をアプリと同じ版で作る（src/lib/virgilsecurity/dek.ts の createProjectDEK と同じ手順）
const app = appRequire('virgil-crypto');
// 4.x のwasm読み込みは、Node 18以降のグローバル fetch があるとファイルパスを fetch しようとして失敗する。
// 鍵を作るためだけの読み込みなので、その間だけ fetch を隠す（計測対象の A では隠さない）
const savedFetch = globalThis.fetch;
globalThis.fetch = undefined;
await app.initCrypto();
globalThis.fetch = savedFetch;
const appCrypto = new app.VirgilCrypto();
const keys = Array.from({ length: N }, () => {
  const pair = appCrypto.generateKeys();
  return {
    publicKey: appCrypto.exportPublicKey(pair.publicKey).toString('base64'),
    privateKey: appCrypto.exportPrivateKey(pair.privateKey).toString('base64'),
  };
});
console.log(`鍵 ${N} 組を virgil-crypto ${appRequire('virgil-crypto/package.json').version} で作成`);
console.log(`  秘密鍵 ${Buffer.from(keys[0].privateKey, 'base64').length} バイト / 公開鍵 ${Buffer.from(keys[0].publicKey, 'base64').length} バイト`);

// --- A. functions の virgil-crypto
let t = process.hrtime.bigint();
const fv = funcRequire('virgil-crypto');
const loadMs = ms(t);
t = process.hrtime.bigint();
await fv.initCrypto();
const funcCrypto = new fv.VirgilCrypto();
const initMs = ms(t);
const checkVirgil = (priv, pub) => {
  try {
    const privateKey = funcCrypto.importPrivateKey(Buffer.from(priv, 'base64'));
    const derived = funcCrypto.exportPublicKey(funcCrypto.extractPublicKey(privateKey));
    return derived.toString('base64') === Buffer.from(pub, 'base64').toString('base64');
  } catch {
    return false;
  }
};

// --- B. Node標準のcryptoだけ
const checkNode = (priv, pub) => {
  try {
    const privateKey = crypto.createPrivateKey({ key: Buffer.from(priv, 'base64'), format: 'der', type: 'pkcs8' });
    const derived = crypto.createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
    return derived.equals(Buffer.from(pub, 'base64'));
  } catch {
    return false;
  }
};

const bench = (name, check) => {
  let t0 = process.hrtime.bigint();
  const first = check(keys[0].privateKey, keys[0].publicKey);
  const firstMs = ms(t0);
  t0 = process.hrtime.bigint();
  let ok = 0;
  for (const k of keys) if (check(k.privateKey, k.publicKey)) ok++;
  const total = ms(t0);
  // 対でない組（隣の鍵の公開鍵）と、壊れた入力は必ず偽になること
  let wrong = 0;
  for (let i = 0; i < N; i++) if (check(keys[i].privateKey, keys[(i + 1) % N].publicKey)) wrong++;
  const garbage = check('AAAA', keys[0].publicKey) || check(keys[0].publicKey, keys[0].publicKey);
  console.log(`${name}: 対の判定 ${ok}/${N} 正 / 別の鍵を対と誤認 ${wrong} / 壊れた入力を通す ${garbage}`);
  console.log(`  1件目 ${firstMs.toFixed(2)} ms（${first}）、${N}件 ${total.toFixed(1)} ms（1件 ${(total / N).toFixed(3)} ms）`);
};

console.log(`\nA. functions の virgil-crypto ${funcRequire('virgil-crypto/package.json').version}`);
console.log(`  読み込み ${loadMs.toFixed(0)} ms + wasm初期化 ${initMs.toFixed(0)} ms（コールドスタートごとに1回）`);
bench('  virgil', checkVirgil);
console.log('\nB. Node標準の crypto（Virgilなし、初期化なし）');
bench('  node', checkNode);
