/**
 * 見張り: アプリのソースが、外部の鍵管理サービス（Virgil Security の E3Kit）と通信する経路を持たないこと。
 * 0.7.1 でサービスへの通信を取り除いた。パッケージや呼び出しを誤って戻したら、ここで気づけるようにする。
 * テスト（__tests__）は対象外。暗号の計算だけを行うライブラリ（@virgilsecurity/crypto など）は禁止していない。
 */
import * as fs from 'fs';
import * as path from 'path';

const SRC_ROOT = path.resolve(__dirname, '../../..');

const FORBIDDEN = ['virgilsecurity/e3kit', '@virgilsecurity/e3kit', 'getVirgilJwt', 'api.virgilsecurity.com'];

const collectSourceFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : collectSourceFiles(fullPath);
    return /\.tsx?$/.test(entry.name) ? [fullPath] : [];
  });

describe('Virgil のサービスと通信しない', () => {
  const files = collectSourceFiles(SRC_ROOT);

  it('src 配下のソースを見つけられている（探す場所の間違いで素通りしない）', () => {
    expect(path.basename(SRC_ROOT)).toBe('src');
    expect(files.length).toBeGreaterThan(100);
    expect(files).toContain(path.join(SRC_ROOT, 'lib', 'crypto', 'index.ts'));
    expect(files.some((file) => file.includes(`${path.sep}__tests__${path.sep}`))).toBe(false);
  });

  it.each(FORBIDDEN)('ソースに「%s」が無い', (word) => {
    const hits = files
      .filter((file) => fs.readFileSync(file, 'utf8').includes(word))
      .map((file) => path.relative(SRC_ROOT, file));
    expect(hits).toEqual([]);
  });
});
