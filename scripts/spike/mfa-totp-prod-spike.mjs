// TOTPの二段階認証を、実際のプロジェクトで確かめる試作（AuthエミュレータはTOTP未対応のため）。
// 管理用APIで確認済みの一時的な利用者を作り、TOTPの登録とログインを通して、最後に必ずその利用者を消す。
// 実行（リポジトリ直下から）:
//   MFA_SPIKE_PROJECT=<プロジェクトID> MFA_SPIKE_API_KEY=<WebのAPIキー> \
//   MFA_SPIKE_TOKEN=$(gcloud auth print-access-token) node scripts/spike/mfa-totp-prod-spike.mjs
// AuthenticationにApp Checkを強制しているプロジェクトでは、開発用のデバッグトークンも渡す:
//   MFA_SPIKE_APP_ID=<WebアプリのID> MFA_SPIKE_APPCHECK_DEBUG_TOKEN=<登録済みのデバッグトークン>
// APIキーやトークンは引数・出力に出さない（環境変数で渡す）。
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

const email = `mfa-spike-${crypto.randomBytes(6).toString('hex')}@example.com`;
const password = crypto.randomBytes(18).toString('base64url');
let localId;
const result = {};
try {
  console.log('■ 管理用APIで確認済みの一時的な利用者を作る');
  ({ localId } = await admin('/accounts', { email, password, emailVerified: true, displayName: 'mfa-spike' }));
  console.log(`  作成: ${email}`);

  console.log('■ パスワードだけでログイン（未登録）');
  const signedIn = await client('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
  result['未登録'] = show('パスワードだけ', signedIn.idToken) ?? null;

  console.log('■ TOTPを登録');
  const start = await client('/v2/accounts/mfaEnrollment:start', { idToken: signedIn.idToken, totpEnrollmentInfo: {} });
  const info = start.totpSessionInfo;
  console.log(`  応答の項目: ${Object.keys(info).join(', ')}`);
  console.log(`  桁数=${info.verificationCodeLength} 周期=${info.periodSec}秒 方式=${info.hashingAlgorithm} 秘密の長さ=${info.sharedSecretKey.length}文字`);
  const fin = await client('/v2/accounts/mfaEnrollment:finalize', {
    idToken: signedIn.idToken,
    displayName: '認証アプリ',
    totpVerificationInfo: { sessionInfo: info.sessionInfo, verificationCode: totp(info.sharedSecretKey) },
  });
  result['登録直後'] = show('登録の応答で返ったトークン', fin.idToken) ?? null;
  result['登録直後を更新'] = show('それを更新', await refresh(fin.refreshToken)) ?? null;
  result['登録前のセッションを更新'] = show('登録前のセッションを更新', await refresh(signedIn.refreshToken)) ?? null;

  console.log('■ パスワードでログインし直す（登録済み）');
  let pending;
  try {
    pending = await client('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
  } catch (e) {
    pending = e.body ?? {};
    console.log(`  応答: ${e.message}`);
  }
  console.log(`  トークンが出たか: ${pending.idToken ? '出た（二段階認証が求められていない）' : '出ない'} / 項目: ${Object.keys(pending).join(', ')}`);
  const enrollment = pending.mfaInfo?.[0];
  console.log(`  登録済みの要素: ${(pending.mfaInfo ?? []).map((m) => (m.totpInfo ? 'TOTP' : m.phoneInfo ? 'SMS' : '?')).join(' / ')}`);

  console.log('■ 違うコードで二段階目');
  try {
    await client('/v2/accounts/mfaSignIn:finalize', {
      mfaPendingCredential: pending.mfaPendingCredential,
      mfaEnrollmentId: enrollment.mfaEnrollmentId,
      totpVerificationInfo: { verificationCode: '000000' },
    });
    result['違うコード'] = '通ってしまった';
  } catch (e) {
    result['違うコード'] = `拒否（${e.body?.error?.message ?? e.message}）`;
  }
  console.log(`  ${result['違うコード']}`);

  console.log('■ 同じコードの使い回し（登録に使ったコードを、同じ30秒のうちにログインで使う）');
  const reused = totp(info.sharedSecretKey);
  try {
    const r = await client('/v2/accounts/mfaSignIn:finalize', {
      mfaPendingCredential: pending.mfaPendingCredential,
      mfaEnrollmentId: enrollment.mfaEnrollmentId,
      totpVerificationInfo: { verificationCode: reused },
    });
    result['直後のコード'] = `通った（sign_in_second_factor=${claims(r.idToken).sign_in_second_factor}）`;
    result['ログイン直後を更新'] = show('二段階認証でログイン→更新', await refresh(r.refreshToken)) ?? null;
  } catch (e) {
    result['直後のコード'] = `拒否（${e.body?.error?.message ?? e.message}）`;
    console.log(`  ${result['直後のコード']} → 次の30秒を待ってやり直す`);
    await sleep(31000);
    let p2;
    try {
      p2 = await client('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
    } catch (e2) {
      p2 = e2.body ?? {};
    }
    const r = await client('/v2/accounts/mfaSignIn:finalize', {
      mfaPendingCredential: p2.mfaPendingCredential,
      mfaEnrollmentId: p2.mfaInfo[0].mfaEnrollmentId,
      totpVerificationInfo: { verificationCode: totp(info.sharedSecretKey) },
    });
    result['次の周期のコード'] = show('二段階認証でログイン', r.idToken) ?? null;
    result['ログイン直後を更新'] = show('それを更新', await refresh(r.refreshToken)) ?? null;
  }
  console.log(`  ${result['直後のコード']}`);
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
