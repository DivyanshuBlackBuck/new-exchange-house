import type { ConfigContext, ExpoConfig } from 'expo/config';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Firebase settings are read from ./google-services.json (downloaded from Firebase Console, see
 * FIREBASE_SETUP.md) and passed to the app through `extra.firebase`. Without that file the app still
 * builds and shows a "Firebase setup needed" screen. The file is git-ignored.
 */
function readFirebaseConfig() {
  const file = join(__dirname, 'google-services.json');
  if (!existsSync(file)) return null;
  const json = JSON.parse(readFileSync(file, 'utf8'));
  const client =
    json.client?.find((c: any) => c.client_info?.android_client_info?.package_name === 'com.newexchangehouse') ??
    json.client?.[0];
  const projectId: string = json.project_info?.project_id;
  return {
    apiKey: client?.api_key?.[0]?.current_key as string,
    appId: client?.client_info?.mobilesdk_app_id as string,
    projectId,
    messagingSenderId: json.project_info?.project_number as string,
    authDomain: `${projectId}.firebaseapp.com`,
  };
}

const DEMO_FIREBASE = {
  apiKey: 'demo-api-key', appId: '1:000000000000:android:demo', projectId: 'demo-neh',
  messagingSenderId: '000000000000', authDomain: 'demo-neh.firebaseapp.com',
};

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'New Exchange House',
  slug: 'new-exchange-house',
  scheme: 'newexchangehouse',
  version: '1.0.0',
  orientation: 'default',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  android: {
    package: 'com.newexchangehouse',
    versionCode: 3,
    adaptiveIcon: {
      backgroundColor: '#173B70',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    // Financial data must not be copied silently by Android cloud backup; use the app's own backup (Phase 9).
    allowBackup: false,
    predictiveBackGestureEnabled: false,
  },
  plugins: [
    // Keep rules so the shrunk (R8) release APK does not crash on start — see the plugin file.
    './plugins/withReleaseKeepRules',
    'expo-router',
    'expo-sqlite',
    'expo-background-task',
    'expo-sharing',
    'expo-document-picker',
    // Local reminders only (no push server). Small icon tinted with the brand colour.
    ['expo-notifications', { color: '#173B70' }],
    [
      'expo-image-picker',
      {
        photosPermission: 'Allow New Exchange House to pick product photos, receipts and your shop logo.',
        cameraPermission: 'Allow New Exchange House to take product and receipt photos.',
        microphonePermission: false,
      },
    ],
    ['expo-localization', { supportedLocales: { android: ['en', 'hi'] } }],
    [
      'expo-splash-screen',
      {
        backgroundColor: '#F6F8FC',
        image: './assets/splash-icon.png',
        imageWidth: 160,
        dark: { backgroundColor: '#091525', image: './assets/splash-icon.png' },
      },
    ],
  ],
  extra: {
    // NEH_FIREBASE_DEMO=1 (development only) uses an obviously fake "demo-neh" project so the sign-in
    // screens can be previewed without a Firebase project. Every Firebase call fails in this mode.
    firebase: readFirebaseConfig() ?? (process.env.NEH_FIREBASE_DEMO === '1' ? DEMO_FIREBASE : null),
  },
});
