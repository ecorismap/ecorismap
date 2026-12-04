import { Platform } from 'react-native';
import dayjs from 'dayjs';
import { LogLevel } from '@transistorsoft/background-geolocation-types';
import BackgroundGeolocation from '../backgroundGeolocation';
import { VERSION } from '../../constants/AppConstants';
import { exportFileFromData } from '../../utils/File';
import { trackLogMMKV } from '../../utils/mmkvStorage';
import { ExportResultType } from '../../types';

// 位置情報ライブラリ（SDK）が端末内に残す動作ログの保持日数。位置の履歴を含むので長くは残さない
export const GPS_DIAGNOSTIC_LOG_MAX_DAYS = 3;

// ライブラリのネイティブAPIはフラットなキーを受け取る（v5の型定義だけがlogger配下にネストしている）
export type DiagnosticLogConfig = { logLevel: LogLevel; logMaxDays: number };

/**
 * 診断ログの設定。オンのときは最も詳しい段階で記録する（サービスの起動・停止やOSからの拒否まで残すため）。
 * 軌跡が記録されない事象は端末側で起きており、このログがないと後から原因を確かめられない
 */
export const diagnosticLogConfig = (enabled: boolean): DiagnosticLogConfig => ({
  logLevel: enabled ? LogLevel.Verbose : LogLevel.Off,
  logMaxDays: GPS_DIAGNOSTIC_LOG_MAX_DAYS,
});

export type DiagnosticLogExportResult = ExportResultType | 'empty';

const describeState = async (): Promise<string> => {
  try {
    const state = (await BackgroundGeolocation.getState()) as unknown as Record<string, unknown>;
    const picked = {
      enabled: state.enabled,
      isMoving: state.isMoving,
      trackingMode: state.trackingMode,
      desiredAccuracy: state.desiredAccuracy,
      distanceFilter: state.distanceFilter,
    };
    return JSON.stringify(picked);
  } catch (error) {
    return `unavailable (${error instanceof Error ? error.message : String(error)})`;
  }
};

/** ログの先頭に付ける、アプリ側の状況（どの版・どの端末・書き出し時点の記録状態か） */
export const buildDiagnosticLogHeader = async (now: Date = new Date()): Promise<string> =>
  [
    '# EcorisMap GPS diagnostic log',
    `# app: ${VERSION}`,
    `# os: ${Platform.OS} ${String(Platform.Version)}`,
    `# exported: ${now.toISOString()}`,
    `# trackingState: ${trackLogMMKV.getTrackingState()}`,
    `# gpsState: ${trackLogMMKV.getGpsState()}`,
    `# service: ${await describeState()}`,
    '',
  ].join('\n');

/** 端末内の診断ログをテキストファイルにして保存・共有する。利用者が操作したときだけ外へ出す */
export const exportDiagnosticLog = async (now: Date = new Date()): Promise<DiagnosticLogExportResult> => {
  const log = await BackgroundGeolocation.logger.getLog();
  if (typeof log !== 'string' || log.trim() === '') return 'empty';
  const header = await buildDiagnosticLogHeader(now);
  const fileName = `ecorismap_gps_log_${dayjs(now).format('YYYY-MM-DD_HH-mm-ss')}.txt`;
  return exportFileFromData(`${header}\n${log}`, fileName);
};
