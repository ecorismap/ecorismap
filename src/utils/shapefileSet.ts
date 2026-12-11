import { isValidUtf8 } from './File.web';

// シェープファイルを構成するファイルのうち、取り込みに使うもの
export const SHAPEFILE_EXTS = ['shp', 'shx', 'dbf', 'prj', 'cpg'] as const;
export type ShapefileExt = (typeof SHAPEFILE_EXTS)[number];

// GISソフトが一緒に書き出すが、取り込みには使わないもの（空間索引・属性索引・メタデータなど）。
// フォルダの中身をまとめて選ぶ人が多いので、.shp と同じ名前なら黙って読み飛ばす
const SHAPEFILE_SIDECAR_SUFFIXES = [
  '.sbn',
  '.sbx',
  '.fbn',
  '.fbx',
  '.ain',
  '.aih',
  '.atx',
  '.ixs',
  '.mxs',
  '.qix',
  '.qpj',
  '.qmd',
  '.shp.xml',
  '.shp.ea.iso.xml',
  '.shp.iso.xml',
];

export type ShapefileSet<T> = {
  // .shp のファイル名（フォルダを除く）。レイヤ名と利用者への表示に使う
  name: string;
  parts: Partial<Record<ShapefileExt, T>>;
};

const splitPath = (path: string) => {
  const fileName = path.slice(path.lastIndexOf('/') + 1);
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0) return { stem: path, fileName, ext: '' };
  return {
    stem: path.slice(0, path.length - (fileName.length - dot)),
    fileName,
    ext: fileName.slice(dot + 1).toLowerCase(),
  };
};

export const shapefileExtOf = (name: string): ShapefileExt | undefined => {
  const { ext } = splitPath(name);
  return (SHAPEFILE_EXTS as readonly string[]).includes(ext) ? (ext as ShapefileExt) : undefined;
};

/**
 * 同じ名前（拡張子違い）のファイルを1組のシェープファイルにまとめる。
 * Windowsで作ると FOO.SHP と foo.dbf のように大文字小文字が揃わないことがあるため、名前は大文字小文字を区別しない。
 * @returns sets: .shp がある組 / orphans: .shp が無い .dbf や .prj / others: シェープファイル以外
 *   （.shp と同じ名前の索引・メタデータは、どれにも入れずに捨てる）
 */
export const groupShapefileSets = <T extends { name: string }>(
  files: T[]
): { sets: ShapefileSet<T>[]; orphans: T[]; others: T[] } => {
  const rest: T[] = [];
  const groups = new Map<string, Partial<Record<ShapefileExt, T>>>();
  for (const file of files) {
    const ext = shapefileExtOf(file.name);
    if (ext === undefined) {
      rest.push(file);
      continue;
    }
    const key = splitPath(file.name).stem.toLowerCase();
    const parts = groups.get(key) ?? {};
    if (parts[ext] === undefined) parts[ext] = file;
    groups.set(key, parts);
  }
  const sets: ShapefileSet<T>[] = [];
  const orphans: T[] = [];
  for (const parts of groups.values()) {
    if (parts.shp === undefined) {
      orphans.push(...(Object.values(parts) as T[]));
    } else {
      sets.push({ name: splitPath(parts.shp.name).fileName, parts });
    }
  }
  const shpStems = new Set([...groups.entries()].filter(([, parts]) => parts.shp !== undefined).map(([key]) => key));
  const others = rest.filter((file) => {
    const lower = file.name.toLowerCase();
    return !SHAPEFILE_SIDECAR_SUFFIXES.some(
      (suffix) => lower.endsWith(suffix) && shpStems.has(lower.slice(0, lower.length - suffix.length))
    );
  });
  return { sets, orphans, others };
};

// Shift_JIS（CP932）として読める並びか。1バイト目と2バイト目の範囲だけを見る
const isValidShiftJis = (bytes: Uint8Array): boolean => {
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    if (b < 0x80 || (b >= 0xa1 && b <= 0xdf)) {
      i += 1;
      continue;
    }
    if (!((b >= 0x81 && b <= 0x9f) || (b >= 0xe0 && b <= 0xfc))) return false;
    const c = bytes[i + 1];
    if (c === undefined || c < 0x40 || c === 0x7f || c > 0xfc) return false;
    i += 2;
  }
  return true;
};

/**
 * .cpg が無いシェープファイルの属性（.dbf）の文字コードを推定する。
 * GDALは .cpg も .dbf の言語ID（LDID）も無いと Latin-1 として読むため、国内に多い Shift_JIS のファイルが文字化けする。
 * @returns GDALに指定する文字コード。GDALの判定に任せてよいとき（LDIDがある・ASCIIのみ・判定できない）は undefined
 */
export const detectDbfEncoding = (dbf: Uint8Array): 'UTF-8' | 'CP932' | undefined => {
  if (dbf.length < 33) return undefined;
  // 0x57 は「ANSI（OSの既定）」の意味で、実際の文字コードは分からない。それ以外の値はGDALが対応表で読む
  const ldid = dbf[29];
  if (ldid !== 0 && ldid !== 0x57) return undefined;
  const headerLength = dbf[8] | (dbf[9] << 8);
  if (headerLength < 33 || headerLength > dbf.length) return undefined;

  // ヘッダーには件数や桁数などのバイナリ値が混ざるため、文字として読む部分（項目名とレコード）だけを集める
  const chunks: Uint8Array[] = [];
  for (let offset = 32; offset + 32 <= headerLength && dbf[offset] !== 0x0d; offset += 32) {
    const name = dbf.subarray(offset, offset + 11);
    const end = name.indexOf(0);
    chunks.push(end === -1 ? name : name.subarray(0, end));
  }
  const records = dbf.subarray(headerLength);
  // 末尾のEOF（0x1A）は文字ではない
  chunks.push(records[records.length - 1] === 0x1a ? records.subarray(0, records.length - 1) : records);

  if (chunks.every((chunk) => chunk.every((b) => b < 0x80))) return undefined;
  if (chunks.every(isValidUtf8)) return 'UTF-8';
  if (chunks.every(isValidShiftJis)) return 'CP932';
  return undefined;
};

/**
 * .shx（レコード位置の索引）を .shp から作る。GDALは .shx が無いと開けないが、.shp と .dbf だけ渡されることがある
 * @returns .shp として読めないときは undefined
 */
export const buildShx = (shp: Uint8Array): Uint8Array | undefined => {
  if (shp.length < 100) return undefined;
  const shpView = new DataView(shp.buffer, shp.byteOffset, shp.byteLength);
  if (shpView.getInt32(0, false) !== 9994) return undefined;
  // 長さは2バイト単位・ビッグエンディアン
  const entries: [number, number][] = [];
  let offset = 100;
  while (offset + 8 <= shp.length) {
    const contentLength = shpView.getInt32(offset + 4, false);
    if (contentLength < 0) return undefined;
    entries.push([offset / 2, contentLength]);
    offset += 8 + contentLength * 2;
  }
  const shx = new Uint8Array(100 + entries.length * 8);
  // ヘッダーは .shp と同じ（図形の種類と範囲）。ファイル長だけ .shx のものにする
  shx.set(shp.subarray(0, 100));
  const shxView = new DataView(shx.buffer);
  shxView.setInt32(24, shx.length / 2, false);
  entries.forEach(([recordOffset, contentLength], i) => {
    shxView.setInt32(100 + i * 8, recordOffset, false);
    shxView.setInt32(100 + i * 8 + 4, contentLength, false);
  });
  return shx;
};
