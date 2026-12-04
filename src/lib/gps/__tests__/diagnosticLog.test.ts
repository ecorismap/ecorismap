import BackgroundGeolocation from '../../backgroundGeolocation';
import { exportFileFromData } from '../../../utils/File';
import { buildDiagnosticLogHeader, diagnosticLogConfig, exportDiagnosticLog } from '../diagnosticLog';

jest.mock('react-native-background-geolocation', () => ({
  __esModule: true,
  default: {
    getState: jest.fn(),
    logger: { getLog: jest.fn() },
  },
}));
jest.mock('../../../utils/File', () => ({ exportFileFromData: jest.fn() }));
// AppConstantsはi18n（端末の保存領域）を読み込むので、版の文字列だけ差し替える
jest.mock('../../../constants/AppConstants', () => ({ VERSION: 'Version 9.9.9 (Build 1)' }));
jest.mock('../../../utils/mmkvStorage', () => ({
  trackLogMMKV: {
    getTrackingState: jest.fn(() => 'on'),
    getGpsState: jest.fn(() => 'follow'),
  },
}));

const mockBg = BackgroundGeolocation as unknown as {
  getState: jest.Mock;
  logger: { getLog: jest.Mock };
};
const mockExport = exportFileFromData as jest.Mock;

describe('diagnosticLogConfig', () => {
  it('オンは最も詳しい段階、オフは記録なし。保持は3日', () => {
    expect(diagnosticLogConfig(true)).toEqual({ logLevel: 5, logMaxDays: 3 });
    expect(diagnosticLogConfig(false)).toEqual({ logLevel: 0, logMaxDays: 3 });
  });
});

describe('exportDiagnosticLog', () => {
  const now = new Date('2026-12-04T01:02:03.000Z');

  beforeEach(() => {
    jest.clearAllMocks();
    mockBg.getState.mockResolvedValue({
      enabled: true,
      isMoving: false,
      trackingMode: 1,
      desiredAccuracy: -1,
      distanceFilter: 2,
      notification: { text: 'x' },
    });
    mockExport.mockResolvedValue('shared');
  });

  it('ログが空なら書き出さずに empty を返す', async () => {
    mockBg.logger.getLog.mockResolvedValue('  \n');
    await expect(exportDiagnosticLog(now)).resolves.toBe('empty');
    expect(mockExport).not.toHaveBeenCalled();
  });

  it('アプリ側の状況を先頭に付けて、テキストファイルとして書き出す', async () => {
    mockBg.logger.getLog.mockResolvedValue('LINE1\nLINE2');
    await expect(exportDiagnosticLog(now)).resolves.toBe('shared');

    const [data, fileName] = mockExport.mock.calls[0];
    expect(fileName).toMatch(/^ecorismap_gps_log_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.txt$/);
    expect(data).toContain('# app: Version 9.9.9 (Build 1)');
    expect(data).toContain('# exported: 2026-12-04T01:02:03.000Z');
    expect(data).toContain('# trackingState: on');
    expect(data).toContain('# gpsState: follow');
    expect(data).toContain('"enabled":true');
    expect(data).toContain('"isMoving":false');
    // サービスの状態は必要な項目だけを書く
    expect(data).not.toContain('notification');
    expect(data.endsWith('LINE1\nLINE2')).toBe(true);
  });

  it('サービスの状態が取れなくても書き出しは続ける', async () => {
    mockBg.getState.mockRejectedValue(new Error('boom'));
    await expect(buildDiagnosticLogHeader(now)).resolves.toContain('# service: unavailable (boom)');
  });
});
