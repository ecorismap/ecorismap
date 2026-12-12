import { Dispatch, RefObject, SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowStyleType,
  LayerType,
  LineRecordType,
  MapMemoToolGroupType,
  MapMemoToolType,
  PenWidthType,
  RecordType,
} from '../types';
import { useWindow } from './useWindow';
import { shallowEqual, useDispatch, useSelector, useStore } from 'react-redux';
import { RootState } from '../store';
import { ulid } from 'ulid';
import { penWidthTypeToNumber } from '../utils/penWidth';
import { toMemoZoom } from '../utils/memoZoom';
import { arrowFragment } from '../utils/arrowStyle';
import {
  booleanIntersects,
  calcDegreeRadius,
  calcLineMidPoint,
  checkDistanceFromLine,
  erasePartialLine,
  getSnappedLine,
  getSnappedPositionWithLine,
  latLonArrayToXYArray,
  latLonObjectsToLatLonArray,
  latLonObjectsToXYArray,
  latLonToXY,
  latlonArrayToLatLonObjects,
  xyArrayToLatLonArray,
  xyToLatLon,
  refineArrowStroke,
} from '../utils/Coords';
import MapView from 'react-native-maps';
import { MapRef } from 'react-map-gl/maplibre';
import { GestureResponderEvent } from 'react-native';
//@ts-ignore
import { booleanContains, buffer } from '@turf/turf';
import * as turf from '@turf/helpers';
import {
  addDataAction,
  addRecordsAction,
  deleteRecordsAction,
  setRecordSetAction,
  updateRecordsAction,
} from '../modules/dataSet';
import { hsv2rgbaString } from '../utils/Color';
import { useRecord } from './useRecord';
import { addLayerAction, layersInitialState, MEMO_LAYER_ID, updateLayerAction } from '../modules/layers';
import { STAMP } from '../constants/AppConstants';
import { isBrushTool, isEraserTool, isPenTool, isStampTool } from '../utils/General';
import { getEventTimestamp, PositionFilter } from '../utils/OneEuroFilter';
import { Position } from 'geojson';
import { selectNonDeletedDataSet } from '../modules/selectors';

// Type Definitions
export type UseMapMemoReturnType = {
  visibleMapMemoColor: boolean;
  visibleMapMemoSettings: boolean;
  mapMemoSettingsTab: MapMemoToolGroupType;
  currentMapMemoTool: MapMemoToolType;
  currentPenWidth: PenWidthType;
  penColor: string;
  penWidth: number;
  mapMemoEditingLine: RefObject<Position[]>;
  mapMemoEditingLineLatLon: RefObject<Position[]>;
  editableMapMemo: boolean;
  activeMemoLayer: LayerType | undefined;
  isPencilModeActive: boolean;
  isUndoable: boolean;
  isRedoable: boolean;
  mapMemoLines: MapMemoStateType[];
  snapWithLine: boolean;
  arrowStyle: ArrowStyleType;
  isStraightStyle: boolean;
  setMapMemoTool: Dispatch<SetStateAction<MapMemoToolType>>;
  setPenWidth: Dispatch<SetStateAction<PenWidthType>>;
  setVisibleMapMemoColor: Dispatch<SetStateAction<boolean>>;
  setVisibleMapMemoSettings: Dispatch<SetStateAction<boolean>>;
  setMapMemoSettingsTab: Dispatch<SetStateAction<MapMemoToolGroupType>>;
  setArrowStyle: Dispatch<SetStateAction<ArrowStyleType>>;
  selectPenColor: (hue: number, sat: number, val: number, alpha: number) => void;
  //控えておいたペンの色（rgba文字列）へそのまま戻す。色選択モーダルは開閉しない
  restorePenColor: (color: string) => void;
  clearMapMemoHistory: () => void;
  handleGrantMapMemo: (event: GestureResponderEvent) => void;
  handleMoveMapMemo: (event: GestureResponderEvent) => void;
  handleReleaseMapMemo: (event: GestureResponderEvent) => void;
  pressUndoMapMemo: () => void;
  pressRedoMapMemo: () => void;
  clearMapMemoEditingLine: () => void;
  pauseMapMemoDrawing: (discardGrantStroke?: boolean) => void;
  flushPausedPenStroke: () => void;
  flushMapMemoBeforeLeave: () => void;
  setPencilModeActive: Dispatch<SetStateAction<boolean>>;
  setSnapWithLine: Dispatch<SetStateAction<boolean>>;
  setIsStraightStyle: Dispatch<SetStateAction<boolean>>;
};

export type HistoryType =
  | {
      operation: 'add' | 'remove' | 'update';
      data: { idx: number; line: LineRecordType; updatedLine?: LineRecordType }[];
    }
  | {
      //部分消去。1回のUndo/Redoで削除・更新・追加をまとめて往復させる
      operation: 'erase';
      data: {
        removed: { idx: number; line: LineRecordType }[];
        updated: { idx: number; line: LineRecordType; updatedLine: LineRecordType }[];
        added: LineRecordType[];
      };
    }
  | {
      //保存待ちのまま取り消した線（future にだけ積む）。まだレコードが無いので Redo では保存待ちへ戻す
      operation: 'pending';
      data: MapMemoStateType[];
    };

export type MapMemoStateType = {
  id?: string;
  latlon: Position[];
  strokeColor: string;
  strokeWidth: number;
  strokeStyle?: string;
  stamp?: string;
  zoom?: number;
  groupId?: string;
  record?: unknown;
};

// Constants
const MAX_HISTORY = 10;
//ピンチ中断後に同じ線の続きとみなすタッチ距離(px)
const RESUME_DISTANCE_PX = 50;
//ピンチ開始時にGrant以降の移動距離がこの値未満なら描画意図なしとみなして破棄する
const PINCH_DISCARD_DISTANCE_PX = 10;
//保存後も地図レイヤの描画が完了するまでSVGプレビューを残す時間(ms)。
//ペンで描いたストロークか（スタンプ・ブラシではないか）。メモは_stamp/_groupを書かなくなったので、
//未設定＝ペンとして扱う（'' との比較だけだと新しいメモが対象外になる）
const isPenStrokeRecord = (record: LineRecordType) =>
  (record.field._stamp ?? '') === '' && !isBrushTool(String(record.field._strokeStyle ?? ''));

//ネイティブのオーバーレイ追加は非同期のため、即時に消すと一瞬線が消えて点滅して見える
const LAYER_HANDOFF_DURATION_MS = 150;
//矢印スタイルの整形時の間引き許容誤差(px)
const PEN_SIMPLIFY_TOLERANCE_PX = 1.0;
//これ未満の点数のストロークは整形せず生のまま保存する（矢印スタイル用）
const MIN_POINTS_FOR_REFINE = 5;

/**
 * Custom hook to manage map memo functionality
 */
/**
 * Undo/Redo で作った画面の線（削除済みを除いたもの）を、ストアの集合へ確定する形にする。
 * - 消えた線: アップロード済みなら墓標にする（通常の削除と同じ）。未アップロードなら物理削除
 * - 戻した・変えた線: 更新日時を進める（同期で墓標や編集前の版に負けないように）
 * - もとからある墓標: 戻した線と同じ id のもの以外は残す（消すと別端末から削除した線が戻る）
 */
export const mergeMemoHistoryResult = (
  before: LineRecordType[],
  after: LineRecordType[],
  fullBucket: RecordType[],
  now: number
): RecordType[] => {
  const beforeById = new Map(before.map((line) => [line.id, line]));
  const afterIds = new Set(after.map((line) => line.id));
  const storedById = new Map(fullBucket.map((record) => [record.id, record]));
  // 履歴の線はアップロード前に取ったコピーのことがある。ストアの同じ線（墓標を含む）がアップロード済みなら
  // その印を引き継ぐ（抜けると、次の Undo で墓標にならず物理削除され、クラウドに残った線が戻ってくる）
  const stamped: RecordType[] = after.map((line) =>
    beforeById.get(line.id) === line
      ? line
      : { ...line, updatedAt: now, ...(storedById.get(line.id)?.uploaded === true ? { uploaded: true } : {}) }
  );
  // LineRecordType には同期の印が無いので、ストアのレコードで判定する
  const removedIds = new Set(before.filter((line) => !afterIds.has(line.id)).map((line) => line.id));
  const newTombstones = fullBucket
    .filter((record) => removedIds.has(record.id) && record.uploaded === true && record.deleted !== true)
    .map((record) => ({ ...record, deleted: true, updatedAt: now }));
  const keptTombstones = fullBucket.filter((record) => record.deleted === true && !afterIds.has(record.id));
  return [...stamped, ...keptTombstones, ...newTombstones];
};

export const useMapMemo = (mapViewRef: MapView | MapRef | null): UseMapMemoReturnType => {
  const dispatch = useDispatch();
  const { mapSize, mapRegion } = useWindow();
  const user = useSelector((state: RootState) => state.user);
  const projectId = useSelector((state: RootState) => state.settings.projectId, shallowEqual);
  const dataUser = useMemo(
    () => (projectId === undefined ? { ...user, uid: undefined, displayName: null } : user),
    [projectId, user]
  );

  const layers = useSelector((state: RootState) => state.layers);
  const dataSet = useSelector(selectNonDeletedDataSet);
  const store = useStore<RootState>();

  // State management
  const [history, setHistory] = useState<HistoryType[]>([]);
  const [future, setFuture] = useState<HistoryType[]>([]);
  const [penColor, setPenColor] = useState('rgba(0,0,0,0.7)');
  const [mapMemoLines, setMapMemoLines] = useState<MapMemoStateType[]>([]);
  //保存済みだが地図レイヤの描画待ちの線。受け渡しの点滅防止のため短時間SVGにも重ねて表示する
  const [handoffLines, setHandoffLines] = useState<MapMemoStateType[]>([]);
  // Visibility state
  const [visibleMapMemoColor, setVisibleMapMemoColor] = useState(false);
  //タブ統合された設定モーダル
  const [visibleMapMemoSettings, setVisibleMapMemoSettings] = useState(false);
  const [mapMemoSettingsTab, setMapMemoSettingsTab] = useState<MapMemoToolGroupType>('PEN');

  // Tool settings
  const [currentMapMemoTool, setMapMemoTool] = useState<MapMemoToolType>('NONE');
  const [currentPenWidth, setPenWidth] = useState<PenWidthType>('PEN_MEDIUM');
  const [isPencilModeActive, setPencilModeActive] = useState(false);
  const [arrowStyle, setArrowStyle] = useState<ArrowStyleType>('NONE');
  const [snapWithLine, setSnapWithLine] = useState(true);
  const [isStraightStyle, setIsStraightStyle] = useState(false);

  // Force redraw mechanism
  const [, setRedraw] = useState('');

  // Refs
  //スタンプ・ブラシ用（スクリーン座標）。スナップ計算がXY空間実装のため従来のまま
  const mapMemoEditingLine = useRef<Position[]>([]);
  //ペン・消しゴム用（緯度経度）。描画中の地図操作（ピンチ・自動パン）に追従できるよう地理座標で保持する
  const mapMemoEditingLineLatLon = useRef<Position[]>([]);
  //ピンチによる描画中断フラグ。中断中はストロークを保持し、次のタッチで継続/確定を判定する
  const isDrawingPaused = useRef(false);
  //Grant直前のペンストローク（緯度経度）。ピンチ意図と判明したときにGrantで加えた点を巻き戻すために保持する
  const penGrantSnapshot = useRef<Position[] | null>(null);
  //Grant以降に指が動いた累計距離(px)。ピンチ開始時にこれが極小なら描画意図なしとみなす
  const penStrokeDistancePx = useRef(0);
  //ペンの手ぶれ補正（1€フィルタ）。スクリーン座標に適用してから緯度経度化する
  const strokeFilter = useRef(new PositionFilter());
  //最後の生タッチ位置（終点キャッチアップ用）
  const lastTouchXY = useRef<Position | null>(null);
  //最新のmapRegion（ピンチ後の再開判定などでuseCallbackの古いclosureを避けるため）
  const mapRegionRef = useRef(mapRegion);
  const snappedLine = useRef<{ coordsXY: Position[]; id: string } | undefined>(undefined);
  const snappedStartPoint = useRef<Position>([]);
  const offset = useRef([0, 0]);
  const timer = useRef<NodeJS.Timeout | undefined>(undefined);
  const handoffTimer = useRef<NodeJS.Timeout | undefined>(undefined);

  const { generateRecord } = useRecord();

  // Derived state
  //メモの保存先は専用レイヤに固定する。編集レイヤ（飛翔図など）に引きずられると、
  //その場の書き込みが記録用のレイヤに混ざってしまう
  const activeMemoLayer = useMemo(() => layers.find((layer) => layer.id === MEMO_LAYER_ID), [layers]);

  //メモはアプリが管理する固定レイヤ。無ければ作り、あっても色分け・共有範囲・ラベル・属性は既定へ揃える。
  //（色分けを個別以外に変えられるとツールバーで選んだ色・太さが効かなくなるため）
  useEffect(() => {
    const template = layersInitialState.find((layer) => layer.id === MEMO_LAYER_ID);
    if (template === undefined) return;
    const memoLayer = layers.find((layer) => layer.id === MEMO_LAYER_ID);
    if (memoLayer === undefined) {
      dispatch(addLayerAction(template));
      return;
    }
    //共有範囲は「自分だけ(PRIVATE)／共有(PUBLIC)」をユーザーが選べるのでそのまま活かす
    const isPermissionAllowed = memoLayer.permission === 'PRIVATE' || memoLayer.permission === 'PUBLIC';
    const isNormalized =
      isPermissionAllowed &&
      memoLayer.label === template.label &&
      memoLayer.field.length === 0 &&
      memoLayer.colorStyle.colorType === template.colorStyle.colorType &&
      memoLayer.colorStyle.customFieldValue === template.colorStyle.customFieldValue;
    if (isNormalized) return;
    dispatch(
      updateLayerAction({
        ...memoLayer,
        permission: isPermissionAllowed ? memoLayer.permission : template.permission,
        label: template.label,
        field: [],
        colorStyle: { ...template.colorStyle },
      })
    );
  }, [layers, dispatch]);

  const activeMemoRecordSet = useMemo(
    () => dataSet.find(({ layerId, userId }) => layerId === activeMemoLayer?.id && userId === dataUser.uid),
    [dataSet, activeMemoLayer?.id, dataUser.uid]
  );

  const memoLines = useMemo(
    () => (activeMemoRecordSet ? (activeMemoRecordSet.data as LineRecordType[]) : ([] as LineRecordType[])),
    [activeMemoRecordSet]
  );

  const editableMapMemo = useMemo(() => activeMemoLayer !== undefined, [activeMemoLayer]);

  const penWidth = useMemo(() => penWidthTypeToNumber(currentPenWidth), [currentPenWidth]);

  const isUndoable = useMemo(() => history.length > 0, [history]);
  const isRedoable = useMemo(() => future.length > 0, [future]);

  //表示用: 未保存の線＋地図レイヤ描画待ちの線（保存処理はmapMemoLines stateのみを対象とする）
  const displayMapMemoLines = useMemo(
    () => (handoffLines.length === 0 ? mapMemoLines : [...mapMemoLines, ...handoffLines]),
    [handoffLines, mapMemoLines]
  );

  useEffect(() => {
    mapRegionRef.current = mapRegion;
  }, [mapRegion]);

  /**
   * Clears the editing line
   */
  const clearMapMemoEditingLine = useCallback(() => {
    lastTouchXY.current = null;
    isDrawingPaused.current = false;
    mapMemoEditingLine.current = [];
    mapMemoEditingLineLatLon.current = [];
    snappedLine.current = undefined;
  }, []);

  /**
   * ピンチ操作の開始時に呼ばれる。ペンで描画中ならストロークを破棄せず中断し、
   * ピンチ後のタッチで継続できるようにする。それ以外は従来通り破棄する。
   * discardGrantStroke=trueの場合（タッチ開始直後のピンチ移行）は、
   * Grant以降に拾った点を捨ててGrant前の状態へ巻き戻してから中断する。
   */
  const pauseMapMemoDrawing = useCallback(
    (discardGrantStroke = false) => {
      if (isPenTool(currentMapMemoTool)) {
        //タッチ直後のピンチ移行、またはGrant以降ほとんど動いていない（描画意図なし）場合は、
        //Grant以降に拾った点を捨ててGrant前の状態へ巻き戻す
        const isGrantArtifact = discardGrantStroke || penStrokeDistancePx.current < PINCH_DISCARD_DISTANCE_PX;
        if (isGrantArtifact && penGrantSnapshot.current !== null) {
          mapMemoEditingLineLatLon.current = [...penGrantSnapshot.current];
        }
        if (mapMemoEditingLineLatLon.current.length > 0) {
          isDrawingPaused.current = true;
        } else {
          clearMapMemoEditingLine();
        }
      } else {
        clearMapMemoEditingLine();
      }
    },
    [clearMapMemoEditingLine, currentMapMemoTool]
  );

  /**
   * Finds a line that the given point is near to
   */
  const findSnappedLine = useCallback(
    (pXY: Position) => {
      for (const line of memoLines) {
        if (line.visible === false || line.coords === undefined || !isPenStrokeRecord(line)) {
          continue;
        }

        const lineXY = latLonObjectsToXYArray(line.coords, mapRegion, mapSize, mapViewRef);
        if (checkDistanceFromLine(pXY, lineXY).isNear) {
          return { coordsXY: lineXY, id: line.id };
        }
      }
      return undefined;
    },
    [mapRegion, mapSize, mapViewRef, memoLines]
  );

  /**
   * Saves the memo lines to the database
   */
  const saveMapMemo = useCallback(
    (newMapMemoLines: MapMemoStateType[]) => {
      if (newMapMemoLines.length === 0) return;

      const newHistoryItems: HistoryType[] = [];
      const newRecords = newMapMemoLines
        .map((line) => {
          const lineLatLon = latlonArrayToLatLonObjects(line.latlon);
          const newRecord = generateRecord('LINE', activeMemoLayer!, memoLines, lineLatLon) as LineRecordType;

          //メモはペンだけなので、スタンプ・ブラシ用の_stamp/_groupは書き込まない
          //（古いデータが持っている分は読み取り側で従来どおり扱う）
          newRecord.field._strokeWidth = line.strokeWidth;
          newRecord.field._strokeColor = line.strokeColor;
          newRecord.field._strokeStyle = line.strokeStyle ?? '';
          newRecord.field._zoom = line.zoom ?? 0;

          newHistoryItems.push({ operation: 'add', data: [{ idx: -1, line: newRecord }] });
          return newRecord;
        })
        .flat();

      if (activeMemoRecordSet === undefined) {
        dispatch(addDataAction([{ layerId: activeMemoLayer!.id, userId: dataUser.uid, data: newRecords }]));
      } else {
        dispatch(addRecordsAction({ ...activeMemoRecordSet, data: newRecords }));
      }

      // Update history and reset future
      setHistory((prev) => [...(prev.length === MAX_HISTORY ? prev.slice(1) : prev), ...newHistoryItems]);
      setFuture([]);
      //地図レイヤ側の描画が反映されるまでSVGプレビューを残してから消す（受け渡しの点滅防止）
      setHandoffLines(newMapMemoLines);
      setMapMemoLines([]);
      if (handoffTimer.current) {
        clearTimeout(handoffTimer.current);
      }
      handoffTimer.current = setTimeout(() => {
        setHandoffLines([]);
      }, LAYER_HANDOFF_DURATION_MS);
    },
    [activeMemoLayer, activeMemoRecordSet, dataUser.uid, dispatch, generateRecord, memoLines]
  );

  /**
   * Handles stamp tool grant event
   */
  const handleStampToolGrant = useCallback(
    (pXY: Position) => {
      const result = findSnappedLine(pXY);
      if (result && snapWithLine) {
        const snappedPoint = getSnappedPositionWithLine(pXY, result.coordsXY, { isXY: true }).position;
        snappedLine.current = { coordsXY: result.coordsXY, id: result.id };
        mapMemoEditingLine.current = [snappedPoint];
      } else {
        mapMemoEditingLine.current = [pXY];
      }
    },
    [findSnappedLine, snapWithLine]
  );

  /**
   * Handles brush tool grant event
   */
  const handleBrushToolGrant = useCallback(
    (pXY: Position) => {
      const result = findSnappedLine(pXY);
      if (result) {
        snappedStartPoint.current = getSnappedPositionWithLine(pXY, result.coordsXY, { isXY: true }).position;
        snappedLine.current = { coordsXY: result.coordsXY, id: result.id };
      }
    },
    [findSnappedLine]
  );

  /**
   * Handles stamp tool move event
   */
  const handleStampToolMove = useCallback(
    (pXY: Position, isSnappedWithLine: boolean) => {
      if (isSnappedWithLine && snapWithLine) {
        mapMemoEditingLine.current = [
          getSnappedPositionWithLine(pXY, snappedLine.current!.coordsXY, { isXY: true }).position,
        ];
      } else {
        mapMemoEditingLine.current = [pXY];
      }
    },
    [snapWithLine]
  );

  /**
   * Handles brush tool move event
   */
  const handleBrushToolMove = useCallback((pXY: Position, isSnappedWithLine: boolean) => {
    if (!isSnappedWithLine) return;

    const snappedEndPoint = getSnappedPositionWithLine(pXY, snappedLine.current!.coordsXY, { isXY: true }).position;
    const brushLine = getSnappedLine(snappedStartPoint.current, snappedEndPoint, snappedLine.current!.coordsXY);
    mapMemoEditingLine.current = brushLine;
  }, []);

  /**
   * ペン・消しゴムのストロークに緯度経度の1点を追加する（直線スタイルは終点を置き換え）
   */
  const appendPenPointLatLon = useCallback(
    (latlon: Position) => {
      if (isStraightStyle && isPenTool(currentMapMemoTool)) {
        mapMemoEditingLineLatLon.current = [mapMemoEditingLineLatLon.current[0] ?? latlon, latlon];
      } else {
        mapMemoEditingLineLatLon.current = [...mapMemoEditingLineLatLon.current, latlon];
      }
    },
    [currentMapMemoTool, isStraightStyle]
  );

  /**
   * Handles drawing tool move event
   */
  const handleDrawingToolMove = useCallback(
    (pXY: Position, timestampMs: number) => {
      //ペン（曲線）は1€フィルタで手ぶれを補正してから緯度経度化する
      const filteredXY =
        isPenTool(currentMapMemoTool) && !isStraightStyle ? strokeFilter.current.filter(pXY, timestampMs) : pXY;
      appendPenPointLatLon(xyToLatLon(filteredXY, mapRegionRef.current, mapSize, mapViewRef));

      //終点キャッチアップ用に最後の生タッチ位置を保持し、Grant以降の移動距離を累積する
      if (isPenTool(currentMapMemoTool)) {
        if (lastTouchXY.current !== null) {
          penStrokeDistancePx.current += Math.hypot(pXY[0] - lastTouchXY.current[0], pXY[1] - lastTouchXY.current[1]);
        }
        lastTouchXY.current = pXY;
      }
    },
    [appendPenPointLatLon, currentMapMemoTool, isStraightStyle, mapSize, mapViewRef]
  );

  /**
   * 現在のペンストローク（緯度経度）を整形した1本の線として取り出す（描きかけは空になる）
   */
  const takePenStrokeLine = useCallback((): MapMemoStateType | undefined => {
    let latlonLine = [...mapMemoEditingLineLatLon.current];
    mapMemoEditingLineLatLon.current = [];
    if (latlonLine.length === 0) return undefined;
    if (latlonLine.length === 1) {
      //1点だけの場合は極小の線に変換する
      latlonLine.push([latlonLine[0][0] + 0.0000001, latlonLine[0][1] + 0.0000001]);
    }

    //通常ペンは「離した瞬間に何も変わらない」を仕様とし、描いた点列を一切整形せずそのまま保存する
    //（手ぶれ除去は描画中の1€フィルタが担う）。
    //整形（ハネ切り・ベジエ平滑化・間引き）は向きの綺麗さが必要な矢印スタイルのみ（従来どおり）。
    //ピクセル単位のパラメータのため現在ビューのスクリーン座標へ再投影して行い、緯度経度へ戻す
    if (arrowStyle !== 'NONE' && !isStraightStyle && latlonLine.length >= MIN_POINTS_FOR_REFINE) {
      try {
        const lineXY = refineArrowStroke(
          latLonArrayToXYArray(latlonLine, mapRegionRef.current, mapSize, mapViewRef),
          PEN_SIMPLIFY_TOLERANCE_PX
        );
        latlonLine = xyArrayToLatLonArray(lineXY, mapRegionRef.current, mapSize, mapViewRef);
      } catch (e) {
        //整形に失敗した場合は生のストロークをそのまま保存する
        console.log('refine pen stroke error', e);
      }
    }

    return {
      latlon: latlonLine,
      zoom: toMemoZoom(mapRegionRef.current.zoom),
      strokeColor: penColor,
      strokeWidth: penWidth,
      strokeStyle: arrowStyle,
      stamp: '',
    };
  }, [arrowStyle, isStraightStyle, mapSize, mapViewRef, penColor, penWidth]);

  /**
   * 現在のペンストロークを保存キューに積む
   */
  const queuePendingSave = useCallback(
    (newMapMemoLines: MapMemoStateType[]) => {
      setMapMemoLines(newMapMemoLines);

      if (timer.current) {
        clearTimeout(timer.current);
      }
      timer.current = setTimeout(() => {
        //発火後も id を残すと「保存待ちあり」と誤判定され、Undo の空振りや離脱時の二重保存になる
        timer.current = undefined;
        saveMapMemo(newMapMemoLines);
      }, 1000);
    },
    [saveMapMemo]
  );

  const finishPenStroke = useCallback(() => {
    const line = takePenStrokeLine();
    if (line === undefined) return;
    queuePendingSave([...mapMemoLines, line]);
  }, [mapMemoLines, queuePendingSave, takePenStrokeLine]);

  /**
   * ツール切替・タブ切替時に、中断中/描きかけのペンストロークを確定して保存する。
   * 見えないまま残すと、後でペンを再選択したときに無関係な線へ連結されたり、
   * 捨てたつもりの線が突然保存されたりするため、切替時点で決着させる。
   * 1点だけの中断はピンチの副産物なので破棄する（Grant側の再開処理と同じ扱い）
   */
  //1秒のデバウンス待ちの保存を今すぐ確定する。タイマーを黙って止めると
  //画面には描かれているのに保存されない線が残り、後から無関係な操作で保存されてしまう
  const flushPendingSave = useCallback(() => {
    if (timer.current === undefined) return;
    clearTimeout(timer.current);
    timer.current = undefined;
    saveMapMemo(mapMemoLines);
  }, [mapMemoLines, saveMapMemo]);

  const flushPausedPenStroke = useCallback(() => {
    if (mapMemoEditingLineLatLon.current.length > 1) {
      finishPenStroke();
    }
    clearMapMemoEditingLine();
  }, [clearMapMemoEditingLine, finishPenStroke]);

  /**
   * ホームを離れる直前に、中断中の線と保存待ちの線をその場で保存する。
   * 画面遷移でホームがアンマウントされると、中断中の線は ref ごと消え、保存タイマーも止められるため。
   * finishPenStroke を経由すると state の反映を待つことになるので、線を直接集めて即保存する
   */
  const flushMapMemoBeforeLeaveNow = useCallback(() => {
    const hadPendingSave = timer.current !== undefined;
    if (timer.current !== undefined) {
      clearTimeout(timer.current);
      timer.current = undefined;
    }
    //1点だけの中断はピンチの副産物なので保存しない（flushPausedPenStroke と同じ扱い）
    const pausedLine = mapMemoEditingLineLatLon.current.length > 1 ? takePenStrokeLine() : undefined;
    clearMapMemoEditingLine();
    const lines = [...(hadPendingSave ? mapMemoLines : []), ...(pausedLine !== undefined ? [pausedLine] : [])];
    if (lines.length === 0 || activeMemoLayer === undefined) return;
    saveMapMemo(lines);
  }, [activeMemoLayer, clearMapMemoEditingLine, mapMemoLines, saveMapMemo, takePenStrokeLine]);

  //呼び出し側は記録停止の確認ダイアログを待ってから呼ぶため、その間に描画・保存が進んでも
  //タップ時点の閉包（古い保存待ちの線）で二重保存しないよう、常に最新の実装を呼ぶ
  const flushMapMemoBeforeLeaveRef = useRef(flushMapMemoBeforeLeaveNow);
  useEffect(() => {
    flushMapMemoBeforeLeaveRef.current = flushMapMemoBeforeLeaveNow;
  }, [flushMapMemoBeforeLeaveNow]);
  const flushMapMemoBeforeLeave = useCallback(() => {
    flushMapMemoBeforeLeaveRef.current();
  }, []);

  /**
   * Handles the start of a touch gesture
   */
  const handleGrantMapMemo = useCallback(
    (event: GestureResponderEvent) => {
      //保存待ちの線をここで確定する（止めるだけだと未保存のまま画面に残り続ける）
      flushPendingSave();

      // Calculate touch offset
      offset.current = [
        event.nativeEvent.locationX - event.nativeEvent.pageX,
        event.nativeEvent.locationY - event.nativeEvent.pageY,
      ];

      const pXY: Position = [event.nativeEvent.pageX + offset.current[0], event.nativeEvent.pageY + offset.current[1]];

      if (isStampTool(currentMapMemoTool)) {
        handleStampToolGrant(pXY);
      } else if (isBrushTool(currentMapMemoTool)) {
        handleBrushToolGrant(pXY);
      } else if (isPenTool(currentMapMemoTool) || isEraserTool(currentMapMemoTool)) {
        if (isPenTool(currentMapMemoTool)) {
          //手ぶれ補正フィルタを初期化し、開始点で初期値を与える（開始点自体は補正せずそのまま使う）
          strokeFilter.current.reset();
          strokeFilter.current.filter(pXY, getEventTimestamp(event));
          lastTouchXY.current = pXY;
          penStrokeDistancePx.current = 0;
        }
        //中断中のストロークが1点だけの場合はピンチの副産物なので破棄する
        //（意図した点はタップ＋リリースで即確定されるため、1点だけが中断状態で残ることは正規操作では起きない）
        if (isPenTool(currentMapMemoTool) && isDrawingPaused.current && mapMemoEditingLineLatLon.current.length <= 1) {
          isDrawingPaused.current = false;
          mapMemoEditingLineLatLon.current = [];
        }
        if (isPenTool(currentMapMemoTool) && isDrawingPaused.current && mapMemoEditingLineLatLon.current.length > 0) {
          //ピンチ中断からの再開。終点の近くなら続きとして追記、離れていれば前の線を確定して新しい線を開始
          isDrawingPaused.current = false;
          const lastLatLon = mapMemoEditingLineLatLon.current[mapMemoEditingLineLatLon.current.length - 1];
          const lastXY = latLonToXY(lastLatLon, mapRegionRef.current, mapSize, mapViewRef);
          const distance = Math.hypot(pXY[0] - lastXY[0], pXY[1] - lastXY[1]);
          if (distance <= RESUME_DISTANCE_PX) {
            //ピンチ意図だった場合に中断中のストロークへ巻き戻せるよう、追記前の状態を保持する
            penGrantSnapshot.current = [...mapMemoEditingLineLatLon.current];
            appendPenPointLatLon(xyToLatLon(pXY, mapRegionRef.current, mapSize, mapViewRef));
          } else {
            finishPenStroke();
            penGrantSnapshot.current = [];
            mapMemoEditingLineLatLon.current = [xyToLatLon(pXY, mapRegionRef.current, mapSize, mapViewRef)];
          }
        } else {
          //新しい線を開始する
          if (isPenTool(currentMapMemoTool)) penGrantSnapshot.current = [];
          mapMemoEditingLineLatLon.current = [xyToLatLon(pXY, mapRegionRef.current, mapSize, mapViewRef)];
        }
      }

      setRedraw(ulid());
    },
    [
      appendPenPointLatLon,
      currentMapMemoTool,
      flushPendingSave,
      finishPenStroke,
      handleBrushToolGrant,
      handleStampToolGrant,
      mapSize,
      mapViewRef,
    ]
  );

  /**
   * Handles movement during a touch gesture
   */
  const handleMoveMapMemo = useCallback(
    (event: GestureResponderEvent) => {
      if (!event.nativeEvent.touches.length) return;

      const pXY: Position = [event.nativeEvent.pageX + offset.current[0], event.nativeEvent.pageY + offset.current[1]];

      const isSnappedWithLine = snappedLine.current !== undefined && snappedLine.current.coordsXY.length > 1;

      if (isStampTool(currentMapMemoTool)) {
        handleStampToolMove(pXY, isSnappedWithLine);
      } else if (isBrushTool(currentMapMemoTool)) {
        handleBrushToolMove(pXY, isSnappedWithLine);
      } else {
        // Normal drawing
        handleDrawingToolMove(pXY, getEventTimestamp(event));
      }

      setRedraw(ulid());
    },
    [currentMapMemoTool, handleBrushToolMove, handleDrawingToolMove, handleStampToolMove]
  );

  /**
   * Handles pen tool release
   */
  const handlePenToolRelease = useCallback(() => {
    const drawingLine = [...mapMemoEditingLineLatLon.current];

    // Handle edge cases with line points
    if (drawingLine.length === 0) {
      clearMapMemoEditingLine();
      setFuture([]);
      return;
    } else if (drawingLine.length === 1) {
      // Convert a single point to a very small line
      drawingLine.push([drawingLine[0][0] + 0.0000001, drawingLine[0][1] + 0.0000001]);
    }
    // Normal new line drawing
    finishPenStroke();
    clearMapMemoEditingLine();
  }, [clearMapMemoEditingLine, finishPenStroke]);

  /**
   * Handles stamp tool release
   */
  const handleStampToolRelease = useCallback(() => {
    const newMapMemoLines = [
      {
        latlon: xyArrayToLatLonArray(mapMemoEditingLine.current, mapRegion, mapSize, mapViewRef),
        zoom: toMemoZoom(mapRegion.zoom),
        strokeColor: penColor,
        strokeWidth: penWidth,
        strokeStyle: '',
        stamp: currentMapMemoTool,
        groupId: snappedLine.current ? snappedLine.current.id : undefined,
      },
    ];
    clearMapMemoEditingLine();
    saveMapMemo(newMapMemoLines);
  }, [clearMapMemoEditingLine, currentMapMemoTool, mapRegion, mapSize, mapViewRef, penColor, penWidth, saveMapMemo]);

  /**
   * Handles brush tool release
   */
  const handleBrushToolRelease = useCallback(
    (isSnappedWithLine: boolean) => {
      if (!isSnappedWithLine) return;

      const brushLine = [...mapMemoEditingLine.current];
      if (brushLine.length < 2) return;

      const newMapMemoLines = [
        ...mapMemoLines,
        {
          latlon: xyArrayToLatLonArray(brushLine, mapRegion, mapSize, mapViewRef),
          zoom: toMemoZoom(mapRegion.zoom),
          strokeColor: penColor,
          strokeWidth: penWidth,
          strokeStyle: currentMapMemoTool,
          groupId: snappedLine.current ? snappedLine.current.id : undefined,
        },
      ];
      clearMapMemoEditingLine();
      saveMapMemo(newMapMemoLines);
    },
    [
      clearMapMemoEditingLine,
      currentMapMemoTool,
      mapMemoLines,
      mapRegion,
      mapSize,
      mapViewRef,
      penColor,
      penWidth,
      saveMapMemo,
    ]
  );

  /**
   * Helper function to update history and delete records
   */
  const updateHistoryAndDeleteRecords = useCallback(
    (deletedLines: { idx: number; line: LineRecordType }[]) => {
      setHistory((prev) => [
        ...(prev.length === MAX_HISTORY ? prev.slice(1) : prev),
        { operation: 'remove', data: deletedLines },
      ]);

      dispatch(
        deleteRecordsAction({
          layerId: activeMemoLayer!.id,
          userId: dataUser.uid,
          data: deletedLines.map((dline) => dline.line),
        })
      );
    },
    [activeMemoLayer, dataUser.uid, dispatch]
  );

  /**
   * Handles pen eraser release
   */
  const handlePenEraserRelease = useCallback(() => {
    const eraserLineLatLonArray = [...mapMemoEditingLineLatLon.current];

    if (eraserLineLatLonArray.length === 1) {
      eraserLineLatLonArray.push([eraserLineLatLonArray[0][0] + 0.0000001, eraserLineLatLonArray[0][1] + 0.0000001]);
    }

    const deletedLines: { idx: number; line: LineRecordType }[] = [];
    const otherLines: { idx: number; line: LineRecordType }[] = [];

    memoLines.forEach((line, idx) => {
      if (line.coords === undefined) return;

      const lineArray = latLonObjectsToLatLonArray(line.coords);
      if (lineArray.length === 1) {
        lineArray.push([lineArray[0][0] + 0.0000001, lineArray[0][1] + 0.0000001]);
      }

      const lineGeometry = turf.lineString(lineArray);
      if (booleanIntersects(turf.lineString(eraserLineLatLonArray), lineGeometry)) {
        deletedLines.push({ idx, line });
      } else {
        otherLines.push({ idx, line });
      }
    });

    if (deletedLines.length > 0) {
      const updatedDeletedLines = [...deletedLines];

      otherLines.forEach(({ idx, line }) => {
        const sameGroup = deletedLines.find((dline) => dline.line.id === line.field._group);
        if (sameGroup) updatedDeletedLines.push({ idx, line });
      });

      updatedDeletedLines.sort((a, b) => a.idx - b.idx);
      updateHistoryAndDeleteRecords(updatedDeletedLines);
    }

    setFuture([]);
    clearMapMemoEditingLine();
  }, [clearMapMemoEditingLine, memoLines, updateHistoryAndDeleteRecords]);

  /**
   * Handles pen eraser (partial) release.
   * 消しゴム軌跡と交差した区間だけを消し、残った区間は先頭を元レコードの更新、
   * 2本目以降を新規レコードとして保存する。元レコードidが残るため_groupで
   * ぶら下がるブラシ・スタンプは生存する（全消し時のみ巻き込み削除）。
   */
  const handlePenEraserPartialRelease = useCallback(() => {
    const eraserLineLatLonArray = [...mapMemoEditingLineLatLon.current];
    //消しゴムの表示幅（＝ペンの太さ）相当を度に変換してバッファ半径にする
    const radiusDeg = calcDegreeRadius(penWidth, mapRegion, mapSize);

    const removed: { idx: number; line: LineRecordType }[] = [];
    const updated: { idx: number; line: LineRecordType; updatedLine: LineRecordType }[] = [];
    const added: LineRecordType[] = [];

    memoLines.forEach((line, idx) => {
      if (line.coords === undefined) return;
      //対象はペンストロークのみ。スタンプ・ブラシは専用の消しゴムを使う
      if (!isPenStrokeRecord(line)) return;

      const lineArray = latLonObjectsToLatLonArray(line.coords);
      if (lineArray.length < 2) return;

      const { erased, remainingSegments } = erasePartialLine(lineArray, eraserLineLatLonArray, radiusDeg);
      if (!erased) return;

      if (remainingSegments.length === 0) {
        removed.push({ idx, line });
      } else {
        //矢印は元の線の端を含む断片にだけ残す（全断片に付けると切れ目に余計な矢印が出る。作図監査 E-L9）
        const fragments = remainingSegments.map((segment) => arrowFragment(line.field._strokeStyle, lineArray, segment));
        const fragmentField = (strokeStyle: unknown): RecordType['field'] =>
          strokeStyle === line.field._strokeStyle
            ? { ...line.field }
            : { ...line.field, _strokeStyle: strokeStyle as string };
        const [firstFragment, ...restFragments] = fragments;
        const firstCoords = latlonArrayToLatLonObjects(firstFragment.positions);
        updated.push({
          idx,
          line,
          updatedLine: {
            ...line,
            coords: firstCoords,
            centroid: calcLineMidPoint(firstCoords),
            field: fragmentField(firstFragment.style),
            updatedAt: Date.now(),
          },
        });
        restFragments.forEach((fragment) => {
          const coords = latlonArrayToLatLonObjects(fragment.positions);
          added.push({
            ...line,
            id: ulid(),
            coords,
            centroid: calcLineMidPoint(coords),
            field: fragmentField(fragment.style),
            updatedAt: Date.now(),
          });
        });
      }
    });

    if (activeMemoRecordSet !== undefined && (removed.length > 0 || updated.length > 0)) {
      //全消しになった線に_groupでぶら下がるブラシ・スタンプは巻き込み削除（既存の丸ごと消しゴムと同じ挙動）
      const removedIds = new Set(removed.map((item) => item.line.id));
      memoLines.forEach((line, idx) => {
        if (removedIds.has(line.id)) return;
        const group = line.field._group;
        if (typeof group === 'string' && group !== '' && removedIds.has(group)) removed.push({ idx, line });
      });
      removed.sort((a, b) => a.idx - b.idx);

      if (removed.length > 0) {
        dispatch(
          deleteRecordsAction({
            layerId: activeMemoLayer!.id,
            userId: dataUser.uid,
            data: removed.map((item) => item.line),
          })
        );
      }
      if (updated.length > 0) {
        dispatch(
          updateRecordsAction({
            layerId: activeMemoLayer!.id,
            userId: dataUser.uid,
            data: updated.map((item) => item.updatedLine),
          })
        );
      }
      if (added.length > 0) {
        dispatch(addRecordsAction({ ...activeMemoRecordSet, data: added }));
      }

      setHistory((prev) => [
        ...(prev.length === MAX_HISTORY ? prev.slice(1) : prev),
        { operation: 'erase', data: { removed, updated, added } },
      ]);
    }

    setFuture([]);
    clearMapMemoEditingLine();
  }, [
    activeMemoLayer,
    activeMemoRecordSet,
    clearMapMemoEditingLine,
    dataUser.uid,
    dispatch,
    mapRegion,
    mapSize,
    memoLines,
    penWidth,
  ]);

  /**
   * Handles brush eraser release
   */
  const handleBrushEraserRelease = useCallback(() => {
    const eraserLineLatLonArray = [...mapMemoEditingLineLatLon.current];
    const deletedLines: { idx: number; line: LineRecordType }[] = [];

    memoLines.forEach((line, idx) => {
      if (line.coords === undefined || !isBrushTool(line.field._strokeStyle as string)) return;

      const lineArray = latLonObjectsToLatLonArray(line.coords);
      const brushLineGeometry = turf.lineString(lineArray);
      const lineGeometry = turf.lineString(eraserLineLatLonArray);

      if (booleanIntersects(brushLineGeometry, lineGeometry)) {
        deletedLines.push({ idx, line });
      }
    });

    if (deletedLines.length > 0) {
      updateHistoryAndDeleteRecords(deletedLines);
    }

    setFuture([]);
    clearMapMemoEditingLine();
  }, [clearMapMemoEditingLine, memoLines, updateHistoryAndDeleteRecords]);

  /**
   * Handles stamp eraser release
   */
  const handleStampEraserRelease = useCallback(() => {
    const eraserLineLatLonArray = [...mapMemoEditingLineLatLon.current];
    const deletedLines: { idx: number; line: LineRecordType }[] = [];

    memoLines.forEach((line, idx) => {
      if (line.coords === undefined || !Object.keys(STAMP).includes(line.field._stamp as string)) return;

      const stampLatLon = latLonObjectsToLatLonArray(line.coords)[0];
      const stampGeometry = buffer(turf.point(stampLatLon), mapRegion.latitudeDelta);
      if (stampGeometry === undefined) return;

      let polygonGeometry;
      if (eraserLineLatLonArray.length < 4) {
        eraserLineLatLonArray.push([eraserLineLatLonArray[0][0] + 0.0000001, eraserLineLatLonArray[0][1] + 0.0000001]);
        polygonGeometry = buffer(turf.lineString(eraserLineLatLonArray), mapRegion.latitudeDelta);
      } else {
        eraserLineLatLonArray.push(eraserLineLatLonArray[0]);
        polygonGeometry = turf.polygon([eraserLineLatLonArray]);
      }

      if (polygonGeometry === undefined) return;

      if (booleanContains(polygonGeometry, stampGeometry) || booleanIntersects(polygonGeometry, stampGeometry)) {
        deletedLines.push({ idx, line });
      }
    });

    if (deletedLines.length > 0) {
      updateHistoryAndDeleteRecords(deletedLines);
    }

    setFuture([]);
    clearMapMemoEditingLine();
  }, [clearMapMemoEditingLine, mapRegion, memoLines, updateHistoryAndDeleteRecords]);

  /**
   * Handles the end of a touch gesture
   */
  const handleReleaseMapMemo = useCallback(() => {
    //1€フィルタは実際のタッチ位置より少し遅れて追従するため、
    //離した瞬間に最後の生タッチ位置を終点として追加し、止めた場所まで線を届かせる
    const finalTouchXY = lastTouchXY.current;

    const isSnappedWithLine = snappedLine.current !== undefined && snappedLine.current.coordsXY.length > 1;

    if (isPenTool(currentMapMemoTool)) {
      if (finalTouchXY !== null && !isStraightStyle && mapMemoEditingLineLatLon.current.length > 0) {
        appendPenPointLatLon(xyToLatLon(finalTouchXY, mapRegionRef.current, mapSize, mapViewRef));
      }
      handlePenToolRelease();
    } else if (isStampTool(currentMapMemoTool)) {
      handleStampToolRelease();
    } else if (isBrushTool(currentMapMemoTool)) {
      handleBrushToolRelease(isSnappedWithLine);
    } else if (currentMapMemoTool === 'BRUSH_ERASER') {
      handleBrushEraserRelease();
    } else if (currentMapMemoTool === 'STAMP_ERASER') {
      handleStampEraserRelease();
    } else if (currentMapMemoTool === 'PEN_ERASER') {
      handlePenEraserRelease();
    } else if (currentMapMemoTool === 'PEN_ERASER_PARTIAL') {
      handlePenEraserPartialRelease();
    }
  }, [
    appendPenPointLatLon,
    currentMapMemoTool,
    handleBrushEraserRelease,
    handleBrushToolRelease,
    handlePenEraserRelease,
    handlePenEraserPartialRelease,
    handlePenToolRelease,
    handleStampEraserRelease,
    handleStampToolRelease,
    isStraightStyle,
    mapSize,
    mapViewRef,
  ]);

  /**
   * Sets pen color based on HSV values
   */
  const selectPenColor = useCallback((hue: number, sat: number, val: number, alpha: number) => {
    setVisibleMapMemoColor(false);
    const rgbaString = hsv2rgbaString(hue, sat, val, alpha);
    setPenColor(rgbaString);
  }, []);

  const restorePenColor = useCallback((color: string) => {
    setPenColor(color);
  }, []);

  /**
   * Clears the undo/redo history
   */
  const clearMapMemoHistory = useCallback(() => {
    setHistory([]);
    setFuture([]);
  }, []);

  /**
   * Undo/Redo の結果をストアへ確定する。画面の線（削除済みを除いたもの）だけで集合を置き換えると、
   * 削除の墓標が消えて別端末から削除した線が戻り、アップロード済みの線を Undo で消しても墓標が残らない。
   * 消えた線は通常の削除と同じく墓標（アップロード済み）か物理削除にし、戻した・変えた線は更新日時を進める
   */
  const commitMemoLines = useCallback(
    (before: LineRecordType[], after: LineRecordType[]) => {
      if (!activeMemoRecordSet) return;
      const fullBucket =
        store
          .getState()
          .dataSet.find((d) => d.layerId === activeMemoRecordSet.layerId && d.userId === activeMemoRecordSet.userId)
          ?.data ?? [];
      dispatch(
        setRecordSetAction({
          ...activeMemoRecordSet,
          data: mergeMemoHistoryResult(before, after, fullBucket, Date.now()),
        })
      );
    },
    [activeMemoRecordSet, dispatch, store]
  );

  /**
   * Undoes the last map memo operation
   */
  const pressUndoMapMemo = useCallback(() => {
    //保存待ちの線があるときは、その最後の1本を保存前に取り消す。
    //先に保存してから履歴を巻き戻すと、この閉包の history に保存分の履歴がまだ無いため
    //1つ前の操作が取り消され、保存した線は履歴からもストアからも消えてしまう
    if (timer.current !== undefined && mapMemoLines.length > 0) {
      clearTimeout(timer.current);
      timer.current = undefined;
      const remaining = mapMemoLines.slice(0, -1);
      const undoneLine = mapMemoLines[mapMemoLines.length - 1];
      if (remaining.length > 0) {
        saveMapMemo(remaining);
      } else {
        setMapMemoLines([]);
      }
      //保存後の線と同じく Redo で戻せるようにする。saveMapMemo が future を空にした後に積む（関数形で順序を保つ）
      setFuture((prev) => [...prev, { operation: 'pending', data: [undoneLine] }]);
      return;
    }
    if (history.length === 0 || !activeMemoRecordSet) return;

    const lastOperation = history[history.length - 1];
    setHistory(history.slice(0, -1));
    setFuture([...future, lastOperation]);

    // 現在のラインは activeMemoRecordSet.data から再構築する
    let newDrawLine = [...(activeMemoRecordSet.data as LineRecordType[])];

    if (lastOperation.operation === 'add') {
      newDrawLine = newDrawLine.filter((line) => !lastOperation.data.some((item) => item.line.id === line.id));
    } else if (lastOperation.operation === 'remove') {
      lastOperation.data.forEach(({ idx, line }) => {
        newDrawLine.splice(idx, 0, line);
      });
    } else if (lastOperation.operation === 'update') {
      newDrawLine[lastOperation.data[0].idx] = lastOperation.data[0].line;
    } else if (lastOperation.operation === 'erase') {
      const { removed, updated, added } = lastOperation.data;
      //追加セグメントを除去 → 更新レコードを元に戻す → 削除レコードを元の位置へ復元
      const addedIds = new Set(added.map((line) => line.id));
      newDrawLine = newDrawLine.filter((line) => !addedIds.has(line.id));
      updated.forEach(({ line, updatedLine }) => {
        const index = newDrawLine.findIndex((l) => l.id === updatedLine.id);
        if (index !== -1) newDrawLine[index] = line;
      });
      removed.forEach(({ idx, line }) => {
        newDrawLine.splice(idx, 0, line);
      });
    }

    commitMemoLines(memoLines, newDrawLine);
  }, [history, activeMemoRecordSet, future, mapMemoLines, saveMapMemo, commitMemoLines, memoLines]);

  /**
   * Redoes the last undone map memo operation
   */
  const pressRedoMapMemo = useCallback(() => {
    if (future.length === 0) return;
    const nextOperation = future[future.length - 1];
    //保存待ちのまま取り消した線は、まだレコードが無い（初回はメモのレコードセットも無い）ので保存待ちへ戻す。
    //履歴へは保存時に積まれる
    if (nextOperation.operation === 'pending') {
      setFuture(future.slice(0, -1));
      queuePendingSave([...mapMemoLines, ...nextOperation.data]);
      return;
    }
    if (!activeMemoRecordSet) return;

    setFuture(future.slice(0, -1));
    setHistory([...history, nextOperation]);

    let newDrawLine = [...memoLines];

    if (nextOperation.operation === 'add') {
      newDrawLine = [...newDrawLine, ...nextOperation.data.map(({ line }) => line)];
    } else if (nextOperation.operation === 'remove') {
      newDrawLine = newDrawLine.filter((line) => !nextOperation.data.some((item) => item.line.id === line.id));
    } else if (nextOperation.operation === 'update') {
      nextOperation.data.forEach(({ updatedLine }) => {
        if (updatedLine) {
          const index = newDrawLine.findIndex((l) => l.id === updatedLine.id);
          if (index !== -1) {
            newDrawLine[index] = {
              ...newDrawLine[index],
              coords: updatedLine.coords,
              field: { ...updatedLine.field },
            };
          }
        }
      });
    } else if (nextOperation.operation === 'erase') {
      const { removed, updated, added } = nextOperation.data;
      const removedIds = new Set(removed.map((item) => item.line.id));
      newDrawLine = newDrawLine.filter((line) => !removedIds.has(line.id));
      updated.forEach(({ updatedLine }) => {
        const index = newDrawLine.findIndex((l) => l.id === updatedLine.id);
        if (index !== -1) newDrawLine[index] = updatedLine;
      });
      newDrawLine = [...newDrawLine, ...added];
    }

    commitMemoLines(memoLines, newDrawLine);
  }, [future, activeMemoRecordSet, history, memoLines, commitMemoLines, mapMemoLines, queuePendingSave]);

  /**
   * Changes the active layer's color type to individual
   */
  //プロジェクトが変わったら履歴と描きかけを持ち越さない。
  //持ち越すと、undoで前のプロジェクトのレコードが現在のメモレイヤへ入ってしまう
  useEffect(() => {
    setHistory([]);
    setFuture([]);
    isDrawingPaused.current = false;
    mapMemoEditingLine.current = [];
    mapMemoEditingLineLatLon.current = [];
  }, [projectId]);

  // Clean up timers on unmount
  useEffect(() => {
    return () => {
      if (timer.current) {
        clearTimeout(timer.current);
      }
      if (handoffTimer.current) {
        clearTimeout(handoffTimer.current);
      }
    };
  }, []);

  return {
    visibleMapMemoColor,
    visibleMapMemoSettings,
    mapMemoSettingsTab,
    currentMapMemoTool,
    currentPenWidth,
    penColor,
    penWidth,
    mapMemoEditingLine,
    mapMemoEditingLineLatLon,
    editableMapMemo,
    activeMemoLayer,
    isPencilModeActive,
    isUndoable,
    isRedoable,
    mapMemoLines: displayMapMemoLines,
    snapWithLine,
    arrowStyle,
    isStraightStyle,
    setMapMemoTool,
    setPenWidth,
    setVisibleMapMemoColor,
    setVisibleMapMemoSettings,
    setMapMemoSettingsTab,
    setArrowStyle,
    selectPenColor,
    restorePenColor,
    handleGrantMapMemo,
    handleMoveMapMemo,
    handleReleaseMapMemo,
    pressUndoMapMemo,
    pressRedoMapMemo,
    clearMapMemoHistory,
    clearMapMemoEditingLine,
    pauseMapMemoDrawing,
    flushPausedPenStroke,
    flushMapMemoBeforeLeave,
    setPencilModeActive,
    setSnapWithLine,
    setIsStraightStyle,
  } as const;
};
