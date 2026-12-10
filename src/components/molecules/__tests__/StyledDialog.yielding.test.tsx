import React from 'react';
import { Text } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import {
  MODAL_PRESENT_MS,
  MODAL_TRANSITION_MS,
  StyledDialog,
  showStyledDialog,
  useDialogPresence,
  useModalYieldingToDialog,
} from '../StyledDialog';

// 表示した直後のModalを閉じると、iOSでは空の透明なModalが残って画面が固まる。
// 表示アニメーションが終わるまで閉じないこと、その間はダイアログを出さないことを確かめる

const Yielding = ({ visible }: { visible: boolean }) => {
  const shown = useModalYieldingToDialog(visible);
  return <Text testID="yielding">{shown ? 'shown' : 'hidden'}</Text>;
};

const Presence = ({ visible }: { visible: boolean }) => {
  const shown = useDialogPresence('test-presence', visible);
  return <Text testID="presence">{shown ? 'shown' : 'hidden'}</Text>;
};

const advance = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
  });

const show = (message: string) =>
  act(async () => {
    showStyledDialog({ message });
  });

const textOf = (testID: string) => screen.getByTestId(testID).props.children;

describe('useModalYieldingToDialog', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('表示した直後にダイアログが来ても、表示アニメーションが終わるまでは閉じない', async () => {
    await render(
      <>
        <StyledDialog />
        <Yielding visible={true} />
      </>
    );
    await advance(MODAL_TRANSITION_MS);
    expect(textOf('yielding')).toBe('shown');

    // 表示から150ms後にダイアログが入る（起動時の確認ダイアログ）
    await advance(150);
    await show('startup dialog');
    expect(textOf('yielding')).toBe('shown');

    // ダイアログ側の待ち（MODAL_TRANSITION_MS）が過ぎても、Modalが残っている間は出さない
    await advance(MODAL_TRANSITION_MS);
    expect(textOf('yielding')).toBe('shown');
    expect(screen.queryByTestId('dialog-message')).toBeNull();

    // 表示からMODAL_PRESENT_MSで閉じる
    await advance(MODAL_PRESENT_MS - 150 - MODAL_TRANSITION_MS);
    expect(textOf('yielding')).toBe('hidden');
    expect(screen.queryByTestId('dialog-message')).toBeNull();

    // 閉じ終わるのを待ってからダイアログが出る
    await advance(MODAL_TRANSITION_MS);
    expect(textOf('dialog-message')).toBe('startup dialog');
  });

  it('十分に表示した後なら、すぐに閉じる', async () => {
    await render(
      <>
        <StyledDialog />
        <Yielding visible={true} />
      </>
    );
    await advance(MODAL_TRANSITION_MS + MODAL_PRESENT_MS);
    await show('later dialog');
    expect(textOf('yielding')).toBe('hidden');
    await advance(MODAL_TRANSITION_MS);
    expect(textOf('dialog-message')).toBe('later dialog');
  });

  it('表示する前にダイアログが来たら、表示しない', async () => {
    await render(
      <>
        <StyledDialog />
        <Yielding visible={true} />
      </>
    );
    await advance(100);
    await show('early dialog');
    await advance(MODAL_TRANSITION_MS);
    expect(textOf('yielding')).toBe('hidden');
    expect(textOf('dialog-message')).toBe('early dialog');
  });

  it('ダイアログ相当のModalも、引っ込む側が残っている間は出さない', async () => {
    await render(
      <>
        <Yielding visible={true} />
        <Presence visible={false} />
      </>
    );
    await advance(MODAL_TRANSITION_MS + 100);
    await screen.rerender(
      <>
        <Yielding visible={true} />
        <Presence visible={true} />
      </>
    );
    await advance(MODAL_TRANSITION_MS);
    expect(textOf('presence')).toBe('hidden');
    await advance(MODAL_PRESENT_MS - 100 - MODAL_TRANSITION_MS);
    expect(textOf('yielding')).toBe('hidden');
    expect(textOf('presence')).toBe('hidden');
    await advance(MODAL_TRANSITION_MS);
    expect(textOf('presence')).toBe('shown');
  });
});
