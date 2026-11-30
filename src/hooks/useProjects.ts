import { useCallback, useMemo, useRef, useState } from 'react';
import { AccountFormStateType, ProjectType, UserType } from '../types';
import * as projectRepository from '../lib/firebase/firestore';
import { setProjectsAction, updateProjectAction } from '../modules/projects';
import { FUNC_ENCRYPTION, ENABLE_DEK_MIGRATION, ENABLE_KEY_LEDGER } from '../constants/AppConstants';
import { getKeyMigrationState, KeyMigrationState } from '../lib/crypto/migration';
import { getKeyBackupStatus } from '../lib/crypto/backup';
import {
  toggleFavorite as toggleFavoriteAction,
  setShowOnlyFavorites as setShowOnlyFavoritesAction,
} from '../modules/favoriteProjects';
import {
  setShowArchive as setShowArchiveAction,
  changeProjectSort as changeProjectSortAction,
  ProjectSortField,
  ProjectSortOrder,
  projectsUIInitialState,
} from '../modules/projectsUI';
import { useDispatch, useSelector } from 'react-redux';
import { RootState } from '../store';
import { ulid } from 'ulid';
import { isLoggedIn } from '../utils/Account';
import { t } from '../i18n/config';
import { ensureEncryptionReady } from '../lib/crypto/readiness';

/** 鍵の状態に応じて誘導する暗号化キーのフォームと、そこで表示するメッセージ */
export type KeyGuidanceType = {
  accountFormState: Extract<AccountFormStateType, 'migrateEncryptPassword' | 'backupEncryptPassword' | 'restoreEncryptKey'>;
  message: string;
};

/**
 * e3kitが初期化済み（端末に鍵がある）復帰セッションで、鍵状態からログイン時と同じ誘導先を決める。
 * 誘導しない状態（migrated / error / 理由なしの migrated-need-restore）は undefined。
 * 理由なしの migrated-need-restore は台帳を照合できなかった（オフライン等）ときにも返るため誘導しない。
 * 対応はログインフロー（useAccount.loginUserAccount）と揃えている。
 */
export const resolveKeyGuidance = (migrationState: KeyMigrationState): KeyGuidanceType | undefined => {
  switch (migrationState.state) {
    case 'needs-migration':
    // 台帳に無いのに鍵の確認を通ってここへ来た＝旧バージョンで登録した鍵が e3kit 側にある。同じく移行へ
    case 'not-registered':
      return { accountFormState: 'migrateEncryptPassword', message: t('hooks.message.migrateEncryptPassword') };
    case 'needs-backup':
      return migrationState.reason === 'reset-pending'
        ? // 鍵リセット後のバックアップが未完了: 新鍵のバックアップをやり直させる
          { accountFormState: 'backupEncryptPassword', message: t('hooks.message.resumeKeyBackupAfterReset') }
        : // KMSバックアップが台帳より古い: 別端末の復元で古い鍵が戻らないよう作り直させる
          { accountFormState: 'migrateEncryptPassword', message: t('hooks.message.rebackupStaleKey') };
    case 'migrated-need-restore':
      return migrationState.reason === 'stale-local-key'
        ? // 端末の鍵が台帳の現行鍵と違う（他端末で鍵リセット済み等）: 最新の鍵を復元させる
          { accountFormState: 'restoreEncryptKey', message: t('hooks.message.inputNewPinRestoreStaleKey') }
        : undefined;
    default:
      return undefined;
  }
};

/** 端末に鍵がない（not-localkey）ときの復元フォームのメッセージ */
export const resolveKeyRestoreMessage = (migrationState: KeyMigrationState): string => {
  if (migrationState.state !== 'migrated-need-restore') return t('hooks.message.inputEncryptPassword');
  return migrationState.reason === 'stale-local-key'
    ? t('hooks.message.inputNewPinRestoreStaleKey')
    : t('hooks.message.inputNewPinRestore');
};

/**
 * 鍵リセット中断（reset-pending）はローカルのマーカーで判定され、台帳やKMSに届かない
 * オフラインでも返る。オフラインで誘導しても進めない（バックアップに失敗するとログアウトになる）ため、
 * サーバーへ届くことを確かめてから誘導する。他の誘導対象はサーバー照会が成功しないと返らない。
 */
const isGuidanceReachable = async (migrationState: KeyMigrationState): Promise<boolean> => {
  if (migrationState.state !== 'needs-backup' || migrationState.reason !== 'reset-pending') return true;
  return (await getKeyBackupStatus()).isOK;
};

export type UseProjectsReturnType = {
  user: UserType;
  isLoading: boolean;
  projects: ProjectType[];
  favoriteProjectIds: string[];
  showOnlyFavorites: boolean;
  isShowArchive: boolean;
  sortField: ProjectSortField;
  sortOrder: ProjectSortOrder;
  changeProjectSort: (field: ProjectSortField) => void;
  fetchProjects: (includeArchived?: boolean) => Promise<{
    isOK: boolean;
    message: string;
    needsKeyMigration?: boolean;
    needsKeyRestore?: boolean;
    needsKeyRegist?: boolean;
    needsKeyBackup?: boolean;
    restoreMessage?: string;
    /** 復帰セッションで鍵の移行・再バックアップ・復元が必要なときの誘導先（isOK=trueでも返る） */
    keyGuidance?: KeyGuidanceType;
  }>;
  generateProject: () => ProjectType;
  toggleFavorite: (projectId: string) => void;
  toggleShowOnlyFavorites: () => void;
  toggleShowArchive: () => Promise<{ isOK: boolean; message: string }>;
  archiveProject: (projectId: string) => Promise<{ isOK: boolean; message: string }>;
  unarchiveProject: (projectId: string) => Promise<{ isOK: boolean; message: string }>;
  dekMigratableProjects: ProjectType[];
  migrateProjectsToDEK: (
    onProgress?: (done: number, total: number, name: string) => void
  ) => Promise<{ isOK: boolean; message: string; migratedCount: number; failedNames: string[] }>;
  dekProjectCount: number;
  convertRemainingDataToDEK: (
    onProgress?: (done: number, total: number, name: string) => void
  ) => Promise<{
    isOK: boolean;
    message: string;
    convertedCount: number;
    shared: projectRepository.SharedMigrationStats;
    failedNames: string[];
    skippedName?: string;
  }>;
};

export const useProjects = (): UseProjectsReturnType => {
  const dispatch = useDispatch();
  const user = useSelector((state: RootState) => state.user);
  const projects = useSelector((state: RootState) => state.projects);
  // fetchProjects から最新の一覧を読むため（依存に入れると取得のたびに関数が作り直される）
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  const openProjectId = useSelector((state: RootState) => state.settings.projectId);
  const favoriteProjectIds = useSelector((state: RootState) => state.favoriteProjects?.projectIds || []);
  const showOnlyFavorites = useSelector((state: RootState) => state.favoriteProjects?.showOnlyFavorites || false);
  const [isLoading, setIsLoading] = useState(false);
  // アーカイブ表示とソートは画面遷移後も維持するためReduxで永続化する
  const isShowArchive = useSelector(
    (state: RootState) => state.projectsUI?.isShowArchive ?? projectsUIInitialState.isShowArchive
  );
  const sortField = useSelector((state: RootState) => state.projectsUI?.sortField ?? projectsUIInitialState.sortField);
  const sortOrder = useSelector((state: RootState) => state.projectsUI?.sortOrder ?? projectsUIInitialState.sortOrder);

  const generateProject = useCallback(() => {
    if (!isLoggedIn(user)) throw new Error(t('hooks.message.pleaseLogin'));
    const project: ProjectType = {
      id: ulid(),
      name: '',
      members: [{ uid: user.uid, email: user.email, verified: 'HOLD', role: 'OWNER' }],
      ownerUid: user.uid,
      adminsUid: [user.uid],
      membersUid: [user.uid],
      abstract: '',
      storage: { count: 0 },
    };
    return project;
  }, [user]);

  const fetchProjects = useCallback(
    async (includeArchived: boolean = isShowArchive) => {
    if (!isLoggedIn(user)) return { isOK: false, message: t('hooks.message.pleaseLogin') };

    // const perfStart = performance.now();
    setIsLoading(true);
    try {
      // e3kitの初期化チェック
      // const e3kitInitStart = performance.now();
      {
        const { isOK: initE3kitOK, message: initE3kitMessage } = await ensureEncryptionReady();
        if (!initE3kitOK) {
          if (ENABLE_KEY_LEDGER && FUNC_ENCRYPTION && initE3kitMessage === 'not-localkey') {
            // 端末に鍵がない復帰セッション（機種変更でアプリデータだけ引き継がれた場合等）:
            // 鍵なしで先へ進むと復号が全滅するため、復元フォームへ誘導する
            const migrationState = await getKeyMigrationState(user.uid);
            return {
              isOK: false,
              message: '',
              needsKeyRestore: true,
              restoreMessage: resolveKeyRestoreMessage(migrationState),
            };
          }
          if (initE3kitMessage === 'not-registered') {
            // 暗号化キー未登録のまま復帰したセッション（PIN登録フォームを表示したまま
            // アプリ終了した場合等）: 進んでも何も復号できないため登録フォームへ誘導する
            return { isOK: false, message: '', needsKeyRegist: true };
          }
          if (initE3kitMessage === 'not-backup') {
            // 登録済みだがバックアップ未作成で中断したセッション: ログイン時と同じ誘導
            return { isOK: false, message: '', needsKeyBackup: true };
          }
          throw new Error(initE3kitMessage || t('hooks.message.failedInitializeEncrypt'));
        }
      }

      // 取得の前に一覧を空にしない。圏外などで取得に失敗すると空のまま残り（永続化される）、開いている
      // プロジェクトが一覧から引けなくなって送信・受信などがすべて失敗する。成功したときだけ置き換える
      const {
        isOK,
        projects: fetchedProjects,
        message,
        unreadableGroupIds,
      } = await projectRepository.getAllProjects(user.uid, false, includeArchived);
      if (!isOK || fetchedProjects === undefined) {
        return { isOK: false, message };
      }
      // 今回は読めなかった旧方式のプロジェクトは、前回の一覧にある内容のまま残す。Virgil が遅いだけのことがあり、
      // 一覧から消すと、開いているプロジェクトが引けなくなって送信・受信などが失敗する
      const keptIds = new Set(unreadableGroupIds ?? []);
      const fetchedIds = new Set(fetchedProjects.map((p) => p.id));
      const updatedProjects = [
        ...fetchedProjects,
        ...projectsRef.current.filter((p) => keptIds.has(p.id) && !fetchedIds.has(p.id)),
      ];
      //nameでソート

      const sortedProjects = updatedProjects.sort((a, b) => {
        if (a.name > b.name) return 1;
        if (a.name < b.name) return -1;
        return 0; //同じ場合
      });
      dispatch(setProjectsAction(sortedProjects));
      // const perfEnd = performance.now();
      // console.log(`[PERF] === fetchProjects TOTAL: ${(perfEnd - perfStart).toFixed(0)}ms ===`);

      // 脱Virgil移行の取りこぼし対策: ログインフォームを通らない復帰セッション
      // （Webのリロード・アプリの自動復帰等）でも、未移行・バックアップの再作成・古い鍵の復元が
      // 必要な状態を検知し、呼び出し元でログイン時と同じフォームへ誘導する
      let needsKeyMigration = false;
      let keyGuidance: KeyGuidanceType | undefined;
      if (ENABLE_KEY_LEDGER && FUNC_ENCRYPTION) {
        const migrationState = await getKeyMigrationState(user.uid);
        needsKeyMigration = migrationState.state === 'needs-migration' || migrationState.state === 'not-registered';
        const guidance = resolveKeyGuidance(migrationState);
        if (guidance !== undefined && (await isGuidanceReachable(migrationState))) keyGuidance = guidance;
      }
      return { isOK: true, message, needsKeyMigration, keyGuidance };
    } catch (e: any) {
      return { isOK: false, message: e.message };
    } finally {
      setIsLoading(false);
    }
    },
    [dispatch, isShowArchive, user]
  );

  const toggleFavorite = useCallback(
    (projectId: string) => {
      dispatch(toggleFavoriteAction(projectId));
    },
    [dispatch]
  );

  const toggleShowOnlyFavorites = useCallback(() => {
    dispatch(setShowOnlyFavoritesAction(!showOnlyFavorites));
  }, [dispatch, showOnlyFavorites]);

  // アーカイブ表示のトグル。反転した値でそのまま再取得する（state更新の反映待ちを避ける）。
  const toggleShowArchive = useCallback(async () => {
    const next = !isShowArchive;
    dispatch(setShowArchiveAction(next));
    return fetchProjects(next);
  }, [dispatch, fetchProjects, isShowArchive]);

  const changeProjectSort = useCallback(
    (field: ProjectSortField) => {
      dispatch(changeProjectSortAction(field));
    },
    [dispatch]
  );

  const archiveProject = useCallback(
    async (projectId: string) => {
      const project = projects.find((p) => p.id === projectId);
      if (project === undefined) return { isOK: false, message: t('firebase.message.failUpdateProject') };
      const { isOK, message } = await projectRepository.archiveProject(projectId);
      if (!isOK) return { isOK, message };
      dispatch(updateProjectAction({ ...project, archived: true }));
      return { isOK: true, message: '' };
    },
    [dispatch, projects]
  );

  // 一括DEK移行(Phase ii)の対象: 自分がオーナーか管理者で、まだグループ暗号のプロジェクト。
  // 当初はオーナーに限定していたが、オーナーが動かないと旧方式のまま残り、脱Virgilで全員が開けなくなる。
  // Rules は管理者による移行を元々許可している（更新後が dek であること・オーナーを外さないこと）ので、
  // 管理者にも出す（2026-11-30）。
  const dekMigratableProjects = useMemo(() => {
    if (!FUNC_ENCRYPTION || !ENABLE_DEK_MIGRATION || !isLoggedIn(user)) return [];
    const uid = user.uid;
    return projects.filter(
      (p) => p.cryptoScheme !== 'dek' && (p.ownerUid === uid || (p.adminsUid ?? []).includes(uid))
    );
  }, [projects, user]);

  const migrateProjectsToDEK = useCallback(
    async (onProgress?: (done: number, total: number, name: string) => void) => {
      if (!isLoggedIn(user)) {
        return { isOK: false, message: t('hooks.message.pleaseLogin'), migratedCount: 0, failedNames: [] };
      }
      {
        const { isOK: initOK, message: initMessage } = await ensureEncryptionReady();
        if (!initOK) {
          return {
            isOK: false,
            message: initMessage || t('hooks.message.failedInitializeEncrypt'),
            migratedCount: 0,
            failedNames: [],
          };
        }
      }
      const targets = dekMigratableProjects;
      let migratedCount = 0;
      const failedNames: string[] = [];
      for (const [index, project] of targets.entries()) {
        onProgress?.(index + 1, targets.length, project.name);
        try {
          const { isOK } = await projectRepository.migrateProjectToDEK(project);
          if (isOK) {
            dispatch(updateProjectAction({ ...project, cryptoScheme: 'dek' }));
            migratedCount++;
          } else {
            failedNames.push(project.name);
          }
        } catch (e) {
          failedNames.push(project.name);
        }
      }
      return { isOK: failedNames.length === 0, message: '', migratedCount, failedNames };
    },
    [dekMigratableProjects, dispatch, user]
  );

  // 旧データの一括変換の対象: 新方式(DEK)のプロジェクトすべて。旧方式のデータが残っているかは
  // クラウドを読むまで分からないので、件数はプロジェクト数であって変換が要る件数ではない
  const dekProjects = useMemo(() => {
    if (!FUNC_ENCRYPTION || !isLoggedIn(user)) return [];
    return projects.filter((p) => p.cryptoScheme === 'dek');
  }, [projects, user]);

  /**
   * 新方式のプロジェクトに旧方式のまま残る自分のデータ（オーナー・管理者なら共有データも）を、開かずにまとめて変換する。
   * 開いているプロジェクトは飛ばす。クラウドの自分のデータの版が進むと、手元の同期の基準とずれるため
   * （開き直せば、開くときの自己移行で変換される）。
   */
  const convertRemainingDataToDEK = useCallback(
    async (onProgress?: (done: number, total: number, name: string) => void) => {
      const shared = { converted: 0, alreadyDek: 0, undecryptable: 0 };
      const empty = { convertedCount: 0, shared, failedNames: [] as string[] };
      if (!isLoggedIn(user)) return { isOK: false, message: t('hooks.message.pleaseLogin'), ...empty };
      // 旧方式のデータの復号に要るVirgilの初期化は、復号の入口（e3kit.ensureGroupCrypto）で行われる
      {
        const { isOK: initOK, message: initMessage } = await ensureEncryptionReady();
        if (!initOK) {
          return { isOK: false, message: initMessage || t('hooks.message.failedInitializeEncrypt'), ...empty };
        }
      }
      // 対象は、一覧の表示に関係なくアーカイブ済みも含める。画面の一覧（dekProjects）は「アーカイブを含む」が
      // オフだとアーカイブ済みを含まず、そのまま使うと変換から漏れる（漏れたことに気づけない）
      let allDekProjects: ProjectType[];
      try {
        const all = await projectRepository.getAllProjects(user.uid, false, true);
        if (!all.isOK || all.projects === undefined) {
          return { isOK: false, message: all.message || t('common.message.failGetProjects'), ...empty };
        }
        allDekProjects = all.projects.filter((p) => p.cryptoScheme === 'dek');
      } catch (e) {
        return { isOK: false, message: t('common.message.failGetProjects'), ...empty };
      }
      const skipped = allDekProjects.find((p) => p.id === openProjectId);
      const targets = allDekProjects.filter((p) => p.id !== openProjectId);
      let convertedCount = 0;
      const failedNames: string[] = [];
      for (const [index, project] of targets.entries()) {
        onProgress?.(index + 1, targets.length, project.name);
        const includeShared = project.ownerUid === user.uid || project.adminsUid.includes(user.uid);
        const res = await projectRepository.migrateRemainingDataToDEK(project.id, { includeShared });
        convertedCount += res.migratedCount;
        shared.converted += res.shared.converted;
        shared.alreadyDek += res.shared.alreadyDek;
        shared.undecryptable += res.shared.undecryptable;
        if (!res.isOK || res.failedCount > 0 || res.shared.undecryptable > 0) failedNames.push(project.name);
      }
      return {
        isOK: failedNames.length === 0,
        message: '',
        convertedCount,
        shared,
        failedNames,
        skippedName: skipped?.name,
      };
    },
    [openProjectId, user]
  );

  const unarchiveProject = useCallback(
    async (projectId: string) => {
      const project = projects.find((p) => p.id === projectId);
      if (project === undefined) return { isOK: false, message: t('firebase.message.failUpdateProject') };
      const { isOK, message } = await projectRepository.unarchiveProject(projectId);
      if (!isOK) return { isOK, message };
      dispatch(updateProjectAction({ ...project, archived: false }));
      return { isOK: true, message: '' };
    },
    [dispatch, projects]
  );

  return {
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
    dekProjectCount: dekProjects.length,
    convertRemainingDataToDEK,
  } as const;
};
