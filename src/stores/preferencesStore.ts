import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, setDoc, getDoc } from 'firebase/firestore';
import { create } from 'zustand';
import i18n from '@/localization/i18n';
import { firestore } from '@/firebase/client';
import { DEFAULT_PREFERENCES, type AppLanguage, type ThemeMode, type UserPreferences } from '@/types/models';

const key = (uid: string) => `prefs:${uid}`;
const cloudRef = (uid: string) => doc(firestore(), 'users', uid, 'private', 'preferences');

interface PreferencesState {
  uid: string | null;
  prefs: UserPreferences;
  /** Loads the preferences of THIS user (local first, then cloud). */
  load(uid: string | null): Promise<void>;
  setTheme(t: ThemeMode): Promise<void>;
  setLanguage(l: AppLanguage): Promise<void>;
}

const apply = (p: UserPreferences) => {
  if (i18n.language !== p.language) i18n.changeLanguage(p.language);
};

/**
 * Per-user preferences: stored under a key that includes the uid, so staff sharing one phone keep
 * their own theme/language. Mirrored to users/{uid}/private/preferences so they follow the user to
 * a new device. Signing out keeps the last look on the login screen; nothing is shared between users.
 */
export const usePreferences = create<PreferencesState>((set, get) => ({
  uid: null,
  prefs: DEFAULT_PREFERENCES,
  async load(uid) {
    if (!uid) {
      set({ uid: null });
      return;
    }
    const raw = await AsyncStorage.getItem(key(uid));
    const local: UserPreferences = raw ? { ...DEFAULT_PREFERENCES, ...JSON.parse(raw) } : DEFAULT_PREFERENCES;
    set({ uid, prefs: local });
    apply(local);
    try {
      const snap = await Promise.race([getDoc(cloudRef(uid)), new Promise<null>((r) => setTimeout(() => r(null), 4000))]);
      if (snap && snap.exists() && get().uid === uid && !raw) {
        const d = snap.data();
        const cloud: UserPreferences = {
          theme: ['system', 'light', 'dark'].includes(d.theme) ? d.theme : local.theme,
          language: d.language === 'hi' ? 'hi' : d.language === 'en' ? 'en' : local.language,
        };
        set({ prefs: cloud });
        apply(cloud);
        await AsyncStorage.setItem(key(uid), JSON.stringify(cloud));
      }
    } catch {
      // offline: local value stays in effect
    }
  },
  async setTheme(theme) {
    const { uid, prefs } = get();
    if (!uid) return;
    const next = { ...prefs, theme };
    set({ prefs: next });
    await AsyncStorage.setItem(key(uid), JSON.stringify(next));
    setDoc(cloudRef(uid), { theme }, { merge: true }).catch(() => undefined);
  },
  async setLanguage(language) {
    const { uid, prefs } = get();
    if (!uid) return;
    const next = { ...prefs, language };
    set({ prefs: next });
    apply(next);
    await AsyncStorage.setItem(key(uid), JSON.stringify(next));
    setDoc(cloudRef(uid), { language }, { merge: true }).catch(() => undefined);
  },
}));
