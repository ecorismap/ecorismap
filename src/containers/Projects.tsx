import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert } from '../components/atoms/Alert';
import { AlertAsync, ConfirmAsync } from '../components/molecules/AlertAsync';
import Projects from '../components/pages/Projects';
import { useProjects } from '../hooks/useProjects';
import { t } from '../i18n/config';
import { Props_Projects } from '../routes';
import { ProjectsContext } from '../contexts/Projects';
import { usePermission } from '../hooks/usePermission';
import { useAccount } from '../hooks/useAccount';
import { Platform } from 'react-native';
import { isLoggedIn } from '../utils/Account';
import { useE3kitGroup } from '../hooks/useE3kitGroup';
import { findStaleMemberKeys, getAllProjects, StaleMemberKey } from '../lib/firebase/firestore';
import { ProjectType } from '../types';
import { isReshareLikelyNeeded, managedMemberUids, markReshareChecked } from '../lib/crypto/reshareNotice';
import { ReshareCandidate } from '../components/organisms/ProjectsModalReshareKeys';

export default function ProjectsContainers({ navigation, route }: Props_Projects) {
  const [isEncryptPasswordModalOpen, setIsEncryptPasswordModalOpen] = useState(false);
  const [projectIndex, setProjectIndex] = useState(0);
  const [migrationProgress, setMigrationProgress] = useState('');
  const [reshareProgress, setReshareProgress] = useState('');
  const [isReshareRunning, setIsReshareRunning] = useState(false);
  const [staleMemberKeys, setStaleMemberKeys] = useState<StaleMemberKey[]>([]);
  const [isReshareModalOpen, setIsReshareModalOpen] = useState(false);
  // 一覧に出していないプロジェクト（アーカイブ済み）の分。メンバー名・プロジェクト名を引くためだけに使う
  const [reshareLookupProjects, setReshareLookupProjects] = useState<ProjectType[]>([]);
  const reshareCancelledRef = useRef(false);
  const { reshareMemberKeys } = useE3kitGroup();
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
    generateProject,
    toggleFavorite,
    toggleShowOnlyFavorites,
    toggleShowArchive,
    archiveProject,
    unarchiveProject,
    dekMigratableProjects,
    migrateProjectsToDEK,
    dekProjectCount,
    convertRemainingDataToDEK,
  } = useProjects();
  const { restoreEncryptKey, cleanupEncryptKey } = useAccount();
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
    } catch (e: any) {
      Alert.alert('error', e.message);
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
      const { isOK, message, needsKeyRestore, needsKeyRegist, needsKeyBackup, restoreMessage, keyGuidance } =
        await fetchProjects();
      if (!isOK) {
        if (needsKeyRestore) {
          // 端末に鍵がない復帰セッション: 復元フォームへ（移行済み=移行後のPIN/未移行=旧PIN）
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
        await AlertAsync(message);
        return;
      }
      // 復号できないプロジェクトがあっても取得自体は成功する。案内を出さないと、鍵をリセットした人や
      // 再共有待ちの人には参加しているプロジェクトが理由なく消えたように見える。誘導で画面を移る前に出す
      if (message) await AlertAsync(message);
      if (keyGuidance !== undefined) {
        // 復帰セッションでもログイン時と同じ鍵の誘導を行う（未移行=保護方式の更新、
        // リセット中断=新鍵のバックアップ、バックアップが古い=作り直し、端末の鍵が古い=最新鍵の復元）
        navigation.navigate('Account', {
          accountFormState: keyGuidance.accountFormState,
          message: keyGuidance.message,
          previous: 'Projects',
        });
      }
    } catch (e: any) {
      Alert.alert('error', e.message);
    }
  }, [fetchProjects, navigation]);

  const onToggleShowArchive = useCallback(async () => {
    try {
      const { isOK, message } = await toggleShowArchive();
      // 成功時の message は「読み込めないプロジェクトがある」案内なので、失敗時と同じく表示する
      if (!isOK || message) {
        await AlertAsync(message);
      }
    } catch (e: any) {
      Alert.alert('error', e.message);
    }
  }, [toggleShowArchive]);

  const pressArchiveProject = useCallback(
    async (projectId: string) => {
      const ret = await ConfirmAsync(t('Projects.confirm.archive'));
      if (!ret) return;
      try {
        const { isOK, message } = await archiveProject(projectId);
        if (!isOK) await AlertAsync(message);
      } catch (e: any) {
        Alert.alert('error', e.message);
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
      } catch (e: any) {
        Alert.alert('error', e.message);
      }
    },
    [unarchiveProject]
  );

  const onPressGotoProject = useCallback(
    async (projectId: string) => {
      //暗号化パスワードのチェック。今は煩雑なのでオフにしている
      if (true || Platform.OS === 'web') {
        gotoProject(projectId);
      } else {
        const index = projects.findIndex((p) => p.id === projectId);
        setProjectIndex(index);
        setIsEncryptPasswordModalOpen(true);
      }
    },
    [gotoProject, projects]
  );

  const pressEncryptPasswordOK = useCallback(
    async (value: string) => {
      setIsEncryptPasswordModalOpen(false);
      await cleanupEncryptKey();
      const { isOK } = await restoreEncryptKey(value);
      if (!isOK) {
        await AlertAsync(t('hooks.message.encryptKeyFailed'));
        return;
      }
      const project = projects[projectIndex];
      if (project) {
        gotoProject(project.id);
      }
    },
    [cleanupEncryptKey, gotoProject, projectIndex, projects, restoreEncryptKey]
  );

  const pressEncryptPasswordCancel = useCallback(() => {
    setIsEncryptPasswordModalOpen(false);
  }, []);

  const pressMigrateProjects = useCallback(async () => {
    if (dekMigratableProjects.length === 0) return;
    const ret = await ConfirmAsync(
      t('Projects.confirm.migrateDek', { num: dekMigratableProjects.length })
    );
    if (!ret) return;
    try {
      setMigrationProgress(t('Projects.label.migrating', { done: 0, total: dekMigratableProjects.length }));
      const { migratedCount, failedNames } = await migrateProjectsToDEK((done, total) =>
        setMigrationProgress(t('Projects.label.migrating', { done, total }))
      );
      setMigrationProgress('');
      if (failedNames.length === 0) {
        await AlertAsync(t('Projects.alert.migrateDekDone', { num: migratedCount }));
      } else {
        await AlertAsync(
          t('Projects.alert.migrateDekFailed', { num: migratedCount, failed: failedNames.join(', ') })
        );
      }
    } catch (e: any) {
      setMigrationProgress('');
      Alert.alert('error', e.message);
    }
  }, [dekMigratableProjects, migrateProjectsToDEK]);

  const pressConvertOldData = useCallback(async () => {
    if (dekProjectCount === 0) return;
    const ret = await ConfirmAsync(t('Projects.confirm.convertOldData'));
    if (!ret) return;
    try {
      setMigrationProgress(t('Projects.label.convertingOldData', { done: 0, total: dekProjectCount }));
      const { isOK, message, convertedCount, shared, failedNames, skippedName } = await convertRemainingDataToDEK(
        (done, total) => setMigrationProgress(t('Projects.label.convertingOldData', { done, total }))
      );
      setMigrationProgress('');
      if (!isOK && message !== '') {
        await AlertAsync(message);
        return;
      }
      const lines = [
        failedNames.length === 0
          ? t('Projects.alert.convertOldDataDone', { num: convertedCount })
          : t('Projects.alert.convertOldDataFailed', { num: convertedCount, failed: failedNames.join(', ') }),
      ];
      lines.push(t('Projects.alert.convertOldDataShared', shared));
      if (skippedName !== undefined) lines.push(t('Projects.alert.convertOldDataSkipped', { name: skippedName }));
      await AlertAsync(lines.join('\n\n'));
    } catch (e: any) {
      setMigrationProgress('');
      Alert.alert('error', e.message);
    }
  }, [convertRemainingDataToDEK, dekProjectCount]);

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
          lookup = (await getAllProjects(user.uid, false, true)).projects ?? [];
        } catch {
          lookup = [];
        }
      }
      setReshareLookupProjects(lookup);
      setReshareProgress('');
      setStaleMemberKeys(stale);
      setIsReshareModalOpen(true);
    } catch (e: any) {
      setReshareProgress('');
      Alert.alert('error', e.message);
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
      } catch (e: any) {
        setReshareProgress('');
        setIsReshareRunning(false);
        Alert.alert('error', e.message);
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
        isEncryptPasswordModalOpen,
        favoriteProjectIds,
        showOnlyFavorites,
        isShowArchive,
        sortField,
        sortOrder,
        changeProjectSort,
        pressEncryptPasswordOK,
        pressEncryptPasswordCancel,
        onReloadProjects: reloadProjects,
        gotoProject: onPressGotoProject,
        pressAddProject,
        gotoBack,
        toggleFavorite,
        toggleShowOnlyFavorites,
        toggleShowArchive: onToggleShowArchive,
        pressArchiveProject,
        pressRestoreProject,
        dekMigratableCount: dekMigratableProjects.length,
        migrationProgress,
        pressMigrateProjects,
        dekProjectCount,
        pressConvertOldData,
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
