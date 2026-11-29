/**
 * App Check の実現性確認（設計書4章・段階A）。
 *
 * ★このスクリプトだけは本番（firebaseConfig のプロジェクト）へつなぐ。行うのは読み取りとログインだけで、
 *   書き込み・設定変更はしない。コネクタ本体（src/）はエミュレータ専用のまま。
 *
 * 確かめること:
 *   1. 開発用のデバッグトークンを App Check トークンに交換できるか
 *   2. ログイン（identitytoolkit）が、App Check トークンなしで拒否され、ありで通るか
 *   3. Node から、ログイン情報と App Check トークンを付けて Firestore を読めるか（なしでは拒否されるか）
 *   4. ログイン情報の更新（securetoken）に App Check トークンが要るか
 *   5. getConnectorAppCheckToken で発行したコネクタ用トークンで Firestore を読めるか（段階B）
 *   6. （--decrypt を付けたとき）PINで鍵を復元し、実データを復号できるか
 *
 * パスワード・PIN・各種トークンは画面にもファイルにも出さない。出すのは「通った／拒否された」と件数だけ。
 *
 * 実行（ターミナルで自分で実行する。パスワードを入力するため）:
 *   cd connector && npx tsx scripts/appcheck-feasibility.ts            # 1〜5
 *   cd connector && npx tsx scripts/appcheck-feasibility.ts --decrypt  # 1〜6
 */
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { initializeServerApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { collection, doc, getDoc, getDocs, getFirestore, query, where } from 'firebase/firestore';
import { ask, closePrompt } from './lib/prompt.js';
import { authDecryptWithKeys, decryptWithDEK, initializeCrypto, isDEKKeyPair } from '../src/crypto.js';
import type { ProjectBody, ProjectFS, ProjectKeyFS } from '../src/types.js';

const REGION = 'asia-northeast1';
const repoRoot = resolve(import.meta.dirname, '..', '..');

type FirebaseConfig = { apiKey: string; projectId: string; appId: string; authDomain?: string };
const { firebaseConfig: appConfig } = (await import(resolve(repoRoot, 'src/constants/APIKeys.ts'))) as { firebaseConfig: FirebaseConfig };

/**
 * コネクタ専用のAPIキー。アプリのキーはWebページからの要求しか通さない（HTTPリファラー制限）ので、
 * Nodeからは使えない。専用キーは connector/.local/connector-api-key.txt（gitignore）に1行で置く。
 */
const CONNECTOR_API_KEY_PATH = resolve(repoRoot, 'connector/.local/connector-api-key.txt');
const readConnectorApiKey = (): string => {
  try {
    const key = readFileSync(CONNECTOR_API_KEY_PATH, 'utf8').trim();
    if (key.length > 0) return key;
  } catch {
    // 下でまとめて案内する
  }
  throw new Error(`コネクタ専用のAPIキーがありません。${CONNECTOR_API_KEY_PATH} に1行で保存してください`);
};
const firebaseConfig: FirebaseConfig = { ...appConfig, apiKey: readConnectorApiKey() };

const readDebugToken = (): string => {
  const line = readFileSync(resolve(repoRoot, '.env'), 'utf8')
    .split('\n')
    .find((l) => l.startsWith('EXPO_PUBLIC_APPCHECK_DEBUG_TOKEN='));
  const value = line?.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '');
  if (!value) throw new Error('.env に EXPO_PUBLIC_APPCHECK_DEBUG_TOKEN がありません');
  return value;
};

const results: { label: string; outcome: string }[] = [];
const report = (label: string, outcome: string) => {
  results.push({ label, outcome });
  console.log(`  ${label}: ${outcome}`);
};

/** 失敗の理由を、秘密を含まない短い文字列にする。 */
const reasonOf = (body: unknown): string => {
  const error = (body as { error?: { message?: string; status?: string } })?.error;
  return (error?.message ?? error?.status ?? '不明').slice(0, 120);
};

const postJson = async (url: string, body: unknown, headers: Record<string, string> = {}) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { ok: response.ok, status: response.status, json: (await response.json().catch(() => ({}))) as Record<string, unknown> };
};

const main = async () => {
  const decrypt = process.argv.includes('--decrypt');
  const { apiKey, projectId, appId } = firebaseConfig;
  console.log(`対象プロジェクト: ${projectId}（本番。読み取りとログインのみ）\n`);

  // 暗号ライブラリの初期化は fetch を一時的に隠すので、通信の前に済ませる
  await initializeCrypto();

  // --- 1. デバッグトークン → App Check トークン ---
  console.log('1. App Check トークンの取得');
  const exchange = await postJson(
    `https://firebaseappcheck.googleapis.com/v1/projects/${projectId}/apps/${appId}:exchangeDebugToken?key=${apiKey}`,
    { debug_token: readDebugToken() }
  );
  if (!exchange.ok) {
    report('デバッグトークンの交換', `拒否 (${exchange.status} ${reasonOf(exchange.json)})`);
    console.log('\nAPIキーの制限（使えるAPI・アプリケーションの制限）を確認してください。');
    return;
  }
  const appCheckToken = exchange.json.token as string;
  report('デバッグトークンの交換', `通った（有効期間 ${String(exchange.json.ttl)}）`);
  const withAppCheck = { 'X-Firebase-AppCheck': appCheckToken };

  // --- 2. ログイン ---
  console.log('\n2. ログイン（identitytoolkit）');
  const email = await ask('  メールアドレス: ');
  const password = await ask('  パスワード（表示されません）: ', true);
  const signInUrl = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${apiKey}`;
  const credentials = { email, password, returnSecureToken: true };

  const without = await postJson(signInUrl, credentials);
  report('App Check なしのログイン', without.ok ? '通ってしまった（強制が効いていない）' : `拒否 (${without.status} ${reasonOf(without.json)})`);

  let signIn = await postJson(signInUrl, credentials, withAppCheck);
  if (signIn.ok && typeof signIn.json.mfaPendingCredential === 'string') {
    // 二段階認証（TOTP）が有効なアカウント
    const enrollment = (signIn.json.mfaInfo as { mfaEnrollmentId: string }[] | undefined)?.[0];
    const code = await ask('  認証アプリの6桁コード: ');
    signIn = await postJson(
      `https://identitytoolkit.googleapis.com/v2/accounts/mfaSignIn:finalize?key=${apiKey}`,
      {
        mfaPendingCredential: signIn.json.mfaPendingCredential,
        mfaEnrollmentId: enrollment?.mfaEnrollmentId,
        totpVerificationInfo: { verificationCode: code },
      },
      withAppCheck
    );
  }
  if (!signIn.ok || typeof signIn.json.idToken !== 'string') {
    report('App Check ありのログイン', `失敗 (${signIn.status} ${reasonOf(signIn.json)})`);
    return;
  }
  report('App Check ありのログイン', '通った');
  let idToken = signIn.json.idToken as string;
  const refreshToken = signIn.json.refreshToken as string;
  const uid = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8')).user_id as string;

  // --- 3. Firestore の読み取り ---
  console.log('\n3. Firestore の読み取り（サーバー向け初期化）');
  const listProjects = async (appCheck: string | undefined) => {
    // サーバー向けのアプリは設定（トークンの組み合わせ）ごとに別のものになる
    const app = initializeServerApp(firebaseConfig, { authIdToken: idToken, ...(appCheck ? { appCheckToken: appCheck } : {}) });
    await getAuth(app).authStateReady();
    const firestore = getFirestore(app);
    const snap = await getDocs(query(collection(firestore, 'projects'), where('membersUid', 'array-contains', uid)));
    return { firestore, docs: snap.docs };
  };
  try {
    const leaked = await listProjects(undefined);
    report('App Check なしの読み取り', `通ってしまった（${leaked.docs.length}件。強制が効いていない）`);
  } catch (e) {
    report('App Check なしの読み取り', `拒否 (${(e as { code?: string }).code ?? '不明'})`);
  }
  let opened: Awaited<ReturnType<typeof listProjects>> | undefined;
  try {
    opened = await listProjects(appCheckToken);
    const dek = opened.docs.filter((d) => (d.data() as ProjectFS).cryptoScheme === 'dek').length;
    report('App Check ありの読み取り', `通った（所属プロジェクト ${opened.docs.length}件、うち新方式 ${dek}件）`);
  } catch (e) {
    report('App Check ありの読み取り', `失敗 (${(e as { code?: string }).code ?? String(e).slice(0, 120)})`);
  }

  // --- 4. ログイン情報の更新 ---
  console.log('\n4. ログイン情報の更新（securetoken）');
  const refresh = async (headers: Record<string, string>) => {
    const response = await fetch(`https://securetoken.googleapis.com/v1/token?key=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
    });
    const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: response.ok, status: response.status, json };
  };
  const refreshWithout = await refresh({});
  report('App Check なしの更新', refreshWithout.ok ? '通った（更新には App Check が要らない）' : `拒否 (${refreshWithout.status} ${reasonOf(refreshWithout.json)})`);
  const refreshWith = await refresh(withAppCheck);
  report('App Check ありの更新', refreshWith.ok ? '通った' : `失敗 (${refreshWith.status} ${reasonOf(refreshWith.json)})`);
  if (refreshWith.ok && typeof refreshWith.json.id_token === 'string') idToken = refreshWith.json.id_token;

  // --- 5. 関数で発行したコネクタ用トークン（段階B） ---
  console.log('\n5. コネクタ用トークン（getConnectorAppCheckToken で発行）');
  const issue = await postJson(
    `https://${REGION}-${projectId}.cloudfunctions.net/getConnectorAppCheckToken`,
    { data: {} },
    { Authorization: `Bearer ${idToken}` }
  );
  const issued = issue.json.result as { token?: string; expireTimeMillis?: number } | undefined;
  if (!issue.ok || typeof issued?.token !== 'string') {
    report('コネクタ用トークンの発行', `失敗 (${issue.status} ${reasonOf(issue.json)})`);
  } else {
    const minutes = Math.round(((issued.expireTimeMillis ?? 0) - Date.now()) / 60000);
    report('コネクタ用トークンの発行', `通った（有効 約${minutes}分）`);
    try {
      const viaConnector = await listProjects(issued.token);
      report('コネクタ用トークンでの読み取り', `通った（所属プロジェクト ${viaConnector.docs.length}件）`);
    } catch (e) {
      report('コネクタ用トークンでの読み取り', `失敗 (${(e as { code?: string }).code ?? String(e).slice(0, 120)})`);
    }
  }

  // --- 6. 実データの復号（任意） ---
  if (decrypt && opened) {
    console.log('\n6. 実データの復号');
    const callable = (name: string, data: unknown) =>
      postJson(`https://${REGION}-${projectId}.cloudfunctions.net/${name}`, { data }, { ...withAppCheck, Authorization: `Bearer ${idToken}` });

    const status = await callable('getKeyBackupStatus', {});
    const backup = status.json.result as { exists?: boolean; salt?: string; kdfParams?: { iterations: number }; lockedUntil?: number | null } | undefined;
    if (!status.ok || !backup?.exists || !backup.salt || !backup.kdfParams) {
      report('鍵のバックアップ', status.ok ? '無い（新方式へ未移行のアカウント）' : `取得失敗 (${status.status} ${reasonOf(status.json)})`);
    } else if (backup.lockedUntil != null && Date.now() < backup.lockedUntil) {
      report('鍵のバックアップ', 'ロック中のため中止');
    } else {
      const pin = await ask('  PIN（表示されません。間違えると回数制限を1回消費します）: ', true);
      const keyMaterial = await webcrypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
      const bits = await webcrypto.subtle.deriveBits(
        { name: 'PBKDF2', salt: Buffer.from(backup.salt, 'base64'), iterations: backup.kdfParams.iterations, hash: 'SHA-256' },
        keyMaterial,
        256
      );
      const restore = await callable('restoreKeyBackup', { k: Buffer.from(bits).toString('base64') });
      const restored = restore.json.result as { kek: string; encPrivateKey: string } | undefined;
      if (!restore.ok || !restored) {
        report('PINでの鍵の復元', `失敗 (${restore.status} ${reasonOf(restore.json)})`);
      } else {
        const { decryptWithKeyMaterial } = await import('./lib/key-material.js');
        const privateKey = await decryptWithKeyMaterial(restored.encPrivateKey, restored.kek);
        report('PINでの鍵の復元', '通った');

        let readable = 0;
        let noKey = 0;
        let mismatch = 0;
        let failed = 0;
        const dekProjects = opened.docs.filter((d) => (d.data() as ProjectFS).cryptoScheme === 'dek');
        for (const docSnap of dekProjects) {
          const fs = docSnap.data() as ProjectFS;
          try {
            const key = (await getDoc(doc(opened.firestore, 'projects', docSnap.id, 'keys', uid))).data() as ProjectKeyFS | undefined;
            if (!key) {
              noKey += 1;
              continue;
            }
            const wrapperDoc = await getDoc(doc(opened.firestore, 'publicKeys', key.wrapperUid));
            const history = await getDocs(collection(opened.firestore, 'publicKeys', key.wrapperUid, 'history'));
            const wrapperKeys = [(wrapperDoc.data() as { publicKey: string } | undefined)?.publicKey, ...history.docs.map((d) => (d.data() as { publicKey: string }).publicKey)].filter((k): k is string => typeof k === 'string');
            const dekPrivateKey = await authDecryptWithKeys(key.encDek, privateKey, wrapperKeys).catch(() => undefined);
            if (dekPrivateKey === undefined) {
              noKey += 1;
              continue;
            }
            if (!(await isDEKKeyPair(dekPrivateKey, fs.dekPublicKey ?? ''))) {
              mismatch += 1;
              continue;
            }
            const body = await decryptWithDEK<ProjectBody>(fs.encdata, dekPrivateKey);
            if (typeof body.name === 'string') readable += 1;
            else failed += 1;
          } catch {
            failed += 1;
          }
        }
        report(
          '新方式プロジェクトの復号',
          `${dekProjects.length}件中 名前まで読めた ${readable}件 / 鍵なし・開けない ${noKey}件 / 鍵の不一致 ${mismatch}件 / 失敗 ${failed}件`
        );
      }
    }
  }

  console.log('\n--- まとめ（この部分を貼り付けてください。秘密は含みません） ---');
  for (const r of results) console.log(`${r.label}: ${r.outcome}`);
};

main()
  .catch((e) => console.error('中断しました:', e instanceof Error ? e.message.slice(0, 200) : '不明なエラー'))
  .finally(() => {
    closePrompt();
    process.exit(0);
  });
