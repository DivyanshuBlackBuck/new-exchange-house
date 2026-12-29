/**
 * @jest-environment node
 *
 * Analytics come from the real books: gross profit uses the cost of units SOLD (unsold stock is not
 * a cost), cancelled sales are left out, pending is never counted as received, divisions separate.
 */
import { cash, must, rs, setup, TODAY } from '@/features/workflows/__tests__/helpers';
import { createSale } from '@/features/workflows/sales';
import { createPurchase } from '@/features/workflows/purchases';
import { recordExpense } from '@/features/workflows/money';
import { emptyParty, emptyProduct, saveParty, saveProduct } from '@/features/workflows/catalog';
import { voidDocument } from '@/features/workflows/documents';
import { loadAnalytics } from '../analytics';

const range = { start: TODAY - 5, end: TODAY };
const line = (productId: string, qty: number, unit: number) => ({ productId, qty, unitPaise: rs(unit), discountPaise: 0, taxBps: 0 });

describe('business analytics', () => {
  it('gross profit = revenue − cost of goods SOLD; net = gross − expenses; pending ≠ received', async () => {
    const t = await setup();
    const sofa = await t.product('Sofa', 10_000, 6_000, 0);
    const sup = must(await saveParty(t.ctx, 'party-s', null, emptyParty('supplier', 'Dealer', '')));
    const cust = must(await saveParty(t.ctx, 'party-c', null, emptyParty('customer', 'Ravi', '9876543210')));
    // Buy 5 sofas at ₹6,000 (₹30,000) but sell only 2 at ₹10,000.
    must(await createPurchase(t.ctx, { opId: 'p1', date: TODAY, supplierId: sup, billNumber: 'B1', extraCostPaise: 0, payments: [], lines: [{ productId: sofa, qty: 5, unitCostPaise: rs(6_000), taxBps: 0 }] }));
    must(await createSale(t.ctx, { opId: 's1', number: 'N1', date: TODAY, customerId: cust, lines: [line(sofa, 2, 10_000)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: cash(15_000) }));
    must(await recordExpense(t.ctx, { opId: 'e1', date: TODAY, categoryCode: 'rent', amountPaise: rs(1_000), method: 'cash', payee: 'Landlord', note: '' }));
    // A cancelled sale must not count.
    must(await createSale(t.ctx, { opId: 's2', number: 'N2', date: TODAY, customerId: null, lines: [line(sofa, 1, 10_000)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: cash(10_000) }));
    must(await voidDocument(t.ctx, { opId: 'v1', documentId: 's2', reason: 'mistake' }));

    const a = await loadAnalytics(t.repo, t.ledger, 'b1', range, null, 2);
    expect(a.pnl.revenue).toBe(rs(20_000));
    expect(a.pnl.costOfGoodsSold).toBe(rs(12_000)); // 2 sold × ₹6,000 — not the ₹30,000 bought
    expect(a.pnl.grossProfit).toBe(rs(8_000));
    expect(a.pnl.netProfit).toBe(rs(7_000));
    expect(a.sales).toMatchObject({ amount: rs(20_000), count: 1, qty: 2, received: rs(15_000), pending: rs(5_000) });
    expect(a.purchases).toMatchObject({ amount: rs(30_000), count: 1, qty: 5, supplierDue: rs(30_000) });
    expect(a.inventory).toMatchObject({ qty: 3, costValue: rs(18_000) });
    expect(a.customers.top[0]).toMatchObject({ name: 'Ravi', amount: rs(20_000) });
    expect(a.expenses.total).toBe(rs(1_000));
    expect(a.unknownCostUnits).toBe(0);
  });

  it('follows the furniture mode: New and Old never mix; Combined adds them once', async () => {
    const t = await setup();
    const sofa = await t.product('Sofa', 1_000, 500, 3);
    const bed = must(await saveProduct(t.old, { opId: 'b', data: { ...emptyProduct(), name: 'Bed', pricePaise: rs(800), costPaise: rs(300) }, openingQty: 2 }));
    must(await createSale(t.ctx, { opId: 'n1', number: 'N1', date: TODAY, customerId: null, lines: [line(sofa, 1, 1_000)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: cash(1_000) }));
    must(await createSale(t.old, { opId: 'o1', number: 'O1', date: TODAY, customerId: null, lines: [line(bed, 1, 800)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: cash(800) }));
    const [n, o, all] = await Promise.all([
      loadAnalytics(t.repo, t.ledger, 'b1', range, 'NEW', 2), loadAnalytics(t.repo, t.ledger, 'b1', range, 'OLD', 2), loadAnalytics(t.repo, t.ledger, 'b1', range, null, 2),
    ]);
    expect(n.sales.amount).toBe(rs(1_000));
    expect(o.sales.amount).toBe(rs(800));
    expect(all.sales.amount).toBe(rs(1_800));
    expect(all.pnl.grossProfit).toBe(n.pnl.grossProfit + o.pnl.grossProfit);
  });
});
