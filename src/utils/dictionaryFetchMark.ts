import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * プロジェクトの辞書を「どの内容で取得済みか」の印。
 *
 * プロジェクトを開くたびに辞書を取り直すと、開く時間が辞書の数だけ延び、通信が詰まると十秒単位で待たされる
 * （実機で1件に11秒かかったことがある）。印がいまの設定と同じで、辞書の表が手元にあり、取得後に手元で
 * 書き換えていなければ、取り直さない。
 *
 * 印は「辞書の鍵＋版」から作る。版だけでは足りない。更新前のアプリの管理者が辞書を保存すると、中身と鍵は
 * 変わるのに、設定の版は古いまま残るため（storage.downloadDictionary のコメント参照）。鍵は保存のたびに変わる。
 * 鍵そのものは置かず、照合用の値にして持つ。
 *
 * 手元の辞書を書き換える操作（CSVの取り込み、ファイルの取り込み、データの初期化）は、印を消す。
 * 消し忘れても壊れはしないが、クラウドの内容に戻らなくなるので、書き換える側で必ず消すこと。
 */
const STORAGE_KEY = 'dictionaryFetchMarks';

type Marks = { [layerId: string]: string };

const readMarks = async (): Promise<Marks> => {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Marks) : {};
  } catch (e) {
    return {};
  }
};

/* eslint-disable no-bitwise -- ハッシュの計算（ビット演算が本体） */
/** 照合用の値（53ビットのハッシュ）。鍵を別の場所へ写して持たないためのもので、秘匿のための強度は要らない */
export const dictionaryFingerprint = (dictionaryKey: string, dictionaryVersion: string | undefined): string => {
  const text = `${dictionaryKey}|${dictionaryVersion ?? ''}`;
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
};
/* eslint-enable no-bitwise */

/** このレイヤの辞書を、この内容で取得済みか */
export const isDictionaryFetched = async (layerId: string, fingerprint: string): Promise<boolean> =>
  (await readMarks())[layerId] === fingerprint;

/** 取得して手元へ取り込めたときに呼ぶ */
export const markDictionaryFetched = async (layerId: string, fingerprint: string): Promise<void> => {
  try {
    const marks = await readMarks();
    marks[layerId] = fingerprint;
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(marks));
  } catch (e) {
    // 印を書けなくても、次に開くとき取り直すだけ
    console.log('[markDictionaryFetched] error', e);
  }
};

/**
 * 手元の辞書を書き換えたときに呼ぶ。layerId を渡すとそのレイヤの印だけ、渡さなければ全部を消す。
 * 消せなかったときは例外を投げる（消し残すと、書き換えた辞書がクラウドの内容に戻らなくなるため、呼び出し側に知らせる）
 */
export const clearDictionaryFetchMarks = async (layerId?: string): Promise<void> => {
  if (layerId === undefined) {
    await AsyncStorage.removeItem(STORAGE_KEY);
    return;
  }
  const marks = await readMarks();
  if (!(layerId in marks)) return;
  delete marks[layerId];
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(marks));
};
