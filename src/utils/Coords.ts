import { cloneDeep } from 'lodash';
import {
  DMSType,
  DrawToolType,
  LatLonDMSKey,
  LatLonDMSType,
  LineRecordType,
  LocationType,
  PointRecordType,
  PolygonRecordType,
  RegionType,
} from '../types';
import * as turf from '@turf/turf';
import { MapRef } from 'react-map-gl/maplibre';
import MapView, { LatLng } from 'react-native-maps';
import fitCurve from 'fit-curve';
import { Platform } from 'react-native';
import { isMapRotated } from './mapHeadingStore';
import { Feature, GeoJsonProperties, Geometry, LineString, MultiPolygon, Point, Polygon, Position } from 'geojson';

export const toLatLonDMS = (location: LocationType): LatLonDMSType => {
  const latitude = decimal2dms(location.latitude);
  const longitude = decimal2dms(location.longitude);
  //console.log(lat,lon)
  //console.log(latitude,longitude)
  return { latitude: latitude, longitude: longitude };
};

export const decimal2dms = (val: number): DMSType => {
  const sign = val >= 0 ? 1 : -1;
  const value = Math.abs(val);
  let deg = parseInt(Math.trunc(value).toFixed(), 10);
  let min = parseInt(Math.trunc((value - deg) * 60).toFixed(), 10);
  let sec = parseFloat((((value - deg) * 60 - min) * 60).toFixed(3));

  if (sec === 60) {
    min++;
    sec = 0;
  }
  if (min === 60) {
    deg++;
    min = 0;
  }
  return { decimal: val.toString(), deg: (deg * sign).toString(), min: min.toString(), sec: sec.toString() };
};

export const dms2decimal = (deg: number, min: number, sec: number): number => {
  return Math.sign(deg) * (Math.abs(deg) + min / 60.0 + sec / 3600.0);
};

export const pointsToSvg = (points: Position[]) => {
  if (points.length < 1) return 'M 0,0';
  const initialValue = `M ${points[0][0]},${points[0][1]}`;
  const path =
    initialValue +
    ' ' +
    points
      .slice(1)
      .map((point) => `L ${point[0]},${point[1]}`)
      .join(' ');

  return path;
};

// ネイティブ2D地図が回転しているときの画面⇔メルカトルの対応。
// react-native-mapsのregionは回転した画面の外接矩形（緯度経度の範囲）なので、
// 外接矩形の幅 = W|cosθ| + H|sinθ| [px] からメルカトル/pxを逆算する。北が上ならundefined（従来の計算を使う）
const getRotatedFrame = (
  mapRegion: RegionType,
  mapSize: { width: number; height: number },
  left: number,
  right: number,
  top: number,
  bottom: number
): { cx: number; cy: number; mercPerPx: number; cos: number; sin: number } | undefined => {
  if (!isMapRotated(mapRegion.bearing)) return undefined;
  const rad = ((mapRegion.bearing as number) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const boundsWidthPx = mapSize.width * Math.abs(cos) + mapSize.height * Math.abs(sin);
  if (!(boundsWidthPx > 0)) return undefined;
  return { cx: (left + right) / 2, cy: (top + bottom) / 2, mercPerPx: (right - left) / boundsWidthPx, cos, sin };
};

export const xyToLatLon = (
  xy: Position,
  mapRegion: RegionType,
  mapSize: { width: number; height: number },
  mapViewRef: MapView | MapRef | null
): Position => {
  if (Platform.OS === 'web') {
    if (!mapViewRef) return [0, 0];
    const mapView = (mapViewRef as MapRef).getMap();
    const latLon = mapView.unproject([xy[0], xy[1]]);
    return [latLon.lng, latLon.lat];
  } else {
    const topleft = turf.toMercator([
      mapRegion.longitude - mapRegion.longitudeDelta / 2,
      mapRegion.latitude + mapRegion.latitudeDelta / 2,
    ]);
    const bottomRight = turf.toMercator([
      mapRegion.longitude + mapRegion.longitudeDelta / 2,
      mapRegion.latitude - mapRegion.latitudeDelta / 2,
    ]);
    const x = xy[0];
    const y = xy[1];
    const top = topleft[1];
    const bottom = bottomRight[1];
    const left = topleft[0];
    const right = bottomRight[0];
    const deltaX = right - left;
    const deltaY = top - bottom;

    const rotated = getRotatedFrame(mapRegion, mapSize, left, right, top, bottom);
    if (rotated) {
      const { cx, cy, mercPerPx, cos, sin } = rotated;
      const screenRight = (x - mapSize.width / 2) * mercPerPx;
      const screenUp = (mapSize.height / 2 - y) * mercPerPx;
      return turf.toWgs84([
        cx + screenRight * cos + screenUp * sin,
        cy - screenRight * sin + screenUp * cos,
      ]) as Position;
    }

    return turf.toWgs84([
      left + (x * deltaX) / mapSize.width,
      bottom + deltaY - (deltaY * y) / mapSize.height,
    ]) as Position;
  }
};

export const xyToLatLonObject = (
  xy: Position,
  mapRegion: RegionType,
  mapSize: { width: number; height: number },
  mapViewRef: MapView | MapRef | null
): LatLng => {
  const latLon = xyToLatLon(xy, mapRegion, mapSize, mapViewRef);
  return { longitude: latLon[0], latitude: latLon[1] };
};

export const xyArrayToLatLonArray = (
  xyArray: Position[],
  mapRegion: RegionType,
  mapSize: { width: number; height: number },
  mapViewRef: MapView | MapRef | null
): Position[] => {
  return xyArray.map((xy) => xyToLatLon(xy, mapRegion, mapSize, mapViewRef));
};
export const xyArrayToLatLonObjects = (
  xyArray: Position[],
  mapRegion: RegionType,
  mapSize: { width: number; height: number },
  mapViewRef: MapView | MapRef | null
): LatLng[] => xyArray.map((xy) => xyToLatLonObject(xy, mapRegion, mapSize, mapViewRef));

export const latLonToXY = (
  latlon: number[],
  mapRegion: RegionType,
  mapSize: { width: number; height: number },
  mapViewRef: MapView | MapRef | null
): Position => {
  if (Platform.OS === 'web') {
    if (!mapViewRef) return [0, 0];
    const mapView = (mapViewRef as MapRef).getMap();
    const p = mapView.project([latlon[0], latlon[1]]);
    return [p.x, p.y];
  } else {
    const topleft = turf.toMercator([
      mapRegion.longitude - mapRegion.longitudeDelta / 2,
      mapRegion.latitude + mapRegion.latitudeDelta / 2,
    ]);
    const bottomRight = turf.toMercator([
      mapRegion.longitude + mapRegion.longitudeDelta / 2,
      mapRegion.latitude - mapRegion.latitudeDelta / 2,
    ]);
    const p = turf.toMercator(latlon);
    const x = p[0];
    const y = p[1];
    const top = topleft[1];
    const bottom = bottomRight[1];
    const left = topleft[0];
    const right = bottomRight[0];
    const deltaX = right - left;
    const deltaY = top - bottom;

    const rotated = getRotatedFrame(mapRegion, mapSize, left, right, top, bottom);
    if (rotated) {
      const { cx, cy, mercPerPx, cos, sin } = rotated;
      const dx = x - cx;
      const dy = y - cy;
      const screenRight = dx * cos - dy * sin;
      const screenUp = dx * sin + dy * cos;
      return [mapSize.width / 2 + screenRight / mercPerPx, mapSize.height / 2 - screenUp / mercPerPx];
    }

    return [((x - left) * mapSize.width) / deltaX, ((top - y) * mapSize.height) / deltaY];
  }
};

export const latLonArrayToXYArray = (
  latLonArray: Position[],
  mapRegion: RegionType,
  mapSize: { width: number; height: number },
  mapViewRef: MapView | MapRef | null
): Position[] => latLonArray.map((latlon) => latLonToXY(latlon, mapRegion, mapSize, mapViewRef));

export const latLonObjectsToXYArray = (
  latLonObjects: LatLng[],
  mapRegion: RegionType,
  mapSize: { width: number; height: number },
  mapViewRef: MapView | MapRef | null
): Position[] => {
  return latLonObjects.map((latlon) => latLonToXY([latlon.longitude, latlon.latitude], mapRegion, mapSize, mapViewRef));
};
export const latLonObjectsToLatLonArray = (latLonObjects: { longitude: number; latitude: number }[]): Position[] =>
  latLonObjects.map((latlon) => [latlon.longitude, latlon.latitude]);

export const latlonArrayToLatLonObjects = (latLonArray: Position[]): LatLng[] =>
  latLonArray.map((latLon) => latlonToLatLonObject(latLon));

export const latlonToLatLonObject = (latLon: Position): LatLng => ({ longitude: latLon[0], latitude: latLon[1] });

export const deltaToZoom = (windowWidth: number, delta: { longitudeDelta: number; latitudeDelta: number }) => {
  //ToDo 常にlongitudeで計算するのか？
  let decimalZoom;
  if (delta.longitudeDelta < 0) {
    decimalZoom = Math.log2(360 * (windowWidth / 256 / (delta.longitudeDelta + 360)));
  } else {
    decimalZoom = Math.log2(360 * (windowWidth / 256 / delta.longitudeDelta));
  }
  return { decimalZoom, zoom: Math.floor(decimalZoom) };
};

export const zoomToDelta = (mapRef: MapRef): { latitudeDelta: number; longitudeDelta: number } => {
  //zoomしたあとに、boundsがうまく更新されない仕様のため、ラインを書く場合は、boundsを更新するために手動で動かす必要がある。

  const bounds = mapRef.getMap().getBounds();
  const latitudeDelta = bounds.getNorth() - bounds.getSouth();
  const longitudeDelta = bounds.getEast() - bounds.getWest();

  return {
    latitudeDelta: latitudeDelta === 0 ? 0.0001 : latitudeDelta,
    longitudeDelta: longitudeDelta === 0 ? 0.0001 : longitudeDelta,
  };
};

export const latLonDMS = (latLonDms: LatLonDMSType, isDecimal: boolean) => {
  //decimalからdms,dmsからdecimalを計算して更新する。
  const updatedLatLonDms = cloneDeep(latLonDms);
  const latlonTypes: LatLonDMSKey[] = ['latitude', 'longitude'];
  if (isDecimal) {
    const dmsType = 'decimal';
    for (const latlonType of latlonTypes) {
      const dms = decimal2dms(parseFloat(latLonDms[latlonType][dmsType]));
      updatedLatLonDms[latlonType].deg = dms.deg;
      updatedLatLonDms[latlonType].min = dms.min;
      updatedLatLonDms[latlonType].sec = dms.sec;
    }
  } else {
    for (const latlonType of latlonTypes) {
      const decimal = dms2decimal(
        parseFloat(updatedLatLonDms[latlonType].deg),
        parseFloat(updatedLatLonDms[latlonType].min),
        parseFloat(updatedLatLonDms[latlonType].sec)
      );
      updatedLatLonDms[latlonType].decimal = decimal.toString();
    }
  }
  return updatedLatLonDms;
};

export const splitTest = (p: Position) => {
  const point = turf.point(p);
  const line = turf.lineString([
    [0, 0],
    [1, 1],
  ]);
  return turf.lineSplit(line, point);
};

export const getSnappedPositionWithLine = (point: Position, line: Position[], options?: { isXY: boolean }) => {
  //turfの仕様？でスクリーン座標XYのままだと正確にスナップ座標を計算しないために、一旦、小さい値（緯度経度的）にして、最後に戻す
  let turfPoint;
  let turfLine;
  const ADJUST_VALUE = 1000.0;

  if (options?.isXY) {
    turfPoint = turf.point([point[0] / ADJUST_VALUE, point[1] / ADJUST_VALUE]);
    turfLine = turf.lineString(line.map((d) => [d[0] / ADJUST_VALUE, d[1] / ADJUST_VALUE]));
  } else {
    turfPoint = turf.point(point);
    turfLine = turf.lineString(line);
  }
  const snapped = turf.nearestPointOnLine(turfLine, turfPoint);
  let position;
  if (options?.isXY) {
    position = [snapped.geometry.coordinates[0] * ADJUST_VALUE, snapped.geometry.coordinates[1] * ADJUST_VALUE];
  } else {
    position = snapped.geometry.coordinates;
  }
  return {
    position: position,
    distance: snapped.properties.dist !== undefined ? snapped.properties.dist * ADJUST_VALUE : 999999,
    index: snapped.properties.index ?? -1,
    location: snapped.properties.location ?? -1,
  };
};

export const checkDistanceFromLine = (xyPoint: Position, xyLine: Position[], RANGE: number = 2000) => {
  if (xyLine.length < 2) return { isNear: false, index: -1, position: undefined };
  const snapped = getSnappedPositionWithLine(xyPoint, xyLine, { isXY: true });
  return { isNear: snapped.distance < RANGE, index: snapped.index, position: snapped.position };
};

export const findNearNodeIndex = (xyPoint: Position, xyLine: Position[]) => {
  try {
    const ADJUST_VALUE = 1000.0;
    const RESPONSE_AREA = 2000;
    if (xyLine.length < 2) return -1;
    const turfPoint = turf.point([xyPoint[0] / ADJUST_VALUE, xyPoint[1] / ADJUST_VALUE]);
    const turfLine = turf.lineString(xyLine.map((d) => [d[0] / ADJUST_VALUE, d[1] / ADJUST_VALUE]));
    const bufferPolygon = turf.buffer(turfPoint, RESPONSE_AREA / ADJUST_VALUE);
    if (bufferPolygon === undefined) return -1;
    const nodeIndex = turfLine.geometry.coordinates.findIndex((xy) =>
      turf.booleanPointInPolygon(turf.point(xy), bufferPolygon)
    );

    return nodeIndex;
  } catch (e) {
    return -1;
  }
};

export const isWithinPolygon = (xyPoint: Position, xyLine: Position[]) => {
  const ADJUST_VALUE = 1000.0;
  const turfPoint = turf.point([xyPoint[0] / ADJUST_VALUE, xyPoint[1] / ADJUST_VALUE]);
  const turfPolygon = turf.multiPolygon([[xyLine.map((d) => [d[0] / ADJUST_VALUE, d[1] / ADJUST_VALUE])]]);

  try {
    return turf.booleanWithin(turfPoint, turfPolygon) as boolean;
  } catch (e) {
    console.log(e);
    return false;
  }
};

export const isNearWithPlot = (xyPoint: Position, xyPlot: Position) => {
  try {
    const ADJUST_VALUE = 1000.0;
    const RESPONSE_AREA = Platform.OS === 'ios' ? 1000.0 : 1000.0;
    const turfPoint = turf.point([xyPoint[0] / ADJUST_VALUE, xyPoint[1] / ADJUST_VALUE]);
    const turfPlot = turf.point([xyPlot[0] / ADJUST_VALUE, xyPlot[1] / ADJUST_VALUE]);

    const bufferPolygon = turf.buffer(turfPoint, RESPONSE_AREA / ADJUST_VALUE);
    if (bufferPolygon === undefined) return false;
    return turf.booleanIntersects(bufferPolygon, turfPlot);
  } catch (e) {
    console.log(e);
    return false;
  }
};

export const isClosedPolygon = (lineXY: Position[]) => {
  if (lineXY.length < 4) return false;
  const first = lineXY[0];
  const last = lineXY[lineXY.length - 1];
  return first[0] === last[0] && first[1] === last[1];
};

export const dot = (a: Position, b: Position) => a.map((_, i) => a[i] * b[i]).reduce((m, n) => m + n);
export const calcInnerProduct = (pA: Position[], pB: Position[]) => {
  const vecA = [pA[1][0] - pA[0][0], pA[1][1] - pA[0][1]];
  const vecB = [pB[1][0] - pB[0][0], pB[1][1] - pB[0][1]];
  return dot(vecA, vecB);
};

/**
 * 修正ストロークを元のラインに合成する（フリーハンド修正）。
 * xyとlatlonを並行して合成し、元のラインの頂点はoriginal.latlonの値をそのまま保持する
 * （xyから再変換すると画面ピクセル解像度に丸められ精度が劣化するため）。
 * 新規に生じる点（修正ストローク・スナップ位置）のみtoLatLonで変換する。
 */
export const modifyLineWithSource = (
  original: { xy: Position[]; latlon: Position[] },
  modified: Position[],
  currentDrawTool: DrawToolType,
  toLatLon: (xy: Position) => Position
): { xy: Position[]; latlon: Position[]; junctions: number[] } => {
  //junctionsは元ラインと修正ストロークの接続点（出力配列内のインデックス）。
  //接続部の平滑化(smoothJunctions)に使う
  const noChange = { xy: original.xy, latlon: original.latlon, junctions: [] as number[] };
  if (modified.length < 2) return noChange;
  const startPoint = modified[0];
  const endPoint = modified[modified.length - 1];
  const firstPlot = original.xy[0];
  const lastPlot = original.xy[original.xy.length - 1];
  const startIsNearWithLast = isNearWithPlot(startPoint, lastPlot);
  const endIsNearWithFirst = isNearWithPlot(endPoint, firstPlot);
  const modifiedLatLon = modified.map(toLatLon);

  if (original.xy.length === 1) {
    if (isNearWithPlot(startPoint, firstPlot)) return { xy: modified, latlon: modifiedLatLon, junctions: [] };
  }

  const {
    isNear: startIsNear,
    index: startIndex,
    position: startPosition,
  } = checkDistanceFromLine(startPoint, original.xy, 1000);
  const {
    isNear: endIsNear,
    index: endIndex,
    position: endPosition,
  } = checkDistanceFromLine(endPoint, original.xy, 1000);

  //最初が離れている場合（修正にはならないのでありえない）
  if (!startIsNear || startPosition === undefined) return noChange;

  const firstXY = startIsNearWithLast ? original.xy : original.xy.slice(0, startIndex + 1);
  const firstLatLon = startIsNearWithLast ? original.latlon : original.latlon.slice(0, startIndex + 1);

  if (!endIsNear || endPosition === undefined) {
    //最後が離れている
    return {
      xy: [...firstXY, startPosition, ...modified.slice(1)],
      latlon: [...firstLatLon, toLatLon(startPosition), ...modifiedLatLon.slice(1)],
      junctions: [firstXY.length],
    };
  }
  //最初も最後も元のラインに近い場合
  if (endIsNearWithFirst && currentDrawTool === 'HANDWRITING_POLYGON') {
    //修正ラインの最後がオリジナルラインの最初にスナップ。閉じる。
    return {
      xy: [...firstXY, startPosition, ...modified.slice(1, -1), original.xy[0]],
      latlon: [...firstLatLon, toLatLon(startPosition), ...modifiedLatLon.slice(1, -1), original.latlon[0]],
      junctions: [firstXY.length],
    };
  }
  if (startIndex === endIndex) {
    //修正ラインがぐるっと一周
    return { xy: modified, latlon: modifiedLatLon, junctions: [] };
  }
  if (startIndex < endIndex) {
    //途中の修正。接続点は挿入したstartPositionとendPositionの位置
    return {
      xy: [
        ...original.xy.slice(0, startIndex + 1),
        startPosition,
        ...modified.slice(1, -1),
        endPosition,
        ...original.xy.slice(endIndex + 1),
      ],
      latlon: [
        ...original.latlon.slice(0, startIndex + 1),
        toLatLon(startPosition),
        ...modifiedLatLon.slice(1, -1),
        toLatLon(endPosition),
        ...original.latlon.slice(endIndex + 1),
      ],
      junctions: [startIndex + 1, startIndex + modified.length],
    };
  }
  if (startIndex > endIndex) {
    //終点が始点より前に戻る。ぐるっと円を書いた場合。
    if (currentDrawTool === 'HANDWRITING_POLYGON') {
      //ポリゴンの場合はポリゴンにする
      return {
        xy: [endPosition, ...original.xy.slice(endIndex + 1, startIndex + 1), startPosition, ...modified.slice(1)],
        latlon: [
          toLatLon(endPosition),
          ...original.latlon.slice(endIndex + 1, startIndex + 1),
          toLatLon(startPosition),
          ...modifiedLatLon.slice(1),
        ],
        junctions: [1 + (startIndex - endIndex)],
      };
    }
    //ラインの場合は終点のスナップは無いものとして処理
    return {
      xy: [...firstXY, startPosition, ...modified.slice(1)],
      latlon: [...firstLatLon, toLatLon(startPosition), ...modifiedLatLon.slice(1)],
      junctions: [firstXY.length],
    };
  }
  return { xy: [], latlon: [], junctions: [] };
};

//接続部の平滑化: この折れ角(度)以上（ほぼUターン）で接続した場合は意図的な折り返しとして丸めない
const JUNCTION_SMOOTH_ANGLE_DEG = 150;
//接続点の前後にこの距離(px)たどった範囲を丸め窓とする
const JUNCTION_WINDOW_PX = 24;

const distancePx = (a: Position, b: Position) => Math.hypot(a[0] - b[0], a[1] - b[1]);

//ポリラインに沿ったインデックスa→bの距離(px)
const pathDistancePx = (line: Position[], a: number, b: number): number => {
  let d = 0;
  for (let i = a; i < b; i++) d += distancePx(line[i], line[i + 1]);
  return d;
};

//接続部の折れ角（0=直進、180=Uターン）。j1へ入る向きとj2から出る向きを前後k点の平均方向で比較する
const junctionAngleDeg = (line: Position[], j1: number, j2: number, k = 3): number => {
  const i0 = Math.max(0, j1 - k);
  const i1 = Math.min(line.length - 1, j2 + k);
  if (i0 === j1 || i1 === j2) return 180;
  const v1 = [line[j1][0] - line[i0][0], line[j1][1] - line[i0][1]];
  const v2 = [line[i1][0] - line[j2][0], line[i1][1] - line[j2][1]];
  const m1 = Math.hypot(v1[0], v1[1]);
  const m2 = Math.hypot(v2[0], v2[1]);
  if (m1 === 0 || m2 === 0) return 180;
  const cos = Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / (m1 * m2)));
  return (Math.acos(cos) * 180) / Math.PI;
};

/**
 * p0→p1を接続点を制御点とするベジエで結んだ中間点列（両端点は含まない）。
 * 接続点が1つ(c1===c2)なら2次、2つなら3次ベジエ。どちらも両端で元のラインの向きに接する
 */
const roundCornerPoints = (p0: Position, c1: Position, c2: Position, p1: Position): Position[] => {
  const DIVISION = 12;
  const pts: Position[] = [];
  for (let i = 1; i < DIVISION; i++) {
    const t = i / DIVISION;
    if (c1 === c2) {
      const a = (1 - t) ** 2;
      const b = 2 * t * (1 - t);
      const c = t ** 2;
      pts.push([a * p0[0] + b * c1[0] + c * p1[0], a * p0[1] + b * c1[1] + c * p1[1]]);
    } else {
      const a = (1 - t) ** 3;
      const b = 3 * t * (1 - t) ** 2;
      const c = 3 * t ** 2 * (1 - t);
      const d = t ** 3;
      pts.push([a * p0[0] + b * c1[0] + c * c2[0] + d * p1[0], a * p0[1] + b * c1[1] + c * c2[1] + d * p1[1]]);
    }
  }
  return pts;
};

/**
 * 修正ストロークの接続部をなめらかに丸める。
 * 接続点の前後JUNCTION_WINDOW_PXの範囲を、接続点を制御点とするベジエで置き換える。
 * ベジエは両端で元のラインの向きに接するため、目に見える丸みと接線の連続性が両立する。
 * 隣接・近接する接続点（例: ポリゴンのシーム両端）は1つの丸め区間にまとめて一括で丸める。
 * ほぼUターン（JUNCTION_SMOOTH_ANGLE_DEG以上）で接続した場合のみ折り返しとしてそのまま維持する。
 * 置き換えた窓内の点はtoLatLonで再変換する（窓外の頂点は元のlatlonを保持）
 */
export const smoothJunctions = (
  xy: Position[],
  latlon: Position[],
  junctions: number[],
  toLatLon: (p: Position) => Position
): { xy: Position[]; latlon: Position[] } => {
  let outXY = xy;
  let outLatLon = latlon;
  const valid = junctions.filter((j) => j > 0 && j < xy.length - 1).sort((a, b) => a - b);
  //隣接インデックス、または丸め窓が重なるほど近い接続点は1つの丸め区間にまとめる
  const groups: number[][] = [];
  for (const j of valid) {
    const g = groups[groups.length - 1];
    if (g !== undefined) {
      const prev = g[g.length - 1];
      if (j - prev <= 1 || pathDistancePx(xy, prev, j) < 2 * JUNCTION_WINDOW_PX) {
        g.push(j);
        continue;
      }
    }
    groups.push([j]);
  }
  //後ろの区間から処理してインデックスのズレを防ぐ
  for (let gi = groups.length - 1; gi >= 0; gi--) {
    const j1 = groups[gi][0];
    const j2 = groups[gi][groups[gi].length - 1];
    if (junctionAngleDeg(outXY, j1, j2) >= JUNCTION_SMOOTH_ANGLE_DEG) continue;
    //丸め窓が隣の区間の窓と重ならないよう、区間同士の中点で範囲を区切る
    const lo = gi === 0 ? 0 : Math.ceil((groups[gi - 1][groups[gi - 1].length - 1] + j1) / 2);
    const hi = gi === groups.length - 1 ? outXY.length - 1 : Math.floor((j2 + groups[gi + 1][0]) / 2);
    let s = j1;
    for (let acc = 0; s > lo && acc < JUNCTION_WINDOW_PX; s--) acc += distancePx(outXY[s], outXY[s - 1]);
    let e = j2;
    for (let acc = 0; e < hi && acc < JUNCTION_WINDOW_PX; e++) acc += distancePx(outXY[e], outXY[e + 1]);
    if (s === j1 || e === j2) continue;
    const rounded = roundCornerPoints(outXY[s], outXY[j1], outXY[j2], outXY[e]);
    outXY = [...outXY.slice(0, s + 1), ...rounded, ...outXY.slice(e)];
    outLatLon = [...outLatLon.slice(0, s + 1), ...rounded.map(toLatLon), ...outLatLon.slice(e)];
  }
  return { xy: outXY, latlon: outLatLon };
};

/**
 * フリーハンドポリゴンを閉じる。閉じ目（終点→始点のシーム）の両端を接続部として扱い、
 * まとめてなめらかに丸める。Uターンでぶつけた場合はそのまま（かくっと）閉じる。
 * ポリゴンの頂点順は保持されるが、開始頂点はシーム平滑化の都合で回転する（GeoJSON的に等価）
 */
export const closeFreehandPolygonSeam = (
  xy: Position[],
  latlon: Position[],
  toLatLon: (p: Position) => Position
): { xy: Position[]; latlon: Position[] } => {
  const n = xy.length;
  //点数が少ない・xyとlatlonが不一致の場合は従来どおり直線で閉じる
  if (n < 6 || latlon.length !== n) {
    return { xy: [...xy, xy[0]], latlon: [...latlon, latlon[0]] };
  }
  //シームが配列の中央に来るよう回転し、シーム両端（終点と始点）を通常の接続部として丸める
  const rot = Math.floor(n / 2);
  const rotXY = [...xy.slice(n - rot), ...xy.slice(0, n - rot)];
  const rotLatLon = [...latlon.slice(n - rot), ...latlon.slice(0, n - rot)];
  const smoothed = smoothJunctions(rotXY, rotLatLon, [rot - 1, rot], toLatLon);
  return { xy: [...smoothed.xy, smoothed.xy[0]], latlon: [...smoothed.latlon, smoothed.latlon[0]] };
};

//複数ポイント選択時の変形フレーム。外接矩形＋回転ハンドル位置を返す
export const POINTS_TRANSFORM_FRAME_PADDING_PX = 20;
export const POINTS_TRANSFORM_HANDLE_OFFSET_PX = 40;
export const POINTS_TRANSFORM_HANDLE_RADIUS_PX = 14;

export const getPointsTransformFrame = (points: Position[]) => {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const pad = POINTS_TRANSFORM_FRAME_PADDING_PX;
  const minX = Math.min(...xs) - pad;
  const maxX = Math.max(...xs) + pad;
  const minY = Math.min(...ys) - pad;
  const maxY = Math.max(...ys) + pad;
  const center: Position = [(minX + maxX) / 2, (minY + maxY) / 2];
  const handle: Position = [center[0], minY - POINTS_TRANSFORM_HANDLE_OFFSET_PX];
  return { minX, maxX, minY, maxY, center, handle };
};

/**
 * 回転角つきの変形フレーム。現在の頂点群を-angleで逆回転して軸並行ボックスを求め、
 * 四隅・ハンドルを+angleで回転して返す。ボックスがオブジェクトと一緒に形を保ったまま回転する
 */
export const getRotatedPointsTransformFrame = (points: Position[], angle: number) => {
  const cx = points.reduce((sum, p) => sum + p[0], 0) / points.length;
  const cy = points.reduce((sum, p) => sum + p[1], 0) / points.length;
  const rotate = (theta: number) => {
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    return ([x, y]: Position): Position => {
      const vx = x - cx;
      const vy = y - cy;
      return [cx + vx * cos - vy * sin, cy + vx * sin + vy * cos];
    };
  };
  const derotated = angle === 0 ? points : points.map(rotate(-angle));
  const f = getPointsTransformFrame(derotated);
  const cornersAA: Position[] = [
    [f.minX, f.minY],
    [f.maxX, f.minY],
    [f.maxX, f.maxY],
    [f.minX, f.maxY],
  ];
  const rot = rotate(angle);
  return {
    corners: angle === 0 ? cornersAA : cornersAA.map(rot),
    center: angle === 0 ? f.center : rot(f.center),
    //ハンドルとその根本（枠上辺の中点）
    topMid: angle === 0 ? ([f.center[0], f.minY] as Position) : rot([f.center[0], f.minY]),
    handle: angle === 0 ? f.handle : rot(f.handle),
  };
};

//なげなわ選択の軌跡を閉じたリングにする（指を離した位置は始点に戻っていないのが普通のため）
const closeAreaRing = (areaLineCoords: Position[]): Position[] => {
  const first = areaLineCoords[0];
  const last = areaLineCoords[areaLineCoords.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) return areaLineCoords;
  return [...areaLineCoords, first];
};

export const selectPointFeaturesByArea = (pointFeatures: PointRecordType[], areaLineCoords: Position[]) => {
  try {
    const areaPolygon = turf.multiPolygon([[closeAreaRing(areaLineCoords)]]);
    return pointFeatures
      .map((feature) => {
        if (!feature.coords) return undefined;
        if (!feature.visible) return undefined;
        const featurePoint = turf.point([feature.coords.longitude, feature.coords.latitude]);
        const intersects = turf.booleanIntersects(featurePoint, areaPolygon);
        if (intersects) return feature;
      })
      .filter((d): d is PointRecordType => d !== undefined);
  } catch (e) {
    return [];
  }
};

export const selectLineFeaturesByArea = (lineFeatures: LineRecordType[], areaLineCoords: Position[]) => {
  try {
    const areaPolygon = turf.multiPolygon([[closeAreaRing(areaLineCoords)]]);
    return lineFeatures
      .map((feature) => {
        let featureLine;
        if (!feature.coords) return undefined;
        if (!feature.visible) return undefined;
        if (feature.coords.length === 1) {
          featureLine = turf.point([feature.coords[0].longitude, feature.coords[0].latitude]);
        } else if (feature.coords.length > 1) {
          featureLine = turf.lineString(feature.coords.map((c) => [c.longitude, c.latitude]));
        } else {
          return undefined;
        }

        //自前のbooleanIntersectsは境界の交差しか判定しないため、
        //なげなわに完全に内包される場合は頂点の内外判定で拾う
        const anyVertexInside = feature.coords.some((c) =>
          turf.booleanPointInPolygon(turf.point([c.longitude, c.latitude]), areaPolygon)
        );
        const intersects = anyVertexInside || booleanIntersects(featureLine, areaPolygon);
        if (intersects) return feature;
      })
      .filter((d): d is LineRecordType => d !== undefined);
  } catch (e) {
    //console.log(e);
    return [];
  }
};

export const selectPolygonFeaturesByArea = (polygonFeatures: PolygonRecordType[], areaLineCoords: Position[]) => {
  try {
    const areaPolygon = turf.multiPolygon([[closeAreaRing(areaLineCoords)]]);
    return polygonFeatures
      .map((feature) => {
        if (!feature.coords) return undefined;
        if (!feature.visible) return undefined;
        const featureRing = feature.coords.map((c) => [c.longitude, c.latitude]);
        const featurePolygon = turf.multiPolygon([[featureRing]]);
        //自前のbooleanIntersectsは境界の交差しか判定しない。
        //なげなわがポリゴンを内包する場合（頂点の内外判定）と、
        //なげなわがポリゴンの内側に完全に入る場合（なげなわ始点の内外判定）も拾う
        const anyVertexInside = featureRing.some((c) => turf.booleanPointInPolygon(turf.point(c), areaPolygon));
        const lassoInsideFeature = turf.booleanPointInPolygon(turf.point(areaLineCoords[0]), featurePolygon);
        const intersects = anyVertexInside || lassoInsideFeature || booleanIntersects(featurePolygon, areaPolygon);
        if (intersects) return feature;
      })
      .filter((d): d is PolygonRecordType => d !== undefined);
  } catch (e) {
    console.log(e);
    return [];
  }
};

export const selectPointFeatureByLatLon = (pointFeatures: PointRecordType[], pointCoords: Position, radius: number) => {
  try {
    const bufferPolygon = turf.buffer(turf.point(pointCoords), radius);
    const features = pointFeatures
      .map((feature) => {
        if (!feature.coords) return undefined;
        if (!feature.visible) return undefined;
        const featurePoint = turf.point([feature.coords.longitude, feature.coords.latitude]);
        if (bufferPolygon === undefined) return undefined;
        const intersects = turf.booleanIntersects(featurePoint, bufferPolygon);
        if (intersects) return feature;
      })
      .filter((d): d is PointRecordType => d !== undefined);

    if (features.length === 0) return undefined;
    return features[0];
  } catch (e) {
    console.log(e);
    return undefined;
  }
};

const isFeatureValid = (feature: LineRecordType): boolean =>
  Boolean(feature.coords && feature.visible && feature.coords.length > 0);

const createGeometry = (feature: LineRecordType) => {
  if (!feature.coords) return undefined;
  if (feature.coords.length === 1) {
    return turf.point([feature.coords[0].longitude, feature.coords[0].latitude]);
  }
  return turf.lineString(feature.coords.map((c) => [c.longitude, c.latitude]));
};

const checkPointIntersection = (
  point: Feature<Point, GeoJsonProperties>,
  polygon: Feature<Polygon | MultiPolygon, GeoJsonProperties>
): boolean => turf.booleanPointInPolygon(point, polygon);

export const selectLineFeatureByLatLon = (
  lineFeatures: LineRecordType[],
  pointCoords: Position,
  radius: number
): LineRecordType | undefined => {
  try {
    const bufferPolygon = turf.buffer(turf.point(pointCoords), radius);
    if (bufferPolygon === undefined) return undefined;
    const intersectingFeatures = lineFeatures.filter(isFeatureValid).filter((feature) => {
      const geometry = createGeometry(feature);
      if (!geometry) return undefined;
      if (turf.getType(geometry) === 'Point') {
        return checkPointIntersection(geometry as Feature<Point, GeoJsonProperties>, bufferPolygon);
      }
      const intersects = booleanIntersects(geometry, bufferPolygon);
      if (intersects) return feature;
    });
    return intersectingFeatures.length > 0 ? intersectingFeatures[0] : undefined;
  } catch (e) {
    console.error(e);
    return undefined;
  }
};

export interface NearestTrackPointResult {
  index: number;
  point: LocationType;
  interpolatedTimestamp?: number;
}

export const findNearestTrackPoint = (
  coords: LocationType[],
  pointCoords: Position,
  radius: number
): NearestTrackPointResult | undefined => {
  try {
    if (coords.length === 0) return undefined;
    if (coords.length === 1) {
      const dist = turf.distance(turf.point(pointCoords), turf.point([coords[0].longitude, coords[0].latitude]));
      return dist <= radius ? { index: 0, point: coords[0] } : undefined;
    }
    const line = turf.lineString(coords.map((c) => [c.longitude, c.latitude]));
    const snapped = turf.nearestPointOnLine(line, turf.point(pointCoords));
    //nearestPointOnLineのdistはkm単位。radiusはselectLineFeatureByLatLonのbufferと同じくkmとして扱う
    if (snapped.properties.dist === undefined || snapped.properties.dist > radius) return undefined;
    const startIndex = Math.min(snapped.properties.index ?? 0, coords.length - 2);
    const endIndex = startIndex + 1;
    const snappedPoint = turf.point(snapped.geometry.coordinates);
    const distToStart = turf.distance(snappedPoint, turf.point([coords[startIndex].longitude, coords[startIndex].latitude]));
    const distToEnd = turf.distance(snappedPoint, turf.point([coords[endIndex].longitude, coords[endIndex].latitude]));
    const index = distToStart <= distToEnd ? startIndex : endIndex;

    let interpolatedTimestamp: number | undefined;
    const startTimestamp = coords[startIndex].timestamp;
    const endTimestamp = coords[endIndex].timestamp;
    if (startTimestamp !== undefined && endTimestamp !== undefined) {
      const segmentLength = distToStart + distToEnd;
      const ratio = segmentLength > 0 ? distToStart / segmentLength : 0;
      interpolatedTimestamp = Math.round(startTimestamp + (endTimestamp - startTimestamp) * ratio);
    }
    return { index, point: coords[index], interpolatedTimestamp };
  } catch (e) {
    console.error(e);
    return undefined;
  }
};

export const selectPolygonFeatureByLatLon = (
  polygonFeatures: PolygonRecordType[],
  pointCoords: Position,
  radius: number,
  edgeOnly = false
) => {
  try {
    const bufferPolygon = turf.buffer(turf.point(pointCoords), radius);
    const features = polygonFeatures
      .map((feature) => {
        if (!feature.coords) return undefined;
        if (!feature.visible) return undefined;
        const featurePolygon = turf.multiPolygon([[feature.coords.map((c) => [c.longitude, c.latitude])]]);
        if (bufferPolygon === undefined) return undefined;
        //自前のbooleanIntersectsは境界の交差しか判定しないため、面の内側をタップしたときは
        //拾えない。タップ位置の内外判定を先に見る（枠線付近は従来どおり交差で拾う）
        //枠だけ（塗りなし）のポリゴンは見た目どおり枠線付近のタップだけで拾う
        const tapInsideFeature = !edgeOnly && turf.booleanPointInPolygon(turf.point(pointCoords), featurePolygon);
        const intersects = tapInsideFeature || booleanIntersects(featurePolygon, bufferPolygon);
        if (intersects) return feature;
      })
      .filter((d): d is PolygonRecordType => d !== undefined);

    if (features.length === 0) return undefined;
    //入れ子や重なりで複数当たったときは最小面積を選ぶ。
    //登録順の先頭を返すと、大きいポリゴンの中にある小さいポリゴンが一切選べなくなる
    return selectSmallestPolygonFeature(features);
  } catch (e) {
    console.log(e);
    return undefined;
  }
};

export const polygonFeatureArea = (feature: PolygonRecordType) => {
  if (!feature.coords) return Infinity;
  try {
    return turf.area(turf.multiPolygon([[feature.coords.map((c) => [c.longitude, c.latitude])]]));
  } catch (e) {
    return Infinity;
  }
};

/**
 * 複数のポリゴンが候補になったとき、面積が最小のものを返す。
 * 同じ面積なら先頭（登録順）を優先する
 */
export const selectSmallestPolygonFeature = <T extends PolygonRecordType>(features: T[]): T | undefined => {
  let smallest: T | undefined;
  let smallestArea = Infinity;
  for (const feature of features) {
    const area = polygonFeatureArea(feature);
    if (smallest === undefined || area < smallestArea) {
      smallest = feature;
      smallestArea = area;
    }
  }
  return smallest;
};

/**
 * 線を修正したときに、その線にぶら下がる記号（ブラシ・スタンプ）の位置を新しい線へ移す。
 * 元の線上での「始点からの距離の割合」を保ったまま、新しい線の同じ割合の位置へ置く。
 * これをしないと、線だけ動いて記号が元の場所に取り残される
 */
export const reprojectCoordsOnModifiedLine = (
  coords: Position[],
  oldLine: Position[],
  newLine: Position[]
): Position[] | undefined => {
  if (coords.length === 0 || oldLine.length < 2 || newLine.length < 2) return undefined;
  try {
    const oldLineString = turf.lineString(oldLine);
    const newLineString = turf.lineString(newLine);
    const oldLength = turf.length(oldLineString, { units: 'kilometers' });
    const newLength = turf.length(newLineString, { units: 'kilometers' });
    if (oldLength === 0 || newLength === 0) return undefined;
    return coords.map((coord) => {
      const snapped = turf.nearestPointOnLine(oldLineString, turf.point(coord));
      const location = snapped.properties.location ?? 0;
      const moved = turf.along(newLineString, (location / oldLength) * newLength, { units: 'kilometers' });
      return moved.geometry.coordinates;
    });
  } catch (e) {
    console.log('reproject error', e);
    return undefined;
  }
};

export const booleanNearEqual = (p1: Position, p2: Position) => {
  return Math.abs(p2[0] - p1[0]) <= 0.001 && Math.abs(p2[1] - p1[1]) <= 0.001;
};

export const simplifyWithTolerance = (points: Position[], tolerance: number): Position[] => {
  try {
    if (points.length < 3) return points;
    const simplified = turf.simplify(turf.lineString(points), { tolerance, highQuality: false });
    return simplified.geometry.coordinates as Position[];
  } catch (e) {
    console.log('simplify error', e);
    return points;
  }
};

export const simplify = (points: Position[]) => simplifyWithTolerance(points, 0.1);

export const calcDegreeRadius = (
  size: number,
  mapRegion: {
    latitude: number;
    longitude: number;
    latitudeDelta: number;
    longitudeDelta: number;
  },
  mapSize: { width: number; height: number }
) => Math.min(mapRegion.longitudeDelta / mapSize.width, mapRegion.latitudeDelta / mapSize.height) * size;

// export const calcLookAhed = (points: Position[], STRENGTH = 2200) => {
//   //距離と点数の比で適当に決める。1000倍したらちょうど良さそう？デバイスによるかも？
//   const lineLength = turf.length(turf.lineString(points));
//   //console.log(lineLength, points.length, (1000 * points.length) / lineLength);
//   const lookAhed = Math.floor((STRENGTH * points.length) / lineLength);
//   return lookAhed;
// };
// export const smoothingByBoyle = (points: Position[], lookAhead: number): number => {
//   //ref.
//   //https://github.com/giscan/Generalizer

//   let ppoint: Position;
//   let npoint: Position;
//   let last: Position;
//   let next = 1;
//   let i = 0;
//   let p = 0;
//   let c1 = 0;
//   let c2 = 0;

//   const n = points.length;

//   if (lookAhead < 2 || lookAhead > n) {
//     return n;
//   }
//   last = points[0];

//   c1 = 1 / (lookAhead - 1);
//   c2 = 1 - c1;

//   while (i < n - 2) {
//     p = i + lookAhead;
//     if (p >= n) {
//       p = n - 1;
//     }
//     ppoint = points[p];
//     ppoint = [ppoint[0] * c1, ppoint[1] * c1];
//     last = [last[0] * c2, last[1] * c2];
//     npoint = [last[0] + ppoint[0], last[1] + ppoint[1]];

//     points[next] = npoint;

//     next++;
//     i++;

//     last = npoint;
//   }

//   const idx = points.length - 1;
//   points[next] = [points[idx][0], points[idx][1]];

//   return points.length;
// };

// const getEdgeTangent = (p1: Position, p2: Position) => {
//   return [p2[0] - p1[0] + p2[0], p2[1] - p1[1] + p2[1]];
// };

// const getTangent = (points: Position[], a: number, i: number) => {
//   const p1 = points[i - 1];
//   const p2 = points[i + 1];
//   const p = [p2[0] - p1[0], p2[1] - p1[1]];
//   return [p[0] * a, p[1] * a];
// };

// const pointAdd = (a: Position, b: Position) => {
//   return [a[0] + b[0], a[1] + b[1]];
// };

// const pointScalar = (a: Position, k: number) => {
//   return [a[0] * k, a[1] * k];
// };

// const pointDist = (a: Position, b: Position) => {
//   return Math.sqrt((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]));
// };

const bezierToPositions = (curve: Position[]) => {
  const [p1, c1, c2, p2] = curve;
  const INTERPOLATION = 10;
  const points: number[][] = [];

  for (let i = 0; i <= INTERPOLATION; i++) {
    const t = (1.0 * i) / INTERPOLATION;
    const bx = (1 - t) ** 3 * p1[0] + 3 * t * (1 - t) ** 2 * c1[0] + 3 * t ** 2 * (1 - t) * c2[0] + t ** 3 * p2[0];
    const by = (1 - t) ** 3 * p1[1] + 3 * t * (1 - t) ** 2 * c1[1] + 3 * t ** 2 * (1 - t) * c2[1] + t ** 3 * p2[1];
    points.push([bx, by]);
  }
  return points;
};
export const smoothingByBezier = (points: Position[]): Position[] => {
  const bezierCurves = fitCurve(points, 3);
  return bezierCurves.map((curve) => bezierToPositions(curve)).flat();
};

export const calcLineMidPoint = (coords: LatLng[]) => {
  if (coords.length < 2) return undefined;
  const turfLine = turf.lineString(latLonObjectsToLatLonArray(coords));
  const lineLength = turf.length(turfLine);
  const midPoint = turf.along(turfLine, lineLength / 2);
  return { longitude: midPoint.geometry.coordinates[0], latitude: midPoint.geometry.coordinates[1] };
};

export const calcCentroid = (coords: LatLng[]) => {
  if (coords.length < 4) return undefined;
  return {
    longitude: coords.reduce((p, c) => p + c.longitude, 0) / coords.length,
    latitude: coords.reduce((p, c) => p + c.latitude, 0) / coords.length,
  };
};

export const isValidPoint = (xyLine: Position[]) => {
  return xyLine.length === 1;
};

export const isValidLine = (xyLine: Position[]) => {
  //1点のラインも認める。HISYOUTOOLのTOMARIがあるため
  return xyLine.length >= 1;
};

export const makeValidPolygon = (xyLine: Position[]) => {
  try {
    const uniqueXY = uniqueCoordinate(xyLine);
    const unkinkedPolygon = turf.unkinkPolygon(turf.multiPolygon([[uniqueXY]]));
    if (unkinkedPolygon.features.length === 1) {
      return xyLine;
    } else {
      return unkinkedPolygon.features[0].geometry.coordinates[0];
    }
  } catch (e) {
    console.log(e);
    return xyLine;
  }
};

function isPolygon(geometry: Geometry): geometry is Polygon {
  return geometry.type === 'Polygon';
}

export const makeBufferPolygon = (xyLine: Position[]): Position[] => {
  try {
    const ADJUST_VALUE = 1000.0;
    const turfPolygon = turf.polygon([xyLine.map((p) => [p[0] / ADJUST_VALUE, p[1] / ADJUST_VALUE])]);

    const bufferPolygon = turf.buffer(turfPolygon, 100 / ADJUST_VALUE);

    if (bufferPolygon === undefined) return xyLine;
    const geometry = bufferPolygon.geometry;
    if (isPolygon(geometry)) return xyLine;
    return geometry.coordinates[0].map((p: Position[]) => [Number(p[0]) * ADJUST_VALUE, Number(p[1]) * ADJUST_VALUE]);
  } catch (e) {
    console.log(e);
    return xyLine;
  }
};

const uniqueCoordinate = (coordinates: Position[]) => {
  return Array.from(new Set(coordinates.map((a) => a.join('|'))), (s) => s.split('|').map(Number));
};

export const isValidPolygon = (xyLine: Position[]) => {
  return turf.booleanValid(turf.multiPolygon([[xyLine]]));
};

export function checkRingsClose(geom: Position[]) {
  return geom[0][0] === geom[geom.length - 1][0] || geom[0][1] === geom[geom.length - 1][1];
}

export function checkRingsForSpikesPunctures(geom: Position[]) {
  for (let i = 0; i < geom.length - 1; i++) {
    const point = geom[i];
    for (let ii = i + 1; ii < geom.length - 2; ii++) {
      const seg = [geom[ii], geom[ii + 1]];
      if (turf.booleanPointOnLine(point, turf.lineString(seg))) return true;
    }
  }
  return false;
}

export function getMetersPerPixelAtZoomLevel(latitude: number, currentZoomLevel: number) {
  const metersPerPx = (156543.03392 * Math.cos((latitude * Math.PI) / 180)) / Math.pow(2, currentZoomLevel);
  return metersPerPx;
}

export function webMercatorToLatLon(mercator: { x: number; y: number }): { longitude: number; latitude: number } {
  const latlon = turf.toWgs84([mercator.x, mercator.y]);
  return { longitude: latlon[0], latitude: latlon[1] };
}

export const getSnappedLine = (start: Position, end: Position, line: Position[]) => {
  const ADJUST_VALUE = 1000.0;
  const adjustedStartPt = turf.point([start[0] / ADJUST_VALUE, start[1] / ADJUST_VALUE]);
  const adjustedEndPt = turf.point([end[0] / ADJUST_VALUE, end[1] / ADJUST_VALUE]);
  const adjustedLine = turf.lineString(line.map((d) => [d[0] / ADJUST_VALUE, d[1] / ADJUST_VALUE]));
  const sliced = turf.lineSlice(adjustedStartPt, adjustedEndPt, adjustedLine);
  const snappedLine = sliced.geometry.coordinates.map((d) => [d[0] * ADJUST_VALUE, d[1] * ADJUST_VALUE]);
  // snappedLine[0] = start;
  // snappedLine[snappedLine.length - 1] = end;

  return snappedLine;
};

/**
 * 矢印スタイルのペンストローク（スクリーン座標）を整形する。
 * ハネ切り・ベジエ平滑化・間引きで矢印の向きを綺麗にする（マップメモのペンと手書きペンで共用）
 */
export const refineArrowStroke = (lineXY: Position[], simplifyTolerancePx: number): Position[] => {
  let xy = lineXY;
  if (xy.length > 8) {
    //ハネ切りは矢印の向きを守るための処理
    xy = xy.slice(2, -2);
    xy = trimHane(xy, 50); // 角度閾値は50°くらいから調整
  }
  xy = smoothingByBezier(xy);
  xy = simplifyWithTolerance(xy, simplifyTolerancePx);
  return xy;
};

export const calcArrowAngle = (xy: Position[]) => {
  if (xy.length < 2) return undefined; // 点が2つ未満の場合は計算不可

  let vectorX = 0;
  let vectorY = 0;

  if (xy.length >= 3) {
    // 最後の3点から2つのベクトルを計算し、重み付きの平均を求める
    const p1 = xy[xy.length - 3];
    const p2 = xy[xy.length - 2];
    const p3 = xy[xy.length - 1];
    const vector1 = [(p2[0] - p1[0]) * 0.5, (p2[1] - p1[1]) * 0.5]; // 最初のベクトルには小さい重みを
    const vector2 = [(p3[0] - p2[0]) * 1.5, (p3[1] - p2[1]) * 1.5]; // 2番目のベクトルには大きい重みを
    // 重み付き平均ベクトルを計算
    vectorX = vector1[0] + vector2[0];
    vectorY = vector1[1] + vector2[1];
    vectorX /= 2; // 合計の重みで割る
    vectorY /= 2; // 合計の重みで割る
  } else {
    // 2点の場合は直接ベクトルを計算
    const lastPoint = xy[xy.length - 1];
    const secondLastPoint = xy[xy.length - 2];
    vectorX = lastPoint[0] - secondLastPoint[0];
    vectorY = lastPoint[1] - secondLastPoint[1];
  }

  // ベクトルの方向から角度を計算
  let angle = Math.atan2(vectorY, vectorX) + Math.PI / 2;
  angle = angle * (180 / Math.PI); // ラジアンを度に変換

  // 角度を0度から360度の範囲に正規化
  if (angle >= 360) {
    angle -= 360;
  }

  return angle; // 角度を返す
};

export const removeSharpTurns = (line: Position[]) => {
  const xyArrayLength = line.length;
  if (xyArrayLength < 3) return line; // 配列の長さが3未満の場合は、そのまま配列を返す

  // 最後の3点を取得
  const p1 = line[xyArrayLength - 3];
  const p2 = line[xyArrayLength - 2];
  const p3 = line[xyArrayLength - 1];

  // ベクトルを計算
  const v1 = [p2[0] - p1[0], p2[1] - p1[1]];
  const v2 = [p3[0] - p2[0], p3[1] - p2[1]];

  // コサインの角度を計算
  const cosTheta = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(v1[0], v1[1]) * Math.hypot(v2[0], v2[1]));

  // 最終的な点が鋭角を形成するかどうかを評価
  if (cosTheta < 0.5) {
    // 最終的な点を削除する場合
    return line.slice(0, xyArrayLength - 1);
  } else {
    // 最終的な点を含める場合
    return line;
  }
};

export function interpolateLineString(line: Position[], interval: number) {
  const lineGeoJSON = turf.lineString(line);
  const lineLength = turf.length(lineGeoJSON, { units: 'kilometers' });
  const midpoint = turf.along(lineGeoJSON, lineLength / 2, { units: 'kilometers' });

  const points = [{ coordinates: midpoint.geometry.coordinates, angle: 0 }];

  let offset = interval;
  while (offset < lineLength / 2) {
    const pointBefore = turf.along(lineGeoJSON, lineLength / 2 - offset, { units: 'kilometers' });
    const pointAfter = turf.along(lineGeoJSON, lineLength / 2 + offset, { units: 'kilometers' });

    points.unshift({ coordinates: pointBefore.geometry.coordinates, angle: 0 });
    points.push({ coordinates: pointAfter.geometry.coordinates, angle: 0 });

    offset += interval;
  }

  // 角度の計算: 前後のポイントを使用してbearingを計算
  for (let i = 0; i < points.length; i++) {
    // 始点と終点以外の場合
    if (i > 0 && i < points.length - 1) {
      const bearingBeforeRad =
        (turf.bearing(turf.point(points[i - 1].coordinates), turf.point(points[i].coordinates)) * Math.PI) / 180;
      const bearingAfterRad =
        (turf.bearing(turf.point(points[i].coordinates), turf.point(points[i + 1].coordinates)) * Math.PI) / 180;

      const x1 = Math.cos(bearingBeforeRad);
      const y1 = Math.sin(bearingBeforeRad);
      const x2 = Math.cos(bearingAfterRad);
      const y2 = Math.sin(bearingAfterRad);

      const averageX = (x1 + x2) / 2;
      const averageY = (y1 + y2) / 2;

      const angleRad = Math.atan2(averageY, averageX);
      const angleDeg = ((angleRad * 180) / Math.PI + 360) % 360;

      points[i].angle = angleDeg;
    } else if (i === 0 && points.length > 1) {
      // 始点の場合
      const bearingAfter = turf.bearing(turf.point(points[i].coordinates), turf.point(points[i + 1].coordinates));
      points[i].angle = (bearingAfter + 360) % 360;
    } else if (i === points.length - 1 && points.length > 1) {
      // 終点の場合
      const bearingBefore = turf.bearing(turf.point(points[i - 1].coordinates), turf.point(points[i].coordinates));
      points[i].angle = (bearingBefore + 360) % 360;
    } else {
      //1点の場合
      points[i].angle = turf.bearing(turf.point(line[0]), turf.point(line[line.length - 1]));
    }
  }
  return points;
}

export function boundingBoxFromCoords(points: LatLng[]) {
  const bbox = points.reduce(
    (acc, point) => {
      return {
        north: Math.max(acc.north, point.latitude),
        south: Math.min(acc.south, point.latitude),
        east: Math.max(acc.east, point.longitude),
        west: Math.min(acc.west, point.longitude),
      };
    },
    { north: -90, south: 90, east: -180, west: 180 }
  );
  return bbox;
}

export function smoothLine(line: LocationType[], windowSize: number): LocationType[] {
  const half = Math.floor(windowSize / 2);
  const lastIndex = line.length - 1;

  return line.map((point, index, array) => {
    // 始点・終点はそのまま返す（timestampも含めて）
    if (index === 0 || index === lastIndex) {
      return {
        latitude: point.latitude,
        longitude: point.longitude,
        timestamp: point.timestamp, // timestampを保持
        ...(point.altitude !== undefined && { altitude: point.altitude }),
        ...(point.accuracy !== undefined && { accuracy: point.accuracy }),
        ...(point.speed !== undefined && { speed: point.speed }),
        ...(point.heading !== undefined && { heading: point.heading }),
      };
    }

    // それ以外は通常の移動平均処理
    const start = Math.max(1, index - half); // 1 にして最初を保護
    const end = Math.min(lastIndex, index + half) + 1; // +1 で slice の切り捨て防止
    const window = array.slice(start, end);

    const avgLat = window.reduce((sum, p) => sum + p.latitude, 0) / window.length;
    const avgLon = window.reduce((sum, p) => sum + p.longitude, 0) / window.length;

    return {
      latitude: avgLat,
      longitude: avgLon,
      timestamp: point.timestamp, // 元のtimestampを保持
      ...(point.altitude !== undefined && { altitude: point.altitude }),
      ...(point.accuracy !== undefined && { accuracy: point.accuracy }),
      ...(point.speed !== undefined && { speed: point.speed }),
      ...(point.heading !== undefined && { heading: point.heading }),
    };
  });
}

/**
 * 軌跡を保存する前に整える。内蔵GPSの区間は移動平均で平滑化してから間引く。
 * 外部GNSS受信機の区間（fixQualityを持つ点）はcm級の位置と測位品質・楕円体高をそのまま残すため手を付けない
 */
export const cleanupLine = (line: LocationType[]): LocationType[] => {
  if (!line.some((point) => point.fixQuality !== undefined)) return cleanupInternalLine(line);

  const result: LocationType[] = [];
  let run: LocationType[] = [];
  let runIsExternal = line[0]?.fixQuality !== undefined;
  const flush = () => {
    if (run.length === 0) return;
    result.push(...(runIsExternal ? run : cleanupInternalLine(run)));
    run = [];
  };
  for (const point of line) {
    const isExternal = point.fixQuality !== undefined;
    if (isExternal !== runIsExternal) {
      flush();
      runIsExternal = isExternal;
    }
    run.push(point);
  }
  flush();
  return result;
};

const cleanupInternalLine = (line: LocationType[]): LocationType[] => {
  if (line.length < 10) return line;

  const smoothedLine = smoothLine(line, 3);
  // トラックをGeoJSON LineStringに変換
  const lineString = turf.lineString(smoothedLine.map((point) => [point.longitude, point.latitude]));

  const simplifiedLine = turf.simplify(lineString, { tolerance: 0.000001, highQuality: true });

  // 簡略化後の座標に元の点のプロパティ(timestamp等)を復元する。
  // turf.simplify(Douglas-Peucker)は元の座標値をそのまま部分集合として返すため、
  // 座標をキーにしたMapでO(N)に対応付けできる（旧実装の最近傍線形探索O(N²)を回避）。
  // 同一座標が複数ある場合は最初の点を優先（旧実装の strict `<` 比較=最初に見つかった最小と一致）。
  const coordKey = (lon: number, lat: number) => `${lon.toFixed(8)}|${lat.toFixed(8)}`;
  const pointByCoord = new Map<string, LocationType>();
  for (const point of smoothedLine) {
    const k = coordKey(point.longitude, point.latitude);
    if (!pointByCoord.has(k)) pointByCoord.set(k, point);
  }

  let lastMatched = smoothedLine[0];
  const newTrack = simplifiedLine.geometry.coordinates.map((coord) => {
    // 簡略化座標は元の座標そのものなので完全一致でヒットする。
    // 万一ヒットしない場合は直前に一致した点へフォールバック。
    const matched = pointByCoord.get(coordKey(coord[0], coord[1])) ?? lastMatched;
    lastMatched = matched;

    // 元の点のプロパティを含めて返す
    return {
      longitude: coord[0],
      latitude: coord[1],
      timestamp: matched.timestamp, // timestampを復元
      ...(matched.altitude !== undefined && { altitude: matched.altitude }),
      ...(matched.accuracy !== undefined && { accuracy: matched.accuracy }),
      ...(matched.speed !== undefined && { speed: matched.speed }),
      ...(matched.heading !== undefined && { heading: matched.heading }),
    };
  });
  return newTrack;
};

//turfのbooleanIntersectsのignoreSelfIntersectionsにバグがあるため、一旦自前で実装
// turf.lineIntersectの型は線・面だけを受けるが、呼び出し側は種類を絞らないジオメトリを渡している（従来どおり）
type LineIntersectInput = Parameters<typeof turf.lineIntersect>[0];
export const booleanIntersects = (feature1: Feature<Geometry> | Geometry, feature2: Feature<Geometry> | Geometry) =>
  turf.lineIntersect(feature1 as LineIntersectInput, feature2 as LineIntersectInput, { ignoreSelfIntersections: true })
    .features.length > 0;

/**
 * 消しゴム軌跡のバッファと交差する区間をラインから取り除く（部分消去）。
 * 自己交差などでturfの分割が失敗した場合は、誤削除を避けるため何もしない（erased: false）。
 * remainingSegmentsが空で erased: true の場合はライン全体が消されたことを意味する。
 */
export const erasePartialLine = (
  lineLatLon: Position[],
  eraserLatLon: Position[],
  radiusDeg: number
): { erased: boolean; remainingSegments: Position[][] } => {
  try {
    if (lineLatLon.length < 2 || eraserLatLon.length === 0 || radiusDeg <= 0) {
      return { erased: false, remainingSegments: [] };
    }
    const eraserGeometry = eraserLatLon.length === 1 ? turf.point(eraserLatLon[0]) : turf.lineString(eraserLatLon);
    const eraserBuffer = turf.buffer(eraserGeometry, radiusDeg, { units: 'degrees' });
    if (eraserBuffer === undefined) return { erased: false, remainingSegments: [] };

    const line = turf.lineString(lineLatLon);
    const isInsideBuffer = (segment: Feature<LineString>) => {
      const midPoint = turf.along(segment, turf.length(segment) / 2);
      return turf.booleanPointInPolygon(midPoint, eraserBuffer);
    };

    //バッファ境界との交点でラインを分割。交差しない場合は空になるのでライン全体を1区間として扱う
    const split = turf.lineSplit(line, eraserBuffer);
    const segments = split.features.length > 0 ? split.features : [line];
    const remaining = segments.filter((segment) => !isInsideBuffer(segment));
    if (remaining.length === segments.length) return { erased: false, remainingSegments: [] };

    //消し残りの微小な切れ端は捨てる（半径の半分より短い区間。1度≒111km換算）
    const minLengthKm = radiusDeg * 111 * 0.5;
    const remainingSegments = remaining
      .filter((segment) => turf.length(segment) >= minLengthKm)
      .map((segment) => segment.geometry.coordinates as Position[])
      .filter((coords) => coords.length >= 2);

    return { erased: true, remainingSegments };
  } catch (e) {
    console.log('erasePartialLine error', e);
    return { erased: false, remainingSegments: [] };
  }
};

// 1. 角度計算ヘルパー
function calcAngleDeg(p0: Position, p1: Position, p2: Position): number {
  const v1x = p1[0] - p0[0];
  const v1y = p1[1] - p0[1];
  const v2x = p2[0] - p1[0];
  const v2y = p2[1] - p1[1];
  const dot = v1x * v2x + v1y * v2y;
  const mag1 = Math.hypot(v1x, v1y);
  const mag2 = Math.hypot(v2x, v2y);
  if (mag1 === 0 || mag2 === 0) return 0;
  let cos = dot / (mag1 * mag2);
  cos = Math.min(1, Math.max(-1, cos)); // 数値誤差防止
  const rad = Math.acos(cos);
  return (rad * 180) / Math.PI; // 度に変換して返す
}

/**
 * 末尾10%ゾーンで「細かいハネ（span=1）」「大きいハネ（span=2）」の
 * ２つの span を使って角度チェックし、どちらかでハネ判定が出たら
 * その位置以降を全部切り落とす
 */
export function trimHane(points: Position[], thresholdDeg: number = 60): Position[] {
  const N = points.length;
  if (N < 3) return points;

  // 末尾10%分の点数（最低1点）
  const zoneLen = Math.max(1, Math.floor(N * 0.1));
  // 角度計算に使う最大 span が 2 なので、i-2*2 >= 0 を保証
  const maxSpan = 2;
  // チェック開始インデックス
  const zoneStart = Math.max(2 * maxSpan, N - zoneLen);

  // 使う span リスト（細かい ↔ 大きい）
  const spans = [1, 2];

  for (let i = zoneStart; i < N; i++) {
    for (const span of spans) {
      const p0Idx = i - 2 * span;
      const p1Idx = i - span;
      const p2Idx = i;
      if (p0Idx < 0) continue;

      // calcAngleDeg: p0,p1,p2 の３点から“度”で折れ角度を返す関数
      const angleDeg = calcAngleDeg(points[p0Idx], points[p1Idx], points[p2Idx]);
      //console.log(`span=${span} angleDeg=${angleDeg}`);

      if (angleDeg > thresholdDeg) {
        // 「ハネ」と判定 → p0Idx までを残す
        // slice の end は除外なので p0Idx+1 を指定
        //console.log(`ハネ検出(span=${span}) at i=${i}, cut at ${p0Idx}`);
        return points.slice(0, p0Idx + 1);
      }
    }
  }

  // 末尾10%にハネがなければそのまま返す
  return points;
}
