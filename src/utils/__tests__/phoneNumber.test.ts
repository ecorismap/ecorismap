import { toE164Japan } from '../phoneNumber';

describe('toE164Japan', () => {
  it('国内表記の携帯番号を国際形式にする', () => {
    expect(toE164Japan('09012345678')).toBe('+819012345678');
    expect(toE164Japan('080-1234-5678')).toBe('+818012345678');
    expect(toE164Japan('070 1234 5678')).toBe('+817012345678');
  });

  it('国際形式はそのまま通す', () => {
    expect(toE164Japan('+819012345678')).toBe('+819012345678');
    expect(toE164Japan('+81 90-1234-5678')).toBe('+819012345678');
  });

  it('携帯番号でないもの・桁数違い・国外は受け付けない', () => {
    expect(toE164Japan('0312345678')).toBeUndefined();
    expect(toE164Japan('0901234567')).toBeUndefined();
    expect(toE164Japan('+15555550100')).toBeUndefined();
    expect(toE164Japan('')).toBeUndefined();
    expect(toE164Japan('abc')).toBeUndefined();
  });
});
