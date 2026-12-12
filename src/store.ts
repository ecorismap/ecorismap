import { configureStore } from '@reduxjs/toolkit';
import reducer from './modules/';
import { persistStore, persistReducer, PersistConfig } from 'redux-persist';
import { reduxMMKVStorage } from './utils/mmkvStorage';
import {
  migrateDataSetFromPersistRoot,
  loadPersistedDataSet,
  attachDataSetPersistSubscriber,
  dataSetExcludingReconciler,
} from './utils/dataSetStorage';
import { attachPersistFlushOnBackground, registerPersistFlusher } from './utils/persistFlush';
import { notifyStorageWriteFailed } from './utils/storageWriteFailNotice';

// dataSet（最大データ）はpersist:rootから分離し、専用キーへカスタム購読で永続化する。
// これによりdataSetと無関係な更新（地図パン等）でdataSet全体が再書き込みされない。
// blacklist + reconciler + 移行の詳細は utils/dataSetStorage.ts を参照。
const persistConfig: PersistConfig<RootState> = {
  key: 'root',
  storage: reduxMMKVStorage, // MMKVを使用（大容量対応、2MB制限なし）
  // dataSetを含む全stateをdispatchごとにシリアライズすると大量データ時に重いため間引く
  throttle: 1000,
  blacklist: ['dataSet'],
  stateReconciler: dataSetExcludingReconciler,
  // 空き容量不足で書けていないことを知らせる（落ちないだけでは、再起動でデータが消えていて初めて気づく。S-M4）
  writeFailHandler: notifyStorageWriteFailed,
};

// 旧形式（persist:root内のdataSet）からの一回限りの移行と同期ハイドレーション。
// MMKVは同期APIのため、store生成前に完了できる（PersistGateのフラッシュなし）。
migrateDataSetFromPersistRoot();
const preloadedDataSet = loadPersistedDataSet();

const persistedReducer = persistReducer(persistConfig, reducer);
export const store = configureStore({
  reducer: persistedReducer,
  // dataSetだけを渡す。ほかのスライスは各reducerの初期値で埋まる（型は全スライスを要求するので合わせる）
  preloadedState:
    preloadedDataSet !== undefined ? ({ dataSet: preloadedDataSet } as ReturnType<typeof persistedReducer>) : undefined,
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware({
      immutableCheck: false,
      serializableCheck: false,
    }),
});
attachDataSetPersistSubscriber(store);
export const persistor = persistStore(store);
// スロットル待ちのまま kill されると直前の変更（更新情報のOK・設定・レイヤ）が失われるため
attachPersistFlushOnBackground(persistor);
// 複数スライスの置き換え直後に書き出せるようにする（flushPersistence、設定監査 S-L3）
registerPersistFlusher(() => persistor.flush());

// RootStateの型を明示的に定義して、undefinedを防ぐ
export type RootState = ReturnType<typeof reducer>;

// AppDispatch型をエクスポート（Thunkを使用するために必要）
export type AppDispatch = typeof store.dispatch;
