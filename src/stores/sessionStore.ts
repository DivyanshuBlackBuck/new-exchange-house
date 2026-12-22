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
const HOME_KEY = 'home:business';

/**
 * The single business this app runs (New Exchange House). Read from the server once per sign-in;
 * offline, the last known value is used. undefined = unknown (offline and never seen).
 */
let homeMemo: { value: string | null } | null = null;
async function homeBusinessId(force = false): Promise<string | null | undefined> {
  if (homeMemo && !force) return homeMemo.value;
  try {
    const h = await businessService.homeBusiness();
    if (h) await AsyncStorage.setItem(HOME_KEY, h.businessId);
    homeMemo = { value: h?.businessId ?? null };
    return homeMemo.value;
  } catch {
    return (await AsyncStorage.getItem(HOME_KEY)) ?? undefined;
  }
}

/**
 * Keeps every user inside the one business (New Exchange House, named by app/business, which only
 * the administrator provisioning script writes). The role always comes from the user's membership
 * document on the server — never from anything the client claims. Returns the snapshot to show, or null when the profile
 * is being switched (the listener fires again with the new business).
 */
async function toHomeBusiness(user: AuthUser, snap: SessionSnapshot): Promise<SessionSnapshot | null> {
  let home = await homeBusinessId();
  if (home === null && snap.business) home = await homeBusinessId(true); // may have just been set up
  if (home && snap.business && snap.business.id !== home) {
    if (await businessService.isActiveMember(home, user.uid)) {
      const r = await businessService.setActiveBusiness(user, home);
      if (r.ok) return null;
    }
    // Not part of New Exchange House: the person can only ask the owner for access.
    return { ...snap, business: null, member: null };
  }
  // Not provisioned yet: nobody gets into any business (not even an old or test one).
  if (home === null) return { ...snap, business: null, member: null };
  return snap;
}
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
      // Old accounts (from before name login) get their name entry; never blocks the session.
      authService.ensureLoginName().catch(() => undefined);
      usePreferences.getState().load(user.uid);
      const cached = await AsyncStorage.getItem(cacheKey(user.uid));
      const knownHome = await AsyncStorage.getItem(HOME_KEY);
      // The cached session was verified by the server earlier; it lets the app open offline. A cache
      // for some other business is never used.
      if (cached && (!knownHome || (JSON.parse(cached) as SessionSnapshot).business?.id === knownHome)) {
        const snap = JSON.parse(cached) as SessionSnapshot;
        const s: Session = { user, ...snap };
        set({ session: s, phase: phaseOf(s) });
      }
      homeMemo = null;
      stopSession = businessService.observeSession(user, async (raw) => {
        const snap = await toHomeBusiness(user, raw);
        if (!snap) return;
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
