import {
  type DocumentSnapshot, Timestamp, collection, doc, onSnapshot, query, runTransaction, serverTimestamp, setDoc,
  updateDoc, where, writeBatch,
} from 'firebase/firestore';
import { firestore } from './client';
import { toAppError } from './errors';
import {
  AppError, MAIN_BRANCH_ID, type AuthUser, type Business, type Invite, type InviteStatus, type Member, type Result, type UserProfile,
  fail, ok,
} from '@/types/models';
import { isRole, type Role } from '@/types/roles';
import { newId, newInviteCode } from '@/utils/ids';

export const INVITE_VALID_DAYS = 7;
const db = () => firestore();
const userRef = (uid: string) => doc(db(), 'users', uid);
const businessRef = (bid: string) => doc(db(), 'businesses', bid);
const memberRef = (bid: string, uid: string) => doc(db(), 'businesses', bid, 'members', uid);
const inviteRef = (code: string) => doc(db(), 'invites', code);

/**
 * Offline with an empty cache Firestore can report "document missing" from cache; treating that as
 * real would send a signed-in user to business setup, so cache-only "missing" results are ignored.
 */
const authoritative = (s: DocumentSnapshot) => s.exists() || !s.metadata.fromCache;

const toProfile = (s: DocumentSnapshot, user: AuthUser): UserProfile | null => {
  if (!s.exists()) return null;
  const d = s.data();
  return { uid: user.uid, email: d.email ?? user.email, displayName: d.displayName ?? user.displayName ?? '', activeBusinessId: d.activeBusinessId ?? null };
};
const toBusiness = (s: DocumentSnapshot): Business | null => {
  if (!s.exists()) return null;
  const d = s.data();
  return {
    id: s.id, name: d.name ?? '', ownerUid: d.ownerUid ?? '', address: d.address ?? '', phone: d.phone ?? '', email: d.email ?? '',
    gstin: d.gstin ?? '', currency: 'INR', invoicePrefix: d.invoicePrefix ?? 'NEH', lowStockThreshold: Number(d.lowStockThreshold ?? 2),
    defaultTaxBps: Number.isInteger(d.defaultTaxBps) ? d.defaultTaxBps : 0, invoiceNote: d.invoiceNote ?? '', upiId: d.upiId ?? '',
  };
};
const toMember = (s: DocumentSnapshot, bid: string): Member | null => {
  if (!s.exists()) return null;
  const d = s.data();
  if (!isRole(d.role)) return null;
  return {
    uid: s.id, businessId: bid, role: d.role, displayName: d.displayName ?? '', email: d.email ?? '', active: d.active === true,
    joinedAtMillis: d.joinedAt instanceof Timestamp ? d.joinedAt.toMillis() : null,
  };
};
const toInvite = (s: DocumentSnapshot): Invite | null => {
  const d = s.data();
  if (!d || !isRole(d.role) || typeof d.businessId !== 'string') return null;
  const status: InviteStatus = d.status === 'pending' || d.status === 'used' || d.status === 'revoked' ? d.status : 'expired';
  return {
    code: s.id, businessId: d.businessId, businessName: d.businessName ?? '', role: d.role, createdBy: d.createdBy ?? '',
    expiresAtMillis: d.expiresAt instanceof Timestamp ? d.expiresAt.toMillis() : 0, status, usedBy: d.usedBy ?? null,
  };
};

const memberDoc = (bid: string, user: AuthUser, role: Role, inviteCode: string | null) => ({
  uid: user.uid, businessId: bid, role, displayName: user.displayName ?? user.email, email: user.email, active: true, inviteCode,
  joinedAt: serverTimestamp(),
});
const userDoc = (user: AuthUser, bid: string) => ({ uid: user.uid, email: user.email, displayName: user.displayName ?? user.email, activeBusinessId: bid });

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

  async createBusiness(user: AuthUser, b: Omit<Business, 'id' | 'ownerUid' | 'currency' | 'defaultTaxBps' | 'invoiceNote' | 'upiId'>): Promise<Result<string>> {
    try {
      const bid = newId();
      const batch = writeBatch(db());
      batch.set(businessRef(bid), {
        id: bid, name: b.name, ownerUid: user.uid, address: b.address, phone: b.phone, email: b.email, gstin: b.gstin,
        currency: 'INR', invoicePrefix: b.invoicePrefix, lowStockThreshold: b.lowStockThreshold,
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      batch.set(memberRef(bid, user.uid), memberDoc(bid, user, 'owner', null));
      batch.set(doc(db(), 'businesses', bid, 'branches', MAIN_BRANCH_ID), {
        id: MAIN_BRANCH_ID, businessId: bid, name: 'Main', address: b.address, createdAt: serverTimestamp(),
      });
      batch.set(userRef(user.uid), userDoc(user, bid), { merge: true });
      await batch.commit();
      return ok(bid);
    } catch (e) {
      return fail(toAppError(e));
    }
  },

  async joinWithInvite(user: AuthUser, code: string, now = Date.now()): Promise<Result<string>> {
    try {
      const bid = await runTransaction(db(), async (tx) => {
        const snap = await tx.get(inviteRef(code));
        const invite = snap.exists() ? toInvite(snap) : null;
        if (!invite || invite.status !== 'pending') throw new AppError('invite_invalid');
        if (invite.expiresAtMillis < now) throw new AppError('invite_expired');
        if ((await tx.get(memberRef(invite.businessId, user.uid))).exists()) throw new AppError('already_member');
        tx.update(inviteRef(code), { status: 'used', usedBy: user.uid, usedAt: serverTimestamp() });
        tx.set(memberRef(invite.businessId, user.uid), memberDoc(invite.businessId, user, invite.role, code));
        tx.set(userRef(user.uid), userDoc(user, invite.businessId), { merge: true });
        return invite.businessId;
      });
      return ok(bid);
    } catch (e) {
      return fail(toAppError(e));
    }
  },

  async createInvite(businessId: string, businessName: string, role: Role, createdBy: string, now = Date.now()): Promise<Result<Invite>> {
    try {
      const code = newInviteCode();
      const expires = now + INVITE_VALID_DAYS * 86_400_000;
      await setDoc(inviteRef(code), {
        code, businessId, businessName, role, createdBy, createdAt: serverTimestamp(), expiresAt: Timestamp.fromMillis(expires),
        status: 'pending', usedBy: null,
      });
      return ok({ code, businessId, businessName, role, createdBy, expiresAtMillis: expires, status: 'pending', usedBy: null });
    } catch (e) {
      return fail(toAppError(e));
    }
  },

  async revokeInvite(code: string): Promise<Result<void>> {
    try {
      await updateDoc(inviteRef(code), { status: 'revoked' });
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

  observeInvites(businessId: string, cb: (i: Invite[]) => void): () => void {
    return onSnapshot(query(collection(db(), 'invites'), where('businessId', '==', businessId), where('status', '==', 'pending')),
      (s) => cb(s.docs.flatMap((d) => toInvite(d) ?? []).sort((a, b) => b.expiresAtMillis - a.expiresAtMillis)),
      () => cb([]));
  },

  async updateMember(businessId: string, uid: string, role: Role, active: boolean): Promise<Result<void>> {
    try {
      await updateDoc(memberRef(businessId, uid), { role, active, updatedAt: serverTimestamp() });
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
