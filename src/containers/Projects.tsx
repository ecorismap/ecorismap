import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert } from '../components/atoms/Alert';
import { AlertAsync, ConfirmAsync } from '../components/molecules/AlertAsync';
import Projects from '../components/pages/Projects';
import { useProjects } from '../hooks/useProjects';
import { t } from '../i18n/config';
import { Props_Projects } from '../routes';
import { ProjectsContext } from '../contexts/Projects';
import { usePermission } from '../hooks/usePermission';
import { isLoggedIn } from '../utils/Account';
import { useProjectKeys } from '../hooks/useProjectKeys';
import { useAccount } from '../hooks/useAccount';
import { findStaleMemberKeys, getAllProjects, StaleMemberKey } from '../lib/firebase/firestore';
import { ProjectType } from '../types';
import { isReshareLikelyNeeded, managedMemberUids, markReshareChecked } from '../lib/crypto/reshareNotice';
import { ReshareCandidate } from '../components/organisms/ProjectsModalReshareKeys';
import { getErrorMessage } from '../utils/errorInfo';

export default function ProjectsContainers({ navigation, route }: Props_Projects) {
  const [reshareProgress, setReshareProgress] = useState('');
  const [isReshareRunning, setIsReshareRunning] = useState(false);
  const [staleMemberKeys, setStaleMemberKeys] = useState<StaleMemberKey[]>([]);
  const [isReshareModalOpen, setIsReshareModalOpen] = useState(false);
  // 一覧に出していないプロジェクト（アーカイブ済み）の分。メンバー名・プロジェクト名を引くためだけに使う
  const [reshareLookupProjects, setReshareLookupProjects] = useState<ProjectType[]>([]);
  const reshareCancelledRef = useRef(false);
  const { reshareMemberKeys } = useProjectKeys();
  const { resetEncryptKey } = useAccount();
  const { isSettingProject } = usePermission();
  const {
    user,
    isLoading,
    projects,
    favoriteProjectIds,
    showOnlyFavorites,
    isShowArchive,
    sortField,
    sortOrder,
    changeProjectSort,
    fetchProjects,
    cancelFetchProjects,
    generateProject,
    toggleFavorite,
    toggleShowOnlyFavorites,
    toggleShowArchive,
    archiveProject,
    unarchiveProject,
  } = useProjects();
  const pressAddProject = useCallback(() => {
    try {
      if (isSettingProject) {
        Alert.alert('', t('hooks.message.cannotAddProject'));
        return;
      }
      navigation.navigate('ProjectEdit', {
        previous: 'Projects',
        project: generateProject(),
        isNew: true,
      });
    } catch (e) {
      Alert.alert('error', getErrorMessage(e));
    }
  }, [generateProject, isSettingProject, navigation]);

  const gotoBack = useCallback(async () => {
    navigation.navigate('Home', { previous: 'Projects', mode: undefined });
  }, [navigation]);

  const gotoProject = useCallback(
    (projectId: string) => {
      const project = projects.find((p) => p.id === projectId);
      if (project) {
        navigation.navigate('ProjectEdit', { previous: 'Projects', project, isNew: false });
      }
    },
    [navigation, projects]
  );

  const reloadProjects = useCallback(async () => {
    try {
      const {
        isOK,
        message,
        needsKeyRestore,
        needsKeyRegist,
        needsKeyBackup,
        needsNewKey,
        needsRelogin,
        restoreMessage,
        keyGuidance,
        cancelled,
      } = await fetchProjects();
      // キャンセルしたときは何も出さない
      if (cancelled) return;
      if (!isOK) {
        if (needsRelogin) {
          // 認証のセッションが無い: ホームでの案内（useAuthSessionLost）と同じ文言で尋ね、ログイン画面へ送る。
          // LOGOUT を通さないので、同じ人が入り直せば端末の鍵とデータをそのまま使える
          const ok = await ConfirmAsync(t('Home.confirm.sessionExpired'), {
            true: t('Home.confirm.sessionExpiredLogin'),
            false: t('Home.confirm.sessionExpiredLater'),
          });
          if (ok) {
            navigation.navigate('Account', {
              accountFormState: 'loginUserAccount',
              message: t('Account.message.sessionExpired'),
              previous: 'Projects',
            });
          }
          return;
        }
        if (needsKeyRestore) {
          // 端末に鍵がない復帰セッション: 復元フォームへ
          navigation.navigate('Account', {
            accountFormState: 'restoreEncryptKey',
            message: restoreMessage ?? t('hooks.message.inputEncryptPassword'),
            previous: 'Projects',
          });
          return;
        }
        if (needsKeyRegist || needsKeyBackup) {
          // 暗号化キーの登録を完了せず中断した復帰セッション: 登録フォームへ誘導
          navigation.navigate('Account', {
            accountFormState: needsKeyRegist ? 'registEncryptPassword' : 'backupEncryptPassword',
            message: t('hooks.message.registEncryptPassword'),
            previous: 'Projects',
          });
          return;
        }
        if (needsNewKey) {
          // 0.7.0 までの方式の鍵しか無い復帰セッション: ログイン時と同じく、確認のうえ新しい鍵の登録へ進める。
          // 断ったときは一覧を出さずに留まる（次に一覧を開いたときにもう一度尋ねる）
          const proceed = await ConfirmAsync(t('hooks.confirm.registerNewKeyWithoutLegacy'));
          if (!proceed) {
            await AlertAsync(t('hooks.message.legacyKeyUnreachable'));
            return;
          }
          const { isOK: started } = await resetEncryptKey('');
          if (!started) {
            await AlertAsync(t('hooks.message.errorInitEncrypt'));
            return;
          }
          navigation.navigate('Account', {
            accountFormState: 'backupEncryptPassword',
            message: t('hooks.message.registNewKeyAfterLegacyUnreachable'),
            previous: 'Projects',
          });
          return;
        }
        await AlertAsync(message);
        return;
      }
      // 復号できないプロジェクトがあっても取得自体は成功する。案内を出さないと、鍵をリセットした人や
      // 再共有待ちの人には参加しているプロジェクトが理由なく消えたように見える。誘導で画面を移る前に出す
      if (message) await AlertAsync(message);
      if (keyGuidance !== undefined) {
        // 復帰セッションでもログイン時と同じ鍵の誘導を行う
        //（リセット中断=新鍵のバックアップ、バックアップが古い=作り直し、端末の鍵が古い=最新鍵の復元）
        navigation.navigate('Account', {
          accountFormState: keyGuidance.accountFormState,
          message: keyGuidance.message,
          previous: 'Projects',
        });
      }
    } catch (e) {
      Alert.alert('error', getErrorMessage(e));
    }
  }, [fetchProjects, navigation, resetEncryptKey]);

  const onToggleShowArchive = useCallback(async () => {
    try {
      const { isOK, message, cancelled } = await toggleShowArchive();
      if (cancelled) return;
      // 成功時の message は「読み込めないプロジェクトがある」案内なので、失敗時と同じく表示する
      if (!isOK || message) {
        await AlertAsync(message);
      }
    } catch (e) {
      Alert.alert('error', getErrorMessage(e));
    }
  }, [toggleShowArchive]);

  const pressArchiveProject = useCallback(
    async (projectId: string) => {
      const ret = await ConfirmAsync(t('Projects.confirm.archive'));
      if (!ret) return;
      try {
        const { isOK, message } = await archiveProject(projectId);
        if (!isOK) await AlertAsync(message);
      } catch (e) {
        Alert.alert('error', getErrorMessage(e));
      }
    },
    [archiveProject]
  );

  const pressRestoreProject = useCallback(
    async (projectId: string) => {
      const ret = await ConfirmAsync(t('Projects.confirm.restore'));
      if (!ret) return;
      try {
        const { isOK, message } = await unarchiveProject(projectId);
        if (!isOK) await AlertAsync(message);
      } catch (e) {
        Alert.alert('error', getErrorMessage(e));
      }
    },
    [unarchiveProject]
  );

  const onPressGotoProject = useCallback(
    (projectId: string) => {
      gotoProject(projectId);
    },
    [gotoProject]
  );

  // 一括再共有の候補はメンバー単位にまとめる（1人の鍵リセットが参加中の全プロジェクトに及ぶため）。
  // メールアドレスは暗号化されたプロジェクト本体にしかないので、読み込み済みの一覧から引く。
  // 走査はアーカイブ済みも含むので、一覧に無い分は pressCheckStaleKeys で取り直したものから引く。
  const reshareCandidates = useMemo<ReshareCandidate[]>(() => {
    const emailByUid = new Map<string, string>();
    [...reshareLookupProjects, ...projects].forEach((p) =>
      p.members.forEach((m) => m.uid && emailByUid.set(m.uid, m.email))
    );
    const byUid = new Map<string, ReshareCandidate>();
    staleMemberKeys.forEach((s) => {
      const c = byUid.get(s.uid);
      if (c) {
        c.projectCount++;
      } else {
        byUid.set(s.uid, { uid: s.uid, label: emailByUid.get(s.uid) ?? s.uid, keyChangedAt: s.keyChangedAt, projectCount: 1 });
      }
    });
    return [...byUid.values()];
  }, [projects, reshareLookupProjects, staleMemberKeys]);

  // 再共有ボタンは、要りそうなときだけ出す。一覧の表示は待たせず、出したあとに裏で確かめる
  const [isReshareNeeded, setIsReshareNeeded] = useState(false);
  const reshareCheckStartedAtRef = useRef(0);
  const managedMembersKey = useMemo(
    () => (user.uid ? managedMemberUids(projects, user.uid).join(',') : ''),
    [projects, user.uid]
  );
  useEffect(() => {
    const uid = user.uid;
    if (!uid || managedMembersKey === '') {
      setIsReshareNeeded(false);
      return;
    }
    let cancelled = false;
    void isReshareLikelyNeeded(managedMembersKey.split(','), uid).then((needed) => {
      if (!cancelled) setIsReshareNeeded(needed);
    });
    return () => {
      cancelled = true;
    };
  }, [managedMembersKey, user.uid]);

  const pressCheckStaleKeys = useCallback(async () => {
    if (!user.uid) return;
    try {
      reshareCheckStartedAtRef.current = Date.now();
      setReshareProgress(t('Projects.label.reshareKeysChecking', { done: 0, total: 0 }));
      const stale = await findStaleMemberKeys(user.uid, (done, total) =>
        setReshareProgress(t('Projects.label.reshareKeysChecking', { done, total }))
      );
      if (stale.length === 0) {
        setReshareProgress('');
        // 要る人がいないと確かめられたので、次に誰かが鍵を作り直すまでボタンを引っ込める
        await markReshareChecked(user.uid, reshareCheckStartedAtRef.current);
        setIsReshareNeeded(false);
        await AlertAsync(t('Projects.alert.reshareKeysNone'));
        return;
      }
      // 一覧に無いプロジェクト（アーカイブ済み）が対象に入っていると、誰のことか・どのプロジェクトかを引けない。
      // そのときだけアーカイブ済みも含めて取り直す。取れなくても再共有はできるので、失敗は握りつぶす
      const loadedIds = new Set(projects.map((p) => p.id));
      let lookup: ProjectType[] = [];
      if (stale.some((s) => !loadedIds.has(s.projectId))) {
        try {
          // 名前を引くだけなので、設定の更新日時は取らない
          lookup = (await getAllProjects(user.uid, false, true, { deferSettingsUpdatedAt: true })).projects ?? [];
        } catch {
          lookup = [];
        }
      }
      setReshareLookupProjects(lookup);
      setReshareProgress('');
      setStaleMemberKeys(stale);
      setIsReshareModalOpen(true);
    } catch (e) {
      setReshareProgress('');
      Alert.alert('error', getErrorMessage(e));
    }
  }, [projects, user.uid]);

  const pressReshareKeysCancel = useCallback(() => {
    setIsReshareModalOpen(false);
  }, []);

  const pressCancelReshareRunning = useCallback(() => {
    reshareCancelledRef.current = true;
  }, []);

  const pressReshareKeysOK = useCallback(
    async (uids: string[]) => {
      setIsReshareModalOpen(false);
      const targets = staleMemberKeys.filter((s) => uids.includes(s.uid));
      reshareCancelledRef.current = false;
      setIsReshareRunning(true);
      try {
        setReshareProgress(t('Projects.label.reshareKeysRunning', { done: 0, total: targets.length }));
        const { isOK, message, succeeded, failed } = await reshareMemberKeys(
          targets,
          (done, total) => setReshareProgress(t('Projects.label.reshareKeysRunning', { done, total })),
          () => reshareCancelledRef.current
        );
        setReshareProgress('');
        setIsReshareRunning(false);
        if (!isOK) {
          await AlertAsync(message || t('hooks.message.failReshareKey'));
          return;
        }
        const nameById = new Map([...reshareLookupProjects, ...projects].map((p) => [p.id, p.name]));
        const skipped = targets.length - succeeded.length - failed.length;
        let text = t('Projects.alert.reshareKeysDone', { num: succeeded.length });
        if (skipped > 0) text += '\n' + t('Projects.alert.reshareKeysCancelled', { num: skipped });
        if (failed.length > 0) {
          const names = [...new Set(failed.map((f) => nameById.get(f.projectId) ?? f.projectId))];
          text += '\n' + t('Projects.alert.reshareKeysFailed', { num: failed.length, names: names.join(', ') });
        }
        // 見つかった全員へ配り終えたときだけ、ボタンを引っ込める（一部だけ・失敗・中止なら残す）
        if (user.uid && succeeded.length === staleMemberKeys.length) {
          await markReshareChecked(user.uid, reshareCheckStartedAtRef.current);
          setIsReshareNeeded(false);
        }
        await AlertAsync(text);
      } catch (e) {
        setReshareProgress('');
        setIsReshareRunning(false);
        Alert.alert('error', getErrorMessage(e));
      }
    },
    [projects, reshareLookupProjects, reshareMemberKeys, staleMemberKeys, user.uid]
  );

  const didInitialLoadRef = useRef(false);
  useEffect(() => {
    // プロジェクト一覧の読み込み。
    // 0件アカウントでは projects.length===0 が真のままになり、fetch後の navigation.setParams による
    // 依存変化で useEffect が再発火して無限ループ（画面の点滅）になっていた。
    // 初回の自動ロードは ref で1回に限定し、明示的な reload 指定時のみ再取得する。
    if (!isLoggedIn(user)) return;
    if (route.params?.reload) {
      (async () => {
        await reloadProjects();
        navigation.setParams({ reload: undefined });
      })();
    } else if (!didInitialLoadRef.current && projects.length === 0) {
      didInitialLoadRef.current = true;
      reloadProjects();
    }
  }, [navigation, projects.length, reloadProjects, route.params?.reload, user]);

  return (
    <ProjectsContext.Provider
      value={{
        projects,
        user,
        isLoading,
        cancelLoadProjects: cancelFetchProjects,
        favoriteProjectIds,
        showOnlyFavorites,
        isShowArchive,
        sortField,
        sortOrder,
        changeProjectSort,
        onReloadProjects: reloadProjects,
        gotoProject: onPressGotoProject,
        pressAddProject,
        gotoBack,
        toggleFavorite,
        toggleShowOnlyFavorites,
        toggleShowArchive: onToggleShowArchive,
        pressArchiveProject,
        pressRestoreProject,
        reshareProgress,
        isReshareRunning,
        isReshareModalOpen,
        reshareCandidates,
        isReshareNeeded,
        pressCheckStaleKeys,
        pressReshareKeysOK,
        pressReshareKeysCancel,
        pressCancelReshareRunning,
      }}
    >
      <Projects />
    </ProjectsContext.Provider>
  );
}
