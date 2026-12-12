// Web環境用のMMKV互換実装（sessionStorageを使用）
import { Storage } from 'redux-persist';
import type { LocationType } from '../types';
import type { TrackChunkMetadata } from './Location';
import type { MMKV } from 'react-native-mmkv';
// 型だけを読む（実行時には消える）。Web版の形をネイティブ版に合わせ、ずれたら型チェックで分かるようにする
import type { trackLogMMKV as NativeTrackLogMMKV } from './mmkvStorage';

// ネイティブ版のstorage（MMKV）のうち、アプリが使っているメソッド
type WebStorage = Pick<
  MMKV,
  'set' | 'getString' | 'getNumber' | 'getBoolean' | 'contains' | 'remove' | 'getAllKeys' | 'clearAll'
>;

// 移行元（AsyncStorage）のうち、移行で使う部分だけ
type AsyncStorageLike = {
  getAllKeys: () => Promise<readonly string[]>;
  getItem: (key: string) => Promise<string | null>;
};

// Web環境では通常のsessionStorageを使用
const webStorage = typeof window !== 'undefined' ? window.sessionStorage : null;

// Redux Persist用のストレージアダプター（Web用）
export const reduxMMKVStorage: Storage = {
  setItem: (key: string, value: string): Promise<boolean> => {
    if (webStorage) {
      webStorage.setItem(key, value);
    }
    return Promise.resolve(true);
  },
  getItem: (key: string): Promise<string | null> => {
    const value = webStorage ? webStorage.getItem(key) : null;
    return Promise.resolve(value);
  },
  removeItem: (key: string): Promise<void> => {
    if (webStorage) {
      webStorage.removeItem(key);
    }
    return Promise.resolve();
  },
};

// sessionStorageベースのストレージインターフェース（Web用）
export const MMKVAsyncStorageCompat = {
  setItem: async (key: string, value: string): Promise<void> => {
    if (webStorage) {
      webStorage.setItem(key, value);
    }
  },

  getItem: async (key: string): Promise<string | null> => {
    return webStorage ? webStorage.getItem(key) : null;
  },

  removeItem: async (key: string): Promise<void> => {
    if (webStorage) {
      webStorage.removeItem(key);
    }
  },

  clear: async (): Promise<void> => {
    if (webStorage) {
      webStorage.clear();
    }
  },

  getAllKeys: async (): Promise<string[]> => {
    if (!webStorage) return [];
    const keys: string[] = [];
    for (let i = 0; i < webStorage.length; i++) {
      const key = webStorage.key(i);
      if (key) keys.push(key);
    }
    return keys;
  },
};

// mainストレージ（Web用）
export const storage: WebStorage = {
  set: (key: string, value: string): void => {
    if (webStorage) {
      webStorage.setItem(key, value);
    }
  },

  getString: (key: string): string | undefined => {
    if (webStorage) {
      const value = webStorage.getItem(key);
      return value !== null ? value : undefined;
    }
    return undefined;
  },

  getNumber: (key: string): number | undefined => {
    if (webStorage) {
      const value = webStorage.getItem(key);
      return value !== null ? Number(value) : undefined;
    }
    return undefined;
  },

  getBoolean: (key: string): boolean | undefined => {
    if (webStorage) {
      const value = webStorage.getItem(key);
      return value !== null ? value === 'true' : undefined;
    }
    return undefined;
  },

  contains: (key: string): boolean => (webStorage ? webStorage.getItem(key) !== null : false),

  remove: (key: string): boolean => {
    if (!webStorage || webStorage.getItem(key) === null) return false;
    webStorage.removeItem(key);
    return true;
  },

  getAllKeys: (): string[] => {
    if (webStorage) {
      const keys = [];
      for (let i = 0; i < webStorage.length; i++) {
        const key = webStorage.key(i);
        if (key) keys.push(key);
      }
      return keys;
    }
    return [];
  },

  clearAll: (): void => {
    if (webStorage) {
      webStorage.clear();
    }
  },
};

// trackLogStorage（Web用）
export const trackLogStorage = storage;

// デバッグログMMKV関連のコードは削除済み

// トラックログ専用のストレージ操作（Web用）
export const trackLogMMKV: typeof NativeTrackLogMMKV = {
  setTrackLog: (data: unknown): void => {
    try {
      const jsonString = JSON.stringify(data);
      if (webStorage) {
        webStorage.setItem('tracklog', jsonString);
      }
    } catch (error) {
      // console.error('Failed to save track log to sessionStorage:', error);
      throw error;
    }
  },

  getTrackLog: (): unknown => {
    try {
      if (!webStorage) return null;
      const jsonString = webStorage.getItem('tracklog');
      if (!jsonString) return null;
      return JSON.parse(jsonString);
    } catch (error) {
      // console.error('Failed to get track log from sessionStorage:', error);
      return null;
    }
  },

  clearTrackLog: (): void => {
    try {
      if (webStorage) {
        webStorage.removeItem('tracklog');
      }
    } catch (error) {
      // console.error('Failed to clear track log from sessionStorage:', error);
      throw error;
    }
  },

  getSize: (): number => {
    if (!webStorage) return 0;
    const jsonString = webStorage.getItem('tracklog');
    return jsonString ? jsonString.length : 0;
  },

  // 現在地のみを保存・取得するメソッド
  setCurrentLocation: (location: LocationType | null): void => {
    try {
      if (webStorage) {
        if (location) {
          webStorage.setItem('current-location', JSON.stringify(location));
        } else {
          webStorage.removeItem('current-location');
        }
      }
    } catch (error) {
      throw error;
    }
  },

  getCurrentLocation: (): LocationType | null => {
    try {
      if (!webStorage) return null;
      const jsonString = webStorage.getItem('current-location');
      return jsonString ? JSON.parse(jsonString) : null;
    } catch (error) {
      return null;
    }
  },

  // 軌跡記録・GPSの状態。Webでは軌跡記録もGPSボタンも出さないので今は呼ばれないが、
  // ネイティブ版と同じ形にしておく（共通コードから呼ばれたときに「関数でない」で落ちないように）
  setTrackingState: (state: 'on' | 'off'): void => {
    try {
      webStorage?.setItem('trackingState', state);
    } catch (error) {
      // 保存できなくても続行する（ネイティブ版と同じ）
    }
  },

  getTrackingState: (): 'on' | 'off' => {
    try {
      return (webStorage?.getItem('trackingState') as 'on' | 'off' | null) ?? 'off';
    } catch (error) {
      return 'off';
    }
  },

  setGpsState: (state: 'off' | 'show' | 'follow'): void => {
    try {
      webStorage?.setItem('gpsState', state);
    } catch (error) {
      // 保存できなくても続行する（ネイティブ版と同じ）
    }
  },

  getGpsState: (): 'off' | 'show' | 'follow' => {
    try {
      return (webStorage?.getItem('gpsState') as 'off' | 'show' | 'follow' | null) ?? 'off';
    } catch (error) {
      return 'off';
    }
  },

  // チャンク操作用メソッド
  setChunk: (key: string, data: LocationType[]): void => {
    try {
      if (webStorage) {
        webStorage.setItem(key, JSON.stringify(data));
      }
    } catch (error) {
      throw error;
    }
  },

  getChunk: (key: string): LocationType[] | null => {
    try {
      if (!webStorage) return null;
      const jsonString = webStorage.getItem(key);
      return jsonString ? JSON.parse(jsonString) : null;
    } catch (error) {
      return null;
    }
  },

  removeChunk: (key: string): void => {
    try {
      if (webStorage) {
        webStorage.removeItem(key);
      }
    } catch (error) {
      throw error;
    }
  },

  // メタデータ操作
  setMetadata: (metadata: TrackChunkMetadata): void => {
    try {
      if (webStorage) {
        webStorage.setItem('track_metadata', JSON.stringify(metadata));
      }
    } catch (error) {
      throw error;
    }
  },

  getMetadata: (): TrackChunkMetadata | null => {
    try {
      if (!webStorage) return null;
      const jsonString = webStorage.getItem('track_metadata');
      return jsonString ? JSON.parse(jsonString) : null;
    } catch (error) {
      return null;
    }
  },

  // 接近通知の有効/無効状態を保存・取得
  setProximityAlertEnabled: (enabled: boolean): void => {
    try {
      if (webStorage) {
        webStorage.setItem('proximity_alert_enabled', enabled ? 'true' : 'false');
      }
    } catch (error) {
      throw error;
    }
  },

  getProximityAlertEnabled: (): boolean => {
    try {
      if (!webStorage) return false;
      const value = webStorage.getItem('proximity_alert_enabled');
      return value === 'true';
    } catch (error) {
      return false;
    }
  },
};

// データマイグレーション用ユーティリティ（Web用）
export const migrateFromAsyncStorage = async (_AsyncStorage: AsyncStorageLike): Promise<void> => {
  // Web環境ではマイグレーション不要
  // console.log('Migration not needed for web environment');
};
