import jpeg from 'jpeg-js';
import type { Config } from './config.js';
import { decryptFileWithKey } from './crypto.js';
import type { PhotoType, RecordType } from './types.js';

/**
 * 記録の写真を、Claude に画像として渡せる形にする。
 *
 * - 写真の本体は Cloud Storage の projects/{project}/PHOTO/{layer}/{撮った人のuid}/{写真id} にあり、写真ごとの鍵で暗号化されている。
 *   鍵（key）と保存先（url）は、DEKで暗号化された記録の中にだけある。
 * - 読むときは、url の ?token=（ルールを素通りする）は使わず、本人の IDトークンと App Check で REST から読む（Rules が効く）。
 * - Claude は長辺 1568px を超える画像を縮めて読むので、こちらで縮めてから渡す（通信と待ち時間を減らす）。
 * - preview は記録に入っている小さなサムネイル（高さ150px程度）。Storage を読まないので速い。
 */

export const PHOTO_MAX_EDGE = 1568;
const JPEG_QUALITY = 82;
const MAX_DOWNLOAD_BYTES = 30 * 1024 * 1024;
const PASS_THROUGH_BYTES = 1.5 * 1024 * 1024;
const MAX_PNG_BYTES = 3.5 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 25_000;
/** 読み込む画像の画素数の上限。携帯の写真（〜50MP）は通し、それより大きい（展開すると巨大になる）画像は縮小版に回す */
export const MAX_PIXELS = 50 * 1000 * 1000;

export class PhotoError extends Error {
  /** 縮小版（記録の中のサムネイル）で代わりに見せられる失敗か（形式が HEIC など・大きすぎる） */
  constructor(
    message: string,
    readonly previewFallback = false
  ) {
    super(message);
  }
}

/** クラウドに上がっていない写真（端末にだけある）。鍵も保存先も記録に無い */
export const isNotUploaded = (photo: PhotoType): boolean =>
  (typeof photo.url !== 'string' || photo.url === '') && (typeof photo.key !== 'string' || photo.key === '');

const isHeif = (b: Uint8Array) => b.length > 12 && String.fromCharCode(...b.subarray(4, 8)) === 'ftyp' && /^(heic|heix|hevc|heim|heis|mif1|msf1|avif)$/.test(String.fromCharCode(...b.subarray(8, 12)));

export type PreparedImage = { data: string; mimeType: string; width?: number; height?: number };

/** 写真の保存先。url から読み、別のプロジェクトを指していたら使わない。読めなければ記録の持ち主と写真idで組み立てる。 */
export const photoStoragePath = (projectId: string, layerId: string, record: Pick<RecordType, 'userId'>, photo: PhotoType): string | undefined => {
  if (typeof photo.url === 'string' && photo.url !== '') {
    let decoded: string | undefined;
    try {
      decoded = decodeURIComponent(photo.url);
    } catch {
      decoded = undefined;
    }
    const m = decoded?.match(/projects\/([^/?#]+)\/PHOTO\/([^/?#]+)\/([^/?#]+)\/([^/?#]+)/);
    if (m) {
      if (m[1] !== projectId) return undefined;
      return `projects/${m[1]}/PHOTO/${m[2]}/${m[3]}/${m[4]}`;
    }
  }
  // 撮った人と記録の持ち主は違うことがあるので、url が読めないときの予備
  if (typeof photo.id === 'string' && /^[A-Za-z0-9_-]+$/.test(photo.id) && record.userId) {
    return `projects/${projectId}/PHOTO/${layerId}/${record.userId}/${photo.id}`;
  }
  return undefined;
};

/** Storage から暗号文を読む（本人の権限）。 */
export const downloadStorageObject = async (
  config: Pick<Config, 'storage'>,
  headers: { [name: string]: string },
  path: string,
  timeoutMs = DOWNLOAD_TIMEOUT_MS
): Promise<Uint8Array> => {
  const url = `${config.storage.baseUrl}/v0/b/${config.storage.bucket}/o/${encodeURIComponent(path)}?alt=media`;
  let response: Response;
  try {
    response = await fetch(url, { headers, signal: AbortSignal.timeout(Math.max(1000, Math.min(DOWNLOAD_TIMEOUT_MS, timeoutMs))) });
  } catch (e) {
    if ((e as { name?: string }).name === 'TimeoutError' || (e as { name?: string }).name === 'AbortError') {
      throw new PhotoError('時間内に読みきれませんでした。photoId を指定して改めて読んでください');
    }
    throw e;
  }
  if (response.status === 404) throw new PhotoError('写真のファイルが見つかりません（削除されたか、まだアップロードされていません）');
  if (response.status === 401 || response.status === 403) throw new PhotoError('写真を読む権限がありません');
  if (!response.ok) throw new PhotoError(`写真を読めませんでした（HTTP ${response.status}）`);
  const length = Number(response.headers.get('content-length') ?? '0');
  if (length > MAX_DOWNLOAD_BYTES) throw new PhotoError('写真のファイルが大きすぎます');
  let buffer: Uint8Array;
  try {
    buffer = new Uint8Array(await response.arrayBuffer());
  } catch (e) {
    if ((e as { name?: string }).name === 'TimeoutError' || (e as { name?: string }).name === 'AbortError') {
      throw new PhotoError('時間内に読みきれませんでした。photoId を指定して改めて読んでください');
    }
    throw e;
  }
  if (buffer.length > MAX_DOWNLOAD_BYTES) throw new PhotoError('写真のファイルが大きすぎます');
  return buffer;
};

/** 暗号文を写真ごとの鍵で復号する。鍵が無い（暗号化していない古い形式）ものは読まない。 */
export const decryptPhoto = async (encrypted: Uint8Array, photo: PhotoType): Promise<Buffer> => {
  if (typeof photo.key !== 'string' || photo.key === '') throw new PhotoError('この写真は復号の鍵が無い形式のため読めません');
  try {
    return await decryptFileWithKey(encrypted, photo.key);
  } catch {
    throw new PhotoError('写真を復号できませんでした');
  }
};

/** 記録に入っているサムネイル（data:image/...;base64,...）。 */
export const thumbnailImage = (photo: PhotoType & { thumbnail?: unknown }): PreparedImage | undefined => {
  const thumb = photo.thumbnail;
  if (typeof thumb !== 'string') return undefined;
  const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/.exec(thumb);
  return m ? { mimeType: m[1], data: m[2].replace(/\s/g, '') } : undefined;
};

const isJpeg = (b: Uint8Array) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const isPng = (b: Uint8Array) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;

/** JPEG のフレームの大きさ（SOF マーカー）。読めなければ undefined。 */
export const jpegDimensions = (b: Uint8Array): { width: number; height: number } | undefined => {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return undefined;
    const marker = b[i + 1];
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2;
      continue;
    }
    const size = (b[i + 2] << 8) | b[i + 3];
    // SOF0〜SOF15（DHT=C4・JPG=C8・DAC=CC を除く）
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8] };
    }
    if (marker === 0xda || size < 2) return undefined;
    i += 2 + size;
  }
  return undefined;
};

/** JPEG の EXIF の向き（1〜8）。無ければ 1。 */
export const jpegOrientation = (b: Uint8Array): number => {
  let i = 2;
  while (i + 4 < b.length) {
    if (b[i] !== 0xff) return 1;
    const marker = b[i + 1];
    const size = (b[i + 2] << 8) | b[i + 3];
    if (marker === 0xda || marker === 0xd9) return 1; // 画像データに入った
    if (marker === 0xe1 && size >= 16 && String.fromCharCode(...b.subarray(i + 4, i + 8)) === 'Exif') {
      const tiff = i + 10;
      const little = b[tiff] === 0x49;
      const u16 = (o: number) => (little ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
      const u32 = (o: number) => (little ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000 : b[o] * 0x1000000 + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]));
      const ifd = tiff + u32(tiff + 4);
      if (ifd + 2 > b.length) return 1;
      const entries = u16(ifd);
      for (let e = 0; e < entries; e++) {
        const entry = ifd + 2 + e * 12;
        if (entry + 12 > b.length) return 1;
        if (u16(entry) === 0x0112) {
          const v = u16(entry + 8);
          return v >= 1 && v <= 8 ? v : 1;
        }
      }
      return 1;
    }
    i += 2 + size;
  }
  return 1;
};

type Raster = { width: number; height: number; data: Uint8Array };

/** 面積平均で縮める（RGBA）。 */
const downscale = (src: Raster, scale: number): Raster => {
  if (scale >= 1) return src;
  const width = Math.max(1, Math.round(src.width * scale));
  const height = Math.max(1, Math.round(src.height * scale));
  const out = new Uint8Array(width * height * 4);
  const xRatio = src.width / width;
  const yRatio = src.height / height;
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * yRatio);
    const y1 = Math.max(y0 + 1, Math.min(src.height, Math.floor((y + 1) * yRatio)));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * xRatio);
      const x1 = Math.max(x0 + 1, Math.min(src.width, Math.floor((x + 1) * xRatio)));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let sy = y0; sy < y1; sy++) {
        let p = (sy * src.width + x0) * 4;
        for (let sx = x0; sx < x1; sx++) {
          r += src.data[p];
          g += src.data[p + 1];
          b += src.data[p + 2];
          p += 4;
          n++;
        }
      }
      const o = (y * width + x) * 4;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = 255;
    }
  }
  return { width, height, data: out };
};

/** EXIF の向きどおりに回す（2〜8）。 */
const orient = (src: Raster, orientation: number): Raster => {
  if (orientation <= 1 || orientation > 8) return src;
  const swap = orientation >= 5;
  const width = swap ? src.height : src.width;
  const height = swap ? src.width : src.height;
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      let dx: number;
      let dy: number;
      switch (orientation) {
        case 2: dx = src.width - 1 - x; dy = y; break;
        case 3: dx = src.width - 1 - x; dy = src.height - 1 - y; break;
        case 4: dx = x; dy = src.height - 1 - y; break;
        case 5: dx = y; dy = x; break;
        case 6: dx = src.height - 1 - y; dy = x; break;
        case 7: dx = src.height - 1 - y; dy = src.width - 1 - x; break;
        default: dx = y; dy = src.width - 1 - x; break; // 8
      }
      const s = (y * src.width + x) * 4;
      const o = (dy * width + dx) * 4;
      out[o] = src.data[s];
      out[o + 1] = src.data[s + 1];
      out[o + 2] = src.data[s + 2];
      out[o + 3] = 255;
    }
  }
  return { width, height, data: out };
};

/** Claude に渡す形にする。JPEG は向きを直して長辺 maxEdge まで縮める。PNG は小さければそのまま。 */
export const prepareImage = (bytes: Uint8Array, maxEdge = PHOTO_MAX_EDGE): PreparedImage => {
  if (isJpeg(bytes)) {
    const orientation = jpegOrientation(bytes);
    const size = jpegDimensions(bytes);
    // 展開すると巨大になる画像（極端な画素数）は、読み込む前に断る（メモリを使い果たさないため）
    if (!size || size.width * size.height > MAX_PIXELS) {
      throw new PhotoError('写真が大きすぎる（または壊れている）ため読み込めません', true);
    }
    let decoded: Raster;
    try {
      decoded = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: MAX_PIXELS / 1e6, maxMemoryUsageInMB: 768 });
    } catch {
      throw new PhotoError('写真（JPEG）を読み込めませんでした', true);
    }
    const longEdge = Math.max(decoded.width, decoded.height);
    if (longEdge <= maxEdge && orientation === 1 && bytes.length <= PASS_THROUGH_BYTES) {
      return { data: Buffer.from(bytes).toString('base64'), mimeType: 'image/jpeg', width: decoded.width, height: decoded.height };
    }
    const small = orient(downscale(decoded, Math.min(1, maxEdge / longEdge)), orientation);
    const encoded = jpeg.encode({ width: small.width, height: small.height, data: small.data }, JPEG_QUALITY);
    return { data: Buffer.from(encoded.data).toString('base64'), mimeType: 'image/jpeg', width: small.width, height: small.height };
  }
  if (isPng(bytes)) {
    if (bytes.length > MAX_PNG_BYTES) throw new PhotoError('PNGの写真が大きすぎるため読み込めません', true);
    return { data: Buffer.from(bytes).toString('base64'), mimeType: 'image/png' };
  }
  if (isHeif(bytes)) throw new PhotoError('写真が HEIC 形式のため、そのままでは渡せません', true);
  throw new PhotoError('対応していない画像の形式です（JPEG・PNGのみ）', true);
};
