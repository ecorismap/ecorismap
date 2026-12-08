/** アプリの src/types/index.d.ts から、コネクタが読む部分だけを写した型。 */

export type TimestampLike = { seconds: number; nanoseconds: number };

export type Permission = 'PRIVATE' | 'PUBLIC' | 'COMMON' | 'TEMPLATE';

export type ProjectFS = {
  ownerUid: string;
  adminsUid: string[];
  membersUid: string[];
  encdata: string[];
  encryptedAt: TimestampLike;
  cryptoScheme?: 'group' | 'dek';
  dekPublicKey?: string;
  archived?: boolean;
};

export type ProjectKeyFS = { encDek: string; wrapperUid: string; encryptedAt: TimestampLike };

export type ProjectSettingsFS = { editorUid: string; encdata: string[]; encryptedAt: TimestampLike };

export type DataFS = {
  userId: string;
  layerId: string;
  permission: Permission;
  encdata: string[];
  encryptedAt: TimestampLike;
  chunkIndex?: number;
  chunkCount?: number;
  cryptoScheme?: 'dek';
};

export type LocationType = {
  latitude: number;
  longitude: number;
  altitude?: number | null;
  accuracy?: number | null;
  timestamp?: number;
};

export type PhotoType = {
  id: string;
  name: string;
  url: string | null;
  key: string | null;
  /** 記録に入っている小さなサムネイル（data:image/jpeg;base64,...） */
  thumbnail?: string | null;
  width?: number;
  height?: number;
};

export type RecordType = {
  id: string;
  userId: string | undefined;
  displayName: string | null;
  coords: LocationType | LocationType[] | undefined;
  holes?: { [key: string]: LocationType[] };
  centroid?: LocationType;
  field: { [key: string]: string | number | PhotoType[] };
  updatedAt?: number;
  deleted?: boolean;
};

export type FieldType = { id: string; name: string; format: string; list?: { value: string }[] };

export type LayerType = {
  id: string;
  name: string;
  type: string;
  permission: string;
  field: FieldType[];
  groupId?: string;
};

/** projects/{id}.encdata を復号した中身（平文フィールド以外の ProjectType）。 */
export type ProjectBody = {
  name: string;
  abstract?: string;
  members?: { uid: string | null; email: string; role: string }[];
  isGroup?: boolean;
};

export type ProjectSettingsBody = { layers: LayerType[] };
