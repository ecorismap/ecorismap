import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Aggregator, compileFilters, fieldSpecsOf, FilterError, parseDate, recordContainsText, validateFilters, whereToFilters, type FilterInput, type RecordContext } from '../src/filters.js';
import type { LayerType, RecordType } from '../src/types.js';

const layer: Pick<LayerType, 'field'> = {
  field: [
    { id: '1', name: '種名', format: 'STRING' },
    { id: '2', name: '個体数', format: 'INTEGER' },
    { id: '3', name: '胸高直径', format: 'DECIMAL' },
    { id: '4', name: '確認日時', format: 'DATETIME' },
    { id: '5', name: '確認日', format: 'DATESTRING' },
    { id: '6', name: '時刻', format: 'TIMESTRING' },
    { id: '7', name: '行動', format: 'CHECK' },
    { id: '8', name: '写真', format: 'PHOTO' },
    { id: '9', name: '番号', format: 'SERIAL' },
    { id: '10', name: '区分', format: 'LIST' },
  ],
};
const specs = fieldSpecsOf(layer);

const ctx = (field: RecordType['field'], over: Partial<RecordType> = {}): RecordContext => ({
  record: { id: 'r', userId: 'u', displayName: '山田', coords: undefined, field, ...over },
  owner: { userId: 'u', permission: 'COMMON' },
});
const run = (filters: FilterInput[], c: RecordContext) => compileFilters(filters, specs)(c);

test('文字の一致は全角半角・大文字小文字・前後の空白を無視する', () => {
  assert.equal(run([{ field: '種名', op: 'eq', value: 'ｵｵﾀｶ' }], ctx({ 種名: 'オオタカ ' })), true);
  assert.equal(run([{ field: '区分', op: 'eq', value: 'abc' }], ctx({ 区分: 'ABC' })), true);
  assert.equal(run([{ field: '種名', op: 'ne', value: 'オオタカ' }], ctx({ 種名: 'ノスリ' })), true);
});

test('部分一致・含まない', () => {
  assert.equal(run([{ field: '種名', op: 'contains', value: 'エビネ' }], ctx({ 種名: 'サルメンエビネ' })), true);
  assert.equal(run([{ field: '種名', op: 'notContains', value: 'エビネ' }], ctx({ 種名: 'サルメンエビネ' })), false);
});

test('数の範囲は数として比べる（文字列で入っていても）', () => {
  assert.equal(run([{ field: '胸高直径', op: 'gte', value: 50 }], ctx({ 胸高直径: '52.5' })), true);
  assert.equal(run([{ field: '胸高直径', op: 'gte', value: 50 }], ctx({ 胸高直径: 9 })), false);
  assert.equal(run([{ field: '個体数', op: 'between', values: [2, 5] }], ctx({ 個体数: 5 })), true);
  assert.equal(run([{ field: '個体数', op: 'between', values: [2, 5] }], ctx({ 個体数: 6 })), false);
  assert.equal(run([{ field: '胸高直径', op: 'gt', value: 10 }], ctx({ 胸高直径: '不明' })), false);
});

test('数の項目に数でない境目は誤りとして返す', () => {
  assert.throws(() => compileFilters([{ field: '個体数', op: 'gt', value: 'たくさん' }], specs), FilterError);
});

test('日付だけで指定した範囲は、その日の終わりまでを含む', () => {
  const june1 = new Date(2026, 5, 1, 23, 30).toISOString();
  const june2 = new Date(2026, 5, 2, 0, 0).toISOString();
  assert.equal(run([{ field: '確認日時', op: 'lte', value: '2026-06-01' }], ctx({ 確認日時: june1 })), true);
  assert.equal(run([{ field: '確認日時', op: 'lte', value: '2026-06-01' }], ctx({ 確認日時: june2 })), false);
  assert.equal(run([{ field: '確認日時', op: 'gt', value: '2026-06-01' }], ctx({ 確認日時: june1 })), false);
  assert.equal(run([{ field: '確認日時', op: 'gt', value: '2026-06-01' }], ctx({ 確認日時: june2 })), true);
  assert.equal(run([{ field: '確認日時', op: 'gte', value: '2026-06-02' }], ctx({ 確認日時: june2 })), true);
  assert.equal(run([{ field: '確認日時', op: 'lt', value: '2026-06-02' }], ctx({ 確認日時: june2 })), false);
  assert.equal(run([{ field: '確認日時', op: 'between', values: ['2026-06-01', '2026-06-01'] }], ctx({ 確認日時: june1 })), true);
  assert.equal(run([{ field: '確認日時', op: 'eq', value: '2026-06-01' }], ctx({ 確認日時: june1 })), true);
});

test('DATESTRING は YYYY/MM/DD と MM/DD/YYYY のどちらも読む', () => {
  assert.equal(run([{ field: '確認日', op: 'eq', value: '2026-06-01' }], ctx({ 確認日: '2026/06/01' })), true);
  assert.equal(run([{ field: '確認日', op: 'eq', value: '2026-06-01' }], ctx({ 確認日: '06/01/2026' })), true);
  assert.equal(run([{ field: '確認日', op: 'between', values: ['2026-05', '2026-06-30'] }], ctx({ 確認日: '2026/05/15' })), true);
  assert.equal(parseDate('2026-02-30'), undefined);
});

test('時刻（HH:mm）の範囲', () => {
  assert.equal(run([{ field: '時刻', op: 'between', values: ['09:00', '12:00'] }], ctx({ 時刻: '10:30' })), true);
  assert.equal(run([{ field: '時刻', op: 'lt', value: '09:00' }], ctx({ 時刻: '10:30' })), false);
});

test('チェック項目は選んだ項目ごとに比べる', () => {
  const c = ctx({ 行動: '旋回,ディスプレイ,その他メモ' });
  assert.equal(run([{ field: '行動', op: 'eq', value: '旋回' }], c), true);
  assert.equal(run([{ field: '行動', op: 'eq', value: '旋' }], c), false);
  assert.equal(run([{ field: '行動', op: 'in', values: ['止まり', 'ディスプレイ'] }], c), true);
  assert.equal(run([{ field: '行動', op: 'contains', value: 'ディス' }], c), true);
});

test('空・空でない（写真なし・未採番の連番・範囲の–も空）', () => {
  assert.equal(run([{ field: '写真', op: 'notEmpty' }], ctx({ 写真: [{ id: 'p', name: 'a.jpg', url: null, key: null }] })), true);
  assert.equal(run([{ field: '写真', op: 'empty' }], ctx({ 写真: [] })), true);
  assert.equal(run([{ field: '番号', op: 'empty' }], ctx({ 番号: 0 })), true);
  assert.equal(run([{ field: '種名', op: 'empty' }], ctx({})), true);
  assert.equal(run([{ field: '個体数', op: 'empty' }], ctx({ 個体数: 0 })), false);
});

test('コネクタが付ける項目（記録者・更新日時）でも絞れる', () => {
  const c = ctx({}, { updatedAt: new Date(2026, 6, 10, 12).getTime() });
  assert.equal(run([{ field: '_recordedBy', op: 'eq', value: '山田' }], c), true);
  assert.equal(run([{ field: '_updatedAt', op: 'between', values: ['2026-07-01', '2026-07-31'] }], c), true);
});

test('無い項目は、使える項目を添えて誤りにする', () => {
  assert.throws(() => compileFilters([{ field: '種', op: 'eq', value: 'x' }], specs), /使える項目: 種名/);
});

test('where は表記ゆれを許す一致として扱う', () => {
  assert.equal(compileFilters(whereToFilters({ 個体数: '2' }), specs)(ctx({ 個体数: 2 })), true);
  assert.equal(compileFilters(whereToFilters({ 種名: 'x' }), specs)(ctx({})), false);
});

test('集計: 項目ごとの件数と数の統計、CHECK は項目ごとに数える', () => {
  const agg = new Aggregator([specs.get('種名')!], [specs.get('胸高直径')!], undefined);
  agg.add(ctx({ 種名: 'ミズナラ', 胸高直径: 40 }));
  agg.add(ctx({ 種名: 'ミズナラ', 胸高直径: '60' }));
  agg.add(ctx({ 種名: 'ブナ', 胸高直径: 30 }));
  agg.add(ctx({ 胸高直径: 10 }));
  const r = agg.result(10);
  assert.equal(r.totalMatched, 4);
  assert.deepEqual(r.groups[0], { key: { 種名: 'ミズナラ' }, count: 2, stats: { 胸高直径: { count: 2, sum: 100, min: 40, max: 60, mean: 50 } } });
  assert.ok(r.groups.some((g) => g.key.種名 === '（未入力）'));

  const multi = new Aggregator([specs.get('行動')!], [], undefined);
  multi.add(ctx({ 行動: '旋回,止まり' }));
  multi.add(ctx({ 行動: '旋回' }));
  const m = multi.result(10);
  assert.deepEqual(m.groups[0], { key: { 行動: '旋回' }, count: 2 });
  assert.ok(m.note);
});

test('集計: 日付は月ごと・年ごとにまとめられる', () => {
  const agg = new Aggregator([specs.get('確認日時')!], [], 'month');
  agg.add(ctx({ 確認日時: new Date(2026, 5, 3).toISOString() }));
  agg.add(ctx({ 確認日時: new Date(2026, 5, 28).toISOString() }));
  agg.add(ctx({ 確認日時: new Date(2026, 6, 1).toISOString() }));
  assert.deepEqual(
    agg.result(10).groups.map((g) => [g.key.確認日時, g.count]),
    [
      ['2026-06', 2],
      ['2026-07', 1],
    ]
  );
});

test('集計: 文字の項目の統計は誤り', () => {
  assert.throws(() => new Aggregator([], [specs.get('種名')!], undefined), FilterError);
});

test('全文の部分一致は属性・写真名・記録者名を見る', () => {
  const c = ctx({ 種名: 'オオタカ', 写真: [{ id: 'p', name: 'nest01.jpg', url: null, key: null }] });
  assert.equal(recordContainsText(c, 'おおたか'.normalize('NFKC')), false); // ひらがなとカタカナは別
  assert.equal(recordContainsText(c, 'ｵｵﾀｶ'), true);
  assert.equal(recordContainsText(c, 'NEST'), true);
  assert.equal(recordContainsText(c, '山田'), true);
});

// --- レビューで見つかった点 ---

test('月だけの指定は、その月の全体を表す', () => {
  const june15 = ctx({ 確認日: '2026/06/15' });
  assert.equal(run([{ field: '確認日', op: 'eq', value: '2026-06' }], june15), true);
  assert.equal(run([{ field: '確認日', op: 'lte', value: '2026-06' }], june15), true);
  assert.equal(run([{ field: '確認日', op: 'between', values: ['2026-04', '2026-06'] }], june15), true);
  assert.equal(run([{ field: '確認日', op: 'gt', value: '2026-06' }], june15), false);
  assert.equal(run([{ field: '確認日', op: 'gt', value: '2026-06' }], ctx({ 確認日: '2026/07/01' })), true);
});

test('チェック項目に複数を書くと、その組み合わせちょうど（順不同）と比べる', () => {
  const c = ctx({ 行動: '飛翔,探餌' });
  assert.equal(run([{ field: '行動', op: 'eq', value: '飛翔,探餌' }], c), true);
  assert.equal(run([{ field: '行動', op: 'eq', value: '探餌,飛翔' }], c), true);
  assert.equal(run([{ field: '行動', op: 'eq', value: '飛翔,止まり' }], c), false);
  assert.equal(compileFilters(whereToFilters({ 行動: '飛翔,探餌' }), specs)(c), true);
  assert.equal(run([{ field: '行動', op: 'ne', value: '飛翔,探餌' }], c), false);
});

test('未採番の連番（0）は範囲にも統計にも入れない', () => {
  assert.equal(run([{ field: '番号', op: 'lt', value: 5 }], ctx({ 番号: 0 })), false);
  assert.equal(run([{ field: '番号', op: 'lt', value: 5 }], ctx({ 番号: 3 })), true);
  const agg = new Aggregator([], [specs.get('番号')!], undefined);
  agg.add(ctx({ 番号: 0 }));
  agg.add(ctx({ 番号: 4 }));
  assert.deepEqual(agg.result(1).groups[0].stats?.番号, { count: 1, sum: 4, min: 4, max: 4, mean: 4 });
});

test('範囲型（下限–上限）の項目は大小で比べない', () => {
  const rangeSpecs = fieldSpecsOf({ field: [{ id: 'r', name: '水深', format: 'NUMBERRANGE' }] });
  assert.throws(() => compileFilters([{ field: '水深', op: 'gt', value: 5 }], rangeSpecs), /大小では比べられません/);
  assert.equal(compileFilters([{ field: '水深', op: 'contains', value: '10' }], rangeSpecs)(ctx({ 水深: '3–10' })), true);
});

test('時刻の平均は 10:60 にならない', () => {
  const agg = new Aggregator([], [specs.get('時刻')!], undefined);
  agg.add(ctx({ 時刻: '10:59' }));
  agg.add(ctx({ 時刻: '11:00' }));
  assert.deepEqual(agg.result(1).groups[0].stats?.時刻, { count: 2, min: '10:59', max: '11:00', mean: '11:00' });
});

test('日付の統計は、このPCの時刻帯の日付・日時で返す（UTCにしない）', () => {
  const agg = new Aggregator([], [specs.get('確認日')!, specs.get('確認日時')!], undefined);
  agg.add(ctx({ 確認日: '2026/06/01', 確認日時: new Date(2026, 5, 1, 8, 0).toISOString() }));
  agg.add(ctx({ 確認日: '2026/06/03', 確認日時: new Date(2026, 5, 3, 17, 30).toISOString() }));
  const stats = agg.result(1).groups[0].stats as unknown as Record<string, { min: string; max: string }>;
  assert.equal(stats.確認日.min, '2026-06-01');
  assert.equal(stats.確認日.max, '2026-06-03');
  assert.match(stats.確認日時.min, /^2026-06-01T08:00:00[+-]\d{2}:\d{2}$/);
});

test('レイヤに関係ない誤りは、横断検索の前に見つける', () => {
  assert.throws(() => compileFilters([{ field: '確認日時', op: 'gte', value: '6月1日' }], specs), FilterError);
  assert.throws(() => validateFilters([{ field: '種名', op: 'eq' }]), FilterError);
  assert.throws(() => validateFilters([{ field: '個体数', op: 'between', values: [1] }]), FilterError);
  assert.throws(() => validateFilters([{ field: '_recorder', op: 'eq', value: 'x' }]), FilterError);
  assert.doesNotThrow(() => validateFilters([{ field: '確認日時', op: 'gte', value: '2026-06' }, { field: '種名', op: 'empty' }]));
});

// --- 修正の検証で見つかった点 ---

test('チェック項目の組み合わせは、重複と全角の区切りを無視する', () => {
  const c = ctx({ 行動: 'A,B' });
  assert.equal(run([{ field: '行動', op: 'eq', value: 'A,A' }], c), false);
  assert.equal(run([{ field: '行動', op: 'eq', value: 'Ａ，B' }], c), true);
});

test('年だけはその年全体。年の無い日付や日付でない文字は読まない（2001年などにしない）', () => {
  assert.equal(run([{ field: '確認日', op: 'gte', value: '2026' }], ctx({ 確認日: '2026/01/01' })), true);
  assert.equal(run([{ field: '確認日', op: 'eq', value: '2026' }], ctx({ 確認日: '2026/12/31' })), true);
  assert.equal(run([{ field: '確認日', op: 'eq', value: '2026' }], ctx({ 確認日: '2027/01/01' })), false);
  for (const v of ['6/1', 'Plot 12', 'St.5', 'A-1']) assert.equal(parseDate(v), undefined, v);
  assert.throws(() => compileFilters([{ field: '確認日', op: 'gte', value: '6/1' }], specs), FilterError);
});

test('文字の項目の範囲は文字として比べられ、事前の確かめでは断らない', () => {
  assert.doesNotThrow(() => validateFilters([{ field: '種名', op: 'between', values: ['A', 'M'] }]));
  assert.equal(run([{ field: '種名', op: 'between', values: ['A', 'M'] }], ctx({ 種名: 'B' })), true);
});

test('大きなレイヤでも統計で落ちない（値を溜めない）', () => {
  const agg = new Aggregator([], [specs.get('個体数')!], undefined);
  for (let i = 1; i <= 200000; i++) agg.add(ctx({ 個体数: i }));
  const st = agg.result(1).groups[0].stats?.個体数;
  assert.equal(st?.count, 200000);
  assert.equal(st?.min, 1);
  assert.equal(st?.max, 200000);
});
