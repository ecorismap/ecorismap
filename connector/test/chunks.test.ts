import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assembleChunkGroups, selectCompleteGenerationDocs } from '../src/chunks.js';
import type { DataFS } from '../src/types.js';

const docOf = (over: Partial<DataFS> & { s: number }): DataFS => ({
  userId: 'u1',
  layerId: 'l1',
  permission: 'PUBLIC',
  encdata: [`${over.s}-${over.chunkIndex ?? 0}`],
  encryptedAt: { seconds: over.s, nanoseconds: 0 },
  ...over,
});

test('最新の完全な世代だけを chunkIndex 順に連結する', () => {
  const docs = [
    docOf({ s: 10, chunkIndex: 1, chunkCount: 2 }),
    docOf({ s: 10, chunkIndex: 0, chunkCount: 2 }),
    docOf({ s: 5, chunkIndex: 0, chunkCount: 1 }), // 消し損ねた旧世代
    docOf({ s: 20, chunkIndex: 0, chunkCount: 2 }), // 書きかけの新世代
  ];
  assert.deepEqual(assembleChunkGroups(docs)[0].encdata, ['10-0', '10-1']);
});

test('chunkCount の無い古いdocは、時刻が違っても1つの世代として扱う', () => {
  const docs = [docOf({ s: 2, chunkIndex: 1 }), docOf({ s: 1, chunkIndex: 0 })];
  assert.deepEqual(assembleChunkGroups(docs)[0].encdata, ['1-0', '2-1']);
});

test('同じ利用者でも公開範囲が違えば別のグループ', () => {
  const docs = [docOf({ s: 1, chunkCount: 1 }), docOf({ s: 1, chunkCount: 1, permission: 'COMMON' })];
  assert.equal(assembleChunkGroups(docs).length, 2);
});

test('完全な世代が無ければ全docを返す', () => {
  const docs = [docOf({ s: 1, chunkIndex: 0, chunkCount: 3 })];
  assert.equal(selectCompleteGenerationDocs(docs).length, 1);
});
