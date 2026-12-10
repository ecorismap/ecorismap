import React, { useCallback, useEffect, useState, useRef } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View, type AlertButton, type AlertOptions } from 'react-native';
import { Pressable } from '../atoms/Pressable';
import { COLOR } from '../../constants/AppConstants';

export type StyledDialogButton = AlertButton & {
  swalType?: 'deny' | 'cancel' | 'confirm';
};

type DialogRequest = {
  title?: string;
  message?: string;
  buttons?: StyledDialogButton[];
  options?: AlertOptions;
};

type ButtonRole = 'primary' | 'secondary' | 'destructive' | 'cancel';

let enqueueDialog: ((request: DialogRequest) => void) | null = null;

//iOSはRN Modalを兄弟で2枚同時に表示できないため、ダイアログとオーバーレイ系Modal（Loading等）が
//時間的に重ならないよう協調するための仕組み。dismiss/present遷移の安全マージンも共通化する
export const MODAL_TRANSITION_MS = 300;

const dialogActiveKeys = new Set<string>();
//最後にダイアログが閉じた時刻（閉じるアニメーションが終わったかの目安に使う）
let lastDialogClosedAt = 0;
const dialogActiveListeners = new Set<(active: boolean) => void>();

const setDialogActiveKey = (key: string, active: boolean) => {
  const wasActive = dialogActiveKeys.size > 0;
  if (active) {
    dialogActiveKeys.add(key);
  } else {
    dialogActiveKeys.delete(key);
  }
  const isActive = dialogActiveKeys.size > 0;
  if (wasActive && !isActive) lastDialogClosedAt = Date.now();
  if (wasActive !== isActive) dialogActiveListeners.forEach((listener) => listener(isActive));
};

/** ダイアログ（またはダイアログ相当のModal）が表示中かを購読する */
const useDialogActive = () => {
  const [active, setActive] = useState(dialogActiveKeys.size > 0);
  useEffect(() => {
    dialogActiveListeners.add(setActive);
    return () => {
      dialogActiveListeners.delete(setActive);
    };
  }, []);
  return active;
};

//iOSは、Modalの表示アニメーションの途中で閉じる指示を出すと無視する。RN側は閉じたものとして中身を外すため、
//空の透明なModalが画面全体に残ってタッチをすべて塞ぎ、以後のModalも出せなくなる（起動直後の更新情報に、
//起動時の確認ダイアログが重なると起きた）。表示してからこの時間が過ぎるまでは閉じない
export const MODAL_PRESENT_MS = 600;

//引っ込む側のModalが画面に残っている間（表示の指示から、閉じる指示のMODAL_TRANSITION_MS後まで）を数える。
//この間はダイアログを出さない（出すと、まだ残っているModalと重なって黙って失敗する）
const yieldingModalKeys = new Set<symbol>();
const yieldingModalListeners = new Set<(busy: boolean) => void>();

const setYieldingModalKey = (key: symbol, busy: boolean) => {
  const wasBusy = yieldingModalKeys.size > 0;
  if (busy) {
    yieldingModalKeys.add(key);
  } else {
    yieldingModalKeys.delete(key);
  }
  const isBusy = yieldingModalKeys.size > 0;
  if (wasBusy !== isBusy) yieldingModalListeners.forEach((listener) => listener(isBusy));
};

/** 引っ込む側のModalが画面に残っているかを購読する */
const useYieldingModalBusy = () => {
  const [busy, setBusy] = useState(yieldingModalKeys.size > 0);
  useEffect(() => {
    yieldingModalListeners.add(setBusy);
    setBusy(yieldingModalKeys.size > 0);
    return () => {
      yieldingModalListeners.delete(setBusy);
    };
  }, []);
  return busy;
};

/**
 * オーバーレイ系Modal（Loading・ダウンロード進捗等）用。ダイアログ表示中は一時的に引っ込み、
 * 表示はMODAL_TRANSITION_MS遅らせて直前のModalのdismiss完了を待つ。
 * 表示した直後に引っ込む場合は、表示が終わるまで待ってから閉じる。表示が終わったかは、ModalのonShowへ
 * 返り値のonShowを渡してあればその通知で、渡していなければMODAL_PRESENT_MSの経過で判断する。
 * 注意: RN Modalはvisible=falseで子をアンマウントするため、モーダル内にローカル入力stateを持つ画面には使わない
 */
export const useYieldingModal = (visible: boolean) => {
  const dialogActive = useDialogActive();
  const target = visible && !dialogActive;
  const [shown, setShown] = useState(false);
  const shownRef = useRef(false);
  const shownAtRef = useRef(0);
  //表示が終わった（onShowが来た）か。来ていれば、すぐ閉じてよい
  const presentedRef = useRef(false);
  //閉じるのを待っている最中か。onShowが来たらその場で閉じる
  const hidePendingRef = useRef(false);

  const hide = useCallback(() => {
    hidePendingRef.current = false;
    shownRef.current = false;
    setShown(false);
  }, []);

  useEffect(() => {
    if (target) {
      const timer = setTimeout(() => {
        if (!shownRef.current) {
          shownRef.current = true;
          shownAtRef.current = Date.now();
          presentedRef.current = false;
        }
        setShown(true);
      }, MODAL_TRANSITION_MS);
      return () => clearTimeout(timer);
    }
    const wait = presentedRef.current ? 0 : shownAtRef.current + MODAL_PRESENT_MS - Date.now();
    if (!shownRef.current || wait <= 0) {
      hide();
      return;
    }
    hidePendingRef.current = true;
    const timer = setTimeout(hide, wait);
    return () => {
      clearTimeout(timer);
      hidePendingRef.current = false;
    };
  }, [hide, target]);

  const onShow = useCallback(() => {
    presentedRef.current = true;
    if (hidePendingRef.current) hide();
  }, [hide]);

  useEffect(() => {
    if (!shown) return;
    const key = Symbol('yielding-modal');
    setYieldingModalKey(key, true);
    return () => {
      setTimeout(() => setYieldingModalKey(key, false), MODAL_TRANSITION_MS);
    };
  }, [shown]);
  return { shown, onShow };
};

export const useModalYieldingToDialog = (visible: boolean) => useYieldingModal(visible).shown;

//待ちが終わらない事態（表示の通知が来ない等）でも処理を止めないための上限
const MODAL_SETTLE_TIMEOUT_MS = 3000;

/**
 * 画面を移る前に、ダイアログとオーバーレイ系Modalの出し入れが落ち着くのを待つ。
 * iOSは、Modalの表示・非表示の最中に画面遷移が重なると、遷移先の画面が操作を受け付けなくなることがある
 * （速く開けるプロジェクトを開いた直後に、地図が見えているのに触れなくなった）。
 * 何も出ていなければすぐ返る
 */
export const waitForModalsSettled = async (): Promise<void> => {
  const deadline = Date.now() + MODAL_SETTLE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const dialogSettled = dialogActiveKeys.size === 0 && Date.now() - lastDialogClosedAt >= MODAL_TRANSITION_MS;
    if (dialogSettled && yieldingModalKeys.size === 0) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
  }
};

/**
 * StyledDialog以外の「ダイアログ相当」のModal（競合解決モーダル等）用。
 * 表示中はLoading等のyielding系Modalを引っ込ませ、自身の表示もMODAL_TRANSITION_MS遅らせる
 */
export const useDialogPresence = (key: string, visible: boolean) => {
  useEffect(() => {
    setDialogActiveKey(key, visible);
    return () => setDialogActiveKey(key, false);
  }, [key, visible]);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!visible) {
      setShown(false);
      return;
    }
    const timer = setTimeout(() => setShown(true), MODAL_TRANSITION_MS);
    return () => clearTimeout(timer);
  }, [visible]);
  const yieldingModalBusy = useYieldingModalBusy();
  return shown && !yieldingModalBusy;
};

/**
 * Alertアトムから呼ばれるスタイル付きダイアログの表示。
 * ホスト（StyledDialog）未マウント時はfalseを返し、呼び出し側でネイティブAlert等へフォールバックする。
 */
export const showStyledDialog = (request: DialogRequest): boolean => {
  if (enqueueDialog === null) return false;
  enqueueDialog(request);
  return true;
};

// swalType/styleからボタンの見た目を決める。指定がなければ末尾を主ボタン扱いにする（ネイティブAlertの慣習）
const resolveRole = (button: StyledDialogButton, index: number, total: number): ButtonRole => {
  // 危険な操作の見た目は、ボタンの種別（swalType）より優先する
  if (button.style === 'destructive') return 'destructive';
  if (button.swalType === 'confirm') return 'primary';
  if (button.swalType === 'deny') return 'secondary';
  if (button.swalType === 'cancel' || button.style === 'cancel') return 'cancel';
  return index === total - 1 ? 'primary' : 'cancel';
};

export const StyledDialog = React.memo(() => {
  const [queue, setQueue] = useState<DialogRequest[]>([]);
  const [visible, setVisible] = useState(false);
  const current: DialogRequest | undefined = queue[0];
  const hasCurrent = current !== undefined;
  //閉じるとcurrentは即座に消えるが、Modalのフェードアウト中に中身が空（OKボタンだけ）に
  //ならないよう、直前のリクエストを保持してフェード中はそれを表示し続ける
  const lastRequestRef = useRef<DialogRequest | undefined>(undefined);
  if (current !== undefined) lastRequestRef.current = current;
  const displayed = current ?? lastRequestRef.current;

  useEffect(() => {
    enqueueDialog = (request) => setQueue((prev) => [...prev, request]);
    return () => {
      enqueueDialog = null;
    };
  }, []);

  //Loading等のyielding系Modalに表示中であることを知らせる（キュー投入時点から。先方が引っ込む時間を作る）
  useEffect(() => {
    setDialogActiveKey('styled-dialog', hasCurrent);
    return () => setDialogActiveKey('styled-dialog', false);
  }, [hasCurrent]);

  // 他のModal（ローディング・各種モーダル）のdismiss完了と同一フレームで表示すると
  // iOS/Androidともダイアログが表示されないことがあるため、ワンテンポ置いてから表示する
  useEffect(() => {
    if (!hasCurrent) {
      setVisible(false);
      return;
    }
    const timer = setTimeout(() => setVisible(true), MODAL_TRANSITION_MS);
    return () => clearTimeout(timer);
  }, [hasCurrent]);

  //引っ込む側のModalがまだ画面に残っている間は出さない
  const yieldingModalBusy = useYieldingModalBusy();

  const closeCurrent = useCallback((action?: () => void) => {
    setQueue((prev) => prev.slice(1));
    if (action) action();
  }, []);

  const handleDismiss = useCallback(() => {
    if (current?.options?.cancelable === true) {
      closeCurrent(current.options.onDismiss);
    }
  }, [closeCurrent, current]);

  const buttons: StyledDialogButton[] = displayed?.buttons?.length ? displayed.buttons : [{ text: 'OK' }];
  const horizontal = buttons.length === 2;

  const renderButton = (button: StyledDialogButton, index: number) => {
    const role = resolveRole(button, index, buttons.length);
    return (
      <Pressable
        key={index}
        testID={`dialog-button-${index}`}
        style={[
          styles.buttonBase,
          horizontal && styles.buttonHorizontal,
          role === 'primary' && styles.buttonPrimary,
          role === 'secondary' && styles.buttonSecondary,
          role === 'destructive' && styles.buttonDestructive,
        ]}
        onPress={() => {
          //フェードアウト中（表示はlastRequestRef）の誤タップで二重に処理しない
          if (!hasCurrent) return;
          closeCurrent(button.onPress as (() => void) | undefined);
        }}
      >
        <Text
          style={[
            styles.buttonTextBase,
            role === 'primary' && styles.buttonTextPrimary,
            role === 'secondary' && styles.buttonTextSecondary,
            role === 'destructive' && styles.buttonTextDestructive,
            role === 'cancel' && styles.buttonTextCancel,
          ]}
        >
          {button.text ?? 'OK'}
        </Text>
      </Pressable>
    );
  };

  return (
    <Modal animationType="fade" visible={hasCurrent && visible && !yieldingModalBusy} transparent={true} onRequestClose={handleDismiss}>
      {/* accessible={false}: 既定ではiOSで中身が1つの要素にまとまり、ボタンをVoiceOverやE2Eから個別に押せない */}
      <Pressable style={styles.modalOverlay} onPress={handleDismiss} disablePressedAnimation accessible={false}>
        <Pressable style={styles.modalCard} onPress={() => null} disablePressedAnimation accessible={false}>
          {!!displayed?.title && <Text testID="dialog-title" style={styles.title}>{displayed.title}</Text>}
          {!!displayed?.message && (
            <ScrollView style={styles.messageScroll} contentContainerStyle={styles.messageContainer}>
              <Text testID="dialog-message" style={styles.message}>{displayed.message}</Text>
            </ScrollView>
          )}
          <View style={horizontal ? styles.buttonRow : styles.buttonColumn}>{buttons.map(renderButton)}</View>
        </Pressable>
      </Pressable>
    </Modal>
  );
});

const styles = StyleSheet.create({
  buttonBase: {
    alignItems: 'center',
    borderRadius: 12,
    justifyContent: 'center',
    marginTop: 8,
    minHeight: 48,
    paddingHorizontal: 16,
    paddingVertical: 12,
    width: '100%',
  },
  buttonColumn: {
    width: '100%',
  },
  buttonDestructive: {
    backgroundColor: COLOR.WHITE,
    borderColor: COLOR.LIGHTRED,
    borderWidth: 1,
  },
  buttonHorizontal: {
    flex: 1,
    width: undefined,
  },
  buttonPrimary: {
    backgroundColor: COLOR.BLUE,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
  },
  buttonSecondary: {
    backgroundColor: COLOR.WHITE,
    borderColor: COLOR.BLUE,
    borderWidth: 1,
  },
  buttonTextBase: {
    color: COLOR.GRAY3,
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
  },
  buttonTextCancel: {
    color: COLOR.GRAY3,
  },
  buttonTextDestructive: {
    color: COLOR.DARKRED,
  },
  buttonTextPrimary: {
    color: COLOR.WHITE,
  },
  buttonTextSecondary: {
    color: COLOR.BLUE,
  },
  message: {
    color: COLOR.GRAY4,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
  },
  messageContainer: {
    paddingBottom: 4,
  },
  messageScroll: {
    marginBottom: 12,
    maxHeight: 320,
    width: '100%',
  },
  modalCard: {
    alignItems: 'center',
    backgroundColor: COLOR.WHITE,
    borderRadius: 20,
    elevation: 5,
    maxWidth: 360,
    paddingHorizontal: 20,
    paddingVertical: 24,
    shadowColor: COLOR.BLACK,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 12,
    width: '85%',
  },
  modalOverlay: {
    alignItems: 'center',
    backgroundColor: COLOR.MODAL_OVERLAY,
    flex: 1,
    justifyContent: 'center',
  },
  title: {
    color: COLOR.BLACK,
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 8,
    textAlign: 'center',
  },
});
