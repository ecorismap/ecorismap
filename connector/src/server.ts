import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Account } from './account.js';
import { ConnectorError, EcorisMapReader } from './ecorismap.js';
import { NotConnectedError, OutdatedConnectorError } from './firebase.js';
import { FILTER_OPS } from './filters.js';
import { PRESET_CATALOG } from './presets.js';
import { catalogSummary, CUSTOM_FIELD_FORMATS } from './survey.js';
import { SurveyProjectCreator } from './writer.js';
import { CONNECTOR_VERSION } from './version.js';

const MAX_LIMIT = 2000;
// connect_ecorismap で受け渡しを待つ時間。Claude側のツール呼び出しの待ち時間（既定60秒）に収める
const CONNECT_WAIT_MS = Number(process.env.ECORISMAP_CONNECTOR_CONNECT_WAIT_MS ?? 40_000);

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
type ToolResult = { content: Content[]; isError?: boolean };
const text = (value: string, isError = false): ToolResult => ({ content: [{ type: 'text', text: value }], ...(isError ? { isError } : {}) });

export const createServer = (account: Account): McpServer => {
  const reader = new EcorisMapReader(account);
  const creator = new SurveyProjectCreator(account, reader, PRESET_CATALOG);
  const server = new McpServer({ name: 'ecorismap', version: CONNECTOR_VERSION });
  const readOnly = { readOnlyHint: true, openWorldHint: false };

  /** ツールの結果をJSONの文字列で返す。想定内の失敗は isError で伝え、想定外は詳細を出さない。 */
  const run = (fn: () => Promise<unknown>, failure?: string): Promise<ToolResult> =>
    runContent(async () => text(JSON.stringify(await fn())), failure);

  const runContent = async (fn: () => Promise<ToolResult>, failure = '読み取りに失敗しました'): Promise<ToolResult> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof OutdatedConnectorError) return text(e.message, true);
      if (e instanceof NotConnectedError) {
        if (e.revoked) await account.forget();
        return text(`${e.message}（connect_ecorismap で接続できます）`, true);
      }
      if (e instanceof ConnectorError) return text(e.message, true);
      console.error('[ecorismap-connector]', e);
      return text(failure, true);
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

  // 絞り込みの条件。z.tuple は JSON Schema の items が空（{}）になり、Claudeデスクトップ（API）がツールごと読み込まないので使わない
  const scalar = z.union([z.string(), z.number()]);
  const filtersSchema = z
    .array(
      z.object({
        field: z.string().min(1).describe('属性項目名（get_project_layers の fields[].name）。_recordedBy・_updatedAt・_permission も使える'),
        op: z
          .enum(FILTER_OPS as unknown as [string, ...string[]])
          .describe(
            'eq/ne: 一致・不一致（全角半角・大文字小文字を無視。日付だけ・月だけの指定はその日・その月の全体）。contains/notContains: 部分一致。' +
              'in: values のどれか。gt/gte/lt/lte/between: 範囲（数・日付・時刻の項目は値として比べる。日付・月の上限はその日・その月の終わりまで含む。' +
              '範囲型（NUMBERRANGE・TIMERANGE）の項目には使えない。未採番の連番 0 は含めない）。empty/notEmpty: 未入力か（写真の項目は写真の有無）'
          ),
        value: scalar.optional().describe('比べる値。日付は 2026-06-01 や 2026-06-01T09:00+09:00、月だけなら 2026-06、年だけなら 2026（6/1 のような年の無い書き方は読めない）'),
        values: z.array(scalar).max(200).optional().describe('in の候補、between の [下限, 上限]'),
      })
    )
    .max(20)
    .optional()
    .describe('絞り込みの条件（すべて満たす記録）。チェック項目（CHECK）は選んだ項目ごとに比べる');
  const bboxSchema = z.array(z.number()).length(4).optional().describe('範囲 [西, 南, 東, 北]（経度・緯度の度）。頂点が1つでも入る記録');
  const whereSchema = z
    .record(z.string(), scalar)
    .optional()
    .describe(
      '属性の一致条件（filters の eq と同じ。全角半角・大文字小文字を無視）。例 {"種名": "オオタカ"}。' +
        'チェック項目は1つ書くと選んだ項目のどれか、"飛翔,旋回" のように複数書くとその組み合わせちょうど（順不同）'
    );
  type FilterArg = { field: string; op: string; value?: string | number; values?: (string | number)[] }[] | undefined;
  const toFilters = (f: FilterArg) => f as Parameters<typeof reader.getLayerRecords>[0]['filters'];

  server.registerTool(
    'get_layer_records',
    {
      title: 'レイヤの記録',
      description:
        'レイヤの記録（地物）を GeoJSON FeatureCollection で返す。properties は属性項目で、' +
        '_recordedBy（記録者名）・_updatedAt などの下線つき項目はコネクタが付けたもの。' +
        'filters で数・日付の範囲や部分一致で絞れる。件数や内訳だけが要るときは summarize_layer を使う（記録を読み込まずに済む）。' +
        '件数が多いときは limit/offset で分けて読む。geometry を none にすると軽い。軌跡など頂点の多い線は centroid（代表点）にできる。' +
        '写真の項目は photoName と photoId だけを返す（写真そのものは get_record_photos）。削除済みの記録とテンプレートは含まない。',
      inputSchema: {
        projectId: z.string().min(1),
        layerId: z.string().min(1).describe('get_project_layers の layerId'),
        limit: z.number().int().min(1).max(MAX_LIMIT).optional().describe(`返す件数の上限（既定200・最大${MAX_LIMIT}）`),
        offset: z.number().int().min(0).optional().describe('読み飛ばす件数（既定0）'),
        bbox: bboxSchema,
        where: whereSchema,
        filters: filtersSchema,
        geometry: z.enum(['full', 'centroid', 'none']).optional().describe('ジオメトリの返し方（既定 full）'),
      },
      annotations: readOnly,
    },
    ({ projectId, layerId, limit, offset, bbox, where, filters, geometry }) =>
      run(() =>
        reader.getLayerRecords({
          projectId,
          layerId,
          limit: limit ?? 200,
          offset: offset ?? 0,
          bbox: bbox as [number, number, number, number] | undefined,
          where,
          filters: toFilters(filters),
          geometry: geometry ?? 'full',
        })
      )
  );

  server.registerTool(
    'summarize_layer',
    {
      title: 'レイヤの集計',
      description:
        'レイヤの記録を絞り込んで、項目ごとの件数（groupBy）と、項目の統計（stats）を返す。stats は、数の項目なら件数・合計・最小・最大・平均、' +
        '日付の項目なら件数・最初・最後（このPCの時刻帯の日付・日時）、時刻の項目なら件数・最小・最大・平均。' +
        '記録そのものは返さないので、件数の多いレイヤでも速く・軽い。例: 種名ごとの件数、月ごとの確認数（groupBy に日付の項目＋dateBucket: month）、' +
        '種名ごとの胸高直径の平均。groupBy を空にすると全体の件数と統計だけ。チェック項目は選んだ項目ごとに数える。',
      inputSchema: {
        projectId: z.string().min(1),
        layerId: z.string().min(1).describe('get_project_layers の layerId'),
        groupBy: z.array(z.string().min(1)).max(3).optional().describe('まとめる項目（最大3つ）。_recordedBy（記録者）・_updatedAt も使える'),
        stats: z.array(z.string().min(1)).max(5).optional().describe('統計を出す項目（数・日付・時刻の項目、最大5つ）'),
        dateBucket: z.enum(['day', 'week', 'month', 'year']).optional().describe('groupBy の日付の項目のまとめ方（既定 day）'),
        limit: z.number().int().min(1).max(1000).optional().describe('返す組の数の上限（件数の多い順。既定200）'),
        bbox: bboxSchema,
        where: whereSchema,
        filters: filtersSchema,
      },
      annotations: readOnly,
    },
    ({ projectId, layerId, groupBy, stats, dateBucket, limit, bbox, where, filters }) =>
      run(() =>
        reader.summarizeLayer({
          projectId,
          layerId,
          groupBy: groupBy ?? [],
          stats: stats ?? [],
          dateBucket,
          limit: limit ?? 200,
          bbox: bbox as [number, number, number, number] | undefined,
          where,
          filters: toFilters(filters),
        })
      )
  );

  server.registerTool(
    'search_projects',
    {
      title: 'プロジェクト横断検索',
      description:
        '参加しているプロジェクトをまたいで記録を探す（例: 全プロジェクトのオオタカの記録）。text は属性の値・写真名・記録者名の部分一致、' +
        'filters は項目名で絞る（その項目を持つレイヤだけを探す）。layerName でレイヤ名を絞ると速い（例: 重要種）。' +
        '速さのため、直前（数分以内）に読んだレイヤは読み直さずに使う。最新の内容が要るときは get_layer_records で確かめる。' +
        'まず countOnly で件数の分布を見て、必要なプロジェクトだけを get_layer_records で読むと効率がよい。' +
        '時間内に探しきれないと incomplete を返す。続きは unscannedProjectIds と partialProjects の projectId を projectIds に指定して呼び直し、' +
        'その分のプロジェクトの結果は前回の結果に足さずに置き換える。条件の書き間違い（読めない日付など）は誤りとして返す。',
      inputSchema: {
        text: z.string().min(1).max(200).optional().describe('記録のどこかに含まれる文字（全角半角・大文字小文字を無視）'),
        filters: filtersSchema,
        layerName: z.string().min(1).max(100).optional().describe('レイヤ名に含まれる文字で、探すレイヤを絞る'),
        projectIds: z.array(z.string().min(1)).max(200).optional().describe('探すプロジェクトを絞る（list_projects の projectId）'),
        includeArchived: z.boolean().optional().describe('アーカイブ済みも探すか（既定 false）'),
        countOnly: z.boolean().optional().describe('件数だけ返す（既定 false）'),
        limit: z.number().int().min(1).max(500).optional().describe('返す記録の上限（既定100）'),
        geometry: z.enum(['full', 'centroid', 'none']).optional().describe('ジオメトリの返し方（既定 centroid）'),
      },
      annotations: readOnly,
    },
    ({ text: needle, filters, layerName, projectIds, includeArchived, countOnly, limit, geometry }) =>
      run(async () => {
        if (!needle && (!filters || filters.length === 0) && !layerName) {
          throw new ConnectorError('text・filters・layerName のどれかを指定してください');
        }
        return reader.searchProjects({
          text: needle,
          filters: toFilters(filters),
          layerName,
          projectIds,
          includeArchived: includeArchived ?? false,
          countOnly: countOnly ?? false,
          limit: limit ?? 100,
          geometry: geometry ?? 'centroid',
        });
      })
  );

  server.registerTool(
    'get_record_photos',
    {
      title: '記録の写真',
      description:
        '記録に付いた写真を画像として返す（このPCで復号する）。recordId は get_layer_records の features[].id。' +
        'size: preview は記録に入っている小さな縮小版（速い・高さ150px程度）、full は元の写真を長辺1568pxまで縮めたもの（既定）。' +
        '1回に返す枚数は maxPhotos まで（full は最大4枚、preview は最大20枚）。時間（約40秒）と量に上限があり、読みきれなかった写真は理由とともに返すので、' +
        'photoId を指定して改めて読む。photoId は get_layer_records の写真の項目にある。',
      inputSchema: {
        projectId: z.string().min(1),
        layerId: z.string().min(1).describe('get_project_layers の layerId'),
        recordId: z.string().min(1).describe('記録の id（get_layer_records の features[].id）'),
        field: z.string().min(1).optional().describe('写真の項目名（省略するとすべての写真の項目）'),
        photoId: z.string().min(1).optional().describe('特定の写真だけを読む'),
        size: z.enum(['preview', 'full']).optional().describe('preview（縮小版）か full（既定）'),
        maxPhotos: z.number().int().min(1).max(20).optional().describe('返す枚数の上限（full は4枚まで、preview は20枚まで。既定 full 2枚・preview 6枚）'),
      },
      annotations: readOnly,
    },
    ({ projectId, layerId, recordId, field, photoId, size, maxPhotos }) =>
      runContent(async () => {
        const mode = size ?? 'full';
        const cap = mode === 'full' ? 4 : 20;
        const { summary, images } = await reader.getRecordPhotos({
          projectId,
          layerId,
          recordId,
          field,
          photoId,
          size: mode,
          maxPhotos: Math.min(maxPhotos ?? (mode === 'full' ? 2 : 6), cap),
        });
        return {
          content: [{ type: 'text', text: JSON.stringify(summary) }, ...images.map((img): Content => ({ type: 'image', data: img.data, mimeType: img.mimeType }))],
        };
      })
  );

  const permissionSchema = z.enum(['PRIVATE', 'PUBLIC', 'COMMON']);

  server.registerTool(
    'list_survey_presets',
    {
      title: '調査用プロジェクトの部品',
      description:
        '調査用のプロジェクトを作るときに使える地図（maps）と野帳のレイヤ（layers）のプリセット、独自の項目で使える形式、公開範囲の意味を返す。' +
        'draft_survey_project の前に呼んで、利用者の調査に合うものを選ぶ。',
      inputSchema: {},
      annotations: readOnly,
    },
    () => run(async () => catalogSummary(PRESET_CATALOG))
  );

  server.registerTool(
    'draft_survey_project',
    {
      title: '調査用プロジェクトの下書き',
      description:
        '新しい共有プロジェクト（地図・野帳のレイヤ・調査範囲・最初に表示する位置）の下書きを作り、内容の要約と draftId を返す。何も書き込まない。' +
        '要約を利用者に見せて確認をとってから create_survey_project で作る。' +
        '調査範囲（area）: 利用者が渡したファイルの形（GeoJSON の Polygon・MultiPolygon、座標は [経度, 緯度]）なら source=user-file で geometry、' +
        '利用者が示した座標の四角なら source=user-coordinates で bbox [西, 南, 東, 北]。' +
        '地名しか分からないときは source=place-name で center（最初に表示する位置）だけを渡す（推し量った境界を面にしない）。' +
        'レイヤ（layers）: プリセットは preset（名前と公開範囲だけ変えられる）、独自のものは name・type・fields（format は ' +
        CUSTOM_FIELD_FORMATS.join('・') +
        '、LIST・RADIO・CHECK は choices が必須）。' +
        '地図（maps）: 省略するとアプリの既定（陰影起伏図・地理院地図）。指定すると既定は入らないので、下地が要るなら std なども並べる。' +
        '上にあるものほど上に重なる（衛星画像・標準地図はいつも一番下の背景）。preset か、独自のタイル（name・https の {z}/{x}/{y} を含む url。利用者が示したURLだけを使う）。' +
        '作るのは新しいプロジェクトだけで、作った人（自分）がオーナーになる。メンバーはアプリで追加する。',
      inputSchema: {
        name: z.string().min(1).max(100).describe('プロジェクト名'),
        abstract: z.string().max(2000).optional().describe('概要'),
        maps: z
          .array(
            z.object({
              preset: z.string().min(1).optional().describe('list_survey_presets の maps[].preset'),
              name: z.string().min(1).optional().describe('独自の地図の名前'),
              url: z.string().min(1).optional().describe('独自の地図のタイルURL（https・{z}/{x}/{y} を含む）'),
              attribution: z.string().optional().describe('独自の地図の出典'),
              visible: z.boolean().optional().describe('最初から表示するか（既定は表示。衛星画像・標準地図は非表示）'),
            })
          )
          .max(15)
          .optional()
          .describe('地図（上から重なる順）。省略するとアプリの既定'),
        layers: z
          .array(
            z.object({
              preset: z.string().min(1).optional().describe('list_survey_presets の layers[].preset'),
              name: z.string().min(1).optional().describe('レイヤ名（プリセットでは名前を変えるとき）'),
              type: z.enum(['POINT', 'LINE', 'POLYGON', 'NONE']).optional().describe('独自のレイヤの種類（NONE は位置の無い記録）'),
              permission: permissionSchema.optional().describe('公開範囲（既定はプリセットのまま。独自のレイヤは PUBLIC）'),
              fields: z
                .array(
                  z.object({
                    name: z.string().min(1),
                    format: z.string().min(1).describe(CUSTOM_FIELD_FORMATS.join('・')),
                    choices: z.array(z.string()).max(200).optional().describe('LIST・RADIO・CHECK の選択肢（CHECK の選択肢に半角カンマは使えない）'),
                  })
                )
                .max(60)
                .optional()
                .describe('独自のレイヤの項目'),
            })
          )
          .min(1)
          .max(20)
          .describe('野帳のレイヤ'),
        area: z
          .object({
            source: z.enum(['user-file', 'user-coordinates', 'place-name']).describe('範囲の出どころ'),
            geometry: z.record(z.string(), z.unknown()).optional().describe('GeoJSON の Polygon・MultiPolygon（Feature・FeatureCollection でもよい）'),
            bbox: z.array(z.number()).length(4).optional().describe('[西の経度, 南の緯度, 東の経度, 北の緯度]'),
            center: z.object({ latitude: z.number(), longitude: z.number() }).optional().describe('最初に表示する位置（地名から決めたとき）'),
            zoom: z.number().int().min(1).max(18).optional().describe('center のときのズーム（既定14）'),
            name: z.string().max(100).optional().describe('調査範囲の名称（既定「調査範囲」）'),
          })
          .describe('調査範囲か、最初に表示する位置'),
      },
      annotations: readOnly,
    },
    (input) => run(() => creator.draft(input), '下書きを作れませんでした')
  );

  server.registerTool(
    'create_survey_project',
    {
      title: '調査用プロジェクトの作成',
      description:
        'draft_survey_project で作った下書きのとおりに、新しい共有プロジェクトをEcorisMapに作る（このPCで暗号化して保存し、読み戻して確かめる）。' +
        '必ず下書きの要約を利用者に見せて、作ってよいと確認できてから呼ぶ。name には下書きと同じプロジェクト名を渡す。' +
        '同じ draftId で呼び直しても、プロジェクトは1つしか作らない。',
      inputSchema: {
        draftId: z.string().min(1).describe('draft_survey_project の draftId'),
        name: z.string().min(1).describe('作るプロジェクトの名前（下書きと同じもの。確認のため）'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ draftId, name }) => run(() => creator.create(draftId, name), 'プロジェクトを作れませんでした')
  );

  return server;
};
