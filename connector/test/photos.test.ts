import assert from 'node:assert/strict';
import { test } from 'node:test';
import jpeg from 'jpeg-js';
import { decryptFileWithKey, encryptFileWithNewKey, initializeCrypto } from '../src/crypto.js';
import { isNotUploaded, jpegDimensions, jpegOrientation, PhotoError, photoStoragePath, prepareImage, thumbnailImage } from '../src/photos.js';

const photo = (over: object) => ({ id: '01PHOTO', name: 'a.jpg', url: null, key: null, ...over });

test('保存先は url から読み、別のプロジェクトを指していれば使わない', () => {
  const url = 'https://firebasestorage.googleapis.com/v0/b/x/o/projects%2Fp1%2FPHOTO%2FL1%2Fuploader%2F01PHOTO?alt=media&token=t';
  assert.equal(photoStoragePath('p1', 'L1', { userId: 'owner' }, photo({ url })), 'projects/p1/PHOTO/L1/uploader/01PHOTO');
  assert.equal(photoStoragePath('p2', 'L1', { userId: 'owner' }, photo({ url })), undefined);
});

test('url が読めなければ、記録の持ち主と写真idで組み立てる', () => {
  assert.equal(photoStoragePath('p1', 'L1', { userId: 'owner' }, photo({ url: 'https://example.invalid/x' })), 'projects/p1/PHOTO/L1/owner/01PHOTO');
  assert.equal(photoStoragePath('p1', 'L1', { userId: 'owner' }, photo({ id: '../x' })), undefined);
});

test('記録のサムネイルを画像として取り出す', () => {
  assert.deepEqual(thumbnailImage(photo({ thumbnail: 'data:image/jpeg;base64,QUJD' })), { mimeType: 'image/jpeg', data: 'QUJD' });
  assert.equal(thumbnailImage(photo({ thumbnail: 'https://x' })), undefined);
});

const makeJpeg = (width: number, height: number): Buffer => {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = (i % width) % 256;
    data[i * 4 + 1] = 128;
    data[i * 4 + 2] = Math.floor(i / width) % 256;
    data[i * 4 + 3] = 255;
  }
  return Buffer.from(jpeg.encode({ width, height, data }, 90).data);
};

/** EXIF（向きだけ）を差し込んだ JPEG。 */
const withOrientation = (jpg: Buffer, orientation: number): Buffer => {
  const tiff = Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'binary'), tiff]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 0xff]), payload]);
  return Buffer.concat([jpg.subarray(0, 2), app1, jpg.subarray(2)]);
};

test('大きな JPEG は長辺 1568px まで縮める', () => {
  const out = prepareImage(makeJpeg(3000, 1000));
  assert.equal(out.mimeType, 'image/jpeg');
  assert.equal(out.width, 1568);
  assert.equal(out.height, 523);
  const decoded = jpeg.decode(Buffer.from(out.data, 'base64'));
  assert.equal(decoded.width, 1568);
});

test('小さな JPEG はそのまま渡す', () => {
  const small = makeJpeg(200, 100);
  assert.equal(prepareImage(small).data, small.toString('base64'));
});

test('EXIF の向き（6=右に90度）どおりに縦横を入れ替える', () => {
  const rotated = withOrientation(makeJpeg(400, 200), 6);
  assert.equal(jpegOrientation(rotated), 6);
  const out = prepareImage(rotated);
  assert.equal(out.width, 200);
  assert.equal(out.height, 400);
});

test('写真の暗号化と復号（アプリと同じ流し込み方式）は往復できる', async () => {
  await initializeCrypto();
  const original = Buffer.alloc(200 * 1024, 7);
  const { encrypted, fileKey } = await encryptFileWithNewKey(original);
  assert.notDeepEqual(encrypted.subarray(0, 32), original.subarray(0, 32));
  assert.deepEqual(await decryptFileWithKey(encrypted, fileKey), original);
});

test('JPEG の大きさは読み込む前に分かる。極端に大きい画像は読み込まずに断る', () => {
  const small = makeJpeg(320, 240);
  assert.deepEqual(jpegDimensions(small), { width: 320, height: 240 });
  // SOF の幅と高さだけを書き換えて、展開すると巨大になる画像を作る
  const bomb = Buffer.from(small);
  for (let i = 2; i < bomb.length - 9; i++) {
    if (bomb[i] === 0xff && bomb[i + 1] === 0xc0) {
      bomb.writeUInt16BE(20000, i + 5);
      bomb.writeUInt16BE(20000, i + 7);
      break;
    }
  }
  assert.deepEqual(jpegDimensions(bomb), { width: 20000, height: 20000 });
  assert.throws(() => prepareImage(bomb), /大きすぎる/);
});

test('HEIC は読み込まず、縮小版で代わりに見せられる失敗として返す', () => {
  const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x34]), Buffer.from('ftypheic'), Buffer.alloc(64)]);
  assert.throws(() => prepareImage(heic), (e: unknown) => e instanceof PhotoError && e.previewFallback && /HEIC/.test(e.message));
});

test('鍵も保存先も無い写真は、クラウドに上がっていないものとして扱う', () => {
  assert.equal(isNotUploaded(photo({ url: null, key: null })), true);
  assert.equal(isNotUploaded(photo({ url: 'https://x/o/projects%2Fp%2FPHOTO%2Fl%2Fu%2Fid', key: 'k' })), false);
});
