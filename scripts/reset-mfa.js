#!/usr/bin/env node
// 二段階認証の登録を、運営者が外すためのスクリプト（docs/SERVER_MANAGED_KEY_DESIGN.md の5.5）。
// 利用者が認証アプリや電話番号を使えなくなり、自分ではログインできないときに使う。
// IAM認証(gcloudトークン)で Identity Toolkit の管理用APIを叩く。
//
// 使い方:
//   TOKEN=$(gcloud auth print-access-token) node scripts/reset-mfa.js show  <メールアドレス>
//   TOKEN=$(gcloud auth print-access-token) node scripts/reset-mfa.js reset <メールアドレス> --reason "<本人確認の方法と依頼の経緯>"
//   TOKEN=$(gcloud auth print-access-token) node scripts/reset-mfa.js reset <メールアドレス> --reason "…" --execute
//
// - show   登録済みの要素と最終ログインを表示する（読み取りだけ）
// - reset  登録済みの要素をすべて外し、全端末のログインを切る。--execute を付けない限り、何が起きるかを表示するだけ
//
// 決まり:
// - **外す前に本人確認をする**（手順は設計書5.5）。なりすましの依頼がいちばん狙われやすい
// - 外すのは「すべての要素」。片方だけ残す操作は用意しない（残っている要素でログインできる人は、運営者に頼む必要がない）
// - 外すと同時に、全端末のログインを切る（なくした端末がログインしたままになっているかもしれないため）。
//   切りたくないときだけ --keep-sessions を付ける
// - 実行すると最後に記録用の1行(JSON)を出す。運用の記録に残すこと。電話番号は下4桁だけを出す
// - 外したことを本人のメールへ知らせる（このスクリプトは送らない）
//
// エミュレータで試すとき: FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 MFA_PROJECT=<エミュレータのプロジェクトID> を付ける（TOKENは不要）

const EMULATOR = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const PROJECT = process.env.MFA_PROJECT || 'ecorismap';
const TOKEN = EMULATOR ? 'owner' : process.env.TOKEN;

const [command, email, ...rest] = process.argv.slice(2);
const flag = (name) => rest.includes(name);
const option = (name) => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : undefined;
};

const usage = () => {
  console.error('使い方: TOKEN=$(gcloud auth print-access-token) node scripts/reset-mfa.js show|reset <メールアドレス> [--reason "…"] [--execute] [--keep-sessions]');
  process.exit(1);
};
if (!['show', 'reset'].includes(command) || !email || !email.includes('@')) usage();
if (!TOKEN) {
  console.error('TOKEN環境変数が必要です: TOKEN=$(gcloud auth print-access-token) node scripts/reset-mfa.js …');
  process.exit(1);
}
if (EMULATOR && PROJECT === 'ecorismap') {
  console.error('エミュレータで試すときは MFA_PROJECT にエミュレータのプロジェクトIDを指定してください');
  process.exit(1);
}

const BASE = `${EMULATOR ? `http://${EMULATOR}/` : 'https://'}identitytoolkit.googleapis.com/v1/projects/${PROJECT}`;
const HEADERS = {
  Authorization: `Bearer ${TOKEN}`,
  'Content-Type': 'application/json',
  ...(EMULATOR ? {} : { 'x-goog-user-project': PROJECT }),
};

async function call(path, body) {
  const res = await fetch(`${BASE}${path}`, { method: 'POST', headers: HEADERS, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Identity Toolkit API ${res.status} (${path}): ${json?.error?.message ?? ''}`);
  return json;
}

const maskPhone = (phone) => (typeof phone === 'string' && phone.length > 4 ? `${'*'.repeat(phone.length - 4)}${phone.slice(-4)}` : '(不明)');
const describeFactor = (f) => {
  const kind = f.phoneInfo ? `SMS ${maskPhone(f.phoneInfo)}` : f.totpInfo ? '認証アプリ(TOTP)' : '不明な要素';
  return `${kind}（登録 ${f.enrolledAt ?? '不明'}）`;
};
const factorKind = (f) => (f.phoneInfo ? 'sms' : f.totpInfo ? 'totp' : 'unknown');
const formatMillis = (ms) => (ms ? new Date(Number(ms)).toISOString() : '(なし)');

async function lookup() {
  const json = await call('/accounts:lookup', { email: [email] });
  const users = json.users ?? [];
  if (users.length === 0) {
    console.error(`利用者が見つかりません: ${email}`);
    process.exit(2);
  }
  if (users.length > 1) {
    console.error(`同じメールアドレスの利用者が複数います（${users.length}件）。中止します`);
    process.exit(2);
  }
  return users[0];
}

function printUser(user) {
  const factors = user.mfaInfo ?? [];
  console.log(`プロジェクト: ${PROJECT}${EMULATOR ? `（エミュレータ ${EMULATOR}）` : ''}`);
  console.log(`利用者: ${user.email}  uid=${user.localId}`);
  console.log(`  メール確認: ${user.emailVerified ? '済み' : '未確認'} / 無効化: ${user.disabled ? 'されている' : 'されていない'}`);
  console.log(`  最終ログイン: ${formatMillis(user.lastLoginAt)} / 作成: ${formatMillis(user.createdAt)}`);
  console.log(`  登録済みの要素: ${factors.length === 0 ? 'なし' : ''}`);
  for (const f of factors) console.log(`    - ${describeFactor(f)}`);
  return factors;
}

async function main() {
  const user = await lookup();
  const factors = printUser(user);
  if (command === 'show') return;

  const reason = option('--reason');
  if (!reason || reason.startsWith('--') || reason.trim().length < 5) {
    console.error('\n--reason "<本人確認の方法と依頼の経緯>" が必要です（記録に残します）');
    process.exit(1);
  }
  if (factors.length === 0) {
    console.log('\n登録済みの要素がないので、外すものがありません。');
    return;
  }
  const keepSessions = flag('--keep-sessions');
  console.log('\nこれから行うこと:');
  console.log(`  1. 上の ${factors.length} 件の要素をすべて外す（次のログインはパスワードだけで通る）`);
  console.log(`  2. ${keepSessions ? '全端末のログインはそのままにする（--keep-sessions）' : '全端末のログインを切る（どの端末もログインし直しになる）'}`);
  if (!flag('--execute')) {
    console.log('\n--execute が付いていないので、何も変えていません。');
    return;
  }

  // mfa を空で送ると、登録済みの要素がすべて外れる（firebase-admin が enrolledFactors: null で送る形と同じ）
  const update = { localId: user.localId, mfa: {} };
  // validSince より前に出たログイン（リフレッシュトークン）は使えなくなる
  if (!keepSessions) update.validSince = String(Math.floor(Date.now() / 1000));
  await call('/accounts:update', update);

  const after = await lookup();
  const remaining = after.mfaInfo ?? [];
  if (remaining.length > 0) {
    console.error(`\n外れていません。まだ ${remaining.length} 件残っています。中止します`);
    process.exit(3);
  }
  console.log('\n外しました。');
  console.log('次にすること: 本人のメールへ「二段階認証を解除した」ことを知らせ、ログインし直して登録し直してもらう。');
  console.log('\n記録用（運用の記録に残す）:');
  console.log(
    JSON.stringify({
      action: 'mfa-reset',
      at: new Date().toISOString(),
      project: PROJECT,
      uid: user.localId,
      removed: factors.map((f) => ({ kind: factorKind(f), enrolledAt: f.enrolledAt ?? null, phoneLast4: f.phoneInfo ? f.phoneInfo.slice(-4) : undefined })),
      sessionsRevoked: !keepSessions,
      reason,
    })
  );
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
