import {
  type DocumentSnapshot, Timestamp, collection, doc, getDoc, getDocFromServer, onSnapshot, serverTimestamp, setDoc, updateDoc, writeBatch,
} from 'firebase/firestore';
import { firestore } from './client';
import { toAppError } from './errors';
import {
  type AuthUser, FURNITURE_MODES, type FurnitureMode, parseDivisions, type Business, type Member, type Result, type UserProfile, fail, ok,
} from '@/types/models';
import { isRole, type Role } from '@/types/roles';
import type { Division } from '@/features/accounting/ledger';

const db = () => firestore();
const userRef = (uid: string) => doc(db(), 'users', uid);
const businessRef = (bid: string) => doc(db(), 'businesses', bid);
const memberRef = (bid: string, uid: string) => doc(db(), 'businesses', bid, 'members', uid);
/** The single business this app runs (see firestore.rules → app/business). */
const homeRef = () => doc(db(), 'app', 'business');
export interface HomeBusiness { businessId: string; name: string }

/**
 * Offline with an empty cache Firestore can report "document missing" from cache; treating that as
 * real would send a signed-in user to business setup, so cache-only "missing" results are ignored.
 */
const authoritative = (s: DocumentSnapshot) => s.exists() || !s.metadata.fromCache;

const toProfile = (s: DocumentSnapshot, user: AuthUser): UserProfile | null => {
  if (!s.exists()) return null;
  const d = s.data();
  return {
    uid: user.uid, email: d.email ?? user.email, displayName: d.displayName ?? user.displayName ?? '', phone: typeof d.phone === 'string' ? d.phone : '',
    activeBusinessId: d.activeBusinessId ?? null,
  };
};
const toBusiness = (s: DocumentSnapshot): Business | null => {
  if (!s.exists()) return null;
  const d = s.data();
  return {
    id: s.id, name: d.name ?? '', ownerUid: d.ownerUid ?? '', address: d.address ?? '', phone: d.phone ?? '', email: d.email ?? '',
    gstin: d.gstin ?? '', currency: 'INR', invoicePrefix: d.invoicePrefix ?? 'NEH', lowStockThreshold: Number(d.lowStockThreshold ?? 2),
    defaultTaxBps: Number.isInteger(d.defaultTaxBps) ? d.defaultTaxBps : 0, invoiceNote: d.invoiceNote ?? '', upiId: d.upiId ?? '',
    furnitureMode: FURNITURE_MODES.includes(d.furnitureMode) ? d.furnitureMode : 'ALL',
  };
};
const toMember = (s: DocumentSnapshot, bid: string): Member | null => {
  if (!s.exists()) return null;
  const d = s.data();
  if (!isRole(d.role)) return null;
  return {
    uid: s.id, businessId: bid, role: d.role, displayName: d.displayName ?? '', email: d.email ?? '', active: d.active === true,
    joinedAtMillis: d.joinedAt instanceof Timestamp ? d.joinedAt.toMillis() : null,
    divisions: parseDivisions(d.divisions, d.role),
  };
};
export interface SessionSnapshot { profile: UserProfile | null; business: Business | null; member: Member | null }

/**
 * Business setup & membership. These operations are online-only on purpose: they create the
 * documents firestore.rules uses to decide access, and the rules verify each write atomically.
 */
export const businessService = {
  /** Live profile → active business → own membership. Returns an unsubscribe function. */
  observeSession(user: AuthUser, cb: (s: SessionSnapshot) => void, onError?: () => void): () => void {
    let inner: (() => void)[] = [];
    const stopInner = () => { inner.forEach((u) => u()); inner = []; };
    const outer = onSnapshot(userRef(user.uid), { includeMetadataChanges: false }, (us) => {
      if (!authoritative(us)) return;
      const profile = toProfile(us, user);
      stopInner();
      const bid = profile?.activeBusinessId;
      if (!bid) { cb({ profile, business: null, member: null }); return; }
      let business: Business | null | undefined;
      let member: Member | null | undefined;
      const emit = () => { if (business !== undefined && member !== undefined) cb({ profile, business, member }); };
      inner.push(onSnapshot(businessRef(bid), (bs) => { if (!authoritative(bs)) return; business = toBusiness(bs); emit(); }, () => { business = null; emit(); }));
      inner.push(onSnapshot(memberRef(bid, user.uid), (ms) => { if (!authoritative(ms)) return; member = toMember(ms, bid); emit(); }, () => { member = null; emit(); }));
    }, () => onError?.());
    return () => { stopInner(); outer(); };
  },

  /**
   * Which business this app runs, from the server (null = not set up yet). Throws when offline so
   * callers can fall back to the last known value.
   */
  async homeBusiness(): Promise<HomeBusiness | null> {
    const s = await getDocFromServer(homeRef());
    if (!s.exists() || typeof s.get('businessId') !== 'string') return null;
    return { businessId: s.get('businessId'), name: String(s.get('name') ?? '') };
  },

  /** True if the user is an active member of the business. */
  async isActiveMember(businessId: string, uid: string): Promise<boolean> {
    try {
      const m = await getDoc(memberRef(businessId, uid));
      return m.exists() && m.get('active') === true;
    } catch {
      return false;
    }
  },

  /** Points the user's profile at a business they are a member of. */
  async setActiveBusiness(user: AuthUser, businessId: string): Promise<Result<void>> {
    try {
      await setDoc(userRef(user.uid), { activeBusinessId: businessId }, { merge: true });
      return ok(undefined);
    } catch (e) {
      return fail(toAppError(e));
    }
  },

  /**
   * Normal signup: the signed-in account joins New Exchange House by itself as "sales" (the most
   * limited role) in both divisions, and its profile points at the business — one batch. Never owner
   * (firestore.rules allow only exactly this). The owner can change the role or deactivate later.
   */
  async joinHomeBusiness(user: AuthUser, businessId: string, displayName: string): Promise<Result<void>> {
    try {
      const b = writeBatch(db());
      b.set(memberRef(businessId, user.uid), {
        uid: user.uid, businessId, role: 'sales', displayName: (displayName.trim() || user.email).slice(0, 80), email: user.email, active: true,
        divisions: ['NEW', 'OLD'], joinedAt: serverTimestamp(),
      });
      b.set(userRef(user.uid), { uid: user.uid, email: user.email, activeBusinessId: businessId }, { merge: true });
      await b.commit();
      return ok(undefined);
    } catch (e) {
      return fail(toAppError(e));
    }
  },

  observeMembers(businessId: string, cb: (m: Member[] | null) => void): () => void {
    return onSnapshot(collection(db(), 'businesses', businessId, 'members'),
      (s) => cb(s.docs.flatMap((d) => toMember(d, businessId) ?? []).sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role])),
      () => cb(null));
  },

  /** Owner only (rules): role, access and which divisions (NEW / OLD) the staff member works in. */
  async updateMember(businessId: string, uid: string, role: Role, active: boolean, divisions: Division[] = ['NEW', 'OLD']): Promise<Result<void>> {
    try {
      await updateDoc(memberRef(businessId, uid), { role, active, divisions, updatedAt: serverTimestamp() });
      return ok(undefined);
    } catch (e) {
      return fail(toAppError(e));
    }
  },

  /** Owner only (rules): the app-wide furniture mode. Every member's app follows it live. */
  async setFurnitureMode(businessId: string, mode: FurnitureMode): Promise<Result<void>> {
    try {
      await updateDoc(businessRef(businessId), { furnitureMode: mode, updatedAt: serverTimestamp() });
      return ok(undefined);
    } catch (e) {
      return fail(toAppError(e));
    }
  },

  async updateBusinessProfile(b: Business): Promise<Result<void>> {
    try {
      await updateDoc(businessRef(b.id), {
        name: b.name, address: b.address, phone: b.phone, email: b.email, gstin: b.gstin, invoicePrefix: b.invoicePrefix,
        lowStockThreshold: b.lowStockThreshold, defaultTaxBps: b.defaultTaxBps, invoiceNote: b.invoiceNote, upiId: b.upiId,
        updatedAt: serverTimestamp(),
      });
      return ok(undefined);
    } catch (e) {
      return fail(toAppError(e));
    }
  },
};

const ROLE_ORDER: Record<Role, number> = { owner: 0, manager: 1, accountant: 2, sales: 3, inventory: 4 };
