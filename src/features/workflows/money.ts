import { type PaymentMethod, isPaymentMethod, paymentAccount } from '@/features/accounting/ledger';
import { type Payment, PostingRules } from '@/features/accounting/postingRules';
import { EXPENSE_CATEGORIES } from '@/features/documents/types';
import { can, canPostEntry } from '@/types/roles';
import type { EpochDay } from '@/utils/dates';
import type { Paise } from '@/utils/money';
import { type Ctx, Invalid, checkDate, checkPayments, checkText, deny, metaOf, paid, run } from './context';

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
    const entry = PostingRules.expense(metaOf(ctx, e.opId, e.date, null, narration), e.categoryCode, e.amountPaise, e.method);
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
    const entry = PostingRules.transfer(metaOf(ctx, t.opId, t.date, null, t.note.trim()), t.from, t.to, t.amountPaise);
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
    const meta = metaOf(ctx, f.opId, f.date, null, f.note.trim());
    const entry = f.kind === 'capital' ? PostingRules.capital(meta, payments) : PostingRules.drawings(meta, payments);
    await ctx.repo.commit({
      opId: f.opId, businessId: ctx.businessId, userId: ctx.uid, action: `${f.kind}.create`, entries: [entry],
      audit: { recordType: f.kind, recordId: f.opId, after: { amount: paid(payments) } },
    });
    return { id: f.opId };
  });
}
