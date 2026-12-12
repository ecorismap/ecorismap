import { Position } from '@turf/turf';
import {
  COLORRAMP,
  COLORTYPE,
  DATAFORMAT,
  EXPORTTYPE,
  FEATURETYPE,
  PERMISSIONTYPE,
  ROLETYPE,
  POINTTOOL,
  LINETOOL,
  SELECTIONTOOL,
  HOME_FEATURE_BTN,
  HOME_ACCOUNT_BTN,
  HOME_BTN,
  LAYERS_BTN,
  POLYGONTOOL,
  DRAWTOOL,
  INFOTOOL,
  PEN_WIDTH,
  STAMP,
  MAPMEMOTOOL,
  ORIENTATIONTYPE,
  GPS_ACCURACY,
  BRUSH,
  PEN_WIDTH,
} from '../constants/AppConstants';
import { TUTRIALS } from '../constants/Tutrials';

export interface LocationType {
  latitude: number;
  longitude: number;
  latitudeDelta?: number;
  longitudeDelta?: number;
  altitude?: number | null;
  accuracy?: number | null;
  altitudeAccuracy?: number | null;
  heading?: number | null;
  speed?: number | null;
  timestamp?: number;
  zoom?: number;
  // 外部GNSS受信機で測った位置のときだけ付く。ポイントのcoordsにそのまま残る
  gnss?: GnssMetaType;
  // 軌跡の点の測位品質と楕円体高[m]（外部GNSS受信機の点のみ）。軌跡はgnssを丸ごと持たず容量を抑える
  fixQuality?: number;
  ellipsoidHeight?: number;
}

export interface GnssMetaType {
  // GGAの測位品質（1=単独, 2=DGPS, 4=RTK Fix, 5=RTK Float）
  fixQuality: number;
  satellites: number | null;
  hdop: number | null;
  // 補正の経過時間[s]
  diffAge: number | null;
  // 楕円体高（標高＋ジオイド高、アンテナ高を引いたもの）[m]。受信機がジオイド高を出さなければnull
  ellipsoidHeight?: number | null;
  // 平均化測位で記録したときのエポック数
  averagedCount?: number;
}

// 軌跡上に表示する写真（端末ライブラリを撮影時刻で照合した結果）
export interface TrackPhotoType {
  assetId: string;
  timestamp: number; // 撮影時刻（ms）
  latitude: number; // 時刻照合による補間位置
  longitude: number;
  thumbnail: string | null; // base64 data URI（生成失敗時はnull）
  uri: string; // ph://（iOS）またはfile://（Android）
  localUri?: string; // 拡大表示用のfile:// URI
  width: number; // 原画のピクセルサイズ（拡大表示のレイアウトに使う）
  height: number;
  filename: string; // 元のファイル名（エクスポート時のzip内ファイル名・GPXのlink参照に使用）
}

export interface MemberLocationType {
  uid: string;
  icon: { photoURL: string | null; initial: string };
  coords: LocationType;
}

export interface PoiInfoType {
  coordinate: {
    latitude: number;
    longitude: number;
  };
  placeId: string;
  name: string;
  position?: { x: number; y: number };
}

export interface MapLocationInfoType {
  coordinate: {
    latitude: number;
    longitude: number;
  };
  position?: { x: number; y: number };
  // 長押し位置の近くにあった既存ポイント（可視領域の中心へのスナップ候補）
  snapPoint?: { coordinate: LocationType; name: string };
}

export interface TrackPointInfoType {
  coordinate: {
    latitude: number;
    longitude: number;
  };
  position?: { x: number; y: number };
  timestamp?: number;
  altitude?: number | null;
  speed?: number | null;
  // 水平精度[m]
  accuracy?: number | null;
  // 外部GNSS受信機で記録した点のみ
  fixQuality?: number;
  ellipsoidHeight?: number;
  // 保存済み軌跡の記録者（プロジェクトで共有された軌跡で誰のものか示す）と地図上の線の色
  ownerName?: string;
  ownerColor?: string;
}

export interface UserType {
  uid: string | undefined;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

export interface LoginUserType {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
}

export interface DataType {
  layerId: string;
  userId: string | undefined;
  data: RecordType[];
}

export interface TrackMetadataType {
  distance: number;
  lastTimeStamp: number;
  savedChunkCount: number;
  currentChunkSize: number;
  totalPoints: number;
  currentLocation?: { latitude: number; longitude: number };
}

// Deprecated - for backward compatibility only
export interface TrackLogType {
  track: LocationType[];
  distance: number;
  lastTimeStamp: number;
}

export interface TrackSegmentType {
  coordinates: LocationType[];
  isLowAccuracy: boolean;
  // 外部GNSS受信機の区間の測位品質（色分け用）。内蔵GPSの区間はundefined
  fixQuality?: number;
}
export interface ProjectDataType extends DataType {
  userId: string;
  permission: PermissionType | 'TEMPLATE';
}

export interface PointDataType {
  layerId: string;
  userId: string | undefined;
  data: PointRecordType[];
}
export interface LineDataType {
  layerId: string;
  userId: string | undefined;
  data: LineRecordType[];
}
export interface PolygonDataType {
  layerId: string;
  userId: string | undefined;
  data: PolygonRecordType[];
}

export interface RecordType {
  id: string;
  userId: string | undefined;
  displayName: string | null;
  visible: boolean;
  redraw: boolean;
  coords: LocationType | Array<LocationType> | undefined;
  holes?: { [key: string]: Array<LocationType> };
  centroid?: LocationType;
  field: { [key: string]: string | number | PhotoType[] };
  updatedAt?: number;
  deleted?: boolean;
  uploaded?: boolean;
  /**
   * 管理者が他のメンバー（またはテンプレート）の記録を編集・削除して自分の名義へ引き継いだときの、引き継ぎ元の userId
   * （'template' を含む。引き継ぎが重なれば順に足す）。同じ id の記録が引き継ぎ元の名義にもあれば、updatedAt が
   * 新しくない方を打ち消す（utils/recordTakeover）。暗号化した中身に入るだけで、Rules からは見えない
   */
  takenOverFrom?: string[];
}

export interface PointRecordType {
  id: string;
  userId: string | undefined;
  displayName: string | null;
  visible: boolean;
  redraw: boolean;
  coords: LocationType | undefined;
  field: { [key: string]: string | number | PhotoType[] };
  updatedAt?: number;
}
export interface LineRecordType {
  id: string;
  userId: string | undefined;
  displayName: string | null;
  visible: boolean;
  redraw: boolean;
  coords: Array<LocationType> | undefined;
  centroid?: LocationType;
  field: { [key: string]: string | number | PhotoType[] };
  updatedAt?: number;
}

export interface PolygonRecordType {
  id: string;
  userId: string | undefined;
  displayName: string | null;
  visible: boolean;
  redraw: boolean;
  coords: Array<LocationType> | undefined;
  holes?: { [key: string]: Array<LocationType> };
  centroid?: LocationType;
  field: { [key: string]: string | number | PhotoType[] };
  updatedAt?: number;
}

export interface ColorStyle {
  colorType: ColorTypesType;
  transparency: number | boolean; //互換性のためnumberを残す
  color: string;
  fieldName: string;
  customFieldValue: string;
  colorRamp: ColorRampType;
  colorList: {
    value: string | number | undefined;
    color: string;
  }[];
  lineWidth?: number;
  //マップメモのペン使用時にINDIVIDUALへ切り替える前の設定。カラータイプを戻すと復元する
  savedFieldName?: string;
  savedCustomFieldValue?: string;
  savedLabel?: string;
}

export interface FieldType {
  id: string;
  name: string;
  format: FormatType;
  list?: { value: string; isOther: boolean; customFieldValue: string }[];
  defaultValue?: string | number;
  useLastValue?: boolean;
  useDictionaryAdd?: boolean;
  //LIST/RADIOの選択肢を選んだときに、選択肢のcustomFieldValue（コード）を一緒に入れるフィールドのid。
  //undefined/空文字は連動なし。名前ではなくidで持つので、連動先の名前を変えてもリンクは切れない
  codeFieldId?: string;
}

export interface LayerType {
  id: string;
  name: string;
  type: FeatureType;
  permission: PermissionType;
  colorStyle: ColorStyle;
  label: string;
  customLabel?: string;
  visible: boolean;
  active: boolean;
  field: FieldType[];
  groupId?: string;
  expanded?: boolean;
  dictionaryFieldId?: string;
  dictionaryKey?: string;
  //クラウドの辞書ファイルの版（保存先 DICTIONARY/{layerId}/dictionary_{版}.sqlite）。無ければ旧形式の dictionary.sqlite
  dictionaryVersion?: string;
  sortedOrder?: SortedOrderType;
  sortedName?: string;
  //レイヤの用途。ツールパレットと色分け「個別」の可否をこれで決める（未設定＝通常のレイヤ）
  toolPalette?: ToolPaletteType;
}
//id は並べ替え前の位置。チェックの照合は位置ではなく recordId（記録のid）で行う
export type CheckListItem = { id: number; recordId: string; checked: boolean };
export type LatLonDMSKey = 'latitude' | 'longitude';
export type DMSKey = 'decimal' | 'deg' | 'min' | 'sec';

export interface DMSType {
  decimal: string;
  deg: string;
  min: string;
  sec: string;
  [key: DMSKey]: string;
}

export interface LatLonDMSType {
  latitude: DMSType;
  longitude: DMSType;
  [key: LatLonDMSKey]: DMSType;
}

export type LocationStateType = 'follow' | 'show' | 'off';
export type TrackingStateType = 'on' | 'off';

export interface boundaryType {
  center: {
    latitude: number;
    longitude: number;
  };
  zoom: number;
  bounds: {
    north: number;
    south: number;
    west: number;
    east: number;
  };
}
export interface TileMapItemType {
  name: string;
  url: string;
  styleURL?: string;
  isVector?: boolean;
  attribution: string;
  transparency: number;
  overzoomThreshold: number;
  highResolutionEnabled: boolean;
  minimumZ: number;
  maximumZ: number;
  flipY: boolean;
  tileSize?: number;
  isGroup?: boolean;
  groupId?: string;
  expanded?: boolean;
}

export interface TileMapType extends TileMapItemType {
  id: string;
  maptype: MapType;
  visible: boolean;
  boundary?: boundaryType;
  encryptKey?: string;
  redraw?: boolean;
  /** 複数ページの PDF から作ったページ地図の、元の地図（ダウンロードした項目）の id */
  pdfSourceId?: string;
  /** 複数ページの PDF から作ったページ地図のページ番号（1始まり） */
  pdfPage?: number;
}

export type MapPresetType = {
  presetId: string;
  presetName: string;
  map: Omit<TileMapType, 'id'>;
};

export type LayerPresetType = {
  presetId: string;
  presetName: string;
  //全ユーザーに開放するプリセット（未指定は組織アカウント限定）。
  //辞書などの限定データを含まない汎用プリセットに付ける
  isPublic?: boolean;
  // 同梱データ（PRESET_LAYER_DATAのキー）。指定するとレイヤ保存時にデータも投入される
  dataKey?: string;
  // dictionaryはSTRING_DICTIONARYフィールドの辞書語彙。適用時に新フィールドIDで辞書DBへ登録される
  // codeFieldNameはコードの入れ先をフィールド名で指定する。適用時に新しいフィールドIDへ解決される
  layer: Omit<LayerType, 'id' | 'field' | 'dictionaryFieldId'> & {
    field: (Omit<FieldType, 'id' | 'codeFieldId'> & { dictionary?: string[]; codeFieldName?: string })[];
  };
};

export interface TileRegionType {
  id: string;
  tileMapId: string;
  coords: [
    { latitude: number; longitude: number },
    { latitude: number; longitude: number },
    { latitude: number; longitude: number },
    { latitude: number; longitude: number },
  ];
  centroid: {
    latitude: number;
    longitude: number;
  };
  // ダウンロード未完了の状態。undefined = 完了（既存レコードとの後方互換のためoptional）
  status?: 'downloading' | 'paused';
  // ダウンロード開始時のズーム。再開時のタイル集合の再計算に必要
  zoom?: number;
}

export interface PhotoType {
  id: string;
  name: string;
  uri: string | null | undefined;
  url: string | null;
  key: string | null;
  width: number;
  height: number;
  thumbnail: string | null;
}

export interface SelectedPhotoType extends PhotoType {
  index: number;
  fieldName: string;
  hasLocal: boolean;
}

export interface ProjectType {
  id: string;
  name: string;
  members: { uid: string | null; email: string; verified: VerifiedType; role: RoleType }[];
  ownerUid: string;
  adminsUid: string[];
  membersUid: string[];
  abstract: string;
  storage: { count: number };
  encryptedAt?: Date;
  settingsEncryptedAt?: Date;
  /** 暗号方式（平文フィールド由来）。未設定は従来のグループ暗号として扱う。 */
  cryptoScheme?: 'group' | 'dek';
  /** アーカイブ済みか（平文フィールド由来）。true のとき既定の一覧・読み込みから除外する。 */
  archived?: boolean;
  // Grouping properties
  isGroup?: boolean;
  groupId?: string;
  expanded?: boolean;
}

export interface ProjectSettingsType {
  updatedAt: string;
  mapType: MapType;
  mapRegion: RegionType;
  layers: LayerType[];
  tileMaps: TileMapType[];
  plugins: Record<string, unknown>;
}

export interface SettingsType {
  tutrials: Tutrials;
  updatedAt: string;
  role: RoleType | undefined;
  mapType: MapType;
  mapRegion: RegionType;
  isSettingProject: boolean;
  isSynced: boolean;
  isOffline: boolean;
  tileRegions: TileRegionType[];
  projectId: string | undefined;
  projectName: string | undefined;
  //開いているプロジェクトの状態がどのアカウントのものか。取りやめられないログアウトやセッション切れの後に
  //別の人がログインしたとき、前の人のプロジェクトを開いたまま引き継がないよう照合する（A-M1）。旧データはキーがない
  projectSessionUid?: string;
  projectRegion: RegionType;
  memberLocation: MemberLocationType[];
  isEditingRecord: boolean;
  isEditingLayer: boolean;
  isEditingMap: boolean;
  selectedRecord:
    | {
        layerId: string;
        record: RecordType;
      }
    | undefined;
  plugins: Record<string, unknown>;
  // photosToBeDeleted: {
  //   projectId: string;
  //   layerId: string;
  //   userId: string;
  //   photoId: string;
  // }[];
  mapListURL: string;
  mapList: TileMapItemType[];
  gpsAccuracy: GpsAccuracyType;
  //位置情報ライブラリの診断ログを端末に残すか（端末ローカル）。未設定はオフ
  gpsDiagnosticLog?: boolean;
  //外部GNSS受信機とNTRIPの接続設定（端末ローカル）。未設定の既存ユーザーはキーがないためoptional
  externalGnss?: ExternalGnssSettingsType;
  agreedTermsVersion: string;
  lastSeenVersion: string;
  currentInfoTool: InfoToolType;
  proximityAlert: ProximityAlertSettingsType;
  //レイヤごとの「レコード追加時に現在地を付与するか」（端末ローカル設定。プロジェクト設定には同期しない）
  addLocationPerLayer?: { [layerId: string]: boolean };
  //位置トグルのロック（記録後に自動OFFしない）。端末ローカル設定
  lockLocationPerLayer?: { [layerId: string]: boolean };
  //データ一覧の絞り込み条件。解除するまで保持するため画面の再表示をまたいで残す（fieldNameが空なら全フィールド）
  dataFilterPerLayer?: { [layerId: string]: { text: string; fieldName: string } };
  //外部GNSSの軌跡を初めて保存したときに軌跡レイヤを「測位品質」の色分けへ切り替え済みか（一度だけ行う）。端末ローカル
  trackGnssColorAutoApplied?: boolean;
  //軌跡上に端末ライブラリの写真を表示するか。既存ユーザーの永続化済みsettingsにはキーがないためoptional（未定義=ON）
  isTrackPhotoVisible?: boolean;
  //写真フィールドのカメラ撮影中（Android）。カメラ起動中にActivityが破棄されReactツリーが作り直されても
  //撮影結果を回収して同じレコードに付けられるよう、どこで撮影中かを残す。撮影が戻ってきたら消す
  pendingPhotoCapture?: PendingPhotoCaptureType;
}

export interface ExternalGnssSettingsType {
  baudRate: number;
  // ポールの長さ（地面からアンテナ位相中心まで）[m]。受信機の標高から引く
  antennaHeight: number;
  // 軌跡の記録方法。all=1秒ごとすべて、adaptive=精度に合わせて間引く、distance=trackDistance[m]で間引く
  // （追加前の設定にはキーがないためoptional。未定義はadaptive）
  trackMode?: 'all' | 'adaptive' | 'distance';
  trackDistance?: number;
  // 最後に接続した受信機と、次回から自動で接続し直すか（「切断」を押すとfalse）
  lastDevice?: ExternalGnssDeviceType;
  autoConnect?: boolean;
  // RAW記録でNTRIPの補正（RTCM）もファイルに残すか（追加前の設定にはキーがない。未定義はtrue）
  rawLogCorrections?: boolean;
  ntrip: NtripSettingsType;
}

export type ExternalGnssDeviceType =
  | { type: 'usb'; vendorId: number; productId: number; name: string }
  | { type: 'ble'; address: string; name: string }
  // Bluetoothクラシック（SPP）。Androidのみ
  | { type: 'spp'; address: string; name: string };

export interface NtripSettingsType {
  enabled: boolean;
  host: string;
  port: number;
  mountpoint: string;
  username: string;
  // パスワードはキーチェーンに置く（redux-persistに平文で残さない）
  version: 'v1' | 'v2';
  sendGga: boolean;
  ggaIntervalSec: number;
}

export interface PendingPhotoCaptureType {
  layerId: string;
  recordId: string;
  fieldName: string;
  // 撮影直前の編集中の下書き。Activityが破棄されるとデータ編集画面の状態（先に付けた写真や未保存の入力）が
  // 失われるため、復帰時にこれを土台に撮影した写真を足して保存する。旧版が残した記録にはない
  draft?: PhotoCaptureDraftType;
}

export interface PhotoCaptureDraftType {
  record: RecordType;
  // 未保存の編集があったか（写真を足していなくても入力を変えていればtrue）
  isEditing: boolean;
  // 編集中に足した写真（保存せずに終わると孤児になる）と外した写真（保存したらファイルを消す）
  temporaryAddedPhotoList: { photoId: string; uri: string }[];
  temporaryDeletePhotoList: { photoId: string; uri: string }[];
}

export interface RegionType {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
  zoom: number;
  bearing?: number;
  pitch?: number;
  altitude?: number;
}

export type AppLanguageType = 'ja' | 'en';

export interface ProximityAlertSettingsType {
  enabled: boolean;
  targetLayerIds: string[];
  distanceThreshold: number; // メートル単位、デフォルト10
}

export interface ActionType {
  type: string;
  value: unknown;
}

export interface ProjectFS {
  ownerUid: string;
  adminsUid: string[];
  membersUid: string[];
  encdata: string[];
  encryptedAt: Timestamp;
  storage?: { count: number };
  /** レガシー: 旧課金機能のFirestoreフィールド。既存ドキュメントに残存するため、読み込み時の除外用に型だけ残す。 */
  license?: string;
  /** 暗号方式。未設定/'group' は従来の Virgil グループ暗号、'dek' はエンベロープ暗号（管理者追加可）。 */
  cryptoScheme?: 'group' | 'dek';
  /** DEK 公開鍵（base64・平文保存可）。cryptoScheme === 'dek' のときデータ暗号化に使う。 */
  dekPublicKey?: string;
  /** アーカイブ済みフラグ（平文）。true のとき既定の一覧・読み込みから除外する。 */
  archived?: boolean;
}
export type UpdateProjectFS = Omit<ProjectFS, 'ownerUid'>;

/**
 * projects/{projectId}/keys/{uid} の形。
 * DEK 秘密鍵を当該メンバーの公開鍵でラップしたもの（エンベロープ暗号）。
 */
export interface ProjectKeyFS {
  /** DEK 秘密鍵を当該メンバーの公開鍵でラップした文字列 */
  encDek: string;
  /** ラップを実行したユーザー（unwrap 時の署名検証に使う） */
  wrapperUid: string;
  encryptedAt: Timestamp;
}

export interface ProjectSettingsFS {
  editorUid: string;
  encdata: string[];
  encryptedAt: Timestamp;
}

/**
 * publicKeys/{uid} の形。ユーザー識別鍵の公開鍵台帳（Virgil Cards の後継）。
 * 書き込みは Rules で本人のみに制限。DEK のラップ/署名検証に使う。
 */
export interface PublicKeyFS {
  /** base64 エクスポート済み公開鍵 */
  publicKey: string;
  /** 鍵世代。初回=1、鍵リセット（ローテーション）で+1。Rules で巻き戻し禁止 */
  keyVersion: number;
  /** Virgil カードのエクスポート文字列（移行期の監査用。検証には使わない） */
  card?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/**
 * publicKeys/{uid}/history/{keyVersion} の形。ローテーションで退避した旧世代の公開鍵。
 * ローテーション前に作られたラップの署名検証フォールバックに使う。
 */
export interface PublicKeyHistoryFS {
  publicKey: string;
  keyVersion: number;
  createdAt: Timestamp;
  rotatedAt: Timestamp;
}

export interface DataFS {
  userId: string;
  layerId: string;
  permission: PermissionType | 'TEMPLATE';
  encdata: string[];
  encryptedAt: Timestamp;
  chunkIndex: number;
  /** この世代（同一encryptedAtのアップロード1回分）の総チャンク数。読み側の世代完全性判定に使う。レガシーdocには無い。 */
  chunkCount?: number;
  /** このdocの暗号方式の印。'dek'ならDEKで暗号化済み。無印は旧グループ暗号または印付与開始前のDEK書き込み。 */
  cryptoScheme?: 'dek';
}

export interface PositionFS {
  encdata: string[];
  encryptedAt: Timestamp;
}

export type DrawLineType = {
  id: string;
  layerId: string | undefined;
  record: RecordType | undefined;
  xy: Position[];
  latlon: Position[];
  properties: string[];
  style?: DrawLineStyleType;
  //このストロークにだけ入れる属性（飛翔図で記号を置いた直後に選ぶ詳細）。保存時にレコードへ入る
  fieldValues?: { [fieldName: string]: string };
};

//手書きペン（HANDWRITING_LINE/HANDWRITING_POLYGON）のストローク個別スタイル。
//保存時に_strokeColor等の隠しフィールドへ書き込まれ、マップメモのレコードと互換になる
export type DrawLineStyleType = {
  strokeColor: string;
  strokeWidth: number;
  strokeStyle: string; //矢印スタイル(ArrowStyleType) or ブラシ種別 or ''
  stamp: string; //スタンプ種別 or ''
  zoom: number;
  groupId?: string; //スナップ先。セッション内ストロークのid or 保存済みレコードのid
};

//手書きペンのサブツール（LINEタブのみSTAMP/BRUSHを許可）
//ERASERは行動記号（ブラシ・スタンプ）だけを消す道具。線そのものは消さない
export type HandwritingSubToolType = 'PEN' | 'ERASER' | StampType | BrushType;

//ツールパレットの1ボタン。「道具＋設定」を1つにまとめ、タップだけで持ち替えられるようにする
//レイヤの用途。飛翔図＝ライン、植生図＝ポリゴンで使う
export type ToolPaletteType = 'HISYOU' | 'VEGETATION';

export type ToolPaletteItemType = {
  id: string;
  label: string;
  //ツールバーのボタンに出す短い名前（幅40pxに収まらない長い名前のとき）。一覧ではlabelを使う
  shortLabel?: string;
  icon: string;
  //道具を持ち替えるボタン（飛翔図のペン・ブラシ・スタンプ）で使う
  subTool?: HandwritingSubToolType;
  //属性を選ぶボタン。押すとこのフィールドの値を選び、次に描くオブジェクトへ入る
  //（植生図の区分、飛翔図の種名・性別・齢）
  fieldName?: string;
  fieldValue?: string;
  //選択肢に紐づくコード（「<属性名>コード」のフィールドへ一緒に入る）
  fieldCode?: string;
  //値ごとの色（色分け設定のcolorListから引く）
  colorHex?: string;
  //道具をまとめたボタン（行動範囲＝ブラシ、行動位置＝スタンプ）。押すと中から選ぶ
  options?: ToolPaletteItemType[];
  //編集中の線が無くても使える道具。単独のレコードとして保存され、属性は事前選択の値が入る
  allowWithoutObject?: boolean;
  penWidth?: PenWidthType;
  arrowStyle?: ArrowStyleType;
  //区分ごとに色を変える用途（植生図など）。指定するとアイコンをこの色で表示する
  color?: { hue: number; sat: number; val: number; alpha: number };
  //消しゴムはマップメモのツールとして動くため、種別をここで指定する（subToolは無視される）
  eraser?: MapMemoToolType;
};

//手書きペンの描画スタイル（containerがマップメモの設定値から組み立てて渡す）
export type HandwritingPenStyleType = {
  strokeColor: string;
  strokeWidth: number;
  arrowStyle: ArrowStyleType;
  isStraightStyle: boolean;
  snapWithLine: boolean;
};
export type UndoLineType = {
  index: number;
  latlon: Position[];
  latlonList?: Position[][];
  //一括変形の対象をidで対応付ける控え（配列の順序が変わっても別の地物を壊さない）
  latlonEntries?: { id: string; latlon: Position[] }[];
  action: UndoActionType;
  //消した行動記号を戻すための控え（DELETE_SYMBOL用）。セッション中のものと保存済みのものがある
  deletedLine?: DrawLineType;
  deletedRecord?: {
    layerId: string;
    userId: string | undefined;
    record: RecordType;
    //記号を消したときに親の飛翔線から外した行動の値（戻すときに親へ足し直す）
    //before/after は外す前後の親の値。親がまだ after なら before をそのまま戻す（値の並び順を変えない）
    parentBehavior?: {
      userId: string | undefined;
      parentId: string;
      fieldName: string;
      value: string;
      before: string;
      after: string;
    };
    //消したときに親の飛翔線があったか。あった親がその後消されていたら、記号だけ戻すと一覧に出ない孤児になる
    parentId?: string;
  };
};

export type PointToolType = keyof typeof POINTTOOL;
export type LineToolType = keyof typeof LINETOOL;
export type PolygonToolType = keyof typeof POLYGONTOOL;
export type DrawToolType = keyof typeof DRAWTOOL;
export type InfoToolType = keyof typeof INFOTOOL;
export type SelectionToolType = keyof typeof SELECTIONTOOL;
export type InfoToolType = keyof typeof INFOTOOL;
export type MapMemoToolType = keyof typeof MAPMEMOTOOL;
//マップメモのツール大分類（設定タブ・ツールボタンのグループ単位）
export type MapMemoToolGroupType = 'PEN' | 'STAMP' | 'BRUSH' | 'ERASER';
export type PenWidthType = keyof typeof PEN_WIDTH;
export type StampType = keyof typeof STAMP;
export type BrushType = keyof typeof BRUSH;
export type UndoActionType = 'NEW' | 'EDIT' | 'EDIT_MULTI' | 'FINISH' | 'SELECT' | 'DELETE' | 'DELETE_SYMBOL';

export type HomeButtonType = keyof typeof HOME_BTN;
export type LayersButtonType = keyof typeof LAYERS_BTN;
export type FeatureButtonType = keyof typeof HOME_FEATURE_BTN;
export type AccountButtonType = keyof typeof HOME_ACCOUNT_BTN;

export type Tutrials = typeof TUTRIALS;

export type VerifiedType = 'OK' | 'HOLD' | 'NO_ACCOUNT';

export type RoleType = keyof typeof ROLETYPE;

export type FeatureType = keyof typeof FEATURETYPE;

export type ReturnFeatureRecordType<T> = T extends 'POINT'
  ? { editingLayer: LayerType | undefined; editingRecordSet: PointRecordType[] }
  : T extends 'LINE'
    ? { editingLayer: LayerType | undefined; editingRecordSet: LineRecordType[] }
    : T extends 'POLYGON'
      ? { editingLayer: LayerType | undefined; editingRecordSet: PolygonRecordType[] }
      : { editingLayer: undefined; editingRecordSet: undefined };

export type GeoJsonFeatureType =
  | 'POINT'
  | 'LINE'
  | 'POLYGON'
  | 'NONE'
  | 'MULTIPOINT'
  | 'MULTILINE'
  | 'MULTIPOLYGON'
  | 'CENTROID'
  | 'LINEEND';

export type FormatType = keyof typeof DATAFORMAT;
export type ColorTypesType = keyof typeof COLORTYPE;
export type ColorRampType = keyof typeof COLORRAMP;
export type PermissionType = keyof typeof PERMISSIONTYPE;
export type ExportType = keyof typeof EXPORTTYPE;
// エクスポートの結果。saved=デバイスへ保存済み（成功メッセージを表示）、
// shared=共有シートを表示した（実際に共有したかは取得不能なためメッセージを表示しない）、
// cancelled=ユーザーがキャンセル（成功・失敗どちらのメッセージも表示しない）
export type ExportResultType = 'saved' | 'shared' | 'cancelled' | 'error';
export type MapType = 'standard' | 'satellite' | 'hybrid' | 'terrain' | 'none';
export type AccountFormStateType =
  | 'selectLoginMethod'
  | 'loginUserAccount'
  | 'signupUserAccount'
  | 'deleteUserAccount'
  | 'updateUserProfile'
  | 'resetUserPassword'
  | 'changeUserPassword'
  | 'registEncryptPassword'
  | 'backupEncryptPassword'
  | 'changeEncryptPassword'
  | 'restoreEncryptKey'
  | 'resetEncryptKey'
  | 'migrateEncryptPassword'
  | 'deleteAllProjects';

export interface EcorisMapFileType {
  dataSet: DataType[];
  layers: LayerType[];
  settings: SettingsType;
  maps: TileMapType[];
}

export type PaperSizeType = 'A4' | 'A3' | 'A2' | 'A1' | 'A0';
export type ScaleType = '500' | '1000' | '1500' | '2500' | '5000' | '10000' | '25000' | '50000' | '100000';
export type PaperOrientationType = keyof typeof ORIENTATIONTYPE;
export type GpsAccuracyType = keyof typeof GPS_ACCURACY;

//ARROW_STARTは描画側だけが解釈する（古い版が終点に描くため、部分消去では作らず座標反転＋ARROW_ENDで保存する）
export type ArrowStyleType = 'NONE' | 'ARROW_END' | 'ARROW_BOTH' | 'ARROW_START';

// Cloud Data Management Types
export interface CloudDataSummaryItem {
  layerId: string;
  layerName: string;
  permission: PermissionType | 'TEMPLATE';
  userId: string;
  userName?: string;
  userEmail?: string;
  recordCount: number;
  lastUpdatedAt: Date;
  isOrphan: boolean;
}

export interface CloudDataGroup {
  type: 'user' | 'layer' | 'orphan';
  layerId: string;
  layerName: string;
  permission: PermissionType | 'TEMPLATE';
  userId?: string;
  userName?: string;
  userEmail?: string;
  lastUpdatedAt: Date;
}

// 階層構造用の型定義
export interface CloudDataItem {
  permission: PermissionType | 'TEMPLATE';
  userId?: string;
  userEmail?: string;
  lastUpdatedAt: Date;
}

export interface CloudLayerGroup {
  layerId: string;
  layerName: string;
  isOrphan: boolean;
  dataItems: CloudDataItem[];
  lastUpdatedAt: Date;
}

export interface CloudDataDeleteTarget {
  layerId: string;
  permission: PermissionType | 'TEMPLATE';
  userId?: string;
}
