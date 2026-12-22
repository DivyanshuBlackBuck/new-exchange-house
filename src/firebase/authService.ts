import {
  createUserWithEmailAndPassword, onAuthStateChanged, sendEmailVerification, sendPasswordResetEmail,
  signInWithEmailAndPassword, signOut as fbSignOut, updateProfile, type User,
} from 'firebase/auth';
import { collection, deleteDoc, doc, getDocs, limit, query, serverTimestamp, setDoc } from 'firebase/firestore';
import { firebaseAuth, firestore } from './client';
import { toAppError } from './errors';
import { type AuthUser, type Result, ok, fail, AppError } from '@/types/models';
import { nameKey, normalizeName } from '@/utils/loginName';

const loginRef = (name: string, uid: string) => doc(firestore(), 'login_names', nameKey(name), 'accounts', uid);

/**
 * Registers "this account can sign in with its full name". firestore.rules accept it only for the
 * account's own name (from its ID token) and its own email, so the token is refreshed first.
 * Best effort: sign-in by email always works even if this fails (e.g. offline).
 */
async function publishLoginName(user: User): Promise<void> {
  const name = user.displayName?.trim();
  if (!name || !user.email) return;
  await user.getIdToken(true);
  await setDoc(loginRef(name, user.uid), { uid: user.uid, email: user.email, name: normalizeName(name), updatedAt: serverTimestamp() });
}

const toAuthUser = (u: User): AuthUser => ({ uid: u.uid, email: u.email ?? '', displayName: u.displayName, emailVerified: u.emailVerified });

export const authService = {
  onChange(cb: (u: AuthUser | null) => void): () => void {
    return onAuthStateChanged(firebaseAuth(), (u) => cb(u ? toAuthUser(u) : null));
  },
  current: (): AuthUser | null => (firebaseAuth().currentUser ? toAuthUser(firebaseAuth().currentUser!) : null),

  async signIn(email: string, password: string): Promise<Result<AuthUser>> {
    try {
      const { user } = await signInWithEmailAndPassword(firebaseAuth(), email, password);
      // Existing accounts (made before name login) get their name entry on their next sign-in.
      publishLoginName(user).catch(() => undefined);
      return ok(toAuthUser(user));
    } catch (e) {
      return fail(toAppError(e));
    }
  },

  /**
   * Finds the sign-in email for an exact full name. Returns null when no account has that name
   * (the caller shows the same "name or password is incorrect" message as for a wrong password),
   * and 'duplicate_name' when more than one account shares it (the person must use their email).
   */
  async emailForName(name: string): Promise<Result<string | null>> {
    try {
      const snap = await getDocs(query(collection(firestore(), 'login_names', nameKey(name), 'accounts'), limit(2)));
      if (snap.size > 1) return fail(new AppError('duplicate_name', 'identifier'));
      const email = snap.docs[0]?.get('email');
      return ok(typeof email === 'string' && email ? email : null);
    } catch (e) {
      return fail(toAppError(e));
    }
  },

  /** Ensures the signed-in account can also sign in with its name (called when a session starts). */
  ensureLoginName: async () => {
    const u = firebaseAuth().currentUser;
    if (u) await publishLoginName(u).catch(() => undefined);
  },

  /** Creates the account and its profile. It never creates a business or grants any role. */
  async register(name: string, email: string, phone: string, password: string): Promise<Result<AuthUser>> {
    try {
      const { user } = await createUserWithEmailAndPassword(firebaseAuth(), email, password);
      await updateProfile(user, { displayName: name });
      await setDoc(doc(firestore(), 'users', user.uid), {
        uid: user.uid, email, displayName: name, phone, activeBusinessId: null, createdAt: serverTimestamp(),
      }, { merge: true });
      // Best-effort: registration must not fail if the verification mail can't be sent right now.
      sendEmailVerification(user).catch(() => undefined);
      await publishLoginName(user).catch(() => undefined);
      return ok({ ...toAuthUser(user), displayName: name });
    } catch (e) {
      return fail(toAppError(e));
    }
  },

  async sendPasswordReset(email: string): Promise<Result<void>> {
    try {
      await sendPasswordResetEmail(firebaseAuth(), email);
      return ok(undefined);
    } catch (e) {
      const err = toAppError(e);
      // Don't reveal whether an account exists for this email.
      return err.code === 'user_not_found' ? ok(undefined) : fail(err);
    }
  },

  async resendVerification(): Promise<Result<void>> {
    const u = firebaseAuth().currentUser;
    if (!u) return fail(new AppError('not_signed_in'));
    try {
      await sendEmailVerification(u);
      return ok(undefined);
    } catch (e) {
      return fail(toAppError(e));
    }
  },

  async updateDisplayName(name: string): Promise<Result<void>> {
    const u = firebaseAuth().currentUser;
    if (!u) return fail(new AppError('not_signed_in'));
    try {
      const old = u.displayName?.trim();
      await updateProfile(u, { displayName: name });
      await setDoc(doc(firestore(), 'users', u.uid), { displayName: name }, { merge: true });
      // Name login follows the new name; the old name no longer signs in to this account.
      if (old && normalizeName(old) !== normalizeName(name)) await deleteDoc(loginRef(old, u.uid)).catch(() => undefined);
      await publishLoginName(u).catch(() => undefined);
      return ok(undefined);
    } catch (e) {
      return fail(toAppError(e));
    }
  },

  signOut: () => fbSignOut(firebaseAuth()),
};
