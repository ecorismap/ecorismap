/**
 * MCPサーバーを実際に起動し、MCPクライアントとしてツールを呼んで結果を確かめる。
 * 先にエミュレータの起動と npm run seed が必要（npm run emu:smoke でまとめて実行できる）。
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { readFileSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { resolve } from 'node:path';

process.env.ECORISMAP_CONNECTOR_MODE = 'emulator';
const { loadConfig, LOCAL_DIR } = await import('../src/config.js');
const config = loadConfig();
rmSync(config.credentialFile, { force: true }); // 未接続から始める
const handoffData = JSON.parse(readFileSync(resolve(LOCAL_DIR, 'emulator-handoff.json'), 'utf8')) as Record<'member' | 'staleKey', object>;

// SMOKE_SERVER に同梱版（.mcpb を展開した server/index.mjs）を渡すと、それを node で動かして確かめる
const bundled = process.env.SMOKE_SERVER;
const transport = new StdioClientTransport({
  command: bundled ? process.execPath : 'npx',
  args: bundled ? [bundled] : ['tsx', 'src/index.ts'],
  stderr: 'inherit',
  env: {
    ...(process.env as Record<string, string>),
    ECORISMAP_CONNECTOR_MODE: 'emulator',
    ECORISMAP_CONNECTOR_OPEN_BROWSER: '0', // ブラウザの代わりにこのスクリプトが接続ページの役をする
    ECORISMAP_CONNECTOR_CONNECT_WAIT_MS: '0',
    ECORISMAP_CONNECTOR_LOCAL_DIR: LOCAL_DIR,
  },
});
const client = new Client({ name: 'smoke', version: '0.0.1' });
await client.connect(transport);

let failed = 0;
const check = (label: string, ok: boolean, detail?: unknown) => {
  if (!ok) failed += 1;
  console.log(`${ok ? '  ok ' : ' NG  '} ${label}${ok || detail === undefined ? '' : ` → ${JSON.stringify(detail)}`}`);
};

type ToolResult = { isError?: boolean; content: { type: string; text?: string; data?: string; mimeType?: string }[] };
const call = async (name: string, args: object) => {
  const result = (await client.callTool({ name, arguments: args as Record<string, unknown> })) as ToolResult;
  const text = result.content[0]?.text ?? '';
  return { isError: result.isError === true, text, json: result.isError || !text.startsWith('[') && !text.startsWith('{') ? undefined : JSON.parse(text) };
};

const tools = (await client.listTools()).tools.map((t) => t.name).sort();
check(
  'ツールは接続2本＋読み取り7本＋作成2本',
  tools.join() ===
    'connect_ecorismap,create_survey_project,disconnect_ecorismap,draft_survey_project,get_layer_records,get_project_layers,get_record_photos,list_projects,list_survey_presets,search_projects,summarize_layer',
  tools
);

console.log('接続（Web版からの受け渡し）');
const before = await call('list_projects', {});
check('未接続では読まずに接続を案内する', before.isError && /connect_ecorismap/.test(before.text), before.text);

/** 受け口へ生のHTTPで送る（Host・Origin を自由に付けるため node:http を使う）。 */
const raw = (port: string, method: string, path: string, headers: Record<string, string>, body?: string) =>
  new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string }>((resolvePromise, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port: Number(port), method, path, headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (text += c));
      res.on('end', () => resolvePromise({ status: res.statusCode ?? 0, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(body);
  });

/** connect_ecorismap を呼び、返ってきた起点ページのURLから受け口の場所と、ページに埋め込まれた接続ページのURLを取り出す。 */
const startHandoff = async () => {
  const result = await call('connect_ecorismap', {});
  const launcher = new URL(/http:\/\/127\.0\.0\.1:\d+\/\S*/.exec(result.text)?.[0] ?? 'http://invalid/');
  const port = launcher.port;
  const page = await raw(port, 'GET', '/', { Host: `127.0.0.1:${port}` });
  const connectUrl = new URL(JSON.parse(/const connectUrl = ("[^"]+")/.exec(page.text)?.[1] ?? '"http://invalid/"') as string);
  return { text: result.text, launcher, port, page, connectUrl, state: connectUrl.searchParams.get('state') ?? '' };
};
const post = (port: string, body: object, origin = `http://127.0.0.1:${port}`) =>
  raw(port, 'POST', '/handoff', { Host: `127.0.0.1:${port}`, Origin: origin, 'Content-Type': 'application/json' }, JSON.stringify(body));

const first = await startHandoff();
check('起点ページは 127.0.0.1 で開く', first.launcher.hostname === '127.0.0.1' && /^\d+$/.test(first.port), first.text);
check(
  '起点ページは Web版の接続ページ（ポートと確認コード付き）を開く',
  first.page.status === 200 &&
    first.connectUrl.origin === config.webOrigin &&
    first.connectUrl.searchParams.get('connector') === '1' &&
    first.connectUrl.searchParams.get('port') === first.port &&
    first.state.length >= 40,
  first.connectUrl.toString()
);
check('起点ページはスクリプトを nonce で縛る', /script-src 'nonce-/.test(String(first.page.headers['content-security-policy'])));
check('別名の Host（DNSリバインディング）は拒否', (await raw(first.port, 'GET', '/', { Host: `evil.example:${first.port}` })).status === 403);
check('Web版のページから直接の送信は拒否（起点ページ経由のみ）', (await post(first.port, { ...handoffData.member, state: first.state }, config.webOrigin)).status === 403);
check('他のサイトからの送信は拒否', (await post(first.port, { ...handoffData.member, state: first.state }, 'https://evil.example')).status === 403);
check('確認コードが違えば拒否（受け口は開いたまま）', (await post(first.port, { ...handoffData.member, state: 'x'.repeat(43) })).status === 403);
check('中身が足りなければ拒否', (await post(first.port, { state: first.state })).status === 400);
const stale = await post(first.port, { ...handoffData.staleKey, state: first.state });
check('台帳の現行鍵と違う鍵は受け取らない', stale.status === 422 && /一致しません/.test((JSON.parse(stale.text) as { message?: string }).message ?? ''));
await new Promise((r) => setTimeout(r, 300));
check('受け口は1回で閉じる', await post(first.port, { ...handoffData.member, state: first.state }).then(() => false, () => true));
check('受け取れなかったので未接続のまま', (await call('list_projects', {})).isError);

const second = await startHandoff();
const accepted = await post(second.port, { ...handoffData.member, state: second.state });
check('正しい受け渡しで接続できる', accepted.status === 200, accepted.status);
check('接続後は「接続済み」', /接続済み/.test((await call('connect_ecorismap', {})).text));
const saved = JSON.parse(readFileSync(config.credentialFile, 'utf8')) as { uid?: string; refreshToken?: string };
check('接続情報はPC内のファイルに保存される（エミュレータ）', saved.uid === 'member-uid' && typeof saved.refreshToken === 'string');

console.log('list_projects');
const projects = (await call('list_projects', {})).json as { projectId: string; readable: boolean; name?: string; reason?: string; role: string }[];
const byId = Object.fromEntries(projects.map((p) => [p.projectId, p]));
check('p1 は名前まで読める', byId.p1?.readable === true && byId.p1.name === '猛禽類調査2026' && byId.p1.role === 'MEMBER', byId.p1);
check('p2 管理者の旧世代の鍵で包まれていても読める', byId.p2?.readable === true, byId.p2);
check('p3 差し替えられた鍵は使わない', byId.p3?.readable === false && /一致しない/.test(byId.p3.reason ?? ''), byId.p3);
check('p4 旧方式は読めないと返す', byId.p4?.readable === false && /旧方式/.test(byId.p4.reason ?? ''), byId.p4);
check('p5 メンバーでないものは出ない', byId.p5 === undefined, byId.p5);
check('p6 鍵が未共有なら理由つきで返す', byId.p6?.readable === false && /再共有/.test(byId.p6.reason ?? ''), byId.p6);
check('p7 アーカイブ済みは既定で出ない', byId.p7 === undefined, byId.p7);
const withArchived = (await call('list_projects', { includeArchived: true })).json as { projectId: string }[];
check('p7 は includeArchived で出る', withArchived.some((p) => p.projectId === 'p7'));

console.log('get_project_layers');
const layers = (await call('get_project_layers', { projectId: 'p1' })).json as { layerId: string; name: string; type: string; fields: { name: string; choices?: string[] }[] }[];
const pointLayer = layers.find((l) => l.layerId === 'layer-point');
check('レイヤ5本・種別と属性項目が読める', layers.length === 5 && pointLayer?.type === 'POINT' && pointLayer.fields[0].choices?.includes('オオタカ') === true, layers);
check('メンバーでないプロジェクトは拒否', (await call('get_project_layers', { projectId: 'p5' })).isError);
check('存在しないプロジェクトも同じ応答', (await call('get_project_layers', { projectId: 'nope' })).text === (await call('get_project_layers', { projectId: 'p5' })).text);
check('鍵が差し替えられたプロジェクトは拒否', (await call('get_project_layers', { projectId: 'p3' })).isError);

console.log('get_layer_records');
type FC = { totalMatched: number; returned: number; hasMore: boolean; unreadableGroups?: number; features: { id: string; geometry: { type: string; coordinates: unknown } | null; properties: Record<string, unknown> }[] };
const records = async (args: object) => (await call('get_layer_records', { projectId: 'p1', ...args })).json as FC;

const points = await records({ layerId: 'layer-point' });
const ids = points.features.map((f) => f.id).sort();
check('自分の分＋共通だけ（削除済み・他人の非公開・テンプレートは出ない）', ids.join() === 'm1,m2,o1,o2', ids);
const m1 = points.features.find((f) => f.id === 'm1');
check('点は [経度, 緯度]', JSON.stringify(m1?.geometry) === '{"type":"Point","coordinates":[139.7,35.6]}', m1?.geometry);
const rawText = JSON.stringify(points);
check('写真の鍵・URL・サムネイルは渡さない', !/SECRET-PHOTO-KEY|secret-url|base64/.test(rawText) && /IMG_0001\.jpg/.test(rawText));
check('属性で絞れる', (await records({ layerId: 'layer-point', where: { 種名: 'オオタカ' } })).totalMatched === 2);
check('範囲で絞れる', (await records({ layerId: 'layer-point', bbox: [140, 36, 141, 37] })).features.map((f) => f.id).sort().join() === 'o1,o2');
const none = await records({ layerId: 'layer-point', geometry: 'none' });
check('geometry=none はジオメトリなし', none.features.every((f) => f.geometry === null));

const line = (await records({ layerId: 'layer-line' })).features[0];
check('線は LineString（標高つき5点）', line?.geometry?.type === 'LineString' && JSON.stringify((line.geometry.coordinates as number[][])[4]) === '[139.04,35.04,104]', line?.geometry);
const lineCentroid = (await records({ layerId: 'layer-line', geometry: 'centroid' })).features[0];
check('centroid は代表点と頂点数', lineCentroid?.geometry?.type === 'Point' && lineCentroid.properties._vertexCount === 5, lineCentroid);
const polygon = (await records({ layerId: 'layer-polygon' })).features[0];
const rings = polygon?.geometry?.coordinates as number[][][];
check('面は閉じた外周＋穴', polygon?.geometry?.type === 'Polygon' && rings.length === 2 && rings[0].length === 5 && rings[1].length === 4, polygon?.geometry);

const bulk = await records({ layerId: 'layer-bulk', limit: 150, offset: 300, geometry: 'none' });
check('複数docにまたがる世代を連結して読める（400件・書きかけの世代は無視）', bulk.totalMatched === 400 && bulk.returned === 100 && bulk.hasMore === false && !bulk.features.some((f) => f.id === 'incomplete'), { total: bulk.totalMatched, returned: bulk.returned });
check('limit の上限を超える指定は拒否', (await call('get_layer_records', { projectId: 'p1', layerId: 'layer-bulk', limit: 99999 })).isError);

const mixed = await records({ layerId: 'layer-mixed' });
check('開けない分は件数だけ返し、読める分は返す', mixed.unreadableGroups === 1 && mixed.features.map((f) => f.id).join() === 'x1', mixed);
check('存在しないレイヤは拒否', (await call('get_layer_records', { projectId: 'p1', layerId: 'nope' })).isError);

console.log('絞り込み（filters）');
const idsOf = async (args: object) => ((await records({ layerId: 'layer-point', geometry: 'none', ...args })).features ?? []).map((f) => f.id).sort().join();
check('数の範囲（個体数 >= 2）', (await idsOf({ filters: [{ field: '個体数', op: 'gte', value: 2 }] })) === 'm1,o2');
check('部分一致（種名に「タカ」）', (await idsOf({ filters: [{ field: '種名', op: 'contains', value: 'ﾀｶ' }] })) === 'm1,o2');
check('日付の範囲（6月中。日付だけの上限はその日を含む）', (await idsOf({ filters: [{ field: '確認日時', op: 'between', values: ['2026-06-01', '2026-06-30'] }] })) === 'm1,m2');
check('チェック項目は選んだ項目ごと（行動に旋回）', (await idsOf({ filters: [{ field: '行動', op: 'eq', value: '旋回' }] })) === 'm1,o2');
check('写真のある記録だけ', (await idsOf({ filters: [{ field: '写真', op: 'notEmpty' }] })) === 'm1,o2');
check('where と filters を併用できる', (await idsOf({ where: { 種名: 'オオタカ' }, filters: [{ field: '個体数', op: 'lt', value: 3 }] })) === 'm1');
const badField = await call('get_layer_records', { projectId: 'p1', layerId: 'layer-point', filters: [{ field: '種', op: 'eq', value: 'x' }] });
check('無い項目は使える項目を添えて断る', badField.isError && /使える項目/.test(badField.text), badField.text);
const badValue = await call('get_layer_records', { projectId: 'p1', layerId: 'layer-point', filters: [{ field: '個体数', op: 'gt', value: 'たくさん' }] });
check('数の項目に数でない境目は断る', badValue.isError, badValue.text);
const photoField = (await records({ layerId: 'layer-point', where: { 種名: 'ハヤブサ' } })).features;
check('写真の項目は photoName と photoId だけ', JSON.stringify((await records({ layerId: 'layer-point' })).features.find((f) => f.id === 'o2')?.properties.写真) === '[{"photoName":"EMAP_20260601_0930_abcd.jpg","photoId":"ph2"}]' && photoField.length === 1);

console.log('summarize_layer');
type Summary = { totalMatched: number; totalRecords: number; groupCount: number; groups: { key: Record<string, string>; count: number; stats?: Record<string, { count: number; sum?: number; mean?: number; min?: unknown; max?: unknown }> }[]; note?: string };
const summarize = async (args: object) => (await call('summarize_layer', { projectId: 'p1', layerId: 'layer-point', ...args })).json as Summary;
const bySpecies = await summarize({ groupBy: ['種名'], stats: ['個体数'] });
const taka = bySpecies.groups.find((g) => g.key.種名 === 'オオタカ');
check('種名ごとの件数と個体数の合計', bySpecies.totalMatched === 4 && bySpecies.groups[0].key.種名 === 'オオタカ' && taka?.count === 2 && taka.stats?.個体数.sum === 5, bySpecies);
const byMonth = await summarize({ groupBy: ['確認日時'], dateBucket: 'month' });
check('月ごとの件数', JSON.stringify(byMonth.groups.map((g) => [g.key.確認日時, g.count]).sort()) === '[["2026-06",2],["2026-07",2]]', byMonth.groups);
const byAction = await summarize({ groupBy: ['行動'] });
check('チェック項目は選んだ項目ごとに数え、注意書きを付ける', byAction.groups.find((g) => g.key.行動 === '旋回')?.count === 2 && typeof byAction.note === 'string', byAction);
const filtered = await summarize({ filters: [{ field: '確認日時', op: 'gte', value: '2026-07-01' }], stats: ['確認日時'] });
check('絞り込んでから全体の統計（日付は最初と最後）', filtered.totalMatched === 2 && filtered.groups[0].stats?.確認日時.count === 2 && typeof filtered.groups[0].stats?.確認日時.min === 'string', filtered);
check('文字の項目の統計は断る', (await call('summarize_layer', { projectId: 'p1', layerId: 'layer-point', stats: ['種名'] })).isError);

console.log('search_projects');
type Search = { totalMatched: number; scannedProjects: number; projects: { projectId: string; matched: number; layers: { layerId: string; matched: number }[] }[]; features?: { id: string; properties: Record<string, unknown> }[]; incomplete?: boolean };
const search = async (args: object) => (await call('search_projects', args)).json as Search;
const found = await search({ text: 'ｵｵﾀｶ' });
check(
  'プロジェクトをまたいで文字で探す（削除済みは出ない）',
  found.totalMatched >= 2 && found.projects.some((p) => p.projectId === 'p1') && !(found.features ?? []).some((f) => f.id === 'm3') &&
    (found.features ?? []).every((f) => typeof f.properties._projectName === 'string' && typeof f.properties._layerName === 'string'),
  found
);
const counted = await search({ filters: [{ field: '個体数', op: 'gte', value: 3 }], countOnly: true });
check('項目の条件で探し、件数だけ返す（その項目を持つレイヤだけ）', counted.features === undefined && counted.projects.find((p) => p.projectId === 'p1')?.layers.some((l) => l.layerId === 'layer-point' && l.matched === 1) === true, counted);
const byLayerName = await search({ layerName: '踏査', countOnly: true });
check('レイヤ名で絞れる', byLayerName.projects.every((p) => p.layers.every((l) => l.layerId === 'layer-line')), byLayerName);
check('条件なしは断る', (await call('search_projects', {})).isError);
const onlyP3 = await search({ text: 'オオタカ', projectIds: ['p3'] });
check('読めないプロジェクトは探さず、理由を返す', onlyP3.totalMatched === 0, onlyP3);

console.log('get_record_photos');
const callRaw = async (args: object) =>
  (await client.callTool({ name: 'get_record_photos', arguments: { projectId: 'p1', layerId: 'layer-point', ...args } as Record<string, unknown> })) as ToolResult;
const full = await callRaw({ recordId: 'o2' });
const fullMeta = JSON.parse(full.content[0].text ?? '{}') as { photos: { status: string; width?: number; height?: number }[] };
const image = full.content.find((c) => c.type === 'image');
check('写真を Storage から読んで復号し、長辺1568pxに縮めて画像で返す', !full.isError && image?.mimeType === 'image/jpeg' && fullMeta.photos[0].status === 'ok' && fullMeta.photos[0].width === 1568 && fullMeta.photos[0].height === 784, fullMeta);
check('写真の鍵・保存先・トークンは返さない', !JSON.stringify(full.content.filter((c) => c.type === 'text')).match(/SECRET-DOWNLOAD-TOKEN|PHOTO%2F|projects\/p1\/PHOTO|"key"/));
const preview = await callRaw({ recordId: 'o2', size: 'preview' });
check('縮小版（記録の中のサムネイル）を返す', preview.content.some((c) => c.type === 'image' && c.mimeType === 'image/jpeg'));
const broken = await callRaw({ recordId: 'm1' });
const brokenMeta = JSON.parse(broken.content[0].text ?? '{}') as { returned: number; photos: { status: string }[] };
check('読めない写真は理由を返す（画像は無し）', !broken.isError && brokenMeta.returned === 0 && brokenMeta.photos[0].status !== 'ok', brokenMeta);
check('写真の無い記録は断る', (await callRaw({ recordId: 'm2' })).isError === true);
check('無い記録は断る', (await callRaw({ recordId: 'nope' })).isError === true);
check('写真でない項目は断る', (await callRaw({ recordId: 'o2', field: '種名' })).isError === true);

console.log('調査用プロジェクトの作成');
const presets = (await call('list_survey_presets', {})).json as { maps: { preset: string }[]; layers: { preset: string; name: string }[] };
check('プリセットの一覧（地図とレイヤ）', presets.maps.some((m) => m.preset === 'std') && presets.layers.some((l) => l.preset === 'preset-layer-plant-fieldnote'), presets.layers.map((l) => l.preset));
const areaGeo = {
  type: 'Feature',
  properties: {},
  geometry: { type: 'Polygon', coordinates: [[[141.80, 39.60], [141.82, 39.60], [141.82, 39.62], [141.80, 39.62]]] },
};
const draftArgs = {
  name: 'スモーク調査2026',
  abstract: 'コネクタから作成',
  maps: [{ preset: 'preset-map-seamlessphoto' }, { preset: 'std' }],
  layers: [
    { preset: 'preset-layer-plant-fieldnote', permission: 'PRIVATE' },
    { name: '哺乳類フィールドサイン', type: 'POINT', fields: [{ name: '種名', format: 'STRING' }, { name: '痕跡', format: 'CHECK', choices: ['糞', '足跡', '食痕'] }, { name: '確認日', format: 'DATESTRING' }] },
  ],
  area: { source: 'user-file', geometry: areaGeo, name: '対象事業実施区域' },
};
type Draft = { draftId: string; summary: { layers: { name: string; permission: string }[]; surveyArea: { parts: number; areaHa: number } | null; initialView: { zoom: number } }; warnings: string[] };
const draft = (await call('draft_survey_project', draftArgs)).json as Draft;
check('下書きは何も書かずに要約を返す', typeof draft?.draftId === 'string' && draft.summary.layers.length === 2 && draft.summary.surveyArea?.parts === 1 && draft.summary.layers[0].permission.startsWith('PRIVATE'), draft);
check('辞書の語は載らないことを知らせる', draft.warnings.some((w) => /候補リスト（11759語）/.test(w)), draft.warnings);
const projectsBefore = ((await call('list_projects', {})).json as { projectId: string }[]).length;
check('下書きの段階ではプロジェクトは増えない', projectsBefore === ((await call('list_projects', {})).json as unknown[]).length);
check('地名から推し量った範囲は面にしない', (await call('draft_survey_project', { ...draftArgs, area: { source: 'place-name', bbox: [141.8, 39.6, 141.9, 39.7] } })).isError);
check('地名なら最初に表示する位置だけで作れる', !(await call('draft_survey_project', { ...draftArgs, area: { source: 'place-name', center: { latitude: 39.64, longitude: 141.95 } } })).isError);
check('選択肢の無い CHECK は断る', (await call('draft_survey_project', { ...draftArgs, layers: [{ name: 'x', type: 'POINT', fields: [{ name: 'a', format: 'CHECK' }] }] })).isError);
check('予約済みのレイヤ名は断る', (await call('draft_survey_project', { ...draftArgs, layers: [{ name: '軌跡', type: 'LINE', fields: [{ name: 'a', format: 'STRING' }] }] })).isError);
check('名前が下書きと違えば作らない', (await call('create_survey_project', { draftId: draft.draftId, name: '別の名前' })).isError);
check('無い下書きでは作らない', (await call('create_survey_project', { draftId: 'nope', name: draftArgs.name })).isError);
const created = await call('create_survey_project', { draftId: draft.draftId, name: draftArgs.name });
const createdJson = created.json as { projectId: string; layers: { name: string; layerId: string; type: string }[]; surveyAreaRecords: number };
check('作成できる（Rulesを通り、読み戻して確かめる）', !created.isError && typeof createdJson?.projectId === 'string' && createdJson.surveyAreaRecords === 1, created.text);
const again = (await call('create_survey_project', { draftId: draft.draftId, name: draftArgs.name })).json as { projectId: string; alreadyCreated?: boolean };
check('同じ下書きで呼び直しても2つ目は作らない', again?.projectId === createdJson?.projectId && again.alreadyCreated === true, again);
if (createdJson?.projectId) {
  const pid = createdJson.projectId;
  const mine = ((await call('list_projects', {})).json as { projectId: string; name?: string; role: string; readable: boolean }[]).find((p) => p.projectId === pid);
  check('作ったプロジェクトが一覧に出て、自分がオーナー', mine?.readable === true && mine.name === draftArgs.name && mine.role === 'OWNER', mine);
  const layers = (await call('get_project_layers', { projectId: pid })).json as { layerId: string; name: string; type: string; permission: string; fields: { name: string; format: string; choices?: string[] }[] }[];
  check(
    '野帳・調査範囲・メモ・軌跡のレイヤがある',
    JSON.stringify(layers.map((l) => l.name)) === JSON.stringify(['植物フロラ野帳', '哺乳類フィールドサイン', '調査範囲', 'メモ', '軌跡']),
    layers.map((l) => l.name)
  );
  check('独自の項目と選択肢が入る', JSON.stringify(layers.find((l) => l.name === '哺乳類フィールドサイン')?.fields.find((f) => f.name === '痕跡')?.choices) === '["糞","足跡","食痕"]');
  const areaLayer = layers.find((l) => l.name === '調査範囲');
  check('調査範囲は COMMON の面', areaLayer?.type === 'POLYGON' && areaLayer.permission === 'COMMON', areaLayer);
  const areaRecords = (await call('get_layer_records', { projectId: pid, layerId: areaLayer?.layerId ?? '' })).json as { features: { geometry: { type: string; coordinates: number[][][] }; properties: Record<string, unknown> }[] };
  const ring = areaRecords?.features[0]?.geometry.coordinates[0];
  check(
    '調査範囲の面が読める（閉じた環・名称つき）',
    areaRecords?.features.length === 1 && areaRecords.features[0].geometry.type === 'Polygon' && ring?.length === 5 &&
      JSON.stringify(ring[0]) === JSON.stringify(ring[4]) && areaRecords.features[0].properties.名称 === '対象事業実施区域',
    areaRecords
  );
}

console.log('接続の解除');
check('解除できる', /解除しました/.test((await call('disconnect_ecorismap', {})).text));
check('解除後はPCの接続情報が消える', (() => { try { readFileSync(config.credentialFile); return false; } catch { return true; } })());
check('解除後は読めない', (await call('list_projects', {})).isError);

await client.close();
console.log(failed === 0 ? '\nすべて通りました' : `\n${failed}件 失敗`);
process.exit(failed === 0 ? 0 : 1);
