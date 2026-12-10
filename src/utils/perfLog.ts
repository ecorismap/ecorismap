/**
 * プロジェクト一覧の取得など、段階ごとの所要時間を調べるための計測ログ。
 * 開発ビルドでだけ動く（リリースビルドとテストでは何も測らず、何も出さない）。
 * 出すのは段階名・回数・所要時間だけで、鍵やデータの中身は出さない。
 * 配信ビルドの実機で測りたいときは、一時的に下の __DEV__ の条件を外す（開発ビルドは計算が遅く出て、
 * 実機の配信ビルドとは内訳が大きく違う。直す箇所は配信ビルドの数字で決める）。
 *
 * 並列に走る処理は時間が重なるので、合計(sum)は実際の待ち時間より大きくなる。
 * 実際の待ち時間は perfWall で測った行（wall）を見る。
 */
export const PERF_LOG_ENABLED = __DEV__ && process.env.NODE_ENV !== 'test';

type PerfEntry = { count: number; sum: number; max: number };
const entries = new Map<string, PerfEntry>();
// 時間ではない数（件数・文字数など）
const counters = new Map<string, PerfEntry>();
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

const addTo = (map: Map<string, PerfEntry>, label: string, value: number) => {
  const entry = map.get(label) ?? { count: 0, sum: 0, max: 0 };
  entry.count++;
  entry.sum += value;
  entry.max = Math.max(entry.max, value);
  map.set(label, entry);
};

/** 同期の処理の所要時間を、ラベルごとに回数・合計・最大で集める。 */
export const perfSync = <T>(label: string, fn: () => T): T => {
  if (!PERF_LOG_ENABLED) return fn();
  const start = now();
  try {
    return fn();
  } finally {
    addTo(entries, label, now() - start);
  }
};

/** 自分で測った所要時間（ミリ秒）を記録する。 */
export const perfRecord = (label: string, ms: number) => {
  if (PERF_LOG_ENABLED) addTo(entries, label, ms);
};

/** 時間ではない数（件数・文字数など）を記録する。 */
export const perfCount = (label: string, value: number) => {
  if (PERF_LOG_ENABLED) addTo(counters, label, value);
};

/** 計測中の今の時刻（ミリ秒）。計測しないときは 0 */
export const perfNow = (): number => (PERF_LOG_ENABLED ? now() : 0);

/** 次のタスクまで待つ（溜まっている画面の描き直しなどを先に済ませる）。計測しないときは待たない */
export const perfYield = (label: string): Promise<void> =>
  PERF_LOG_ENABLED ? perfWall(label, () => new Promise<void>((resolve) => setTimeout(resolve, 0))) : Promise.resolve();

// JSスレッドがふさがっていた時間を見張る。50ミリ秒ごとのタイマーの遅れが大きいとき、その遅れを記録する
let stallTimer: ReturnType<typeof setInterval> | undefined;
const STALL_INTERVAL = 50;
const STALL_THRESHOLD = 200;
export const perfWatchStart = () => {
  if (!PERF_LOG_ENABLED || stallTimer !== undefined) return;
  let last = now();
  stallTimer = setInterval(() => {
    const t = now();
    const blocked = t - last - STALL_INTERVAL;
    if (blocked > STALL_THRESHOLD) addTo(entries, `stall: JS thread blocked >${STALL_THRESHOLD}ms`, blocked);
    last = t;
  }, STALL_INTERVAL);
};
export const perfWatchStop = () => {
  if (stallTimer !== undefined) clearInterval(stallTimer);
  stallTimer = undefined;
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
  for (const [label, { count, sum, max }] of counters) {
    lines.push(`[PERF] count ${label}: n=${count} sum=${Math.round(sum)} max=${Math.round(max)}`);
  }
  console.log(lines.join('\n'));
  entries.clear();
  counters.clear();
  walls.length = 0;
};

/** 前回の取得の残りを捨てる（取得の始めに呼ぶ）。 */
export const perfReset = () => {
  entries.clear();
  counters.clear();
  walls.length = 0;
};
