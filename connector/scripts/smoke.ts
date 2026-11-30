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

type ToolResult = { isError?: boolean; content: { type: string; text: string }[] };
const call = async (name: string, args: object) => {
  const result = (await client.callTool({ name, arguments: args as Record<string, unknown> })) as ToolResult;
  const text = result.content[0]?.text ?? '';
  return { isError: result.isError === true, text, json: result.isError || !text.startsWith('[') && !text.startsWith('{') ? undefined : JSON.parse(text) };
};

const tools = (await client.listTools()).tools.map((t) => t.name).sort();
check(
  'ツールは接続2本＋読み取り3本',
  tools.join() === 'connect_ecorismap,disconnect_ecorismap,get_layer_records,get_project_layers,list_projects',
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

console.log('接続の解除');
check('解除できる', /解除しました/.test((await call('disconnect_ecorismap', {})).text));
check('解除後はPCの接続情報が消える', (() => { try { readFileSync(config.credentialFile); return false; } catch { return true; } })());
check('解除後は読めない', (await call('list_projects', {})).isError);

await client.close();
console.log(failed === 0 ? '\nすべて通りました' : `\n${failed}件 失敗`);
process.exit(failed === 0 ? 0 : 1);
