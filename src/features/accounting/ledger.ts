import { type Paise, sumBy } from '@/utils/money';
import type { EpochDay } from '@/utils/dates';

/**
 * Double-entry bookkeeping core (translated from the Phase-1 Kotlin implementation).
 *
 * Every financial event is ONE immutable JournalEntry whose lines balance (Σ debit = Σ credit).
 * All dashboard/report figures are computed from these lines. Corrections are explicit reversal
 * entries — history is never edited or deleted.
 *
 * Structural guarantees: consignment owner money is a LIABILITY line (never revenue); paying the
 * owner settles that liability (never an expense); credit sales go to Receivables (not cash);
 * GST collected is a liability; transfers between Cash/Bank/UPI touch no P&L account.
 */
export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';

/** Chart of accounts. Codes are persisted (SQLite + Firestore) and must never change. */
export const ACCOUNTS = {
  CASH: { code: '1000', type: 'asset' },
  BANK: { code: '1010', type: 'asset' },
  UPI: { code: '1020', type: 'asset' },
  RECEIVABLES: { code: '1100', type: 'asset' },
  INVENTORY: { code: '1200', type: 'asset' }, // shop-owned stock only
  GST_INPUT: { code: '1300', type: 'asset' },
  SUPPLIER_ADVANCES: { code: '1400', type: 'asset' },
  PAYABLES: { code: '2000', type: 'liability' }, // suppliers & second-hand sellers
  OWNER_PAYABLE: { code: '2100', type: 'liability' }, // consignment owners
  GST_OUTPUT: { code: '2200', type: 'liability' },
  CUSTOMER_ADVANCES: { code: '2300', type: 'liability' },
  CAPITAL: { code: '3000', type: 'equity' },
  DRAWINGS: { code: '3100', type: 'equity' },
  /**
   * Inter-division account: keeps EACH division's books balanced when money is pooled (e.g. a
   * shared expense paid once from the shop's cash). It always nets to zero in the combined books.
   */
  INTER_DIVISION: { code: '3500', type: 'equity' },
  OPENING_BALANCE_EQUITY: { code: '3900', type: 'equity' },
  SALES_REVENUE: { code: '4000', type: 'income' },
  CONSIGNMENT_COMMISSION: { code: '4100', type: 'income' },
  DELIVERY_INCOME: { code: '4200', type: 'income' },
  OTHER_INCOME: { code: '4900', type: 'income' },
  COST_OF_GOODS_SOLD: { code: '5000', type: 'expense' },
  STOCK_LOSS: { code: '5100', type: 'expense' },
  OPERATING_EXPENSES: { code: '6000', type: 'expense' },
} as const satisfies Record<string, { code: string; type: AccountType }>;

export type AccountKey = keyof typeof ACCOUNTS;
export type AccountCode = (typeof ACCOUNTS)[AccountKey]['code'];
const BY_CODE = new Map<string, AccountKey>(Object.entries(ACCOUNTS).map(([k, v]) => [v.code, k as AccountKey]));
export const accountByCode = (code: string): AccountKey | undefined => BY_CODE.get(code);
export const isDebitNormal = (key: AccountKey) => ACCOUNTS[key].type === 'asset' || ACCOUNTS[key].type === 'expense';

/**
 * How money moves. Card payments settle into the bank account (tagged `card` on the line so
 * reports can still tell them apart). "Credit" is not a method: it is the unpaid remainder,
 * booked to Receivables / Payables.
 */
/**
 * New Exchange House is ONE business with TWO independent divisions. Every journal line belongs to
 * exactly one division; SHARED holds pooled business money and owner equity (opening balances,
 * capital, drawings, transfers, payment of shared expenses). Codes are persisted — never rename.
 */
export type Division = 'NEW' | 'OLD';
export type DivisionScope = Division | 'SHARED';
export const DIVISIONS: Division[] = ['NEW', 'OLD'];
export const isDivision = (v: unknown): v is Division => v === 'NEW' || v === 'OLD';
export const isDivisionScope = (v: unknown): v is DivisionScope => v === 'NEW' || v === 'OLD' || v === 'SHARED';

export type PaymentMethod = 'cash' | 'upi' | 'bank' | 'card';
/** The three money accounts (opening balances, transfers, cash/bank books). */
export const PAYMENT_METHODS: PaymentMethod[] = ['cash', 'bank', 'upi'];
/** Tenders accepted at the counter and for payments. */
export const TENDER_METHODS: PaymentMethod[] = ['cash', 'upi', 'card', 'bank'];
export const paymentAccount = (m: PaymentMethod): AccountKey => (m === 'cash' ? 'CASH' : m === 'upi' ? 'UPI' : 'BANK');
export const isPaymentMethod = (v: unknown): v is PaymentMethod => v === 'cash' || v === 'upi' || v === 'bank' || v === 'card';
export const MONEY_ACCOUNTS: AccountKey[] = ['CASH', 'BANK', 'UPI'];

/** Entry types. Codes are persisted and checked by firestore.rules (who may post what). */
export const ENTRY_TYPES = [
  'opening_balance', 'capital', 'drawings', 'purchase', 'purchase_return', 'supplier_payment', 'second_hand_purchase',
  'sale', 'sale_return', 'customer_receipt', 'refund', 'consignment_payout', 'expense', 'transfer', 'stock_adjustment',
  'reversal', 'refurbishment',
] as const;
export type EntryType = (typeof ENTRY_TYPES)[number];
export const isEntryType = (v: string): v is EntryType => (ENTRY_TYPES as readonly string[]).includes(v);

export interface JournalLine {
  account: AccountKey;
  debit: Paise;
  credit: Paise;
  /** Customer / supplier / consignment-owner id for sub-ledger balances. */
  partyId?: string | null;
  /** Dimension, e.g. expense category code (never translated text). */
  tag?: string | null;
  /** Division of this line; defaults to the entry's division. */
  division?: DivisionScope;
}

export interface JournalEntry {
  id: string;
  businessId: string;
  branchId: string;
  /** Division the transaction belongs to (SHARED for pooled money and shared expenses). */
  division: DivisionScope;
  type: EntryType;
  date: EpochDay;
  /** Headline document amount (invoice total, purchase total…). */
  amount: Paise;
  lines: JournalLine[];
  sourceId?: string | null;
  narration: string;
  reversesEntryId?: string | null;
  createdBy: string;
  createdAtMillis: number;
}

export const totalDebit = (e: Pick<JournalEntry, 'lines'>) => sumBy(e.lines, (l) => l.debit);
export const totalCredit = (e: Pick<JournalEntry, 'lines'>) => sumBy(e.lines, (l) => l.credit);
export const lineNet = (l: JournalLine): Paise => l.debit - l.credit;
export const lineDivision = (e: Pick<JournalEntry, 'division'>, l: JournalLine): DivisionScope => l.division ?? e.division;

export class UnbalancedEntryError extends Error {}
export const MAX_LINES = 200;

/** Throws if the entry would corrupt the books. */
export function validateEntry(e: JournalEntry): void {
  if (e.lines.length < 2) throw new UnbalancedEntryError('An entry needs at least two lines');
  if (e.lines.length > MAX_LINES) throw new UnbalancedEntryError('Too many lines');
  e.lines.forEach((l, i) => {
    if (!Number.isSafeInteger(l.debit) || !Number.isSafeInteger(l.credit)) throw new UnbalancedEntryError(`Line ${i} amount is not whole paise`);
    if (l.debit < 0 || l.credit < 0) throw new UnbalancedEntryError(`Line ${i} has a negative amount`);
    if (l.debit > 0 === l.credit > 0) throw new UnbalancedEntryError(`Line ${i} must have exactly one of debit or credit`);
  });
  if (totalDebit(e) !== totalCredit(e)) throw new UnbalancedEntryError(`Debits ${totalDebit(e)} != credits ${totalCredit(e)}`);
  if (!isDivisionScope(e.division)) throw new UnbalancedEntryError('Entry needs a division');
  // Each division's own books must balance too (so division trial balances always balance).
  const per = new Map<DivisionScope, number>();
  for (const l of e.lines) {
    const d = l.division ?? e.division;
    if (!isDivisionScope(d)) throw new UnbalancedEntryError('Line has an invalid division');
    per.set(d, (per.get(d) ?? 0) + l.debit - l.credit);
  }
  for (const [d, net] of per) if (net !== 0) throw new UnbalancedEntryError(`Division ${d} does not balance`);
  if (!Number.isSafeInteger(e.amount) || e.amount < 0) throw new UnbalancedEntryError('Amount must be non-negative whole paise');
  if (e.type === 'reversal' && !e.reversesEntryId) throw new UnbalancedEntryError('A reversal must reference the entry it reverses');
}
