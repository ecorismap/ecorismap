import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  clearDictionaryFetchMarks,
  dictionaryFingerprint,
  isDictionaryFetched,
  markDictionaryFetched,
} from '../dictionaryFetchMark';

beforeEach(async () => {
  await AsyncStorage.clear();
});

describe('dictionaryFingerprint', () => {
  it('鍵と版が同じなら同じ値、どちらかが違えば違う値になる', () => {
    const base = dictionaryFingerprint('KEY', 'v1');
    expect(dictionaryFingerprint('KEY', 'v1')).toBe(base);
    expect(dictionaryFingerprint('KEY2', 'v1')).not.toBe(base);
    expect(dictionaryFingerprint('KEY', 'v2')).not.toBe(base);
    // 更新前のアプリで保存された辞書: 版は同じまま鍵だけ変わる
    expect(dictionaryFingerprint('NEWKEY', 'v1')).not.toBe(base);
    // 版の無い辞書（旧形式）も鍵で見分ける
    expect(dictionaryFingerprint('KEY', undefined)).not.toBe(dictionaryFingerprint('KEY2', undefined));
  });

  it('鍵そのものを含まない', () => {
    const key = 'SECRET-DICTIONARY-KEY-0123456789';
    expect(dictionaryFingerprint(key, 'v1')).not.toContain(key);
    expect(dictionaryFingerprint(key, 'v1').length).toBeLessThan(16);
  });
});

describe('取得済みの印', () => {
  it('付けた印は、同じ内容のときだけ取得済みになる', async () => {
    await markDictionaryFetched('layer1', 'fp1');

    expect(await isDictionaryFetched('layer1', 'fp1')).toBe(true);
    expect(await isDictionaryFetched('layer1', 'fp2')).toBe(false);
    expect(await isDictionaryFetched('layer2', 'fp1')).toBe(false);
  });

  it('レイヤを指定して消すと、そのレイヤの印だけが消える', async () => {
    await markDictionaryFetched('layer1', 'fp1');
    await markDictionaryFetched('layer2', 'fp2');

    await clearDictionaryFetchMarks('layer1');

    expect(await isDictionaryFetched('layer1', 'fp1')).toBe(false);
    expect(await isDictionaryFetched('layer2', 'fp2')).toBe(true);
  });

  it('指定なしで消すと、全部の印が消える', async () => {
    await markDictionaryFetched('layer1', 'fp1');
    await markDictionaryFetched('layer2', 'fp2');

    await clearDictionaryFetchMarks();

    expect(await isDictionaryFetched('layer1', 'fp1')).toBe(false);
    expect(await isDictionaryFetched('layer2', 'fp2')).toBe(false);
  });

  it('保存された内容が壊れていても、未取得として扱う', async () => {
    await AsyncStorage.setItem('dictionaryFetchMarks', '{broken');
    expect(await isDictionaryFetched('layer1', 'fp1')).toBe(false);
    await AsyncStorage.setItem('dictionaryFetchMarks', '["fp1"]');
    expect(await isDictionaryFetched('0', 'fp1')).toBe(false);
  });
});
