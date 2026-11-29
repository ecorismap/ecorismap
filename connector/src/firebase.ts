import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';
import {
  AUTH_EMULATOR_PORT,
  EMULATOR_HOST,
  FIRESTORE_EMULATOR_PORT,
  PROJECT_ID,
  assertEmulatorOnly,
  type Credentials,
} from './config.js';

export type Session = { firestore: Firestore; uid: string; privateKey: string };

/**
 * エミュレータへ接続してログインする。Firestoreへは利用者本人の権限（Security Rules）で読む。
 * Admin SDK は使わない（Rulesを通さずに読めてしまうため）。
 */
export const signIn = async (credentials: Credentials): Promise<Session> => {
  assertEmulatorOnly();
  const app = initializeApp({ projectId: PROJECT_ID, apiKey: 'emulator-only' });
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${EMULATOR_HOST}:${AUTH_EMULATOR_PORT}`, { disableWarnings: true });
  const firestore = getFirestore(app);
  connectFirestoreEmulator(firestore, EMULATOR_HOST, FIRESTORE_EMULATOR_PORT);

  const { user } = await signInWithEmailAndPassword(auth, credentials.email, credentials.password);
  if (!user.emailVerified) throw new Error('メールアドレスが未確認のアカウントです');
  return { firestore, uid: user.uid, privateKey: credentials.privateKey };
};
