import {
  createUserWithEmailAndPassword, onAuthStateChanged, sendEmailVerification, sendPasswordResetEmail,
  signInWithEmailAndPassword, signOut as fbSignOut, updateProfile, type User,
} from 'firebase/auth';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { firebaseAuth, firestore } from './client';
import { toAppError } from './errors';
import { type AuthUser, type Result, ok, fail, AppError } from '@/types/models';

const toAuthUser = (u: User): AuthUser => ({ uid: u.uid, email: u.email ?? '', displayName: u.displayName, emailVerified: u.emailVerified });

export const authService = {
  onChange(cb: (u: AuthUser | null) => void): () => void {
    return onAuthStateChanged(firebaseAuth(), (u) => cb(u ? toAuthUser(u) : null));
  },
  current: (): AuthUser | null => (firebaseAuth().currentUser ? toAuthUser(firebaseAuth().currentUser!) : null),

  async signIn(email: string, password: string): Promise<Result<AuthUser>> {
    try {
      return ok(toAuthUser((await signInWithEmailAndPassword(firebaseAuth(), email, password)).user));
    } catch (e) {
      return fail(toAppError(e));
    }
  },

  async register(name: string, email: string, password: string): Promise<Result<AuthUser>> {
    try {
      const { user } = await createUserWithEmailAndPassword(firebaseAuth(), email, password);
      await updateProfile(user, { displayName: name });
      await setDoc(doc(firestore(), 'users', user.uid), {
        uid: user.uid, email, displayName: name, activeBusinessId: null, createdAt: serverTimestamp(),
      }, { merge: true });
      // Best-effort: registration must not fail if the verification mail can't be sent right now.
      sendEmailVerification(user).catch(() => undefined);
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
      await updateProfile(u, { displayName: name });
      await setDoc(doc(firestore(), 'users', u.uid), { displayName: name }, { merge: true });
      return ok(undefined);
    } catch (e) {
      return fail(toAppError(e));
    }
  },

  signOut: () => fbSignOut(firebaseAuth()),
};
