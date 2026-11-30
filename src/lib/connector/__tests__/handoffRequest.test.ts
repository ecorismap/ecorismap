import {
  connectorHandoffUrl,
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
    expect(connectorHandoffUrl(request!)).toBe('http://127.0.0.1:53123/handoff');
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

  test('受け口へJSONで送り、成功を返す', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    expect(await sendConnectorHandoff(request, payload, fetchImpl as unknown as typeof fetch)).toEqual({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:53123/handoff');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual(payload);
  });

  test('届かなければ unreachable', async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await sendConnectorHandoff(request, payload, fetchImpl as unknown as typeof fetch)).toEqual({
      ok: false,
      reason: 'unreachable',
    });
  });

  test('断られたらコネクタの理由をそのまま返す', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ ok: false, json: async () => ({ ok: false, message: '一致しません' }) });
    expect(await sendConnectorHandoff(request, payload, fetchImpl as unknown as typeof fetch)).toEqual({
      ok: false,
      reason: 'rejected',
      message: '一致しません',
    });
  });
});
