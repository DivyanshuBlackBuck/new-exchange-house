import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { authService } from '@/firebase/authService';
import { businessService, type SessionSnapshot } from '@/firebase/businessService';
import { isFirebaseConfigured } from '@/firebase/client';
import { type AuthUser, type Session, sessionRole } from '@/types/models';
import { usePreferences } from './preferencesStore';

export type AppPhase = 'loading' | 'firebase_missing' | 'signed_out' | 'needs_business' | 'inactive' | 'ready';

interface SessionState {
  phase: AppPhase;
  session: Session | null;
  start(): () => void;
}

const cacheKey = (uid: string) => `session:${uid}`;
export const LAST_SESSION_KEY = 'session:last';

function phaseOf(s: Session): AppPhase {
  if (!s.business) return 'needs_business';
  if (!s.member) return 'loading';
  return s.member.active ? 'ready' : 'inactive';
}

/**
 * Single shared view of "who is signed in, which business, which role". The last known session is
 * cached per user so the app opens straight to the dashboard offline; Firestore listeners then
 * keep it current (and revoke access immediately if the owner deactivates the member).
 */
export const useSession = create<SessionState>((set) => ({
  phase: 'loading',
  session: null,
  start() {
    if (!isFirebaseConfigured()) {
      set({ phase: 'firebase_missing' });
      return () => undefined;
    }
    let stopSession: (() => void) | null = null;
    const stopAuth = authService.onChange(async (user: AuthUser | null) => {
      stopSession?.();
      stopSession = null;
      if (!user) {
        await usePreferences.getState().load(null);
        set({ phase: 'signed_out', session: null });
        return;
      }
      usePreferences.getState().load(user.uid);
      const cached = await AsyncStorage.getItem(cacheKey(user.uid));
      if (cached) {
        const snap = JSON.parse(cached) as SessionSnapshot;
        const s: Session = { user, ...snap };
        set({ session: s, phase: phaseOf(s) });
      }
      stopSession = businessService.observeSession(user, async (snap) => {
        const s: Session = { user, ...snap };
        set({ session: s, phase: phaseOf(s) });
        await AsyncStorage.setItem(cacheKey(user.uid), JSON.stringify(snap));
        if (s.business && sessionRole(s)) {
          await AsyncStorage.setItem(LAST_SESSION_KEY, JSON.stringify({ uid: user.uid, businessId: s.business.id }));
        }
      });
    });
    return () => {
      stopSession?.();
      stopAuth();
    };
  },
}));

export const useRole = () => useSession((s) => sessionRole(s.session));

/** Removes the cached session for a user (sign-out). */
export async function clearCachedSession(uid: string) {
  await AsyncStorage.multiRemove([cacheKey(uid), LAST_SESSION_KEY]);
}
