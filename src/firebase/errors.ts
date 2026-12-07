import { AppError, type AppErrorCode } from '@/types/models';

/** Maps Firebase errors to app errors (shown as translated messages, never raw text). */
export function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  const code = String((e as { code?: string })?.code ?? '');
  const map: Record<string, AppErrorCode> = {
    'auth/network-request-failed': 'network',
    'auth/invalid-credential': 'invalid_credentials',
    'auth/wrong-password': 'invalid_credentials',
    'auth/invalid-email': 'invalid_credentials',
    'auth/user-not-found': 'user_not_found',
    'auth/email-already-in-use': 'email_in_use',
    'auth/weak-password': 'weak_password',
    'auth/too-many-requests': 'too_many_requests',
    'permission-denied': 'permission_denied',
    'firestore/permission-denied': 'permission_denied',
    unavailable: 'network',
    'deadline-exceeded': 'network',
    'not-found': 'invite_invalid',
  };
  return new AppError(map[code] ?? 'unknown');
}
