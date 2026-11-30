import { isClaudeConnectorAllowed, setClaudeConnectorAllowed } from '../permission';

// テスト環境（jest-expo）にはブラウザの localStorage が無いので、同じ形の入れ物を用意する
const memory = new Map<string, string>();
beforeAll(() => {
  (global as unknown as { localStorage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> }).localStorage = {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => {
      memory.set(key, value);
    },
    removeItem: (key) => {
      memory.delete(key);
    },
  };
});
afterAll(() => {
  delete (global as unknown as { localStorage?: unknown }).localStorage;
});

describe('Claudeからの接続の許可', () => {
  beforeEach(() => memory.clear());

  test('localStorage が無い環境では許可しない扱い（例外にしない）', () => {
    const saved = (global as unknown as { localStorage?: unknown }).localStorage;
    delete (global as unknown as { localStorage?: unknown }).localStorage;
    expect(isClaudeConnectorAllowed('uid1')).toBe(false);
    expect(() => setClaudeConnectorAllowed('uid1', true)).not.toThrow();
    (global as unknown as { localStorage?: unknown }).localStorage = saved;
  });

  test('既定は許可しない', () => {
    expect(isClaudeConnectorAllowed('uid1')).toBe(false);
    expect(isClaudeConnectorAllowed(undefined)).toBe(false);
  });

  test('アカウントごとに許可・取り消しできる', () => {
    setClaudeConnectorAllowed('uid1', true);
    expect(isClaudeConnectorAllowed('uid1')).toBe(true);
    expect(isClaudeConnectorAllowed('uid2')).toBe(false);
    setClaudeConnectorAllowed('uid1', false);
    expect(isClaudeConnectorAllowed('uid1')).toBe(false);
  });
});
