import * as FileSystem from 'expo-file-system/legacy';
import { t } from '../i18n/config';

export const AppID = 'jp.co.ecoris.ecorismap';
export const VERSION = 'Version 0.7.0';
// Firebaseエミュレータへつなぐか（E2E用: yarn e2e:web:emu）。
// __DEV__ はビルド時定数で、リリースビルドではこの式ごと false に畳まれる。本番のバンドルにエミュレータへの経路は残らない。
export const USE_FIREBASE_EMULATOR: boolean = __DEV__ && process.env.EXPO_PUBLIC_USE_FIREBASE_EMULATOR === '1';
// 暗号化（Virgil）を使うか。エミュレータ接続時だけ切る（Virgilは外部サービスで、エミュレータだけでは完結しないため）。
// 本番のFirebaseへ暗号化なしで書くことが無いよう、エミュレータ接続と必ず対にする。
export const FUNC_ENCRYPTION: boolean = !USE_FIREBASE_EMULATOR;
// 新規プロジェクトをエンベロープ暗号(DEK・管理者によるメンバー追加可)で作成するか。
// false の間も DEK プロジェクトの「読み込み(復号)」は可能。安全なロールアウトのため、
// 全クライアント(モバイル/Web)に読み込み対応版が行き渡ってから true にして展開する。
export const CREATE_DEK_PROJECTS = true;
// 既存のグループ暗号プロジェクトをDEK方式へ移行(Phase ii)するか。トリガーは
// 管理者のメンバー追加操作（遅延移行）と、プロジェクト一覧の一括移行ボタン。
// false の間は移行を行わず従来どおり（メンバー追加はオーナーのみ）。dual-read(DEK→グループのフォールバック)
// 自体は常時有効なので、移行済みプロジェクトはこのフラグに関わらず読める。全クライアントにDEK読み込み対応版が
// 行き渡ってから true にする。
export const ENABLE_DEK_MIGRATION = true;
// DEKプロジェクトを開く際に、自分のPRIVATE/PUBLICデータをDEKへ再暗号化して書き戻すか(Phase iii パートA)。
// data docに cryptoScheme:'dek' の印を付け、印が揃えば以後スキップ(冪等)。
// 判定・復号はオープン時のダウンロード結果を使い回すため追加ダウンロードは無く、
// セルラー回線では書き戻しをスキップする(現場の弱い回線への配慮。Wi-Fi時に自動で再試行)。
// firestore.rules の data verifyFields に cryptoScheme を追加デプロイしてから有効なビルドを配布すること。
export const ENABLE_DEK_SELF_MIGRATION = true;
// 脱Virgil: DEKのラップ/アンラップの公開鍵取得を Firestore の公開鍵台帳(publicKeys/{uid})優先にし、
// ログイン時の移行フロー(migrateEncryptPassword=これまでのPINを入力→台帳publish+KMSバックアップ)を有効にするか。
// 移行は既存PIN(旧4桁可)をそのまま使い、新規設定・自発変更のみ6桁を強制する。
// true でも台帳に無い相手・失敗時は Virgil Cards(findUsers) へフォールバックするため後方互換。
// 前提: firestore.rules の publicKeys(済) + key-backup Functions(済) + シーディング実行(済・2026-08-16)。
// false の間は従来どおり e3kit(Virgil) のみを使う＝挙動不変。
export const ENABLE_KEY_LEDGER = true;
export const CURRENT_TERMS_VERSION = '2026-08-01';

export const COLOR = {
  TRANSPARENT: 'transparent',
  MAIN: '#f2f2f2',
  GRAY0: '#f9f9f9',
  GRAY1: '#ddd',
  GRAY2: '#ccc',
  GRAY3: '#777',
  GRAY4: '#555',
  ALFAGRAY: '#55555555',
  BLUE: '#007AFF',
  DARKBLUE: '#0070CC',
  LIGHTBLUE: '#b0c4de',
  LIGHTBLUE2: '#4285F4',
  ALFABLUE: '#007AFF99',
  ALFABLUE2: '#007AFF77',
  YELLOW: '#FFF100',
  DARKYELLOW: '#FFF700',
  GROUP_PARENT_BG: '#546E7A',
  GROUP_CHILD_BG: '#ECEFF1',
  GROUP_ACCENT: '#78909C',
  ALFAYELLOW: '#FFF10099',
  RED: '#ff0000',
  ALFARED: '#ff000099',
  DARKRED: 'darkred',
  LIGHTRED: '#ffcccb',
  PALERED: '#ff7d7d',
  ORANGE: '#ff8300',
  GREEN: '#00ff00',
  DARKGREEN: '#008000',
  ALFAORANGE: '#ff830099',
  WHITE: '#FFF',
  ALFAWHITE: '#FFFFFF99',
  BLACK: '#000',
  CAROUSEL_BACKGROUND: 'rgba(1, 1, 1, 0.1)',
  TRACK: '#0000FFee',
  STATUS_BAR_OVERLAY: 'rgba(0, 0, 0, 0.4)',
  MODAL_OVERLAY: 'rgba(0, 0, 0, 0.4)',
  PALEBLUE: '#EAF3FF',
  SAVING_OVERLAY: 'rgba(0, 0, 0, 0.5)',
  BANNER_BACKGROUND: 'rgba(0, 0, 0, 0.6)',
  PROGRESS_BAR_BG: '#E0E0E0',
  PROGRESS_BAR_FILL: '#0066CC',
  TEXT_DARK: '#333',
  CONTOUR_LABEL: 'rgba(60, 75, 90, 0.85)',
  // 2D地図の山名（▲＋山名＋標高）。地形図の山名に近い焦げ茶で、調査データのラベルと見分ける
  PEAK_LABEL: '#4a2f1b',
  CONTOUR_HALO: 'rgba(255, 255, 255, 0.7)',
};

export const TILE_FOLDER = `${FileSystem.documentDirectory}tiles`;
export const PHOTO_FOLDER = `${FileSystem.documentDirectory}projects`;

export const DEGREE_INTERVAL = 2;

export const TASK = {
  FETCH_LOCATION: 'FETCH_LOCATION',
};

export const STORAGE = {
  TRACKLOG: 'TRACKLOG',
} as const;

export const ROLETYPE = {
  MEMBER: t('constants.roletype.member'),
  ADMIN: t('constants.roletype.admin'),
  OWNER: t('constants.roletype.owner'),
} as const;

export const DATAFORMAT = {
  STRING: t('constants.dataformat.string'),
  STRING_MULTI: t('constants.dataformat.string_multi'),
  STRING_DICTIONARY: t('constants.dataformat.string_dictionary'),
  STRING_DYNAMIC: t('constants.dataformat.string_dynamic'),
  SERIAL: t('constants.dataformat.serial'),
  DATETIME: t('constants.dataformat.datetime'),
  DATESTRING: t('constants.dataformat.datestring'),
  TIMESTRING: t('constants.dataformat.timestring'),
  TIMERANGE: t('constants.dataformat.timerange'),
  INTEGER: t('constants.dataformat.integer'),
  DECIMAL: t('constants.dataformat.decimal'),
  NUMBERRANGE: t('constants.dataformat.numberrange'),
  LIST: t('constants.dataformat.list'),
  RADIO: t('constants.dataformat.radio'),
  CHECK: t('constants.dataformat.check'),
  PHOTO: t('constants.dataformat.photo'),
  TABLE: t('constants.dataformat.table'),
  LISTTABLE: t('constants.dataformat.listtable'),
  REFERENCE: t('constants.dataformat.reference'),
} as const;

export const FEATURETYPE = {
  POINT: t('constants.featuretype.point'),
  LINE: t('constants.featuretype.line'),
  POLYGON: t('constants.featuretype.polygon'),
  NONE: t('constants.featuretype.none'),
  LAYERGROUP: t('constants.featuretype.layergroup'),
} as const;

export const COLORTYPE = {
  SINGLE: t('constants.colortype.single'),
  CATEGORIZED: t('constants.colortype.categorized'),
  USER: t('constants.colortype.user'),
  INDIVIDUAL: t('constants.colortype.individual'),
  //軌跡レイヤ専用。線は単色で描き、外部GNSS受信機のFIX/FLOAT区間だけ品質色を重ねる
  GNSS_QUALITY: t('constants.colortype.gnssQuality'),
} as const;

export const COLORRAMP = {
  RANDOM: t('constants.colorramp.random'),
  // Spectral: 'スペクトラル',
  // WhiteToRed: '赤から白',
} as const;

export const PERMISSIONTYPE = {
  PRIVATE: t('constants.permission.private'),
  PUBLIC: t('constants.permission.public'),
  COMMON: t('constants.permission.common'),
} as const;

//共有範囲を選んだときに出す説明。共通データが編集できないことはここで伝える
export const PERMISSIONDESCRIPTION = {
  PRIVATE: t('constants.permissionDescription.private'),
  PUBLIC: t('constants.permissionDescription.public'),
  COMMON: t('constants.permissionDescription.common'),
} as const;

export const EXPORTTYPE = {
  CSV: 'csv',
  GeoJSON: 'geojson',
  GPX: 'gpx',
  JSON: 'json',
  KML: 'kml',
  KMZ: 'kmz',
  SVG: 'svg',
  SQLITE: 'sqlite',
  PHOTO: 'photo',
} as const;

export const LatLonDMSTemplate = {
  latitude: {
    decimal: '0',
    deg: '0',
    min: '0',
    sec: '0',
  },
  longitude: {
    decimal: '0',
    deg: '0',
    min: '0',
    sec: '0',
  },
};
//位置なしレコード用の空テンプレート（座標欄を空欄表示にする）
export const LatLonDMSEmptyTemplate = {
  latitude: {
    decimal: '',
    deg: '',
    min: '',
    sec: '',
  },
  longitude: {
    decimal: '',
    deg: '',
    min: '',
    sec: '',
  },
};
export const SelectedPhotoTemplate = {
  id: '',
  name: '',
  uri: null,
  url: null,
  width: 0,
  height: 0,
  thumbnail: null,
  key: null,
  index: 0,
  fieldName: '',
  hasLocal: false,
};

export const POINTTOOL = {
  PLOT_POINT: 'map-marker-plus',
  ADD_LOCATION_POINT: 'map-marker-radius',
} as const;

export const LINETOOL = {
  PLOT_LINE: 'vector-line',
  HANDWRITING_LINE: 'draw-pen',
  SPLIT_LINE: 'content-cut',
} as const;

export const POLYGONTOOL = {
  PLOT_POLYGON: 'vector-rectangle',
  HANDWRITING_POLYGON: 'draw',
} as const;

export const INFOTOOL = {
  ALL_INFO: 'cursor-default-click',
  POINT_INFO: 'scatter-plot',
  LINE_INFO: 'chart-timeline-variant',
  POLYGON_INFO: 'pentagon-outline',
} as const;

export const DRAWTOOL = {
  ...POINTTOOL,
  ...LINETOOL,
  ...POLYGONTOOL,
  SELECT: 'cursor-default-click-outline',
  MOVE_POINT: 'map-marker-right',
  MOVE: 'cursor-move',
  FINISH_EDIT_POSITION: 'undo-variant',
  UNDO: 'undo-variant',
  REDO: 'redo-variant',
  SAVE: 'content-save',
  DELETE: 'delete',
  NONE: 'none',
} as const;

export const PEN_WIDTH = {
  PEN_EXTRA_THICK: 'checkbox-blank-circle',
  PEN_THICK: 'circle',
  PEN_MEDIUM: 'circle-medium',
  PEN_THIN: 'circle-small',
} as const;

export const PEN_STYLE = {
  STRAIGHT: 'chart-line-variant',
  FREEHAND: 'gesture',
  NONE: 'ray-start-end',
  ARROW_END: 'arrow-right',
  ARROW_BOTH: 'arrow-left-right',
} as const;

export const STAMP_HISYOU = {
  TOMARI: 'circle-medium',
  KARI: 'close-circle-outline',
  HOVERING: 'alpha-h-circle-outline',
  KOUBI: 'star',
  VOICE: 'voice-custom',
} as const;

export const STAMP = {
  STAMP: 'stamper',
  NUMBERS: 'numeric',
  ALPHABETS: 'alphabetical-variant',
  TEXT: 'format-text',
  IMAGE: 'image',
  SQUARE: 'square',
  CIRCLE: 'circle',
  TRIANGLE: 'triangle',
  ...STAMP_HISYOU,
} as const;

export const ARROW = {
  ARROW: 'arrow-top-right',
} as const;

export const BRUSH_HISYOU = {
  SENKAI: 'circle-outline',
  SENJYOU: 'circle-double',
  KOUGEKI: 'kougeki-custom',
  DISPLAY1: 'display1-custom',
  DISPLAY2: 'display2-custom',
  KYUKOKA: 'kyukoka-custom',
  TANJI: 'tanji-custom',
  ESA: 'esa-custom',
  SUZAI: 'suzai-custom',
} as const;

export const BRUSH = {
  BRUSH: 'brush',
  PLUS: 'plus',
  CROSS: 'sign-pole',
  ...BRUSH_HISYOU,
} as const;

export const ERASER = {
  ERASER: 'eraser',
  PEN_ERASER: 'checkbox-blank-circle-outline',
  PEN_ERASER_PARTIAL: 'checkbox-blank-circle-outline',
  BRUSH_ERASER: 'checkbox-blank-circle-outline',
  STAMP_ERASER: 'checkbox-blank-circle-outline',
} as const;
export const MAPMEMOTOOL = {
  PEN: 'lead-pencil',
  ...STAMP,
  ...BRUSH,
  ...ERASER,
  COLOR: 'palette-outline',
  UNDO: 'undo-variant',
  REDO: 'redo-variant',
  PENCIL_LOCK: 'pencil-lock',
  NONE: 'none',
} as const;
export const HOME_FEATURE_BTN = {
  POINT: 'scatter-plot',
  LINE: 'chart-timeline-variant',
  POLYGON: 'pentagon-outline',
  MEMO: 'image-edit',
  NONE: 'pencil',
} as const;

export const HOME_ACCOUNT_BTN = {
  ACCOUNT: 'account',
  PROJECTS: 'apps',
  SETTING: 'account-cog',
  DRIVE: 'google-drive',
  LOGOUT: 'logout-variant',
} as const;

export const HOME_BTN = {
  GPS: 'crosshairs-gps',
  TRACK: 'walk',
  ZOOM_PLUS: 'plus',
  ZOOM_MINUS: 'minus',
  MAPS: 'layers',
  LAYERS: 'table',
  SETTINGS: 'cog',
} as const;

export const MAPS_BTN = {
  MAP_LIST: 'layers-search',
  MAP_ADD: 'plus',
  MAP_ADD_GROUP: 'folder-plus',
  ONLINE: 'wifi',
  OFFLINE: 'wifi-off',
  EXPORT: 'briefcase-download',
  IMPORT: 'database-import',
  SAVE: 'content-save',
} as const;

export const MAPLIST_BTN = {
  RELOAD: 'reload',
} as const;

export const DATAEDIT_BTN = {
  JUMP: 'magnify-scan',
  GOOGLE: 'google',
  DELETE: 'delete',
  COPY: 'content-copy',
  SAVE: 'content-save',
  EDIT: 'pencil',
  CLOSE: 'close',
} as const;

export const DATA_BTN = {
  ADD: 'plus',
  DELETE: 'delete',
  EXPORT: 'database-export',
  LOCATION_ON: 'map-marker',
  LOCATION_OFF: 'map-marker-off',
} as const;

export const LAYERS_BTN = {
  IMPORT: 'database-import',
  ADD: 'plus',
  ADD_GROUP: 'folder-plus',
} as const;

export const LAYEREDIT_BTN = {
  DELETE: 'delete',
  SAVE: 'content-save',
  EXPORT: 'briefcase-download',
} as const;

export const PROJECTS_BTN = {
  RELOAD: 'reload',
  ADD: 'plus',
} as const;

export const PROJECTEDIT_BTN = {
  OPEN: 'folder-open',
  SETTING: 'file-cog',
  EXPORT: 'download',
  DELETE: 'delete',
  SAVE: 'content-save',
  DATA_MANAGE: 'database-cog',
} as const;

export const SETTINGS_BTN = {
  MAP_LIST_URL: 'link-variant',
  FILE_NEW: 'file',
  FILE_SAVE: 'content-save',
  FILE_OPEN: 'folder-open',
  BACKUP_RESTORE: 'backup-restore',
  PDF_SAVE: 'file-image-marker',
  MAP_CACHE_DELETE: 'delete-variant',
  PHOTO_CACHE_DELETE: 'delete-circle',
  CACHE_DELETE: 'delete-sweep',
  APRI_CLEAR: 'restore',
  GPS_SETTINGS: 'crosshairs-gps',
  PROXIMITY_ALERT: 'bell-ring',
  LANGUAGE: 'translate',
  MANUAL: 'help',
  TERMSOFUSE: 'book-open-variant',
  OSSLICENSE: 'star',
  VERSION: 'clock-time-four-outline',
  GOOGLE_DRIVE: 'google-drive',
} as const;

export const GOOGLEDRIVE_BTN = {
  CONNECT: 'google-drive',
  DISCONNECT: 'logout',
  RELOAD: 'refresh',
  SAVE: 'cloud-upload',
  LOAD: 'cloud-download',
  DELETE: 'delete',
} as const;

export const ACCOUNT_SETTINGS_BTN = {
  ACCOUNT_EDIT: 'account-edit',
  PASSWORD_CHANGE: 'account-key',
  ENCRYPTION_PASSWORD_CHANGE: 'file-key',
  ENCRYPTION_KEY_RESET: 'cellphone-key',
  ACCOUNT_DELETE: 'account-off',
  PROJECT_IMPORT: 'folder-open',
  PROJECT_DELETE_ALL: 'database-remove',
  CLAUDE_CONNECTOR: 'robot-outline',
} as const;

export const NAV_BTN = {
  CLOSE: 'close',
  EXPAND: 'arrow-expand',
  COLLAPSE: 'arrow-collapse',
} as const;

export const DEFAULT_MAP_LIST_URL =
  'https://docs.google.com/spreadsheets/d/e/2PACX-1vRMrdVYRXwBY48wvorb8X7mBG8lx2cdFeRVMzxLqlkGbep2GzR0D22Ti4k0XbXeE_9T8TYlidR5fRDt/pub?gid=0&single=true&output=csv';

export const ORIENTATIONTYPE = {
  PORTRAIT: t('constants.orientation.portrait'),
  LANDSCAPE: t('constants.orientation.landscape'),
} as const;

export const GPS_ACCURACY = {
  HIGH: t('constants.gpsaccuracy.high'),
  MEDIUM: t('constants.gpsaccuracy.medium'),
  LOW: t('constants.gpsaccuracy.low'),
} as const;

export const TRACK_ACCURACY = {
  HIGH: 30, // 高精度閾値（m）- これ以下は実線表示
  RECORD: 100, // 記録閾値（m）- これを超えると除外
} as const;

// 位置情報を「古い（stale）」とみなす閾値（ms）。
// 表示系のstale判定（灰色マーカー・カメラ抑止）と軌跡記録開始直後の
// キャッシュ位置除外フィルタが同じ閾値を共有する（片方だけ変えると
// 「灰色表示なのに記録される」等の不整合が生じるため）。
export const STALE_LOCATION_AGE_MS = 30000;

export const TRACK_DASH_PATTERN = [10, 5];
