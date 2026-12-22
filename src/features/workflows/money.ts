import { type PaymentMethod, isPaymentMethod, paymentAccount } from '@/features/accounting/ledger';
import { type Payment, PostingRules, type AllocationMode, AllocationError, allocateShared } from '@/features/accounting/postingRules';
import { EXPENSE_CATEGORIES } from '@/features/documents/types';
import { can, canPostEntry } from '@/types/roles';
import type { EpochDay } from '@/utils/dates';
import type { Paise } from '@/utils/money';
import { type Ctx, Invalid, assertBothDivisions, checkDate, checkPayments, checkText, deny, metaOf, paid, run, txDivision } from './context';

/** Valid category codes: built-in ones plus the business's own (records). */
async function isCategory(ctx: Ctx, code: string) {
  if ((EXPENSE_CATEGORIES as readonly string[]).includes(code)) return true;
  return (await ctx.repo.listRecords(ctx.businessId, 'expense_category')).some((c) => c.data.code === code);
}

/** Shop expense paid from Cash / Bank / UPI / card. Reduces profit (unlike stock purchases). */
export function recordExpense(ctx: Ctx, e: { opId: string; date: EpochDay; categoryCode: string; amountPaise: Paise; method: PaymentMethod; payee: string; note: string }) {
  return run(async () => {
    if (!can(ctx.role, 'manage_expenses') || !canPostEntry(ctx.role, 'expense')) throw deny();
    checkDate(ctx, e.date);
    if (!Number.isSafeInteger(e.amountPaise) || e.amountPaise <= 0) throw new Invalid('amount', 'required');
    if (!isPaymentMethod(e.method)) throw new Invalid('method', 'invalid_format');
    if (!(await isCategory(ctx, e.categoryCode))) throw new Invalid('category', 'required');
    checkText('payee', e.payee, 80);
    checkText('note', e.note, 300);
    const narration = [e.payee.trim(), e.note.trim()].filter(Boolean).join(' — ');
    // A division's own expense (e.g. old-furniture repairs workshop): only that division's P&L.
    const division = txDivision(ctx);
    const entry = PostingRules.expense(metaOf(ctx, e.opId, e.date, null, narration, division), e.categoryCode, e.amountPaise, e.method);
    await ctx.repo.commit({
      opId: e.opId, businessId: ctx.businessId, userId: ctx.uid, action: 'expense.create', entries: [entry],
      audit: { recordType: 'expense', recordId: e.opId, after: { category: e.categoryCode, amount: e.amountPaise } },
    });
    return { id: e.opId };
  });
}

/** Moves money between Cash, Bank and UPI. Not income, not expense. */
export function transferMoney(ctx: Ctx, t: { opId: string; date: EpochDay; from: PaymentMethod; to: PaymentMethod; amountPaise: Paise; note: string }) {
  return run(async () => {
    if (!can(ctx.role, 'manage_accounting') || !canPostEntry(ctx.role, 'transfer')) throw deny();
    checkDate(ctx, t.date);
    if (paymentAccount(t.from) === paymentAccount(t.to)) throw new Invalid('to', 'same_account');
    if (!Number.isSafeInteger(t.amountPaise) || t.amountPaise <= 0) throw new Invalid('amount', 'required');
    checkText('note', t.note, 300);
    assertBothDivisions(ctx);
    const entry = PostingRules.transfer(metaOf(ctx, t.opId, t.date, null, t.note.trim(), 'SHARED'), t.from, t.to, t.amountPaise);
    await ctx.repo.commit({
      opId: t.opId, businessId: ctx.businessId, userId: ctx.uid, action: 'transfer.create', entries: [entry],
      audit: { recordType: 'transfer', recordId: t.opId, after: { from: t.from, to: t.to, amount: t.amountPaise } },
    });
    return { id: t.opId };
  });
}

/** Owner's capital introduced (in) or drawings (out). Equity — never income or expense. */
export function ownerFunds(ctx: Ctx, f: { opId: string; date: EpochDay; kind: 'capital' | 'drawings'; payments: Payment[]; note: string }) {
  return run(async () => {
    if (!can(ctx.role, 'manage_accounting') || !canPostEntry(ctx.role, f.kind)) throw deny();
    checkDate(ctx, f.date);
    const payments = checkPayments(f.payments);
    if (paid(payments) <= 0) throw new Invalid('amount', 'required');
    checkText('note', f.note, 300);
    assertBothDivisions(ctx);
    const meta = metaOf(ctx, f.opId, f.date, null, f.note.trim(), 'SHARED');
    const entry = f.kind === 'capital' ? PostingRules.capital(meta, payments) : PostingRules.drawings(meta, payments);
    await ctx.repo.commit({
      opId: f.opId, businessId: ctx.businessId, userId: ctx.uid, action: `${f.kind}.create`, entries: [entry],
      audit: { recordType: f.kind, recordId: f.opId, after: { amount: paid(payments) } },
    });
    return { id: f.opId };
  });
}

/**
 * A shared business expense (shop rent, electricity, internet, common salaries…) split between
 * NEW and OLD furniture. Recorded ONCE: one payment from the shop's money, each division's P&L
 * carries only its allocated share, and the combined P&L counts the full amount exactly once.
 */
export function recordSharedExpense(ctx: Ctx, e: {
  opId: string; date: EpochDay; categoryCode: string; amountPaise: Paise; method: PaymentMethod; payee: string; note: string;
  mode: AllocationMode; /** percent: basis points (6000 = 60 %); fixed: paise. Ignored for equal. */ value?: { NEW: number; OLD: number };
}) {
  return run(async () => {
    if (!can(ctx.role, 'manage_expenses') || !canPostEntry(ctx.role, 'expense')) throw deny();
    assertBothDivisions(ctx);
    checkDate(ctx, e.date);
    if (!Number.isSafeInteger(e.amountPaise) || e.amountPaise <= 0) throw new Invalid('amount', 'required');
    if (!isPaymentMethod(e.method)) throw new Invalid('method', 'invalid_format');
    if (!(await isCategory(ctx, e.categoryCode))) throw new Invalid('category', 'required');
    checkText('payee', e.payee, 80);
    checkText('note', e.note, 300);
    let split;
    try {
      split = allocateShared(e.amountPaise, e.mode, e.value);
    } catch (err) {
      if (err instanceof AllocationError) throw new Invalid('allocation', err.message === 'fixed_sum' || err.message === 'percent_sum' ? 'mismatch' : 'invalid_format');
      throw err;
    }
    const narration = [e.payee.trim(), e.note.trim()].filter(Boolean).join(' — ');
    const entry = PostingRules.sharedExpense(metaOf(ctx, e.opId, e.date, null, narration, 'SHARED'), e.categoryCode, split, e.method);
    await ctx.repo.commit({
      opId: e.opId, businessId: ctx.businessId, userId: ctx.uid, action: 'expense.shared', entries: [entry],
      // The audit record keeps the original amount and how it was allocated.
      audit: { recordType: 'expense', recordId: e.opId, after: { category: e.categoryCode, amount: e.amountPaise, mode: e.mode, NEW: split.NEW, OLD: split.OLD } },
    });
    return { id: e.opId, split };
  });
}
