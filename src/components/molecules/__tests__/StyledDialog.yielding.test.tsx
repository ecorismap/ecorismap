import React from 'react';
import { Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  MODAL_PRESENT_MS,
  MODAL_TRANSITION_MS,
  StyledDialog,
  showStyledDialog,
  useDialogPresence,
  useModalYieldingToDialog,
  useYieldingModal,
  waitForModalsSettled,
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
    await jest.advanceTimersByTimeAsync(ms);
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
  afterEach(async () => {
    // 片づけのタイマー（Modalが残っている印を外す等）を流してから戻す。残すと次のテストへ持ち越す
    await screen.unmount();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5000);
    });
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

  it('表示が終わった通知（onShow）が来ていれば、待たずに閉じる', async () => {
    let notifyShown: () => void = () => undefined;
    const WithOnShow = ({ visible }: { visible: boolean }) => {
      const { shown, onShow } = useYieldingModal(visible);
      notifyShown = onShow;
      return <Text testID="yielding">{shown ? 'shown' : 'hidden'}</Text>;
    };
    await render(<WithOnShow visible={true} />);
    await advance(MODAL_TRANSITION_MS);
    expect(textOf('yielding')).toBe('shown');

    // 表示から100msで表示完了の通知が来て、その直後に閉じる指示が来る
    await advance(100);
    await act(async () => notifyShown());
    await screen.rerender(<WithOnShow visible={false} />);
    expect(textOf('yielding')).toBe('hidden');
  });

  it('閉じるのを待っている間に onShow が来たら、その場で閉じる', async () => {
    let notifyShown: () => void = () => undefined;
    const WithOnShow = ({ visible }: { visible: boolean }) => {
      const { shown, onShow } = useYieldingModal(visible);
      notifyShown = onShow;
      return <Text testID="yielding">{shown ? 'shown' : 'hidden'}</Text>;
    };
    await render(<WithOnShow visible={true} />);
    await advance(MODAL_TRANSITION_MS + 50);
    await screen.rerender(<WithOnShow visible={false} />);
    // 表示が終わるまでは閉じない
    expect(textOf('yielding')).toBe('shown');
    await act(async () => notifyShown());
    expect(textOf('yielding')).toBe('hidden');
  });
});

// 速く開けるプロジェクトを開いた直後、確認ダイアログと読み込み中の表示が片づく前に地図画面へ移ると、
// iOS のリリースビルドで地図が操作を受け付けなくなった。画面を移る前に落ち着くのを待つ
describe('waitForModalsSettled', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(async () => {
    // 片づけのタイマー（Modalが残っている印を外す等）を流してから戻す。残すと次のテストへ持ち越す
    await screen.unmount();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5000);
    });
    jest.useRealTimers();
  });

  const settledAfter = async (ms: number, promise: Promise<void>) => {
    let done = false;
    promise
      .then(() => {
        done = true;
      })
      .catch(() => undefined);
    await advance(ms);
    return done;
  };

  it('ダイアログを閉じた直後は、閉じ終わるまで待つ', async () => {
    await render(<StyledDialog />);
    await show('confirm');
    await advance(MODAL_TRANSITION_MS);
    await fireEvent.press(screen.getByTestId('dialog-button-0'));
    const promise = waitForModalsSettled();
    expect(await settledAfter(MODAL_TRANSITION_MS - 100, promise)).toBe(false);
    expect(await settledAfter(200, promise)).toBe(true);
  });

  it('読み込み中の表示が残っている間は待ち、消えて落ち着いてから返る', async () => {
    await render(<Yielding visible={true} />);
    // 十分に時間がたっていて、ダイアログ側の待ちは無い状態にする
    await advance(MODAL_TRANSITION_MS + 100);
    expect(textOf('yielding')).toBe('shown');
    const promise = waitForModalsSettled();
    await screen.rerender(<Yielding visible={false} />);
    // 表示から MODAL_PRESENT_MS までは閉じず、その間は返らない
    expect(await settledAfter(MODAL_PRESENT_MS - 100, promise)).toBe(false);
    // 閉じたあと MODAL_TRANSITION_MS 待ってから返る
    expect(await settledAfter(MODAL_TRANSITION_MS + 100, promise)).toBe(true);
  });

  it('何も出ていなければ、すぐ返る', async () => {
    await render(<StyledDialog />);
    await advance(MODAL_TRANSITION_MS * 3);
    const promise = waitForModalsSettled();
    expect(await settledAfter(0, promise)).toBe(true);
  });
});
