import { COLOR } from '../constants/AppConstants';

//作図の道具ボタンの見た目（背景と枠）。
//地図移動へ一時的に持ち替えている間の元の道具は「一時停止中」として赤枠の青にする。
//赤で塗ったままだと、赤い地図移動ボタンと並んで両方選択中に見え、
//押すと（赤＝もう一度押すと解除）描いたものが消えそうに見えて戻り方が分からなくなる
export const toolButtonStyle = ({
  disabled = false,
  active = false,
  paused = false,
}: {
  disabled?: boolean;
  active?: boolean;
  paused?: boolean;
}): { backgroundColor: string; borderColor?: string; borderWidth?: number } => {
  if (disabled) return { backgroundColor: COLOR.ALFAGRAY };
  if (active) return { backgroundColor: COLOR.ALFARED };
  if (paused) return { backgroundColor: COLOR.ALFABLUE, borderColor: COLOR.RED, borderWidth: 2 };
  return { backgroundColor: COLOR.ALFABLUE };
};
