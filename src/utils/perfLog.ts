/**
 * プロジェクト一覧の取得など、段階ごとの所要時間を調べるための計測ログ。
 * 開発ビルドでだけ動く（リリースビルドとテストでは何も測らず、何も出さない）。
 * 出すのは段階名・回数・所要時間だけで、鍵やデータの中身は出さない。
 * 配信ビルドの実機で測りたいときは、一時的に下の __DEV__ の条件を外す。
 *
 * 並列に走る処理は時間が重なるので、合計(sum)は実際の待ち時間より大きくなる。
 * 実際の待ち時間は perfWall で測った行（wall）を見る。
 */
export const PERF_LOG_ENABLED = __DEV__ && process.env.NODE_ENV !== 'test';

type PerfEntry = { count: number; sum: number; max: number };
const entries = new Map<string, PerfEntry>();
const walls: { label: string; ms: number }[] = [];

const now = () => performance.now();

/** 何度も呼ばれる処理の所要時間を、ラベルごとに回数・合計・最大で集める。 */
export const perfTime = async <T>(label: string, fn: () => Promise<T>): Promise<T> => {
  if (!PERF_LOG_ENABLED) return fn();
  const start = now();
  try {
    return await fn();
  } finally {
    const ms = now() - start;
    const entry = entries.get(label) ?? { count: 0, sum: 0, max: 0 };
    entry.count++;
    entry.sum += ms;
    entry.max = Math.max(entry.max, ms);
    entries.set(label, entry);
  }
};

/** 1つの段階の、始まりから終わりまでの実時間を測る。 */
export const perfWall = async <T>(label: string, fn: () => Promise<T>): Promise<T> => {
  if (!PERF_LOG_ENABLED) return fn();
  const start = now();
  try {
    return await fn();
  } finally {
    walls.push({ label, ms: now() - start });
  }
};

/** 集めた結果をまとめて出力し、空に戻す。 */
export const perfReport = (title: string) => {
  if (!PERF_LOG_ENABLED) return;
  const lines = [`[PERF] ===== ${title} =====`];
  for (const { label, ms } of walls) {
    lines.push(`[PERF] wall  ${label}: ${ms.toFixed(0)}ms`);
  }
  for (const [label, { count, sum, max }] of entries) {
    lines.push(
      `[PERF] each  ${label}: n=${count} sum=${sum.toFixed(0)}ms avg=${(sum / count).toFixed(0)}ms max=${max.toFixed(0)}ms`
    );
  }
  console.log(lines.join('\n'));
  entries.clear();
  walls.length = 0;
};

/** 前回の取得の残りを捨てる（取得の始めに呼ぶ）。 */
export const perfReset = () => {
  entries.clear();
  walls.length = 0;
};
