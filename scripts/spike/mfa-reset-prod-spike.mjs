// 運営者用の解除スクリプト（scripts/reset-mfa.js）を、実際のプロジェクトで確かめる試作。
// エミュレータは TOTP と validSince（全端末のログインを切る）に対応していないため、そこだけ本番で見る。
// 管理用APIで確認済みの一時的な利用者を作り、TOTPを登録して2つのログインを用意し、
// reset-mfa.js を実行して、登録が外れたこと・古いログインが使えないこと・パスワードだけで入り直せることを確かめる。
// 最後に必ずその利用者を消す。
// 実行（リポジトリ直下から）。環境変数は mfa-totp-prod-spike.mjs と同じ:
//   MFA_SPIKE_PROJECT=<プロジェクトID> MFA_SPIKE_API_KEY=<WebのAPIキー> \
//   MFA_SPIKE_APP_ID=<WebアプリのID> MFA_SPIKE_APPCHECK_DEBUG_TOKEN=<登録済みのデバッグトークン> \
//   MFA_SPIKE_TOKEN=$(gcloud auth print-access-token) node scripts/spike/mfa-reset-prod-spike.mjs
// APIキーやトークンは引数・出力に出さない（環境変数で渡す）。
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';

const PID = process.env.MFA_SPIKE_PROJECT;
const KEY = process.env.MFA_SPIKE_API_KEY;
const TOKEN = process.env.MFA_SPIKE_TOKEN;
// ブラウザ用のAPIキーは参照元の制限があるので、許可済みのドメインを名乗る
const REFERER = process.env.MFA_SPIKE_REFERER || `https://${PID}.web.app/`;
if (!PID || !KEY || !TOKEN) throw new Error('MFA_SPIKE_PROJECT / MFA_SPIKE_API_KEY / MFA_SPIKE_TOKEN が要る');

const IDT = 'https://identitytoolkit.googleapis.com';
const redact = (s) => String(s).replaceAll(KEY, '<key>').replaceAll(TOKEN, '<token>');

// App Check: 開発用のデバッグトークンを、App Checkのトークンに引き換える（Web版の開発サーバーがしているのと同じ）
let appCheckToken;
if (process.env.MFA_SPIKE_APPCHECK_DEBUG_TOKEN && process.env.MFA_SPIKE_APP_ID) {
  const res = await fetch(
    `https://firebaseappcheck.googleapis.com/v1/projects/${PID}/apps/${process.env.MFA_SPIKE_APP_ID}:exchangeDebugToken?key=${KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Referer: REFERER },
      body: JSON.stringify({ debug_token: process.env.MFA_SPIKE_APPCHECK_DEBUG_TOKEN }),
    }
  );
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`App Checkの引き換えに失敗: ${res.status} ${redact(json?.error?.message ?? '')}`);
  appCheckToken = json.token;
  console.log('App Checkのトークンを取得');
}
const appCheckHeader = () => (appCheckToken ? { 'X-Firebase-AppCheck': appCheckToken } : {});
const call = async (url, body, admin = false) => {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(admin ? { Authorization: `Bearer ${TOKEN}`, 'x-goog-user-project': PID } : { Referer: REFERER, ...appCheckHeader() }),
    },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(redact(`${new URL(url).pathname} -> ${res.status} ${json?.error?.message ?? ''}`));
    err.body = json;
    throw err;
  }
  return json;
};
const client = (path, body) => call(`${IDT}${path}?key=${KEY}`, body);
const admin = (path, body) => call(`${IDT}/v1/projects/${PID}${path}`, body, true);

const claims = (idToken) => JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8')).firebase ?? {};
const show = (label, idToken) => {
  const f = claims(idToken);
  console.log(`  [${label}] sign_in_second_factor=${f.sign_in_second_factor ?? '(なし)'}`);
  return f.sign_in_second_factor;
};
const refresh = async (refreshToken) => {
  const res = await fetch(`https://securetoken.googleapis.com/v1/token?key=${KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Referer: REFERER, ...appCheckHeader() },
    body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: refreshToken }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(redact(`token -> ${res.status} ${json?.error?.message ?? ''}`));
  return json.id_token;
};

// RFC 6238（SHA-1・6桁・30秒）
const base32Decode = (s) => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of s.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, '0');
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
};
const totp = (secretB32, at = Date.now()) => {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const h = crypto.createHmac('sha1', base32Decode(secretB32)).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1000000).padStart(6, '0');
};
const sleep = (msec) => new Promise((r) => setTimeout(r, msec));


const tryRefresh = async (label, refreshToken) => {
  try {
    const idToken = await refresh(refreshToken);
    const factor = claims(idToken).sign_in_second_factor ?? '(なし)';
    console.log(`  [${label}] 更新できた（sign_in_second_factor=${factor}）`);
    return `更新できた（second_factor=${factor}）`;
  } catch (e) {
    console.log(`  [${label}] 更新できない: ${e.message}`);
    return `拒否（${e.message.replace(/^token -> /, '')}）`;
  }
};
// 手元のIDトークン（有効期限は1時間）が、解除のあともサーバーに通るか
const tryLookup = async (label, idToken) => {
  try {
    await client('/v1/accounts:lookup', { idToken });
    console.log(`  [${label}] IDトークンはまだ通る`);
    return '通る';
  } catch (e) {
    console.log(`  [${label}] IDトークンは通らない: ${e.body?.error?.message ?? e.message}`);
    return `拒否（${e.body?.error?.message ?? e.message}）`;
  }
};
const signInWithTotp = async (email, password, secret) => {
  let pending;
  try {
    pending = await client('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
  } catch (e) {
    pending = e.body ?? {};
  }
  return client('/v2/accounts/mfaSignIn:finalize', {
    mfaPendingCredential: pending.mfaPendingCredential,
    mfaEnrollmentId: pending.mfaInfo[0].mfaEnrollmentId,
    totpVerificationInfo: { verificationCode: totp(secret) },
  });
};

const email = `mfa-reset-spike-${crypto.randomBytes(6).toString('hex')}@example.com`;
const password = crypto.randomBytes(18).toString('base64url');
let localId;
const result = {};
try {
  console.log('■ 管理用APIで確認済みの一時的な利用者を作る');
  ({ localId } = await admin('/accounts', { email, password, emailVerified: true, displayName: 'mfa-reset-spike' }));
  console.log(`  作成: ${email}`);

  console.log('■ ログインA（登録前からの端末）→ TOTPを登録');
  const a = await client('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
  const start = await client('/v2/accounts/mfaEnrollment:start', { idToken: a.idToken, totpEnrollmentInfo: {} });
  const info = start.totpSessionInfo;
  await client('/v2/accounts/mfaEnrollment:finalize', {
    idToken: a.idToken,
    displayName: '認証アプリ',
    totpVerificationInfo: { sessionInfo: info.sessionInfo, verificationCode: totp(info.sharedSecretKey) },
  });

  console.log('■ ログインB（二段階認証を通った端末）。同じコードは使えないので次の30秒を待つ');
  await sleep(31000);
  const b = await signInWithTotp(email, password, info.sharedSecretKey);
  result['解除前: Bの印'] = show('B', b.idToken) ?? null;
  result['解除前: Aを更新'] = await tryRefresh('A', a.refreshToken);
  result['解除前: Bを更新'] = await tryRefresh('B', b.refreshToken);

  // validSince は秒単位。解除より前に出たログインだとはっきり分かるよう、少し空ける
  await sleep(2000);

  console.log('■ reset-mfa.js を --execute なしで実行（何も変えないはず）');
  const run = (args) =>
    spawnSync(process.execPath, ['scripts/reset-mfa.js', ...args], {
      env: { ...process.env, TOKEN, MFA_PROJECT: PID },
      encoding: 'utf8',
    });
  const dry = run(['reset', email, '--reason', '試作: 本番での動作確認']);
  console.log(redact(dry.stdout + dry.stderr).split('\n').map((l) => `  | ${l}`).join('\n'));
  result['--executeなし: Bを更新'] = await tryRefresh('B', b.refreshToken);

  console.log('■ reset-mfa.js を --execute 付きで実行');
  const exec = run(['reset', email, '--reason', '試作: 本番での動作確認', '--execute']);
  console.log(redact(exec.stdout + exec.stderr).split('\n').map((l) => `  | ${l}`).join('\n'));
  result['スクリプトの終了コード'] = exec.status;

  console.log('■ 解除のあと');
  const after = await admin('/accounts:lookup', { localId: [localId] });
  result['残っている要素'] = (after.users?.[0]?.mfaInfo ?? []).length;
  console.log(`  残っている要素: ${result['残っている要素']} 件`);
  result['解除後: Aを更新'] = await tryRefresh('A', a.refreshToken);
  result['解除後: Bを更新'] = await tryRefresh('B', b.refreshToken);
  result['解除後: Bの手元のIDトークン'] = await tryLookup('B', b.idToken);

  console.log('■ パスワードだけでログインし直す');
  await sleep(1500);
  try {
    const c = await client('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
    result['解除後: パスワードだけ'] = c.idToken ? `入れた（second_factor=${show('C', c.idToken) ?? 'なし'}）` : '二段階目を求められた';
    if (c.refreshToken) result['解除後: 新しいログインを更新'] = await tryRefresh('C', c.refreshToken);
  } catch (e) {
    result['解除後: パスワードだけ'] = `入れない（${e.body?.error?.message ?? e.message}）`;
  }
  console.log(`  ${result['解除後: パスワードだけ']}`);
} catch (e) {
  console.log(`失敗: ${redact(e.message)}`);
  result['失敗'] = redact(e.message);
} finally {
  if (localId) {
    try {
      await admin('/accounts:delete', { localId });
      console.log('■ 一時的な利用者を消した');
      result['後始末'] = '削除済み';
    } catch (e) {
      console.log(`■ 利用者の削除に失敗: ${redact(e.message)}（localId=${localId}）`);
      result['後始末'] = `削除失敗 localId=${localId}`;
    }
  }
}
console.log('\n==== まとめ ====');
console.log(JSON.stringify(result, null, 2));
