import type { Role } from './roles';

export interface AuthUser { uid: string; email: string; displayName: string | null; emailVerified: boolean }
export interface UserProfile { uid: string; email: string; displayName: string; activeBusinessId: string | null }
export interface Business {
  id: string; name: string; ownerUid: string; address: string; phone: string; email: string; gstin: string;
  currency: 'INR'; invoicePrefix: string; lowStockThreshold: number;
  /** Default GST rate for new products, in basis points (1800 = 18 %). */
  defaultTaxBps: number;
  /** Printed at the bottom of invoices (terms, thank-you note). */
  invoiceNote: string;
  /** Shown on invoices so customers can pay by UPI. */
  upiId: string;
}
export interface Member {
  uid: string; businessId: string; role: Role; displayName: string; email: string; active: boolean; joinedAtMillis: number | null;
}
export type InviteStatus = 'pending' | 'used' | 'revoked' | 'expired';
export interface Invite {
  code: string; businessId: string; businessName: string; role: Role; createdBy: string; expiresAtMillis: number;
  status: InviteStatus; usedBy: string | null;
}
export const MAIN_BRANCH_ID = 'main';

/** Everything the app needs to know about "who am I, in which business, with which role". */
export interface Session {
  user: AuthUser;
  profile: UserProfile | null;
  business: Business | null;
  member: Member | null;
}
export const sessionRole = (s: Session | null): Role | null => (s?.member?.active ? s.member.role : null);

export type ThemeMode = 'system' | 'light' | 'dark';
export type AppLanguage = 'en' | 'hi';
export interface UserPreferences { theme: ThemeMode; language: AppLanguage }
export const DEFAULT_PREFERENCES: UserPreferences = { theme: 'system', language: 'en' };

export interface SyncStatus { pending: number; failed: number; lastSuccessMillis: number | null; lastError: string | null; running: boolean }

export type AppErrorCode =
  | 'network' | 'invalid_credentials' | 'email_in_use' | 'weak_password' | 'user_not_found' | 'too_many_requests'
  | 'permission_denied' | 'not_signed_in' | 'no_business' | 'invite_invalid' | 'invite_expired' | 'already_member'
  | 'firebase_not_configured' | 'validation' | 'unknown';

export class AppError extends Error {
  constructor(public code: AppErrorCode, public field?: string, public reason?: import('../utils/validators').ValidationReason) {
    super(code);
  }
}
export type Result<T> = { ok: true; value: T } | { ok: false; error: AppError };
export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const fail = <T = never>(error: AppError): Result<T> => ({ ok: false, error });
export const invalid = <T = never>(field: string, reason: import('../utils/validators').ValidationReason): Result<T> =>
  fail(new AppError('validation', field, reason));
