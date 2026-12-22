import { createTestDb } from '@/database/testDb';
import { createBusinessRepository } from '@/repositories/businessRepository';
import { createLedgerRepository } from '@/repositories/ledgerRepository';
import { position, profitAndLoss } from '@/features/accounting/calculator';
import type { Role } from '@/types/roles';
import type { Division } from '@/features/accounting/ledger';
import type { Result } from '@/types/models';
import { epochDayOf } from '@/utils/dates';
import { rupees } from '@/utils/money';
import type { Ctx } from '../context';
import { emptyProduct, saveProduct } from '../catalog';

export const TODAY = epochDayOf(2026, 12, 7);
export const rs = rupees;
export const cash = (r: number) => [{ method: 'cash' as const, amount: rs(r) }];

/** Unwraps a Result, failing the test with the error details. */
export function must<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`Expected ok, got ${r.error.code} ${r.error.field ?? ''} ${r.error.reason ?? ''}`);
  return r.value;
}

let clock = 1_700_000_000_000;
export async function setup(role: Role = 'owner', businessId = 'b1') {
  const db = await createTestDb();
  const repo = createBusinessRepository(db, () => undefined, () => ++clock);
  const ledger = createLedgerRepository(db, () => undefined, () => ++clock);
  let op = 0;
  const ctxFor = (r: Role | null, uid = `u-${r}`, division: Division | null = 'NEW', divisions: Division[] = ['NEW', 'OLD']): Ctx => ({
    repo, businessId, uid, role: r, today: TODAY, invoicePrefix: 'NEH', lowStockThreshold: 2, now: () => ++clock, division, divisions,
  });
  const ctx = ctxFor(role, 'owner');
  /** The same owner working in the OLD furniture division. */
  const old = ctxFor(role, 'owner', 'OLD');
  const nets = async () => ledger.nets(businessId, null, TODAY, null);
  return {
    db, repo, ledger, ctx, old, ctxFor,
    opId: () => `op-${++op}`,
    nets,
    pnl: async () => profitAndLoss(await nets()),
    pos: async () => position(await nets()),
    /** Σ debits == Σ credits over the whole ledger. */
    async trial() {
      const rows = await repo.accountTotals(businessId, TODAY + 1000);
      return { d: rows.reduce((a, r) => a + r.debitPaise, 0), c: rows.reduce((a, r) => a + r.creditPaise, 0) };
    },
    async product(name: string, price: number, cost: number, qty = 0, extra: Record<string, unknown> = {}) {
      return must(await saveProduct(ctx, { opId: `p-${name}-${++op}`, data: { ...emptyProduct(), name, pricePaise: rs(price), costPaise: rs(cost), ...extra }, openingQty: qty }));
    },
    stock: (productId: string) => repo.stockOf(businessId, productId),
  };
}
