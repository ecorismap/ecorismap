import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import { ProjectType } from '../types';

export const projectsInitialState: ProjectType[] = [];

const reducers = {
  setProjectsAction: (_state: ProjectType[], action: PayloadAction<ProjectType[]>) => {
    return action.payload;
  },
  addProjectAction: (state: ProjectType[], action: PayloadAction<ProjectType>) => {
    state.push(action.payload);
  },
  updateProjectAction: (state: ProjectType[], action: PayloadAction<ProjectType>) => {
    const index = state.findIndex((project) => project.id === action.payload.id);
    if (index !== -1) {
      state[index] = action.payload;
    }
  },
  // 一覧を先に表示したあと、遅れて届いた設定の更新日時を埋める。値が null のプロジェクトは設定が無い。
  // 一覧に無いプロジェクト（届くまでにログアウト・再取得で消えたもの）は無視する
  setProjectsSettingsEncryptedAtAction: (
    state: ProjectType[],
    action: PayloadAction<Record<string, Date | null>>
  ) => {
    for (const project of state) {
      if (!(project.id in action.payload)) continue;
      project.settingsEncryptedAt = action.payload[project.id] ?? undefined;
    }
  },
  deleteProjectAction: (state: ProjectType[], action: PayloadAction<ProjectType>) => {
    return state.filter((project) => project.id !== action.payload.id);
  },
};

const projectsSlice = createSlice({
  name: 'projects',
  initialState: projectsInitialState,
  reducers,
});

export const {
  setProjectsAction,
  addProjectAction,
  updateProjectAction,
  setProjectsSettingsEncryptedAtAction,
  deleteProjectAction,
} = projectsSlice.actions;
export default projectsSlice.reducer;
