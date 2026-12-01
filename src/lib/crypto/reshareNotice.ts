import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchPublicKeyFromLedger } from '../firebase/publicKeys';
import { ProjectType } from '../../types';

/**
 * 「暗号化キーの再共有」ボタンを、必要そうなときだけ出すための軽い判定。
 *
 * 正確な判定（findStaleMemberKeys）は、管理している全プロジェクトの keys を読むので重い
 *（プロジェクト数×メンバー数の読み取り）。一覧を開くたびには走らせられないので、
 * 「管理しているプロジェクトのメンバーの中に、前回の確認より後に鍵を作り直した人がいるか」だけを
 * 公開鍵台帳（メンバー1人につき1件）で確かめる。いればボタンを出し、押したときに正確な判定をする。
 *
 * 出しすぎる側に倒す（確かめられないとき・この端末でまだ確認していないときは出す）。
 * 出さないのは「確認済みで、その後に鍵を作り直した人がいない」と分かったときだけ。
 */

const CHECKED_AT_PREFIX = 'reshareCheckedAt:';
// 確認した時刻は端末の時計、鍵を作り直した時刻はサーバーの時計。端末の時計が進んでいても見落とさないよう、
// 確認した時刻を少し前へずらして記録する（ずらした分は、すでに済んだ人でボタンが1回余計に出るだけ）
const CLOCK_SKEW_MARGIN_MS = 5 * 60 * 1000;
const CONCURRENCY = 8;

/** この端末で最後に「再共有が要る人はいない」と確かめた時刻（ミリ秒）。未確認なら undefined */
export const getReshareCheckedAt = async (uid: string): Promise<number | undefined> => {
  try {
    const value = await AsyncStorage.getItem(`${CHECKED_AT_PREFIX}${uid}`);
    if (value === null) return undefined;
    const at = Number(value);
    return Number.isFinite(at) ? at : undefined;
  } catch (e) {
    console.log('[getReshareCheckedAt] error', e);
    return undefined;
  }
};

/** 正確な判定で「要る人はいない」と分かった（または全員へ再共有し終えた）ことを記録する。at は判定を始めた時刻 */
export const markReshareChecked = async (uid: string, at: number): Promise<void> => {
  try {
    await AsyncStorage.setItem(`${CHECKED_AT_PREFIX}${uid}`, String(at - CLOCK_SKEW_MARGIN_MS));
  } catch (e) {
    console.log('[markReshareChecked] error', e);
  }
};

/** 自分が管理者（オーナー含む）の新方式プロジェクトのメンバー（自分以外・重複なし） */
export const managedMemberUids = (
  projects: Pick<ProjectType, 'ownerUid' | 'adminsUid' | 'membersUid' | 'cryptoScheme'>[],
  myUid: string
): string[] => {
  const uids = new Set<string>();
  projects.forEach((p) => {
    if (p.cryptoScheme !== 'dek') return;
    if (p.ownerUid !== myUid && !(p.adminsUid ?? []).includes(myUid)) return;
    (p.membersUid ?? []).forEach((uid) => uid !== myUid && uids.add(uid));
  });
  return [...uids].sort();
};

/**
 * 再共有が要りそうか。
 * 鍵を作り直すと台帳の世代（keyVersion）が2以上になり、その世代の作成時刻が入る。
 * 新しく登録しただけの人（世代1）は、追加したときに今の鍵で配っているので数えない。
 */
export const isReshareLikelyNeeded = async (memberUids: string[], myUid: string): Promise<boolean> => {
  if (memberUids.length === 0) return false;
  const since = await getReshareCheckedAt(myUid);
  if (since === undefined) return true;
  let found = false;
  let next = 0;
  const worker = async () => {
    while (!found && next < memberUids.length) {
      const uid = memberUids[next++];
      try {
        const ledger = await fetchPublicKeyFromLedger(uid);
        if (ledger === undefined || ledger.keyVersion <= 1) continue;
        const createdAt = ledger.createdAt.seconds * 1000 + Math.floor(ledger.createdAt.nanoseconds / 1000000);
        if (createdAt > since) found = true;
      } catch (e) {
        // 確かめられないときは出す側に倒す
        console.log('[isReshareLikelyNeeded] ledger error', e);
        found = true;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, memberUids.length) }, worker));
  return found;
};
