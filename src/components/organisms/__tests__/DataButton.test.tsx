/**
 * 共通データのレイヤは調査中に編集できないが、書き出しは止めない。
 * 「データの保存」やグループの書き出しには共通データも入るので、データ一覧だけ使えないと扱いが揃わない
 */
import React from 'react';
import { render, fireEvent } from '@testing-library/react-native';
import { DataButton } from '../DataButton';
import { DataContext } from '../../../contexts/Data';
import { LayerType } from '../../../types';

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'View' }));

type ContextValue = React.ComponentProps<typeof DataContext.Provider>['value'];

const pressAllButtons = async (state: { isEditable: boolean; isChecked: boolean; isExporting: boolean }) => {
  const handlers = { pressAddData: jest.fn(), pressDeleteData: jest.fn(), pressExportData: jest.fn() };
  const value = {
    layer: { id: 'L1', type: 'POINT', permission: 'COMMON' } as LayerType,
    projectId: 'P1',
    ...state,
    ...handlers,
  } as unknown as ContextValue;
  const screen = await render(
    <DataContext.Provider value={value}>
      <DataButton />
    </DataContext.Provider>
  );
  for (const id of ['data-add', 'data-export', 'data-delete']) await fireEvent.press(screen.getByTestId(id));
  return handlers;
};

describe('DataButton', () => {
  it('編集できないレイヤでも書き出せる。追加と削除はできない', async () => {
    const handlers = await pressAllButtons({ isEditable: false, isChecked: true, isExporting: false });
    expect(handlers.pressExportData).toHaveBeenCalledTimes(1);
    expect(handlers.pressAddData).not.toHaveBeenCalled();
    expect(handlers.pressDeleteData).not.toHaveBeenCalled();
  });

  it('編集できるレイヤでは、追加・書き出し・削除のすべてができる', async () => {
    const handlers = await pressAllButtons({ isEditable: true, isChecked: true, isExporting: false });
    expect(handlers.pressExportData).toHaveBeenCalledTimes(1);
    expect(handlers.pressAddData).toHaveBeenCalledTimes(1);
    expect(handlers.pressDeleteData).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['何もチェックしていない', { isChecked: false, isExporting: false }],
    ['書き出し中の', { isChecked: true, isExporting: true }],
  ])('%sときは書き出せない', async (_, state) => {
    const handlers = await pressAllButtons({ isEditable: false, ...state });
    expect(handlers.pressExportData).not.toHaveBeenCalled();
  });
});
