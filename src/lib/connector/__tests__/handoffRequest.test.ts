import {
  connectorLauncherOrigin,
  HandoffWindow,
  parseConnectorHandoffRequest,
  sendConnectorHandoff,
  stripConnectorHandoffParams,
} from '../handoffRequest';

const STATE = 'a'.repeat(43);
const payload = { state: STATE, uid: 'u', email: 'e@example.com', refreshToken: 'r', privateKey: 'k', keyVersion: 1 };

describe('parseConnectorHandoffRequest', () => {
  test('正しい依頼を読む', () => {
    expect(parseConnectorHandoffRequest(`?connector=1&port=53123&state=${STATE}`)).toEqual({ port: 53123, state: STATE });
  });

  test('印が無ければ何もしない', () => {
    expect(parseConnectorHandoffRequest(`?port=53123&state=${STATE}`)).toBeUndefined();
    expect(parseConnectorHandoffRequest('')).toBeUndefined();
  });

  test('ポートが範囲外・数字でなければ受け付けない', () => {
    for (const port of ['80', '0', '70000', 'abc', '53123x', '-1', '1023']) {
      expect(parseConnectorHandoffRequest(`?connector=1&port=${port}&state=${STATE}`)).toBeUndefined();
    }
  });

  test('確認コードの形が違えば受け付けない', () => {
    for (const state of ['', 'short', 'a'.repeat(39), `${'a'.repeat(42)}!`, 'a'.repeat(129)]) {
      expect(parseConnectorHandoffRequest(`?connector=1&port=53123&state=${encodeURIComponent(state)}`)).toBeUndefined();
    }
  });

  test('送り先を変える項目があっても無視し、送り先は必ず 127.0.0.1', () => {
    const request = parseConnectorHandoffRequest(`?connector=1&port=53123&state=${STATE}&host=evil.example&url=https://evil.example`);
    expect(request).toBeDefined();
    expect(connectorLauncherOrigin(request!)).toBe('http://127.0.0.1:53123');
  });
});

describe('stripConnectorHandoffParams', () => {
  test('依頼の印だけを消す', () => {
    expect(stripConnectorHandoffParams(`?connector=1&port=53123&state=${STATE}`)).toBe('');
    expect(stripConnectorHandoffParams(`?lang=ja&connector=1&port=53123&state=${STATE}`)).toBe('?lang=ja');
  });
});

describe('sendConnectorHandoff', () => {
  const request = { port: 53123, state: STATE };
  const LAUNCHER = 'http://127.0.0.1:53123';

  /** 開いた元（起点ページ）を模したウインドウ。onPost で返事を決める。 */
  const makeWindow = (onPost?: (deliver: (event: Partial<MessageEvent>) => void, opener: object) => void) => {
    const listeners = new Set<(event: MessageEvent) => void>();
    const deliver = (event: Partial<MessageEvent>) => listeners.forEach((l) => l(event as MessageEvent));
    const opener: { postMessage: jest.Mock<void, [unknown, string]> } = {
      postMessage: jest.fn((_message: unknown, _origin: string): void => onPost?.(deliver, opener)),
    };
    const win: HandoffWindow = {
      opener,
      addEventListener: (_type, l) => listeners.add(l),
      removeEventListener: (_type, l) => listeners.delete(l),
    };
    return { win, opener, listeners };
  };

  test('開いた元へ 127.0.0.1 宛てに渡し、成功の返事で ok', async () => {
    const { win, opener, listeners } = makeWindow((deliver, source) =>
      deliver({ source: source as MessageEventSource, origin: LAUNCHER, data: { type: 'ecorismap-connector-result', ok: true } })
    );
    expect(await sendConnectorHandoff(request, payload, win, 1000)).toEqual({ ok: true });
    expect(opener.postMessage).toHaveBeenCalledWith({ type: 'ecorismap-connector-handoff', payload }, LAUNCHER);
    expect(listeners.size).toBe(0);
  });

  test('開いた元が無ければ渡さずに noOpener', async () => {
    const win: HandoffWindow = { opener: null, addEventListener: jest.fn(), removeEventListener: jest.fn() };
    expect(await sendConnectorHandoff(request, payload, win, 1000)).toEqual({ ok: false, reason: 'noOpener' });
  });

  test('断られたらコネクタの理由をそのまま返す', async () => {
    const { win } = makeWindow((deliver, source) =>
      deliver({ source: source as MessageEventSource, origin: LAUNCHER, data: { type: 'ecorismap-connector-result', ok: false, message: '一致しません' } })
    );
    expect(await sendConnectorHandoff(request, payload, win, 1000)).toEqual({ ok: false, reason: 'rejected', message: '一致しません' });
  });

  test('別のオリジン・別のウインドウ・別の種類の返事は無視し、返事が無ければ unreachable', async () => {
    const { win } = makeWindow((deliver, source) => {
      deliver({ source: source as MessageEventSource, origin: 'https://evil.example', data: { type: 'ecorismap-connector-result', ok: true } });
      deliver({ source: {} as MessageEventSource, origin: LAUNCHER, data: { type: 'ecorismap-connector-result', ok: true } });
      deliver({ source: source as MessageEventSource, origin: LAUNCHER, data: { type: 'other', ok: true } });
    });
    expect(await sendConnectorHandoff(request, payload, win, 50)).toEqual({ ok: false, reason: 'unreachable' });
  });
});
