import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRESET_CATALOG } from '../src/presets.js';
import { buildArea, buildRegion, buildSurvey, MAX_AREA_VERTICES, SurveyInputError, type SurveyDraftInput } from '../src/survey.js';

const base: SurveyDraftInput = {
  name: '調査',
  layers: [{ name: '記録', type: 'POINT', fields: [{ name: '種名', format: 'STRING' }] }],
  area: { source: 'user-coordinates', bbox: [141.8, 39.6, 141.82, 39.62] },
};

test('地名から推し量った範囲は面にしない（位置だけ使える）', () => {
  assert.throws(() => buildArea({ source: 'place-name', bbox: [141.8, 39.6, 141.9, 39.7] }), SurveyInputError);
  assert.equal(buildArea({ source: 'place-name', center: { latitude: 39.6, longitude: 141.8 } }), undefined);
  const region = buildRegion({ source: 'place-name', center: { latitude: 39.6, longitude: 141.8 }, zoom: 13 }, undefined);
  assert.equal(region.zoom, 13);
  assert.ok(region.longitudeDelta > 0);
});

test('開いた環は閉じ、経度・緯度の取り違えや広すぎる範囲は断る', () => {
  const area = buildArea({ source: 'user-file', geometry: { type: 'Polygon', coordinates: [[[141.8, 39.6], [141.81, 39.6], [141.81, 39.61]]] } });
  assert.deepEqual(area?.parts[0].coords[0], area?.parts[0].coords[3]);
  assert.throws(() => buildArea({ source: 'user-file', geometry: { type: 'Polygon', coordinates: [[[39.6, 141.8], [39.61, 141.8], [39.61, 141.81]]] } }), /範囲外/);
  assert.throws(() => buildArea({ source: 'user-coordinates', bbox: [130, 30, 140, 40] }), /広すぎ/);
  assert.throws(() => buildArea({ source: 'user-coordinates', bbox: [141.9, 39.6, 141.8, 39.7] }), /西<東/);
  assert.throws(() => buildArea({ source: 'user-file', geometry: { type: 'Point', coordinates: [141.8, 39.6] } }), /面/);
});

test('頂点が多すぎる範囲は断る', () => {
  const n = MAX_AREA_VERTICES + 10;
  const ring = Array.from({ length: n }, (_, i) => [141.8 + 0.01 * Math.cos((2 * Math.PI * i) / n), 39.6 + 0.01 * Math.sin((2 * Math.PI * i) / n)]);
  assert.throws(() => buildArea({ source: 'user-file', geometry: { type: 'Polygon', coordinates: [ring] } }), /頂点が多すぎ/);
});

test('範囲からの初期表示は範囲を囲み、ズームは範囲が広いほど小さい', () => {
  const small = buildSurvey(base, PRESET_CATALOG).settings.mapRegion;
  const large = buildSurvey({ ...base, area: { source: 'user-coordinates', bbox: [141.5, 39.3, 142.1, 39.9] } }, PRESET_CATALOG).settings.mapRegion;
  assert.ok(Math.abs(small.latitude - 39.61) < 1e-9 && Math.abs(small.longitude - 141.81) < 1e-9);
  assert.ok(small.zoom > large.zoom);
});

test('独自の項目は形式・選択肢・名前を確かめる', () => {
  const bad = (fields: { name: string; format: string; choices?: string[] }[]) =>
    assert.throws(() => buildSurvey({ ...base, layers: [{ name: 'x', type: 'POINT', fields }] }, PRESET_CATALOG), SurveyInputError);
  bad([{ name: 'a', format: 'STRING_DICTIONARY' }]);
  bad([{ name: 'a', format: 'LIST' }]);
  bad([{ name: 'a', format: 'LIST', choices: ['x', 'x'] }]);
  bad([{ name: 'a', format: 'STRING', choices: ['x'] }]);
  bad([{ name: '_id', format: 'STRING' }]);
  bad([{ name: 'a', format: 'STRING' }, { name: 'a', format: 'INTEGER' }]);
});

test('プリセットの公開範囲と名前は変えられるが、項目は変えられない', () => {
  const built = buildSurvey({ ...base, layers: [{ preset: 'preset-layer-bird-fieldnote', name: '鳥類（春）', permission: 'PRIVATE' }] }, PRESET_CATALOG);
  const bird = built.settings.layers[0];
  assert.equal(bird.name, '鳥類（春）');
  assert.equal(bird.permission, 'PRIVATE');
  assert.deepEqual(built.notes[0].dictionaryWordsOmitted, [{ field: '種名', words: 800 }]);
  assert.throws(() => buildSurvey({ ...base, layers: [{ preset: 'preset-layer-bird-fieldnote', fields: [] }] }, PRESET_CATALOG), /変えられません/);
  assert.throws(() => buildSurvey({ ...base, layers: [{ preset: 'nope' }] }, PRESET_CATALOG), /ありません/);
});

test('地図: 衛星画像・標準地図は背景の切り替え用に必ず置き、独自の地図は https のタイルURLだけ', () => {
  const built = buildSurvey({ ...base, maps: [{ preset: 'preset-map-seamlessphoto' }] }, PRESET_CATALOG);
  assert.deepEqual(built.settings.tileMaps.map((m) => m.id).slice(1), ['hybrid', 'standard']);
  assert.equal(built.settings.mapType, 'none');
  const withSatellite = buildSurvey({ ...base, maps: [{ preset: 'hybrid', visible: true }] }, PRESET_CATALOG);
  assert.equal(withSatellite.settings.mapType, 'hybrid');
  assert.throws(() => buildSurvey({ ...base, maps: [{ name: 'x', url: 'http://example.com/{z}/{x}/{y}.png' }] }, PRESET_CATALOG), /https/);
  assert.throws(() => buildSurvey({ ...base, maps: [{ preset: 'std' }, { preset: 'std' }] }, PRESET_CATALOG), /重複/);
});

test('レビューの指摘: CHECK の選択肢のカンマ・背景の地図の位置・独自URLのホスト', () => {
  assert.throws(
    () => buildSurvey({ ...base, layers: [{ name: 'x', type: 'POINT', fields: [{ name: 'a', format: 'CHECK', choices: ['成鳥,雄', '幼鳥'] }] }] }, PRESET_CATALOG),
    /半角カンマ/
  );
  const ordered = buildSurvey({ ...base, maps: [{ preset: 'hybrid', visible: true }, { preset: 'preset-map-veg2024' }, { preset: 'std' }] }, PRESET_CATALOG);
  assert.deepEqual(ordered.settings.tileMaps.slice(-2).map((m) => m.id), ['hybrid', 'standard']);
  assert.equal(ordered.settings.tileMaps.find((m) => m.id === 'hybrid')?.visible, true);
  for (const url of [
    'https://192.168.0.1/{z}/{x}/{y}.png',
    'https://localhost/{z}/{x}/{y}.png',
    'https://tiles.local/{z}/{x}/{y}.png',
    'https://user:pw@tiles.example.com/{z}/{x}/{y}.png',
    'https://tiles.example.com:8443/{z}/{x}/{y}.png',
    'https://{z}.example.com/{x}/{y}.png',
  ]) {
    assert.throws(() => buildSurvey({ ...base, maps: [{ name: 'x', url }] }, PRESET_CATALOG), SurveyInputError, url);
  }
  const custom = buildSurvey({ ...base, maps: [{ name: '独自', url: 'https://tiles.example.com/{z}/{x}/{y}.png' }] }, PRESET_CATALOG);
  assert.ok(custom.warnings.some((w) => w.includes('tiles.example.com')));
  const noBase = buildSurvey({ ...base, maps: [{ preset: 'preset-map-kumataka' }] }, PRESET_CATALOG);
  assert.ok(noBase.warnings.some((w) => /背景になる地図/.test(w)));
  assert.ok(!buildSurvey(base, PRESET_CATALOG).warnings.some((w) => /背景になる地図/.test(w)));
});

test('レビューの指摘: 外周の外の穴・面積0の面は断る', () => {
  assert.throws(
    () =>
      buildArea({
        source: 'user-file',
        geometry: { type: 'Polygon', coordinates: [[[139, 35], [139.01, 35], [139.01, 35.01], [139, 35]], [[139.1, 35.1], [139.11, 35.1], [139.11, 35.11], [139.1, 35.1]]] },
      }),
    /MultiPolygon/
  );
  assert.throws(() => buildArea({ source: 'user-file', geometry: { type: 'Polygon', coordinates: [[[139, 35], [139.1, 35], [139.1, 35], [139, 35]]] } }), /3点/);
  assert.throws(() => buildArea({ source: 'user-file', geometry: { type: 'Polygon', coordinates: [[[139, 35], [139.1, 35], [139.2, 35], [139, 35]]] } }), /面積/);
});

test('レビューの指摘: 南北に長い範囲も収まるズームにし、表示範囲は画面より狭くしない', () => {
  const tall = buildSurvey({ ...base, area: { source: 'user-coordinates', bbox: [139, 35, 139.01, 35.1] } }, PRESET_CATALOG).settings.mapRegion;
  // 縦0.13°（余白込み）が見える高さ（350pt）に収まる
  const lonPerPt = tall.longitudeDelta / 390;
  assert.ok((0.1 * 1.3) / Math.cos((35.05 * Math.PI) / 180) <= lonPerPt * 350 + 1e-9, JSON.stringify(tall));
  assert.ok(tall.latitudeDelta >= 0.13 - 1e-9);
  const wide = buildSurvey({ ...base, area: { source: 'user-coordinates', bbox: [139, 35, 139.1, 35.001] } }, PRESET_CATALOG).settings.mapRegion;
  assert.ok(wide.latitudeDelta >= wide.longitudeDelta * Math.cos((35 * Math.PI) / 180) * 2, JSON.stringify(wide));
});
