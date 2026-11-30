/**
 * MCPサーバーを実際に起動し、MCPクライアントとしてツールを呼んで結果を確かめる。
 * 先にエミュレータの起動と npm run seed が必要（npm run emu:smoke でまとめて実行できる）。
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

process.env.ECORISMAP_CONNECTOR_MODE = 'emulator';
const { loadConfig, LOCAL_DIR } = await import('../src/config.js');
const config = loadConfig();
rmSync(config.credentialFile, { force: true }); // 未接続から始める
const handoffData = JSON.parse(readFileSync(resolve(LOCAL_DIR, 'emulator-handoff.json'), 'utf8')) as Record<'member' | 'staleKey', object>;

const transport = new StdioClientTransport({
  command: 'npx',
  args: ['tsx', 'src/index.ts'],
  stderr: 'inherit',
  env: {
    ...(process.env as Record<string, string>),
    ECORISMAP_CONNECTOR_MODE: 'emulator',
    ECORISMAP_CONNECTOR_OPEN_BROWSER: '0', // ブラウザの代わりにこのスクリプトが接続ページの役をする
    ECORISMAP_CONNECTOR_CONNECT_WAIT_MS: '0',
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

/** connect_ecorismap を呼び、返ってきた接続ページのURLから受け口の場所を取り出す。 */
const startHandoff = async () => {
  const result = await call('connect_ecorismap', {});
  const url = new URL(/https?:\/\/\S+/.exec(result.text)?.[0] ?? 'http://invalid/');
  return { text: result.text, port: url.searchParams.get('port'), state: url.searchParams.get('state') ?? '', url };
};
const post = (port: string | null, body: object, origin = config.webOrigin) =>
  fetch(`http://127.0.0.1:${port}/handoff`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify(body),
  });

const first = await startHandoff();
check('接続ページのURLはWeb版のもので、ポートと確認コードが付く', first.url.origin === config.webOrigin && first.url.searchParams.get('connector') === '1' && /^\d+$/.test(first.port ?? '') && first.state.length >= 40, first.text);
const preflight = await fetch(`http://127.0.0.1:${first.port}/handoff`, {
  method: 'OPTIONS',
  headers: { Origin: config.webOrigin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Private-Network': 'true' },
});
check(
  '事前確認（CORS・ローカルネットワークの許可）に答える',
  preflight.status === 204 &&
    preflight.headers.get('access-control-allow-origin') === config.webOrigin &&
    preflight.headers.get('access-control-allow-private-network') === 'true'
);
check('他のサイトからの送信は拒否', (await post(first.port, { ...handoffData.member, state: first.state }, 'https://evil.example')).status === 403);
check('確認コードが違えば拒否（受け口は開いたまま）', (await post(first.port, { ...handoffData.member, state: 'x'.repeat(43) })).status === 403);
check('中身が足りなければ拒否', (await post(first.port, { state: first.state })).status === 400);
const stale = await post(first.port, { ...handoffData.staleKey, state: first.state });
check('台帳の現行鍵と違う鍵は受け取らない', stale.status === 422 && /一致しません/.test(((await stale.json()) as { message?: string }).message ?? ''));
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
