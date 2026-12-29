import type { Role } from './roles';
import type { Division } from '@/features/accounting/ledger';

export interface AuthUser { uid: string; email: string; displayName: string | null; emailVerified: boolean }
export interface UserProfile { uid: string; email: string; displayName: string; phone: string; activeBusinessId: string | null }
/** App-wide furniture mode the owner picks in Settings: New only, Old only, or both (Combined). */
export type FurnitureMode = 'ALL' | 'NEW' | 'OLD';
export const FURNITURE_MODES: FurnitureMode[] = ['ALL', 'NEW', 'OLD'];

export interface Business {
  id: string; name: string; ownerUid: string; address: string; phone: string; email: string; gstin: string;
  currency: 'INR'; invoicePrefix: string; lowStockThreshold: number;
  /** Default GST rate for new products, in basis points (1800 = 18 %). */
  defaultTaxBps: number;
  /** Printed at the bottom of invoices (terms, thank-you note). */
  invoiceNote: string;
  /** Shown on invoices so customers can pay by UPI. */
  upiId: string;
  /** Which furniture the whole app shows and works with. Missing in Firestore = Combined. */
  furnitureMode: FurnitureMode;
}
export interface Member {
  uid: string; businessId: string; role: Role; displayName: string; email: string; active: boolean; joinedAtMillis: number | null;
  /** Divisions this member works in. The owner always has both. */
  divisions: Division[];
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
  | 'permission_denied' | 'not_signed_in' | 'no_business' | 'duplicate_name' | 'already_member'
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

/** Divisions stored on a member: a valid non-empty list, else both (owner, older staff). */
export function parseDivisions(v: unknown, role?: Role): Division[] {
  if (role === 'owner') return ['NEW', 'OLD'];
  const list = Array.isArray(v) ? v.filter((x): x is Division => x === 'NEW' || x === 'OLD') : [];
  return list.length ? [...new Set(list)].sort() as Division[] : ['NEW', 'OLD'];
}
