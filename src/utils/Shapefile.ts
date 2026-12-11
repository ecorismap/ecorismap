import { FeatureCollection, GeoJsonProperties, Geometry } from 'geojson';
import { ShapefileExt } from './shapefileSet';

export type ShapefileParts = Partial<Record<ShapefileExt, Uint8Array>>;

export type ShapefileConversion = {
  geojson: FeatureCollection<Geometry | null, GeoJsonProperties>;
  hasPrj: boolean;
};

// シェープファイルの取り込みはWeb版のみ（変換に使うGDALのWebAssembly版がブラウザでしか動かない）
export const isShapefileImportSupported = false;

export const convertShapefileToGeoJson = async (_parts: ShapefileParts): Promise<ShapefileConversion> => {
  throw new Error('invalid extension');
};
