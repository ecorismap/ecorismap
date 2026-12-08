/**
 * エミュレータに検証用のデータを作る（Auth・Firestore・Storage。本番には書かない）。
 * Admin SDK を使うのはこの seed だけで、コネクタ本体は利用者本人の権限で読む。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { LOCAL_DIR, loadConfig } from '../src/config.js';
import jpeg from 'jpeg-js';
import { authEncryptWithKeys, encryptFileWithNewKey, encryptWithDEK, generateKeyPair, initializeCrypto } from '../src/crypto.js';

process.env.ECORISMAP_CONNECTOR_MODE = 'emulator';
const config = loadConfig();
const PROJECT_ID = config.projectId;
const { host: EMULATOR_HOST, authPort: AUTH_EMULATOR_PORT, firestorePort: FIRESTORE_EMULATOR_PORT, storagePort: STORAGE_EMULATOR_PORT } = config.emulator!;
// Admin SDK がエミュレータ以外へ向かないよう、読み込む前に行き先を固定する
process.env.FIRESTORE_EMULATOR_HOST = `${EMULATOR_HOST}:${FIRESTORE_EMULATOR_PORT}`;
process.env.FIREBASE_AUTH_EMULATOR_HOST = `${EMULATOR_HOST}:${AUTH_EMULATOR_PORT}`;
process.env.FIREBASE_STORAGE_EMULATOR_HOST = `${EMULATOR_HOST}:${STORAGE_EMULATOR_PORT}`;
process.env.GCLOUD_PROJECT = PROJECT_ID;

const { initializeApp } = await import('firebase-admin/app');
const { getAuth } = await import('firebase-admin/auth');
const { getFirestore, Timestamp } = await import('firebase-admin/firestore');
const { getStorage } = await import('firebase-admin/storage');

await initializeCrypto();
initializeApp({ projectId: PROJECT_ID });
const auth = getAuth();
const db = getFirestore();

// 何度実行しても同じ状態になるよう、前回の検証データを消してから作る（前回の data doc が残ると、
// 同じ時刻の世代に新旧のチャンクが混ざって読めなくなる）
await db.recursiveDelete(db.collection('projects'));
await db.recursiveDelete(db.collection('publicKeys'));

const PASSWORD = 'emulator-only-password';
const createUser = async (uid: string, email: string) => {
  await auth.deleteUser(uid).catch(() => undefined);
  await auth.createUser({ uid, email, password: PASSWORD, emailVerified: true });
};

const OWNER = 'owner-uid';
const MEMBER = 'member-uid'; // コネクタで読む人
await createUser(OWNER, 'owner@example.com');
await createUser(MEMBER, 'member@example.com');

const ownerOldKey = await generateKeyPair();
const ownerKey = await generateKeyPair(); // 鍵を1回作り直した管理者（世代2）
const memberKey = await generateKeyPair();
const now = Timestamp.now();

await db.doc(`publicKeys/${OWNER}`).set({ publicKey: ownerKey.publicKey, keyVersion: 2, createdAt: now, updatedAt: now });
await db
  .doc(`publicKeys/${OWNER}/history/1`)
  .set({ publicKey: ownerOldKey.publicKey, keyVersion: 1, createdAt: now, rotatedAt: now });
await db.doc(`publicKeys/${MEMBER}`).set({ publicKey: memberKey.publicKey, keyVersion: 1, createdAt: now, updatedAt: now });

const at = (seconds: number) => new Timestamp(seconds, 0);

type ProjectOptions = {
  id: string;
  name: string;
  members?: string[];
  /** 'current'=管理者の現行鍵で包む、'old'=作り直す前の鍵、'wrong-dek'=別の鍵を包む、'none'=鍵を置かない */
  memberKey?: 'current' | 'old' | 'wrong-dek' | 'none';
  legacy?: boolean;
  archived?: boolean;
};

const createProject = async (options: ProjectOptions) => {
  const { id, name, members = [OWNER, MEMBER], memberKey: keyMode = 'current', legacy = false, archived } = options;
  const dek = await generateKeyPair();
  const body = { name, abstract: `${name}の概要`, members: members.map((uid) => ({ uid, email: `${uid}@example.com`, role: 'MEMBER' })) };
  await db.doc(`projects/${id}`).set({
    ownerUid: OWNER,
    adminsUid: [OWNER],
    membersUid: members,
    encdata: await encryptWithDEK(body, dek.publicKey),
    encryptedAt: at(1000),
    ...(legacy ? {} : { cryptoScheme: 'dek', dekPublicKey: dek.publicKey }),
    ...(archived ? { archived: true } : {}),
  });
  if (keyMode !== 'none' && members.includes(MEMBER)) {
    const payload = keyMode === 'wrong-dek' ? (await generateKeyPair()).privateKey : dek.privateKey;
    const wrapperPrivateKey = keyMode === 'old' ? ownerOldKey.privateKey : ownerKey.privateKey;
    await db.doc(`projects/${id}/keys/${MEMBER}`).set({
      encDek: await authEncryptWithKeys(payload, wrapperPrivateKey, memberKey.publicKey),
      wrapperUid: OWNER,
      encryptedAt: at(1000),
    });
  }
  return dek;
};

const point = (id: string, lon: number, lat: number, field: object, extra: object = {}) => ({
  id,
  userId: undefined,
  displayName: 'seed',
  visible: true,
  redraw: false,
  coords: { latitude: lat, longitude: lon },
  field,
  updatedAt: 1764374400000,
  ...extra,
});

/** 1グループ分の data doc を世代方式で書く（encdata を docCount 個の doc に分ける）。 */
const writeGroup = async (
  projectId: string,
  group: { layerId: string; userId: string; permission: string },
  records: unknown[],
  dekPublicKey: string,
  options: { seconds?: number; docCount?: number; dropLast?: boolean } = {}
) => {
  const { seconds = 2000, docCount = 1, dropLast = false } = options;
  const encdata = await encryptWithDEK({ data: records }, dekPublicKey);
  const per = Math.ceil(encdata.length / docCount);
  for (let i = 0; i < docCount; i++) {
    if (dropLast && i === docCount - 1) continue; // 書き込みが途中で止まった世代を作る
    await db.collection(`projects/${projectId}/data`).add({
      ...group,
      encdata: encdata.slice(i * per, (i + 1) * per),
      encryptedAt: at(seconds),
      chunkIndex: i,
      chunkCount: docCount,
      cryptoScheme: 'dek',
    });
  }
  return encdata.length;
};

// --- p1: ふつうに読めるプロジェクト ---
const p1 = await createProject({ id: 'p1', name: '猛禽類調査2026' });
const layers = [
  {
    id: 'layer-point',
    name: '確認地点',
    type: 'POINT',
    permission: 'PUBLIC',
    field: [
      { id: 'f1', name: '種名', format: 'LIST', list: [{ value: 'オオタカ' }, { value: 'ノスリ' }, { value: 'ハヤブサ' }] },
      { id: 'f2', name: '個体数', format: 'INTEGER' },
      { id: 'f3', name: '写真', format: 'PHOTO' },
      { id: 'f4', name: '確認日時', format: 'DATETIME' },
      { id: 'f5', name: '行動', format: 'CHECK', list: [{ value: '飛翔' }, { value: '止まり' }, { value: '旋回' }] },
    ],
  },
  { id: 'layer-line', name: '踏査ルート', type: 'LINE', permission: 'COMMON', field: [{ id: 'f1', name: '名称', format: 'STRING' }] },
  { id: 'layer-polygon', name: '調査区', type: 'POLYGON', permission: 'COMMON', field: [{ id: 'f1', name: '区名', format: 'STRING' }] },
  { id: 'layer-bulk', name: '大量データ', type: 'POINT', permission: 'PUBLIC', field: [{ id: 'f1', name: '番号', format: 'INTEGER' }] },
  { id: 'layer-mixed', name: '旧方式まじり', type: 'POINT', permission: 'PUBLIC', field: [{ id: 'f1', name: '種名', format: 'STRING' }] },
];
await db.doc('projects/p1/settings/default').set({
  editorUid: OWNER,
  encdata: await encryptWithDEK({ updatedAt: '', mapType: 'standard', layers, tileMaps: [], plugins: {} }, p1.publicKey),
  encryptedAt: at(1000),
});

// ph1: 鍵とURLが読めない写真（復号できない・保存先が無いことの確認用）
const photo = { id: 'ph1', name: 'IMG_0001.jpg', uri: null, url: 'https://example.invalid/secret-url', key: 'SECRET-PHOTO-KEY', width: 1, height: 1, thumbnail: 'data:image/png;base64,AAAA' };

// ph2: 本物の写真。アプリと同じく写真ごとの鍵で暗号化して Storage に置き、鍵と保存先は記録の中に入れる
const makeJpeg = (width: number, height: number): Buffer => {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = (i % width) % 256;
    data[i * 4 + 1] = 90;
    data[i * 4 + 2] = Math.floor(i / width) % 256;
    data[i * 4 + 3] = 255;
  }
  return Buffer.from(jpeg.encode({ width, height, data }, 85).data);
};
const realPhotoPath = `projects/p1/PHOTO/layer-point/${OWNER}/ph2`;
const { encrypted, fileKey } = await encryptFileWithNewKey(makeJpeg(2400, 1200));
await getStorage().bucket(`${PROJECT_ID}.appspot.com`).file(realPhotoPath).save(encrypted, { contentType: 'application/octet-stream' });
const realPhoto = {
  id: 'ph2',
  name: 'EMAP_20260601_0930_abcd.jpg',
  uri: null,
  url: `http://${EMULATOR_HOST}:${STORAGE_EMULATOR_PORT}/v0/b/${PROJECT_ID}.appspot.com/o/${encodeURIComponent(realPhotoPath)}?alt=media&token=SECRET-DOWNLOAD-TOKEN`,
  key: fileKey,
  width: 2400,
  height: 1200,
  thumbnail: `data:image/jpeg;base64,${makeJpeg(300, 150).toString('base64')}`,
};
const d = (iso: string) => iso;
await writeGroup('p1', { layerId: 'layer-point', userId: MEMBER, permission: 'PUBLIC' }, [
  point('m1', 139.7, 35.6, { 種名: 'オオタカ', 個体数: 2, 写真: [photo], 確認日時: d('2026-06-01T09:30:00+09:00'), 行動: '飛翔,旋回' }),
  point('m2', 139.8, 35.7, { 種名: 'ノスリ', 個体数: 1, 写真: [], 確認日時: d('2026-06-20T14:00:00+09:00'), 行動: '止まり' }),
  point('m3', 139.9, 35.8, { 種名: 'オオタカ', 個体数: 1, 写真: [] }, { deleted: true }),
], p1.publicKey);
await writeGroup('p1', { layerId: 'layer-point', userId: OWNER, permission: 'COMMON' }, [
  point('o1', 140.5, 36.5, { 種名: 'ハヤブサ', 個体数: 1, 写真: [], 確認日時: d('2026-07-02T10:00:00+09:00'), 行動: '' }),
  point('o2', 140.6, 36.6, { 種名: 'オオタカ', 個体数: 3, 写真: [realPhoto], 確認日時: d('2026-07-15T08:00:00+09:00'), 行動: '旋回' }),
], p1.publicKey);
// メンバーには見えてはいけないもの: 管理者の非公開データとテンプレート
await writeGroup('p1', { layerId: 'layer-point', userId: OWNER, permission: 'PRIVATE' }, [point('secret', 141, 37, { 種名: '非公開の記録', 個体数: 9, 写真: [] })], p1.publicKey);
await writeGroup('p1', { layerId: 'layer-point', userId: OWNER, permission: 'TEMPLATE' }, [point('template', 0, 0, { 種名: 'テンプレート', 個体数: 0, 写真: [] })], p1.publicKey);

await writeGroup('p1', { layerId: 'layer-line', userId: OWNER, permission: 'COMMON' }, [
  { ...point('l1', 0, 0, { 名称: '尾根ルート' }), coords: [0, 1, 2, 3, 4].map((i) => ({ latitude: 35 + i * 0.01, longitude: 139 + i * 0.01, altitude: 100 + i })) },
], p1.publicKey);
await writeGroup('p1', { layerId: 'layer-polygon', userId: OWNER, permission: 'COMMON' }, [
  {
    ...point('g1', 0, 0, { 区名: 'A区' }),
    coords: [[139, 35], [139.1, 35], [139.1, 35.1], [139, 35.1]].map(([longitude, latitude]) => ({ latitude, longitude })),
    holes: { hole0: [[139.02, 35.02], [139.04, 35.02], [139.04, 35.04]].map(([longitude, latitude]) => ({ latitude, longitude })) },
    centroid: { latitude: 35.05, longitude: 139.05 },
  },
], p1.publicKey);

// 複数チャンク・複数docにまたがる世代と、それより新しいが書きかけの世代（採用されてはいけない）
const bulk = Array.from({ length: 400 }, (_, i) => point(`b${i}`, 139 + i * 0.001, 35, { 番号: i }));
const bulkChunks = await writeGroup('p1', { layerId: 'layer-bulk', userId: OWNER, permission: 'PUBLIC' }, bulk, p1.publicKey, { seconds: 2000, docCount: 2 });
await writeGroup('p1', { layerId: 'layer-bulk', userId: OWNER, permission: 'PUBLIC' }, [point('incomplete', 0, 0, { 番号: -1 })], p1.publicKey, { seconds: 3000, docCount: 2, dropLast: true });

// 旧方式のまま残った分の代わり: このプロジェクトのDEKでは開けないデータ
await writeGroup('p1', { layerId: 'layer-mixed', userId: MEMBER, permission: 'PUBLIC' }, [point('x1', 139, 35, { 種名: 'ノスリ' })], p1.publicKey);
await writeGroup('p1', { layerId: 'layer-mixed', userId: OWNER, permission: 'PUBLIC' }, [point('x2', 139, 35, { 種名: '読めない' })], (await generateKeyPair()).publicKey);

// --- 読める・読めないの各パターン ---
await createProject({ id: 'p2', name: '管理者の鍵が旧世代', memberKey: 'old' });
await createProject({ id: 'p3', name: '鍵が差し替えられた', memberKey: 'wrong-dek' });
await createProject({ id: 'p4', name: '旧方式', legacy: true });
await createProject({ id: 'p5', name: 'メンバーではない', members: [OWNER] });
await createProject({ id: 'p6', name: '鍵が未共有', memberKey: 'none' });
await createProject({ id: 'p7', name: 'アーカイブ済み', archived: true });

// Web版が接続ページで送る内容の代わり。エミュレータのログインで本物のリフレッシュトークンを得る
const signIn = async (email: string) => {
  const response = await fetch(
    `http://${EMULATOR_HOST}:${AUTH_EMULATOR_PORT}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }) }
  );
  const json = (await response.json()) as { refreshToken?: string };
  if (!json.refreshToken) throw new Error('エミュレータでログインできませんでした');
  return json.refreshToken;
};
const handoffPath = resolve(LOCAL_DIR, 'emulator-handoff.json');
mkdirSync(LOCAL_DIR, { recursive: true });
writeFileSync(
  handoffPath,
  JSON.stringify({
    member: { uid: MEMBER, email: 'member@example.com', refreshToken: await signIn('member@example.com'), privateKey: memberKey.privateKey, keyVersion: 1 },
    // 台帳の現行鍵と違う鍵（古い鍵のまま送ってきた場合）
    staleKey: { uid: MEMBER, email: 'member@example.com', refreshToken: await signIn('member@example.com'), privateKey: (await generateKeyPair()).privateKey, keyVersion: 1 },
  }),
  { mode: 0o600 }
);
console.log(`seed 完了（project=${PROJECT_ID}、大量データの暗号チャンク数=${bulkChunks}）`);
console.log(`受け渡しの検証用データ: ${handoffPath}`);
process.exit(0);
