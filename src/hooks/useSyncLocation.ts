import { useCallback, useEffect, useRef } from 'react';
import { decryptProjectData as dec, toDate, uploadCurrentPosition } from '../lib/firebase/firestore';
import { LocationType, MemberLocationType, PositionFS } from '../types';
import { editSettingsAction } from '../modules/settings';
import { shallowEqual, useDispatch, useSelector } from 'react-redux';
import { RootState } from '../store';
import dayjs from '../i18n/dayjs';
import { isLoggedIn } from '../utils/Account';
import { hasOpened } from '../utils/Project';
import { firestore, collection, onSnapshot } from '../lib/firebase/firebase';
import { AlertAsync } from '../components/molecules/AlertAsync';
import { t } from '../i18n/config';

export type UseSyncLocationReturnType = { uploadLocation: (currentLocation: LocationType | null) => void };

// 現在地アップロードの最小間隔
export const POSITION_UPLOAD_INTERVAL_MS = 60 * 1000;

export const useSyncLocation = (projectId: string | undefined): UseSyncLocationReturnType => {
  const dispatch = useDispatch();
  const isSynced = useSelector((state: RootState) => state.settings.isSynced, shallowEqual);
  const user = useSelector((state: RootState) => state.user);
  const syncSubscriber = useRef<(() => void) | undefined>(undefined);
  // 初回は即アップロードさせるため基準値はepochにする
  const lastUploadTime = useRef<dayjs.Dayjs>(dayjs(0));

  const syncCurrentPosition = useCallback(
    (userId: string, projectId_: string) => {
      try {
        const syncSubscriber_ = onSnapshot(
          collection(firestore, `projects/${projectId_}/position`),
          //データがない場合エラーになるのでだめ
          //.where(firestore.FieldPath.documentId(), '!=', userId)
          async (snapshot) => {
            // レコード単位で復号し、失敗したメンバーの位置だけスキップする（全滅させない）
            const results = await Promise.all(
              snapshot.docs.map(async (v): Promise<MemberLocationType | undefined> => {
                try {
                  const { encdata, encryptedAt } = v.data() as PositionFS;
                  const dataString = await dec(toDate(encryptedAt), encdata, v.id, projectId_);
                  if (dataString === undefined) return undefined;
                  return {
                    uid: v.id,
                    icon: dataString.icon,
                    coords: dataString.coords,
                  };
                } catch (e) {
                  console.log('syncCurrentPosition decrypt error:', e);
                  return undefined;
                }
              })
            );
            const positions = results.filter(
              (d): d is MemberLocationType => d !== undefined && d.uid !== userId
            );
            dispatch(editSettingsAction({ memberLocation: positions }));
          },
          (error) => {
            // 権限エラー等でリスナーが停止した場合、無言で同期が止まらないよう通知する
            console.log('syncCurrentPosition listener error:', error);
            dispatch(editSettingsAction({ isSynced: false, memberLocation: [] }));
            // onSnapshotのエラーコールバックは同期関数のためawaitできない。unhandled rejection防止のcatch
            AlertAsync(t('hooks.message.stopSyncPosition')).catch(() => undefined);
          }
        );
        return syncSubscriber_;
      } catch (error) {
        console.log(error);
        return undefined;
      }
    },
    [dispatch]
  );

  const uploadLocation = useCallback(
    async (currentLocation: LocationType | null) => {
      //ログインしてて、プロジェクトに参加していて、シンクで、60秒経ってたら

      if (currentLocation === null) return;
      if (isLoggedIn(user) && hasOpened(projectId)) {
        if (isSynced && dayjs().diff(lastUploadTime.current) >= POSITION_UPLOAD_INTERVAL_MS) {
          //console.log('$$$ upload pos $$$', coords);
          const { isOK, message } = await uploadCurrentPosition(user.uid, projectId!, {
            icon: { photoURL: user.photoURL, initial: user.email![0].toUpperCase() },
            coords: currentLocation,
          });
          if (isOK) {
            lastUploadTime.current = dayjs();
          } else {
            throw new Error(message);
          }
        }
      }
    },
    [isSynced, projectId, user]
  );

  useEffect(() => {
    if (isSynced === true && syncSubscriber.current === undefined) {
      if (isLoggedIn(user) && hasOpened(projectId)) {
        //console.log('sync start');
        syncSubscriber.current = syncCurrentPosition(user.uid, projectId!);
      }
    }
    return () => {
      if (syncSubscriber.current !== undefined) {
        syncSubscriber.current();
        syncSubscriber.current = undefined;
        // console.log('!!!!!!!!!!!!!!', 'sync stop2');
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSynced, projectId, user.uid]);

  return { uploadLocation } as const;
};
