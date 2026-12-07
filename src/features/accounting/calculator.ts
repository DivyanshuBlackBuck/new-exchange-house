import { type Paise, add, sub } from '@/utils/money';
import { ACCOUNTS, type AccountKey, type AccountType, type JournalEntry, isDebitNormal, lineNet } from './ledger';

const ACCOUNTS_ORDER = Object.keys(ACCOUNTS) as AccountKey[];

/** Net debit (debit − credit) of one account, optionally per party. */
export interface AccountNet { account: AccountKey; net: Paise; partyId?: string | null }

/** Profit & loss. Each measure is distinct so "sales", "revenue", "cash received" and "profit" are never confused. */
export interface ProfitAndLoss {
  /** Shop revenue = owned-goods sales + consignment commission (NOT the owner's share). */
  revenue: Paise;
  salesRevenue: Paise;
  consignmentCommission: Paise;
  costOfGoodsSold: Paise;
  grossProfit: Paise;
  operatingExpenses: Paise;
  stockLoss: Paise;
  otherIncome: Paise;
  netProfit: Paise;
}

export interface FinancialPosition {
  cash: Paise; bank: Paise; upi: Paise; totalMoney: Paise;
  receivables: Paise; inventoryValue: Paise; payables: Paise; ownerPayable: Paise; gstPayable: Paise; customerAdvances: Paise;
}

function totals(nets: AccountNet[]): Map<AccountKey, Paise> {
  const m = new Map<AccountKey, Paise>();
  for (const n of nets) m.set(n.account, add(m.get(n.account) ?? 0, n.net));
  return m;
}

export function profitAndLoss(nets: AccountNet[]): ProfitAndLoss {
  const t = totals(nets);
  const income = (a: AccountKey) => -(t.get(a) ?? 0) || 0;
  const expense = (a: AccountKey) => t.get(a) ?? 0;
  const salesRevenue = income('SALES_REVENUE');
  const consignmentCommission = income('CONSIGNMENT_COMMISSION');
  const revenue = add(salesRevenue, consignmentCommission);
  const costOfGoodsSold = expense('COST_OF_GOODS_SOLD');
  const grossProfit = sub(revenue, costOfGoodsSold);
  const operatingExpenses = expense('OPERATING_EXPENSES');
  const stockLoss = expense('STOCK_LOSS');
  const otherIncome = add(income('DELIVERY_INCOME'), income('OTHER_INCOME'));
  return {
    revenue, salesRevenue, consignmentCommission, costOfGoodsSold, grossProfit, operatingExpenses, stockLoss, otherIncome,
    netProfit: add(sub(sub(grossProfit, operatingExpenses), stockLoss), otherIncome),
  };
}

export function position(nets: AccountNet[]): FinancialPosition {
  const t = totals(nets);
  const asset = (a: AccountKey) => t.get(a) ?? 0;
  const liability = (a: AccountKey) => -(t.get(a) ?? 0) || 0;
  const cash = asset('CASH'), bank = asset('BANK'), upi = asset('UPI');
  return {
    cash, bank, upi, totalMoney: add(add(cash, bank), upi),
    receivables: asset('RECEIVABLES'),
    inventoryValue: asset('INVENTORY'),
    payables: liability('PAYABLES'),
    ownerPayable: liability('OWNER_PAYABLE'),
    gstPayable: sub(liability('GST_OUTPUT'), asset('GST_INPUT')),
    customerAdvances: liability('CUSTOMER_ADVANCES'),
  };
}

/** One party's sub-ledger balance on a control account, in the account's normal direction. */
export function partyBalance(nets: AccountNet[], account: AccountKey, partyId: string): Paise {
  let net = 0;
  for (const n of nets) if (n.account === account && n.partyId === partyId) net = add(net, n.net);
  return isDebitNormal(account) ? net : -net || 0;
}

/** Aggregates raw entries in memory (tests and small calculations). */
export function netsOf(entries: JournalEntry[], byParty = false): AccountNet[] {
  const m = new Map<string, AccountNet>();
  for (const l of entries.flatMap((e) => e.lines)) {
    const party = byParty ? l.partyId ?? null : null;
    const key = `${l.account}|${party}`;
    const cur = m.get(key);
    m.set(key, { account: l.account, partyId: party, net: add(cur?.net ?? 0, lineNet(l)) });
  }
  return [...m.values()];
}

export interface TrialBalanceRow { account: AccountKey; debit: Paise; credit: Paise }
export interface TrialBalance { rows: TrialBalanceRow[]; totalDebit: Paise; totalCredit: Paise; balanced: boolean }

/** Closing balance of each account shown on its normal side. Totals must be equal. */
export function trialBalance(nets: AccountNet[]): TrialBalance {
  const t = totals(nets);
  const rows: TrialBalanceRow[] = [];
  for (const [account, net] of t) {
    if (net === 0) continue;
    rows.push({ account, debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0 });
  }
  rows.sort((a, b) => ACCOUNTS_ORDER.indexOf(a.account) - ACCOUNTS_ORDER.indexOf(b.account));
  const totalDebit = rows.reduce((s, r) => add(s, r.debit), 0);
  const totalCredit = rows.reduce((s, r) => add(s, r.credit), 0);
  return { rows, totalDebit, totalCredit, balanced: totalDebit === totalCredit };
}

export interface BalanceSheetLine { account: AccountKey; amount: Paise }
export interface BalanceSheet {
  assets: BalanceSheetLine[]; liabilities: BalanceSheetLine[]; equity: BalanceSheetLine[];
  /** Profit/loss not yet closed to capital (all income − expenses to date). */
  retainedProfit: Paise;
  totalAssets: Paise; totalLiabilities: Paise; totalEquity: Paise;
  /** Assets = Liabilities + Equity (always true for balanced books). */
  balanced: boolean;
}

export function balanceSheet(nets: AccountNet[]): BalanceSheet {
  const t = totals(nets);
  const pick = (type: AccountType, sign: 1 | -1) =>
    ACCOUNTS_ORDER.filter((k) => ACCOUNTS[k].type === type && (t.get(k) ?? 0) !== 0).map((k) => ({ account: k, amount: sign * (t.get(k) ?? 0) || 0 }));
  const assets = pick('asset', 1), liabilities = pick('liability', -1), equity = pick('equity', -1);
  let retainedProfit = 0;
  for (const k of ACCOUNTS_ORDER) {
    const ty = ACCOUNTS[k].type;
    if (ty === 'income' || ty === 'expense') retainedProfit = sub(retainedProfit, t.get(k) ?? 0);
  }
  const sumL = (l: BalanceSheetLine[]) => l.reduce((s, x) => add(s, x.amount), 0);
  const totalAssets = sumL(assets), totalLiabilities = sumL(liabilities), totalEquity = add(sumL(equity), retainedProfit);
  return { assets, liabilities, equity, retainedProfit, totalAssets, totalLiabilities, totalEquity, balanced: totalAssets === add(totalLiabilities, totalEquity) };
}
