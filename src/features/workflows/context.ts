import { PostingError, type EntryMeta, type Payment } from '@/features/accounting/postingRules';
import { type Division, type DivisionScope, UnbalancedEntryError, isPaymentMethod } from '@/features/accounting/ledger';
import { PricingError } from '@/features/sales/pricing';
import { StockError } from '@/features/inventory/stock';
import type { BusinessRepository } from '@/repositories/businessRepository';
import { AppError, MAIN_BRANCH_ID, type Result, fail, invalid, ok } from '@/types/models';
import type { Role } from '@/types/roles';
import type { EpochDay } from '@/utils/dates';
import { MoneyError, sumBy } from '@/utils/money';
import type { ValidationReason } from '@/utils/validators';

/** Everything a business operation needs: who is acting, in which business, and where to save. */
export interface Ctx {
  repo: BusinessRepository;
  businessId: string;
  uid: string;
  role: Role | null;
  today: EpochDay;
  invoicePrefix: string;
  /** Default low-stock threshold of the business. */
  lowStockThreshold: number;
  /**
   * Division chosen for NEW transactions (the division switcher). null in the Combined view: forms
   * then make the user pick a division explicitly — nothing is ever assigned silently.
   */
  division: Division | null;
  /** Divisions this user may work in (the owner: both). Enforced here and by firestore.rules. */
  divisions: Division[];
  now?: () => number;
}

/** Thrown inside a workflow to report a field-level problem; converted to a Result by `run`. */
export class Invalid extends Error {
  constructor(public field: string, public reason: ValidationReason) { super(`${field}: ${reason}`); }
}
export const deny = () => new AppError('permission_denied');

export const nowOf = (ctx: Ctx) => (ctx.now ?? Date.now)();
export const metaOf = (ctx: Ctx, id: string, date: EpochDay, sourceId: string | null, narration: string, division: DivisionScope): EntryMeta => ({
  id, businessId: ctx.businessId, branchId: MAIN_BRANCH_ID, division, date, createdBy: ctx.uid, createdAtMillis: nowOf(ctx), sourceId, narration,
});

/** The division a new transaction is recorded in: chosen explicitly and allowed for this user. */
export function txDivision(ctx: Ctx): Division {
  if (!ctx.division) throw new Invalid('division', 'required');
  assertDivision(ctx, ctx.division);
  return ctx.division;
}
/** Work on an existing record of a division (return, payment, void…) needs access to that division. */
export function assertDivision(ctx: Ctx, d: Division | null | undefined): Division {
  if (!d) throw new Invalid('division', 'unclassified');
  if (!ctx.divisions.includes(d)) throw deny();
  return d;
}
/** Pooled business money (capital, transfers, shared expenses) is for staff with access to both divisions. */
export function assertBothDivisions(ctx: Ctx) {
  if (!(ctx.divisions.includes('NEW') && ctx.divisions.includes('OLD'))) throw deny();
}

export function checkDate(ctx: Ctx, date: EpochDay) {
  if (!Number.isSafeInteger(date)) throw new Invalid('date', 'invalid_format');
  if (date > ctx.today) throw new Invalid('date', 'future_date');
}
export function checkText(field: string, v: string, max: number, required = false) {
  if (required && !v.trim()) throw new Invalid(field, 'required');
  if (v.length > max) throw new Invalid(field, 'too_long');
}
export function checkPayments(payments: Payment[]): Payment[] {
  for (const p of payments) {
    if (!isPaymentMethod(p.method)) throw new Invalid('payments', 'invalid_format');
    if (!Number.isSafeInteger(p.amount) || p.amount < 0) throw new Invalid('payments', 'negative');
  }
  return payments.filter((p) => p.amount > 0);
}
export const paid = (payments: Payment[]) => sumBy(payments, (p) => p.amount);

/**
 * Runs a workflow and converts known failures into a Result. Validation problems never reach the
 * database because every commit happens in one transaction that is rolled back on any error.
 */
export async function run<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return ok(await fn());
  } catch (e) {
    if (e instanceof AppError) return fail(e);
    if (e instanceof Invalid) return invalid(e.field, e.reason);
    if (e instanceof StockError) return invalid(`stock:${e.productId}`, 'insufficient_stock');
    if (e instanceof PricingError) return invalid(e.reason, e.reason === 'qty' ? 'invalid_format' : 'exceeds_total');
    if (e instanceof PostingError || e instanceof UnbalancedEntryError || e instanceof MoneyError) return invalid('amount', 'invalid_format');
    throw e;
  }
}
