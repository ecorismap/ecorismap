import { requireOptionalNativeModule } from 'expo-modules-core';

type JapaneseReadingNative = {
  toKatakanaReading(text: string): Promise<string>;
};

const native = requireOptionalNativeModule<JapaneseReadingNative>('JapaneseReading');

/** ネイティブモジュールが使えるか（Web・テスト環境、モジュールを含まない古いビルドではfalse） */
export const isJapaneseReadingAvailable = (): boolean => native !== null;

/**
 * 漢字かな交じりの文字列を読みのカタカナへ変換する（例: 「大鷹」→「オオタカ」）。
 * 読みが分からない部分は元の文字のまま返す。
 * 使えない環境では例外を投げる（呼び出し側は isJapaneseReadingAvailable で分岐する）
 */
export const toKatakanaReading = async (text: string): Promise<string> => {
  if (native === null) throw new Error('JapaneseReading native module is not available');
  return native.toKatakanaReading(text);
};
