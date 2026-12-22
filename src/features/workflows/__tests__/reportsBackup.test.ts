/**
 * @jest-environment node
 *
 * Statements, reports, alerts and backup/restore over a realistic month of activity.
 */
import { balanceSheet, position, profitAndLoss, trialBalance } from '@/features/accounting/calculator';
import { applyRestore, checksumOf, createBackup, parseBackup, previewRestore } from '@/features/backup/backup';
import { computeAlerts } from '@/features/alerts/alerts';
import {
  cashFlow, consignmentDues, expenseReport, gstSummary, partyDues, periodKey, purchaseReport, salesReport, secondHandReport, stockReport,
} from '@/features/reports/reports';
import { createTestDb } from '@/database/testDb';
import { syncDao } from '@/database/ledgerDao';
import { createBusinessRepository } from '@/repositories/businessRepository';
import { createLedgerRepository } from '@/repositories/ledgerRepository';
import { toCsv, csvMoney } from '@/utils/csv';
import { epochDayOf, monthRange } from '@/utils/dates';
import { cash, must, rs, setup, TODAY } from './helpers';
import { createSale, createSaleReturn } from '../sales';
import { createPurchase, createSecondHandPurchase } from '../purchases';
import { createConsignment, payOwner } from '../consignment';
import { recordExpense, transferMoney } from '../money';
import { emptyParty, saveParty } from '../catalog';
import { saveOrder } from '../orders';

const line = (productId: string, qty: number, unit: number, taxBps = 0) => ({ productId, qty, unitPaise: rs(unit), discountPaise: 0, taxBps });

async function busyMonth() {
  const t = await setup();
  const ctx = t.ctx;
  const sup = must(await saveParty(ctx, t.opId(), null, emptyParty('supplier', 'Sharma Traders')));
  const cust = must(await saveParty(ctx, t.opId(), null, emptyParty('customer', '=HYPERLINK("x")')));
  const chair = await t.product('Chair', 2_000, 0);
  const old = TODAY - 40;
  must(await createPurchase({ ...ctx, today: old }, { opId: t.opId(), date: old, supplierId: sup, billNumber: 'B1', extraCostPaise: rs(400), payments: [],
    lines: [{ productId: chair, qty: 10, unitCostPaise: rs(1_000), taxBps: 1800 }] }));
  const sale1 = must(await createSale({ ...ctx, today: old }, { opId: t.opId(), number: 'S1', date: old, customerId: cust, lines: [line(chair, 3, 2_000, 1800)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: cash(1_000) }));
  must(await createSale(ctx, { opId: t.opId(), number: 'S2', date: TODAY, customerId: null, lines: [line(chair, 2, 2_000)], invoiceDiscountPaise: 0, deliveryPaise: rs(100), payments: [{ method: 'upi', amount: rs(4_100) }] }));
  must(await createSaleReturn(ctx, { opId: t.opId(), saleId: sale1.id, date: TODAY, lines: [{ productId: chair, qty: 1 }], refunds: [], reason: '' }));
  const sh = must(await createSecondHandPurchase(t.old, { opId: t.opId(), date: TODAY, number: 'SH1', sellerId: null, newSeller: { name: 'Gopal', phone: '', address: '' }, sellerIdRef: '',
    items: [{ name: 'Old bed', categoryId: null, condition: 'fair', description: '', pricePaise: rs(4_000), taxBps: 0, purchasePaise: rs(2_500), repairPaise: rs(500), transportPaise: 0, loadingPaise: 0, otherPaise: 0 }],
    payments: cash(3_000) }));
  must(await createSale(t.old, { opId: t.opId(), number: 'S3', date: TODAY, customerId: null, lines: [line(sh.productId, 1, 4_000)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: cash(4_000) }));
  const con = must(await createConsignment(ctx, { opId: t.opId(), date: TODAY, number: 'C1', ownerId: null, newOwner: { name: 'Ravi', phone: '', address: '' },
    product: { name: 'Antique chair', categoryId: null, condition: 'good', description: '', taxBps: 0 }, qty: 1, ownerAmountPerUnitPaise: rs(1_000), expectedPricePaise: rs(1_500), terms: '' }));
  must(await createSale(ctx, { opId: t.opId(), number: 'S4', date: TODAY, customerId: null, lines: [line(con.productId, 1, 1_500)], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: cash(1_500) }));
  const ownerId = (await t.repo.getDocument(con.id))!.partyId!;
  must(await payOwner(ctx, { opId: t.opId(), ownerId, consignmentId: con.id, payments: cash(600), date: TODAY }));
  must(await recordExpense(ctx, { opId: t.opId(), date: TODAY, categoryCode: 'rent', amountPaise: rs(1_200), method: 'cash', payee: 'Landlord', note: '' }));
  must(await recordExpense(ctx, { opId: t.opId(), date: TODAY, categoryCode: 'transport', amountPaise: rs(300), method: 'upi', payee: '', note: '' }));
  must(await transferMoney(ctx, { opId: t.opId(), date: TODAY, from: 'upi', to: 'bank', amountPaise: rs(1_000), note: '' }));
  must(await saveOrder(ctx, t.opId(), null, { number: 'O1', name: 'Late order', customerId: null, phone: '', address: '', items: [{ productId: chair, name: 'Chair', qty: 1, unitPaise: rs(2_000) }],
    deliveryPaise: 0, deliveryDay: TODAY - 1, deliverySlot: '', status: 'confirmed', saleId: null, notes: '' }));
  return { t, chair, cust, sup, ownerId, con };
}

describe('financial statements', () => {
  it('trial balance balances and the balance sheet satisfies Assets = Liabilities + Equity', async () => {
    const { t } = await busyMonth();
    const nets = await t.nets();
    const tb = trialBalance(nets);
    expect(tb.balanced).toBe(true);
    expect(tb.totalDebit).toBeGreaterThan(0);
    const bs = balanceSheet(nets);
    expect(bs.balanced).toBe(true);
    expect(bs.retainedProfit).toBe(profitAndLoss(nets).netProfit);
    expect(bs.totalAssets).toBe(bs.totalLiabilities + bs.totalEquity);
  });
});

describe('reports', () => {
  it('sales, purchases, expenses, profit, stock, dues and cash flow agree with the ledger', async () => {
    const { t, chair } = await busyMonth();
    const range = { start: TODAY - 60, end: TODAY };
    const sales = await salesReport(t.repo, 'b1', range, 'month');
    expect(sales.totals.invoices).toBe(4);
    expect(sales.totals.returns).toBe(rs(2_000 + 360));
    const pnl = profitAndLoss(await t.nets());
    expect(sales.totals.net).toBe(pnl.salesRevenue + rs(1_500)); // invoice value incl. consignment goods
    const pur = await purchaseReport(t.repo, 'b1', range, 'year');
    expect(pur.totals.total).toBe(rs(10_000 + 400 + 1_800 + 3_000));
    expect(pur.rows).toHaveLength(1);
    const exp = await expenseReport(t.repo, 'b1', range);
    expect(exp.total).toBe(rs(1_500));
    expect(exp.rows[0]).toEqual({ category: 'rent', amount: rs(1_200) });
    const stock = await stockReport(t.repo, 'b1', 2);
    expect(stock.rows.find((r) => r.id === chair)?.qty).toBe(6);
    expect(stock.totalValue).toBe(position(await t.nets()).inventoryValue);
    expect(stock.rows.find((r) => r.name === 'Antique chair')?.value).toBe(0);
    const dues = await partyDues(t.repo, 'b1', 'RECEIVABLES');
    expect(dues.total).toBe(position(await t.nets()).receivables);
    expect((await partyDues(t.repo, 'b1', 'PAYABLES')).total).toBe(rs(12_200));
    const cons = await consignmentDues(t.repo, 'b1');
    expect(cons.rows).toEqual([expect.objectContaining({ outstanding: rs(400), commission: rs(500), owner: 'Ravi' })]);
    const flow = await cashFlow(t.repo, 'b1', range);
    const p = position(await t.nets());
    expect(flow.net).toBe(p.totalMoney);
    const transfer = flow.rows.find((r) => r.type === 'transfer')!;
    expect(transfer.inflow).toBe(transfer.outflow); // own-account transfers net to zero
    const sh = await secondHandReport(t.repo, 'b1', null);
    expect(sh.rows[0]).toMatchObject({ cost: rs(3_000), soldFor: rs(4_000), profit: rs(1_000) });
    const gst = await gstSummary(t.repo, 'b1', range);
    expect(gst.output).toBe(rs(1_080 - 360));
    expect(gst.input).toBe(rs(1_800));
    expect(gst.payable).toBe(p.gstPayable);
  });

  it('groups periods by day, month and Indian financial year', () => {
    expect(periodKey(epochDayOf(2026, 3, 31), 'year')).toBe('2025-26');
    expect(periodKey(epochDayOf(2026, 4, 1), 'year')).toBe('2026-27');
    expect(periodKey(epochDayOf(2026, 12, 7), 'month')).toBe('2026-12');
    expect(periodKey(epochDayOf(2026, 12, 7), 'day')).toBe('2026-12-07');
    expect(monthRange(TODAY).start).toBe(epochDayOf(2026, 12, 1));
  });
});

describe('alerts', () => {
  it('flags low stock, overdue customers, supplier dues, late deliveries and owner payouts', async () => {
    const { t, chair } = await busyMonth();
    const alerts = await computeAlerts(t.repo, 'b1', TODAY, { lowStockThreshold: 6, financial: true, orders: true });
    const kinds = alerts.map((a) => a.kind);
    expect(kinds).toEqual(expect.arrayContaining(['low_stock', 'customer_overdue', 'supplier_due', 'delivery_overdue', 'owner_payout']));
    expect(alerts.find((a) => a.kind === 'low_stock')?.targetId).toBe(chair);
    expect(alerts.find((a) => a.kind === 'customer_overdue')?.days).toBe(40);
    const staff = await computeAlerts(t.repo, 'b1', TODAY, { lowStockThreshold: 6, financial: false, orders: false });
    expect(staff.every((a) => a.kind === 'low_stock' || a.kind === 'out_of_stock')).toBe(true);
  });
});

describe('CSV export', () => {
  it('escapes quotes/commas and neutralises spreadsheet formulas', () => {
    const csv = toCsv([['Name', 'Amount'], ['=HYPERLINK("x")', csvMoney(rs(1_23_456.5))], ['A, "B"', -5]]);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('123456.50');
    expect(csv).toContain('"A, ""B"""');
  });
});

describe('backup & restore', () => {
  it('restores the full business on a new phone: same balances, stock and documents', async () => {
    const { t, chair } = await busyMonth();
    const backup = await createBackup(t.db, { businessId: 'b1', businessName: 'NEH', exportedBy: 'owner', appVersion: '1.0.0' });
    const text = JSON.stringify(backup);
    const fresh = await createTestDb();
    const parsed = parseBackup(text, 'b1');
    if (!parsed.ok) throw new Error(parsed.problem);
    const preview = await previewRestore(fresh, parsed.backup);
    expect(preview.journal_entries.new).toBe(backup.counts.journal_entries);
    expect((await applyRestore(fresh, parsed.backup)).added).toBeGreaterThan(0);
    const before = position(await t.nets());
    const after = position(await createLedgerRepository(fresh, () => undefined).nets('b1', null, TODAY, null));
    expect(after).toEqual(before);
    const repo2 = createBusinessRepository(fresh, () => undefined);
    expect(await repo2.stockOf('b1', chair)).toBe(6);
    expect(await repo2.listDocuments('b1')).toHaveLength((await t.repo.listDocuments('b1')).length);
    // Everything in this backup was never uploaded, so it is queued for sync on the new phone.
    expect((await syncDao.counts(fresh)).pending).toBeGreaterThan(0);
  });

  it('restoring twice adds nothing (duplicate check) and never removes newer local data', async () => {
    const { t } = await busyMonth();
    const backup = await createBackup(t.db, { businessId: 'b1', businessName: 'NEH', exportedBy: 'o', appVersion: '1' });
    const p = parseBackup(JSON.stringify(backup), 'b1');
    if (!p.ok) throw new Error(p.problem);
    const preview = await previewRestore(t.db, p.backup);
    expect(preview.journal_entries.new).toBe(0);
    expect(preview.documents.new).toBe(0);
    expect((await applyRestore(t.db, p.backup)).added).toBe(0);
    const tb = trialBalance(await t.nets());
    expect(tb.balanced).toBe(true);
  });

  it('rejects damaged, foreign, newer or unbalanced backups before touching the database', async () => {
    const { t } = await busyMonth();
    const backup = await createBackup(t.db, { businessId: 'b1', businessName: 'NEH', exportedBy: 'o', appVersion: '1' });
    const text = JSON.stringify(backup);
    expect(parseBackup('not json', 'b1')).toMatchObject({ ok: false, problem: 'not_json' });
    expect(parseBackup(text, 'other')).toMatchObject({ ok: false, problem: 'other_business' });
    expect(parseBackup(text.replace('"amountPaise":', '"amountPaise":1'), 'b1')).toMatchObject({ ok: false });
    expect(parseBackup(JSON.stringify({ ...backup, version: 99 }), 'b1')).toMatchObject({ ok: false, problem: 'newer_version' });
    const tampered = structuredClone(backup);
    tampered.data.journal_entries[0].lines[0].d += 1;
    expect(parseBackup(JSON.stringify(tampered), 'b1')).toMatchObject({ ok: false, problem: 'checksum' });
    tampered.checksum = checksumOf(JSON.stringify(tampered.data)); // even with a "fixed" checksum…
    expect(parseBackup(JSON.stringify(tampered), 'b1')).toMatchObject({ ok: false, problem: 'invalid_entry' }); // …unbalanced is refused
  });
});
