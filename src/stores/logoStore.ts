import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

/** Shop logo: a local image on this phone (no paid storage), printed on invoices. */
interface LogoState { uris: Record<string, string | null>; load(bid: string): Promise<void>; set(bid: string, uri: string | null): Promise<void> }
export const useLogo = create<LogoState>((set, get) => ({
  uris: {},
  async load(bid) {
    if (bid in get().uris) return;
    const uri = await AsyncStorage.getItem(`logo:${bid}`);
    set({ uris: { ...get().uris, [bid]: uri } });
  },
  async set(bid, uri) {
    if (uri) await AsyncStorage.setItem(`logo:${bid}`, uri); else await AsyncStorage.removeItem(`logo:${bid}`);
    set({ uris: { ...get().uris, [bid]: uri } });
  },
}));
