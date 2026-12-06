// 二段階認証（SMS・TOTP）の試作: Authエミュレータに対してREST APIで登録とログインを行い、
// IDトークンに firebase.sign_in_second_factor が入る場面を確かめる。
// 実行（9099が使用中でも動くよう、別ポートの設定を一時的に作る）:
//   D=$(mktemp -d) && echo '{"emulators":{"auth":{"port":9198},"ui":{"enabled":false},"hub":{"port":4498},"logging":{"port":4598}}}' > $D/firebase.json
//   npx firebase emulators:exec --only auth --project demo-mfa-spike --config $D/firebase.json "node $PWD/scripts/spike/mfa-emulator-spike.mjs"
// 結果は docs/SERVER_MANAGED_KEY_DESIGN.md の9章。TOTPはエミュレータが未対応なので失敗する（firebase-tools 15.20.0）。
import crypto from 'node:crypto';

const PID = process.env.GCLOUD_PROJECT || 'demo-ecorismap-test';
const HOST = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099'}`;
const IDT = `${HOST}/identitytoolkit.googleapis.com`;
const KEY = 'fake-api-key';

const call = async (method, url, body, admin = false) => {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(admin ? { Authorization: 'Bearer owner' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    const err = new Error(`${method} ${url.replace(HOST, '')} -> ${res.status} ${json?.error?.message ?? text}`);
    err.body = json;
    throw err;
  }
  return json;
};
const post = (path, body, admin) => call('POST', `${IDT}${path}?key=${KEY}`, body, admin);

const claimsOf = (idToken) => {
  const payload = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8'));
  return payload.firebase ?? {};
};
const show = (label, idToken) => {
  const f = claimsOf(idToken);
  console.log(
    `  [${label}] sign_in_provider=${f.sign_in_provider} sign_in_second_factor=${f.sign_in_second_factor ?? '(なし)'} second_factor_identifier=${f.second_factor_identifier ?? '(なし)'}`
  );
  return f;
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

const latestSmsCode = async (sessionInfo) => {
  const r = await call('GET', `${HOST}/emulator/v1/projects/${PID}/verificationCodes`);
  const hit = (r.verificationCodes ?? []).filter((v) => v.sessionInfo === sessionInfo).pop();
  if (!hit) throw new Error('SMSコードがエミュレータに見つからない');
  return hit.code;
};

const refresh = async (refreshToken) => {
  const r = await call('POST', `${HOST}/securetoken.googleapis.com/v1/token?key=${KEY}`, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });
  return { idToken: r.id_token, refreshToken: r.refresh_token };
};

const createVerifiedUser = async (email, password) => {
  const s = await post('/v1/accounts:signUp', { email, password, returnSecureToken: true });
  await post('/v1/accounts:sendOobCode', { requestType: 'VERIFY_EMAIL', idToken: s.idToken });
  const oob = await call('GET', `${HOST}/emulator/v1/projects/${PID}/oobCodes`);
  const code = oob.oobCodes.filter((o) => o.email === email && o.requestType === 'VERIFY_EMAIL').pop().oobCode;
  await post('/v1/accounts:update', { oobCode: code });
  // メール確認後のトークンを取り直す（二段階認証の登録にはメール確認済みが要る）
  return post('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
};

const results = {};
const step = async (name, fn) => {
  console.log(`\n■ ${name}`);
  try {
    results[name] = await fn();
  } catch (e) {
    results[name] = `失敗: ${e.message}`;
    console.log(`  失敗: ${e.message}`);
  }
};

// ---------------------------------------------------------------------------
await step('エミュレータで二段階認証（SMS・TOTP）を有効にする', async () => {
  const r = await call(
    'PATCH',
    `${IDT}/v2/projects/${PID}/config?updateMask=mfa`,
    {
      mfa: {
        state: 'ENABLED',
        enabledProviders: ['PHONE_SMS'],
        providerConfigs: [{ state: 'ENABLED', totpProviderConfig: { adjacentIntervals: 5 } }],
      },
    },
    true
  );
  console.log('  設定結果:', JSON.stringify(r.mfa));
  return 'OK';
});

const password = 'spike-password-1';

await step('SMS: 登録 → 登録直後のトークン → 更新後のトークン', async () => {
  const email = 'sms-user@example.com';
  const signedIn = await createVerifiedUser(email, password);
  show('登録前（パスワードだけでログイン）', signedIn.idToken);

  const start = await post('/v2/accounts/mfaEnrollment:start', {
    idToken: signedIn.idToken,
    phoneEnrollmentInfo: { phoneNumber: '+819012345678', recaptchaToken: 'spike' },
  });
  const sessionInfo = start.phoneSessionInfo.sessionInfo;
  const code = await latestSmsCode(sessionInfo);
  const fin = await post('/v2/accounts/mfaEnrollment:finalize', {
    idToken: signedIn.idToken,
    displayName: '携帯',
    phoneVerificationInfo: { sessionInfo, code },
  });
  const a = show('登録直後（finalizeが返したトークン）', fin.idToken);
  const r = await refresh(fin.refreshToken);
  const b = show('登録直後のトークンを更新したもの', r.idToken);
  const r0 = await refresh(signedIn.refreshToken);
  const c = show('登録前のセッションを更新したもの', r0.idToken);
  return { 登録直後: a.sign_in_second_factor, 更新後: b.sign_in_second_factor, 登録前のセッション: c.sign_in_second_factor };
});

await step('SMS: 二段階認証でログイン → 更新後のトークン', async () => {
  const email = 'sms-user@example.com';
  let pending;
  try {
    const r = await post('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
    pending = r;
  } catch (e) {
    pending = e.body;
  }
  if (pending.idToken) console.log('  注意: パスワードだけでトークンが出た（二段階認証が求められていない）');
  console.log('  パスワード後の応答の項目:', Object.keys(pending).join(', '));
  const mfaPendingCredential = pending.mfaPendingCredential;
  const enrollment = pending.mfaInfo[0];
  const start = await post('/v2/accounts/mfaSignIn:start', {
    mfaPendingCredential,
    mfaEnrollmentId: enrollment.mfaEnrollmentId,
    phoneSignInInfo: { recaptchaToken: 'spike' },
  });
  const sessionInfo = start.phoneResponseInfo.sessionInfo;
  const code = await latestSmsCode(sessionInfo);
  const fin = await post('/v2/accounts/mfaSignIn:finalize', {
    mfaPendingCredential,
    phoneVerificationInfo: { sessionInfo, code },
  });
  const a = show('二段階認証でログイン', fin.idToken);
  const r = await refresh(fin.refreshToken);
  const b = show('それを更新したもの', r.idToken);
  return { ログイン直後: a.sign_in_second_factor, 更新後: b.sign_in_second_factor };
});

await step('TOTP: 登録 → 登録直後のトークン', async () => {
  const email = 'totp-user@example.com';
  const signedIn = await createVerifiedUser(email, password);
  const start = await post('/v2/accounts/mfaEnrollment:start', { idToken: signedIn.idToken, totpEnrollmentInfo: {} });
  const { sharedSecretKey, sessionInfo } = start.totpSessionInfo;
  globalThis.totpSecret = sharedSecretKey;
  const fin = await post('/v2/accounts/mfaEnrollment:finalize', {
    idToken: signedIn.idToken,
    displayName: '認証アプリ',
    totpVerificationInfo: { sessionInfo, verificationCode: totp(sharedSecretKey) },
  });
  const a = show('登録直後（finalizeが返したトークン）', fin.idToken);
  const r = await refresh(fin.refreshToken);
  const b = show('それを更新したもの', r.idToken);
  return { 登録直後: a.sign_in_second_factor, 更新後: b.sign_in_second_factor };
});

await step('TOTP: 二段階認証でログイン → 更新後のトークン', async () => {
  const email = 'totp-user@example.com';
  let pending;
  try {
    pending = await post('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
  } catch (e) {
    pending = e.body;
  }
  const fin = await post('/v2/accounts/mfaSignIn:finalize', {
    mfaPendingCredential: pending.mfaPendingCredential,
    mfaEnrollmentId: pending.mfaInfo[0].mfaEnrollmentId,
    totpVerificationInfo: { verificationCode: totp(globalThis.totpSecret) },
  });
  const a = show('二段階認証でログイン', fin.idToken);
  const r = await refresh(fin.refreshToken);
  const b = show('それを更新したもの', r.idToken);
  return { ログイン直後: a.sign_in_second_factor, 更新後: b.sign_in_second_factor };
});

await step('両方登録: SMSの利用者にTOTPも足す', async () => {
  const email = 'both-user@example.com';
  const signedIn = await createVerifiedUser(email, password);
  const s1 = await post('/v2/accounts/mfaEnrollment:start', {
    idToken: signedIn.idToken,
    phoneEnrollmentInfo: { phoneNumber: '+819011112222', recaptchaToken: 'spike' },
  });
  const f1 = await post('/v2/accounts/mfaEnrollment:finalize', {
    idToken: signedIn.idToken,
    displayName: '携帯',
    phoneVerificationInfo: {
      sessionInfo: s1.phoneSessionInfo.sessionInfo,
      code: await latestSmsCode(s1.phoneSessionInfo.sessionInfo),
    },
  });
  const s2 = await post('/v2/accounts/mfaEnrollment:start', { idToken: f1.idToken, totpEnrollmentInfo: {} });
  await post('/v2/accounts/mfaEnrollment:finalize', {
    idToken: f1.idToken,
    displayName: '認証アプリ',
    totpVerificationInfo: {
      sessionInfo: s2.totpSessionInfo.sessionInfo,
      verificationCode: totp(s2.totpSessionInfo.sharedSecretKey),
    },
  });
  let pending;
  try {
    pending = await post('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
  } catch (e) {
    pending = e.body;
  }
  const factors = (pending.mfaInfo ?? []).map((m) => (m.phoneInfo ? `SMS(${m.phoneInfo})` : m.totpInfo ? 'TOTP' : JSON.stringify(m)));
  console.log('  ログイン時に選べる要素:', factors.join(' / '));
  return factors;
});

console.log('\n==== まとめ ====');
console.log(JSON.stringify(results, null, 2));
