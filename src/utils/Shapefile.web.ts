import initGdalJs from 'gdal3.js';
import { ulid } from 'ulid';
import { FeatureCollection, GeoJsonProperties, Geometry } from 'geojson';
import { buildShx, detectDbfEncoding, SHAPEFILE_EXTS, ShapefileExt } from './shapefileSet';

export type ShapefileParts = Partial<Record<ShapefileExt, Uint8Array>>;

export type ShapefileConversion = {
  geojson: FeatureCollection<Geometry | null, GeoJsonProperties>;
  // .prj が無いと座標系が分からず、座標は変換せずそのまま返している
  hasPrj: boolean;
};

export const isShapefileImportSupported = true;

type GdalFS = { unlink: (path: string) => void };

const toError = (e: unknown): Error => {
  if (e instanceof Error) return e;
  const first: unknown = Array.isArray(e) ? e[0] : e;
  if (typeof first === 'object' && first !== null && 'message' in first) {
    return new Error(String((first as { message: unknown }).message));
  }
  return new Error(typeof first === 'string' ? first : JSON.stringify(first));
};

/**
 * シェープファイル1組をGDAL（WebAssembly）で緯度経度のGeoJSONに変換する。
 * マルチパートは1パート1フィーチャーに分ける（PolygonとMultiPolygonが混ざると、取り込みで別々のレイヤに分かれるため）
 */
export const convertShapefileToGeoJson = async (source: ShapefileParts): Promise<ShapefileConversion> => {
  if (source.shp === undefined) throw new Error('no .shp file');
  // .shx が無いとGDALは開けないため、.shp から作って補う
  const parts: ShapefileParts = source.shx === undefined ? { ...source, shx: buildShx(source.shp) } : source;
  // 設定はPDF取り込み（PDF.web.ts）と揃える。gdal3.jsは最初の呼び出しの設定で初期化したものを使い回す
  const Gdal = await initGdalJs({ path: 'static', useWorker: false });
  const fs = (Gdal as unknown as { Module?: { FS?: GdalFS } }).Module?.FS;

  // GDALの仮想ファイルシステムには前回までのファイルが残る。同じ名前で書くと、今回は無い .prj や .cpg を
  // 前回のファイルから拾ってしまうため、取り込みごとに別の名前にする
  const base = `shp_${ulid().toLowerCase()}`;
  // gdal3.jsは渡した順に開き、同じ名前の2つ目以降は開かない。.shp を先頭にして .dbf 単体として開かれないようにする
  const exts = SHAPEFILE_EXTS.filter((ext) => parts[ext] !== undefined);
  const files = exts.map((ext) => new File([parts[ext] as BlobPart], `${base}.${ext}`));

  const hasPrj = parts.prj !== undefined;
  const encoding = parts.cpg === undefined && parts.dbf !== undefined ? detectDbfEncoding(parts.dbf) : undefined;
  const outputName = `${base}_out`;
  try {
    // 型定義は FileList だが、実装は File の配列も受け付ける
    const opened = await Gdal.open(
      files as unknown as FileList,
      encoding === undefined ? [] : [`ENCODING=${encoding}`]
    ).catch((e) => {
      throw toError(e);
    });
    const dataset = opened.datasets[0];
    if (dataset === undefined) throw toError(opened.errors);
    try {
      const options = ['-f', 'GeoJSON', '-explodecollections', ...(hasPrj ? ['-t_srs', 'EPSG:4326'] : [])];
      const output = await Gdal.ogr2ogr(dataset, options, outputName).catch((e) => {
        throw toError(e);
      });
      const bytes = await Gdal.getFileBytes(output);
      const geojson = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as FeatureCollection<
        Geometry | null,
        GeoJsonProperties
      >;
      // 緯度経度に変換済み。crsメンバーは取り込み側の座標系チェックに不要
      delete (geojson as { crs?: unknown }).crs;
      return { geojson, hasPrj };
    } finally {
      await Gdal.close(dataset);
    }
  } finally {
    // 大きなファイルをメモリ上の仮想ファイルシステムに残さない
    for (const path of [...exts.map((ext) => `/input/${base}.${ext}`), `/output/${outputName}.geojson`]) {
      try {
        fs?.unlink(path);
      } catch {
        // 作られていないファイルは無視する
      }
    }
  }
};
