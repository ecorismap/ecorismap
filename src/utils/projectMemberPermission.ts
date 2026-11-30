import { RoleType } from '../types';

type Params = {
  /** 編集している本人の立場 */
  isOwner: boolean;
  isOwnerAdmin: boolean;
  isNew: boolean;
  /** このプロジェクトを開いている間は、既存メンバーの変更をさせない（従来どおり） */
  isProjectOpen: boolean;
  /** 新方式(DEK)のプロジェクトか。旧方式のメンバー変更はオーナーにしかできない */
  isDek: boolean;
  userUid: string | undefined;
  /** 行のメンバー */
  memberRole: RoleType;
  memberUid: string | undefined | null;
  /** この編集で追加したばかりの行（まだ誰にも権限を渡していない） */
  isAdded: boolean;
};

/**
 * プロジェクト編集画面のメンバー行で、何をしてよいかを決める。
 *
 * 管理者による既存メンバーの削除（2026-11-30）:
 * オーナーに連絡がつかないときでも、乗っ取られたアカウントなどをすぐ外せるようにする。
 * Rules は新方式のプロジェクトで管理者による削除を元々許可している（禁じているのはオーナーを外すことだけ）。
 * - 外せるのは、オーナーと自分以外。自分を外すと、保存の途中で権限を失って鍵の後始末ができない
 * - アドレスの書き換えと管理者の切り替えは、従来どおりオーナーだけ
 */
export const memberRowPermission = (p: Params): { canEdit: boolean; canRemove: boolean } => {
  const canEditExisting = (p.isOwner && !p.isProjectOpen) || p.isNew;
  // 保存前に追加した行は、追加欄を使える管理者にも直す・消す手段を与える（A-L17）
  const canEditAdded = p.isOwnerAdmin && p.isAdded;
  const canAdminRemove =
    p.isOwnerAdmin && !p.isProjectOpen && p.isDek && !!p.userUid && p.memberUid !== p.userUid;
  const canRemoveExisting = !p.isProjectOpen && (p.isOwner || p.isNew);
  return {
    canEdit: canEditExisting || canEditAdded,
    canRemove: p.memberRole !== 'OWNER' && (canRemoveExisting || canEditAdded || canAdminRemove),
  };
};
