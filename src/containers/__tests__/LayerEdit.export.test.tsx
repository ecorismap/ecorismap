/**
 * レイヤ設定からの書き出し。レイヤ単体もグループも、データを含めるか設定だけかを選ばせる。
 * 記録が無ければどちらでも同じなので聞かない
 */
import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';
import LayerEditContainer from '../LayerEdit';
import { ExportCancelledError } from '../../utils/zipProgress';

const mockCaptured: { ctx: { pressExportLayer: () => Promise<void> } | undefined } = { ctx: undefined };
const mockLayer = { id: 'L1', name: '植物調査', type: 'POINT', field: [] };
const mockGroup = { id: 'G1', name: '調査A', type: 'LAYERGROUP', field: [] };
const mockChild = { id: 'L2', name: '動物調査', type: 'POINT', field: [], groupId: 'G1' };
let mockTarget: unknown = mockLayer;
let mockState: { layers: unknown[]; dataSet: { layerId: string; userId?: string; data: unknown[] }[] };

jest.mock('../../components/pages/LayerEdit', () => {
  const { useContext } = jest.requireActual('react');
  const { LayerEditContext } = jest.requireActual('../../contexts/LayerEdit');
  return function MockLayerEdit() {
    mockCaptured.ctx = useContext(LayerEditContext);
    return null;
  };
});
jest.mock('../../components/molecules/Loading', () => ({ Loading: () => null }));
const mockAlertAsync = jest.fn(async (_message: string) => undefined);
const mockChoiceAsync = jest.fn(
  async (_title: string, _message: string, _choices: unknown): Promise<string | undefined> => 'withData'
);
jest.mock('../../components/molecules/AlertAsync', () => ({
  AlertAsync: (message: string) => mockAlertAsync(message),
  ChoiceAsync: (title: string, message: string, choices: unknown) => mockChoiceAsync(title, message, choices),
  ConfirmAsync: jest.fn(async () => true),
  waitForModalTransition: jest.fn(async () => undefined),
}));
jest.mock('../../i18n/config', () => ({
  t: (key: string, options?: { count?: number }) => (options?.count === undefined ? key : `${key}:${options.count}`),
}));
jest.mock('react-redux', () => ({
  ...jest.requireActual('react-redux'),
  useStore: () => ({ getState: () => mockState }),
}));
jest.mock('../../modules/selectors', () => ({
  selectNonDeletedDataSet: (state: { dataSet: unknown[] }) => state.dataSet,
}));
jest.mock('../../contexts/BottomSheetNavigationContext', () => ({
  useBottomSheetNavigation: () => ({ navigate: jest.fn() }),
  useBottomSheetRoute: () => ({ params: { targetLayer: mockTarget, isEdited: false } }),
}));
jest.mock('../../hooks/useLayerEdit', () => ({
  discardPendingLayerPreset: jest.fn(),
  useLayerEdit: () => ({ targetLayer: mockTarget, isEdited: false }),
}));
jest.mock('../../hooks/usePermission', () => ({ usePermission: () => ({ isRunningProject: false }) }));
const mockGenerateLayer = jest.fn(async (..._args: unknown[]) => ['layer']);
const mockGenerateGroup = jest.fn(async (..._args: unknown[]) => ['group']);
jest.mock('../../hooks/useGeoFile', () => ({
  useGeoFile: () => ({ generateExportGeoData: mockGenerateLayer, generateExportLayerGroupData: mockGenerateGroup }),
}));
const mockExportGeoFile = jest.fn(async (..._args: unknown[]) => 'saved');
jest.mock('../../utils/File', () => ({ exportGeoFile: (...args: unknown[]) => mockExportGeoFile(...args) }));

const pressExport = async () => {
  await render(<LayerEditContainer />);
  await waitFor(() => expect(mockCaptured.ctx).toBeDefined());
  await act(async () => {
    await mockCaptured.ctx?.pressExportLayer();
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  mockCaptured.ctx = undefined;
  mockTarget = mockLayer;
  mockState = {
    layers: [mockLayer, mockGroup, mockChild],
    dataSet: [
      { layerId: 'L1', userId: 'u1', data: [{ id: 'a' }, { id: 'b' }] },
      { layerId: 'L1', userId: 'u2', data: [{ id: 'c' }] },
      { layerId: 'L2', userId: 'u1', data: [{ id: 'd' }] },
    ],
  };
});

describe('レイヤ単体の書き出し', () => {
  it('「データも含める」なら、そのレイヤの全員分の記録を、写真と辞書つきで書き出す', async () => {
    await pressExport();
    expect(mockChoiceAsync.mock.calls[0][1]).toBe('LayerEdit.confirm.exportLayer:3');
    expect(mockGenerateLayer).toHaveBeenCalledWith(
      mockLayer,
      [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      expect.stringMatching(/^植物調査_/),
      { settingsOnly: false, exportDictionary: true, exportPhoto: true }
    );
    expect(mockExportGeoFile.mock.calls[0][1]).toMatch(/^layer_植物調査_/);
    expect(mockAlertAsync).toHaveBeenCalledWith('hooks.message.successExportData');
  });

  it('「設定のみ」なら、記録を渡さない', async () => {
    mockChoiceAsync.mockResolvedValueOnce('settingsOnly');
    await pressExport();
    expect(mockGenerateLayer.mock.calls[0][1]).toEqual([]);
    expect(mockGenerateLayer.mock.calls[0][3]).toMatchObject({ settingsOnly: true, exportDictionary: true });
  });

  it('キャンセルなら何も書き出さず、もう一度押せる', async () => {
    mockChoiceAsync.mockResolvedValueOnce(undefined);
    await pressExport();
    expect(mockExportGeoFile).not.toHaveBeenCalled();
    await act(async () => {
      await mockCaptured.ctx?.pressExportLayer();
    });
    expect(mockExportGeoFile).toHaveBeenCalledTimes(1);
  });

  it('記録が無ければ聞かずに設定だけを書き出す', async () => {
    mockState.dataSet = [];
    await pressExport();
    expect(mockChoiceAsync).not.toHaveBeenCalled();
    expect(mockGenerateLayer.mock.calls[0][3]).toMatchObject({ settingsOnly: true });
    expect(mockExportGeoFile).toHaveBeenCalledTimes(1);
  });

  it('途中で中止したら何も出さず、失敗したら知らせる', async () => {
    mockExportGeoFile.mockRejectedValueOnce(new ExportCancelledError());
    await pressExport();
    expect(mockAlertAsync).not.toHaveBeenCalled();
    mockExportGeoFile.mockRejectedValueOnce(new Error('memory'));
    await act(async () => {
      await mockCaptured.ctx?.pressExportLayer();
    });
    expect(mockAlertAsync).toHaveBeenCalledWith('hooks.message.failExport');
  });
});

describe('グループの書き出し', () => {
  beforeEach(() => {
    mockTarget = mockGroup;
  });

  it('中のレイヤの数を見せて選ばせ、記録の取り出し方を渡す', async () => {
    await pressExport();
    expect(mockChoiceAsync.mock.calls[0][1]).toBe('LayerEdit.confirm.exportGroup:1');
    const [group, children, , getRecords] = mockGenerateGroup.mock.calls[0];
    expect(group).toBe(mockGroup);
    expect(children).toEqual([mockChild]);
    expect((getRecords as (id: string) => unknown[])('L2')).toEqual([{ id: 'd' }]);
    expect(mockExportGeoFile.mock.calls[0][1]).toMatch(/^group_調査A_/);
  });

  it('中のレイヤに記録が無ければ、聞かずに設定だけを書き出す', async () => {
    mockState.dataSet = [mockState.dataSet[0]];
    await pressExport();
    expect(mockChoiceAsync).not.toHaveBeenCalled();
    expect(mockGenerateGroup.mock.calls[0][3]).toBeUndefined();
  });

  it('空のグループは、グループの設定だけを書き出す', async () => {
    mockState.layers = [mockGroup];
    await pressExport();
    expect(mockGenerateGroup).not.toHaveBeenCalled();
    expect(mockGenerateLayer.mock.calls[0][3]).toMatchObject({ settingsOnly: true });
  });
});
