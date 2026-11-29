import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ConnectorError, EcorisMapReader } from './ecorismap.js';

const MAX_LIMIT = 2000;

/** ツールの結果をJSONの文字列で返す。想定内の失敗は isError で伝え、想定外は詳細を出さない。 */
const run = async (fn: () => Promise<unknown>) => {
  try {
    return { content: [{ type: 'text' as const, text: JSON.stringify(await fn()) }] };
  } catch (e) {
    const message = e instanceof ConnectorError ? e.message : '読み取りに失敗しました';
    if (!(e instanceof ConnectorError)) console.error('[ecorismap-connector]', e);
    return { content: [{ type: 'text' as const, text: message }], isError: true };
  }
};

export const createServer = (reader: EcorisMapReader): McpServer => {
  const server = new McpServer({ name: 'ecorismap', version: '0.0.1' });
  const readOnly = { readOnlyHint: true, openWorldHint: false };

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
        bbox: z
          .tuple([z.number(), z.number(), z.number(), z.number()])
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
          bbox,
          where,
          geometry: geometry ?? 'full',
        })
      )
  );

  return server;
};
