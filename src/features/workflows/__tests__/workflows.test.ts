/**
 * @jest-environment node
 *
 * End-to-end business workflows on a real SQLite engine (sql.js): every operation goes through the
 * same atomic commit the app uses, and the books are checked after each scenario.
 */
import { priceInvoice, averageCost } from '@/features/sales/pricing';
import { ACCOUNTS } from '@/features/accounting/ledger';
import { allocate, mulDivRound } from '@/utils/money';
import { cash, must, rs, setup, TODAY } from './helpers';
import { createSale, createSaleReturn, receivePayment, refundCustomer, takeAdvance } from '../sales';
import { createPurchase, createPurchaseReturn, createSecondHandPurchase, paySupplier } from '../purchases';
import { consignmentSummary, createConsignment, payOwner, returnConsignment } from '../consignment';
import { recordExpense, transferMoney, ownerFunds } from '../money';
import { adjustStock, saveParty, emptyParty, saveProduct, emptyProduct } from '../catalog';
import { reverseEntry, voidDocument } from '../documents';
import { balances, documentDues, allocateDues } from '../balances';
import { saveOrder, setOrderStatus } from '../orders';
import { PostingRules } from '@/features/accounting/postingRules';

const line = (productId: string, qty: number, unit: number, extra: Partial<{ discountPaise: number; taxBps: number }> = {}) =>
  ({ productId, qty, unitPaise: rs(unit), discountPaise: 0, taxBps: 0, ...extra });

async function customer(t: Awaited<ReturnType<typeof setup>>, name = 'Anita') {
  return must(await saveParty(t.ctx, t.opId(), null, emptyParty('customer', name, '9876543210')));
}
async function supplier(t: Awaited<ReturnType<typeof setup>>, name = 'Sharma Furniture') {
  return must(await saveParty(t.ctx, t.opId(), null, emptyParty('supplier', name)));
}

describe('pricing (exact integer paise)', () => {
  it('computes discounts, GST and totals exactly', () => {
    const p = priceInvoice([{ qty: 2, unitPaise: rs(1_000), discountPaise: rs(100), taxBps: 1800 }, { qty: 1, unitPaise: rs(333.33), taxBps: 500 }], rs(50), rs(200));
    expect(p.gross).toBe(rs(2_333.33));
    expect(p.discount).toBe(rs(150));
    expect(p.net).toBe(p.gross - p.discount);
    expect(p.lines.reduce((a, l) => a + l.discount, 0)).toBe(rs(150)); // invoice discount fully allocated
    expect(p.total).toBe(p.net + p.tax + rs(200));
    for (const l of p.lines) expect(Number.isInteger(l.tax)).toBe(true);
  });
  it('allocates without losing a paisa and rounds half-up exactly', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(rs(10), [0, 0])).toEqual([rs(10), 0]);
    expect(mulDivRound(5, 1, 2)).toBe(3);
    expect(mulDivRound(1_000_00, 1800, 10_000)).toBe(18_000);
    expect(averageCost(2, rs(100), 2, rs(300))).toBe(rs(125));
    expect(averageCost(0, rs(999), 3, rs(100))).toBe(3333);
  });
  it('rejects invalid input', () => {
    expect(() => priceInvoice([{ qty: 0, unitPaise: 100 }])).toThrow();
    expect(() => priceInvoice([{ qty: 1, unitPaise: 100 }], 101)).toThrow();
    expect(() => priceInvoice([{ qty: 1, unitPaise: 100, taxBps: 5000 }])).toThrow();
  });
});

describe('purchases, stock and valuation', () => {
  it('purchase on credit adds stock, capitalises transport, updates average cost and creates a payable', async () => {
    const t = await setup();
    const chair = await t.product('Chair', 1_500, 0);
    const sup = await supplier(t);
    const r = must(await createPurchase(t.ctx, {
      opId: t.opId(), date: TODAY, supplierId: sup, billNumber: 'B-77', extraCostPaise: rs(200), payments: cash(1_000),
      lines: [
        { productId: chair, qty: 4, unitCostPaise: rs(800), taxBps: 0 },
        { productId: null, newProduct: { ...emptyProduct(), name: 'Table', pricePaise: rs(5_000) }, qty: 1, unitCostPaise: rs(3_200), taxBps: 1800 },
      ],
    }));
    expect(r.total).toBe(rs(3_200 + 3_200 + 200 + 576));
    expect(await t.stock(chair)).toBe(4);
    const p = (await t.repo.getRecord<'product'>(chair))!;
    expect(p.data.costPaise).toBe(rs(825)); // (3200 + 100 transport share) / 4
    const pos = await t.pos();
    expect(pos.inventoryValue).toBe(rs(6_600)); // goods + transport (asset, not expense)
    expect(pos.payables).toBe(r.total - rs(1_000));
    expect(pos.cash).toBe(rs(-1_000));
    expect((await t.pnl()).netProfit).toBe(0); // buying stock is not an expense
    expect(await balances.supplierDue(t.repo, 'b1', sup)).toBe(r.due);
    const tb = await t.trial();
    expect(tb.d).toBe(tb.c);
  });

  it('stock value per product (ledger tags) adds up to the Inventory account', async () => {
    const t = await setup();
    const a = await t.product('Sofa', 20_000, 12_000, 2);
    const b = await t.product('Bed', 30_000, 18_000, 1);
    must(await createSale(t.ctx, { opId: t.opId(), number: 'N1', date: TODAY, customerId: null, lines: [line(a, 1, 20_000)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: cash(20_000) }));
    const byTag = await t.repo.tagNets('b1', ACCOUNTS.INVENTORY.code);
    const total = byTag.reduce((s, r) => s + r.netPaise, 0);
    expect(total).toBe((await t.pos()).inventoryValue);
    expect(byTag.find((r) => r.tag === a)?.netPaise).toBe(rs(12_000));
    expect(byTag.find((r) => r.tag === b)?.netPaise).toBe(rs(18_000));
    expect(await t.stock(a)).toBe(1);
  });

  it('supplier payments reduce the payable and cannot exceed it; purchase return reduces stock and payable', async () => {
    const t = await setup();
    const sup = await supplier(t);
    const lamp = await t.product('Lamp', 900, 0);
    const pur = must(await createPurchase(t.ctx, { opId: t.opId(), date: TODAY, supplierId: sup, billNumber: 'X', extraCostPaise: 0, payments: [], lines: [{ productId: lamp, qty: 3, unitCostPaise: rs(500), taxBps: 0 }] }));
    expect(await balances.supplierDue(t.repo, 'b1', sup)).toBe(rs(1_500));
    const over = await paySupplier(t.ctx, { opId: t.opId(), supplierId: sup, payments: cash(2_000), date: TODAY });
    expect(over.ok || over.error.reason).toBe('exceeds_due');
    must(await paySupplier(t.ctx, { opId: t.opId(), supplierId: sup, payments: cash(600), date: TODAY, billId: pur.id }));
    expect(await balances.supplierDue(t.repo, 'b1', sup)).toBe(rs(900));
    must(await createPurchaseReturn(t.ctx, { opId: t.opId(), purchaseId: pur.id, date: TODAY, lines: [{ productId: lamp, qty: 1 }], refunds: [], reason: 'broken' }));
    expect(await t.stock(lamp)).toBe(2);
    expect(await balances.supplierDue(t.repo, 'b1', sup)).toBe(rs(400));
    expect((await t.pos()).inventoryValue).toBe(rs(1_000));
    const tooMany = await createPurchaseReturn(t.ctx, { opId: t.opId(), purchaseId: pur.id, date: TODAY, lines: [{ productId: lamp, qty: 3 }], refunds: [], reason: '' });
    expect(tooMany.ok).toBe(false);
  });

  it('stock adjustments: loss is an expense at cost; consignment goods carry no value', async () => {
    const t = await setup();
    const p = await t.product('Stool', 500, 300, 5);
    must(await adjustStock(t.ctx, { opId: t.opId(), productId: p, qtyDelta: -2, reason: 'damage', notes: 'water', date: TODAY }));
    expect(await t.stock(p)).toBe(3);
    expect((await t.pnl()).stockLoss).toBe(rs(600));
    expect((await t.pos()).inventoryValue).toBe(rs(900));
    const neg = await adjustStock(t.ctx, { opId: t.opId(), productId: p, qtyDelta: -9, reason: 'loss', notes: '', date: TODAY });
    expect(neg.ok || neg.error.reason).toBe('insufficient_stock');
  });
});

describe('sales / POS', () => {
  it('cash sale with discount and GST: revenue excludes GST, COGS posted only when sold', async () => {
    const t = await setup();
    const sofa = await t.product('Sofa', 10_000, 6_000, 3, { taxBps: 1800 });
    expect((await t.pnl()).costOfGoodsSold).toBe(0); // unsold inventory is an asset
    const r = must(await createSale(t.ctx, {
      opId: t.opId(), number: 'NEH-1', date: TODAY, customerId: null, lines: [line(sofa, 2, 10_000, { taxBps: 1800, discountPaise: rs(1_000) })],
      invoiceDiscountPaise: rs(500), deliveryPaise: rs(300), payments: [{ method: 'upi', amount: rs(22_130) }],
    }));
    expect(r.total).toBe(rs(18_500 + 3_330 + 300));
    expect(r.due).toBe(0);
    const pnl = await t.pnl();
    expect(pnl.salesRevenue).toBe(rs(18_500));
    expect(pnl.costOfGoodsSold).toBe(rs(12_000));
    expect(pnl.otherIncome).toBe(rs(300));
    const pos = await t.pos();
    expect(pos.gstPayable).toBe(rs(3_330)); // GST collected is a liability
    expect(pos.upi).toBe(r.total);
    expect(pos.inventoryValue).toBe(rs(6_000));
    expect(await t.stock(sofa)).toBe(1);
  });

  it('credit sale needs a customer; partial payment leaves a receivable (not cash)', async () => {
    const t = await setup();
    const p = await t.product('Almirah', 12_000, 8_000, 2);
    const walkIn = await createSale(t.ctx, { opId: t.opId(), number: 'A', date: TODAY, customerId: null, lines: [line(p, 1, 12_000)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: cash(2_000) });
    expect(walkIn.ok || walkIn.error.reason).toBe('customer_required');
    const c = await customer(t);
    const s = must(await createSale(t.ctx, { opId: t.opId(), number: 'B', date: TODAY, customerId: c, lines: [line(p, 1, 12_000)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: [{ method: 'card', amount: rs(2_000) }] }));
    expect(s.due).toBe(rs(10_000));
    const pos = await t.pos();
    expect(pos.receivables).toBe(rs(10_000));
    expect(pos.bank).toBe(rs(2_000)); // card settles to bank
    expect(pos.cash).toBe(0);
    must(await receivePayment(t.ctx, { opId: t.opId(), customerId: c, payments: cash(4_000), invoiceId: s.id, date: TODAY }));
    expect(await balances.customerDue(t.repo, 'b1', c)).toBe(rs(6_000));
    const over = await receivePayment(t.ctx, { opId: t.opId(), customerId: c, payments: cash(7_000), date: TODAY });
    expect(over.ok || over.error.reason).toBe('exceeds_due');
    const dues = await documentDues(t.repo, 'b1', c, 'RECEIVABLES', [{ id: s.id, day: TODAY, createdAtMillis: 1, amount: rs(12_000) }]);
    expect(dues[0].due).toBe(rs(6_000));
  });

  it('blocks selling more than in stock, atomically (nothing is written)', async () => {
    const t = await setup();
    const p = await t.product('Mirror', 2_000, 1_000, 1);
    const r = await createSale(t.ctx, { opId: t.opId(), number: 'X', date: TODAY, customerId: null, lines: [line(p, 2, 2_000)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: cash(4_000) });
    expect(r.ok || r.error.reason).toBe('insufficient_stock');
    expect((await t.pos()).cash).toBe(0);
    expect(await t.repo.listDocuments('b1', { types: ['sale'] })).toHaveLength(0);
    expect(await t.stock(p)).toBe(1);
  });

  it('duplicate submission (same operation id) is stored once', async () => {
    const t = await setup();
    const p = await t.product('Desk', 4_000, 2_500, 5);
    const input = { opId: 'same-op', number: 'D1', date: TODAY, customerId: null, lines: [line(p, 1, 4_000)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: cash(4_000) };
    await Promise.all([createSale(t.ctx, input), createSale(t.ctx, input), createSale(t.ctx, input)]);
    expect(await t.repo.listDocuments('b1', { types: ['sale'] })).toHaveLength(1);
    expect((await t.pos()).cash).toBe(rs(4_000));
    expect(await t.stock(p)).toBe(4);
  });

  it('full return nets the sale to zero; partial returns are exact; refunds and credit notes', async () => {
    const t = await setup();
    const c = await customer(t);
    const p = await t.product('Chair', 333.33, 200, 3, { taxBps: 1200 });
    const s = must(await createSale(t.ctx, { opId: t.opId(), number: 'R1', date: TODAY, customerId: c, lines: [line(p, 3, 333.33, { taxBps: 1200 })], invoiceDiscountPaise: rs(0.01), deliveryPaise: 0, payments: [] }));
    must(await createSaleReturn(t.ctx, { opId: t.opId(), saleId: s.id, date: TODAY, lines: [{ productId: p, qty: 1 }], refunds: [], reason: 'scratch' }));
    must(await createSaleReturn(t.ctx, { opId: t.opId(), saleId: s.id, date: TODAY, lines: [{ productId: p, qty: 2 }], refunds: [], reason: '' }));
    const pnl = await t.pnl();
    expect(pnl.salesRevenue).toBe(0);
    expect(pnl.costOfGoodsSold).toBe(0);
    const pos = await t.pos();
    expect(pos.receivables).toBe(0);
    expect(pos.gstPayable).toBe(0);
    expect(pos.inventoryValue).toBe(rs(600));
    expect(await t.stock(p)).toBe(3);
    const again = await createSaleReturn(t.ctx, { opId: t.opId(), saleId: s.id, date: TODAY, lines: [{ productId: p, qty: 1 }], refunds: [], reason: '' });
    expect(again.ok || again.error.reason).toBe('not_returnable');
  });

  it('return refunded in cash after a paid sale; customer credit can be refunded later', async () => {
    const t = await setup();
    const c = await customer(t);
    const p = await t.product('Rack', 1_000, 600, 2);
    const s = must(await createSale(t.ctx, { opId: t.opId(), number: 'Q', date: TODAY, customerId: c, lines: [line(p, 2, 1_000)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: cash(2_000) }));
    must(await createSaleReturn(t.ctx, { opId: t.opId(), saleId: s.id, date: TODAY, lines: [{ productId: p, qty: 1 }], refunds: cash(400), reason: '' }));
    expect((await t.pos()).cash).toBe(rs(1_600));
    expect(await balances.customerDue(t.repo, 'b1', c)).toBe(rs(-600)); // shop owes the customer ₹600 (credit note)
    must(await refundCustomer(t.ctx, { opId: t.opId(), customerId: c, payments: cash(600), from: 'receivable', date: TODAY }));
    expect(await balances.customerDue(t.repo, 'b1', c)).toBe(0);
    expect((await t.pos()).cash).toBe(rs(1_000));
    expect((await t.pnl()).salesRevenue).toBe(rs(1_000));
    const tooMuch = await refundCustomer(t.ctx, { opId: t.opId(), customerId: c, payments: cash(1), from: 'receivable', date: TODAY });
    expect(tooMuch.ok).toBe(false);
  });

  it('order advance is a liability until invoiced, then applied to the sale', async () => {
    const t = await setup();
    const c = await customer(t);
    const p = await t.product('Dining set', 40_000, 25_000, 1);
    const orderId = must(await saveOrder(t.ctx, t.opId(), null, {
      number: 'O-1', name: 'Anita', customerId: c, phone: '9876543210', address: 'MG Road', items: [{ productId: p, name: 'Dining set', qty: 1, unitPaise: rs(40_000) }],
      deliveryPaise: rs(500), deliveryDay: TODAY + 2, deliverySlot: 'Morning', status: 'pending', saleId: null, notes: '',
    }));
    must(await takeAdvance(t.ctx, { opId: t.opId(), customerId: c, payments: cash(10_000), orderId, date: TODAY }));
    expect((await t.pnl()).revenue).toBe(0);
    expect((await t.pos()).customerAdvances).toBe(rs(10_000));
    const s = must(await createSale(t.ctx, { opId: t.opId(), number: 'S', date: TODAY, customerId: c, orderId, lines: [line(p, 1, 40_000)], invoiceDiscountPaise: 0, deliveryPaise: rs(500), payments: cash(30_500), advanceAppliedPaise: rs(10_000) }));
    expect(s.due).toBe(0);
    expect((await t.pos()).customerAdvances).toBe(0);
    expect((await t.repo.getRecord<'order'>(orderId))!.data.saleId).toBe(s.id);
    must(await setOrderStatus(t.ctx, t.opId(), orderId, 'delivered'));
    expect((await t.repo.getRecord<'order'>(orderId))!.data.status).toBe('delivered');
    const tooBig = await createSale(t.ctx, { opId: t.opId(), number: 'S2', date: TODAY, customerId: c, lines: [line(await t.product('x', 10, 1, 1), 1, 10)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: [], advanceAppliedPaise: rs(5) });
    expect(tooBig.ok || tooBig.error.reason).toBe('exceeds_due');
  });

  it('voiding a sale restores stock, reverses the books and cannot be done twice', async () => {
    const t = await setup();
    const p = await t.product('Cot', 8_000, 5_000, 1);
    const s = must(await createSale(t.ctx, { opId: t.opId(), number: 'V', date: TODAY, customerId: null, lines: [line(p, 1, 8_000)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: cash(8_000) }));
    must(await voidDocument(t.ctx, { opId: t.opId(), documentId: s.id, reason: 'wrong item' }));
    expect(await t.stock(p)).toBe(1);
    expect((await t.pos()).cash).toBe(0);
    expect((await t.pnl()).revenue).toBe(0);
    expect((await t.repo.getDocument(s.id))!.voided).toBe(true);
    const twice = await voidDocument(t.ctx, { opId: t.opId(), documentId: s.id, reason: 'again' });
    expect(twice.ok || twice.error.reason).toBe('already_voided');
    const entry = (await t.repo.getDocument(s.id))!.journalEntryId!;
    const direct = await reverseEntry(t.ctx, { opId: t.opId(), entryId: entry, reason: 'x' });
    expect(direct.ok).toBe(false); // already reversed via the void
  });
});

describe('second-hand purchase and resale', () => {
  it('used item is shop inventory at full cost; resale profit = price − total cost', async () => {
    const t = await setup();
    const r = must(await createSecondHandPurchase(t.old, {
      opId: t.opId(), date: TODAY, number: 'SH-1', sellerId: null, newSeller: { name: 'Ramesh', phone: '9123456780', address: 'Old City' }, sellerIdRef: '1234',
      items: [{ name: 'Teak wardrobe', categoryId: null, condition: 'good', description: '', pricePaise: rs(9_000), taxBps: 0,
        purchasePaise: rs(5_000), repairPaise: rs(700), transportPaise: rs(300), loadingPaise: rs(0), otherPaise: rs(0) }],
      payments: cash(4_000),
    }));
    expect(r.totalCost).toBe(rs(6_000));
    expect((await t.pos()).inventoryValue).toBe(rs(6_000));
    expect((await t.pos()).payables).toBe(rs(2_000)); // owed to the seller
    expect((await t.pnl()).netProfit).toBe(0); // repair & transport are capitalised, not expensed
    must(await createSale(t.old, { opId: t.opId(), number: 'S', date: TODAY, customerId: null, lines: [line(r.productId, 1, 9_000)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: cash(9_000) }));
    const pnl = await t.pnl();
    expect(pnl.grossProfit).toBe(rs(3_000));
    expect(pnl.consignmentCommission).toBe(0); // kept separate from consignment
    expect((await t.pos()).inventoryValue).toBe(0);
    const v = await voidDocument(t.old, { opId: t.opId(), documentId: r.id, reason: 'x' });
    expect(v.ok || v.error.reason).toBe('insufficient_stock'); // already sold: cannot cancel the purchase
  });
});

describe('consignment', () => {
  it('₹1,500 sale of goods with ₹1,000 owner payout: ₹500 commission; ₹600 paid leaves ₹400; settled only when fully paid', async () => {
    const t = await setup();
    const c = must(await createConsignment(t.ctx, {
      opId: t.opId(), date: TODAY, number: 'C-1', ownerId: null, newOwner: { name: 'Ravi', phone: '9988776655', address: '' },
      product: { name: 'Antique chair', categoryId: null, condition: 'good', description: '', taxBps: 0 }, qty: 1,
      ownerAmountPerUnitPaise: rs(1_000), expectedPricePaise: rs(1_500), terms: '60 days',
    }));
    expect((await t.pos()).inventoryValue).toBe(0); // not shop inventory
    expect((await t.pos()).ownerPayable).toBe(0); // no liability until sold
    let sum = (await consignmentSummary(t.ctx, c.id))!;
    expect(sum.status).toBe('in_stock');

    must(await createSale(t.ctx, { opId: t.opId(), number: 'S1', date: TODAY, customerId: null, lines: [line(c.productId, 1, 1_500)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: cash(1_500) }));
    const pnl = await t.pnl();
    expect(pnl.salesRevenue).toBe(0); // ₹1,500 is NOT shop revenue
    expect(pnl.consignmentCommission).toBe(rs(500));
    expect(pnl.revenue).toBe(rs(500));
    expect(pnl.costOfGoodsSold).toBe(0);
    expect((await t.pos()).ownerPayable).toBe(rs(1_000));
    sum = (await consignmentSummary(t.ctx, c.id))!;
    expect(sum).toMatchObject({ soldQty: 1, inStock: 0, ownerEarned: rs(1_000), outstanding: rs(1_000), commission: rs(500), status: 'sold_unpaid' });

    const ownerId = sum.doc.partyId!;
    must(await payOwner(t.ctx, { opId: t.opId(), ownerId, consignmentId: c.id, payments: cash(600), date: TODAY }));
    sum = (await consignmentSummary(t.ctx, c.id))!;
    expect(sum).toMatchObject({ paidOut: rs(600), outstanding: rs(400), status: 'partly_paid' });
    expect((await t.pnl()).netProfit).toBe(rs(500)); // payout is not an expense
    expect((await t.pos()).cash).toBe(rs(900));

    const over = await payOwner(t.ctx, { opId: t.opId(), ownerId, consignmentId: c.id, payments: cash(401), date: TODAY });
    expect(over.ok || over.error.reason).toBe('exceeds_due');
    must(await payOwner(t.ctx, { opId: t.opId(), ownerId, consignmentId: c.id, payments: [{ method: 'upi', amount: rs(400) }], date: TODAY }));
    sum = (await consignmentSummary(t.ctx, c.id))!;
    expect(sum).toMatchObject({ outstanding: 0, status: 'settled' });
    expect(await balances.ownerDue(t.repo, 'b1', ownerId)).toBe(0);
    const tb = await t.trial();
    expect(tb.d).toBe(tb.c);
  });

  it('a payout without choosing an item settles the owner\'s oldest consignments first', async () => {
    const t = await setup();
    const first = must(await createConsignment(t.ctx, {
      opId: t.opId(), date: TODAY, number: 'A', ownerId: null, newOwner: { name: 'Ravi', phone: '', address: '' }, product: { name: 'A', categoryId: null, condition: 'good', description: '', taxBps: 0 },
      qty: 1, ownerAmountPerUnitPaise: rs(1_000), expectedPricePaise: rs(1_500), terms: '',
    }));
    const ownerId = (await t.repo.getDocument(first.id))!.partyId!;
    const second = must(await createConsignment(t.ctx, {
      opId: t.opId(), date: TODAY, number: 'B', ownerId, product: { name: 'B', categoryId: null, condition: 'good', description: '', taxBps: 0 },
      qty: 1, ownerAmountPerUnitPaise: rs(800), expectedPricePaise: rs(1_200), terms: '',
    }));
    for (const c of [first, second]) {
      must(await createSale(t.ctx, { opId: t.opId(), number: 'S', date: TODAY, customerId: null, lines: [line(c.productId, 1, 2_000)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: cash(2_000) }));
    }
    must(await payOwner(t.ctx, { opId: t.opId(), ownerId, consignmentId: null, payments: cash(1_300), date: TODAY }));
    expect((await consignmentSummary(t.ctx, first.id))!).toMatchObject({ outstanding: 0, status: 'settled' });
    expect((await consignmentSummary(t.ctx, second.id))!).toMatchObject({ outstanding: rs(500), paidOut: rs(300), status: 'partly_paid' });
    expect(await balances.ownerDue(t.repo, 'b1', ownerId)).toBe(rs(500));
  });

  it('sold below the agreed amount: owner still gets the agreed amount, shop absorbs the loss', async () => {
    const t = await setup();
    const c = must(await createConsignment(t.ctx, {
      opId: t.opId(), date: TODAY, number: 'C-2', ownerId: null, newOwner: { name: 'Meena', phone: '', address: '' },
      product: { name: 'Sofa', categoryId: null, condition: 'fair', description: '', taxBps: 0 }, qty: 1,
      ownerAmountPerUnitPaise: rs(1_000), expectedPricePaise: rs(1_200), terms: '',
    }));
    must(await createSale(t.ctx, { opId: t.opId(), number: 'S', date: TODAY, customerId: null, lines: [line(c.productId, 1, 900)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: cash(900) }));
    expect((await t.pos()).ownerPayable).toBe(rs(1_000));
    expect((await t.pnl()).consignmentCommission).toBe(rs(-100));
  });

  it('unsold goods returned to the owner leave no balance', async () => {
    const t = await setup();
    const c = must(await createConsignment(t.ctx, {
      opId: t.opId(), date: TODAY, number: 'C-3', ownerId: null, newOwner: { name: 'Owner', phone: '', address: '' },
      product: { name: 'Lamp', categoryId: null, condition: 'good', description: '', taxBps: 0 }, qty: 2,
      ownerAmountPerUnitPaise: rs(300), expectedPricePaise: rs(500), terms: '',
    }));
    must(await returnConsignment(t.ctx, { opId: t.opId(), consignmentId: c.id, qty: 2, reason: 'owner took back', date: TODAY }));
    const s = (await consignmentSummary(t.ctx, c.id))!;
    expect(s).toMatchObject({ inStock: 0, soldQty: 0, returnedQty: 2, status: 'returned', outstanding: 0 });
  });
});

describe('expenses, transfers, equity and profit', () => {
  it('expenses reduce profit; transfers, capital and drawings do not', async () => {
    const t = await setup();
    must(await ownerFunds(t.ctx, { opId: t.opId(), date: TODAY, kind: 'capital', payments: cash(50_000), note: '' }));
    must(await transferMoney(t.ctx, { opId: t.opId(), date: TODAY, from: 'cash', to: 'bank', amountPaise: rs(20_000), note: 'deposit' }));
    const same = await transferMoney(t.ctx, { opId: t.opId(), date: TODAY, from: 'bank', to: 'card', amountPaise: rs(1), note: '' });
    expect(same.ok || same.error.reason).toBe('same_account');
    must(await recordExpense(t.ctx, { opId: t.opId(), date: TODAY, categoryCode: 'rent', amountPaise: rs(8_000), method: 'bank', payee: 'Landlord', note: 'Dec' }));
    must(await ownerFunds(t.ctx, { opId: t.opId(), date: TODAY, kind: 'drawings', payments: cash(2_000), note: '' }));
    const p = await t.product('Shelf', 3_000, 2_000, 1);
    must(await createSale(t.ctx, { opId: t.opId(), number: 'S', date: TODAY, customerId: null, lines: [line(p, 1, 3_000)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: cash(3_000) }));
    const pnl = await t.pnl();
    expect(pnl.grossProfit).toBe(rs(1_000));
    expect(pnl.operatingExpenses).toBe(rs(8_000));
    expect(pnl.netProfit).toBe(rs(-7_000));
    const pos = await t.pos();
    expect(pos.cash).toBe(rs(31_000));
    expect(pos.bank).toBe(rs(12_000));
    const bad = await recordExpense(t.ctx, { opId: t.opId(), date: TODAY, categoryCode: 'nope', amountPaise: 100, method: 'cash', payee: '', note: '' });
    expect(bad.ok).toBe(false);
    const future = await recordExpense(t.ctx, { opId: t.opId(), date: TODAY + 1, categoryCode: 'rent', amountPaise: 100, method: 'cash', payee: '', note: '' });
    expect(future.ok || future.error.reason).toBe('future_date');
  });

  it('a reversed expense restores profit and cash; posted entries are never edited', async () => {
    const t = await setup();
    const e = must(await recordExpense(t.ctx, { opId: t.opId(), date: TODAY, categoryCode: 'tea_snacks', amountPaise: rs(150), method: 'cash', payee: '', note: '' }));
    must(await reverseEntry(t.ctx, { opId: t.opId(), entryId: e.id, reason: 'duplicate' }));
    expect((await t.pnl()).operatingExpenses).toBe(0);
    expect((await t.pos()).cash).toBe(0);
    expect(await t.repo.getEntry(e.id)).toMatchObject({ amount: rs(150) }); // original still there
  });
});

describe('role-based access', () => {
  it('each role can only do its job', async () => {
    const t = await setup();
    const p = await t.product('Chair', 1_000, 600, 5);
    const sup = await supplier(t);
    const sales = t.ctxFor('sales'), inventory = t.ctxFor('inventory'), accountant = t.ctxFor('accountant');
    const sale = (ctx: typeof sales) => createSale(ctx, { opId: t.opId(), number: 'Z', date: TODAY, customerId: null, lines: [line(p, 1, 1_000)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: cash(1_000) });
    expect((await sale(sales)).ok).toBe(true);
    expect((await sale(inventory)).ok).toBe(false);
    const purchase = (ctx: typeof sales) => createPurchase(ctx, { opId: t.opId(), date: TODAY, supplierId: sup, billNumber: '', extraCostPaise: 0, payments: [], lines: [{ productId: p, qty: 1, unitCostPaise: 100, taxBps: 0 }] });
    const denied = await purchase(sales);
    expect(denied.ok ? null : denied.error.code).toBe('permission_denied');
    expect((await purchase(inventory)).ok).toBe(true);
    const exp = (ctx: typeof sales) => recordExpense(ctx, { opId: t.opId(), date: TODAY, categoryCode: 'rent', amountPaise: 100, method: 'cash', payee: '', note: '' });
    expect((await exp(sales)).ok).toBe(false);
    expect((await exp(inventory)).ok).toBe(false);
    expect((await exp(accountant)).ok).toBe(true);
    expect((await adjustStock(sales, { opId: t.opId(), productId: p, qtyDelta: -1, reason: 'loss', notes: '', date: TODAY })).ok).toBe(false);
    expect((await saveProduct(sales, { opId: t.opId(), data: { ...emptyProduct(), name: 'Hack' } })).ok).toBe(false);
    const s = (await t.repo.listDocuments('b1', { types: ['sale'] }))[0];
    expect((await voidDocument(sales, { opId: t.opId(), documentId: s.id, reason: 'x' })).ok).toBe(false);
    expect((await createSale(t.ctxFor(null), { opId: t.opId(), number: 'Z', date: TODAY, customerId: null, lines: [line(p, 1, 1)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: cash(0.01) })).ok).toBe(false);
  });

  it('data of another business never appears', async () => {
    const t = await setup();
    await t.product('Mine', 10, 5, 1);
    const otherCtx = { ...t.ctx, businessId: 'b2' };
    must(await saveProduct(otherCtx, { opId: 'o1', data: { ...emptyProduct(), name: 'Theirs', costPaise: 100 }, openingQty: 3 }));
    expect((await t.repo.listRecords('b1', 'product')).map((p) => p.data.name)).toEqual(['Mine']);
    expect((await t.repo.listRecords('b2', 'product')).map((p) => p.data.name)).toEqual(['Theirs']);
    expect((await t.ledger.nets('b1', null, TODAY, null)).find((n) => n.account === 'INVENTORY')?.net).toBe(500);
  });
});

describe('dues allocation', () => {
  it('tagged payments first, then oldest invoices first', () => {
    const dues = allocateDues(
      [{ id: 'a', day: 1, createdAtMillis: 1, amount: 100 }, { id: 'b', day: 2, createdAtMillis: 1, amount: 50 }, { id: 'c', day: 3, createdAtMillis: 1, amount: 70 }],
      new Map([['a', 100], ['b', 50], ['c', 20]]), -120,
    );
    expect(dues.map((d) => d.due)).toEqual([0, 30, 20]);
  });
});

describe('posting rules: new events stay balanced', () => {
  const meta = { id: 'x', businessId: 'b', branchId: 'main', division: 'NEW' as const, date: TODAY, createdBy: 'u', createdAtMillis: 1 };
  it('rejects broken input', () => {
    expect(() => PostingRules.stockAdjustment(meta, { productId: 'p', value: 0, reason: 'count' })).toThrow();
    expect(() => PostingRules.saleReturn(meta, { customerId: null, items: [{ kind: 'owned', amount: 100, cost: 50 }], refunds: [] })).toThrow();
    expect(() => PostingRules.purchase(meta, { supplierId: 's', goodsCost: 100, inventory: [{ productId: 'p', cost: 99 }] })).toThrow();
    expect(() => PostingRules.refund(meta, 'c', [], 'advance')).toThrow();
  });
});
