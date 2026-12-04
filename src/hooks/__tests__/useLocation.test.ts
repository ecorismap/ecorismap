import { renderHook, act } from '@testing-library/react-hooks';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import React from 'react';
import { AppState, Linking, Platform } from 'react-native';
import { useLocation, shouldEmitAzimuth, angularDeltaDeg, shouldRotateCompassCamera } from '../useLocation';
import * as Location from 'expo-location';
import BackgroundGeolocation from 'react-native-background-geolocation';
import { ConfirmAsync, AlertAsync } from '../../components/molecules/AlertAsync';
import * as Notifications from 'expo-notifications';
import { t } from '../../i18n/config';

// Mock dependencies
jest.mock('expo-location');
jest.mock('expo-notifications');
jest.mock('react-native-background-geolocation', () => {
  // v5のenum名前空間に合わせる（値は実ライブラリのDesiredAccuracy/AuthorizationStatusと一致）
  const constants = {
    DesiredAccuracy: { Navigation: -2, High: -1, Medium: 10, Low: 100, VeryLow: 1000, Lowest: 3000 },
    AuthorizationStatus: { NotDetermined: 0, Restricted: 1, Denied: 2, Always: 3, WhenInUse: 4 },
    AccuracyAuthorization: { Full: 0, Reduced: 1 },
  };
  const subscription = { remove: jest.fn() };
  const mock = {
    ready: jest.fn(),
    requestPermission: jest.fn(),
    getState: jest.fn(),
    removeListeners: jest.fn(),
    setConfig: jest.fn(),
    start: jest.fn(),
    stop: jest.fn(),
    getCurrentPosition: jest.fn(),
    watchPosition: jest.fn(),
    stopWatchPosition: jest.fn(),
    onLocation: jest.fn().mockImplementation(() => subscription),
    changePace: jest.fn(),
    // 精度の許可（T-M5）。既定は正確な位置。clearAllMocksは実装を消さないので、テストで変えたら戻す
    getProviderState: jest.fn(() => Promise.resolve({ accuracyAuthorization: 0 })),
    requestTemporaryFullAccuracy: jest.fn(() => Promise.resolve(0)),
    onProviderChange: jest.fn(() => subscription),
  };

  return {
    __esModule: true,
    default: {
      ...constants,
      ...mock,
    },
    ...constants,
    ...mock,
  };
});
jest.mock('../useRecord', () => ({
  useRecord: () => ({
    addTrackRecord: jest.fn().mockReturnValue({ isOK: true, message: '' }),
  }),
}));
jest.mock('../../lib/firebase/firestore', () => ({
  deleteCurrentPosition: jest.fn(),
}));
jest.mock('../../utils/Account', () => ({
  isLoggedIn: jest.fn().mockReturnValue(false),
}));
jest.mock('../../utils/Project', () => ({
  hasOpened: jest.fn().mockReturnValue(false),
}));

// Mock MMKV storage
const mockTrackLog: any = {
  track: [],
  distance: 0,
  lastTimeStamp: 0,
};

jest.mock('../../utils/Location', () => ({
  getStoredLocations: jest.fn(() => mockTrackLog),
  clearStoredLocations: jest.fn(),
  checkAndStoreLocations: jest.fn(),
  CHUNK_SIZE: 1000,
  DISPLAY_BUFFER_SIZE: 500,
  saveTrackChunk: jest.fn(),
  getTrackChunk: jest.fn(() => []),
  getTrackMetadata: jest.fn(() => ({
    totalChunks: 0,
    totalPoints: 0,
    lastChunkIndex: 0,
    lastTimeStamp: 0,
  })),
  saveTrackMetadata: jest.fn(),
  getAllTrackPoints: jest.fn(() => []),
  clearAllChunks: jest.fn(),
  getDisplayBuffer: jest.fn(() => []),
  getCurrentChunkInfo: jest.fn(() => ({
    currentChunkIndex: 0,
    currentChunkSize: 0,
    displayBufferSize: 0,
  })),
  addLocationsToChunks: jest.fn(),
  flushTrackLog: jest.fn(),
  flushPendingTrackLog: jest.fn(),
  getLineLength: jest.fn(() => 0),
  toLocationObject: jest.fn((location: any) => ({
    coords: { ...location.coords },
    timestamp: location.timestamp,
  })),
}));

jest.mock('../../utils/mmkvStorage', () => ({
  storage: {
    set: jest.fn(),
    getString: jest.fn(),
    remove: jest.fn(),
  },
  trackLogMMKV: {
    getCurrentLocation: jest.fn(() => null),
    setCurrentLocation: jest.fn(),
    getTrackingState: jest.fn(() => 'off'),
    setTrackingState: jest.fn(),
    getGpsState: jest.fn(() => 'off'),
    setGpsState: jest.fn(),
    getTrackLog: jest.fn(() => null),
    setTrackLog: jest.fn(),
    clearTrackLog: jest.fn(),
    getSize: jest.fn(() => 0),
    setChunk: jest.fn(),
    getChunk: jest.fn(() => null),
    removeChunk: jest.fn(),
    setMetadata: jest.fn(),
    getMetadata: jest.fn(() => null),
    setProximityAlertEnabled: jest.fn(),
    getProximityAlertEnabled: jest.fn(() => false),
  },
}));
jest.mock('../../components/molecules/AlertAsync', () => ({
  ConfirmAsync: jest.fn(),
  AlertAsync: jest.fn(),
}));

// Create a mock ref object
const createMockMapRef = () => ({ current: null });

const mockLocation = Location as jest.Mocked<typeof Location>;
 
const mockBackgroundGeolocation = BackgroundGeolocation as any;
const mockNotifications = Notifications as jest.Mocked<typeof Notifications>;

// Create a test store
const createTestStore = () => {
  return configureStore({
    reducer: {
      settings: (state = { projectId: undefined, gpsAccuracy: 'HIGH' }) => state,
      user: (state = { uid: 'test-user', displayName: 'Test User' }) => state,
    },
  });
};

// Test wrapper component
const createWrapper = (store: any) => {
  return ({ children }: { children: React.ReactNode }) => {
    // eslint-disable-next-line react/no-children-prop
    return React.createElement(Provider, { store, children });
  };
};

describe('useLocation', () => {
  let store: any;
  let wrapper: any;

  beforeEach(() => {
    store = createTestStore();
    wrapper = createWrapper(store);
    
    // Reset mocks
    jest.clearAllMocks();
    // Default to not show confirm dialog to avoid state updates
    (ConfirmAsync as jest.Mock).mockResolvedValue(false);

    // Mock basic Location functions
    mockBackgroundGeolocation.ready.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.removeListeners.mockResolvedValue(undefined);
    mockBackgroundGeolocation.requestPermission.mockResolvedValue(
      BackgroundGeolocation.AuthorizationStatus.Always
    );
    mockBackgroundGeolocation.watchPosition.mockResolvedValue('watch-id' as any);
    mockBackgroundGeolocation.stopWatchPosition.mockResolvedValue(undefined);
    mockBackgroundGeolocation.getCurrentPosition.mockResolvedValue({
      coords: {
        latitude: 35.0,
        longitude: 135.0,
        altitude: 0,
        accuracy: 10,
        altitudeAccuracy: 5,
        heading: 0,
        speed: 0,
      },
      timestamp: Date.now(),
    } as any);
    mockBackgroundGeolocation.onLocation.mockReturnValue({ remove: jest.fn() } as any);

    mockLocation.watchHeadingAsync.mockResolvedValue({
      remove: jest.fn(),
    });

    mockNotifications.getPermissionsAsync.mockResolvedValue({
      status: 'granted',
      granted: true,
      canAskAgain: true,
      expires: 'never',
    } as any);
    mockNotifications.requestPermissionsAsync.mockResolvedValue({
      status: 'granted',
      granted: true,
      canAskAgain: true,
      expires: 'never',
    } as any);
  });

  it('should initialize with default values', () => {
    const mockRef = createMockMapRef();
    const { result } = renderHook(() => useLocation(mockRef), { wrapper });

    expect(result.current.currentLocation).toBeNull();
    expect(result.current.gpsState).toBe('off');
    expect(result.current.trackingState).toBe('off');
    expect(result.current.headingUp).toBe(false);
    expect(result.current.azimuth).toBe(0);
  });

  it('should request location permission', async () => {
    const mockRef = createMockMapRef();
    const { result } = renderHook(() => useLocation(mockRef), { wrapper });

    let permissionStatus;
    await act(async () => {
      permissionStatus = await result.current.confirmLocationPermission();
    });

    expect(mockBackgroundGeolocation.requestPermission).toHaveBeenCalled();
    expect(permissionStatus).toBe('granted');
  });

  it('should toggle GPS state', async () => {
    const mockRef = createMockMapRef();
    const { result } = renderHook(() => useLocation(mockRef), { wrapper });

    await act(async () => {
      await result.current.toggleGPS('show');
    });

    expect(result.current.gpsState).toBe('show');
    // GPS ON時はBackgroundGeolocation.startが呼ばれる（watchPositionは廃止）
    expect(mockBackgroundGeolocation.start).toHaveBeenCalled();
  });

  it('should toggle heading up', async () => {
    const mockMapRef = {
      setCamera: jest.fn(),
      animateCamera: jest.fn(),
    };

    const { result } = renderHook(() => useLocation(mockMapRef as any), { wrapper });

    await act(async () => {
      await result.current.toggleHeadingUp(true);
    });

    expect(result.current.headingUp).toBe(true);
    expect(mockLocation.watchHeadingAsync).toHaveBeenCalled();
  });

  it('should handle permission denied', async () => {
    const alertSpy = AlertAsync as jest.Mock;
    alertSpy.mockResolvedValue(undefined);
    const openSettingsSpy = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    // bggeo 5.8.x は拒否を AuthorizationStatus の数値で reject する（resolve しない）
    mockBackgroundGeolocation.requestPermission.mockRejectedValueOnce(
      BackgroundGeolocation.AuthorizationStatus.Denied
    );

    const mockRef = createMockMapRef();
    const { result } = renderHook(() => useLocation(mockRef), { wrapper });

    let permissionStatus;
    await act(async () => {
      permissionStatus = await result.current.confirmLocationPermission();
    });

    expect(permissionStatus).toBeUndefined();
    expect(alertSpy).toHaveBeenCalledWith(t('hooks.message.permitAccessGPS'));
    expect(openSettingsSpy).toHaveBeenCalled();
    openSettingsSpy.mockRestore();
  });

  it('should open settings when permission is blocked', async () => {
    (AlertAsync as jest.Mock).mockResolvedValue(undefined);
    const openSettingsSpy = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    const mockRef = createMockMapRef();
    const { result } = renderHook(() => useLocation(mockRef), { wrapper });

    mockBackgroundGeolocation.requestPermission.mockRejectedValueOnce(
      BackgroundGeolocation.AuthorizationStatus.Restricted
    );

    let permissionStatus;
    await act(async () => {
      permissionStatus = await result.current.confirmLocationPermission();
    });

    expect(permissionStatus).toBeUndefined();
    expect(AlertAsync).toHaveBeenCalledWith(t('hooks.message.permitAccessGPS'));
    expect(openSettingsSpy).toHaveBeenCalled();
    openSettingsSpy.mockRestore();
  });

  it('数値でない例外は拒否の案内を出さずにログだけ残す', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const openSettingsSpy = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    mockBackgroundGeolocation.requestPermission.mockRejectedValueOnce(new Error('native failure'));
    const { result } = renderHook(() => useLocation(createMockMapRef()), { wrapper });

    let permissionStatus;
    await act(async () => {
      permissionStatus = await result.current.confirmLocationPermission();
    });

    expect(permissionStatus).toBeUndefined();
    expect(AlertAsync).not.toHaveBeenCalled();
    expect(openSettingsSpy).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith('confirmLocationPermission error', expect.any(Error));
    errorSpy.mockRestore();
    openSettingsSpy.mockRestore();
  });

  it('Android: 通知が拒否されたときは通知用の文言で案内し、位置の許可は求めない', async () => {
    const originalOS = Platform.OS;
    Platform.OS = 'android';
    const openSettingsSpy = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    mockNotifications.getPermissionsAsync.mockResolvedValueOnce({ status: 'denied', canAskAgain: false } as any);
    const { result } = renderHook(() => useLocation(createMockMapRef()), { wrapper });

    let permissionStatus;
    await act(async () => {
      permissionStatus = await result.current.confirmLocationPermission();
    });

    expect(permissionStatus).toBeUndefined();
    expect(AlertAsync).toHaveBeenCalledWith(t('hooks.message.permitNotificationForGPS'));
    expect(openSettingsSpy).toHaveBeenCalled();
    expect(mockBackgroundGeolocation.requestPermission).not.toHaveBeenCalled();
    Platform.OS = originalOS;
    openSettingsSpy.mockRestore();
  });

  it('should handle location errors gracefully', () => {
    // Suppress console.error for this test since we're testing error handling
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    // Set up the mock to reject after being called
    mockBackgroundGeolocation.watchPosition.mockRejectedValueOnce(new Error('Location error') as any);

    const mockRef = createMockMapRef();
    const { result } = renderHook(() => useLocation(mockRef), { wrapper });

    // The important thing is that the hook initializes without crashing
    expect(result.current.gpsState).toBe('off');
    expect(result.current.toggleGPS).toBeDefined();

    // Clean up
    consoleErrorSpy.mockRestore();
  });

  describe('Web版GeolocateControl同期', () => {
    it('updateLocationFromWebGeolocateで現在地が設定されgpsStateがshowになる', () => {
      const replaced = jest.replaceProperty(Platform, 'OS', 'web');
      const mockRef = createMockMapRef();
      const { result } = renderHook(() => useLocation(mockRef), { wrapper });

      act(() => {
        result.current.updateLocationFromWebGeolocate({ latitude: 35.0, longitude: 135.0, accuracy: 10 });
      });

      expect(result.current.currentLocation).toEqual({ latitude: 35.0, longitude: 135.0, accuracy: 10 });
      expect(result.current.gpsState).toBe('show');
      expect(result.current.isLocationStale).toBe(false);
      replaced.restore();
    });

    it('endWebGeolocateでgpsStateがoffに戻り現在地がクリアされる', () => {
      const replaced = jest.replaceProperty(Platform, 'OS', 'web');
      const mockRef = createMockMapRef();
      const { result } = renderHook(() => useLocation(mockRef), { wrapper });

      act(() => {
        result.current.updateLocationFromWebGeolocate({ latitude: 35.0, longitude: 135.0 });
      });
      act(() => {
        result.current.endWebGeolocate();
      });

      expect(result.current.currentLocation).toBeNull();
      expect(result.current.gpsState).toBe('off');
      replaced.restore();
    });

    it('Web以外のプラットフォームでは何もしない', () => {
      const mockRef = createMockMapRef();
      const { result } = renderHook(() => useLocation(mockRef), { wrapper });

      act(() => {
        result.current.updateLocationFromWebGeolocate({ latitude: 35.0, longitude: 135.0 });
      });

      expect(result.current.currentLocation).toBeNull();
      expect(result.current.gpsState).toBe('off');
    });
  });
});

describe('shouldEmitAzimuth', () => {
  const THROTTLE = 200;
  const MIN_DELTA = 1;

  it('初回(prev=null)は十分時間が経っていれば更新する', () => {
    expect(shouldEmitAzimuth(null, 90, 1000, THROTTLE, MIN_DELTA)).toBe(true);
  });

  it('初回でもthrottle未満の間隔ではスキップする', () => {
    expect(shouldEmitAzimuth(null, 90, 50, THROTTLE, MIN_DELTA)).toBe(false);
  });

  it('throttle間隔未満ではスキップする（頻度制限）', () => {
    expect(shouldEmitAzimuth(10, 90, 50, THROTTLE, MIN_DELTA)).toBe(false);
  });

  it('角度差がしきい値未満ならスキップする', () => {
    expect(shouldEmitAzimuth(10, 10.5, 300, THROTTLE, MIN_DELTA)).toBe(false);
  });

  it('角度差がしきい値以上なら更新する', () => {
    expect(shouldEmitAzimuth(10, 12, 300, THROTTLE, MIN_DELTA)).toBe(true);
  });

  it('0/360のラップを考慮して角度差を計算する', () => {
    // 359→1 は +2°
    expect(shouldEmitAzimuth(359, 1, 300, THROTTLE, MIN_DELTA)).toBe(true);
    // 359→359.5 は +0.5°（スキップ）
    expect(shouldEmitAzimuth(359, 359.5, 300, THROTTLE, MIN_DELTA)).toBe(false);
    // 0→359 は -1°（更新）
    expect(shouldEmitAzimuth(0, 359, 300, THROTTLE, MIN_DELTA)).toBe(true);
  });
});

describe('angularDeltaDeg', () => {
  it('通常の角度差を返す', () => {
    expect(angularDeltaDeg(10, 30)).toBe(20);
    expect(angularDeltaDeg(30, 10)).toBe(20);
    expect(angularDeltaDeg(90, 90)).toBe(0);
  });

  it('0/360のラップを考慮する', () => {
    expect(angularDeltaDeg(350, 10)).toBe(20);
    expect(angularDeltaDeg(10, 350)).toBe(20);
    expect(angularDeltaDeg(0, 180)).toBe(180);
  });
});

describe('shouldRotateCompassCamera', () => {
  const MIN_INTERVAL = 100;
  const MIN_DELTA = 2;

  it('初回(prev=null)は間隔・角度差に関わらず回転する', () => {
    expect(shouldRotateCompassCamera(null, 90, 0, MIN_INTERVAL, MIN_DELTA)).toBe(true);
  });

  it('最小間隔未満ではスキップする', () => {
    expect(shouldRotateCompassCamera(0, 90, 50, MIN_INTERVAL, MIN_DELTA)).toBe(false);
  });

  it('角度差がしきい値未満ならスキップする', () => {
    expect(shouldRotateCompassCamera(10, 11, 300, MIN_INTERVAL, MIN_DELTA)).toBe(false);
  });

  it('同じ角度（差0）はスキップする', () => {
    // 旧実装の headingDiff > 0 条件では差0が回転扱いになるバグがあった（回帰テスト）
    expect(shouldRotateCompassCamera(90, 90, 300, MIN_INTERVAL, MIN_DELTA)).toBe(false);
  });

  it('0/360のラップを考慮して角度差を計算する', () => {
    // 359→1 は +2°（回転）
    expect(shouldRotateCompassCamera(359, 1, 300, MIN_INTERVAL, MIN_DELTA)).toBe(true);
    // 359→0.5 は +1.5°（スキップ）
    expect(shouldRotateCompassCamera(359, 0.5, 300, MIN_INTERVAL, MIN_DELTA)).toBe(false);
  });
});

describe('バックグラウンド中のUI更新スキップ', () => {
  let store: any;
  let wrapper: any;

  const fireLocation = (callback: (location: any) => void, latitude: number, longitude: number) => {
    callback({
      coords: { latitude, longitude, altitude: 0, accuracy: 5, heading: 0, speed: 1 },
      timestamp: Date.now(),
    });
  };

  beforeEach(() => {
    store = createTestStore();
    wrapper = createWrapper(store);
    jest.clearAllMocks();
    (ConfirmAsync as jest.Mock).mockResolvedValue(false);
    mockBackgroundGeolocation.ready.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.removeListeners.mockResolvedValue(undefined);
    mockBackgroundGeolocation.requestPermission.mockResolvedValue(BackgroundGeolocation.AuthorizationStatus.Always);
    mockBackgroundGeolocation.getCurrentPosition.mockResolvedValue({
      coords: { latitude: 35.0, longitude: 135.0, altitude: 0, accuracy: 10, altitudeAccuracy: 5, heading: 0, speed: 0 },
      timestamp: Date.now(),
    } as any);
    mockBackgroundGeolocation.onLocation.mockReturnValue({ remove: jest.fn() } as any);
    mockLocation.watchHeadingAsync.mockResolvedValue({ remove: jest.fn() });
    mockNotifications.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as any);
    (AppState as any).currentState = 'active';
  });

  afterEach(() => {
    (AppState as any).currentState = 'active';
  });

  it('background中はcurrentLocation更新とカメラ移動をスキップする（MMKV保存は継続）', async () => {
    const { trackLogMMKV } = require('../../utils/mmkvStorage');
    const mockMapRef = { current: { animateCamera: jest.fn() } };
    const { result } = renderHook(() => useLocation(mockMapRef as any), { wrapper });

    await act(async () => {
      await result.current.toggleGPS('follow');
    });

    const onLocationCallback = mockBackgroundGeolocation.onLocation.mock.calls[0][0];
    const locationBefore = result.current.currentLocation;
    mockMapRef.current.animateCamera.mockClear();
    (trackLogMMKV.setCurrentLocation as jest.Mock).mockClear();

    (AppState as any).currentState = 'background';
    act(() => {
      fireLocation(onLocationCallback, 36.5, 136.5);
    });

    // React stateとカメラは更新されない
    expect(result.current.currentLocation).toEqual(locationBefore);
    expect(mockMapRef.current.animateCamera).not.toHaveBeenCalled();
    // MMKVへの現在地保存は継続される（復帰時の同期用）
    expect(trackLogMMKV.setCurrentLocation).toHaveBeenCalledWith(
      expect.objectContaining({ latitude: 36.5, longitude: 136.5 })
    );
  });

  it('active中は従来どおりcurrentLocation更新とfollowカメラ移動を行う', async () => {
    const mockMapRef = { current: { animateCamera: jest.fn() } };
    const { result } = renderHook(() => useLocation(mockMapRef as any), { wrapper });

    await act(async () => {
      await result.current.toggleGPS('follow');
    });

    const onLocationCallback = mockBackgroundGeolocation.onLocation.mock.calls[0][0];
    mockMapRef.current.animateCamera.mockClear();

    act(() => {
      fireLocation(onLocationCallback, 36.5, 136.5);
    });

    expect(result.current.currentLocation).toEqual(expect.objectContaining({ latitude: 36.5, longitude: 136.5 }));
    expect(mockMapRef.current.animateCamera).toHaveBeenCalledWith(
      { center: { latitude: 36.5, longitude: 136.5 } },
      { duration: 5 }
    );
  });

  it('age が大きい古いキャッシュ位置は現在地マーカー・カメラ・MMKV保存に使わない（iOSキャッシュ対策）', async () => {
    const { trackLogMMKV } = require('../../utils/mmkvStorage');
    const mockMapRef = { current: { animateCamera: jest.fn() } };
    const { result } = renderHook(() => useLocation(mockMapRef as any), { wrapper });

    await act(async () => {
      await result.current.toggleGPS('follow');
    });

    const onLocationCallback = mockBackgroundGeolocation.onLocation.mock.calls[0][0];
    const locationBefore = result.current.currentLocation;
    mockMapRef.current.animateCamera.mockClear();
    (trackLogMMKV.setCurrentLocation as jest.Mock).mockClear();

    // age=120000ms（2分前）= STALE_LOCATION_AGE_MS(30s) 超過の古いキャッシュ位置
    act(() => {
      onLocationCallback({
        coords: { latitude: 1.0, longitude: 1.0, altitude: 0, accuracy: 5, heading: 0, speed: 0 },
        timestamp: Date.now() - 120000,
        age: 120000,
      });
    });

    // 現在地・カメラ・MMKVのいずれも古い位置で更新されない
    expect(result.current.currentLocation).toEqual(locationBefore);
    expect(mockMapRef.current.animateCamera).not.toHaveBeenCalled();
    expect(trackLogMMKV.setCurrentLocation).not.toHaveBeenCalled();
  });
});

describe('heading購読のライフサイクル', () => {
  let store: any;
  let wrapper: any;

  beforeEach(() => {
    store = createTestStore();
    wrapper = createWrapper(store);
    jest.clearAllMocks();
    (ConfirmAsync as jest.Mock).mockResolvedValue(false);
    mockBackgroundGeolocation.ready.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.removeListeners.mockResolvedValue(undefined);
    mockBackgroundGeolocation.requestPermission.mockResolvedValue(BackgroundGeolocation.AuthorizationStatus.Always);
    mockBackgroundGeolocation.getCurrentPosition.mockResolvedValue({
      coords: { latitude: 35.0, longitude: 135.0, altitude: 0, accuracy: 10, altitudeAccuracy: 5, heading: 0, speed: 0 },
      timestamp: Date.now(),
    } as any);
    mockBackgroundGeolocation.onLocation.mockReturnValue({ remove: jest.fn() } as any);
    mockNotifications.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as any);
    (AppState as any).currentState = 'active';
  });

  it('コンパスOFF後もGPS ON中は通常のheading購読を復元する', async () => {
    mockLocation.watchHeadingAsync.mockResolvedValue({ remove: jest.fn() });
    const mockMapRef = { current: { animateCamera: jest.fn() } };
    const { result } = renderHook(() => useLocation(mockMapRef as any), { wrapper });

    await act(async () => {
      await result.current.toggleGPS('show');
    });
    const callsAfterGpsOn = mockLocation.watchHeadingAsync.mock.calls.length;
    expect(callsAfterGpsOn).toBeGreaterThanOrEqual(1);

    await act(async () => {
      await result.current.toggleHeadingUp(true);
    });
    expect(mockLocation.watchHeadingAsync.mock.calls.length).toBe(callsAfterGpsOn + 1);

    await act(async () => {
      await result.current.toggleHeadingUp(false);
    });
    // コンパスOFF後に通常購読が復元される（修正前は購読が消えてマーカーの向きが凍結していた）
    expect(mockLocation.watchHeadingAsync.mock.calls.length).toBe(callsAfterGpsOn + 2);
  });

  it('地図がアンマウントされていてもヘディングアップの解除は購読を外す（2D→3D切替直後）', async () => {
    const removeMock = jest.fn();
    let headingCallback: ((pos: { trueHeading: number }) => void) | null = null;
    mockLocation.watchHeadingAsync.mockImplementation(async (cb: any) => {
      headingCallback = cb;
      return { remove: removeMock };
    });
    const animateCamera = jest.fn();
    const mockMapRef: { current: { animateCamera: jest.Mock } | null } = { current: { animateCamera } };
    const { result } = renderHook(() => useLocation(mockMapRef as any), { wrapper });

    await act(async () => {
      await result.current.toggleHeadingUp(true);
    });
    expect(result.current.headingUp).toBe(true);
    removeMock.mockClear();

    // 3Dへ切り替わって2DのMapViewが外れた状態
    mockMapRef.current = null;
    // 解除前に方位が来ても例外にならない
    expect(() => headingCallback?.({ trueHeading: 90 })).not.toThrow();

    await act(async () => {
      await result.current.toggleHeadingUp(false);
    });
    expect(removeMock).toHaveBeenCalled();
    expect(result.current.headingUp).toBe(false);
    expect(animateCamera).not.toHaveBeenCalledWith({ heading: 0 }, expect.anything());
  });

  it('トラッキング停止後もheading購読を維持する（方位盤をGPS OFFでも回すため）', async () => {
    const removeMock = jest.fn();
    mockLocation.watchHeadingAsync.mockResolvedValue({ remove: removeMock });
    const mockMapRef = { current: { animateCamera: jest.fn() } };
    const { result } = renderHook(() => useLocation(mockMapRef as any), { wrapper });

    await act(async () => {
      await result.current.toggleTracking('on');
    });
    removeMock.mockClear();

    await act(async () => {
      await result.current.toggleTracking('off');
    });
    expect(removeMock).not.toHaveBeenCalled();
  });

  it('GPS OFF後もheading購読を維持する（方位盤をGPS OFFでも回すため）', async () => {
    const removeMock = jest.fn();
    mockLocation.watchHeadingAsync.mockResolvedValue({ remove: removeMock });
    const mockMapRef = { current: { animateCamera: jest.fn() } };
    const { result } = renderHook(() => useLocation(mockMapRef as any), { wrapper });

    await act(async () => {
      await result.current.toggleGPS('show');
    });
    removeMock.mockClear();

    await act(async () => {
      await result.current.toggleGPS('off');
    });
    expect(removeMock).not.toHaveBeenCalled();
  });

  it('位置権限が許可済みならGPS OFFの起動時でもheading購読を開始する（プロンプトなし）', async () => {
    mockLocation.getForegroundPermissionsAsync.mockResolvedValue({ granted: true } as any);
    mockLocation.watchHeadingAsync.mockResolvedValue({ remove: jest.fn() } as any);
    const mockMapRef = { current: { animateCamera: jest.fn() } };
    renderHook(() => useLocation(mockMapRef as any), { wrapper });

    await act(async () => {});

    expect(mockLocation.watchHeadingAsync).toHaveBeenCalled();
    expect(mockBackgroundGeolocation.requestPermission).not.toHaveBeenCalled();
  });

  it('位置権限が未許可なら起動時にheading購読せず権限プロンプトも出さない', async () => {
    mockLocation.getForegroundPermissionsAsync.mockResolvedValue({ granted: false } as any);
    const mockMapRef = { current: { animateCamera: jest.fn() } };
    renderHook(() => useLocation(mockMapRef as any), { wrapper });

    await act(async () => {});

    expect(mockLocation.watchHeadingAsync).not.toHaveBeenCalled();
    expect(mockBackgroundGeolocation.requestPermission).not.toHaveBeenCalled();
  });

  it('位置権限が未許可で方位を購読できないのは想定内なので、errorではなくwarnを一度だけ出す', async () => {
    mockLocation.getForegroundPermissionsAsync.mockResolvedValue({ granted: false } as any);
    mockLocation.watchHeadingAsync.mockRejectedValue(new Error('Location permission is required to do this operation'));
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const mockMapRef = { current: { animateCamera: jest.fn() } };
      const { result } = renderHook(() => useLocation(mockMapRef as any), { wrapper });
      for (let i = 0; i < 2; i++) {
        await act(async () => {
          await result.current.toggleGPS('show');
        });
        await act(async () => {
          await result.current.toggleGPS('off');
        });
      }
      expect(mockLocation.watchHeadingAsync.mock.calls.length).toBeGreaterThanOrEqual(2);
      const headingErrors = errorSpy.mock.calls.filter((c) => String(c[0]).includes('heading subscriber'));
      expect(headingErrors).toHaveLength(0);
      const headingWarns = warnSpy.mock.calls.filter((c) => String(c[0]).includes('Heading subscriber'));
      expect(headingWarns).toHaveLength(1);
    } finally {
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it('位置権限が許可済みなのに方位を購読できないときは、従来どおりerrorを出す', async () => {
    mockLocation.getForegroundPermissionsAsync.mockResolvedValue({ granted: true } as any);
    mockLocation.watchHeadingAsync.mockRejectedValue(new Error('Heading unavailable'));
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const mockMapRef = { current: { animateCamera: jest.fn() } };
      renderHook(() => useLocation(mockMapRef as any), { wrapper });
      await act(async () => {});
      const headingErrors = errorSpy.mock.calls.filter((c) => String(c[0]).includes('Failed to start heading subscriber'));
      expect(headingErrors.length).toBeGreaterThanOrEqual(1);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('トラッキング開始後の状態変化でonLocation/heading購読が破棄されない（初期化effect再実行の回帰）', async () => {
    // 旧実装では初期化effectの依存配列にtrackingState等が含まれており、
    // 依存変化時のクリーンアップで購読が破棄され、再購読されないまま位置・方位の更新が止まることがあった
    const headingRemove = jest.fn();
    mockLocation.watchHeadingAsync.mockResolvedValue({ remove: headingRemove });
    const locationRemove = jest.fn();
    mockBackgroundGeolocation.onLocation.mockReturnValue({ remove: locationRemove });
    const mockMapRef = { current: { animateCamera: jest.fn() } };
    const { result } = renderHook(() => useLocation(mockMapRef as any), { wrapper });

    await act(async () => {
      await result.current.toggleGPS('follow');
    });
    await act(async () => {
      await result.current.toggleTracking('on');
    });

    // trackingStateの変化（再レンダリング）後も購読は維持される
    expect(locationRemove).not.toHaveBeenCalled();
    expect(headingRemove).not.toHaveBeenCalled();

    // 位置イベントが引き続き反映される
    const onLocationCallback = mockBackgroundGeolocation.onLocation.mock.calls[0][0];
    act(() => {
      onLocationCallback({
        coords: { latitude: 36.1, longitude: 136.1, altitude: 0, accuracy: 5, heading: 0, speed: 1 },
        timestamp: Date.now(),
      });
    });
    expect(result.current.currentLocation).toEqual(expect.objectContaining({ latitude: 36.1, longitude: 136.1 }));
  });
});

describe('コンパスモードのカメラ・方位同期', () => {
  let store: any;
  let wrapper: any;
  let dateNowSpy: jest.SpyInstance;
  let now: number;

  beforeEach(() => {
    store = createTestStore();
    wrapper = createWrapper(store);
    jest.clearAllMocks();
    (ConfirmAsync as jest.Mock).mockResolvedValue(false);
    mockBackgroundGeolocation.ready.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.removeListeners.mockResolvedValue(undefined);
    mockBackgroundGeolocation.requestPermission.mockResolvedValue(BackgroundGeolocation.AuthorizationStatus.Always);
    mockNotifications.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as any);
    (AppState as any).currentState = 'active';
    now = 1_000_000;
    dateNowSpy = jest.spyOn(Date, 'now').mockImplementation(() => now);
  });

  afterEach(() => {
    dateNowSpy.mockRestore();
  });

  // headingUpのwatchHeadingAsyncコールバックを捕捉してフックをセットアップする
  const setupCompassMode = async () => {
    let headingCb: ((pos: any) => void) | undefined;
    mockLocation.watchHeadingAsync.mockImplementation((async (cb: any) => {
      headingCb = cb;
      return { remove: jest.fn() };
    }) as any);
    const animateCamera = jest.fn();
    const mockMapRef = { current: { animateCamera } };
    const { result } = renderHook(() => useLocation(mockMapRef as any), { wrapper });
    await act(async () => {
      await result.current.toggleHeadingUp(true);
    });
    return { result, animateCamera, fireHeading: (h: number) => act(() => headingCb!({ trueHeading: h })) };
  };

  it('初回コールバックでカメラが回転しazimuthが即座に同値になる', async () => {
    const { result, animateCamera, fireHeading } = await setupCompassMode();

    fireHeading(45);

    expect(animateCamera).toHaveBeenCalledWith({ heading: 45 }, { duration: 200 });
    expect(result.current.azimuth).toBe(45);
  });

  it('カメラ回転をスキップする間はazimuthも更新しない（静止時の方角線の揺れ防止）', async () => {
    const { result, animateCamera, fireHeading } = await setupCompassMode();

    fireHeading(45);
    expect(result.current.azimuth).toBe(45);

    // 250ms経過・1.5°変化: 旧実装ではpushAzimuth(1°/200ms)は通過するがカメラ(2°)は
    // 回転せず、azimuthだけ46.5になって方角線がカメラとズレていた
    now += 250;
    fireHeading(46.5);

    expect(animateCamera).toHaveBeenCalledTimes(1);
    expect(result.current.azimuth).toBe(45);
  });

  it('カメラ回転時はazimuth間引き(200ms)を待たずに即時同期する', async () => {
    const { result, animateCamera, fireHeading } = await setupCompassMode();

    fireHeading(45);

    // 120ms経過・15°変化: カメラは回転する(100ms/2°通過)。旧実装ではpushAzimuthの
    // 200ms間引きに引っかかりazimuthが45のまま取り残されていた
    now += 120;
    fireHeading(60);

    expect(animateCamera).toHaveBeenCalledTimes(2);
    expect(animateCamera).toHaveBeenLastCalledWith({ heading: 60 }, { duration: 200 });
    expect(result.current.azimuth).toBe(60);
  });

  it('trueHeadingが負(iOS不正値)のときはカメラもazimuthも不変', async () => {
    const { result, animateCamera, fireHeading } = await setupCompassMode();

    fireHeading(45);
    now += 250;
    fireHeading(-1);

    expect(animateCamera).toHaveBeenCalledTimes(1);
    expect(result.current.azimuth).toBe(45);
  });
});

describe('GPS OFF時の通知残留対策', () => {
  let store: any;
  let wrapper: any;
  const originalPlatformOS = Platform.OS;
  // 連鎖するawait（ensureBackgroundGeolocation内の複数のネイティブ呼び出し等）を全て消化する
  const flushPromises = () => new Promise((resolve) => setImmediate(resolve));

  beforeEach(() => {
    store = createTestStore();
    wrapper = createWrapper(store);
    jest.clearAllMocks();
    (ConfirmAsync as jest.Mock).mockResolvedValue(false);
    mockBackgroundGeolocation.ready.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.removeListeners.mockResolvedValue(undefined);
    mockBackgroundGeolocation.requestPermission.mockResolvedValue(BackgroundGeolocation.AuthorizationStatus.Always);
    mockBackgroundGeolocation.getCurrentPosition.mockResolvedValue({
      coords: { latitude: 35.0, longitude: 135.0, altitude: 0, accuracy: 10, altitudeAccuracy: 5, heading: 0, speed: 0 },
      timestamp: Date.now(),
    } as any);
    // clearAllMocksはmockImplementationを消さないため、保留Promiseを仕掛けるテストの後始末として明示的に戻す
    mockBackgroundGeolocation.start.mockResolvedValue(undefined);
    mockBackgroundGeolocation.stop.mockResolvedValue(undefined);
    mockBackgroundGeolocation.setConfig.mockResolvedValue(undefined);
    mockBackgroundGeolocation.changePace.mockResolvedValue(undefined);
    mockBackgroundGeolocation.onLocation.mockReturnValue({ remove: jest.fn() } as any);
    mockLocation.watchHeadingAsync.mockResolvedValue({ remove: jest.fn() });
    mockNotifications.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as any);
    (AppState as any).currentState = 'active';
    const { trackLogMMKV } = require('../../utils/mmkvStorage');
    (trackLogMMKV.getGpsState as jest.Mock).mockReturnValue('off');
    (trackLogMMKV.getTrackingState as jest.Mock).mockReturnValue('off');
    (trackLogMMKV.getCurrentLocation as jest.Mock).mockReturnValue(null);
  });

  afterEach(() => {
    Platform.OS = originalPlatformOS;
    (AppState as any).currentState = 'active';
  });

  it('follow切替のmoveCurrentPosition中にOFFにすると保留中のstartが実行されない', async () => {
    const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper });
    // init effectの完了を待ってから保留Promiseを仕掛ける（initとtoggleの混線防止）
    await act(async () => {
      await flushPromises();
    });
    let resolvePosition!: (v: any) => void;
    mockBackgroundGeolocation.getCurrentPosition.mockImplementation(
      () => new Promise((resolve) => { resolvePosition = resolve; })
    );

    let followPromise!: Promise<void>;
    await act(async () => {
      followPromise = result.current.toggleGPS('follow'); // getCurrentPositionで保留
      await flushPromises();
    });
    await act(async () => {
      await result.current.toggleGPS('off');
    });
    mockBackgroundGeolocation.start.mockClear();

    await act(async () => {
      resolvePosition({
        coords: { latitude: 35.0, longitude: 135.0, altitude: 0, accuracy: 10, heading: 0, speed: 0 },
        timestamp: Date.now(),
      });
      await followPromise;
    });

    expect(mockBackgroundGeolocation.start).not.toHaveBeenCalled();
    expect(result.current.gpsState).toBe('off');
  });

  it('start()保留中にOFFを発行しても、最終的にstopに収束する（stopはstartより後）', async () => {
    const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper });
    // init effectの完了を待ってから保留Promiseを仕掛ける（initとtoggleの混線防止）
    await act(async () => {
      await flushPromises();
    });
    let resolveStart!: () => void;
    mockBackgroundGeolocation.start.mockImplementation(() => new Promise<void>((resolve) => { resolveStart = resolve; }));

    let showPromise!: Promise<void>;
    let offPromise!: Promise<void>;
    await act(async () => {
      showPromise = result.current.toggleGPS('show'); // start()で保留
      await flushPromises();
      // OFFはawaitしない（直列化キューでstart完了待ちの後ろに積まれるため、awaitするとデッドロック）
      offPromise = result.current.toggleGPS('off');
      await flushPromises();
    });
    mockBackgroundGeolocation.stop.mockClear();

    await act(async () => {
      resolveStart();
      await showPromise;
      await offPromise;
    });

    // 最後の意図=OFFに収束: stopが呼ばれ、かつstartより後に実行される
    expect(mockBackgroundGeolocation.stop).toHaveBeenCalled();
    expect(mockBackgroundGeolocation.stop.mock.invocationCallOrder[0]).toBeGreaterThan(
      mockBackgroundGeolocation.start.mock.invocationCallOrder[0]
    );
    expect(result.current.gpsState).toBe('off');
  });

  it('OFF時はgetStateのenabledに関わらずstopを呼ぶ（enabled乖離対策）', async () => {
    const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper });
    await act(async () => {
      await flushPromises();
    });

    await act(async () => {
      await result.current.toggleGPS('show');
    });
    // ネイティブ実体は動いているがenabled:falseと報告される乖離を再現
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.stop.mockClear();

    await act(async () => {
      await result.current.toggleGPS('off');
    });

    expect(mockBackgroundGeolocation.stop).toHaveBeenCalled();
  });

  it('Android: 保存状態がGPS OFF・非トラッキングでサービス稼働中なら初期化時にstopする', async () => {
    Platform.OS = 'android';
    mockBackgroundGeolocation.ready.mockResolvedValue({ enabled: true } as any);
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: true } as any);

    renderHook(() => useLocation(createMockMapRef() as any), { wrapper });
    await act(async () => {
      await flushPromises();
    });

    expect(mockBackgroundGeolocation.stop).toHaveBeenCalled();
    expect(mockBackgroundGeolocation.changePace).not.toHaveBeenCalled();
  });

  it('Android: 保存状態がGPS ONでサービス稼働中ならstopせずchangePaceで継続する（kill後復元の回帰）', async () => {
    Platform.OS = 'android';
    const { trackLogMMKV } = require('../../utils/mmkvStorage');
    (trackLogMMKV.getGpsState as jest.Mock).mockReturnValue('follow');
    mockBackgroundGeolocation.ready.mockResolvedValue({ enabled: true } as any);
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: true } as any);

    const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper });
    await act(async () => {
      await flushPromises();
    });

    expect(mockBackgroundGeolocation.stop).not.toHaveBeenCalled();
    expect(mockBackgroundGeolocation.changePace).toHaveBeenCalledWith(true);
    expect(result.current.gpsState).toBe('follow');
  });

  it('Android: トラッキング中でサービス稼働中ならstopせずchangePaceで継続する（kill後復元の回帰）', async () => {
    Platform.OS = 'android';
    const { trackLogMMKV } = require('../../utils/mmkvStorage');
    (trackLogMMKV.getTrackingState as jest.Mock).mockReturnValue('on');
    mockBackgroundGeolocation.ready.mockResolvedValue({ enabled: true } as any);
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: true } as any);

    const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper });
    await act(async () => {
      await flushPromises();
    });

    expect(mockBackgroundGeolocation.stop).not.toHaveBeenCalled();
    expect(mockBackgroundGeolocation.changePace).toHaveBeenCalledWith(true);
    expect(result.current.trackingState).toBe('on');
  });

  it('Android: フォアグラウンド復帰時、GPS OFFなのにサービス稼働中なら停止する（自己修復）', async () => {
    Platform.OS = 'android';
    const addEventListenerSpy = jest.spyOn(AppState, 'addEventListener');
    (AppState as any).currentState = 'background';

    renderHook(() => useLocation(createMockMapRef() as any), { wrapper });
    await act(async () => {
      await flushPromises();
    });

    // サービスだけが稼働している乖離を再現
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: true } as any);
    mockBackgroundGeolocation.stop.mockClear();

    const handler = addEventListenerSpy.mock.calls.find(([type]) => type === 'change')?.[1] as (
      state: string
    ) => Promise<void>;
    await act(async () => {
      await handler('active');
    });

    expect(mockBackgroundGeolocation.stop).toHaveBeenCalled();
    addEventListenerSpy.mockRestore();
  });

  it('Android: フォアグラウンド復帰時、GPS ON中は停止しない', async () => {
    Platform.OS = 'android';
    const addEventListenerSpy = jest.spyOn(AppState, 'addEventListener');

    const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper });
    await act(async () => {
      await result.current.toggleGPS('follow');
    });

    (AppState as any).currentState = 'background';
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: true } as any);
    mockBackgroundGeolocation.stop.mockClear();

    const handler = addEventListenerSpy.mock.calls.find(([type]) => type === 'change')?.[1] as (
      state: string
    ) => Promise<void>;
    await act(async () => {
      // 一度backgroundへ遷移させてからactiveへ復帰
      await handler('background');
      (AppState as any).currentState = 'active';
      await handler('active');
    });

    expect(mockBackgroundGeolocation.stop).not.toHaveBeenCalled();
    addEventListenerSpy.mockRestore();
  });

  it('レースA: OFFのstop処理中にONを発行しても最終的にサービスが起動する', async () => {
    const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper });
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      await result.current.toggleGPS('show');
    });

    // OFFのstopを保留Promise化（処理中のstopを再現）
    let resolveStop!: () => void;
    mockBackgroundGeolocation.stop.mockImplementation(() => new Promise<void>((resolve) => { resolveStop = resolve; }));
    mockBackgroundGeolocation.start.mockClear();
    mockBackgroundGeolocation.changePace.mockClear();

    let offPromise!: Promise<void>;
    let onPromise!: Promise<void>;
    await act(async () => {
      offPromise = result.current.toggleGPS('off'); // stopで保留
      await flushPromises();
      onPromise = result.current.toggleGPS('show'); // 直列化キューに積まれる
      await flushPromises();
    });
    // stopが保留中の間、後続ONのstartは実行されない（直列化）
    expect(mockBackgroundGeolocation.start).not.toHaveBeenCalled();

    await act(async () => {
      resolveStop();
      await offPromise;
      await onPromise;
    });

    // 最終意図=ONに収束: startがstopより後に実行され、サービスは起動状態で終わる
    expect(mockBackgroundGeolocation.start).toHaveBeenCalled();
    expect(mockBackgroundGeolocation.start.mock.invocationCallOrder[0]).toBeGreaterThan(
      mockBackgroundGeolocation.stop.mock.invocationCallOrder[0]
    );
    expect(mockBackgroundGeolocation.changePace).toHaveBeenCalledWith(true);
    // start後にstopは呼ばれていない
    const lastStopOrder = mockBackgroundGeolocation.stop.mock.invocationCallOrder.at(-1) ?? 0;
    const lastStartOrder = mockBackgroundGeolocation.start.mock.invocationCallOrder.at(-1) ?? 0;
    expect(lastStartOrder).toBeGreaterThan(lastStopOrder);
    expect(result.current.gpsState).toBe('show');
  });

  it('レースB: 復帰時reconcileがサービス稼働を検知した直後にONにしても停止されない', async () => {
    Platform.OS = 'android';
    const addEventListenerSpy = jest.spyOn(AppState, 'addEventListener');
    (AppState as any).currentState = 'background';

    const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper });
    await act(async () => {
      await flushPromises();
    });

    // reconcileの事前フィルタgetStateだけが「サービス稼働中」を観測する状況を再現
    mockBackgroundGeolocation.getState.mockResolvedValueOnce({ enabled: true } as any);
    mockBackgroundGeolocation.stop.mockClear();
    mockBackgroundGeolocation.start.mockClear();

    const handler = addEventListenerSpy.mock.calls.find(([type]) => type === 'change')?.[1] as (
      state: string
    ) => Promise<void>;
    let handlerPromise!: Promise<void>;
    let onPromise!: Promise<void>;
    await act(async () => {
      handlerPromise = handler('active'); // reconcileが動き出す
      // その直後にユーザーがGPS ON（意図refは同期で'show'になる）
      onPromise = result.current.toggleGPS('show');
      await handlerPromise;
      await onPromise;
    });

    // reconcileのsyncは実行時に最新意図(ON)を読むため停止せず、サービスは起動される
    expect(mockBackgroundGeolocation.stop).not.toHaveBeenCalled();
    expect(mockBackgroundGeolocation.start).toHaveBeenCalled();
    addEventListenerSpy.mockRestore();
  });

  it('ON/OFF連打は最終意図（OFF）に収束する', async () => {
    const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper });
    await act(async () => {
      await flushPromises();
    });
    mockBackgroundGeolocation.start.mockClear();
    mockBackgroundGeolocation.stop.mockClear();

    await act(async () => {
      const p1 = result.current.toggleGPS('show');
      const p2 = result.current.toggleGPS('off');
      const p3 = result.current.toggleGPS('show');
      const p4 = result.current.toggleGPS('off');
      await Promise.all([p1, p2, p3, p4]);
    });

    // 最後のサービス遷移がstop（=通知は残らない）で、UIもOFF
    const lastStartOrder = mockBackgroundGeolocation.start.mock.invocationCallOrder.at(-1) ?? 0;
    const lastStopOrder = mockBackgroundGeolocation.stop.mock.invocationCallOrder.at(-1) ?? 0;
    expect(lastStopOrder).toBeGreaterThan(lastStartOrder);
    expect(result.current.gpsState).toBe('off');
  });

  it('start()が失敗しても直列化キューは継続し、後続のstopが実行される', async () => {
    const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper });
    await act(async () => {
      await flushPromises();
    });
    mockBackgroundGeolocation.start.mockRejectedValueOnce(new Error('start failed'));

    await act(async () => {
      await result.current.toggleGPS('show').catch(() => {
        // startの失敗はtoggleGPSの呼び出し元へ伝播する（ここでは無視）
      });
    });
    mockBackgroundGeolocation.stop.mockClear();

    await act(async () => {
      await result.current.toggleGPS('off');
    });

    expect(mockBackgroundGeolocation.stop).toHaveBeenCalled();
  });

  it('Android: フォアグラウンド復帰時、トラッキング中は停止しない', async () => {
    Platform.OS = 'android';
    const addEventListenerSpy = jest.spyOn(AppState, 'addEventListener');

    const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper });
    await act(async () => {
      await result.current.toggleGPS('follow');
      await result.current.toggleTracking('on');
    });

    (AppState as any).currentState = 'background';
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: true } as any);
    mockBackgroundGeolocation.stop.mockClear();

    const handler = addEventListenerSpy.mock.calls.find(([type]) => type === 'change')?.[1] as (
      state: string
    ) => Promise<void>;
    await act(async () => {
      await handler('background');
      (AppState as any).currentState = 'active';
      await handler('active');
    });

    expect(mockBackgroundGeolocation.stop).not.toHaveBeenCalled();
    addEventListenerSpy.mockRestore();
  });
});

describe('通知テキストの整合', () => {
  let store: any;
  let wrapper: any;
  const originalPlatformOS = Platform.OS;
  const flushPromises = () => new Promise((resolve) => setImmediate(resolve));
  const { t } = require('../../i18n/config');
  const GPS_TEXT = t('hooks.notification.gpsOn');
  const TRACKING_TEXT = t('hooks.notification.inTracking');

  // notification付きのsetConfig呼び出しからtextを抽出
  const setConfigNotificationTexts = () =>
    mockBackgroundGeolocation.setConfig.mock.calls
      .map(([cfg]: any[]) => cfg?.notification?.text)
      .filter((text: any) => text !== undefined);

  beforeEach(() => {
    store = createTestStore();
    wrapper = createWrapper(store);
    jest.clearAllMocks();
    (ConfirmAsync as jest.Mock).mockResolvedValue(false);
    mockBackgroundGeolocation.ready.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.removeListeners.mockResolvedValue(undefined);
    mockBackgroundGeolocation.requestPermission.mockResolvedValue(BackgroundGeolocation.AuthorizationStatus.Always);
    mockBackgroundGeolocation.getCurrentPosition.mockResolvedValue({
      coords: { latitude: 35.0, longitude: 135.0, altitude: 0, accuracy: 10, altitudeAccuracy: 5, heading: 0, speed: 0 },
      timestamp: Date.now(),
    } as any);
    mockBackgroundGeolocation.start.mockResolvedValue(undefined);
    mockBackgroundGeolocation.stop.mockResolvedValue(undefined);
    mockBackgroundGeolocation.setConfig.mockResolvedValue(undefined);
    mockBackgroundGeolocation.changePace.mockResolvedValue(undefined);
    mockBackgroundGeolocation.onLocation.mockReturnValue({ remove: jest.fn() } as any);
    mockLocation.watchHeadingAsync.mockResolvedValue({ remove: jest.fn() });
    mockNotifications.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as any);
    (AppState as any).currentState = 'active';
    const { trackLogMMKV } = require('../../utils/mmkvStorage');
    (trackLogMMKV.getGpsState as jest.Mock).mockReturnValue('off');
    (trackLogMMKV.getTrackingState as jest.Mock).mockReturnValue('off');
    (trackLogMMKV.getCurrentLocation as jest.Mock).mockReturnValue(null);
  });

  afterEach(() => {
    Platform.OS = originalPlatformOS;
  });

  it('GPSのみONではready既定もsetConfigもGPS用テキストになる', async () => {
    const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper });
    await act(async () => {
      await flushPromises();
    });

    await act(async () => {
      await result.current.toggleGPS('show');
    });

    // ready既定のnotificationテキストがGPS用（トラッキング用が既定だと、
    // 設定なしstartやプラグイン停止中のgetCurrentPositionで誤表示される）
    const readyConfig = mockBackgroundGeolocation.ready.mock.calls.at(-1)[0];
    expect(readyConfig.notification.text).toBe(GPS_TEXT);
    // start前のsetConfigもGPS用テキスト
    expect(setConfigNotificationTexts()).toContain(GPS_TEXT);
    expect(setConfigNotificationTexts()).not.toContain(TRACKING_TEXT);
    expect(mockBackgroundGeolocation.start).toHaveBeenCalled();
  });

  it('Android: GPSのみON復元時はstart()前にGPS用テキストをsetConfigする', async () => {
    Platform.OS = 'android';
    const { trackLogMMKV } = require('../../utils/mmkvStorage');
    (trackLogMMKV.getGpsState as jest.Mock).mockReturnValue('follow');
    // サービス停止状態からの復元（enabled: false）

    renderHook(() => useLocation(createMockMapRef() as any), { wrapper });
    await act(async () => {
      await flushPromises();
    });

    expect(mockBackgroundGeolocation.start).toHaveBeenCalled();
    expect(setConfigNotificationTexts()).toContain(GPS_TEXT);
    expect(setConfigNotificationTexts()).not.toContain(TRACKING_TEXT);

    // setConfig（notification付き）がstartより前に呼ばれていること
    const setConfigOrder = mockBackgroundGeolocation.setConfig.mock.invocationCallOrder[
      mockBackgroundGeolocation.setConfig.mock.calls.findIndex(([cfg]: any[]) => cfg?.notification)
    ];
    const startOrder = mockBackgroundGeolocation.start.mock.invocationCallOrder[0];
    expect(setConfigOrder).toBeLessThan(startOrder);
  });

  it('Android: トラッキング復元時（サービス停止）はstart()前にトラッキング用テキストをsetConfigする', async () => {
    Platform.OS = 'android';
    const { trackLogMMKV } = require('../../utils/mmkvStorage');
    (trackLogMMKV.getTrackingState as jest.Mock).mockReturnValue('on');
    // サービス停止状態からの復元（enabled: false）

    renderHook(() => useLocation(createMockMapRef() as any), { wrapper });
    await act(async () => {
      await flushPromises();
    });

    expect(mockBackgroundGeolocation.start).toHaveBeenCalled();
    expect(setConfigNotificationTexts()).toContain(TRACKING_TEXT);

    const setConfigOrder = mockBackgroundGeolocation.setConfig.mock.invocationCallOrder[
      mockBackgroundGeolocation.setConfig.mock.calls.findIndex(([cfg]: any[]) => cfg?.notification)
    ];
    const startOrder = mockBackgroundGeolocation.start.mock.invocationCallOrder[0];
    expect(setConfigOrder).toBeLessThan(startOrder);
  });

  it('トラッキング開始時はトラッキング用テキストをsetConfigする（既存挙動の回帰）', async () => {
    const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper });
    await act(async () => {
      await flushPromises();
    });

    await act(async () => {
      await result.current.toggleTracking('on');
    });

    expect(setConfigNotificationTexts()).toContain(TRACKING_TEXT);
  });
});

describe('GPSオン直後のキャッシュ位置表示', () => {
  let store: any;
  let wrapper: any;
  const flushPromises = () => new Promise((resolve) => setImmediate(resolve));

  // 1時間前の古いキャッシュ位置
  const staleCached = {
    latitude: 34.5,
    longitude: 134.5,
    accuracy: 8,
    timestamp: Date.now() - 3600_000,
  };

  beforeEach(() => {
    store = createTestStore();
    wrapper = createWrapper(store);
    jest.clearAllMocks();
    (ConfirmAsync as jest.Mock).mockResolvedValue(false);
    mockBackgroundGeolocation.ready.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.removeListeners.mockResolvedValue(undefined);
    mockBackgroundGeolocation.requestPermission.mockResolvedValue(BackgroundGeolocation.AuthorizationStatus.Always);
    mockBackgroundGeolocation.getCurrentPosition.mockResolvedValue({
      coords: { latitude: 35.0, longitude: 135.0, altitude: 0, accuracy: 10, altitudeAccuracy: 5, heading: 0, speed: 0 },
      timestamp: Date.now(),
    } as any);
    // clearAllMocksはmockImplementationを消さないため、保留Promiseを仕掛けるテストの後始末として明示的に戻す
    mockBackgroundGeolocation.start.mockResolvedValue(undefined);
    mockBackgroundGeolocation.stop.mockResolvedValue(undefined);
    mockBackgroundGeolocation.setConfig.mockResolvedValue(undefined);
    mockBackgroundGeolocation.changePace.mockResolvedValue(undefined);
    mockBackgroundGeolocation.onLocation.mockReturnValue({ remove: jest.fn() } as any);
    mockLocation.watchHeadingAsync.mockResolvedValue({ remove: jest.fn() });
    mockNotifications.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as any);
    (AppState as any).currentState = 'active';
    const { trackLogMMKV } = require('../../utils/mmkvStorage');
    (trackLogMMKV.getGpsState as jest.Mock).mockReturnValue('off');
    (trackLogMMKV.getTrackingState as jest.Mock).mockReturnValue('off');
    (trackLogMMKV.getCurrentLocation as jest.Mock).mockReturnValue(null);
  });

  // renderHookしてinit effect完了まで待つ共通処理
  const renderAndInit = async () => {
    const mockMapRef = { current: { animateCamera: jest.fn() } };
    const rendered = renderHook(() => useLocation(mockMapRef as any), { wrapper });
    await act(async () => {
      await flushPromises();
    });
    return { ...rendered, mockMapRef };
  };

  it('古いキャッシュがあれば、GPS ON直後に即座にstaleマーカー表示とカメラ移動が行われる', async () => {
    const { trackLogMMKV } = require('../../utils/mmkvStorage');
    const { result, mockMapRef } = await renderAndInit();

    // 衛星捕捉に時間がかかる状況を再現（getCurrentPositionが解決しない）
    mockBackgroundGeolocation.getCurrentPosition.mockImplementation(() => new Promise(() => {}));
    (trackLogMMKV.getCurrentLocation as jest.Mock).mockReturnValue(staleCached);

    await act(async () => {
      result.current.toggleGPS('follow');
      await flushPromises();
    });

    // getCurrentPosition未解決でも、キャッシュ位置がstaleとして即表示される
    expect(result.current.currentLocation).toEqual(expect.objectContaining({ latitude: 34.5, longitude: 134.5 }));
    expect(result.current.isLocationStale).toBe(true);
    expect(mockMapRef.current.animateCamera).toHaveBeenCalledWith(
      { center: { latitude: 34.5, longitude: 134.5 } },
      { duration: 5 }
    );
    // 古いキャッシュのときはfreshなfixを狙ってワンショット取得が実行される
    expect(mockBackgroundGeolocation.getCurrentPosition).toHaveBeenCalled();
  });

  it('show→followの切替では即カメラ移動し、freshキャッシュがあればワンショット取得を省略する', async () => {
    const { trackLogMMKV } = require('../../utils/mmkvStorage');
    const { result, mockMapRef } = await renderAndInit();

    // GPS稼働中はonLocationがキャッシュを毎点更新している状態を再現（freshキャッシュ）
    (trackLogMMKV.getCurrentLocation as jest.Mock).mockReturnValue({
      latitude: 35.3,
      longitude: 135.3,
      accuracy: 5,
      timestamp: Date.now() - 3000,
    });

    await act(async () => {
      await result.current.toggleGPS('show');
    });
    mockBackgroundGeolocation.getCurrentPosition.mockClear();
    mockMapRef.current.animateCamera.mockClear();

    await act(async () => {
      await result.current.toggleGPS('follow');
    });

    // 即座にキャッシュ座標へカメラ移動し、冗長なワンショット取得（数秒かかる）は行わない
    expect(mockMapRef.current.animateCamera).toHaveBeenCalledWith(
      { center: { latitude: 35.3, longitude: 135.3 } },
      { duration: 5 }
    );
    expect(mockBackgroundGeolocation.getCurrentPosition).not.toHaveBeenCalled();
    expect(result.current.isLocationStale).toBe(false);
  });

  it('OFF→follow（freshキャッシュ）でも即カメラ移動しワンショット取得を省略する', async () => {
    const { trackLogMMKV } = require('../../utils/mmkvStorage');
    const { result, mockMapRef } = await renderAndInit();

    (trackLogMMKV.getCurrentLocation as jest.Mock).mockReturnValue({
      latitude: 35.4,
      longitude: 135.4,
      accuracy: 5,
      timestamp: Date.now() - 5000,
    });
    mockBackgroundGeolocation.getCurrentPosition.mockClear();

    await act(async () => {
      await result.current.toggleGPS('follow');
    });

    expect(mockMapRef.current.animateCamera).toHaveBeenCalledWith(
      { center: { latitude: 35.4, longitude: 135.4 } },
      { duration: 5 }
    );
    expect(mockBackgroundGeolocation.getCurrentPosition).not.toHaveBeenCalled();
    expect(result.current.isLocationStale).toBe(false);
  });

  it('キャッシュなしのfollow切替では従来どおりワンショット取得する', async () => {
    const { result } = await renderAndInit();
    // getCurrentLocationはデフォルトでnull
    mockBackgroundGeolocation.getCurrentPosition.mockClear();

    await act(async () => {
      await result.current.toggleGPS('follow');
    });

    expect(mockBackgroundGeolocation.getCurrentPosition).toHaveBeenCalled();
  });

  it('トラッキング開始時もfreshキャッシュがあればワンショット取得を省略する', async () => {
    const { trackLogMMKV } = require('../../utils/mmkvStorage');
    const { result } = await renderAndInit();

    (trackLogMMKV.getCurrentLocation as jest.Mock).mockReturnValue({
      latitude: 35.5,
      longitude: 135.5,
      accuracy: 5,
      timestamp: Date.now() - 2000,
    });
    mockBackgroundGeolocation.getCurrentPosition.mockClear();

    await act(async () => {
      await result.current.toggleGPS('follow');
      await result.current.toggleTracking('on');
    });

    expect(mockBackgroundGeolocation.getCurrentPosition).not.toHaveBeenCalled();
    expect(result.current.currentLocation).toEqual(expect.objectContaining({ latitude: 35.5, longitude: 135.5 }));
  });

  it('fresh位置をonLocationで受信するとstaleが解除されfresh位置に切り替わる', async () => {
    const { trackLogMMKV } = require('../../utils/mmkvStorage');
    const { result } = await renderAndInit();

    mockBackgroundGeolocation.getCurrentPosition.mockImplementation(() => new Promise(() => {}));
    (trackLogMMKV.getCurrentLocation as jest.Mock).mockReturnValue(staleCached);

    await act(async () => {
      result.current.toggleGPS('follow');
      await flushPromises();
    });
    expect(result.current.isLocationStale).toBe(true);

    // fresh位置（age小）を受信
    const onLocationCallback = mockBackgroundGeolocation.onLocation.mock.calls[0][0];
    act(() => {
      onLocationCallback({
        coords: { latitude: 36.0, longitude: 136.0, altitude: 0, accuracy: 5, heading: 0, speed: 1 },
        timestamp: Date.now(),
        age: 100,
      });
    });

    expect(result.current.isLocationStale).toBe(false);
    expect(result.current.currentLocation).toEqual(expect.objectContaining({ latitude: 36.0, longitude: 136.0 }));
  });

  it('getCurrentPositionがfresh解決した場合もstaleが解除される', async () => {
    const { trackLogMMKV } = require('../../utils/mmkvStorage');
    const { result } = await renderAndInit();

    let resolvePosition!: (v: any) => void;
    mockBackgroundGeolocation.getCurrentPosition.mockImplementation(
      () => new Promise((resolve) => { resolvePosition = resolve; })
    );
    (trackLogMMKV.getCurrentLocation as jest.Mock).mockReturnValue(staleCached);

    let followPromise!: Promise<void>;
    await act(async () => {
      followPromise = result.current.toggleGPS('follow');
      await flushPromises();
    });
    expect(result.current.isLocationStale).toBe(true);

    await act(async () => {
      resolvePosition({
        coords: { latitude: 35.5, longitude: 135.5, altitude: 0, accuracy: 10, heading: 0, speed: 0 },
        timestamp: Date.now(),
        age: 500,
      });
      await followPromise;
    });

    expect(result.current.isLocationStale).toBe(false);
    expect(result.current.currentLocation).toEqual(expect.objectContaining({ latitude: 35.5, longitude: 135.5 }));
  });

  it('fresh受信後に遅れて解決したstaleなgetCurrentPositionで巻き戻らない', async () => {
    const { trackLogMMKV } = require('../../utils/mmkvStorage');
    const { result } = await renderAndInit();

    let resolvePosition!: (v: any) => void;
    mockBackgroundGeolocation.getCurrentPosition.mockImplementation(
      () => new Promise((resolve) => { resolvePosition = resolve; })
    );
    (trackLogMMKV.getCurrentLocation as jest.Mock).mockReturnValue(staleCached);

    let followPromise!: Promise<void>;
    await act(async () => {
      followPromise = result.current.toggleGPS('follow');
      await flushPromises();
    });

    // 先にfresh位置をonLocationで受信
    const onLocationCallback = mockBackgroundGeolocation.onLocation.mock.calls[0][0];
    act(() => {
      onLocationCallback({
        coords: { latitude: 36.0, longitude: 136.0, altitude: 0, accuracy: 5, heading: 0, speed: 1 },
        timestamp: Date.now(),
        age: 100,
      });
    });
    expect(result.current.isLocationStale).toBe(false);

    // その後getCurrentPositionがstale位置（age大）で遅延解決しても巻き戻らない
    await act(async () => {
      resolvePosition({
        coords: { latitude: 34.5, longitude: 134.5, altitude: 0, accuracy: 8, heading: 0, speed: 0 },
        timestamp: Date.now() - 3600_000,
        age: 3600_000,
      });
      await followPromise;
    });

    expect(result.current.isLocationStale).toBe(false);
    expect(result.current.currentLocation).toEqual(expect.objectContaining({ latitude: 36.0, longitude: 136.0 }));
  });

  it('トラッキング開始時はclearStoredLocationsより前にキャッシュ位置を読む', async () => {
    const { trackLogMMKV } = require('../../utils/mmkvStorage');
    const { clearStoredLocations } = require('../../utils/Location');
    const { result } = await renderAndInit();

    // 衛星捕捉前の状態を維持（fresh位置で上書きされないように保留）
    mockBackgroundGeolocation.getCurrentPosition.mockImplementation(() => new Promise(() => {}));
    (trackLogMMKV.getCurrentLocation as jest.Mock).mockClear();
    (trackLogMMKV.getCurrentLocation as jest.Mock).mockReturnValue(staleCached);

    await act(async () => {
      result.current.toggleGPS('follow');
      await flushPromises();
      result.current.toggleTracking('on');
      await flushPromises();
    });

    // clearStoredLocations（MMKVの現在地キャッシュを消す）より前にgetCurrentLocationが呼ばれていること
    const getOrder = (trackLogMMKV.getCurrentLocation as jest.Mock).mock.invocationCallOrder[0];
    const clearOrder = (clearStoredLocations as jest.Mock).mock.invocationCallOrder[0];
    expect(getOrder).toBeLessThan(clearOrder);
    // キャッシュ位置がマーカー表示されている
    expect(result.current.currentLocation).toEqual(expect.objectContaining({ latitude: 34.5, longitude: 134.5 }));
  });

  it('GPS OFFでstale状態がリセットされる', async () => {
    const { trackLogMMKV } = require('../../utils/mmkvStorage');
    const { result } = await renderAndInit();

    mockBackgroundGeolocation.getCurrentPosition.mockImplementation(() => new Promise(() => {}));
    (trackLogMMKV.getCurrentLocation as jest.Mock).mockReturnValue(staleCached);

    await act(async () => {
      result.current.toggleGPS('follow');
      await flushPromises();
    });
    expect(result.current.isLocationStale).toBe(true);

    await act(async () => {
      await result.current.toggleGPS('off');
    });

    expect(result.current.isLocationStale).toBe(false);
  });

  it('キャッシュが無ければ従来どおりcurrentLocationはnullのまま', async () => {
    const { result } = await renderAndInit();

    mockBackgroundGeolocation.getCurrentPosition.mockImplementation(() => new Promise(() => {}));
    // getCurrentLocationはデフォルトでnull

    await act(async () => {
      result.current.toggleGPS('follow');
      await flushPromises();
    });

    expect(result.current.currentLocation).toBeNull();
    expect(result.current.isLocationStale).toBe(false);
  });

  it('キャッシュが30秒以内ならstale扱いにしない（既存挙動維持）', async () => {
    const { trackLogMMKV } = require('../../utils/mmkvStorage');
    const { result } = await renderAndInit();

    mockBackgroundGeolocation.getCurrentPosition.mockImplementation(() => new Promise(() => {}));
    (trackLogMMKV.getCurrentLocation as jest.Mock).mockReturnValue({
      latitude: 35.2,
      longitude: 135.2,
      accuracy: 5,
      timestamp: Date.now() - 5000, // 5秒前 = fresh
    });

    await act(async () => {
      result.current.toggleGPS('follow');
      await flushPromises();
    });

    expect(result.current.currentLocation).toEqual(expect.objectContaining({ latitude: 35.2, longitude: 135.2 }));
    expect(result.current.isLocationStale).toBe(false);
  });
});

describe('changePace拒否時の記録継続（GPS圏外・サービス起動直後の競合）', () => {
  let store: any;
  let wrapper: any;
  const originalPlatformOS = Platform.OS;
  const flushPromises = () => new Promise((resolve) => setImmediate(resolve));
  const { trackLogMMKV } = jest.requireMock('../../utils/mmkvStorage');
  const { SERVICE_OP_TIMEOUT_MS, CHANGE_PACE_RETRY_DELAY_MS } = jest.requireActual('../useLocation');

  beforeEach(() => {
    store = createTestStore();
    wrapper = createWrapper(store);
    jest.clearAllMocks();
    Platform.OS = 'android';
    (ConfirmAsync as jest.Mock).mockResolvedValue(false);
    mockBackgroundGeolocation.ready.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.removeListeners.mockResolvedValue(undefined);
    mockBackgroundGeolocation.requestPermission.mockResolvedValue(BackgroundGeolocation.AuthorizationStatus.Always);
    mockBackgroundGeolocation.getCurrentPosition.mockResolvedValue({
      coords: { latitude: 35.0, longitude: 135.0, altitude: 0, accuracy: 10, altitudeAccuracy: 5, heading: 0, speed: 0 },
      timestamp: Date.now(),
    } as any);
    mockBackgroundGeolocation.setConfig.mockResolvedValue(undefined);
    mockBackgroundGeolocation.start.mockResolvedValue(undefined);
    mockBackgroundGeolocation.stop.mockResolvedValue(undefined);
    mockBackgroundGeolocation.changePace.mockResolvedValue(undefined);
    mockBackgroundGeolocation.onLocation.mockReturnValue({ remove: jest.fn() } as any);
    mockLocation.watchHeadingAsync.mockResolvedValue({ remove: jest.fn() });
    trackLogMMKV.getTrackingState.mockReturnValue('off');
    trackLogMMKV.getGpsState.mockReturnValue('off');
    trackLogMMKV.getCurrentLocation.mockReturnValue(null);
  });

  afterEach(() => {
    jest.useRealTimers();
    Platform.OS = originalPlatformOS;
  });

  const renderReady = async () => {
    const rendered = renderHook(() => useLocation(createMockMapRef() as any), { wrapper });
    await act(async () => {
      await flushPromises();
    });
    return rendered;
  };

  it('軌跡ON時にchangePace(true)が408で拒否されてもMMKVのトラッキング状態はonになり、例外にならない', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    const { result } = await renderReady();
    // GPS未捕捉: changePace(true)の内部ワンショットがlocationTimeoutで408
    mockBackgroundGeolocation.changePace.mockRejectedValue(new Error('408'));
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    let onPromise!: Promise<void>;
    await act(async () => {
      onPromise = result.current.toggleTracking('on');
      await flushPromises();
      jest.advanceTimersByTime(CHANGE_PACE_RETRY_DELAY_MS);
      await flushPromises();
      await onPromise;
    });

    expect(trackLogMMKV.setTrackingState).toHaveBeenCalledWith('on');
    // 意図の確定（MMKV書き込み）はサービス遷移（changePace）より前に行われる
    const setOnOrder = trackLogMMKV.setTrackingState.mock.invocationCallOrder[
      trackLogMMKV.setTrackingState.mock.calls.findIndex((c: unknown[]) => c[0] === 'on')
    ];
    expect(setOnOrder).toBeLessThan(mockBackgroundGeolocation.changePace.mock.invocationCallOrder[0]);
    expect(result.current.trackingState).toBe('on');
    expect(mockBackgroundGeolocation.start).toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalledWith('Error in startTracking:', expect.anything());
    errorSpy.mockRestore();
  });

  it('changePace(true)が499で拒否され静止のままなら、待機後に1回だけやり直す', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    const { result } = await renderReady();
    mockBackgroundGeolocation.changePace.mockRejectedValueOnce(new Error('499')).mockResolvedValue(undefined);
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: true, isMoving: false } as any);

    let onPromise!: Promise<void>;
    await act(async () => {
      onPromise = result.current.toggleTracking('on');
      await flushPromises();
    });
    expect(mockBackgroundGeolocation.changePace).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(CHANGE_PACE_RETRY_DELAY_MS);
      await flushPromises();
      await onPromise;
    });

    expect(mockBackgroundGeolocation.changePace).toHaveBeenCalledTimes(2);
    expect(mockBackgroundGeolocation.changePace).toHaveBeenLastCalledWith(true);
    expect(trackLogMMKV.setTrackingState).toHaveBeenCalledWith('on');
  });

  it('changePace(true)が499で拒否されても既に移動モードならやり直さない', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    const { result } = await renderReady();
    mockBackgroundGeolocation.changePace.mockRejectedValue(new Error('499'));
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: true, isMoving: true } as any);

    let onPromise!: Promise<void>;
    await act(async () => {
      onPromise = result.current.toggleGPS('show');
      await flushPromises();
      jest.advanceTimersByTime(CHANGE_PACE_RETRY_DELAY_MS);
      await flushPromises();
      await onPromise;
    });

    expect(mockBackgroundGeolocation.changePace).toHaveBeenCalledTimes(1);
    expect(result.current.gpsState).toBe('show');
  });

  it('ネイティブのstart()が返ってこなくてもタイムアウト後にキューが進み、次のOFF操作でstopが実行される', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    const { result } = await renderReady();
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    // start()が永久に解決しない（ネイティブ側のコールバック欠落を再現）
    mockBackgroundGeolocation.start.mockImplementation(() => new Promise(() => {}));

    let onPromise!: Promise<void>;
    let offPromise!: Promise<void>;
    await act(async () => {
      onPromise = result.current.toggleGPS('show');
      await flushPromises();
      offPromise = result.current.toggleGPS('off');
      await flushPromises();
    });
    // タイムアウト前はOFFのstopは実行されない（直列化）
    expect(mockBackgroundGeolocation.stop).not.toHaveBeenCalled();

    await act(async () => {
      jest.advanceTimersByTime(SERVICE_OP_TIMEOUT_MS);
      await flushPromises();
      await Promise.allSettled([onPromise, offPromise]);
      await flushPromises();
    });

    expect(mockBackgroundGeolocation.stop).toHaveBeenCalled();
    expect(result.current.gpsState).toBe('off');
    errorSpy.mockRestore();
  });
});

describe('軌跡監査の安全な修正（T-M1/T-M2/T-M3/T-L16）', () => {
  const originalPlatformOS = Platform.OS;
  const flushPromises = () => new Promise((resolve) => setImmediate(resolve));
  const { trackLogMMKV } = jest.requireMock('../../utils/mmkvStorage');
  const LocationUtils = jest.requireMock('../../utils/Location');
  let openSettingsSpy: jest.SpyInstance;

  // 精度設定を途中で変えられるストア
  const createAccuracyStore = (initial: 'HIGH' | 'MEDIUM' | 'LOW') =>
    configureStore({
      reducer: {
        settings: (
          state: { projectId: undefined; gpsAccuracy: string } = { projectId: undefined, gpsAccuracy: initial },
          action: { type: string; payload?: string }
        ) => (action.type === 'setAccuracy' && action.payload ? { ...state, gpsAccuracy: action.payload } : state),
        user: (state = { uid: 'test-user', displayName: 'Test User' }) => state,
      },
    });

  beforeEach(() => {
    jest.clearAllMocks();
    (ConfirmAsync as jest.Mock).mockResolvedValue(false);
    (AlertAsync as jest.Mock).mockResolvedValue(undefined);
    openSettingsSpy = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    mockBackgroundGeolocation.ready.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.removeListeners.mockResolvedValue(undefined);
    mockBackgroundGeolocation.requestPermission.mockResolvedValue(BackgroundGeolocation.AuthorizationStatus.Always);
    mockBackgroundGeolocation.getCurrentPosition.mockResolvedValue({
      coords: { latitude: 35.0, longitude: 135.0, altitude: 0, accuracy: 10, altitudeAccuracy: 5, heading: 0, speed: 0 },
      timestamp: Date.now(),
    } as any);
    mockBackgroundGeolocation.start.mockResolvedValue(undefined);
    mockBackgroundGeolocation.stop.mockResolvedValue(undefined);
    mockBackgroundGeolocation.setConfig.mockResolvedValue(undefined);
    mockBackgroundGeolocation.changePace.mockResolvedValue(undefined);
    mockBackgroundGeolocation.onLocation.mockReturnValue({ remove: jest.fn() } as any);
    mockLocation.watchHeadingAsync.mockResolvedValue({ remove: jest.fn() });
    mockLocation.getForegroundPermissionsAsync.mockResolvedValue({ granted: true } as any);
    mockNotifications.getPermissionsAsync.mockResolvedValue({ status: 'granted', canAskAgain: true } as any);
    (AppState as any).currentState = 'active';
    trackLogMMKV.getGpsState.mockReturnValue('off');
    trackLogMMKV.getTrackingState.mockReturnValue('off');
    trackLogMMKV.getCurrentLocation.mockReturnValue(null);
  });

  afterEach(() => {
    Platform.OS = originalPlatformOS;
    (AppState as any).currentState = 'active';
    openSettingsSpy.mockRestore();
  });

  describe('T-M2: 開始が重なっても記録済みの点を消さない', () => {
    it('記録状態が off のときは開始時に保存済みの点を初期化する', async () => {
      const store = createAccuracyStore('HIGH');
      const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper: createWrapper(store) });
      await act(async () => {
        await flushPromises();
      });
      LocationUtils.clearStoredLocations.mockClear();

      await act(async () => {
        await result.current.toggleTracking('on');
      });

      expect(LocationUtils.clearStoredLocations).toHaveBeenCalledTimes(1);
    });

    it('MMKV の記録状態がすでに on なら（先の開始が記録中）初期化しない', async () => {
      const store = createAccuracyStore('HIGH');
      const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper: createWrapper(store) });
      await act(async () => {
        await flushPromises();
      });
      LocationUtils.clearStoredLocations.mockClear();
      trackLogMMKV.getTrackingState.mockReturnValue('on');

      await act(async () => {
        await result.current.toggleTracking('on');
      });

      expect(LocationUtils.clearStoredLocations).not.toHaveBeenCalled();
      expect(trackLogMMKV.setTrackingState).toHaveBeenCalledWith('on');
    });
  });

  describe('T-M3: 精度設定を稼働中のサービスへ反映する', () => {
    const accuracyConfigs = () =>
      mockBackgroundGeolocation.setConfig.mock.calls
        .map(([cfg]: any[]) => cfg)
        .filter((cfg: any) => cfg?.desiredAccuracy !== undefined);

    it('サービスを動かすときのsetConfigに精度と距離間隔をフラットに入れる', async () => {
      const store = createAccuracyStore('MEDIUM');
      const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper: createWrapper(store) });
      await act(async () => {
        await flushPromises();
      });

      await act(async () => {
        await result.current.toggleGPS('show');
      });

      expect(accuracyConfigs().at(-1)).toEqual(
        expect.objectContaining({
          desiredAccuracy: BackgroundGeolocation.DesiredAccuracy.Medium,
          distanceFilter: 10,
          notification: expect.any(Object),
        })
      );
    });

    it('GPS ON中に精度を変えると、すぐに新しい精度をsetConfigする', async () => {
      const store = createAccuracyStore('HIGH');
      const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper: createWrapper(store) });
      await act(async () => {
        await flushPromises();
      });
      await act(async () => {
        await result.current.toggleGPS('show');
      });
      mockBackgroundGeolocation.setConfig.mockClear();

      await act(async () => {
        store.dispatch({ type: 'setAccuracy', payload: 'LOW' });
        await flushPromises();
      });

      expect(accuracyConfigs()).toEqual([
        expect.objectContaining({ desiredAccuracy: BackgroundGeolocation.DesiredAccuracy.Low, distanceFilter: 50 }),
      ]);
      expect(mockBackgroundGeolocation.stop).not.toHaveBeenCalled();
    });

    it('GPS OFF・記録なしで精度を変えてもサービスに触れない（初回マウントでも呼ばない）', async () => {
      const store = createAccuracyStore('HIGH');
      renderHook(() => useLocation(createMockMapRef() as any), { wrapper: createWrapper(store) });
      await act(async () => {
        await flushPromises();
      });
      expect(accuracyConfigs()).toEqual([]);
      mockBackgroundGeolocation.stop.mockClear();

      await act(async () => {
        store.dispatch({ type: 'setAccuracy', payload: 'LOW' });
        await flushPromises();
      });

      expect(accuracyConfigs()).toEqual([]);
      expect(mockBackgroundGeolocation.stop).not.toHaveBeenCalled();
      expect(mockBackgroundGeolocation.start).not.toHaveBeenCalled();
    });
  });

  describe('T-L16/T-M1: 前面復帰時の権限確認', () => {
    const renderWithAppState = async () => {
      const addEventListenerSpy = jest.spyOn(AppState, 'addEventListener');
      const store = createAccuracyStore('HIGH');
      const rendered = renderHook(() => useLocation(createMockMapRef() as any), { wrapper: createWrapper(store) });
      await act(async () => {
        await flushPromises();
      });
      await act(async () => {
        await rendered.result.current.toggleGPS('show');
      });
      // 状態が変わるたびにリスナーが張り直されるので、最後に登録されたものを使う
      const latestHandler = () =>
        addEventListenerSpy.mock.calls.filter(([type]) => type === 'change').at(-1)?.[1] as (
          state: string
        ) => Promise<void>;
      const goBackgroundAndReturn = async () => {
        await act(async () => {
          await latestHandler()('background');
        });
        await act(async () => {
          await latestHandler()('active');
        });
      };
      return { ...rendered, goBackgroundAndReturn, restore: () => addEventListenerSpy.mockRestore() };
    };

    it('Android: 通知をオフにしたままGPS ON中に戻っても、通知の確認・案内・設定画面への遷移をしない', async () => {
      Platform.OS = 'android';
      const { goBackgroundAndReturn, restore } = await renderWithAppState();
      mockNotifications.getPermissionsAsync.mockResolvedValue({ status: 'denied', canAskAgain: false } as any);
      mockNotifications.getPermissionsAsync.mockClear();
      mockLocation.watchHeadingAsync.mockClear();
      (AlertAsync as jest.Mock).mockClear();
      openSettingsSpy.mockClear();

      await goBackgroundAndReturn();
      await goBackgroundAndReturn();

      expect(mockNotifications.getPermissionsAsync).not.toHaveBeenCalled();
      expect(mockBackgroundGeolocation.requestPermission).not.toHaveBeenCalled();
      expect(AlertAsync).not.toHaveBeenCalled();
      expect(openSettingsSpy).not.toHaveBeenCalled();
      // 位置の許可はあるので方位の購読は戻る（方位盤・ヘディングアップが動く）
      expect(mockLocation.watchHeadingAsync).toHaveBeenCalledTimes(2);
      restore();
    });

    it('記録・GPS使用中に位置の許可を外して戻ると、許可が戻るまで一度だけ案内する（設定画面へは飛ばさない）', async () => {
      const { goBackgroundAndReturn, restore } = await renderWithAppState();
      mockLocation.getForegroundPermissionsAsync.mockResolvedValue({ granted: false } as any);
      (AlertAsync as jest.Mock).mockClear();
      openSettingsSpy.mockClear();
      mockLocation.watchHeadingAsync.mockClear();
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

      await goBackgroundAndReturn();
      await goBackgroundAndReturn();

      expect(AlertAsync).toHaveBeenCalledTimes(1);
      expect(AlertAsync).toHaveBeenCalledWith(t('hooks.message.permitAccessGPS'));
      expect(openSettingsSpy).not.toHaveBeenCalled();
      expect(mockLocation.watchHeadingAsync).not.toHaveBeenCalled();

      // 許可が戻れば購読を再開し、次にまた外したときは改めて案内する
      mockLocation.getForegroundPermissionsAsync.mockResolvedValue({ granted: true } as any);
      await goBackgroundAndReturn();
      expect(mockLocation.watchHeadingAsync).toHaveBeenCalledTimes(1);
      mockLocation.getForegroundPermissionsAsync.mockResolvedValue({ granted: false } as any);
      await goBackgroundAndReturn();
      expect(AlertAsync).toHaveBeenCalledTimes(2);
      warnSpy.mockRestore();
      restore();
    });
  });
});

describe('軌跡監査の判断項目（T-M4/T-M5/T-L6）', () => {
  const originalPlatformOS = Platform.OS;
  const flushPromises = () => new Promise((resolve) => setImmediate(resolve));
  const { trackLogMMKV } = jest.requireMock('../../utils/mmkvStorage');
  const LocationUtils = jest.requireMock('../../utils/Location');
  const { formatTrackTime } = jest.requireActual('../../utils/trackRecordingNotice');
  const emptyMetadata = () => ({ totalChunks: 0, totalPoints: 0, lastChunkIndex: 0, lastTimeStamp: 0 });
  let openSettingsSpy: jest.SpyInstance;

  const render = async () => {
    const rendered = renderHook(() => useLocation(createMockMapRef() as any), { wrapper: createWrapper(createTestStore()) });
    await act(async () => {
      await flushPromises();
    });
    return rendered;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (ConfirmAsync as jest.Mock).mockResolvedValue(false);
    (AlertAsync as jest.Mock).mockResolvedValue(undefined);
    openSettingsSpy = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    mockBackgroundGeolocation.ready.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.removeListeners.mockResolvedValue(undefined);
    mockBackgroundGeolocation.requestPermission.mockResolvedValue(BackgroundGeolocation.AuthorizationStatus.Always);
    mockBackgroundGeolocation.getCurrentPosition.mockResolvedValue({
      coords: { latitude: 35.0, longitude: 135.0, altitude: 0, accuracy: 10, altitudeAccuracy: 5, heading: 0, speed: 0 },
      timestamp: Date.now(),
    } as any);
    mockBackgroundGeolocation.start.mockResolvedValue(undefined);
    mockBackgroundGeolocation.stop.mockResolvedValue(undefined);
    mockBackgroundGeolocation.setConfig.mockResolvedValue(undefined);
    mockBackgroundGeolocation.changePace.mockResolvedValue(undefined);
    mockBackgroundGeolocation.onLocation.mockReturnValue({ remove: jest.fn() } as any);
    mockBackgroundGeolocation.onProviderChange.mockReturnValue({ remove: jest.fn() } as any);
    mockBackgroundGeolocation.getProviderState.mockResolvedValue({ accuracyAuthorization: 0 });
    mockBackgroundGeolocation.requestTemporaryFullAccuracy.mockResolvedValue(0);
    mockLocation.watchHeadingAsync.mockResolvedValue({ remove: jest.fn() });
    mockLocation.getForegroundPermissionsAsync.mockResolvedValue({ granted: true } as any);
    mockNotifications.getPermissionsAsync.mockResolvedValue({ status: 'granted', canAskAgain: true } as any);
    (AppState as any).currentState = 'active';
    trackLogMMKV.getGpsState.mockReturnValue('off');
    trackLogMMKV.getTrackingState.mockReturnValue('off');
    trackLogMMKV.getCurrentLocation.mockReturnValue(null);
    LocationUtils.getTrackMetadata.mockImplementation(emptyMetadata);
  });

  afterEach(() => {
    Platform.OS = originalPlatformOS;
    (AppState as any).currentState = 'active';
    openSettingsSpy.mockRestore();
    LocationUtils.getTrackMetadata.mockImplementation(emptyMetadata);
  });

  describe('T-L6: 途中経過の位置（sample:true）', () => {
    it('記録中でも軌跡には入れず、現在地の表示には使う', async () => {
      const { result } = await render();
      await act(async () => {
        await result.current.toggleTracking('on');
      });
      const onLocationCallback = mockBackgroundGeolocation.onLocation.mock.calls[0][0];
      LocationUtils.checkAndStoreLocations.mockClear();

      act(() => {
        onLocationCallback({
          coords: { latitude: 36.1, longitude: 136.1, accuracy: 20 },
          timestamp: Date.now(),
          sample: true,
        });
      });
      expect(LocationUtils.checkAndStoreLocations).not.toHaveBeenCalled();
      expect(result.current.currentLocation).toEqual(expect.objectContaining({ latitude: 36.1, longitude: 136.1 }));

      act(() => {
        onLocationCallback({ coords: { latitude: 36.2, longitude: 136.2, accuracy: 20 }, timestamp: Date.now() + 1000 });
      });
      expect(LocationUtils.checkAndStoreLocations).toHaveBeenCalledTimes(1);
    });
  });

  describe('T-M5: 精度で捨てられ続けたら知らせる', () => {
    it('記録中に精度100m超の点が10点・60秒以上続いたら1回だけ知らせる', async () => {
      const { result } = await render();
      await act(async () => {
        await result.current.toggleTracking('on');
      });
      const onLocationCallback = mockBackgroundGeolocation.onLocation.mock.calls[0][0];
      (AlertAsync as jest.Mock).mockClear();
      const start = Date.now();

      act(() => {
        for (let i = 0; i < 15; i++) {
          onLocationCallback({ coords: { latitude: 35, longitude: 135, accuracy: 3000 }, timestamp: start + i * 10_000 });
        }
      });

      expect(AlertAsync).toHaveBeenCalledTimes(1);
      expect(AlertAsync).toHaveBeenCalledWith(t('hooks.message.trackPointsDiscardedByAccuracy'));
    });

    it('バックグラウンド中は知らせを保留し、前面に戻ってから出す', async () => {
      const addEventListenerSpy = jest.spyOn(AppState, 'addEventListener');
      const { result } = await render();
      await act(async () => {
        await result.current.toggleTracking('on');
      });
      const onLocationCallback = mockBackgroundGeolocation.onLocation.mock.calls[0][0];
      const handler = () =>
        addEventListenerSpy.mock.calls.filter(([type]) => type === 'change').at(-1)?.[1] as (
          state: string
        ) => Promise<void>;
      await act(async () => {
        await handler()('background');
      });
      (AppState as any).currentState = 'background';
      (AlertAsync as jest.Mock).mockClear();
      const start = Date.now();
      act(() => {
        for (let i = 0; i < 12; i++) {
          onLocationCallback({ coords: { latitude: 35, longitude: 135, accuracy: 3000 }, timestamp: start + i * 10_000 });
        }
      });
      expect(AlertAsync).not.toHaveBeenCalled();

      (AppState as any).currentState = 'active';
      await act(async () => {
        await handler()('active');
      });
      expect(AlertAsync).toHaveBeenCalledWith(t('hooks.message.trackPointsDiscardedByAccuracy'));
      addEventListenerSpy.mockRestore();
    });
  });

  describe('T-M5: 精度の許可の確認', () => {
    it('正確な位置なら何も尋ねずに続ける', async () => {
      const { result } = await render();
      let proceed: boolean | undefined;
      await act(async () => {
        proceed = await result.current.confirmLocationAccuracy('tracking');
      });
      expect(proceed).toBe(true);
      expect(ConfirmAsync).not.toHaveBeenCalled();
      expect(mockBackgroundGeolocation.requestTemporaryFullAccuracy).not.toHaveBeenCalled();
    });

    it('iOS: おおよその位置なら一時的な正確な位置を求め、許可されたら続ける', async () => {
      Platform.OS = 'ios';
      mockBackgroundGeolocation.getProviderState.mockResolvedValue({ accuracyAuthorization: 1 });
      mockBackgroundGeolocation.requestTemporaryFullAccuracy.mockResolvedValue(0);
      const { result } = await render();
      let proceed: boolean | undefined;
      await act(async () => {
        proceed = await result.current.confirmLocationAccuracy('tracking');
      });
      expect(mockBackgroundGeolocation.requestTemporaryFullAccuracy).toHaveBeenCalledWith('TrackRecording');
      expect(proceed).toBe(true);
      expect(ConfirmAsync).not.toHaveBeenCalled();
    });

    it('iOS: 一時的な正確な位置も断られたら設定を開くか尋ね、開いたら false（開始をやめる）', async () => {
      Platform.OS = 'ios';
      mockBackgroundGeolocation.getProviderState.mockResolvedValue({ accuracyAuthorization: 1 });
      mockBackgroundGeolocation.requestTemporaryFullAccuracy.mockResolvedValue(1);
      (ConfirmAsync as jest.Mock).mockResolvedValue(true);
      const { result } = await render();
      let proceed: boolean | undefined;
      await act(async () => {
        proceed = await result.current.confirmLocationAccuracy('tracking');
      });
      expect(ConfirmAsync).toHaveBeenCalledWith(
        `${t('hooks.message.reducedAccuracyIos')}\n${t('hooks.message.reducedAccuracyTracking')}`,
        { true: t('hooks.message.openLocationSettings'), false: t('hooks.message.continueReducedAccuracy') }
      );
      expect(openSettingsSpy).toHaveBeenCalledTimes(1);
      expect(proceed).toBe(false);
    });

    it('Android: 一時的な正確な位置は求めず設定へ案内する。このまま続けるなら true', async () => {
      Platform.OS = 'android';
      mockBackgroundGeolocation.getProviderState.mockResolvedValue({ accuracyAuthorization: 1 });
      const { result } = await render();
      let proceed: boolean | undefined;
      await act(async () => {
        proceed = await result.current.confirmLocationAccuracy('gps');
      });
      expect(mockBackgroundGeolocation.requestTemporaryFullAccuracy).not.toHaveBeenCalled();
      expect(ConfirmAsync).toHaveBeenCalledWith(
        `${t('hooks.message.reducedAccuracyAndroid')}\n${t('hooks.message.reducedAccuracyGps')}`,
        expect.anything()
      );
      expect(openSettingsSpy).not.toHaveBeenCalled();
      expect(proceed).toBe(true);
    });

    it('GPS ON中に許可がおおよその位置へ変わったら知らせる（前面のときだけ。OFFなら何もしない）', async () => {
      Platform.OS = 'android';
      const { result } = await render();
      const providerCallback = mockBackgroundGeolocation.onProviderChange.mock.calls[0][0];

      // GPS OFF
      await act(async () => {
        providerCallback({ accuracyAuthorization: 1 });
        await flushPromises();
      });
      expect(ConfirmAsync).not.toHaveBeenCalled();

      await act(async () => {
        await result.current.toggleGPS('follow');
      });
      mockBackgroundGeolocation.getProviderState.mockResolvedValue({ accuracyAuthorization: 1 });
      await act(async () => {
        providerCallback({ accuracyAuthorization: 0 });
        providerCallback({ accuracyAuthorization: 1 });
        await flushPromises();
      });
      expect(ConfirmAsync).toHaveBeenCalledTimes(1);

      // 同じ状態のまま（GPSの入切などで）届いても繰り返さない
      await act(async () => {
        providerCallback({ accuracyAuthorization: 1 });
        await flushPromises();
      });
      expect(ConfirmAsync).toHaveBeenCalledTimes(1);
    });
  });

  describe('T-M4: iOSで記録中に終了されたあとの保存確認', () => {
    const lastTimeStamp = new Date(2026, 10, 22, 9, 5).getTime();

    it('iOS: 記録中だったら、止めたうえで中断の時刻を示して保存を尋ねる', async () => {
      Platform.OS = 'ios';
      trackLogMMKV.getTrackingState.mockReturnValue('on');
      mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: true } as any);
      LocationUtils.getTrackMetadata.mockImplementation(() => ({ ...emptyMetadata(), totalPoints: 5, lastTimeStamp }));

      await render();

      expect(ConfirmAsync).toHaveBeenCalledWith(
        t('hooks.message.saveInterruptedTracking', { time: formatTrackTime(lastTimeStamp) })
      );
      expect(mockBackgroundGeolocation.stop).toHaveBeenCalled();
    });

    it('iOS: 記録していなかったら従来の文言で尋ねる', async () => {
      Platform.OS = 'ios';
      trackLogMMKV.getTrackingState.mockReturnValue('off');
      LocationUtils.getTrackMetadata.mockImplementation(() => ({ ...emptyMetadata(), totalPoints: 5, lastTimeStamp }));

      await render();

      expect(ConfirmAsync).toHaveBeenCalledWith(t('hooks.message.saveTracking'));
    });
  });
});

describe('診断ログの設定をライブラリへ渡す', () => {
  const flushPromises = () => new Promise((resolve) => setImmediate(resolve));
  const { trackLogMMKV } = jest.requireMock('../../utils/mmkvStorage');
  // ライブラリのLogLevel（Off=0, Verbose=5）
  const LOG_OFF = 0;
  const LOG_VERBOSE = 5;

  const createLogStore = (initial: boolean | undefined) =>
    configureStore({
      reducer: {
        settings: (
          state: { projectId: undefined; gpsAccuracy: string; gpsDiagnosticLog?: boolean } = {
            projectId: undefined,
            gpsAccuracy: 'HIGH',
            gpsDiagnosticLog: initial,
          },
          action: { type: string; payload?: boolean }
        ) => (action.type === 'setDiagnosticLog' ? { ...state, gpsDiagnosticLog: action.payload } : state),
        user: (state = { uid: 'test-user', displayName: 'Test User' }) => state,
      },
    });

  const logConfigs = () =>
    mockBackgroundGeolocation.setConfig.mock.calls
      .map(([cfg]: any[]) => cfg)
      .filter((cfg: any) => cfg?.logLevel !== undefined);

  beforeEach(() => {
    jest.clearAllMocks();
    (ConfirmAsync as jest.Mock).mockResolvedValue(false);
    (AlertAsync as jest.Mock).mockResolvedValue(undefined);
    mockBackgroundGeolocation.ready.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: false } as any);
    mockBackgroundGeolocation.removeListeners.mockResolvedValue(undefined);
    mockBackgroundGeolocation.requestPermission.mockResolvedValue(BackgroundGeolocation.AuthorizationStatus.Always);
    mockBackgroundGeolocation.getCurrentPosition.mockResolvedValue({
      coords: { latitude: 35.0, longitude: 135.0, altitude: 0, accuracy: 10, altitudeAccuracy: 5, heading: 0, speed: 0 },
      timestamp: Date.now(),
    } as any);
    mockBackgroundGeolocation.start.mockResolvedValue(undefined);
    mockBackgroundGeolocation.stop.mockResolvedValue(undefined);
    mockBackgroundGeolocation.setConfig.mockResolvedValue(undefined);
    mockBackgroundGeolocation.changePace.mockResolvedValue(undefined);
    mockBackgroundGeolocation.onLocation.mockReturnValue({ remove: jest.fn() } as any);
    mockLocation.watchHeadingAsync.mockResolvedValue({ remove: jest.fn() });
    mockLocation.getForegroundPermissionsAsync.mockResolvedValue({ granted: true } as any);
    mockNotifications.getPermissionsAsync.mockResolvedValue({ status: 'granted', canAskAgain: true } as any);
    (AppState as any).currentState = 'active';
    trackLogMMKV.getGpsState.mockReturnValue('off');
    trackLogMMKV.getTrackingState.mockReturnValue('off');
    trackLogMMKV.getCurrentLocation.mockReturnValue(null);
  });

  it('設定がない（既定）ときは、ログをオフにしてready()する', async () => {
    const store = createLogStore(undefined);
    const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper: createWrapper(store) });
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      await result.current.toggleGPS('show');
    });

    expect(mockBackgroundGeolocation.ready).toHaveBeenLastCalledWith(
      expect.objectContaining({ logLevel: LOG_OFF, logMaxDays: 3 })
    );
  });

  it('設定がオンなら、最も詳しい段階でready()する', async () => {
    const store = createLogStore(true);
    const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper: createWrapper(store) });
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      await result.current.toggleGPS('show');
    });

    expect(mockBackgroundGeolocation.ready).toHaveBeenLastCalledWith(
      expect.objectContaining({ logLevel: LOG_VERBOSE, logMaxDays: 3 })
    );
  });

  it('サービス稼働中（kill後の復帰）はready()が設定を捨てるので、setConfigでも渡す', async () => {
    mockBackgroundGeolocation.getState.mockResolvedValue({ enabled: true, isMoving: true } as any);
    mockBackgroundGeolocation.ready.mockResolvedValue({ enabled: true } as any);
    const store = createLogStore(true);
    const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper: createWrapper(store) });
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      await result.current.toggleGPS('show');
    });

    expect(logConfigs()).toContainEqual(
      expect.objectContaining({ logLevel: LOG_VERBOSE, logMaxDays: 3, disableStopDetection: true })
    );
  });

  it('GPS ON中に切り替えると、すぐにsetConfigする（サービスは止めない）', async () => {
    const store = createLogStore(false);
    const { result } = renderHook(() => useLocation(createMockMapRef() as any), { wrapper: createWrapper(store) });
    await act(async () => {
      await flushPromises();
    });
    await act(async () => {
      await result.current.toggleGPS('show');
    });
    mockBackgroundGeolocation.setConfig.mockClear();

    await act(async () => {
      store.dispatch({ type: 'setDiagnosticLog', payload: true });
      await flushPromises();
    });

    expect(logConfigs()).toEqual([{ logLevel: LOG_VERBOSE, logMaxDays: 3 }]);
    expect(mockBackgroundGeolocation.stop).not.toHaveBeenCalled();
  });

  it('GPS OFFでも初期化済みなら反映する（サービスは動かさない）', async () => {
    const store = createLogStore(false);
    renderHook(() => useLocation(createMockMapRef() as any), { wrapper: createWrapper(store) });
    await act(async () => {
      await flushPromises();
    });
    mockBackgroundGeolocation.setConfig.mockClear();

    await act(async () => {
      store.dispatch({ type: 'setDiagnosticLog', payload: true });
      await flushPromises();
    });

    expect(logConfigs()).toEqual([{ logLevel: LOG_VERBOSE, logMaxDays: 3 }]);
    expect(mockBackgroundGeolocation.start).not.toHaveBeenCalled();
  });
});
