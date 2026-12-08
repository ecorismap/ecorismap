import type { FieldType, LayerType, PhotoType, RecordType } from './types.js';

/**
 * 記録の絞り込みと集計。
 * データは暗号化されていて Firestore では絞れないので、レイヤを読んで復号したあとに、このPCの中で絞る・数える。
 *
 * 値の形（アプリの src/utils/Data.ts・DataEditCheck.tsx に合わせる）:
 * - DATETIME: dayjs().format() の ISO 文字列（時差つき）。DATESTRING: 'YYYY/MM/DD'（英語環境は 'MM/DD/YYYY'）。TIMESTRING: 'HH:mm'
 * - INTEGER・DECIMAL・SERIAL: 数（文字列のこともある）。SERIAL の 0 は未採番
 * - CHECK: 選んだ項目を ',' でつないだ文字列。NUMBERRANGE・TIMERANGE: '下限–上限'（en ダッシュ）
 * - PHOTO: 写真の配列
 */

export type FilterOp = 'eq' | 'ne' | 'contains' | 'notContains' | 'in' | 'gt' | 'gte' | 'lt' | 'lte' | 'between' | 'empty' | 'notEmpty';

export const FILTER_OPS: readonly FilterOp[] = ['eq', 'ne', 'contains', 'notContains', 'in', 'gt', 'gte', 'lt', 'lte', 'between', 'empty', 'notEmpty'];

export type Scalar = string | number;

export type FilterInput = { field: string; op: FilterOp; value?: Scalar; values?: Scalar[] };

export class FilterError extends Error {}

/** コネクタが付ける項目（属性項目と同じように絞り込み・集計に使える）。 */
export const SPECIAL_FIELDS = ['_recordedBy', '_updatedAt', '_permission'] as const;
type SpecialField = (typeof SPECIAL_FIELDS)[number];

type Kind = 'number' | 'date' | 'time' | 'multi' | 'photo' | 'text';

const NUMERIC_FORMATS = new Set(['INTEGER', 'DECIMAL', 'SERIAL']);
/** '下限–上限' の範囲の項目。大小では比べられない（文字としての一致・部分一致・空かだけ） */
const RANGE_FORMATS = new Set(['NUMBERRANGE', 'TIMERANGE']);
const DATE_FORMATS = new Set(['DATETIME', 'DATESTRING']);

const kindOf = (format: string | undefined): Kind => {
  if (!format) return 'text';
  if (NUMERIC_FORMATS.has(format)) return 'number';
  if (DATE_FORMATS.has(format)) return 'date';
  if (format === 'TIMESTRING') return 'time';
  if (format === 'CHECK') return 'multi';
  if (format === 'PHOTO') return 'photo';
  return 'text';
};

export type FieldSpec = { name: string; format: string; kind: Kind };

/** レイヤの項目と、コネクタが付ける項目の型。 */
export const fieldSpecsOf = (layer: Pick<LayerType, 'field'>): Map<string, FieldSpec> => {
  const specs = new Map<string, FieldSpec>();
  for (const f of layer.field ?? ([] as FieldType[])) specs.set(f.name, { name: f.name, format: f.format, kind: kindOf(f.format) });
  specs.set('_recordedBy', { name: '_recordedBy', format: 'STRING', kind: 'text' });
  specs.set('_updatedAt', { name: '_updatedAt', format: 'DATETIME', kind: 'date' });
  specs.set('_permission', { name: '_permission', format: 'STRING', kind: 'text' });
  return specs;
};

/** 記録とその持ち主（チャンクの組）から、絞り込みに使う生の値を取り出す。 */
export type RecordContext = { record: RecordType; owner: { userId: string; permission: string } };

export const rawValueOf = (ctx: RecordContext, field: string): unknown => {
  switch (field as SpecialField) {
    case '_recordedBy':
      return ctx.record.displayName ?? null;
    case '_updatedAt':
      return typeof ctx.record.updatedAt === 'number' ? ctx.record.updatedAt : null;
    case '_permission':
      return ctx.owner.permission;
    default:
      return ctx.record.field?.[field];
  }
};

// ---------------------------------------------------------------------------
// 値の読み替え
// ---------------------------------------------------------------------------

/** 全角・半角や大文字・小文字の違いを無視して比べるための形。 */
export const normalizeText = (value: unknown): string => String(value ?? '').normalize('NFKC').toLowerCase().trim();

const toNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const text = value.normalize('NFKC').replace(/,/g, '').trim();
  if (text === '') return undefined;
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
};

/** 日付の値。unit は書き方の細かさ（month: 月だけ、day: 日付だけ、instant: 日時）。month・day は「その月・その日の全体」として扱う。 */
type DateValue = { ms: number; dateOnly: boolean; unit: 'year' | 'month' | 'day' | 'instant' };

/** 日付・日時を時刻（ミリ秒）にする。日付だけの書き方は、このPCの時刻帯のその日の0時とする。 */
export const parseDate = (value: unknown): DateValue | undefined => {
  if (typeof value === 'number') return Number.isFinite(value) ? { ms: value, dateOnly: false, unit: 'instant' } : undefined;
  if (typeof value !== 'string') return undefined;
  const text = value.normalize('NFKC').trim();
  if (text === '') return undefined;
  // YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD（日付だけ）
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
  if (m) return localDate(Number(m[1]), Number(m[2]), Number(m[3]));
  // MM/DD/YYYY（英語環境の DATESTRING）
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (m) return localDate(Number(m[3]), Number(m[1]), Number(m[2]));
  // YYYY（年だけ）
  m = /^(\d{4})$/.exec(text);
  if (m) {
    const first = localDate(Number(m[1]), 1, 1);
    return first ? { ...first, unit: 'year' } : undefined;
  }
  // YYYY-MM / YYYY/MM（月だけ）
  m = /^(\d{4})[-/.](\d{1,2})$/.exec(text);
  if (m) {
    const first = localDate(Number(m[1]), Number(m[2]), 1);
    return first ? { ...first, unit: 'month' } : undefined;
  }
  // 日時（ISO 8601）。時差の無い 'YYYY-MM-DD HH:mm' もこのPCの時刻帯として読む。
  // それ以外の書き方（'6/1'・'Plot 12' など）は Date.parse が勝手に2001年などと読むので、日付として扱わない
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(text)) return undefined;
  const iso = text.replace(' ', 'T');
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? { ms, dateOnly: false, unit: 'instant' } : undefined;
};

const localDate = (y: number, mo: number, d: number): DateValue | undefined => {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return undefined;
  const date = new Date(y, mo - 1, d);
  if (date.getMonth() !== mo - 1) return undefined;
  return { ms: date.getTime(), dateOnly: true, unit: 'day' };
};

/** 日付の値が表す期間の終わり（その次の瞬間）。日時ならその時刻自身。 */
const endOf = (d: DateValue): number => {
  const t = new Date(d.ms);
  if (d.unit === 'year') return new Date(t.getFullYear() + 1, 0, 1).getTime();
  if (d.unit === 'month') return new Date(t.getFullYear(), t.getMonth() + 1, 1).getTime();
  if (d.unit === 'day') return new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1).getTime();
  return d.ms;
};

const parseTime = (value: unknown): number | undefined => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(value ?? '').normalize('NFKC').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : undefined;
};

/** CHECK の値を項目に分ける。 */
const splitMulti = (value: unknown): string[] =>
  typeof value === 'string'
    ? value.replace(/[，、]/g, ',').split(',').map((s) => s.trim()).filter((s) => s !== '')
    : value === undefined || value === null
      ? []
      : [String(value)];

const isPhotoArray = (value: unknown): value is PhotoType[] => Array.isArray(value);

/** 空か。未入力・空文字・範囲の '–'・未採番の連番（0）・写真なし。 */
export const isEmptyValue = (value: unknown, spec: FieldSpec): boolean => {
  if (value === undefined || value === null) return true;
  if (isPhotoArray(value)) return value.length === 0;
  if (typeof value === 'string') {
    const t = value.trim();
    return t === '' || t === '–' || t === '-';
  }
  if (spec.format === 'SERIAL' && value === 0) return true;
  return false;
};

// ---------------------------------------------------------------------------
// 絞り込み
// ---------------------------------------------------------------------------

export type CompiledFilter = (ctx: RecordContext) => boolean;

const needValue = (f: FilterInput): Scalar => {
  if (f.value === undefined) throw new FilterError(`「${f.field}」の ${f.op} には value が必要です`);
  return f.value;
};

const needValues = (f: FilterInput, n?: number): Scalar[] => {
  const values = f.values ?? (f.value !== undefined ? [f.value] : undefined);
  if (!values || values.length === 0 || (n !== undefined && values.length !== n)) {
    throw new FilterError(`「${f.field}」の ${f.op} には values${n ? `（${n}つ）` : ''} が必要です`);
  }
  return values;
};

/** 比べる値（数・時刻・文字）。読めなければ undefined（その記録は比較で一致しない）。 */
const ordinal = (spec: FieldSpec, value: unknown): number | string | undefined => {
  // 未採番の連番（0）は値として扱わない（範囲・統計に入れない）
  if (spec.format === 'SERIAL' && toNumber(value) === 0) return undefined;
  if (spec.kind === 'number') return toNumber(value);
  if (spec.kind === 'date') return parseDate(value)?.ms;
  if (spec.kind === 'time') return parseTime(value);
  const n = toNumber(value);
  return n !== undefined ? n : value === undefined || value === null ? undefined : normalizeText(value);
};

/** 範囲の境目。日付だけで指定された上限は「その日の終わりまで」に読み替える。 */
const boundary = (spec: FieldSpec, value: Scalar, upper: boolean, field: string): number | string => {
  if (spec.kind === 'date') {
    const d = parseDate(value);
    if (!d) throw new FilterError(`「${field}」の日付「${value}」を読めません（例 2026-06-01、2026-06、2026-06-01T09:00+09:00）`);
    return upper ? endOf(d) : d.ms;
  }
  if (spec.kind === 'number') {
    const n = toNumber(value);
    if (n === undefined) throw new FilterError(`「${field}」は数の項目です。数で指定してください（指定: ${value}）`);
    return n;
  }
  if (spec.kind === 'time') {
    const t = parseTime(value);
    if (t === undefined) throw new FilterError(`「${field}」は時刻の項目です。HH:mm で指定してください（指定: ${value}）`);
    return t;
  }
  const n = toNumber(value);
  return n !== undefined ? n : normalizeText(value);
};

const compare = (a: number | string, b: number | string): number => {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), 'ja');
};

/** 等しいか。日付は同じ日（日付だけの指定）か同じ時刻、数は数として、文字は表記ゆれを無視して比べる。 */
const equals = (spec: FieldSpec, actual: unknown, expected: Scalar): boolean => {
  if (spec.kind === 'multi') {
    const items = new Set(splitMulti(actual).map(normalizeText));
    const listed = splitMulti(String(expected));
    const wanted = new Set(listed.map(normalizeText));
    // 'A,B' のように区切って書いたら、その組み合わせ（順不同・重複は1つ）ちょうどと比べる。1つなら、選んだ項目のどれかと比べる
    if (listed.length > 1) return wanted.size === items.size && [...wanted].every((w) => items.has(w));
    return [...wanted].some((w) => items.has(w));
  }
  if (spec.kind === 'date') {
    const a = parseDate(actual);
    const e = parseDate(expected);
    if (!a || !e) return false;
    return e.unit === 'instant' ? a.ms === e.ms : a.ms >= e.ms && a.ms < endOf(e);
  }
  if (spec.kind === 'number') {
    const a = toNumber(actual);
    const e = toNumber(expected);
    return a !== undefined && e !== undefined && a === e;
  }
  if (spec.kind === 'time') return parseTime(actual) !== undefined && parseTime(actual) === parseTime(expected);
  return normalizeText(actual) === normalizeText(expected);
};

const containsText = (spec: FieldSpec, actual: unknown, needle: Scalar): boolean => {
  const n = normalizeText(needle);
  if (spec.kind === 'multi') return splitMulti(actual).some((item) => normalizeText(item).includes(n));
  if (isPhotoArray(actual)) return actual.some((p) => normalizeText(p?.name).includes(n));
  return normalizeText(actual).includes(n);
};

const rejectRange = (spec: FieldSpec, f: FilterInput): void => {
  if (RANGE_FORMATS.has(spec.format)) {
    throw new FilterError(`「${f.field}」は範囲（下限–上限）の項目なので、大小では比べられません（eq・contains・empty を使ってください）`);
  }
};

/**
 * レイヤに関係なく確かめられる誤り（値の書き忘れ・between の値の数・無い特別な項目）を先に見つける。
 * 横断検索で、誤りが「どのレイヤでも0件」に化けないようにするため。
 */
export const validateFilters = (filters: FilterInput[] | undefined): void => {
  for (const f of filters ?? []) {
    if (f.field.startsWith('_') && !(SPECIAL_FIELDS as readonly string[]).includes(f.field)) {
      throw new FilterError(`「${f.field}」という項目はありません（コネクタが付ける項目: ${SPECIAL_FIELDS.join('、')}）`);
    }
    if (f.op === 'empty' || f.op === 'notEmpty') continue;
    // 値の型（数・日付・時刻・文字）の確かめは、項目の型が分かるレイヤごとに行う
    if (f.op === 'in') needValues(f);
    else if (f.op === 'between') needValues(f, 2);
    else needValue(f);
  }
};

/** 絞り込みの条件を、記録を判定する関数にする。項目名が無い・値が読めないときは FilterError。 */
export const compileFilters = (filters: FilterInput[] | undefined, specs: Map<string, FieldSpec>): CompiledFilter => {
  if (!filters || filters.length === 0) return () => true;
  const tests = filters.map((f): CompiledFilter => {
    const spec = specs.get(f.field);
    if (!spec) {
      const names = [...specs.keys()].join('、');
      throw new FilterError(`項目「${f.field}」はこのレイヤにありません（使える項目: ${names}）`);
    }
    const get = (ctx: RecordContext) => rawValueOf(ctx, f.field);
    switch (f.op) {
      case 'empty':
        return (ctx) => isEmptyValue(get(ctx), spec);
      case 'notEmpty':
        return (ctx) => !isEmptyValue(get(ctx), spec);
      case 'eq': {
        const v = needValue(f);
        return (ctx) => !isPhotoArray(get(ctx)) && equals(spec, get(ctx), v);
      }
      case 'ne': {
        const v = needValue(f);
        return (ctx) => !isPhotoArray(get(ctx)) && !equals(spec, get(ctx), v);
      }
      case 'in': {
        const vs = needValues(f);
        return (ctx) => !isPhotoArray(get(ctx)) && vs.some((v) => equals(spec, get(ctx), v));
      }
      case 'contains': {
        const v = needValue(f);
        return (ctx) => containsText(spec, get(ctx), v);
      }
      case 'notContains': {
        const v = needValue(f);
        return (ctx) => !containsText(spec, get(ctx), v);
      }
      case 'gt':
      case 'gte':
      case 'lt':
      case 'lte': {
        rejectRange(spec, f);
        // 期間（月・日付だけ）で指定したとき: 「より後」は期間の終わり以降、「以前」は期間の終わりより前、
        // 「以降」は期間の始め以降、「より前」は期間の始めより前
        const v = needValue(f);
        const period = spec.kind === 'date' && parseDate(v)?.unit !== 'instant';
        const bound = boundary(spec, v, f.op === 'gt' || f.op === 'lte', f.field);
        return (ctx) => {
          const raw = get(ctx);
          if (isPhotoArray(raw)) return false;
          const a = ordinal(spec, raw);
          if (a === undefined) return false;
          const c = compare(a, bound);
          if (period) return f.op === 'gt' || f.op === 'gte' ? c >= 0 : c < 0;
          if (f.op === 'gt') return c > 0;
          if (f.op === 'gte') return c >= 0;
          if (f.op === 'lt') return c < 0;
          return c <= 0;
        };
      }
      case 'between': {
        rejectRange(spec, f);
        const [lowRaw, highRaw] = needValues(f, 2);
        const low = boundary(spec, lowRaw, false, f.field);
        const high = boundary(spec, highRaw, true, f.field);
        const highExclusive = spec.kind === 'date' && parseDate(highRaw)?.unit !== 'instant';
        return (ctx) => {
          const raw = get(ctx);
          if (isPhotoArray(raw)) return false;
          const a = ordinal(spec, raw);
          if (a === undefined) return false;
          return compare(a, low) >= 0 && (highExclusive ? compare(a, high) < 0 : compare(a, high) <= 0);
        };
      }
      default:
        throw new FilterError(`使えない条件です: ${String(f.op)}`);
    }
  });
  return (ctx) => tests.every((test) => test(ctx));
};

/** 旧来の where（完全一致・文字列で比べる）を、表記ゆれを許す eq の条件にする。 */
export const whereToFilters = (where: { [key: string]: Scalar } | undefined): FilterInput[] =>
  Object.entries(where ?? {}).map(([field, value]) => ({ field, op: 'eq' as const, value }));

// ---------------------------------------------------------------------------
// 集計
// ---------------------------------------------------------------------------

export type DateBucket = 'day' | 'week' | 'month' | 'year';

export type NumericStats = { count: number; sum: number; min: number; max: number; mean: number };

const pad = (n: number) => String(n).padStart(2, '0');

const bucketDate = (ms: number, bucket: DateBucket): string => {
  const d = new Date(ms);
  if (bucket === 'year') return String(d.getFullYear());
  if (bucket === 'month') return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  if (bucket === 'week') {
    // その週の月曜日の日付で表す
    const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
    return `${monday.getFullYear()}-${pad(monday.getMonth() + 1)}-${pad(monday.getDate())}週`;
  }
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const EMPTY_KEY = '（未入力）';

/** 集計のキー。CHECK は項目ごとに分ける（1件が複数の組に数えられる）。日付は dateBucket でまとめる。 */
const groupKeysOf = (ctx: RecordContext, spec: FieldSpec, bucket: DateBucket | undefined): string[] => {
  const value = rawValueOf(ctx, spec.name);
  if (isEmptyValue(value, spec)) return [EMPTY_KEY];
  if (spec.kind === 'multi') return splitMulti(value);
  if (spec.kind === 'photo') return [isPhotoArray(value) ? `写真${value.length}枚` : EMPTY_KEY];
  if (spec.kind === 'date') {
    const d = parseDate(value);
    if (!d) return [String(value)];
    return [bucketDate(d.ms, bucket ?? 'day')];
  }
  return [String(value).normalize('NFKC').trim()];
};

export type GroupResult = { key: { [field: string]: string }; count: number; stats?: { [field: string]: NumericStats } };

export class Aggregator {
  private groups = new Map<string, { key: { [field: string]: string }; count: number; acc: Map<string, NumericStats> }>();
  private total = 0;
  private multiValued: boolean;

  constructor(
    private groupBy: FieldSpec[],
    private statFields: FieldSpec[],
    private bucket: DateBucket | undefined
  ) {
    this.multiValued = groupBy.some((g) => g.kind === 'multi');
    for (const s of statFields) {
      if (s.kind !== 'number' && s.kind !== 'date' && s.kind !== 'time') {
        throw new FilterError(`「${s.name}」は数・日付・時刻の項目ではないので、統計を出せません`);
      }
    }
  }

  add(ctx: RecordContext): void {
    this.total += 1;
    let keys: { [field: string]: string }[] = [{}];
    for (const g of this.groupBy) {
      const values = groupKeysOf(ctx, g, this.bucket);
      keys = keys.flatMap((k) => values.map((v) => ({ ...k, [g.name]: v })));
    }
    for (const key of keys) {
      const id = JSON.stringify(key);
      let group = this.groups.get(id);
      if (!group) {
        group = { key, count: 0, acc: new Map() };
        this.groups.set(id, group);
      }
      group.count += 1;
      for (const s of this.statFields) {
        const v = ordinal(s, rawValueOf(ctx, s.name));
        if (typeof v !== 'number') continue;
        // 値を溜めずに、件数・合計・最小・最大だけを足し込む（大きなレイヤでも使うメモリが増えない）
        const acc = group.acc.get(s.name);
        if (acc) {
          acc.count += 1;
          acc.sum += v;
          if (v < acc.min) acc.min = v;
          if (v > acc.max) acc.max = v;
        } else {
          group.acc.set(s.name, { count: 1, sum: v, min: v, max: v, mean: 0 });
        }
      }
    }
  }

  result(limit: number): { totalMatched: number; groupCount: number; truncated: boolean; note?: string; groups: GroupResult[] } {
    const all = [...this.groups.values()]
      .map((g): GroupResult => {
        const out: GroupResult = { key: g.key, count: g.count };
        if (this.statFields.length > 0) {
          out.stats = {};
          for (const s of this.statFields) {
            const acc = g.acc.get(s.name);
            if (!acc) continue;
            const stat = { ...acc, mean: acc.sum / acc.count };
            out.stats[s.name] = s.kind === 'date' ? formatDateStats(stat, s.format) : s.kind === 'time' ? formatTimeStats(stat) : roundStats(stat);
          }
        }
        return out;
      })
      .sort((a, b) => b.count - a.count || JSON.stringify(a.key).localeCompare(JSON.stringify(b.key), 'ja'));
    return {
      totalMatched: this.total,
      groupCount: all.length,
      truncated: all.length > limit,
      ...(this.multiValued ? { note: 'チェック項目（CHECK）は選んだ項目ごとに数えるので、組の件数の合計は記録数より多くなることがあります' } : {}),
      groups: all.slice(0, limit),
    };
  }
}

const round = (n: number) => Math.round(n * 1000) / 1000;
const roundStats = (s: NumericStats): NumericStats => ({ count: s.count, sum: round(s.sum), min: round(s.min), max: round(s.max), mean: round(s.mean) });

/** このPCの時刻帯の日時（2026-06-01T09:30:00+09:00 の形。アプリが保存する形と同じ）。 */
export const formatLocalDateTime = (ms: number): string => {
  const d = new Date(ms);
  const offset = -d.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const abs = Math.abs(offset);
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
};

const formatLocalDate = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** 日付の統計は、合計・平均に意味がないので件数・最初・最後だけ。日付だけの項目は日付、日時は時差つきの日時で返す。 */
const formatDateStats = (s: NumericStats, format: string): NumericStats => {
  const fmt = format === 'DATESTRING' ? formatLocalDate : formatLocalDateTime;
  return { count: s.count, min: fmt(s.min), max: fmt(s.max) } as unknown as NumericStats;
};

const formatTimeStats = (s: NumericStats): NumericStats => {
  const hhmm = (m: number) => {
    const r = Math.round(m);
    return `${pad(Math.floor(r / 60))}:${pad(r % 60)}`;
  };
  return { count: s.count, min: hhmm(s.min), max: hhmm(s.max), mean: hhmm(s.mean) } as unknown as NumericStats;
};

/** 横断検索などで使う、記録のどこかに文字が入っているか（属性の値・写真名・記録者名）。 */
export const recordContainsText = (ctx: RecordContext, needle: string): boolean => {
  const n = normalizeText(needle);
  if (n === '') return true;
  if (normalizeText(ctx.record.displayName).includes(n)) return true;
  for (const value of Object.values(ctx.record.field ?? {})) {
    if (isPhotoArray(value)) {
      if (value.some((p) => normalizeText(p?.name).includes(n))) return true;
    } else if (normalizeText(value).includes(n)) {
      return true;
    }
  }
  return false;
};
