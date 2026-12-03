import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';
import { FUNC_ENCRYPTION } from '../../constants/AppConstants';

/**
 * 以前の版（E3Kit）が端末に残した鍵の掃除。
 * 0.7.0 までは識別鍵とグループ鍵を E3Kit の保管領域（Keychain の単一 service と、AsyncStorage の
 * グループチケット）にも置いていた。今の版はそこを読まないが、ログアウトや鍵の作り直しのあとに
 * 古い秘密鍵が端末へ残り続けないよう、消すことだけは続ける。
 * 注: service は端末内の全アカウント共有なので、同じ端末の別アカウントの古い鍵も消える（今の版は使わない）。
 */
export const purgeLegacyLocalKeys = async (): Promise<void> => {
  if (!FUNC_ENCRYPTION) return;
  try {
    await Keychain.resetGenericPassword({ service: 'com.virgilsecurity.keys' });
  } catch (e) {
    console.log('[purgeLegacyLocalKeys] keychain error', e);
  }
  try {
    const keys = await AsyncStorage.getAllKeys();
    const groupKeys = keys.filter((k) => k.includes('.virgil-group-storage'));
    if (groupKeys.length > 0) await AsyncStorage.multiRemove(groupKeys);
  } catch (e) {
    console.log('[purgeLegacyLocalKeys] group storage error', e);
  }
};
