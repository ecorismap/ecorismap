import { httpsCallable } from '../../firebase/firebase';
import { getSecondFactorStatus } from '../../firebase/mfa';
import { loadIdentityPrivateKey, saveIdentityPrivateKey } from '../keyStorage';
import { isKeyConsistentWithLedger, markMigrated } from '../migration';
import {
  depositCurrentUserIdentityKey,
  depositIdentityKeyIfNeeded,
  forgetIdentityKeyDeposit,
  restoreIdentityKeyFromEscrow,
} from '../escrow';

jest.mock('../../../constants/AppConstants', () => ({ FUNC_ENCRYPTION: true, FUNC_IDENTITY_KEY_ESCROW: true }));
jest.mock('../../firebase/firebase', () => ({
  auth: { currentUser: { uid: 'uid1' } },
  functions: {},
  firebaseReady: Promise.resolve(),
  httpsCallable: jest.fn(),
}));
jest.mock('../../firebase/mfa', () => ({ getSecondFactorStatus: jest.fn() }));
jest.mock('../keyStorage', () => ({ loadIdentityPrivateKey: jest.fn(), saveIdentityPrivateKey: jest.fn() }));
jest.mock('../migration', () => ({ isKeyConsistentWithLedger: jest.fn(), markMigrated: jest.fn() }));
jest.mock('../identity', () => ({ extractPublicKeyB64: jest.fn(async (key: string) => `pub-of-${key}`) }));

const mockCallable = httpsCallable as unknown as jest.Mock;
const mockStatus = getSecondFactorStatus as jest.Mock;
const mockLoad = loadIdentityPrivateKey as jest.Mock;
const mockSave = saveIdentityPrivateKey as jest.Mock;
const mockConsistent = isKeyConsistentWithLedger as jest.Mock;
const mockMark = markMigrated as jest.Mock;

const verified = { enrolled: [{ id: 'f1', kind: 'sms', label: '' }], signedInWith: 'phone' };
const passwordOnly = { enrolled: [{ id: 'f1', kind: 'sms', label: '' }], signedInWith: undefined };

/** 関数名ごとの応答を決める。呼ばれた関数名と引数は calls に残る */
const calls: { name: string; data: unknown }[] = [];
const serve = (handlers: Record<string, (data: unknown) => unknown>) => {
  mockCallable.mockImplementation((_functions: unknown, name: string) => async (data: unknown) => {
    calls.push({ name, data });
    const handler = handlers[name];
    if (handler === undefined) throw Object.assign(new Error(name), { code: 'functions/not-found' });
    return { data: handler(data) };
  });
};
const called = (name: string) => calls.filter((c) => c.name === name);

beforeEach(() => {
  jest.clearAllMocks();
  calls.length = 0;
  forgetIdentityKeyDeposit();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  mockStatus.mockResolvedValue(verified);
  mockConsistent.mockResolvedValue(true);
});

describe('restoreIdentityKeyFromEscrow', () => {
  it('二段階認証を通ったログインなら、預かっている鍵を受け取って保存する', async () => {
    serve({ getIdentityKey: () => ({ privateKey: 'KEY', keyVersion: 2 }) });
    expect(await restoreIdentityKeyFromEscrow('uid1')).toBe(true);
    expect(mockSave).toHaveBeenCalledWith('uid1', 'KEY');
    expect(mockMark).toHaveBeenCalledWith('uid1');
  });

  it('パスワードだけのログインでは、サーバーへ聞かずにPINへ回す', async () => {
    mockStatus.mockResolvedValue(passwordOnly);
    serve({ getIdentityKey: () => ({ privateKey: 'KEY' }) });
    expect(await restoreIdentityKeyFromEscrow('uid1')).toBe(false);
    expect(calls).toHaveLength(0);
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('二段階認証を登録していない人は、サーバーへ聞かない', async () => {
    mockStatus.mockResolvedValue({ enrolled: [], signedInWith: undefined });
    serve({});
    expect(await restoreIdentityKeyFromEscrow('uid1')).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('預かっていない（not-found）ときは false で、例外を出さない', async () => {
    serve({});
    expect(await restoreIdentityKeyFromEscrow('uid1')).toBe(false);
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('受け取った鍵が台帳の今の鍵と違えば、保存しない', async () => {
    mockConsistent.mockResolvedValue(false);
    serve({ getIdentityKey: () => ({ privateKey: 'OLD' }) });
    expect(await restoreIdentityKeyFromEscrow('uid1')).toBe(false);
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockMark).not.toHaveBeenCalled();
  });

  it('応答に鍵が無ければ、保存しない', async () => {
    serve({ getIdentityKey: () => ({}) });
    expect(await restoreIdentityKeyFromEscrow('uid1')).toBe(false);
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('二段階認証の状態を読めなくても、例外を出さない', async () => {
    mockStatus.mockRejectedValue(new Error('offline'));
    expect(await restoreIdentityKeyFromEscrow('uid1')).toBe(false);
  });
});

describe('depositIdentityKeyIfNeeded', () => {
  it('まだ預けていなければ、端末の鍵を預ける', async () => {
    mockLoad.mockResolvedValue('KEY');
    serve({ getIdentityKeyStatus: () => ({ escrowed: false, factorsCurrent: false }), registerIdentityKey: () => ({ isOK: true }) });
    await depositIdentityKeyIfNeeded('uid1');
    expect(called('registerIdentityKey')).toEqual([{ name: 'registerIdentityKey', data: { privateKey: 'KEY' } }]);
  });

  it('預かり済みで要素も同じなら、預け直さない', async () => {
    mockLoad.mockResolvedValue('KEY');
    serve({ getIdentityKeyStatus: () => ({ escrowed: true, factorsCurrent: true }) });
    await depositIdentityKeyIfNeeded('uid1');
    expect(called('registerIdentityKey')).toHaveLength(0);
  });

  it('預かり済みでも、要素が変わっていれば預け直す', async () => {
    mockLoad.mockResolvedValue('KEY');
    serve({ getIdentityKeyStatus: () => ({ escrowed: true, factorsCurrent: false }), registerIdentityKey: () => ({ isOK: true }) });
    await depositIdentityKeyIfNeeded('uid1');
    expect(called('registerIdentityKey')).toHaveLength(1);
  });

  it('同じ鍵を確かめたあとは、サーバーへ聞き直さない。force なら聞き直す', async () => {
    mockLoad.mockResolvedValue('KEY');
    serve({ getIdentityKeyStatus: () => ({ escrowed: true, factorsCurrent: true }) });
    await depositIdentityKeyIfNeeded('uid1');
    await depositIdentityKeyIfNeeded('uid1');
    expect(called('getIdentityKeyStatus')).toHaveLength(1);
    await depositIdentityKeyIfNeeded('uid1', { force: true });
    expect(called('getIdentityKeyStatus')).toHaveLength(2);
  });

  it('鍵が変わったら（作り直し）、確かめ直す', async () => {
    serve({ getIdentityKeyStatus: () => ({ escrowed: true, factorsCurrent: true }) });
    mockLoad.mockResolvedValue('KEY');
    await depositIdentityKeyIfNeeded('uid1');
    mockLoad.mockResolvedValue('NEWKEY');
    await depositIdentityKeyIfNeeded('uid1');
    expect(called('getIdentityKeyStatus')).toHaveLength(2);
  });

  it('端末に鍵が無ければ、何もしない', async () => {
    mockLoad.mockResolvedValue(undefined);
    serve({});
    await depositIdentityKeyIfNeeded('uid1');
    expect(calls).toHaveLength(0);
  });

  it('パスワードだけのログインでは預けない（次の機会に確かめ直す）', async () => {
    mockLoad.mockResolvedValue('KEY');
    mockStatus.mockResolvedValue(passwordOnly);
    serve({ getIdentityKeyStatus: () => ({ escrowed: false, factorsCurrent: false }), registerIdentityKey: () => ({ isOK: true }) });
    await depositIdentityKeyIfNeeded('uid1');
    expect(calls).toHaveLength(0);
    mockStatus.mockResolvedValue(verified);
    await depositIdentityKeyIfNeeded('uid1');
    expect(called('registerIdentityKey')).toHaveLength(1);
  });

  it('端末の鍵が台帳の今の鍵と違えば（古い鍵）、預けない', async () => {
    mockLoad.mockResolvedValue('OLD');
    mockConsistent.mockResolvedValue(false);
    serve({ registerIdentityKey: () => ({ isOK: true }) });
    await depositIdentityKeyIfNeeded('uid1');
    expect(calls).toHaveLength(0);
  });

  it('サーバーが失敗しても例外を出さず、次の機会にやり直す', async () => {
    mockLoad.mockResolvedValue('KEY');
    serve({});
    await expect(depositIdentityKeyIfNeeded('uid1')).resolves.toBeUndefined();
    serve({ getIdentityKeyStatus: () => ({ escrowed: false }), registerIdentityKey: () => ({ isOK: true }) });
    await depositIdentityKeyIfNeeded('uid1');
    expect(called('registerIdentityKey')).toHaveLength(1);
  });

  it('続けて呼んでも1つずつ行う（古い要素の一覧での預け入れが後から上書きしない）', async () => {
    mockLoad.mockResolvedValue('KEY');
    const order: string[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let first = true;
    mockCallable.mockImplementation((_functions: unknown, name: string) => async () => {
      if (name === 'registerIdentityKey') {
        const mine = first ? 'first' : 'second';
        first = false;
        order.push(`${mine}:start`);
        if (mine === 'first') await gate;
        order.push(`${mine}:end`);
        return { data: { isOK: true } };
      }
      return { data: { escrowed: false, factorsCurrent: false } };
    });
    const a = depositIdentityKeyIfNeeded('uid1', { force: true });
    const b = depositIdentityKeyIfNeeded('uid1', { force: true });
    await new Promise((resolve) => setTimeout(resolve, 10));
    release();
    await Promise.all([a, b]);
    expect(order).toEqual(['first:start', 'first:end', 'second:start', 'second:end']);
  });

  it('depositCurrentUserIdentityKey は、ログイン中の利用者の鍵を預ける', async () => {
    mockLoad.mockResolvedValue('KEY');
    serve({ getIdentityKeyStatus: () => ({ escrowed: false }), registerIdentityKey: () => ({ isOK: true }) });
    await depositCurrentUserIdentityKey({ force: true });
    expect(mockLoad).toHaveBeenCalledWith('uid1');
    expect(called('registerIdentityKey')).toHaveLength(1);
  });
});
