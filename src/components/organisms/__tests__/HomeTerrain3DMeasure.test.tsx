import React from 'react';
import { render } from '@testing-library/react-native';
import { HomeTerrain3DMeasure } from '../HomeTerrain3DMeasure';
import { MeasureContext } from '../../../contexts/Measure';
import { MapViewStableContext } from '../../../contexts/MapViewStable';
import { TerrainScene } from '../../../utils/terrain3d/TerrainScene';
import { LocationType } from '../../../types';

jest.mock('../../../hooks/useTerrain3DProjection', () => ({
  useTerrain3DProjection: (_scene: unknown, location: LocationType | null) =>
    location === null ? null : { x: location.longitude, y: location.latitude, cameraHeading: 0 },
}));

const A = { latitude: 35, longitude: 138.5 } as LocationType;
const B = { latitude: 35.01, longitude: 138.51 } as LocationType;

const renderMeasure = async (scene: TerrainScene, measureA: LocationType | null, measureB: LocationType | null) => {
  const measure = {
    isMeasuring: measureA !== null,
    measureA,
    measureB,
    startMeasure: jest.fn(),
    setMeasureB: jest.fn(),
    endMeasure: jest.fn(),
  };
  const ui = (a: LocationType | null, b: LocationType | null) => (
    <MapViewStableContext.Provider value={{ zoom: 15 } as React.ContextType<typeof MapViewStableContext>}>
      <MeasureContext.Provider value={{ ...measure, measureA: a, measureB: b, isMeasuring: a !== null }}>
        <HomeTerrain3DMeasure scene={scene} />
      </MeasureContext.Provider>
    </MapViewStableContext.Provider>
  );
  const result = await render(ui(measureA, measureB));
  return { ...result, rerenderWith: async (a: LocationType | null, b: LocationType | null) => result.rerender(ui(a, b)) };
};

describe('HomeTerrain3DMeasure', () => {
  const makeScene = () => ({ setOverlays: jest.fn() }) as unknown as TerrainScene & { setOverlays: jest.Mock };

  it('起点と終点がそろうと、2点を結ぶ線を測定用の系統へ渡す', async () => {
    const scene = makeScene();
    await renderMeasure(scene, A, B);
    const last = scene.setOverlays.mock.calls.at(-1);
    expect(last?.[0]).toBe('measure');
    expect(last?.[1]).toHaveLength(1);
    expect(last?.[1][0]).toMatchObject({ kind: 'line', coords: [A, B] });
    expect(last?.[1][0].widthMeters).toBeGreaterThan(0);
  });

  it('終点が無いあいだは線を描かない', async () => {
    const scene = makeScene();
    await renderMeasure(scene, A, null);
    expect(scene.setOverlays).toHaveBeenLastCalledWith('measure', []);
  });

  it('測定を終えると線を消す', async () => {
    const scene = makeScene();
    const { rerenderWith } = await renderMeasure(scene, A, B);
    await rerenderWith(null, null);
    expect(scene.setOverlays).toHaveBeenLastCalledWith('measure', []);
  });

  it('3Dを閉じる（アンマウント）と線を残さない', async () => {
    const scene = makeScene();
    const { unmount } = await renderMeasure(scene, A, B);
    await unmount();
    expect(scene.setOverlays).toHaveBeenLastCalledWith('measure', []);
  });
});
