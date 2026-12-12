import { createMMKV, MMKV } from 'react-native-mmkv';
import { Storage } from 'redux-persist';
import type { LocationType } from '../types';
import type { TrackChunkMetadata } from './Location';

// 移行元（AsyncStorage）のうち、移行で使う部分だけ
type AsyncStorageLike = {
  getAllKeys: () => Promise<readonly string[]>;
  getItem: (key: string) => Promise<string | null>;
};

// MMKVインスタンスを作成（アプリ全体で再利用）
// v4では new MMKV() から createMMKV() に変更
export const storage: MMKV = createMMKV({
  id: 'ecorismap-storage',
});

// 大容量データ用の別インスタンス（トラックログ用）
export const trackLogStorage: MMKV = createMMKV({
  id: 'ecorismap-tracklog',
});
// デバッグログ専用のMMKVインスタンス（削除済み）

// Redux Persist用のストレージアダプター
// set/removeの失敗（空き容量不足など）は同期のthrowで起きる。redux-persistは返したPromiseの.catchでしか
// 受けないので、同期で投げるとタイマーやflushのコールバックから未捕捉例外として漏れてアプリが落ちる。
// rejectに変えて書き込み失敗として扱わせる（どちらでも保存はされない。変わるのは落ちるかどうかだけ。設定監査 S-M4）
export const reduxMMKVStorage: Storage = {
  setItem: (key: string, value: string): Promise<boolean> => {
    try {
      storage.set(key, value);
    } catch (e) {
      return Promise.reject(e);
    }
    return Promise.resolve(true);
  },
  getItem: (key: string): Promise<string | null> => {
    const value = storage.getString(key);
    return Promise.resolve(value ?? null);
  },
  removeItem: (key: string): Promise<void> => {
    try {
      storage.remove(key);
    } catch (e) {
      return Promise.reject(e);
    }
    return Promise.resolve();
  },
};

// MMKVベースのストレージインターフェース
export const MMKVAsyncStorageCompat = {
  setItem: async (key: string, value: string): Promise<void> => {
    try {
      storage.set(key, value);
    } catch (error) {
      // console.error('MMKV setItem error:', error);
      throw error;
    }
  },
  
  getItem: async (key: string): Promise<string | null> => {
    try {
      return storage.getString(key) ?? null;
    } catch (error) {
      // console.error('MMKV getItem error:', error);
      return null;
    }
  },
  
  removeItem: async (key: string): Promise<void> => {
    try {
      storage.remove(key);
    } catch (error) {
      // console.error('MMKV removeItem error:', error);
      throw error;
    }
  },
  
  clear: async (): Promise<void> => {
    try {
      storage.clearAll();
    } catch (error) {
      // console.error('MMKV clear error:', error);
      throw error;
    }
  },
  
  getAllKeys: async (): Promise<string[]> => {
    try {
      return storage.getAllKeys();
    } catch (error) {
      // console.error('MMKV getAllKeys error:', error);
      return [];
    }
  },
};

// トラックログ専用のストレージ操作
export const trackLogMMKV = {
  setTrackLog: (data: unknown): void => {
    try {
      // MMKVは大容量データも効率的に処理できるが、念のためサイズチェック
      const jsonString = JSON.stringify(data);
      const sizeInMB = jsonString.length / (1024 * 1024);
      
      if (sizeInMB > 10) {
        // console.warn(`Large track log detected: ${sizeInMB.toFixed(2)} MB`);
      }
      
      trackLogStorage.set('tracklog', jsonString);
    } catch (error) {
      // console.error('Failed to save track log to MMKV:', error);
      throw error;
    }
  },
  
  getTrackLog: (): unknown => {
    try {
      const jsonString = trackLogStorage.getString('tracklog');
      if (!jsonString) return null;
      return JSON.parse(jsonString);
    } catch (error) {
      // console.error('Failed to get track log from MMKV:', error);
      return null;
    }
  },
  
  clearTrackLog: (): void => {
    try {
      trackLogStorage.remove('tracklog');
    } catch (error) {
      // console.error('Failed to clear track log from MMKV:', error);
      throw error;
    }
  },
  
  // パフォーマンス測定用
  getSize: (): number => {
    const jsonString = trackLogStorage.getString('tracklog');
    return jsonString ? jsonString.length : 0;
  },
  
  // 現在地のみを保存・取得するメソッド
  setCurrentLocation: (location: LocationType | null): void => {
    try {
      if (location) {
        trackLogStorage.set('current-location', JSON.stringify(location));
      } else {
        trackLogStorage.remove('current-location');
      }
    } catch (error) {
      // console.error('Failed to save current location:', error);
      throw error;
    }
  },
  
  getCurrentLocation: (): LocationType | null => {
    try {
      const jsonString = trackLogStorage.getString('current-location');
      return jsonString ? JSON.parse(jsonString) : null;
    } catch (error) {
      // console.error('Failed to get current location:', error);
      return null;
    }
  },

  // トラッキング状態の保存/取得（kill後の復帰で軌跡記録を正しく復元するため）
  setTrackingState: (state: 'on' | 'off'): void => {
    try {
      trackLogStorage.set('trackingState', state);
    } catch (error) {
      // console.error('Failed to save tracking state:', error);
    }
  },

  getTrackingState: (): 'on' | 'off' => {
    try {
      return (trackLogStorage.getString('trackingState') as 'on' | 'off') ?? 'off';
    } catch (error) {
      // console.error('Failed to get tracking state:', error);
      return 'off';
    }
  },

  // GPS状態の保存/取得（kill後の復帰でGPS状態を復元するため）
  setGpsState: (state: 'off' | 'show' | 'follow'): void => {
    try {
      trackLogStorage.set('gpsState', state);
    } catch (error) {
      // console.error('Failed to save gps state:', error);
    }
  },

  getGpsState: (): 'off' | 'show' | 'follow' => {
    try {
      return (trackLogStorage.getString('gpsState') as 'off' | 'show' | 'follow') ?? 'off';
    } catch (error) {
      // console.error('Failed to get gps state:', error);
      return 'off';
    }
  },

  // 近接通知有効状態の保存/取得（kill後の復帰で即座に復元するため）
  setProximityAlertEnabled: (enabled: boolean): void => {
    try {
      trackLogStorage.set('proximityAlertEnabled', enabled);
    } catch (error) {
      // console.error('Failed to save proximity alert enabled:', error);
    }
  },

  getProximityAlertEnabled: (): boolean => {
    try {
      return trackLogStorage.getBoolean('proximityAlertEnabled') ?? false;
    } catch (error) {
      // console.error('Failed to get proximity alert enabled:', error);
      return false;
    }
  },

  // チャンク操作用メソッド
  setChunk: (key: string, data: LocationType[]): void => {
    try {
      trackLogStorage.set(key, JSON.stringify(data));
    } catch (error) {
      // console.error(`Failed to save chunk ${key}:`, error);
      throw error;
    }
  },
  
  getChunk: (key: string): LocationType[] | null => {
    try {
      const jsonString = trackLogStorage.getString(key);
      return jsonString ? JSON.parse(jsonString) : null;
    } catch (error) {
      // console.error(`Failed to get chunk ${key}:`, error);
      return null;
    }
  },
  
  removeChunk: (key: string): void => {
    try {
      trackLogStorage.remove(key);
    } catch (error) {
      // console.error(`Failed to remove chunk ${key}:`, error);
      throw error;
    }
  },
  
  // メタデータ操作
  setMetadata: (metadata: TrackChunkMetadata): void => {
    try {
      trackLogStorage.set('track_metadata', JSON.stringify(metadata));
    } catch (error) {
      // console.error('Failed to save metadata:', error);
      throw error;
    }
  },
  
  getMetadata: (): TrackChunkMetadata | null => {
    try {
      const jsonString = trackLogStorage.getString('track_metadata');
      return jsonString ? JSON.parse(jsonString) : null;
    } catch (error) {
      // console.error('Failed to get metadata:', error);
      return null;
    }
  },
};
// デバッグログMMKV関連のコードは削除済み

// データマイグレーション用ユーティリティ
export const migrateFromAsyncStorage = async (AsyncStorage: AsyncStorageLike): Promise<void> => {
  try {
    const allKeys = await AsyncStorage.getAllKeys();
    // console.log(`Migrating ${allKeys.length} keys from AsyncStorage to MMKV...`);
    
    for (const key of allKeys) {
      const value = await AsyncStorage.getItem(key);
      if (value !== null) {
        storage.set(key, value);
      }
    }
    
    // console.log('Migration completed successfully');
  } catch (error) {
    // console.error('Migration failed:', error);
    throw error;
  }
};
