import { useCallback, useRef, useState } from 'react';
import { AccountFormStateType, ProjectType, UserType } from '../types';
import * as projectRepository from '../lib/firebase/firestore';
import { setProjectsAction, setProjectsSettingsEncryptedAtAction, updateProjectAction } from '../modules/projects';
import { FUNC_ENCRYPTION } from '../constants/AppConstants';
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
import { perfReport, perfReset, perfWall } from '../utils/perfLog';
import { getErrorMessage } from '../utils/errorInfo';

/** 鍵の状態に応じて誘導する暗号化キーのフォームと、そこで表示するメッセージ */
export type KeyGuidanceType = {
  accountFormState: Extract<
    AccountFormStateType,
    'migrateEncryptPassword' | 'backupEncryptPassword' | 'restoreEncryptKey'
  >;
  message: string;
};

/**
 * 端末に鍵がある復帰セッションで、鍵状態からログイン時と同じ誘導先を決める。
 * 誘導しない状態（migrated / error / 理由なしの migrated-need-restore）は undefined。
 * 理由なしの migrated-need-restore は台帳を照合できなかった（オフライン等）ときにも返るため誘導しない。
 * 対応はログインフロー（useAccount.loginUserAccount）と揃えている。
 */
export const resolveKeyGuidance = (migrationState: KeyMigrationState): KeyGuidanceType | undefined => {
  switch (migrationState.state) {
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
    /** 0.7.0 までの方式の鍵しか無い。確認のうえ、新しい鍵の登録へ進める */
    needsNewKey?: boolean;
    needsKeyRestore?: boolean;
    needsKeyRegist?: boolean;
    needsKeyBackup?: boolean;
    /** 認証のセッションが無い（外から切れた、タブを読み込み直したら切れていた等）。ログインし直しへ誘導する */
    needsRelogin?: boolean;
    restoreMessage?: string;
    /** 復帰セッションで鍵の移行・再バックアップ・復元が必要なときの誘導先（isOK=trueでも返る） */
    keyGuidance?: KeyGuidanceType;
    /** 取得中にキャンセルされた（または後から始めた取得に置き換えられた）。一覧は変えず、案内も出さない */
    cancelled?: boolean;
  }>;
  cancelFetchProjects: () => void;
  generateProject: () => ProjectType;
  toggleFavorite: (projectId: string) => void;
  toggleShowOnlyFavorites: () => void;
  toggleShowArchive: () => Promise<{ isOK: boolean; message: string; cancelled?: boolean }>;
  archiveProject: (projectId: string) => Promise<{ isOK: boolean; message: string }>;
  unarchiveProject: (projectId: string) => Promise<{ isOK: boolean; message: string }>;
};

export const useProjects = (): UseProjectsReturnType => {
  const dispatch = useDispatch();
  const user = useSelector((state: RootState) => state.user);
  const projects = useSelector((state: RootState) => state.projects);
  const favoriteProjectIds = useSelector((state: RootState) => state.favoriteProjects?.projectIds || []);
  const showOnlyFavorites = useSelector((state: RootState) => state.favoriteProjects?.showOnlyFavorites || false);
  const [isLoading, setIsLoading] = useState(false);
  // 取得の世代。Firestoreの取得そのものは途中で止められないため、キャンセルは「結果を捨てる」ことで実現する。
  // 取得を始めるたび・キャンセルするたびに進め、終わった時点で世代が違えば結果を反映しない
  const fetchGenerationRef = useRef(0);
  // 取得のたびに作り直さずに、いま表示している一覧を参照する（設定の更新日時の引き継ぎ用）
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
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

      perfReset();
      const perfStart = performance.now();
      const generation = ++fetchGenerationRef.current;
      const isCancelled = () => fetchGenerationRef.current !== generation;
      const cancelledResult = { isOK: false, message: '', cancelled: true };
      setIsLoading(true);
      try {
        const result = await (async () => {
          // 暗号を使える状態か（端末に現行の鍵があるか）
          {
            const { isOK: readyOK, message: readyMessage } = await perfWall('0. ensureEncryptionReady', () =>
              ensureEncryptionReady()
            );
            if (!readyOK) {
              if (readyMessage === 'not-localkey') {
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
              if (readyMessage === 'not-registered') {
                // 暗号化キー未登録のまま復帰したセッション（PIN登録フォームを表示したまま
                // アプリ終了した場合等）: 進んでも何も復号できないため登録フォームへ誘導する
                return { isOK: false, message: '', needsKeyRegist: true };
              }
              if (readyMessage === 'not-backup') {
                // 登録済みだがバックアップ未作成で中断したセッション: ログイン時と同じ誘導
                return { isOK: false, message: '', needsKeyBackup: true };
              }
              if (readyMessage === 'needs-new-key') {
                // 0.7.0 までの方式の鍵しか無いままの復帰セッション: この版では以前の鍵を使えないので、
                // ログイン時と同じく、確認のうえ新しい鍵の登録へ誘導する
                return { isOK: false, message: '', needsNewKey: true };
              }
              if (readyMessage === 'not-signed-in') {
                // 画面はログイン中のままで、認証のセッションだけが無い。別の場所でのパスワード変更などで切れたあと、
                // Web版のタブを読み込み直すと最初からこの状態になる（切れた瞬間を見ていないので、ホームの案内は出ない）。
                // 暗号の問題ではないので、ログインし直しへ誘導する
                return { isOK: false, message: '', needsRelogin: true };
              }
              throw new Error(t('hooks.message.failedInitializeEncrypt'));
            }
          }

          // 取得の前に一覧を空にしない。圏外などで取得に失敗すると空のまま残り（永続化される）、開いている
          // プロジェクトが一覧から引けなくなって送信・受信などがすべて失敗する。成功したときだけ置き換える
          const {
            isOK,
            projects: fetchedProjects,
            message,
          } = await projectRepository.getAllProjects(user.uid, false, includeArchived, {
            // 設定の更新日時は件数ぶんの読み取りが要る（スマホ版で数秒）。一覧を先に出し、下で後から埋める
            deferSettingsUpdatedAt: true,
          });
          if (!isOK || fetchedProjects === undefined) {
            return { isOK: false, message };
          }
          // キャンセル後に届いた結果で一覧を置き換えない
          if (isCancelled()) return cancelledResult;
          // 設定の更新日時が届くまでは、いま表示している日時を引き継ぐ（空欄にせず、並びも動かさない）
          const shownSettingsEncryptedAt = new Map(projectsRef.current.map((p) => [p.id, p.settingsEncryptedAt]));
          const updatedProjects = fetchedProjects.map((project) => ({
            ...project,
            settingsEncryptedAt: shownSettingsEncryptedAt.get(project.id),
          }));
          //nameでソート

          const sortedProjects = updatedProjects.sort((a, b) => {
            if (a.name > b.name) return 1;
            if (a.name < b.name) return -1;
            return 0; //同じ場合
          });
          dispatch(setProjectsAction(sortedProjects));
          // 設定の更新日時を裏で取り、届いたら一覧へ反映する（待たない）。
          // キャンセル・後から始めた取得があれば、古い取得の結果は反映しない
          void projectRepository
            .getSettingsUpdatedAtMap(sortedProjects.map((project) => project.id))
            .then((settingsEncryptedAt) => {
              if (isCancelled()) return;
              dispatch(setProjectsSettingsEncryptedAtAction(settingsEncryptedAt));
              perfReport('fetchProjects settings (background)');
            })
            .catch((e: unknown) => console.log('[fetchProjects] settings updatedAt error', e));
          // const perfEnd = performance.now();
          // console.log(`[PERF] === fetchProjects TOTAL: ${(perfEnd - perfStart).toFixed(0)}ms ===`);

          // ログインフォームを通らない復帰セッション（Webのリロード・アプリの自動復帰等）でも、
          // バックアップの再作成・古い鍵の復元が必要な状態を検知し、呼び出し元でログイン時と同じフォームへ誘導する
          let keyGuidance: KeyGuidanceType | undefined;
          if (FUNC_ENCRYPTION) {
            const migrationState = await perfWall('4. getKeyMigrationState (2nd)', () =>
              getKeyMigrationState(user.uid)
            );
            const guidance = resolveKeyGuidance(migrationState);
            if (guidance !== undefined && (await isGuidanceReachable(migrationState))) keyGuidance = guidance;
          }
          return { isOK: true, message, keyGuidance };
        })();
        // キャンセル後は、鍵の誘導や案内も呼び出し元に返さない
        return isCancelled() ? cancelledResult : result;
      } catch (e) {
        if (isCancelled()) return cancelledResult;
        return { isOK: false, message: getErrorMessage(e) };
      } finally {
        perfReport(`fetchProjects TOTAL ${(performance.now() - perfStart).toFixed(0)}ms`);
        // キャンセル済みなら表示は cancelFetchProjects か後続の取得が持っている
        if (!isCancelled()) setIsLoading(false);
      }
    },
    [dispatch, isShowArchive, user]
  );

  const cancelFetchProjects = useCallback(() => {
    fetchGenerationRef.current++;
    setIsLoading(false);
  }, []);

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
    const result = await fetchProjects(next);
    // キャンセルしたら一覧は元のままなので、トグルも元に戻す
    if ('cancelled' in result && result.cancelled) dispatch(setShowArchiveAction(!next));
    return result;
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
    cancelFetchProjects,
    generateProject,
    toggleFavorite,
    toggleShowOnlyFavorites,
    toggleShowArchive,
    archiveProject,
    unarchiveProject,
  } as const;
};
