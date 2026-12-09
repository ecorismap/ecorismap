import { cloneDeep } from 'lodash';
import { useCallback } from 'react';
import { t } from '../i18n/config';
import { addMemberKey, clearProjectCryptoCache, removeMemberKey, StaleMemberKey } from '../lib/firebase/firestore';
import { clearPublicKeyLedgerCache } from '../lib/crypto';
import { ensureEncryptionReady } from '../lib/crypto/readiness';
import { FUNC_ENCRYPTION } from '../constants/AppConstants';
import { ProjectType, VerifiedType } from '../types';

/**
 * プロジェクトの鍵（DEK）まわりの操作。
 * DEKそのものの生成・配布は firestore.addProject が行う。ここは、開く前の確認・メンバーの増減に伴う鍵の配布・
 * 鍵を作り直したメンバーへの再共有を受け持つ。
 */

/** DEK（エンベロープ暗号）方式のプロジェクトか。それ以外は 0.7.0 までの方式で、この版では開けない。 */
const isDek = (project: ProjectType) => project.cryptoScheme === 'dek';

/** 保留（HOLD）のメンバーを確定（OK）にする */
const confirmHeldMembers = (project: ProjectType) =>
  cloneDeep(project.members).map((d) => (d.verified === 'HOLD' ? { ...d, verified: 'OK' as VerifiedType } : d));

export type UseProjectKeysReturnType = {
  prepareProjectKeys: (project: ProjectType) => Promise<{
    isOK: boolean;
    message: string;
  }>;
  confirmNewProjectMembers: (project: ProjectType) => {
    isOK: boolean;
    message: string;
    project: ProjectType;
  };
  updateProjectMemberKeys: (
    originalProject: ProjectType,
    updateProject: ProjectType
  ) => Promise<{
    isOK: boolean;
    message: string;
    project: ProjectType;
  }>;
  reshareMemberKey: (
    project: ProjectType,
    uid: string
  ) => Promise<{
    isOK: boolean;
    message: string;
  }>;
  reshareMemberKeys: (
    targets: StaleMemberKey[],
    onProgress: (done: number, total: number) => void,
    isCancelled: () => boolean
  ) => Promise<{
    isOK: boolean;
    message: string;
    succeeded: StaleMemberKey[];
    failed: StaleMemberKey[];
  }>;
};

export const useProjectKeys = (): UseProjectKeysReturnType => {
  /** プロジェクトを開く前の確認。失敗時の message は ensureEncryptionReady の語彙（not-localkey など）か表示文 */
  const prepareProjectKeys = useCallback(async (project: ProjectType) => {
    // プロジェクトを開くたびに、そのプロジェクトのDEKキャッシュをクリアして keys/{uid} を再unwrapさせる。
    // （鍵の再共有を受けた後、開き直すだけで復号が回復するようにするため）
    // ほかのプロジェクトの分は残す（開けなかった結果はもともとキャッシュしないので、残して困るものはない）
    clearProjectCryptoCache(project.id);
    // 端末に現行の暗号化キーがあるか
    const initResult = await ensureEncryptionReady();
    if (!initResult.isOK) {
      console.error('[prepareProjectKeys] encryption is not ready:', initResult.message);
      return { isOK: false, message: initResult.message };
    }
    // 0.7.0 までの方式（Virgilのグループ暗号）のままのプロジェクトは、この版では開けない。
    // DEK方式の鍵は、復号のときに keys/{uid} から取り出される
    if (FUNC_ENCRYPTION && !isDek(project)) {
      return { isOK: false, message: t('common.message.cannotLoadLegacyProject', { num: 1 }) };
    }
    return { isOK: true, message: '' };
  }, []);

  /** 新規作成: 保留のメンバーを確定し、暗号方式を手元のプロジェクトにも持たせる（DEKの生成・配布は addProject） */
  const confirmNewProjectMembers = useCallback((project: ProjectType) => {
    // 暗号なしモードでは方式の印を付けない（従来どおり 'group' として持つ）
    const cryptoScheme: ProjectType['cryptoScheme'] = FUNC_ENCRYPTION ? 'dek' : 'group';
    return { isOK: true, message: '', project: { ...project, members: confirmHeldMembers(project), cryptoScheme } };
  }, []);

  /** メンバーの増減に合わせて、鍵（keys/{uid}）を配る・消す */
  const updateProjectMemberKeys = useCallback(async (originalProject: ProjectType, updateProject: ProjectType) => {
    const project = updateProject;
    const addedMembers = project.membersUid.filter((d) => originalProject.membersUid.indexOf(d) === -1);
    const deletedMembers = originalProject.membersUid.filter((d) => project.membersUid.indexOf(d) === -1);

    if (FUNC_ENCRYPTION) {
      if (!isDek(project)) {
        return { isOK: false, message: t('common.message.cannotLoadLegacyProject', { num: 1 }), project };
      }
      // 任意の管理者が、新メンバーの公開鍵（台帳）でDEKを包んで配る（オーナー不要）
      const initResult = await ensureEncryptionReady();
      if (!initResult.isOK) {
        return { isOK: false, message: initResult.message, project };
      }
      for (const uid of addedMembers) {
        const res = await addMemberKey(project.id, uid);
        if (!res.isOK) {
          return {
            isOK: false,
            message: res.message || t('hooks.message.failAddGroupMembers'),
            project,
          };
        }
      }
      for (const uid of deletedMembers) {
        await removeMemberKey(project.id, uid);
      }
    }

    return { isOK: true, message: '', project: { ...project, members: confirmHeldMembers(project) } };
  }, []);

  const reshareMemberKey = useCallback(async (project: ProjectType, uid: string) => {
    if (!FUNC_ENCRYPTION) return { isOK: true, message: '' };
    // 暗号化キーをリセットした相手の新しい公開鍵でDEKを再ラップする。
    // 管理者は任意のメンバーへ、一般メンバーはオーナー宛てのみ実行できる（Rulesで制限）。
    if (!isDek(project)) {
      return { isOK: false, message: t('hooks.message.failReshareKey') };
    }
    const initResult = await ensureEncryptionReady();
    if (!initResult.isOK) {
      return { isOK: false, message: initResult.message };
    }
    // 対象メンバーの旧公開鍵がキャッシュに残っていると旧鍵で再ラップしてしまうため必ずクリアする。
    clearPublicKeyLedgerCache();
    // 再共有は在籍中のメンバー宛てに限る（削除済みメンバーへ鍵を作り直さない）。
    const options = { requireCurrentMember: true };
    let res = await addMemberKey(project.id, uid, options);
    if (!res.isOK) {
      // 実行者側のDEKキャッシュに開封失敗(undefined)が焼き付いている場合を救済して1回だけ再試行する。
      clearProjectCryptoCache();
      res = await addMemberKey(project.id, uid, options);
    }
    if (!res.isOK) {
      return { isOK: false, message: res.message || t('hooks.message.failReshareKey') };
    }
    return { isOK: true, message: '' };
  }, []);

  /**
   * 複数プロジェクト×メンバーへの一括再共有（findStaleMemberKeys の結果を渡す）。
   * 初期化とキャッシュのクリアは最初に1回だけ行い、各件は reshareMemberKey と同じく
   * 失敗時にDEKキャッシュを捨てて1回だけ再試行する。中止されたら残りは処理しない。
   */
  const reshareMemberKeys = useCallback(
    async (
      targets: StaleMemberKey[],
      onProgress: (done: number, total: number) => void,
      isCancelled: () => boolean
    ) => {
      const succeeded: StaleMemberKey[] = [];
      const failed: StaleMemberKey[] = [];
      if (!FUNC_ENCRYPTION || targets.length === 0) return { isOK: true, message: '', succeeded, failed };
      const initResult = await ensureEncryptionReady();
      if (!initResult.isOK) return { isOK: false, message: initResult.message, succeeded, failed };
      clearPublicKeyLedgerCache();
      onProgress(0, targets.length);
      for (const target of targets) {
        if (isCancelled()) break;
        let res = await addMemberKey(target.projectId, target.uid, { requireCurrentMember: true });
        if (!res.isOK) {
          clearProjectCryptoCache();
          res = await addMemberKey(target.projectId, target.uid, { requireCurrentMember: true });
        }
        (res.isOK ? succeeded : failed).push(target);
        onProgress(succeeded.length + failed.length, targets.length);
      }
      return { isOK: true, message: '', succeeded, failed };
    },
    []
  );

  return {
    reshareMemberKeys,
    prepareProjectKeys,
    confirmNewProjectMembers,
    updateProjectMemberKeys,
    reshareMemberKey,
  } as const;
};
