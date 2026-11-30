import { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { RootState } from '../../store';
import { auth } from '../../lib/firebase/firebase';
import { findLocalKeyMatchingLedger } from '../../lib/crypto/migration';
import {
  CONNECTOR_HANDOFF_TTL_MS,
  ConnectorHandoffRequest,
  parseConnectorHandoffRequest,
  sendConnectorHandoff,
  stripConnectorHandoffParams,
} from '../../lib/connector/handoffRequest';
import { isClaudeConnectorAllowed } from '../../lib/connector/permission';
import { AlertAsync, ConfirmAsync } from '../molecules/AlertAsync';
import { t } from '../../i18n/config';

// ログイン直後は、暗号化キーの復元（PIN入力）が済むまでキーが無い。その間は少しずつ確かめて待つ
const KEY_POLL_MS = 2000;

type PendingRequest = ConnectorHandoffRequest & { receivedAt: number };

/**
 * Claudeコネクタの接続ページ（設計書3章）。
 * URLに依頼（?connector=1&port=…&state=…）が付いて開かれたら、ログインと暗号化キーがそろうのを待って確認を出し、
 * 利用者が「接続する」を押したときだけ、このページを開いた元（コネクタの起点ページ）へログイン情報と暗号化キーを渡す。
 * アカウント設定で「Claudeデスクトップからの接続」を許可していなければ、確認は出さずに案内だけ出す。
 */
export const ConnectorHandoff = () => {
  const uid = useSelector((state: RootState) => state.user.uid);
  const [request, setRequest] = useState<PendingRequest | undefined>(undefined);
  const busy = useRef(false);

  useEffect(() => {
    const parsed = parseConnectorHandoffRequest(window.location.search);
    if (!parsed) return;
    setRequest({ ...parsed, receivedAt: Date.now() });
    // 再読み込みやURLの共有で同じ依頼を繰り返さないよう、アドレス欄から消す
    const { pathname, hash } = window.location;
    window.history.replaceState(window.history.state, '', `${pathname}${stripConnectorHandoffParams(window.location.search)}${hash}`);
  }, []);

  useEffect(() => {
    if (!request || !uid) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = () => {
      if (!cancelled) setRequest(undefined);
    };

    const attempt = async () => {
      if (cancelled || busy.current) return;
      if (Date.now() - request.receivedAt > CONNECTOR_HANDOFF_TTL_MS) {
        finish();
        await AlertAsync(t('Connector.expired'));
        return;
      }
      const user = auth?.currentUser;
      if (user && user.uid === uid && !isClaudeConnectorAllowed(uid)) {
        // アカウント設定で許可していない。確認は出さず、許可のしかたを案内して終える
        finish();
        await AlertAsync(t('Connector.notAllowed'));
        return;
      }
      const key = user && user.uid === uid ? await findLocalKeyMatchingLedger(uid).catch(() => undefined) : undefined;
      if (!user || user.uid !== uid || !key) {
        // まだログインの途中か、暗号化キーの復元待ち
        timer = setTimeout(attempt, KEY_POLL_MS);
        return;
      }
      // Web版の firebase/auth の User はリフレッシュトークンを持つ（型はネイティブ版の宣言に合わせてあるので読み替える）
      const refreshToken = (user as unknown as { refreshToken?: unknown }).refreshToken;
      if (typeof refreshToken !== 'string' || refreshToken === '') {
        finish();
        await AlertAsync(t('Connector.rejected'));
        return;
      }
      busy.current = true;
      try {
        const email = user.email ?? '';
        const confirmed = await ConfirmAsync(t('Connector.confirm', { email }), {
          true: t('Connector.connect'),
          false: t('common.cancel'),
        });
        if (cancelled) return;
        finish();
        if (!confirmed) {
          await AlertAsync(t('Connector.cancelled'));
          return;
        }
        const result = await sendConnectorHandoff(request, {
          state: request.state,
          uid,
          email,
          refreshToken,
          privateKey: key.privateKey,
          keyVersion: key.keyVersion,
        });
        if (result.ok) {
          await AlertAsync(t('Connector.connected'));
        } else if (result.reason === 'noOpener') {
          await AlertAsync(t('Connector.noOpener'));
        } else if (result.reason === 'unreachable') {
          await AlertAsync(t('Connector.unreachable'));
        } else {
          await AlertAsync(`${t('Connector.rejected')}${result.message ? `\n${result.message}` : ''}`);
        }
      } finally {
        busy.current = false;
      }
    };

    attempt();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [request, uid]);

  return null;
};
