import { authService } from '@/firebase/authService';
import { type AuthUser, type Result, invalid } from '@/types/models';
import { validators } from '@/utils/validators';

export async function signIn(email: string, password: string): Promise<Result<AuthUser>> {
  const e = validators.email(email);
  if (e) return invalid('email', e);
  if (!password) return invalid('password', 'required');
  return authService.signIn(email.trim(), password);
}

export async function register(name: string, email: string, password: string, confirm: string): Promise<Result<AuthUser>> {
  const checks: [string, ReturnType<typeof validators.email>][] = [
    ['name', validators.requiredText(name, 80)],
    ['email', validators.email(email)],
    ['password', validators.password(password)],
    ['confirm', validators.confirm(password, confirm)],
  ];
  for (const [field, r] of checks) if (r) return invalid(field, r);
  return authService.register(name.trim(), email.trim(), password);
}

export async function resetPassword(email: string): Promise<Result<void>> {
  const e = validators.email(email);
  if (e) return invalid('email', e);
  return authService.sendPasswordReset(email.trim());
}
