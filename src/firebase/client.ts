import Constants from 'expo-constants';
import { type FirebaseApp, getApps, initializeApp } from 'firebase/app';
import { type Auth, getAuth, getReactNativePersistence, initializeAuth } from 'firebase/auth';
import { type Firestore, initializeFirestore, memoryLocalCache } from 'firebase/firestore';
import AsyncStorage from '@react-native-async-storage/async-storage';

interface FirebaseSettings { apiKey: string; appId: string; projectId: string; messagingSenderId: string; authDomain: string }

/** Config generated from google-services.json at build time (see app.config.ts). Null if missing. */
export function firebaseSettings(): FirebaseSettings | null {
  const cfg = (Constants.expoConfig?.extra as { firebase?: FirebaseSettings | null } | undefined)?.firebase;
  return cfg?.apiKey && cfg.projectId && cfg.appId ? cfg : null;
}
export const isFirebaseConfigured = () => firebaseSettings() !== null;

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;

function init() {
  if (app) return;
  const settings = firebaseSettings();
  if (!settings) throw new Error('firebase_not_configured');
  app = getApps()[0] ?? initializeApp(settings);
  try {
    // Keeps the user signed in across restarts (and offline).
    auth = initializeAuth(app, { persistence: getReactNativePersistence(AsyncStorage) });
  } catch {
    auth = getAuth(app); // already initialised (fast refresh)
  }
  // Business data lives in SQLite; Firestore only needs a small in-memory cache. Long polling is
  // the reliable transport for React Native.
  db = initializeFirestore(app, { localCache: memoryLocalCache(), experimentalForceLongPolling: true });
}

export function firebaseAuth(): Auth {
  init();
  return auth!;
}
export function firestore(): Firestore {
  init();
  return db!;
}
