import { createContext } from 'react';
import { ProjectType, UserType } from '../types';
import { ProjectSortField, ProjectSortOrder } from '../modules/projectsUI';
import { ReshareCandidate } from '../components/organisms/ProjectsModalReshareKeys';

interface ProjectsContextType {
  projects: ProjectType[];
  user: UserType;
  isLoading: boolean;
  isEncryptPasswordModalOpen: boolean;
  favoriteProjectIds: string[];
  showOnlyFavorites: boolean;
  isShowArchive: boolean;
  sortField: ProjectSortField;
  sortOrder: ProjectSortOrder;
  changeProjectSort: (field: ProjectSortField) => void;
  pressEncryptPasswordOK: (value: string) => void;
  pressEncryptPasswordCancel: () => void;
  onReloadProjects: () => void;
  pressAddProject: () => void;
  gotoProject: (projectId: string) => void;
  gotoBack: () => void;
  toggleFavorite: (projectId: string) => void;
  toggleShowOnlyFavorites: () => void;
  toggleShowArchive: () => void;
  pressArchiveProject: (projectId: string) => void;
  pressRestoreProject: (projectId: string) => void;
  dekMigratableCount: number;
  migrationProgress: string;
  pressMigrateProjects: () => void;
  dekProjectCount: number;
  pressConvertOldData: () => void;
  reshareProgress: string;
  isReshareRunning: boolean;
  isReshareModalOpen: boolean;
  reshareCandidates: ReshareCandidate[];
  /** 再共有が要りそうか（軽い判定。lib/crypto/reshareNotice.ts）。ボタンはこれが true のときだけ出す */
  isReshareNeeded: boolean;
  pressCheckStaleKeys: () => void;
  pressReshareKeysOK: (uids: string[]) => void;
  pressReshareKeysCancel: () => void;
  pressCancelReshareRunning: () => void;
}
export const ProjectsContext = createContext({} as ProjectsContextType);
