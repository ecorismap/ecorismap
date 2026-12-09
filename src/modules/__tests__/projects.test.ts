import reducer, {
  addProjectAction,
  deleteProjectAction,
  setProjectsAction,
  setProjectsSettingsEncryptedAtAction,
  updateProjectAction,
} from '../projects';
import { ProjectType } from '../../types';

describe('modules/project', () => {
  const state: ProjectType[] = [
    {
      id: '0',
      name: 'test0 project',
      ownerUid: '0123',
      adminsUid: ['0123'],
      members: [{ uid: '0123', email: 'abc@test.com', verified: 'OK', role: 'OWNER' }],
      membersUid: ['0123'],
      abstract: 'this is test0 project',
      storage: { count: 0 },
    },
  ];
  test('should set the project to state', () => {
    const projects: ProjectType[] = [
      {
        id: '1',
        name: 'test1 project',
        ownerUid: '4567',
        adminsUid: ['4567'],
        membersUid: ['4567'],
        members: [{ uid: '4567', email: 'def@test.com', verified: 'OK', role: 'OWNER' }],
        abstract: 'this is test1 project',
        storage: { count: 0 },
      },
    ];

    const action = setProjectsAction(projects);
    expect(reducer(state, action)).toEqual(projects);
  });
  test('should added the project to state', () => {
    const project: ProjectType = {
      id: '1',
      name: 'test1 project',
      ownerUid: '4567',
      adminsUid: ['4567'],
      membersUid: ['4567'],
      members: [{ uid: '4567', email: 'def@test.com', verified: 'OK', role: 'OWNER' }],
      abstract: 'this is test1 project',
      storage: { count: 0 },
    };
    const action = addProjectAction(project);
    expect(reducer(state, action)).toEqual([...state, project]);
  });

  test('should update the project at state.', () => {
    const project: ProjectType = {
      id: '0',
      name: 'test0 project',
      ownerUid: '0123',
      adminsUid: ['0123'],
      members: [{ uid: '0123', email: 'abc@test.com', verified: 'OK', role: 'OWNER' }],
      membersUid: ['0123'],
      abstract: 'this is test0 project',
      storage: { count: 0 },
    };
    const action = updateProjectAction(project);
    expect(reducer(state, action)).toEqual([project]);
  });
  test('should delete the project from state.', () => {
    const project: ProjectType = {
      id: '0',
      name: 'test0 project',
      ownerUid: '0123',
      adminsUid: ['0123'],
      members: [{ uid: '0123', email: 'abc@test.com', verified: 'OK', role: 'OWNER' }],
      membersUid: ['0123'],
      abstract: 'this is test0 project',
      storage: { count: 0 },
    };
    const action = deleteProjectAction(project);
    expect(reducer(state, action)).toEqual([]);
  });
  test('should fill settingsEncryptedAt only for the projects in the payload', () => {
    const shown = new Date('2026-01-01T00:00:00Z');
    const latest = new Date('2026-12-01T00:00:00Z');
    const before: ProjectType[] = [
      { ...state[0], id: 'a', settingsEncryptedAt: shown },
      { ...state[0], id: 'b', settingsEncryptedAt: shown },
      { ...state[0], id: 'c', settingsEncryptedAt: shown },
    ];

    // a: 新しい日時、b: 設定が無い（null）、c: 読めなかった（入っていない）、z: 一覧に無い
    const after = reducer(before, setProjectsSettingsEncryptedAtAction({ a: latest, b: null, z: latest }));

    expect(after.map((p) => [p.id, p.settingsEncryptedAt])).toEqual([
      ['a', latest],
      ['b', undefined],
      ['c', shown],
    ]);
  });
});
