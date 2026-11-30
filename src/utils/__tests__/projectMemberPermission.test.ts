import { memberRowPermission } from '../projectMemberPermission';

const base = {
  isOwner: false,
  isOwnerAdmin: false,
  isNew: false,
  isProjectOpen: false,
  isDek: true,
  userUid: 'me',
  memberRole: 'MEMBER' as const,
  memberUid: 'other' as string | undefined,
  isAdded: false,
};
const owner = { ...base, isOwner: true, isOwnerAdmin: true };
const admin = { ...base, isOwnerAdmin: true };

describe('memberRowPermission', () => {
  describe('オーナー（従来どおり）', () => {
    it('既存メンバーを直せて、外せる', () => {
      expect(memberRowPermission(owner)).toEqual({ canEdit: true, canRemove: true });
    });
    it('プロジェクトを開いている間は直せず、外せない', () => {
      expect(memberRowPermission({ ...owner, isProjectOpen: true })).toEqual({ canEdit: false, canRemove: false });
    });
    it('オーナーの行は外せない', () => {
      expect(memberRowPermission({ ...owner, memberRole: 'OWNER', memberUid: 'me' }).canRemove).toBe(false);
    });
    it('旧方式のプロジェクトでも外せる', () => {
      expect(memberRowPermission({ ...owner, isDek: false }).canRemove).toBe(true);
    });
  });

  describe('管理者', () => {
    it('新方式のプロジェクトでは、既存の一般メンバーを外せる（アドレスは直せない）', () => {
      expect(memberRowPermission(admin)).toEqual({ canEdit: false, canRemove: true });
    });
    it('ほかの管理者も外せる（乗っ取られたのが管理者だった場合に備える）', () => {
      expect(memberRowPermission({ ...admin, memberRole: 'ADMIN' }).canRemove).toBe(true);
    });
    it('まだ登録されていない保留メンバー（uidなし）も外せる', () => {
      expect(memberRowPermission({ ...admin, memberUid: undefined }).canRemove).toBe(true);
    });
    it('オーナーは外せない', () => {
      expect(memberRowPermission({ ...admin, memberRole: 'OWNER', memberUid: 'owner' }).canRemove).toBe(false);
    });
    it('自分は外せない（保存の途中で権限を失い、鍵の後始末ができなくなる）', () => {
      expect(memberRowPermission({ ...admin, memberRole: 'ADMIN', memberUid: 'me' }).canRemove).toBe(false);
    });
    it('旧方式のプロジェクトでは外せない', () => {
      expect(memberRowPermission({ ...admin, isDek: false }).canRemove).toBe(false);
    });
    it('プロジェクトを開いている間は外せない', () => {
      expect(memberRowPermission({ ...admin, isProjectOpen: true }).canRemove).toBe(false);
    });
    it('この編集で追加したばかりの行は、開いている間でも直せて消せる（A-L17）', () => {
      expect(memberRowPermission({ ...admin, isProjectOpen: true, isAdded: true })).toEqual({
        canEdit: true,
        canRemove: true,
      });
    });
  });

  describe('一般メンバー', () => {
    it('直せず、外せない', () => {
      expect(memberRowPermission(base)).toEqual({ canEdit: false, canRemove: false });
    });
  });

  describe('新規作成', () => {
    it('作成者は追加した行を直せて、外せる', () => {
      expect(memberRowPermission({ ...owner, isNew: true, isDek: false })).toEqual({ canEdit: true, canRemove: true });
    });
  });
});
