/**
 * 3D表示中の二点間距離測定の線と端点。
 *
 * 2DのHomeMeasureに相当する。線はシーンのオーバーレイ系統へ地形にドレープするリボンとして渡し、
 * 端点はRNのビューを投影位置に重ねる（HomeTerrain3DFocusMarkerと同じ方式）。
 * 3Dのリボンは破線を持てないので、2Dの破線の代わりに実線で描く。
 */
import React, { useContext, useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { COLOR } from '../../constants/AppConstants';
import { MeasureContext } from '../../contexts/Measure';
import { MapViewStableContext } from '../../contexts/MapViewStable';
import { useTerrain3DProjection } from '../../hooks/useTerrain3DProjection';
import { LocationType } from '../../types';
import { parseColorToRgba } from '../../utils/terrain3d/colorUtils';
import { MERCATOR_CIRCUMFERENCE } from '../../utils/terrain3d/coords';
import { TerrainScene } from '../../utils/terrain3d/TerrainScene';

interface Props {
  scene: TerrainScene | null;
}

/** 線幅[px]。2Dの白縁＋破線（6px/3px）に見た目の太さを合わせる */
const MEASURE_LINE_WIDTH_PX = 5;
/** 端点の投影更新間隔[ms]（2点だけなので細かめでよい） */
const PROJECT_INTERVAL_MS = 100;
const DOT_SIZE = 14;

export const HomeTerrain3DMeasure = React.memo(({ scene }: Props) => {
  const { measureA, measureB } = useContext(MeasureContext);
  // ズームは線幅の換算にだけ使う（位置更新で再レンダリングされない安定値）
  const { zoom } = useContext(MapViewStableContext);
  const color = useMemo(() => parseColorToRgba(COLOR.ORANGE), []);

  useEffect(() => {
    if (scene === null) return;
    if (!measureA || !measureB) {
      scene.setOverlays('measure', []);
      return;
    }
    const widthMeters = (MEASURE_LINE_WIDTH_PX * MERCATOR_CIRCUMFERENCE) / (256 * Math.pow(2, zoom));
    scene.setOverlays('measure', [
      { id: 'measure-line', kind: 'line', coords: [measureA, measureB], color, widthMeters },
    ]);
  }, [scene, measureA, measureB, zoom, color]);

  // 2Dへ戻る・3Dを閉じるときに線を残さない
  useEffect(() => {
    return () => scene?.setOverlays('measure', []);
  }, [scene]);

  return (
    <>
      <MeasurePoint scene={scene} location={measureA} />
      <MeasurePoint scene={scene} location={measureB} />
    </>
  );
});

const MeasurePoint = React.memo(
  ({ scene, location }: { scene: TerrainScene | null; location: LocationType | null }) => {
    const screen = useTerrain3DProjection(scene, location, PROJECT_INTERVAL_MS);
    // 位置はtransformではなくleft/topで与える（サイズ0Viewのtransform更新は画面に反映されない）
    const anchorStyle = useMemo(
      () => (screen === null ? null : [styles.anchor, { left: screen.x, top: screen.y }]),
      [screen]
    );
    if (location === null || anchorStyle === null) return null;
    return (
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <View style={anchorStyle}>
          <View style={styles.dot} />
        </View>
      </View>
    );
  }
);

const styles = StyleSheet.create({
  anchor: {
    height: 0,
    position: 'absolute',
    width: 0,
  },
  dot: {
    backgroundColor: COLOR.ORANGE,
    borderColor: COLOR.WHITE,
    borderRadius: DOT_SIZE / 2,
    borderWidth: 2,
    height: DOT_SIZE,
    left: -DOT_SIZE / 2,
    position: 'absolute',
    top: -DOT_SIZE / 2,
    width: DOT_SIZE,
  },
});
