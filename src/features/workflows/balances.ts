import { ACCOUNTS } from '@/features/accounting/ledger';
import type { BusinessRepository } from '@/repositories/businessRepository';
import { type Paise, add, sub } from '@/utils/money';

const code = (k: keyof typeof ACCOUNTS) => ACCOUNTS[k].code;

async function net(repo: BusinessRepository, businessId: string, account: keyof typeof ACCOUNTS, partyId: string): Promise<Paise> {
  const rows = await repo.partyNets(businessId, code(account));
  return rows.find((r) => r.partyId === partyId)?.netPaise ?? 0;
}

/** Party balances, always from the ledger (never a stored number). Positive = amount outstanding. */
export const balances = {
  /** What the customer owes us (negative = we owe them / credit note). */
  customerDue: (repo: BusinessRepository, bid: string, partyId: string) => net(repo, bid, 'RECEIVABLES', partyId),
  /** Unused advance we hold for the customer. */
  customerAdvance: async (repo: BusinessRepository, bid: string, partyId: string) => -(await net(repo, bid, 'CUSTOMER_ADVANCES', partyId)) || 0,
  /** What we owe a supplier / second-hand seller. */
  supplierDue: async (repo: BusinessRepository, bid: string, partyId: string) => -(await net(repo, bid, 'PAYABLES', partyId)) || 0,
  /** What we owe a consignment owner, in total or for one consignment. */
  async ownerDue(repo: BusinessRepository, bid: string, partyId: string, consignmentId: string | null = null): Promise<Paise> {
    if (!consignmentId) return -(await net(repo, bid, 'OWNER_PAYABLE', partyId)) || 0;
    const rows = await repo.tagNets(bid, code('OWNER_PAYABLE'), partyId);
    return -(rows.find((r) => r.tag === consignmentId)?.netPaise ?? 0) || 0;
  },
  /** Balance per party on an account, in the account's normal direction (asset +, liability +). */
  async allParties(repo: BusinessRepository, bid: string, account: 'RECEIVABLES' | 'PAYABLES' | 'OWNER_PAYABLE' | 'CUSTOMER_ADVANCES'): Promise<Map<string, Paise>> {
    const sign = account === 'RECEIVABLES' ? 1 : -1;
    const m = new Map<string, Paise>();
    for (const r of await repo.partyNets(bid, code(account))) if (r.partyId) m.set(r.partyId, sign * r.netPaise || 0);
    return m;
  },
};

export interface OpenDoc { id: string; day: number; createdAtMillis: number; amount: Paise }
export interface DocDue { id: string; original: Paise; due: Paise }

/**
 * Per-invoice (or per-bill) dues. Payments tagged to a document reduce that document first; the
 * rest ("on account") settles the oldest documents first (FIFO). The sum of dues always equals the
 * party's ledger balance when that balance is positive.
 */
export function allocateDues(docs: OpenDoc[], taggedNet: Map<string, Paise>, untaggedNet: Paise): DocDue[] {
  const sorted = [...docs].sort((a, b) => a.day - b.day || a.createdAtMillis - b.createdAtMillis);
  const out = sorted.map((d) => ({ id: d.id, original: d.amount, due: Math.max(0, taggedNet.get(d.id) ?? 0) }));
  // Over-payment tagged to one invoice is available to settle others.
  let pool = sub(0, untaggedNet);
  for (const d of sorted) {
    const t = taggedNet.get(d.id) ?? 0;
    if (t < 0) pool = add(pool, -t);
  }
  for (const o of out) {
    if (pool <= 0) break;
    const take = Math.min(pool, o.due);
    o.due = sub(o.due, take);
    pool = sub(pool, take);
  }
  return out;
}

/** Dues per document for one party on a control account (RECEIVABLES for invoices, PAYABLES for bills). */
export async function documentDues(repo: BusinessRepository, bid: string, partyId: string, account: 'RECEIVABLES' | 'PAYABLES', docs: OpenDoc[]) {
  const sign = account === 'RECEIVABLES' ? 1 : -1;
  const rows = await repo.tagNets(bid, code(account), partyId);
  const ids = new Set(docs.map((d) => d.id));
  const tagged = new Map<string, Paise>();
  let untagged = 0;
  for (const r of rows) {
    const v = sign * r.netPaise;
    if (r.tag && ids.has(r.tag)) tagged.set(r.tag, add(tagged.get(r.tag) ?? 0, v));
    else untagged = add(untagged, v);
  }
  return allocateDues(docs, tagged, untagged);
}
