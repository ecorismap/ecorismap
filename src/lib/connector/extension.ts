/**
 * Claudeデスクトップの拡張機能（.mcpb）の置き場所とダウンロード。
 * 拡張機能はWeb版と一緒に配信する（scripts/copy-web-assets.js が public/connector/EcorisMap.mcpb に置く）。
 * いつも同じURLで最新版を配るので、版の確認で断られた利用者にも同じ場所を案内できる。
 */

export const CLAUDE_DESKTOP_DOWNLOAD_URL = 'https://claude.ai/download';

/** Web版のページ（例 https://ecorismap.web.app/app/）から見た拡張機能の相対パス。 */
export const CONNECTOR_EXTENSION_PATH = 'connector/EcorisMap.mcpb';

/** 拡張機能のURL。Web版の置き場所（本番 /app/・開発サーバー）に合わせて、ページの場所から解決する。 */
export const connectorExtensionUrl = (baseUri: string): string => new URL(CONNECTOR_EXTENSION_PATH, baseUri).toString();

/** 拡張機能をダウンロードさせる（Web版のみ）。同じオリジンなので download 属性でファイルとして保存される。 */
export const downloadConnectorExtension = (doc: Document = document): void => {
  const link = doc.createElement('a');
  link.href = connectorExtensionUrl(doc.baseURI);
  link.download = 'EcorisMap.mcpb';
  link.rel = 'noopener';
  doc.body.appendChild(link);
  link.click();
  link.remove();
};
