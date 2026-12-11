import iconv from 'iconv-lite';
import { buildShx, detectDbfEncoding, groupShapefileSets, shapefileExtOf } from '../shapefileSet';

// 文字項目1つだけの最小の .dbf を作る
const makeDbf = (fieldName: Uint8Array, values: Uint8Array[], ldid = 0) => {
  const fieldLength = Math.max(...values.map((v) => v.length), 1);
  const headerLength = 32 + 32 + 1;
  const recordLength = 1 + fieldLength;
  const dbf = new Uint8Array(headerLength + recordLength * values.length + 1).fill(0x20);
  dbf.fill(0, 0, headerLength);
  dbf[0] = 0x03;
  // 件数。上位ビットが立つ値でも文字として読まれないことを確かめるため、ヘッダーに0x80以上の値を置く
  dbf[1] = 0xc8;
  dbf[4] = values.length;
  dbf[8] = headerLength & 0xff;
  dbf[9] = headerLength >> 8;
  dbf[10] = recordLength & 0xff;
  dbf[11] = recordLength >> 8;
  dbf[29] = ldid;
  dbf.set(fieldName.subarray(0, 10), 32);
  dbf[32 + 11] = 'C'.charCodeAt(0);
  dbf[32 + 16] = fieldLength;
  dbf[64] = 0x0d;
  values.forEach((value, i) => dbf.set(value, headerLength + recordLength * i + 1));
  dbf[dbf.length - 1] = 0x1a;
  return dbf;
};

const sjis = (text: string) => new Uint8Array(iconv.encode(text, 'cp932'));
const utf8 = (text: string) => new Uint8Array(Buffer.from(text, 'utf-8'));

describe('shapefileExtOf', () => {
  test('大文字の拡張子も判定する', () => {
    expect(shapefileExtOf('ROAD.SHP')).toBe('shp');
    expect(shapefileExtOf('dir/road.dbf')).toBe('dbf');
  });

  test('シェープファイル以外と拡張子なしは undefined', () => {
    expect(shapefileExtOf('road.geojson')).toBeUndefined();
    expect(shapefileExtOf('shp')).toBeUndefined();
    expect(shapefileExtOf('.shp')).toBeUndefined();
  });
});

describe('groupShapefileSets', () => {
  test('.shp と同じ名前の索引・メタデータ（.sbn・.sbx・.shp.xml など）は読み飛ばす', () => {
    const files = ['地点_p.shp', '地点_p.dbf', '地点_p.SBN', '地点_p.sbx', '地点_p.shp.xml', '別.sbn', 'memo.xml'].map(
      (name) => ({ name })
    );
    const { sets, orphans, others } = groupShapefileSets(files);
    expect(sets).toHaveLength(1);
    expect(orphans).toEqual([]);
    // 組になる .shp が無いものは、従来どおり「種類が正しくない」と伝えるために残す
    expect(others).toEqual([{ name: '別.sbn' }, { name: 'memo.xml' }]);
  });

  test('同じ名前のファイルを1組にまとめ、それ以外は others に残す', () => {
    const files = ['a.dbf', 'a.shp', 'a.prj', 'b.shp', 'c.geojson'].map((name) => ({ name }));
    const { sets, orphans, others } = groupShapefileSets(files);
    expect(sets.map((set) => set.name)).toEqual(['a.shp', 'b.shp']);
    expect(Object.keys(sets[0].parts).sort()).toEqual(['dbf', 'prj', 'shp']);
    expect(Object.keys(sets[1].parts)).toEqual(['shp']);
    expect(orphans).toEqual([]);
    expect(others).toEqual([{ name: 'c.geojson' }]);
  });

  test('名前の大文字小文字が違っても同じ組にする', () => {
    const { sets } = groupShapefileSets([{ name: 'ROAD.SHP' }, { name: 'road.dbf' }]);
    expect(sets).toHaveLength(1);
    expect(sets[0].name).toBe('ROAD.SHP');
    expect(sets[0].parts.dbf).toEqual({ name: 'road.dbf' });
  });

  test('.shp が無い .dbf や .prj は orphans に入れる', () => {
    const { sets, orphans } = groupShapefileSets([{ name: 'a.dbf' }, { name: 'a.prj' }, { name: 'b.shp' }]);
    expect(sets.map((set) => set.name)).toEqual(['b.shp']);
    expect(orphans.map((file) => file.name).sort()).toEqual(['a.dbf', 'a.prj']);
  });

  test('ZIP内のフォルダが違えば別の組にし、名前はフォルダを除く', () => {
    const { sets } = groupShapefileSets([
      { name: 'x/road.shp' },
      { name: 'x/road.dbf' },
      { name: 'y/road.shp' },
      { name: 'v1.0/road.shp' },
    ]);
    expect(sets).toHaveLength(3);
    expect(sets.every((set) => set.name === 'road.shp')).toBe(true);
    expect(sets[0].parts.dbf).toEqual({ name: 'x/road.dbf' });
  });
});

describe('detectDbfEncoding', () => {
  test('Shift_JISの属性は CP932', () => {
    expect(detectDbfEncoding(makeDbf(sjis('名前'), [sjis('東京駅'), sjis('新宿駅')]))).toBe('CP932');
  });

  test('項目名だけがShift_JISでも CP932', () => {
    expect(detectDbfEncoding(makeDbf(sjis('名前'), [utf8('abc')]))).toBe('CP932');
  });

  test('UTF-8の属性は UTF-8', () => {
    expect(detectDbfEncoding(makeDbf(utf8('name'), [utf8('東京駅'), utf8('新宿駅')]))).toBe('UTF-8');
  });

  test('ASCIIだけならGDALに任せる', () => {
    expect(detectDbfEncoding(makeDbf(utf8('name'), [utf8('tokyo')]))).toBeUndefined();
  });

  test('言語ID（LDID）があればGDALに任せる', () => {
    expect(detectDbfEncoding(makeDbf(sjis('名前'), [sjis('東京駅')], 0x13))).toBeUndefined();
  });

  test('LDIDが0x57（ANSI）のときは中身で判定する', () => {
    expect(detectDbfEncoding(makeDbf(sjis('名前'), [sjis('東京駅')], 0x57))).toBe('CP932');
  });

  test('壊れたファイルは undefined', () => {
    expect(detectDbfEncoding(new Uint8Array(10))).toBeUndefined();
    const broken = makeDbf(sjis('名前'), [sjis('東京駅')]);
    broken[8] = 0xff;
    broken[9] = 0xff;
    expect(detectDbfEncoding(broken)).toBeUndefined();
  });
});

describe('buildShx', () => {
  // GDALで書き出した2点のポイント（.shp）と、その .shx
  const shp = Buffer.from(
    'AAAnCgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAATugDAAABAAAASaHswQCGx8BUQZubZ0ThwOMb92jraLfADr208FO94MAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAKAQAAAOMb92jraLfAVEGbm2dE4cAAAAACAAAACgEAAABJoezBAIbHwA69tPBTveDA',
    'base64'
  );
  const shx = Buffer.from(
    'AAAnCgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOugDAAABAAAASaHswQCGx8BUQZubZ0ThwOMb92jraLfADr208FO94MAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADIAAAAKAAAAQAAAAAo=',
    'base64'
  );

  test('GDALが書いた .shx と同じ内容を作る', () => {
    const built = buildShx(new Uint8Array(shp));
    expect(Array.from(built ?? [])).toEqual(Array.from(shx));
  });

  test('.shp でないファイルは undefined', () => {
    expect(buildShx(new Uint8Array(50))).toBeUndefined();
    expect(buildShx(new Uint8Array(200))).toBeUndefined();
  });
});
