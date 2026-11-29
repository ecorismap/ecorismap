import type { LayerType, LocationType, PhotoType, RecordType } from './types.js';

export type GeometryMode = 'full' | 'centroid' | 'none';
export type BBox = [west: number, south: number, east: number, north: number];

type Position = [number, number] | [number, number, number];
type Geometry =
  | { type: 'Point'; coordinates: Position }
  | { type: 'LineString'; coordinates: Position[] }
  | { type: 'Polygon'; coordinates: Position[][] };

export type Feature = {
  type: 'Feature';
  id: string;
  geometry: Geometry | null;
  properties: { [key: string]: unknown };
};

const toPosition = (c: LocationType): Position =>
  typeof c.altitude === 'number' ? [c.longitude, c.latitude, c.altitude] : [c.longitude, c.latitude];

const isLocation = (c: unknown): c is LocationType =>
  typeof c === 'object' &&
  c !== null &&
  typeof (c as LocationType).latitude === 'number' &&
  typeof (c as LocationType).longitude === 'number';

/** 記録の全頂点（範囲判定・代表点の計算用）。 */
const verticesOf = (record: RecordType): LocationType[] => {
  if (Array.isArray(record.coords)) return record.coords.filter(isLocation);
  return isLocation(record.coords) ? [record.coords] : [];
};

const closeRing = (ring: Position[]): Position[] => {
  if (ring.length === 0) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  return first[0] === last[0] && first[1] === last[1] ? ring : [...ring, first];
};

const fullGeometry = (record: RecordType, layerType: string): Geometry | null => {
  const vertices = verticesOf(record);
  if (vertices.length === 0) return null;
  if (layerType === 'POINT') return { type: 'Point', coordinates: toPosition(vertices[0]) };
  if (layerType === 'LINE') {
    return vertices.length >= 2 ? { type: 'LineString', coordinates: vertices.map(toPosition) } : null;
  }
  if (layerType === 'POLYGON') {
    if (vertices.length < 3) return null;
    const holes = Object.values(record.holes ?? {})
      .map((hole) => hole.filter(isLocation))
      .filter((hole) => hole.length >= 3)
      .map((hole) => closeRing(hole.map(toPosition)));
    return { type: 'Polygon', coordinates: [closeRing(vertices.map(toPosition)), ...holes] };
  }
  return null;
};

/** 代表点。面はアプリが持つ centroid、無ければ頂点の平均。 */
const representativePoint = (record: RecordType): Geometry | null => {
  if (isLocation(record.centroid)) return { type: 'Point', coordinates: toPosition(record.centroid) };
  const vertices = verticesOf(record);
  if (vertices.length === 0) return null;
  const lon = vertices.reduce((sum, v) => sum + v.longitude, 0) / vertices.length;
  const lat = vertices.reduce((sum, v) => sum + v.latitude, 0) / vertices.length;
  return { type: 'Point', coordinates: [lon, lat] };
};

/** 記録の頂点が1つでも範囲に入っていれば真（線・面が範囲をまたぐだけで頂点が入らない場合は拾わない）。 */
export const intersectsBBox = (record: RecordType, bbox: BBox): boolean => {
  const [west, south, east, north] = bbox;
  return verticesOf(record).some(
    (v) => v.longitude >= west && v.longitude <= east && v.latitude >= south && v.latitude <= north
  );
};

const isPhotoArray = (value: unknown): value is PhotoType[] => Array.isArray(value);

/**
 * 属性をClaudeへ渡す形にする。写真は復号鍵・URL・サムネイルを落とし、名前だけにする
 * （鍵とURLがそろうと、会話の外から写真を取り出せてしまうため）。
 */
export const sanitizeFields = (field: RecordType['field']): { [key: string]: unknown } => {
  const result: { [key: string]: unknown } = {};
  for (const [name, value] of Object.entries(field ?? {})) {
    result[name] = isPhotoArray(value) ? value.map((photo) => ({ photoName: photo?.name ?? null })) : value;
  }
  return result;
};

/** 属性の一致で絞る（文字列にそろえて比べる。写真の項目は対象外）。 */
export const matchesWhere = (record: RecordType, where: { [key: string]: string | number }): boolean =>
  Object.entries(where).every(([name, expected]) => {
    const actual = record.field?.[name];
    if (actual === undefined || isPhotoArray(actual)) return false;
    return String(actual) === String(expected);
  });

export const recordToFeature = (
  record: RecordType,
  layer: Pick<LayerType, 'type'>,
  owner: { userId: string; permission: string },
  mode: GeometryMode
): Feature => ({
  type: 'Feature',
  id: record.id,
  geometry: mode === 'none' ? null : mode === 'centroid' ? representativePoint(record) : fullGeometry(record, layer.type),
  properties: {
    ...sanitizeFields(record.field),
    _recordedBy: record.displayName ?? null,
    _userId: owner.userId,
    _permission: owner.permission,
    _updatedAt: typeof record.updatedAt === 'number' ? new Date(record.updatedAt).toISOString() : null,
    ...(mode !== 'full' ? { _vertexCount: verticesOf(record).length } : {}),
  },
});
