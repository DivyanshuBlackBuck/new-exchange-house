import { authService } from '@/firebase/authService';
import { AppError, type AuthUser, type Result, fail, invalid } from '@/types/models';
import { validators } from '@/utils/validators';
import { isEmailLike } from '@/utils/loginName';

/**
 * Sign in with an email address OR the registered full name, plus the password. A name is turned
 * into the account's email by an exact-name lookup; an unknown name gets the same message as a wrong
 * password, and a name shared by two accounts asks for the email instead.
 */
export async function signIn(identifier: string, password: string): Promise<Result<AuthUser>> {
  const id = identifier.trim();
  if (!id) return invalid('identifier', 'required');
  if (isEmailLike(id)) {
    const e = validators.email(id);
    if (e) return invalid('identifier', e);
  } else if (id.length > 80) return invalid('identifier', 'too_long');
  if (!password) return invalid('password', 'required');
  let email = id;
  if (!isEmailLike(id)) {
    const r = await authService.emailForName(id);
    if (!r.ok) return r;
    if (!r.value) return fail(new AppError('invalid_credentials'));
    email = r.value;
  }
  // Firebase keeps the session on the device across restarts until the user signs out.
  return authService.signIn(email, password);
}

/** Self sign-up: creates the account only (no role). The owner approves access afterwards. */
export async function register(name: string, email: string, phone: string, password: string, confirm: string): Promise<Result<AuthUser>> {
  const checks: [string, ReturnType<typeof validators.email>][] = [
    ['name', validators.requiredText(name, 80)],
    ['email', validators.email(email)],
    ['phone', validators.phone(phone, true)],
    ['password', validators.password(password)],
    ['confirm', validators.confirm(password, confirm)],
  ];
  for (const [field, r] of checks) if (r) return invalid(field, r);
  return authService.register(name.trim(), email.trim(), phone.replace(/[\s-]/g, ''), password);
}

export async function resetPassword(email: string): Promise<Result<void>> {
  const e = validators.email(email);
  if (e) return invalid('email', e);
  return authService.sendPasswordReset(email.trim());
}
