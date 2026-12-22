/**
 * @jest-environment node
 *
 * Two phones of the same business, each with its own SQLite database, working offline and syncing
 * through one (fake) Firestore.
 */
import { createTestDb } from '@/database/testDb';
import { syncDao } from '@/database/ledgerDao';
import { createBusinessRepository } from '@/repositories/businessRepository';
import { createLedgerRepository } from '@/repositories/ledgerRepository';
import { createSyncEngine } from '../syncEngine';
import { FakeRemote } from './fakeRemote';
import type { Ctx } from '@/features/workflows/context';
import { emptyProduct, saveProduct } from '@/features/workflows/catalog';
import { createSale } from '@/features/workflows/sales';
import { voidDocument } from '@/features/workflows/documents';
import { recordExpense } from '@/features/workflows/money';
import { position } from '@/features/accounting/calculator';
import { epochDayOf } from '@/utils/dates';
import { rupees as rs } from '@/utils/money';
import type { Role } from '@/types/roles';

const TODAY = epochDayOf(2026, 12, 7);
let clock = 1_000;

async function device(remote: FakeRemote, uid: string, role: Role) {
  const db = await createTestDb();
  const repo = createBusinessRepository(db, () => undefined, () => ++clock);
  const ctx: Ctx = { repo, businessId: 'b1', uid, role, today: TODAY, invoicePrefix: 'NEH', lowStockThreshold: 2, now: () => ++clock, division: 'NEW', divisions: ['NEW', 'OLD'] };
  const engine = createSyncEngine(db, remote, () => ++clock);
  const ledger = createLedgerRepository(db, () => undefined);
  return { db, repo, ctx, sync: () => engine.run('b1', uid), position: async () => position(await ledger.nets('b1', null, TODAY, null)) };
}
const ok = <T,>(r: { ok: boolean; value?: T; error?: unknown }): T => {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value as T;
};
const sale = (ctx: Ctx, productId: string, opId: string, amount = 1_000, allowNegativeStock = false) => createSale(ctx, {
  opId, number: opId, date: TODAY, customerId: null, lines: [{ productId, qty: 1, unitPaise: rs(amount), discountPaise: 0, taxBps: 0 }],
  invoiceDiscountPaise: 0, deliveryPaise: 0, payments: [{ method: 'cash', amount: rs(amount) }], allowNegativeStock,
});

describe('multi-device offline sync', () => {
  it('products, stock and sales made offline on two phones converge after sync', async () => {
    const remote = new FakeRemote();
    const a = await device(remote, 'owner', 'owner');
    const b = await device(remote, 'mgr', 'manager');
    const chair = ok(await saveProduct(a.ctx, { opId: 'p1', data: { ...emptyProduct(), name: 'Chair', pricePaise: rs(1_000), costPaise: rs(600) }, openingQty: 5 }));
    await a.sync();
    await b.sync();
    expect(await b.repo.stockOf('b1', chair)).toBe(5);
    // Both offline, each sells 2.
    remote.failure = Object.assign(new Error('offline'), { code: 'unavailable' });
    ok(await sale(a.ctx, chair, 'sa1'));
    ok(await sale(a.ctx, chair, 'sa2'));
    ok(await sale(b.ctx, chair, 'sb1'));
    ok(await sale(b.ctx, chair, 'sb2'));
    expect((await a.sync()).kind).toBe('retry');
    expect((await syncDao.counts(a.db)).pending).toBeGreaterThan(0);
    remote.failure = null;
    for (const d of [a, b, a, b]) expect((await d.sync()).kind).toBe('success');
    for (const d of [a, b]) {
      expect(await d.repo.stockOf('b1', chair)).toBe(1);
      const p = await d.position();
      expect(p.cash).toBe(rs(4_000));
      expect(p.inventoryValue).toBe(rs(600));
      expect(await d.repo.listDocuments('b1', { types: ['sale'] })).toHaveLength(4);
      expect((await syncDao.counts(d.db)).total).toBe(0);
    }
  });

  it('a void synced before the voided sale still restores stock on the other phone', async () => {
    const remote = new FakeRemote();
    const a = await device(remote, 'owner', 'owner');
    const b = await device(remote, 'mgr', 'manager');
    const p = ok(await saveProduct(a.ctx, { opId: 'p1', data: { ...emptyProduct(), name: 'Bed', costPaise: rs(100) }, openingQty: 1 }));
    const s = ok(await sale(a.ctx, p, 's1'));
    ok(await voidDocument(a.ctx, { opId: 'v1', documentId: s.id, reason: 'mistake' }));
    await a.sync();
    // Simulate out-of-order arrival: the void document is listed before the sale.
    const docs = remote.log.get('documents')!;
    remote.log.set('documents', [...docs.filter((d) => d.id === 'v1'), ...docs.filter((d) => d.id !== 'v1')]);
    await b.sync();
    expect(await b.repo.stockOf('b1', p)).toBe(1);
    expect((await b.repo.getDocument(s.id))!.voided).toBe(true);
    expect((await b.position()).cash).toBe(0);
  });

  it('master data uses last-writer-wins: the newer edit survives on both phones', async () => {
    const remote = new FakeRemote();
    const a = await device(remote, 'owner', 'owner');
    const b = await device(remote, 'mgr', 'manager');
    const id = ok(await saveProduct(a.ctx, { opId: 'p1', data: { ...emptyProduct(), name: 'Sofa', pricePaise: rs(100) } }));
    await a.sync();
    await b.sync();
    const base = (await a.repo.getRecord<'product'>(id))!;
    ok(await saveProduct(a.ctx, { opId: 'e1', id, data: { ...base.data, pricePaise: rs(200) } }));
    ok(await saveProduct(b.ctx, { opId: 'e2', id, data: { ...base.data, pricePaise: rs(300) } })); // later edit
    await b.sync();
    await a.sync(); // A's older edit is stale on the server
    await b.sync();
    expect((await a.repo.getRecord<'product'>(id))!.data.pricePaise).toBe(rs(300));
    expect((await b.repo.getRecord<'product'>(id))!.data.pricePaise).toBe(rs(300));
  });

  it('sales staff download only the journal types they need; finance gets everything incl. audit logs', async () => {
    const remote = new FakeRemote();
    const owner = await device(remote, 'owner', 'owner');
    ok(await recordExpense(owner.ctx, { opId: 'x1', date: TODAY, categoryCode: 'rent', amountPaise: rs(500), method: 'cash', payee: '', note: '' }));
    const p = ok(await saveProduct(owner.ctx, { opId: 'p1', data: { ...emptyProduct(), name: 'Desk', costPaise: rs(10) }, openingQty: 3 }));
    ok(await sale(owner.ctx, p, 's1'));
    await owner.sync();
    remote.role = 'sales';
    const staff = await device(remote, 'staff', 'sales');
    await staff.sync();
    expect(remote.journalFilters.some((f) => f.types?.includes('sale') && !f.types.includes('expense'))).toBe(true);
    const entries = await staff.db.all<{ type: string }>('SELECT type FROM journal_entries');
    expect(entries.map((e) => e.type)).toEqual(['sale']); // no expense, no opening stock entry
    expect(await staff.repo.stockOf('b1', p)).toBe(2); // stock comes from documents
    expect(await staff.repo.auditLogs('b1')).toHaveLength(0);
    remote.role = 'owner';
    const owner2 = await device(remote, 'owner', 'owner');
    await owner2.sync();
    expect((await owner2.repo.auditLogs('b1')).length).toBeGreaterThan(0);
    expect((await owner2.position()).cash).toBe(rs(500));
  });

  it('corrupt or foreign documents and records are never imported', async () => {
    const remote = new FakeRemote();
    const a = await device(remote, 'owner', 'owner');
    remote.log.set('documents', [
      { id: 'd1', data: { businessId: 'other', branchId: 'main', docType: 'sale', createdBy: 'x', epochDay: 1, createdAtMillis: 1, body: { items: [] } } },
      { id: 'd2', data: { businessId: 'b1', branchId: 'main', docType: 'sale', createdBy: 'x', epochDay: 1, createdAtMillis: 1, body: { items: [{ productId: 'p', qty: 1.5 }] } } },
      { id: 'd3', data: { businessId: 'b1', branchId: 'main', docType: 'hack', createdBy: 'x', epochDay: 1, createdAtMillis: 1, body: {} } },
    ]);
    remote.log.set('records', [{ id: 'r1', data: { businessId: 'b1', kind: 'product', data: {}, active: true, updatedAtMillis: 1, updatedBy: 'x', createdAtMillis: 1 } }]);
    await a.sync();
    expect(await a.repo.listDocuments('b1')).toHaveLength(0);
    expect(await a.repo.listRecords('b1', 'product')).toHaveLength(0);
  });
});
