import React, { useMemo } from 'react';
import { View } from 'react-native';
import { Layer, Source } from 'react-map-gl/maplibre';
import { RecordType, LayerType, LineRecordType, ArrowStyleType } from '../../types';
import { generateGeoJson } from '../../utils/Geometry';
import { getDataStyleLine, getLabelStyle, LABELS_PLACEHOLDER_ID } from '../../utils/MapGl.web';
import { isBrushTool } from '../../utils/General';
import { HomeMapMemoStamp } from './HomeMapMemoStamp';
import { HomeMapMemoBrush } from './HomeMapMemoBrush';
import { COLOR } from '../../constants/AppConstants';
import { generateLabel, getColor, getLineWidthAtZoom, isGnssQualityColored, SYMBOL_BASE_SIZE_PX } from '../../utils/Layer';
import { toMemoZoom } from '../../utils/memoZoom';
import { LineArrow } from '../atoms';
import { splitTrackFixSegments } from '../../utils/Location';

interface Props {
  data: LineRecordType[];
  layer: LayerType;
  zoom: number;
  zIndex: number;
  selectedRecord: { layerId: string; record: RecordType } | undefined;
  //矢印ヘッドの太さ計算用の小数ズーム（線本体はMapLibre式で正確に処理される）
  zoomDecimal?: number;
}

export const Line = React.memo((props: Props) => {
  const { data, layer, zoom, selectedRecord, zoomDecimal } = props;

  // _group を持たない地物（_groupを書かないメモ等）が、未選択時に
  // undefined === undefined で選択扱いになるのを防ぐ（ネイティブ HomeLine.tsx と同じ判定）
  const isFeatureSelected = (feature: LineRecordType) => {
    const selectedId = selectedRecord?.record?.id;
    return selectedId !== undefined && (feature.id === selectedId || feature.field._group === selectedId);
  };

  const { stampRecords, brushRecords, arrowRecords, lineRecords } = useMemo(() => {
    const stamps: LineRecordType[] = [];
    const brushes: LineRecordType[] = [];
    const arrows: LineRecordType[] = [];
    const lines: LineRecordType[] = [];
    (data ?? []).forEach((feature) => {
      if (!feature.visible) return;
      if (!feature.coords) return;
      if (feature.coords.length === 1) {
        stamps.push(feature);
      } else if (isBrushTool(feature.field._strokeStyle as string)) {
        brushes.push(feature);
      } else {
        const arrowStyle = feature.field._strokeStyle as ArrowStyleType;
        if (arrowStyle === 'ARROW_BOTH' || arrowStyle === 'ARROW_END' || arrowStyle === 'ARROW_START') {
          arrows.push(feature);
        }
        lines.push(feature);
      }
    });
    return { stampRecords: stamps, brushRecords: brushes, arrowRecords: arrows, lineRecords: lines };
  }, [data]);

  if (data === undefined || data.length === 0) return null;

  const displayName = data[0].displayName ? data[0].displayName : '';
  const userId = data[0].userId ? data[0].userId : '';

  //console.log(geojsonLabel);

  return (
    <>
      {stampRecords.map((feature) => {
        if (feature.coords === undefined) return null;

        const selected = isFeatureSelected(feature);
        const lineColor = selected ? COLOR.YELLOW : getColor(layer, feature);
        return (
          <HomeMapMemoStamp
            key={'stamp' + feature.id}
            feature={{ ...feature, coords: feature.coords[0] }}
            lineColor={lineColor}
            selected={selected}
            zoom={zoom}
            label={generateLabel(layer, feature)}
          />
        );
      })}
      {brushRecords.map((feature) => {
        const selected = isFeatureSelected(feature);
        const lineColor = selected ? COLOR.YELLOW : getColor(layer, feature);
        return (
          <HomeMapMemoBrush
            key={'brush' + feature.id}
            lineColor={lineColor}
            feature={feature}
            zoom={zoom}
            selected={selected}
          />
        );
      })}
      {arrowRecords.map((feature) => {
        if (feature.coords === undefined) return null;
        const selected = isFeatureSelected(feature);
        const lineColor = selected ? COLOR.YELLOW : getColor(layer, feature);
        const arrowStyle = feature.field._strokeStyle as ArrowStyleType;
        //_zoomはGoogle基準なので、maplibreのズームを揃えてから比べる（作図監査 E-L8）
        const strokeWidth = getLineWidthAtZoom(layer, feature, toMemoZoom(zoomDecimal ?? zoom));
        //飛翔線のように線幅がズームで変わらない線は、矢印も縮小せず行動記号と同じ基準の大きさにする
        const hasZoomLinkedWidth = typeof feature.field._zoom === 'number' && feature.field._zoom > 0;
        const arrowSizeScale = hasZoomLinkedWidth ? 1 : SYMBOL_BASE_SIZE_PX / 20;
        return (
          <LineArrow
            key={'arrow' + feature.id}
            coordinates={feature.coords}
            strokeColor={lineColor}
            strokeWidth={strokeWidth}
            arrowStyle={arrowStyle}
            sizeScale={arrowSizeScale}
          />
        );
      })}
      <PolylineComponent
        data={lineRecords}
        layer={layer}
        userId={userId}
        displayName={displayName}
        zoom={zoom}
      />
      {/* カラータイプ「測位品質」の軌跡はRTKのFIX/FLOAT区間を色分けする（選択中の軌跡は黄色の強調を優先） */}
      {isGnssQualityColored(layer) && (
        <TrackFixOverlay
          data={lineRecords}
          sourceId={`${layer.id}_${userId}_fix`}
          selectedId={selectedRecord?.layerId === layer.id ? selectedRecord.record?.id : undefined}
          lineWidth={layer.colorStyle.lineWidth ?? 1.5}
        />
      )}
    </>
  );
});

interface TrackFixOverlayProps {
  data: LineRecordType[];
  sourceId: string;
  selectedId: string | undefined;
  lineWidth: number;
}

const TrackFixOverlay = React.memo((props: TrackFixOverlayProps) => {
  const { data, sourceId, selectedId, lineWidth } = props;
  const geojson = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: data
        .filter((feature) => feature.id !== selectedId)
        .flatMap((feature) =>
          splitTrackFixSegments(feature.coords ?? []).map((segment) => ({
            type: 'Feature' as const,
            properties: { color: segment.color },
            geometry: {
              type: 'LineString' as const,
              coordinates: segment.coordinates.map((c) => [c.longitude, c.latitude]),
            },
          }))
        ),
    }),
    [data, selectedId]
  );
  if (geojson.features.length === 0) return null;
  return (
    //@ts-ignore
    <Source id={sourceId} type="geojson" data={geojson}>
      {/*// @ts-ignore*/}
      <Layer
        id={sourceId}
        type="line"
        beforeId={LABELS_PLACEHOLDER_ID}
        paint={{ 'line-color': ['get', 'color'], 'line-width': lineWidth }}
        layout={{ 'line-cap': 'butt', 'line-join': 'round' }}
      />
    </Source>
  );
});

interface PolylineProps {
  data: LineRecordType[];
  layer: LayerType;
  userId: string;
  displayName: string;
  zoom: number;
}

const PolylineComponent = React.memo((props: PolylineProps) => {
  const { data, layer, userId, displayName, zoom } = props;

  const labelStyle = useMemo(() => getLabelStyle(layer, userId, displayName), [layer, userId, displayName]);

  const dataStyle = useMemo(
    () => getDataStyleLine(layer, userId, displayName),
    [layer, userId, displayName]
  );

  const geojsonData = useMemo(
    () => generateGeoJson(data, layer.field, 'LINE', layer.name, layer.permission),
    [data, layer]
  );
  const geojsonLabel = useMemo(
    () => generateGeoJson(data, layer.field, 'LINEEND', layer.name, layer.permission, layer),
    [data, layer]
  );

  return (
    <View>
      {zoom >= 11 && (
        //@ts-ignore
        <Source type="geojson" data={geojsonLabel}>
          {/*// @ts-ignore*/}
          <Layer {...labelStyle} />
        </Source>
      )}

      {/*//@ts-ignore*/}
      <Source id={`${layer.id}_${userId}`} type="geojson" data={geojsonData} promoteId={'_id'}>
        {/*// @ts-ignore*/}
        <Layer {...dataStyle} beforeId={LABELS_PLACEHOLDER_ID} />
      </Source>
    </View>
  );
});
