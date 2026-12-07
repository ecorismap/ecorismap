import { Alert } from '../atoms/Alert';
import { MODAL_TRANSITION_MS } from './StyledDialog';
import { t } from '../../i18n/config';

//iOSはRN Modalやネイティブピッカーを、直前のModalのdismiss完了前に表示できない（黙って失敗する）。
//モーダルやダイアログを閉じた直後に次のダイアログ・ピッカーを出すときはこれを挟む
export const waitForModalTransition = () => new Promise<void>((resolve) => setTimeout(resolve, MODAL_TRANSITION_MS));

export type DuplicateLayerChoice = 'replace' | 'newLayer' | 'cancel';

export const DuplicateLayerConfirmAsync = async (layerName: string): Promise<DuplicateLayerChoice> =>
  new Promise((resolve) => {
    Alert.alert(
      t('hooks.duplicateLayer.title'),
      t('hooks.duplicateLayer.message', { layerName }),
      [
        { text: t('hooks.duplicateLayer.replace'), swalType: 'confirm', onPress: () => resolve('replace') },
        { text: t('hooks.duplicateLayer.newLayer'), swalType: 'deny', onPress: () => resolve('newLayer') },
        { text: t('common.cancel'), swalType: 'cancel', onPress: () => resolve('cancel') },
      ],
      { cancelable: false }
    );
  });

export type DataConflictChoice = 'merge' | 'overwrite' | 'cancel';

/**
 * 別端末で同じデータが更新されていた場合の対処をユーザーに確認する。
 * マージ（両方の変更を保持）/ 上書き（クラウドの別端末変更を破棄）/ キャンセル の3択。
 */
export const DataConflictConfirmAsync = async (): Promise<DataConflictChoice> =>
  new Promise((resolve) => {
    Alert.alert(
      t('hooks.dataConflict.title'),
      t('hooks.dataConflict.message'),
      [
        { text: t('hooks.dataConflict.merge'), swalType: 'confirm', onPress: () => resolve('merge') },
        { text: t('hooks.dataConflict.overwrite'), swalType: 'deny', onPress: () => resolve('overwrite') },
        { text: t('common.cancel'), swalType: 'cancel', onPress: () => resolve('cancel') },
      ],
      { cancelable: false }
    );
  });

export type StopDownloadChoice = 'continue' | 'pause' | 'discard';

/**
 * タイルダウンロード中断時の対処をユーザーに確認する。
 * 続ける / 一時停止（後で続きから再開可能）/ 破棄（記録を削除）の3択。
 */
export const StopDownloadConfirmAsync = async (): Promise<StopDownloadChoice> =>
  new Promise((resolve) => {
    Alert.alert(
      t('hooks.stopDownload.title'),
      t('hooks.stopDownload.message'),
      [
        { text: t('hooks.stopDownload.continue'), swalType: 'confirm', onPress: () => resolve('continue') },
        { text: t('hooks.stopDownload.pause'), swalType: 'deny', onPress: () => resolve('pause') },
        { text: t('hooks.stopDownload.discard'), swalType: 'cancel', onPress: () => resolve('discard') },
      ],
      { cancelable: false }
    );
  });

export type ResumeDownloadChoice = 'resume' | 'later' | 'discard';

/**
 * 未完了のタイルダウンロードをどうするかユーザーに確認する。
 * 再開する / 後で（次回起動時に改めて確認）/ 破棄（未完了の記録を削除し以後確認しない）の3択。
 */
export const ResumeDownloadConfirmAsync = async (message: string): Promise<ResumeDownloadChoice> =>
  new Promise((resolve) => {
    Alert.alert(
      t('hooks.resumeDownload.title'),
      message,
      [
        { text: t('hooks.resumeDownload.resume'), swalType: 'confirm', onPress: () => resolve('resume') },
        { text: t('hooks.resumeDownload.later'), swalType: 'deny', onPress: () => resolve('later') },
        { text: t('hooks.resumeDownload.discard'), swalType: 'cancel', onPress: () => resolve('discard') },
      ],
      { cancelable: false }
    );
  });

export type AddLocationPointChoice = 'add' | 'average' | 'cancel';

/**
 * 現在地ポイントを追加するとき、そのまま追加するか平均化してから追加するかを選ばせる。
 * isUpdateなら既存ポイントの位置の更新（「位置を編集」から）として文言を変える
 */
export const AddLocationPointConfirmAsync = async (
  message: string,
  isUpdate = false
): Promise<AddLocationPointChoice> =>
  new Promise((resolve) => {
    Alert.alert(
      '',
      message,
      [
        {
          text: t(`GpsSettings.externalGnss.averaging.${isUpdate ? 'updateOnce' : 'addOnce'}`),
          swalType: 'confirm',
          onPress: () => resolve('add'),
        },
        {
          text: t(`GpsSettings.externalGnss.averaging.${isUpdate ? 'updateAveraged' : 'addAveraged'}`),
          swalType: 'deny',
          onPress: () => resolve('average'),
        },
        { text: t('common.cancel'), swalType: 'cancel', style: 'cancel', onPress: () => resolve('cancel') },
      ],
      { cancelable: false }
    );
  });

export type TrackExportChoice = 'withPhotos' | 'trackOnly' | 'cancel';

/** 軌跡のエクスポート前に、写真も含めるか（写真が多いと時間がかかる）を選ばせる */
export const TrackExportConfirmAsync = async (message: string): Promise<TrackExportChoice> =>
  new Promise((resolve) => {
    Alert.alert(
      '',
      message,
      [
        { text: t('TrackSummary.label.exportWithPhotos'), swalType: 'confirm', onPress: () => resolve('withPhotos') },
        { text: t('TrackSummary.label.exportTrackOnly'), swalType: 'deny', onPress: () => resolve('trackOnly') },
        { text: t('common.cancel'), swalType: 'cancel', style: 'cancel', onPress: () => resolve('cancel') },
      ],
      { cancelable: false }
    );
  });

export type ChoiceButton<T extends string> = { key: T; text: string; destructive?: boolean };

/**
 * 状態を見せて、次にする操作を選ばせる（操作は2つまで。3つ目は「閉じる」）。閉じたら undefined を返す。
 * 「お知らせ → 確認 → 確認」と続けて出すと、何を聞かれているのか分からなくなるための1枚版。
 */
export const ChoiceAsync = async <T extends string>(
  title: string,
  message: string,
  choices: ChoiceButton<T>[],
  closeText: string = t('common.cancel')
): Promise<T | undefined> =>
  new Promise((resolve) => {
    Alert.alert(
      title,
      message,
      [
        ...choices.slice(0, 2).map((choice, index) => ({
          text: choice.text,
          style: choice.destructive ? ('destructive' as const) : undefined,
          swalType: index === 0 ? ('confirm' as const) : ('deny' as const),
          onPress: () => resolve(choice.key),
        })),
        { text: closeText, style: 'cancel' as const, swalType: 'cancel' as const, onPress: () => resolve(undefined) },
      ],
      { cancelable: false }
    );
  });

export const ConfirmAsync = async (
  message: string,
  text: { true: string; false: string } = { true: 'Yes', false: 'No' }
): Promise<boolean> =>
  new Promise((resolve) => {
    Alert.alert(
      '',
      message,
      [
        { text: text.false, style: 'cancel', onPress: () => resolve(false), swalType: 'cancel' },
        { text: text.true, onPress: () => resolve(true), swalType: 'confirm' },
      ],
      {
        cancelable: false,
      }
    );
  });

/**
 * 暗号化キーのリセットの最終確認。取り消せない操作なので、実行ボタンを危険操作の見た目にする。
 */
export const ResetEncryptKeyConfirmAsync = async (message: string): Promise<boolean> =>
  new Promise((resolve) => {
    Alert.alert(
      t('Account.resetWarning.title'),
      message,
      [
        { text: t('Account.resetWarning.cancel'), style: 'cancel', onPress: () => resolve(false), swalType: 'cancel' },
        { text: t('Account.resetWarning.reset'), style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: false }
    );
  });

export const AlertAsync = async (message: string) =>
  new Promise((resolve) => {
    Alert.alert('', message, [{ text: 'OK', onPress: () => resolve(true), swalType: 'confirm' }], {
      cancelable: true,
      onDismiss: () => resolve(false),
    });
  });
