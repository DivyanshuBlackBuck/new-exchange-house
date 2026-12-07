import { businessService } from '@/firebase/businessService';
import { AppError, type AuthUser, type Invite, type Result, type Session, fail, invalid, sessionRole } from '@/types/models';
import { invitableBy, type Role } from '@/types/roles';
import { validators } from '@/utils/validators';

export interface BusinessForm { name: string; phone: string; email: string; address: string; gstin: string }

export function validateBusiness(f: BusinessForm & { invoicePrefix?: string; lowStockThreshold?: number; invoiceNote?: string; upiId?: string }) {
  const errors: Record<string, NonNullable<ReturnType<typeof validators.email>>> = {};
  const set = (k: string, r: ReturnType<typeof validators.email>) => { if (r) errors[k] = r; };
  set('name', validators.requiredText(f.name, 80));
  set('phone', validators.phone(f.phone));
  if (f.email.trim()) set('email', validators.email(f.email));
  set('gstin', validators.gstin(f.gstin));
  set('address', validators.optionalText(f.address, 300));
  if (f.invoicePrefix !== undefined) set('prefix', validators.requiredText(f.invoicePrefix, 8));
  if (f.lowStockThreshold !== undefined && !(f.lowStockThreshold >= 0 && f.lowStockThreshold <= 9999)) errors.lowStock = 'invalid_format';
  if (f.invoiceNote !== undefined) set('invoiceNote', validators.optionalText(f.invoiceNote, 300));
  if (f.upiId !== undefined && f.upiId.trim() && !/^[\w.-]{2,}@[a-zA-Z]{2,}$/.test(f.upiId.trim())) errors.upiId = 'invalid_format';
  return errors;
}

export async function createBusiness(user: AuthUser, f: BusinessForm): Promise<Result<string>> {
  const errors = validateBusiness(f);
  const first = Object.entries(errors)[0];
  if (first) return invalid(first[0], first[1]);
  return businessService.createBusiness(user, {
    name: f.name.trim(), phone: f.phone.trim(), email: f.email.trim(), address: f.address.trim(),
    gstin: f.gstin.trim().toUpperCase(), invoicePrefix: 'NEH', lowStockThreshold: 2,
  });
}

export async function joinBusiness(user: AuthUser, code: string): Promise<Result<string>> {
  const r = validators.inviteCode(code);
  if (r) return invalid('code', r);
  return businessService.joinWithInvite(user, code.trim().toUpperCase());
}

/** Owners invite any staff role; managers invite staff but not other managers. */
export async function createInvite(session: Session | null, role: Role): Promise<Result<Invite>> {
  const my = sessionRole(session);
  if (!session?.business) return fail(new AppError('no_business'));
  if (!invitableBy(my).includes(role)) return fail(new AppError('permission_denied'));
  return businessService.createInvite(session.business.id, session.business.name, role, session.user.uid);
}
