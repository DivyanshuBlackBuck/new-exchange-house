import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import type { Division } from '@/features/accounting/ledger';

/**
 * The division switcher: Combined (whole business), New furniture or Old furniture. Remembered per
 * user across app restarts. Staff limited to one division always see only that division.
 */
export type DivisionView = 'ALL' | Division;
interface DivisionState {
  uid: string | null;
  view: DivisionView;
  load(uid: string, allowed: Division[]): Promise<void>;
  set(view: DivisionView): void;
}
const key = (uid: string) => `division:${uid}`;

/** Views a user may pick from their allowed divisions (Combined needs both). */
export const viewsFor = (allowed: Division[]): DivisionView[] =>
  allowed.length > 1 ? ['ALL', 'NEW', 'OLD'] : allowed.length === 1 ? [allowed[0]] : [];

export const useDivision = create<DivisionState>((set, get) => ({
  uid: null,
  view: 'ALL',
  async load(uid, allowed) {
    const views = viewsFor(allowed);
    const saved = (await AsyncStorage.getItem(key(uid))) as DivisionView | null;
    set({ uid, view: saved && views.includes(saved) ? saved : views[0] ?? 'ALL' });
  },
  set(view) {
    const { uid } = get();
    set({ view });
    if (uid) AsyncStorage.setItem(key(uid), view).catch(() => undefined);
  },
}));

/** Division for transactions from the current view: null in Combined (the form asks). */
export const txDivisionOf = (view: DivisionView): Division | null => (view === 'ALL' ? null : view);
/** Division filter for queries: null = combined. */
export const filterOf = (view: DivisionView): Division | null => (view === 'ALL' ? null : view);
