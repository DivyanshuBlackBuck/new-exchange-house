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
