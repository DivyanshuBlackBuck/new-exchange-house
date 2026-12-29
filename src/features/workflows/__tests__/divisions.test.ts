/**
 * @jest-environment node
 *
 * One business, two independent divisions (NEW and OLD furniture): stock isolation, division and
 * combined books, shared expenses, shared parties with division-wise balances, old-furniture
 * repairs and item profit, staff division access and the migration of pre-division data.
 */
import initSqlJs from 'sql.js';
import { allocateShared, PostingRules } from '@/features/accounting/postingRules';
import { balanceSheet, position, profitAndLoss, trialBalance } from '@/features/accounting/calculator';
import { MIGRATIONS } from '@/database/schema';
import { createTestDb } from '@/database/testDb';
import { createBusinessRepository } from '@/repositories/businessRepository';
import { unclassifiedCounts } from '@/features/divisions/classify';
import { salesReport, secondHandReport, stockReport, cashFlow, expenseReport } from '@/features/reports/reports';
import { cash, must, rs, setup, TODAY } from './helpers';
import { adjustStock, emptyParty, emptyProduct, nextRecord, saveParty, saveProduct } from '../catalog';
import { createSale, receivePayment } from '../sales';
import { createPurchase, createSecondHandPurchase, paySupplier, recordRefurbishment, setItemStatus } from '../purchases';
import { createConsignment } from '../consignment';
import { recordExpense, recordSharedExpense, transferMoney } from '../money';
import { reverseEntry, voidDocument } from '../documents';
import { balances } from '../balances';
import { assignDivision } from '@/features/divisions/assign';
import { computeAlerts } from '@/features/alerts/alerts';
import type { Ctx } from '../context';

const line = (productId: string, qty: number, unit: number) => ({ productId, qty, unitPaise: rs(unit), discountPaise: 0, taxBps: 0 });
const sale = (ctx: Parameters<typeof createSale>[0], op: string, productId: string, amount: number, customerId: string | null = null, pay = amount) =>
  createSale(ctx, { opId: op, number: op, date: TODAY, customerId, lines: [line(productId, 1, amount)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: pay ? cash(pay) : [] });
const usedItem = (name: string, price: number, sell: number, repair = 0) => ({
  name, categoryId: null, condition: 'good' as const, description: '', pricePaise: rs(sell), taxBps: 0, purchasePaise: rs(price), repairPaise: rs(repair),
  transportPaise: 0, loadingPaise: 0, otherPaise: 0,
});

async function nets(t: Awaited<ReturnType<typeof setup>>, division: 'NEW' | 'OLD' | null) {
  return t.ledger.nets('b1', null, TODAY, null, division);
}

describe('strict inventory separation (no stock transfer between divisions)', () => {
  it('NEW stock can only be sold/bought in NEW; OLD only in OLD', async () => {
    const t = await setup();
    const sofa = await t.product('Sofa', 20_000, 12_000, 3); // NEW (selected division)
    const oldBed = must(await saveProduct(t.old, { opId: 'ob', data: { ...emptyProduct(), name: 'Old bed', pricePaise: rs(5_000), costPaise: rs(2_000) }, openingQty: 1 }));
    expect((await sale(t.old, 's1', sofa, 20_000)).ok || 'denied').toBe('denied');
    const wrong = await sale(t.old, 's2', sofa, 20_000);
    expect(wrong.ok ? null : wrong.error.reason).toBe('wrong_division');
    expect((await sale(t.ctx, 's3', oldBed, 5_000)).ok).toBe(false);
    must(await sale(t.ctx, 's4', sofa, 20_000));
    must(await sale(t.old, 's5', oldBed, 5_000));
    expect(await t.stock(sofa)).toBe(2);
    expect(await t.stock(oldBed)).toBe(0);
    const sup = must(await saveParty(t.ctx, 'sup', null, emptyParty('supplier', 'Dealer')));
    const p = await createPurchase(t.old, { opId: 'p1', date: TODAY, supplierId: sup, billNumber: '', extraCostPaise: 0, payments: [], lines: [{ productId: sofa, qty: 1, unitCostPaise: 100, taxBps: 0 }] });
    expect(p.ok ? null : p.error.reason).toBe('wrong_division');
  });

  it("a product's division can never be changed; stock adjustments stay in the product's division", async () => {
    const t = await setup();
    const id = await t.product('Table', 9_000, 6_000, 2);
    const p = (await t.repo.getRecord<'product'>(id))!;
    // Editing while the OLD division is selected keeps the product in NEW.
    must(await saveProduct(t.old, { opId: 'e1', id, data: { ...p.data, division: 'OLD', pricePaise: rs(9_500) } }));
    const after = (await t.repo.getRecord<'product'>(id))!;
    expect(after.data.division).toBe('NEW');
    expect((await t.repo.listRecords('b1', 'product', { division: 'OLD' })).map((x) => x.id)).not.toContain(id);
    // A forged record version from another phone cannot move it either.
    await t.repo.commit({ opId: 'forge', businessId: 'b1', userId: 'x', action: 'x', records: [nextRecord(t.ctx, 'product', id, { ...after.data, division: 'OLD' }, true, after)],
      audit: { recordType: 'product', recordId: id } });
    expect((await t.repo.listRecords('b1', 'product', { division: 'NEW' })).map((x) => x.id)).toContain(id);
    must(await adjustStock(t.old, { opId: 'adj', productId: id, qtyDelta: -1, reason: 'damage', notes: '', date: TODAY }));
    expect((await nets(t, 'NEW')).find((n) => n.account === 'STOCK_LOSS')?.net).toBe(rs(6_000));
    expect((await nets(t, 'OLD')).find((n) => n.account === 'STOCK_LOSS')).toBeUndefined();
  });
});

describe('division books and the combined books', () => {
  it('each division has its own P&L and trial balance; combined = NEW + OLD with nothing counted twice', async () => {
    const t = await setup();
    const sofa = await t.product('Sofa', 20_000, 12_000, 2);
    must(await sale(t.ctx, 'n1', sofa, 20_000));
    const sh = must(await createSecondHandPurchase(t.old, { opId: 'sh', date: TODAY, number: 'SH', sellerId: null, newSeller: { name: 'Gopal', phone: '', address: '' }, sellerIdRef: '',
      items: [usedItem('Old almirah', 3_000, 5_000)], payments: cash(3_000) }));
    must(await sale(t.old, 'o1', sh.productId, 4_500));
    must(await recordExpense(t.ctx, { opId: 'ex-n', date: TODAY, categoryCode: 'marketing', amountPaise: rs(1_000), method: 'cash', payee: '', note: '' }));
    must(await recordExpense(t.old, { opId: 'ex-o', date: TODAY, categoryCode: 'repair', amountPaise: rs(200), method: 'cash', payee: '', note: '' }));
    const pNew = profitAndLoss(await nets(t, 'NEW')), pOld = profitAndLoss(await nets(t, 'OLD')), pAll = profitAndLoss(await nets(t, null));
    expect(pNew.netProfit).toBe(rs(8_000 - 1_000));
    expect(pOld.netProfit).toBe(rs(1_500 - 200));
    expect(pAll.netProfit).toBe(pNew.netProfit + pOld.netProfit);
    expect(pAll.revenue).toBe(pNew.revenue + pOld.revenue);
    for (const d of ['NEW', 'OLD', null] as const) expect(trialBalance(await nets(t, d)).balanced).toBe(true);
    expect(balanceSheet(await nets(t, null)).balanced).toBe(true);
    expect(position(await nets(t, null)).cash).toBe(position(await nets(t, 'NEW')).cash + position(await nets(t, 'OLD')).cash);
  });

  it('shared rent ₹20,000 split 60/40: once in cash, once in combined P&L, 12,000 / 8,000 in the divisions', async () => {
    const t = await setup();
    must(await recordSharedExpense(t.ctx, { opId: 'rent', date: TODAY, categoryCode: 'rent', amountPaise: rs(20_000), method: 'bank', payee: 'Landlord', note: 'Dec',
      mode: 'percent', value: { NEW: 6_000, OLD: 4_000 } }));
    const all = await nets(t, null);
    expect(profitAndLoss(all).operatingExpenses).toBe(rs(20_000));
    expect(position(all).bank).toBe(rs(-20_000)); // paid ONCE
    expect(profitAndLoss(await nets(t, 'NEW')).operatingExpenses).toBe(rs(12_000));
    expect(profitAndLoss(await nets(t, 'OLD')).operatingExpenses).toBe(rs(8_000));
    expect(all.find((n) => n.account === 'INTER_DIVISION')?.net ?? 0).toBe(0); // internal lines cancel out
    for (const d of ['NEW', 'OLD', null] as const) expect(trialBalance(await nets(t, d)).balanced).toBe(true);
    const rep = await expenseReport(t.repo, 'b1', { start: TODAY, end: TODAY }, 'OLD');
    expect(rep.total).toBe(rs(8_000));
    // A shared expense is corrected by a reversal like any other entry.
    must(await reverseEntry(t.ctx, { opId: 'rev', entryId: 'rent', reason: 'wrong month' }));
    expect(profitAndLoss(await nets(t, null)).operatingExpenses).toBe(0);
  });

  it('allocation: 50/50 with an odd paisa, fixed amounts, and invalid splits are rejected', async () => {
    expect(allocateShared(100_001, 'equal')).toEqual({ NEW: 50_001, OLD: 50_000 });
    expect(allocateShared(rs(20_000), 'fixed', { NEW: rs(12_000), OLD: rs(8_000) })).toEqual({ NEW: rs(12_000), OLD: rs(8_000) });
    expect(allocateShared(rs(100), 'percent', { NEW: 3_333, OLD: 6_667 })).toEqual({ NEW: 3_333, OLD: 6_667 });
    expect(() => allocateShared(rs(100), 'percent', { NEW: 6_000, OLD: 3_000 })).toThrow();
    expect(() => allocateShared(rs(100), 'fixed', { NEW: rs(60), OLD: rs(50) })).toThrow();
    expect(() => allocateShared(rs(100), 'fixed', { NEW: rs(-1), OLD: rs(101) })).toThrow();
    const t = await setup();
    const bad = await recordSharedExpense(t.ctx, { opId: 'x', date: TODAY, categoryCode: 'rent', amountPaise: rs(100), method: 'cash', payee: '', note: '', mode: 'fixed', value: { NEW: rs(10), OLD: rs(10) } });
    expect(bad.ok ? null : bad.error.reason).toBe('mismatch');
    expect(profitAndLoss(await nets(t, null)).operatingExpenses).toBe(0);
  });

  it('money transfers and capital are SHARED and never change any division P&L', async () => {
    const t = await setup();
    must(await transferMoney(t.ctx, { opId: 'tr', date: TODAY, from: 'cash', to: 'bank', amountPaise: rs(500), note: '' }));
    expect(profitAndLoss(await nets(t, null)).netProfit).toBe(0);
    expect((await nets(t, 'NEW')).length + (await nets(t, 'OLD')).length).toBe(0);
    const flow = await cashFlow(t.repo, 'b1', { start: TODAY, end: TODAY });
    expect(flow.net).toBe(0);
  });
});

describe('one shared party directory, division-wise balances', () => {
  it('a customer buying in both divisions has separate balances; a NEW payment never settles OLD', async () => {
    const t = await setup();
    const c = must(await saveParty(t.ctx, 'c', null, emptyParty('customer', 'Anita', '9876543210')));
    const sofa = await t.product('Sofa', 5_000, 3_000, 1);
    const bed = must(await saveProduct(t.old, { opId: 'b', data: { ...emptyProduct(), name: 'Old bed', pricePaise: rs(3_000), costPaise: rs(1_000) }, openingQty: 1 }));
    must(await sale(t.ctx, 'n', sofa, 5_000, c, 0));
    must(await sale(t.old, 'o', bed, 3_000, c, 0));
    expect(await balances.customerDue(t.repo, 'b1', c, 'NEW')).toBe(rs(5_000));
    expect(await balances.customerDue(t.repo, 'b1', c, 'OLD')).toBe(rs(3_000));
    expect(await balances.customerDue(t.repo, 'b1', c)).toBe(rs(8_000)); // combined, no double count
    const tooMuch = await receivePayment(t.ctx, { opId: 'p0', customerId: c, payments: cash(6_000), date: TODAY });
    expect(tooMuch.ok ? null : tooMuch.error.reason).toBe('exceeds_due'); // NEW only owes 5,000
    must(await receivePayment(t.ctx, { opId: 'p1', customerId: c, payments: cash(5_000), date: TODAY }));
    expect(await balances.customerDue(t.repo, 'b1', c, 'NEW')).toBe(0);
    expect(await balances.customerDue(t.repo, 'b1', c, 'OLD')).toBe(rs(3_000));
    const oldInv = (await t.repo.listDocuments('b1', { types: ['sale'], division: 'OLD' }))[0];
    const cross = await receivePayment(t.ctx, { opId: 'p2', customerId: c, payments: cash(100), invoiceId: oldInv.id, date: TODAY });
    expect(cross.ok ? null : cross.error.reason).toBe('wrong_division');
  });

  it('a dealer is also a repair vendor: one profile, roles kept, payables per division', async () => {
    const t = await setup();
    const d = must(await saveParty(t.ctx, 'd', null, { ...emptyParty('supplier', 'Sharma'), roles: ['dealer'] }));
    const chair = await t.product('Chair', 1_000, 0);
    must(await createPurchase(t.ctx, { opId: 'pu', date: TODAY, supplierId: d, billNumber: 'B', extraCostPaise: 0, payments: [], lines: [{ productId: chair, qty: 2, unitCostPaise: rs(500), taxBps: 0 }] }));
    const sh = must(await createSecondHandPurchase(t.old, { opId: 'sh', date: TODAY, number: 'SH', sellerId: null, newSeller: { name: 'Gopal', phone: '', address: '' }, sellerIdRef: '',
      items: [usedItem('Old sofa', 2_000, 4_000)], payments: cash(2_000) }));
    must(await recordRefurbishment(t.old, { opId: 'rf', date: TODAY, productId: sh.productId, category: 'polishing', details: 'polish', vendorId: d,
      repairPaise: 0, polishPaise: rs(400), materialPaise: 0, transportPaise: 0, otherPaise: 0, payments: [] }));
    const party = (await t.repo.getRecord<'party'>(d))!;
    expect(party.data.roles).toEqual(expect.arrayContaining(['dealer', 'repair_vendor']));
    expect(await balances.supplierDue(t.repo, 'b1', d, 'NEW')).toBe(rs(1_000));
    expect(await balances.supplierDue(t.repo, 'b1', d, 'OLD')).toBe(rs(400));
    must(await paySupplier(t.old, { opId: 'pay', supplierId: d, payments: cash(400), date: TODAY }));
    expect(await balances.supplierDue(t.repo, 'b1', d, 'OLD')).toBe(0);
    expect(await balances.supplierDue(t.repo, 'b1', d, 'NEW')).toBe(rs(1_000));
    const over = await paySupplier(t.old, { opId: 'pay2', supplierId: d, payments: cash(1), date: TODAY });
    expect(over.ok).toBe(false);
  });
});

describe('old furniture: buying from individuals, repairs, item profit', () => {
  it('several items from one seller; repairs add to that item only; profit per item; unsold margin is not profit', async () => {
    const t = await setup();
    const sh = must(await createSecondHandPurchase(t.old, { opId: 'sh', date: TODAY, number: 'SH-1', sellerId: null, newSeller: { name: 'Ramesh', phone: '9123456780', address: '' },
      sellerIdRef: '', items: [usedItem('Teak bed', 4_000, 9_000, 500), usedItem('Dining table', 2_500, 4_000)], payments: cash(5_000) }));
    expect(sh.productIds).toHaveLength(2);
    expect(sh.totalCost).toBe(rs(7_000));
    const [bed, table] = sh.productIds;
    must(await setItemStatus(t.old, 'st1', bed, 'under_repair'));
    must(await recordRefurbishment(t.old, { opId: 'rf', date: TODAY, productId: bed, category: 'carpentry', details: 'leg', vendorId: null, newVendor: null,
      repairPaise: rs(800), polishPaise: rs(300), materialPaise: rs(100), transportPaise: 0, otherPaise: 0, payments: cash(1_200) }));
    expect((await t.repo.getRecord<'product'>(bed))!.data.costPaise).toBe(rs(5_700));
    expect(position(await nets(t, 'OLD')).inventoryValue).toBe(rs(8_200));
    expect(profitAndLoss(await nets(t, 'OLD')).operatingExpenses).toBe(0); // capitalised, never an expense
    must(await setItemStatus(t.old, 'st2', bed, 'ready'));
    must(await sale(t.old, 'sale-bed', bed, 7_000));
    const again = await sale(t.old, 'sale-bed-2', bed, 7_000);
    expect(again.ok ? null : again.error.reason).toBe('insufficient_stock'); // the same item cannot be sold twice
    const late = await recordRefurbishment(t.old, { opId: 'rf2', date: TODAY, productId: bed, category: 'polishing', details: '', vendorId: null,
      repairPaise: rs(1), polishPaise: 0, materialPaise: 0, transportPaise: 0, otherPaise: 0, payments: cash(0.01) });
    expect(late.ok ? null : late.error.reason).toBe('already_sold');
    const rep = await secondHandReport(t.repo, 'b1', null);
    const bedRow = rep.rows.find((r) => r.productId === bed)!, tableRow = rep.rows.find((r) => r.productId === table)!;
    expect(bedRow).toMatchObject({ purchase: rs(4_000), refurbishment: rs(1_200), cost: rs(5_700), soldFor: rs(7_000), profit: rs(1_300), estimatedMargin: null });
    expect(tableRow).toMatchObject({ cost: rs(2_500), soldFor: null, profit: null, estimatedMargin: rs(1_500) });
    expect(rep.profit).toBe(rs(1_300)); // estimated margin is never counted
    expect(profitAndLoss(await nets(t, 'OLD')).grossProfit).toBe(rs(1_300));
    const loss = must(await createSecondHandPurchase(t.old, { opId: 'sh2', date: TODAY, number: 'SH-2', sellerId: null, newSeller: { name: 'X', phone: '', address: '' }, sellerIdRef: '',
      items: [usedItem('Cot', 3_000, 3_500)], payments: cash(3_000) }));
    must(await sale(t.old, 'sale-cot', loss.productId, 2_000));
    expect((await secondHandReport(t.repo, 'b1', null)).rows.find((r) => r.productId === loss.productId)?.profit).toBe(rs(-1_000)); // losses shown correctly
  });

  it('second-hand purchases only in OLD; cancelling a repair takes its cost back off the item', async () => {
    const t = await setup();
    const inNew = await createSecondHandPurchase(t.ctx, { opId: 'x', date: TODAY, number: 'x', sellerId: null, newSeller: { name: 'A', phone: '', address: '' }, sellerIdRef: '',
      items: [usedItem('Chair', 100, 200)], payments: [] });
    expect(inNew.ok ? null : inNew.error.reason).toBe('wrong_division');
    const sh = must(await createSecondHandPurchase(t.old, { opId: 'sh', date: TODAY, number: 'S', sellerId: null, newSeller: { name: 'A', phone: '', address: '' }, sellerIdRef: '',
      items: [usedItem('Chair', 100, 200)], payments: cash(100) }));
    const rf = must(await recordRefurbishment(t.old, { opId: 'rf', date: TODAY, productId: sh.productId, category: 'polishing', details: '', vendorId: null,
      repairPaise: 0, polishPaise: rs(50), materialPaise: 0, transportPaise: 0, otherPaise: 0, payments: cash(50) }));
    must(await voidDocument(t.old, { opId: 'v', documentId: rf.id, reason: 'mistake' }));
    expect((await t.repo.getRecord<'product'>(sh.productId))!.data.costPaise).toBe(rs(100));
    expect(position(await nets(t, 'OLD')).inventoryValue).toBe(rs(100));
  });
});

describe('staff division access', () => {
  it('staff limited to NEW cannot record OLD transactions, shared expenses or transfers', async () => {
    const t = await setup();
    const sofa = await t.product('Sofa', 1_000, 500, 2);
    const newOnly = t.ctxFor('manager', 'mgr', 'NEW', ['NEW']);
    must(await sale(newOnly, 'ok', sofa, 1_000));
    const oldCtx = t.ctxFor('manager', 'mgr', 'OLD', ['NEW']);
    const bed = must(await saveProduct(t.old, { opId: 'b', data: { ...emptyProduct(), name: 'Bed', pricePaise: rs(100), costPaise: rs(50) }, openingQty: 1 }));
    expect((await sale(oldCtx, 'no', bed, 100)).ok ? 'allowed' : 'denied').toBe('denied');
    expect((await recordSharedExpense(newOnly, { opId: 'e', date: TODAY, categoryCode: 'rent', amountPaise: 100, method: 'cash', payee: '', note: '', mode: 'equal' })).ok).toBe(false);
    expect((await transferMoney(newOnly, { opId: 'tr', date: TODAY, from: 'cash', to: 'bank', amountPaise: 100, note: '' })).ok).toBe(false);
    const sold = (await t.repo.listDocuments('b1', { types: ['sale'] }))[0];
    expect((await voidDocument(t.ctxFor('owner', 'o', null, ['OLD']), { opId: 'v', documentId: sold.id, reason: 'x' })).ok).toBe(false);
  });

  it('in the Combined view a transaction must name its division (never assigned silently)', async () => {
    const t = await setup();
    const sofa = await t.product('Sofa', 1_000, 500, 1);
    const combined = t.ctxFor('owner', 'owner', null);
    const r = await sale(combined, 's', sofa, 1_000);
    expect(r.ok ? null : r.error.field).toBe('division');
    const c = await createConsignment(combined, { opId: 'c', date: TODAY, number: 'C', ownerId: null, newOwner: { name: 'R', phone: '', address: '' },
      product: { name: 'Lamp', categoryId: null, condition: 'good', description: '', taxBps: 0 }, qty: 1, ownerAmountPerUnitPaise: 100, expectedPricePaise: 200, terms: '' });
    expect(c.ok ? null : c.error.field).toBe('division');
  });

  it('every posting builder refuses an entry without a division', () => {
    expect(() => PostingRules.expense({ id: 'x', businessId: 'b', branchId: 'm', date: 1, createdBy: 'u', createdAtMillis: 1 } as never, 'rent', 100, 'cash')).toThrow();
  });
});

describe('reports per division', () => {
  it('sales and stock reports filter by division; combined adds up', async () => {
    const t = await setup();
    const sofa = await t.product('Sofa', 2_000, 1_000, 2);
    const bed = must(await saveProduct(t.old, { opId: 'b', data: { ...emptyProduct(), name: 'Bed', pricePaise: rs(900), costPaise: rs(300) }, openingQty: 2 }));
    must(await sale(t.ctx, 'sale-a', sofa, 2_000));
    must(await sale(t.old, 'sale-b', bed, 900));
    const r = { start: TODAY, end: TODAY };
    const [n, o, all] = await Promise.all([salesReport(t.repo, 'b1', r, 'day', 'NEW'), salesReport(t.repo, 'b1', r, 'day', 'OLD'), salesReport(t.repo, 'b1', r, 'day')]);
    expect(n.totals.total).toBe(rs(2_000));
    expect(o.totals.total).toBe(rs(900));
    expect(all.totals.total).toBe(rs(2_900));
    const [sn, so] = await Promise.all([stockReport(t.repo, 'b1', 2, 'NEW'), stockReport(t.repo, 'b1', 2, 'OLD')]);
    expect(sn.rows.map((x) => x.name)).toEqual(['Sofa']);
    expect(so.totalValue).toBe(rs(300));
    expect(sn.totalValue + so.totalValue).toBe(position(await nets(t, null)).inventoryValue);
  });

  it('alerts follow the furniture mode: no Old furniture alert in New mode and vice versa', async () => {
    const t = await setup();
    await t.product('Sofa', 2_000, 1_000, 0);
    must(await saveProduct(t.old, { opId: 'b', data: { ...emptyProduct(), name: 'Bed', pricePaise: rs(900), costPaise: rs(300), ownership: 'new' }, openingQty: 0 }));
    const names = async (division: 'NEW' | 'OLD' | null) =>
      (await computeAlerts(t.repo, 'b1', TODAY, { lowStockThreshold: 2, financial: true, orders: true, division })).map((a) => a.name).sort();
    expect(await names('NEW')).toEqual(['Sofa']);
    expect(await names('OLD')).not.toContain('Sofa');
    expect(await names(null)).toContain('Sofa');
  });
});

describe('migration of data recorded before divisions (v2 → v3)', () => {
  it('classifies only what is certain, flags the rest, loses nothing, and the owner can classify the rest once', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    raw.exec(MIGRATIONS[0] as string);
    raw.exec(MIGRATIONS[1] as string);
    raw.exec('PRAGMA user_version = 2');
    const ins = (sql: string, p: (string | number | null)[]) => raw.run(sql, p);
    const rec = (id: string, data: object) => ins(`INSERT INTO records (id, businessId, kind, subKind, name, dataJson, active, updatedAtMillis, updatedBy, createdAtMillis, synced) VALUES (?,?,?,?,?,?,1,1,'u',1,1)`,
      [id, 'b1', 'product', null, id, JSON.stringify({ name: id, ...data })]);
    rec('p-new', { ownership: 'new' });
    rec('p-old', { ownership: 'second_hand' });
    rec('p-con', { ownership: 'consignment' });
    const doc = (id: string, type: string, body: object) => ins(`INSERT INTO documents (id, businessId, branchId, docType, entryEpochDay, number, partyId, journalEntryId, refId, bodyJson, createdBy, createdAtMillis, synced)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)`, [id, 'b1', 'main', type, 1, id, null, `${id}-je`, null, JSON.stringify(body), 'u', 1]);
    doc('d-sale-new', 'sale', { items: [{ productId: 'p-new', qty: 1 }] });
    doc('d-sale-mixed', 'sale', { items: [{ productId: 'p-new', qty: 1 }, { productId: 'p-old', qty: 1 }] });
    doc('d-sh', 'second_hand_purchase', { productId: 'p-old' });
    const je = (id: string, type: string, sourceId: string | null) => {
      ins(`INSERT INTO journal_entries (id, businessId, branchId, type, entryEpochDay, amountPaise, sourceId, narration, reversesEntryId, createdBy, createdAtMillis, synced)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,1)`, [id, 'b1', 'main', type, 1, 100, sourceId, '', null, 'u', 1]);
      ins(`INSERT INTO journal_lines (entryId, lineNo, businessId, entryEpochDay, entryType, createdBy, accountCode, debitPaise, creditPaise, partyId, tag) VALUES (?,0,'b1',1,?,'u','1000',100,0,NULL,NULL)`, [id, type]);
      ins(`INSERT INTO journal_lines (entryId, lineNo, businessId, entryEpochDay, entryType, createdBy, accountCode, debitPaise, creditPaise, partyId, tag) VALUES (?,1,'b1',1,?,'u','3900',0,100,NULL,NULL)`, [id, type]);
    };
    je('d-sale-new-je', 'sale', 'd-sale-new');
    je('ob', 'opening_balance', null);
    je('exp', 'expense', null);
    const db = await createTestDb(raw.export()); // runs the v3 migration
    const div = async (table: string, id: string) => (await db.first<{ divisionId: string | null }>(`SELECT divisionId FROM ${table} WHERE id = ?`, [id]))?.divisionId ?? null;
    expect(await div('records', 'p-new')).toBe('NEW');
    expect(await div('records', 'p-old')).toBe('OLD');
    expect(await div('records', 'p-con')).toBeNull(); // cannot be known: flagged
    expect(await div('documents', 'd-sale-new')).toBe('NEW');
    expect(await div('documents', 'd-sh')).toBe('OLD');
    expect(await div('documents', 'd-sale-mixed')).toBeNull(); // never guessed
    expect(await div('journal_entries', 'd-sale-new-je')).toBe('NEW');
    expect(await div('journal_entries', 'ob')).toBe('SHARED');
    expect(await div('journal_entries', 'exp')).toBeNull();
    expect((await db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM journal_lines WHERE entryId = 'd-sale-new-je' AND divisionId = 'NEW'`))!.n).toBe(2);
    expect(await unclassifiedCounts(db, 'b1')).toEqual({ products: 1, documents: 1, entries: 1 });
    expect((await db.first<{ n: number }>('SELECT COUNT(*) AS n FROM journal_entries'))!.n).toBe(3); // nothing lost
    // Owner classifies the expense: fills the missing division once; never changes a classified record.
    const repo = createBusinessRepository(db, () => undefined);
    const assign = (op: string, targetId: string, division: 'NEW' | 'OLD', targetType: 'entry' | 'product' = 'entry') => repo.commit({ opId: op, businessId: 'b1', userId: 'owner', action: 'division.assign',
      records: [{ id: `a-${op}`, businessId: 'b1', kind: 'division_assignment', data: { name: targetId, targetType, targetId, division, reason: '' }, active: true, updatedAtMillis: 1, updatedBy: 'owner', createdAtMillis: 1 }],
      audit: { recordType: targetType, recordId: targetId } });
    await assign('a1', 'exp', 'OLD');
    await assign('a2', 'ob', 'NEW');
    await assign('a3', 'p-new', 'OLD', 'product');
    expect(await div('journal_entries', 'exp')).toBe('OLD');
    expect(await div('journal_entries', 'ob')).toBe('SHARED');
    expect(await div('records', 'p-new')).toBe('NEW');
  });

  it('owner classification: owner-only, fills only a missing division, a document takes its posting with it, products keep it for good', async () => {
    const SQL = await initSqlJs();
    const raw = new SQL.Database();
    raw.exec(MIGRATIONS[0] as string);
    raw.exec(MIGRATIONS[1] as string);
    raw.exec('PRAGMA user_version = 2');
    raw.run(`INSERT INTO records (id, businessId, kind, subKind, name, dataJson, active, updatedAtMillis, updatedBy, createdAtMillis, synced) VALUES ('p-con','b1','product',NULL,'Chair',?,1,1,'u',1,1)`,
      [JSON.stringify({ ...emptyProduct(), name: 'Chair', ownership: 'consignment' })]);
    raw.run(`INSERT INTO documents (id, businessId, branchId, docType, entryEpochDay, number, partyId, journalEntryId, refId, bodyJson, createdBy, createdAtMillis, synced)
      VALUES ('d-mixed','b1','main','sale',1,'S1',NULL,'d-mixed-je',NULL,?,'u',1,1)`, [JSON.stringify({ items: [] })]);
    raw.run(`INSERT INTO journal_entries (id, businessId, branchId, type, entryEpochDay, amountPaise, sourceId, narration, reversesEntryId, createdBy, createdAtMillis, synced)
      VALUES ('d-mixed-je','b1','main','sale',1,100,'d-mixed','',NULL,'u',1,1)`);
    raw.run(`INSERT INTO journal_lines (entryId, lineNo, businessId, entryEpochDay, entryType, createdBy, accountCode, debitPaise, creditPaise, partyId, tag) VALUES ('d-mixed-je',0,'b1',1,'sale','u','1000',100,0,NULL,NULL)`);
    raw.run(`INSERT INTO journal_lines (entryId, lineNo, businessId, entryEpochDay, entryType, createdBy, accountCode, debitPaise, creditPaise, partyId, tag) VALUES ('d-mixed-je',1,'b1',1,'sale','u','4000',0,100,NULL,NULL)`);
    const db = await createTestDb(raw.export());
    const repo = createBusinessRepository(db, () => undefined);
    let clock = 10;
    const ctx = (role: Ctx['role'], divisions: ('NEW' | 'OLD')[] = ['NEW', 'OLD']): Ctx => ({
      repo, businessId: 'b1', uid: 'owner', role, today: TODAY, invoicePrefix: 'NEH', lowStockThreshold: 2, now: () => ++clock, division: null, divisions,
    });
    // Only the owner (working in both divisions) may decide.
    expect((await assignDivision(ctx('manager'), { opId: 'x1', targetType: 'document', targetId: 'd-mixed', division: 'NEW', reason: '' })).ok).toBe(false);
    expect((await assignDivision(ctx('owner', ['NEW']), { opId: 'x2', targetType: 'document', targetId: 'd-mixed', division: 'NEW', reason: '' })).ok).toBe(false);
    // Products and documents can only be NEW or OLD (SHARED is for pooled-money entries).
    expect((await assignDivision(ctx('owner'), { opId: 'x3', targetType: 'document', targetId: 'd-mixed', division: 'SHARED', reason: '' })).ok).toBe(false);
    must(await assignDivision(ctx('owner'), { opId: 'a1', targetType: 'document', targetId: 'd-mixed', division: 'OLD', reason: 'Checked the bill' }));
    const div = async (table: string, id: string) => (await db.first<{ divisionId: string | null }>(`SELECT divisionId FROM ${table} WHERE id = ?`, [id]))?.divisionId ?? null;
    expect(await div('documents', 'd-mixed')).toBe('OLD');
    expect(await div('journal_entries', 'd-mixed-je')).toBe('OLD');
    expect((await db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM journal_lines WHERE entryId = 'd-mixed-je' AND divisionId = 'OLD'`))!.n).toBe(2);
    // A second decision on the same record is refused: classification is permanent.
    const again = await assignDivision(ctx('owner'), { opId: 'a2', targetType: 'document', targetId: 'd-mixed', division: 'NEW', reason: '' });
    expect(again.ok ? null : again.error.reason).toBe('duplicate');
    must(await assignDivision(ctx('owner'), { opId: 'a3', targetType: 'product', targetId: 'p-con', division: 'NEW', reason: '' }));
    const p = await repo.getRecord<'product'>('p-con');
    expect(p?.division).toBe('NEW');
    expect((p?.data as { division?: string }).division).toBe('NEW');
    expect(await unclassifiedCounts(db, 'b1')).toEqual({ products: 0, documents: 0, entries: 0 });
    // The decision is kept as an audit record.
    expect((await repo.listRecords('b1', 'division_assignment')).length).toBe(2);
  });
});
