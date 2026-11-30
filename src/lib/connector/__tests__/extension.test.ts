import { connectorExtensionUrl, downloadConnectorExtension } from '../extension';

describe('connectorExtensionUrl', () => {
  test('Web版の置き場所からの相対で解決する', () => {
    expect(connectorExtensionUrl('https://ecorismap.web.app/app/')).toBe('https://ecorismap.web.app/app/connector/EcorisMap.mcpb');
    expect(connectorExtensionUrl('https://www.ecoris.co.jp/pukiwiki/map/ecorismap/')).toBe(
      'https://www.ecoris.co.jp/pukiwiki/map/ecorismap/connector/EcorisMap.mcpb'
    );
    expect(connectorExtensionUrl('http://localhost:8081/')).toBe('http://localhost:8081/connector/EcorisMap.mcpb');
  });

  test('検索部分や接続の依頼が付いていても同じ場所', () => {
    expect(connectorExtensionUrl('https://ecorismap.web.app/app/?connector=1&port=50000')).toBe(
      'https://ecorismap.web.app/app/connector/EcorisMap.mcpb'
    );
  });
});

describe('downloadConnectorExtension', () => {
  test('download 属性つきのリンクを押して、すぐ片付ける', () => {
    const click = jest.fn();
    const remove = jest.fn();
    const link = { click, remove } as unknown as HTMLAnchorElement;
    const doc = {
      baseURI: 'https://ecorismap.web.app/app/',
      createElement: jest.fn(() => link),
      body: { appendChild: jest.fn() },
    } as unknown as Document;
    downloadConnectorExtension(doc);
    expect(link.href).toBe('https://ecorismap.web.app/app/connector/EcorisMap.mcpb');
    expect(link.download).toBe('EcorisMap.mcpb');
    expect(click).toHaveBeenCalled();
    expect(remove).toHaveBeenCalled();
  });
});
