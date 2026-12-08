import assert from 'node:assert/strict';
import { test } from 'node:test';
import { intersectsBBox, recordToFeature, sanitizeFields } from '../src/geojson.js';
import type { RecordType } from '../src/types.js';

const record = (over: Partial<RecordType>): RecordType => ({ id: 'r', userId: 'u', displayName: 'n', coords: undefined, field: {}, ...over });
const owner = { userId: 'u', permission: 'PUBLIC' };

test('座標の無い記録・頂点の足りない線はジオメトリなし', () => {
  assert.equal(recordToFeature(record({}), { type: 'POINT' }, owner, 'full').geometry, null);
  const oneVertex = record({ coords: [{ latitude: 1, longitude: 2 }] });
  assert.equal(recordToFeature(oneVertex, { type: 'LINE' }, owner, 'full').geometry, null);
});

test('写真は名前と写真idだけにする（鍵・URL・サムネイルは渡さない）', () => {
  const field = { 写真: [{ id: 'p', name: 'a.jpg', url: 'https://x', key: 'k', thumbnail: 'data:image/jpeg;base64,AAAA' }], 種名: 'ノスリ' };
  assert.deepEqual(sanitizeFields(field), { 写真: [{ photoName: 'a.jpg', photoId: 'p' }], 種名: 'ノスリ' });
});

test('範囲は頂点で判定する', () => {
  const r = record({ coords: [{ latitude: 0, longitude: 0 }, { latitude: 5, longitude: 5 }] });
  assert.equal(intersectsBBox(r, [4, 4, 6, 6]), true);
  assert.equal(intersectsBBox(r, [1, 1, 2, 2]), false);
});
