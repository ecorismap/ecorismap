/**
 * コネクタの版。配布物（.mcpb）の版と同じ値にする（scripts/build-mcpb.ts が manifest と package.json に揃っているか確かめる）。
 * App Check トークンの発行関数へ送り、関数側の MIN_CONNECTOR_VERSION より古ければ更新を案内する（設計書4章）。
 */
export const CONNECTOR_VERSION = '0.1.0';
