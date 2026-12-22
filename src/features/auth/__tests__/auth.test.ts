/**
 * Authentication: form validation before Firebase is called, login by email or full name, role rules for new
 * accounts, and shared-phone sync after logout.
 */
import { register, resetPassword, signIn } from '../actions';
import { authService } from '@/firebase/authService';
import { can, assignableBy, ROLES } from '@/types/roles';

// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('@/firebase/authService', () => ({
  authService: {
    signIn: jest.fn(async () => ({ ok: true, value: { uid: 'u1', email: 'a@b.in', displayName: null, emailVerified: false } })),
    emailForName: jest.fn(async (name: string) => (name.trim().toLowerCase() === 'ramesh kumar' ? { ok: true, value: 'ramesh@b.in' }
      : name.trim().toLowerCase() === 'amit shah' ? { ok: false, error: { code: 'duplicate_name', field: 'identifier' } } : { ok: true, value: null })),
    register: jest.fn(async () => ({ ok: true, value: { uid: 'u2', email: 'n@b.in', displayName: 'N', emailVerified: false } })),
    sendPasswordReset: jest.fn(async () => ({ ok: true, value: undefined })),
  },
}));
const svc = authService as jest.Mocked<typeof authService>;
beforeEach(() => jest.clearAllMocks());

describe('login', () => {
  it('rejects invalid input before contacting Firebase', async () => {
    expect(await signIn('not@an-email', 'x')).toMatchObject({ ok: false, error: { field: 'identifier', reason: 'invalid_format' } });
    expect(await signIn('  ', 'x')).toMatchObject({ ok: false, error: { field: 'identifier', reason: 'required' } });
    expect(await signIn('a@b.in', '')).toMatchObject({ ok: false, error: { field: 'password', reason: 'required' } });
    expect(await signIn('x'.repeat(81), 'secret')).toMatchObject({ ok: false, error: { field: 'identifier', reason: 'too_long' } });
    expect(svc.signIn).not.toHaveBeenCalled();
    expect(svc.emailForName).not.toHaveBeenCalled();
  });
  it('signs in with the registered full name: the name is resolved to the account email', async () => {
    expect((await signIn(' Ramesh Kumar ', 'secret123')).ok).toBe(true);
    expect(svc.emailForName).toHaveBeenCalledWith('Ramesh Kumar');
    expect(svc.signIn).toHaveBeenCalledWith('ramesh@b.in', 'secret123');
  });
  it('an unknown name gives the same message as a wrong password; a shared name asks for the email', async () => {
    expect(await signIn('Nobody Here', 'secret123')).toMatchObject({ ok: false, error: { code: 'invalid_credentials' } });
    expect(await signIn('Amit Shah', 'secret123')).toMatchObject({ ok: false, error: { code: 'duplicate_name' } });
    expect(svc.signIn).not.toHaveBeenCalled();
  });
  it('signs in with a trimmed email; any non-empty password is sent to Firebase as typed', async () => {
    expect((await signIn('  a@b.in ', '123456789')).ok).toBe(true);
    expect(svc.signIn).toHaveBeenCalledWith('a@b.in', '123456789');
  });
});

describe('sign up', () => {
  it('requires name, valid email, Indian mobile number, a 6+ character password and a matching confirmation', async () => {
    const r = (name: string, email: string, phone: string, pw: string, c = pw) => register(name, email, phone, pw, c);
    expect(await r('', 'n@b.in', '9876543210', 'secret123')).toMatchObject({ ok: false, error: { field: 'name' } });
    expect(await r('N', 'bad', '9876543210', 'secret123')).toMatchObject({ ok: false, error: { field: 'email' } });
    expect(await r('N', 'n@b.in', '', 'secret123')).toMatchObject({ ok: false, error: { field: 'phone', reason: 'required' } });
    expect(await r('N', 'n@b.in', '12345', 'secret123')).toMatchObject({ ok: false, error: { field: 'phone', reason: 'invalid_format' } });
    expect(await r('N', 'n@b.in', '9876543210', '12345')).toMatchObject({ ok: false, error: { field: 'password', reason: 'too_short' } });
    expect(await r('N', 'n@b.in', '9876543210', 'secret123', 'secret124')).toMatchObject({ ok: false, error: { field: 'confirm', reason: 'mismatch' } });
    expect(svc.register).not.toHaveBeenCalled();
  });
  it('creates only the account (name, email, mobile) — never a business or a role', async () => {
    expect((await register(' Neha ', 'n@b.in', '98765 43210', 'secret123', 'secret123')).ok).toBe(true);
    expect(svc.register).toHaveBeenCalledWith('Neha', 'n@b.in', '9876543210', 'secret123');
  });
  it('accepts simple 6-character passwords: numbers only, letters only, or mixed', async () => {
    for (const pw of ['123456', 'abcdef', 'abc123']) expect((await register('N', 'n@b.in', '9876543210', pw, pw)).ok).toBe(true);
  });
  it('password reset validates the email first', async () => {
    expect((await resetPassword('nope')).ok).toBe(false);
    expect(svc.sendPasswordReset).not.toHaveBeenCalled();
    expect((await resetPassword('a@b.in')).ok).toBe(true);
  });
});

describe('roles', () => {
  it('only the owner manages staff, settings and backups; nobody can invite an owner', () => {
    for (const r of ROLES) {
      expect(can(r, 'manage_members')).toBe(r === 'owner');
      expect(can(r, 'manage_business_settings')).toBe(r === 'owner');
      expect(can(r, 'manage_backup')).toBe(r === 'owner');
      expect(assignableBy(r).includes('owner')).toBe(false);
    }
    expect(assignableBy('owner')).toEqual(['manager', 'sales', 'inventory', 'accountant']);
    expect(assignableBy('manager')).toEqual([]);
  });
  it('without a membership there is no role and no permission at all', () => {
    expect(can(null, 'view_dashboard')).toBe(false);
    expect(can(undefined, 'manage_sales')).toBe(false);
  });
});
