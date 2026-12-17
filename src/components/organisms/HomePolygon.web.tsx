import React, { useMemo } from 'react';
import { View } from 'react-native';
import { Layer, Source } from 'react-map-gl/maplibre';
import { RecordType, LayerType } from '../../types';
import { generateGeoJson } from '../../utils/Geometry';
import { getDataStylePolygon, getDataStylePolygonOutline, getLabelStyle, LABELS_PLACEHOLDER_ID } from '../../utils/MapGl.web';

interface Props {
  data: RecordType[];
  layer: LayerType;
  zoom: number;
  zIndex: number;
}

export const Polygon = React.memo((props: Props) => {
  const { data, layer, zoom } = props;
  const displayName = data.length === 0 ? '' : data[0].displayName ? data[0].displayName : '';
  const userId = data.length === 0 ? '' : data[0].userId ? data[0].userId : '';

  const labelStyle = useMemo(() => getLabelStyle(layer, userId, displayName), [layer, userId, displayName]);
  const dataStylePolygon = useMemo(
    () => getDataStylePolygon(layer, userId, displayName),
    [layer, userId, displayName]
  );
  const dataStyleOutline = useMemo(
    () => getDataStylePolygonOutline(layer, userId, displayName),
    [layer, userId, displayName]
  );

  const geojsonData = useMemo(
    () => generateGeoJson(data, layer.field, 'POLYGON', layer.name, layer.permission),
    [data, layer]
  );
  const geojsonLabel = useMemo(
    () => generateGeoJson(data, layer.field, 'CENTROID', layer.name, layer.permission, layer),
    [data, layer]
  );

  if (data === undefined || data.length === 0) return null;
  return (
    <View>
      {zoom >= 11 && (
        //@ts-ignore
        <Source type="geojson" data={geojsonLabel}>
          {/*// @ts-ignore*/}
          <Layer {...labelStyle} />
        </Source>
      )}
      {/*// @ts-ignore*/}
      <Source id={`outline-${layer.id}_${userId}`} type="geojson" data={geojsonData} promoteId={'_id'}>
        {/*// @ts-ignore*/}
        <Layer {...dataStyleOutline} beforeId={LABELS_PLACEHOLDER_ID} />
      </Source>
      {/*// @ts-ignore*/}
      <Source id={`${layer.id}_${userId}`} type="geojson" data={geojsonData} promoteId={'_id'}>
        {/*// @ts-ignore*/}
        <Layer {...dataStylePolygon} beforeId={LABELS_PLACEHOLDER_ID} />
      </Source>
    </View>
  );
});
