import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Account } from './account.js';
import { ConnectorError, EcorisMapReader } from './ecorismap.js';
import { NotConnectedError, OutdatedConnectorError } from './firebase.js';
import { CONNECTOR_VERSION } from './version.js';

const MAX_LIMIT = 2000;
// connect_ecorismap で受け渡しを待つ時間。Claude側のツール呼び出しの待ち時間（既定60秒）に収める
const CONNECT_WAIT_MS = Number(process.env.ECORISMAP_CONNECTOR_CONNECT_WAIT_MS ?? 40_000);

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };
const text = (value: string, isError = false): ToolResult => ({ content: [{ type: 'text', text: value }], ...(isError ? { isError } : {}) });

export const createServer = (account: Account): McpServer => {
  const reader = new EcorisMapReader(account);
  const server = new McpServer({ name: 'ecorismap', version: CONNECTOR_VERSION });
  const readOnly = { readOnlyHint: true, openWorldHint: false };

  /** ツールの結果をJSONの文字列で返す。想定内の失敗は isError で伝え、想定外は詳細を出さない。 */
  const run = async (fn: () => Promise<unknown>): Promise<ToolResult> => {
    try {
      return text(JSON.stringify(await fn()));
    } catch (e) {
      if (e instanceof OutdatedConnectorError) return text(e.message, true);
      if (e instanceof NotConnectedError) {
        if (e.revoked) await account.forget();
        return text(`${e.message}（connect_ecorismap で接続できます）`, true);
      }
      if (e instanceof ConnectorError) return text(e.message, true);
      console.error('[ecorismap-connector]', e);
      return text('読み取りに失敗しました', true);
    }
  };

  server.registerTool(
    'connect_ecorismap',
    {
      title: 'EcorisMapと接続',
      description:
        'EcorisMapと接続する。ブラウザで接続用のページが開くので、利用者がそこのボタンでEcorisMapのWeb版を開き、' +
        'ログインして「接続する」を押すと接続が済む。PINやパスワードは会話で尋ねないこと（入力はすべてブラウザで行う）。' +
        '他のツールが「接続していません」と返したときに呼ぶ。接続済みなら何もしない。',
      inputSchema: {},
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async () => {
      try {
        const status = await account.status();
        if (status.connected) return text(`接続済みです（${status.email}）`);
        const { result, url } = await account.connect(CONNECT_WAIT_MS);
        if (result?.ok) return text(`接続しました（${result.credentials.email}）。続けて読み取りができます`);
        if (result && !result.ok) return text(`接続できませんでした: ${result.message}`, true);
        return text(
          'ブラウザで接続用のページを開きました。「EcorisMap を開いて接続」を押し、開いたEcorisMapでログインして「接続する」を押してもらい、' +
            '済んだら、もう一度依頼してもらってください（接続ページは10分間有効）。' +
            `ブラウザが開かない場合は、このURLを開いてもらう: ${url}`
        );
      } catch (e) {
        console.error('[ecorismap-connector]', e);
        return text('接続を始められませんでした', true);
      }
    }
  );

  server.registerTool(
    'disconnect_ecorismap',
    {
      title: 'EcorisMapとの接続を解除',
      description: 'このPCに保存したEcorisMapのログイン情報と暗号化キーを消す。利用者が接続の解除を求めたときだけ呼ぶ。',
      inputSchema: {},
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async () => {
      await account.disconnect();
      return text('接続を解除しました。このPCに保存していたログイン情報と暗号化キーを消しました');
    }
  );

  server.registerTool(
    'list_projects',
    {
      title: 'プロジェクト一覧',
      description:
        'EcorisMapで自分が所属している共有プロジェクトの一覧（名前・概要・自分の役割・メンバー数）を返す。' +
        '読めないプロジェクトは readable=false と理由つきで返る。',
      inputSchema: { includeArchived: z.boolean().optional().describe('アーカイブ済みも含めるか（既定は含めない）') },
      annotations: readOnly,
    },
    ({ includeArchived }) => run(() => reader.listProjects(includeArchived ?? false))
  );

  server.registerTool(
    'get_project_layers',
    {
      title: 'レイヤ一覧',
      description:
        'プロジェクトのレイヤ（名前・種別 POINT/LINE/POLYGON/NONE・属性項目と選択肢）を返す。' +
        'get_layer_records の前に呼び、layerId と属性項目名を確かめる。',
      inputSchema: { projectId: z.string().min(1).describe('list_projects の projectId') },
      annotations: readOnly,
    },
    ({ projectId }) => run(() => reader.getProjectLayers(projectId))
  );

  server.registerTool(
    'get_layer_records',
    {
      title: 'レイヤの記録',
      description:
        'レイヤの記録（地物）を GeoJSON FeatureCollection で返す。properties は属性項目で、' +
        '_recordedBy（記録者名）・_updatedAt などの下線つき項目はコネクタが付けたもの。' +
        '件数が多いときは limit/offset で分けて読む。集計だけなら geometry を none にすると軽い。' +
        '軌跡など頂点の多い線は centroid（代表点）にできる。削除済みの記録とテンプレートは含まない。',
      inputSchema: {
        projectId: z.string().min(1),
        layerId: z.string().min(1).describe('get_project_layers の layerId'),
        limit: z.number().int().min(1).max(MAX_LIMIT).optional().describe(`返す件数の上限（既定200・最大${MAX_LIMIT}）`),
        offset: z.number().int().min(0).optional().describe('読み飛ばす件数（既定0）'),
        // z.tuple は JSON Schema で items が空（{}）になり、Claudeデスクトップ（API）がツールごと読み込まない。
        // 長さ4の配列として書く
        bbox: z
          .array(z.number())
          .length(4)
          .optional()
          .describe('範囲 [西, 南, 東, 北]（経度・緯度の度）。頂点が1つでも入る記録を返す'),
        where: z
          .record(z.string(), z.union([z.string(), z.number()]))
          .optional()
          .describe('属性の一致条件。例 {"種名": "オオタカ"}'),
        geometry: z.enum(['full', 'centroid', 'none']).optional().describe('ジオメトリの返し方（既定 full）'),
      },
      annotations: readOnly,
    },
    ({ projectId, layerId, limit, offset, bbox, where, geometry }) =>
      run(() =>
        reader.getLayerRecords({
          projectId,
          layerId,
          limit: limit ?? 200,
          offset: offset ?? 0,
          bbox: bbox as [number, number, number, number] | undefined,
          where,
          geometry: geometry ?? 'full',
        })
      )
  );

  return server;
};
