export type ValidationReason =
  | 'required' | 'invalid_format' | 'too_short' | 'too_long' | 'negative' | 'mismatch' | 'unbalanced'
  | 'insufficient_stock' | 'exceeds_due' | 'exceeds_total' | 'customer_required' | 'already_voided' | 'has_returns'
  | 'not_returnable' | 'duplicate' | 'too_many_items' | 'future_date' | 'same_account' | 'already_sold' | 'inactive'
  | 'use_void' | 'already_reversed' | 'exceeds_stock' | 'wrong_division' | 'unclassified' | 'not_available' | 'cannot_edit' | 'in_use' | 'has_balance';

const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const INDIAN_PHONE = /^(\+91[- ]?)?[6-9]\d{9}$/;
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
/** Firebase Email/Password needs at least 6 characters; no other password rules (digits, letters, case, symbols all optional). */
export const MIN_PASSWORD = 6;
// Latin + Devanagari letters (explicit ranges; no Unicode property escapes needed).

/** Pure validators: return null when valid, else the reason (shown as a translated message). */
export const validators = {
  email: (v: string): ValidationReason | null =>
    !v.trim() ? 'required' : !EMAIL.test(v.trim()) ? 'invalid_format' : null,
  password: (v: string): ValidationReason | null =>
    !v ? 'required' : v.length < MIN_PASSWORD ? 'too_short' : null,
  confirm: (a: string, b: string): ValidationReason | null => (a !== b ? 'mismatch' : null),
  requiredText: (v: string, max = 120): ValidationReason | null =>
    !v.trim() ? 'required' : v.trim().length > max ? 'too_long' : null,
  optionalText: (v: string, max = 500): ValidationReason | null => (v.trim().length > max ? 'too_long' : null),
  phone: (v: string, required = false): ValidationReason | null =>
    !v.trim() ? (required ? 'required' : null) : !INDIAN_PHONE.test(v.replace(/ /g, '')) ? 'invalid_format' : null,
  gstin: (v: string): ValidationReason | null => (!v.trim() ? null : !GSTIN.test(v.trim().toUpperCase()) ? 'invalid_format' : null),
};
