import '@/localization/i18n';
import React, { useEffect } from 'react';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { PaperProvider } from 'react-native-paper';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useSession } from '@/stores/sessionStore';
import { usePreferences } from '@/stores/preferencesStore';
// Importing syncService also defines the background sync task at module scope (required by expo-task-manager).
import { startSyncTriggers } from '@/services/sync/syncService';
import { useResolvedTheme } from '@/theme/theme';

SplashScreen.preventAutoHideAsync().catch(() => undefined);

export default function RootLayout() {
  const phase = useSession((s) => s.phase);
  const businessId = useSession((s) => (s.phase === 'ready' ? s.session?.business?.id : undefined));
  const themeMode = usePreferences((s) => s.prefs.theme);
  const language = usePreferences((s) => s.prefs.language);
  const theme = useResolvedTheme(themeMode, language);

  useEffect(() => useSession.getState().start(), []);
  useEffect(() => {
    if (phase !== 'loading') SplashScreen.hide();
    const fallback = setTimeout(() => SplashScreen.hide(), 3000); // never keep the splash forever
    return () => clearTimeout(fallback);
  }, [phase]);
  useEffect(() => { SystemUI.setBackgroundColorAsync(theme.colors.background).catch(() => undefined); }, [theme]);
  // Background + foreground sync for the business the user is working in.
  useEffect(() => (businessId ? startSyncTriggers(businessId) : undefined), [businessId]);

  return (
    <SafeAreaProvider>
      <PaperProvider theme={theme}>
        {/* Every screen opens with the navy brand hero (dashboard style) → light status-bar icons. */}
        <StatusBar style="light" />
        <Stack screenOptions={{ headerShown: false, animation: 'fade', contentStyle: { backgroundColor: theme.colors.background } }}>
          {/* A user can only ever reach the screens their current state allows. */}
          <Stack.Protected guard={phase === 'loading'}>
            <Stack.Screen name="index" />
          </Stack.Protected>
          <Stack.Protected guard={phase === 'firebase_missing'}>
            <Stack.Screen name="firebase-setup" />
          </Stack.Protected>
          <Stack.Protected guard={phase === 'signed_out'}>
            <Stack.Screen name="(auth)" />
          </Stack.Protected>
          <Stack.Protected guard={phase === 'needs_business'}>
            <Stack.Screen name="setup" />
          </Stack.Protected>
          <Stack.Protected guard={phase === 'inactive'}>
            <Stack.Screen name="inactive" />
          </Stack.Protected>
          <Stack.Protected guard={phase === 'ready'}>
            <Stack.Screen name="(main)" />
          </Stack.Protected>
        </Stack>
      </PaperProvider>
    </SafeAreaProvider>
  );
}
