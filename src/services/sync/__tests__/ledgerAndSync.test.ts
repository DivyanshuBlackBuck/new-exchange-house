/**
 * @jest-environment node
 *
 * Ledger storage + dashboard + sync, on a real SQLite engine (sql.js).
 */
import { createTestDb } from '@/database/testDb';
import { syncDao } from '@/database/ledgerDao';
import { createLedgerRepository } from '@/repositories/ledgerRepository';
import { createSyncEngine } from '../syncEngine';
import { FakeRemote } from './fakeRemote';
import { PostingRules, type EntryMeta } from '@/features/accounting/postingRules';
import { loadDashboard } from '@/features/dashboard/dashboardData';
import { entryToDto, JOURNAL_ENTRIES } from '@/firebase/dtos';
import { rupees as rs } from '@/utils/money';
import { epochDayOf } from '@/utils/dates';

const TODAY = epochDayOf(2026, 12, 6);

let seq = 0;
const meta = (o: Partial<EntryMeta> = {}): EntryMeta => ({
  id: `e${++seq}`, businessId: 'b1', branchId: 'main', division: 'NEW', date: TODAY, createdBy: 'owner', createdAtMillis: 1_000 + seq, ...o,
});
const cash = (r: number) => [{ method: 'cash' as const, amount: rs(r) }];

async function setup() {
  const db = await createTestDb();
  const requests: string[] = [];
  const repo = createLedgerRepository(db, (b) => requests.push(b), () => 5_000);
  const remote = new FakeRemote();
  const engine = createSyncEngine(db, remote, () => 9_000);
  return { db, repo, remote, engine, requests };
}

describe('ledger storage', () => {
  it('posting the same entry twice does not duplicate it (double tap / retry)', async () => {
    const { db, repo, requests } = await setup();
    const sale = PostingRules.sale(meta({ id: 'sale-1' }), { customerId: null, items: [{ kind: 'owned', amount: rs(7_000), cost: rs(5_000) }], payments: cash(7_000) });
    await repo.post(sale, 'sale.create');
    await repo.post(sale, 'sale.create');
    expect((await syncDao.counts(db)).total).toBe(2); // one entry op + one audit op, not four
    const nets = await repo.nets('b1', null, TODAY, null);
    expect(nets.find((n) => n.account === 'CASH')?.net).toBe(rs(7_000));
    expect(requests).toContain('b1');
  });

  it('dashboard figures come from stored entries (TEST 1, 3, 4, 5 combined)', async () => {
    const { repo } = await setup();
    await repo.post(PostingRules.openingBalances(meta({ date: TODAY - 3 }), { cash: rs(50_000), bank: rs(20_000) }), 'a');
    await repo.post(PostingRules.purchase(meta({ date: TODAY - 1 }), { supplierId: 'sup1', goodsCost: rs(25_000), payments: [{ method: 'bank', amount: rs(15_000) }] }), 'a');
    await repo.post(PostingRules.sale(meta(), { customerId: null, items: [{ kind: 'owned', amount: rs(7_000), cost: rs(5_000) }], payments: cash(7_000) }), 'a');
    await repo.post(PostingRules.sale(meta(), { customerId: null, items: [{ kind: 'consignment', amount: rs(1_500), ownerId: 'ravi', ownerAmount: rs(1_000) }], payments: [{ method: 'upi', amount: rs(1_500) }] }), 'a');
    await repo.post(PostingRules.consignmentPayout(meta(), 'ravi', cash(600)), 'a');
    await repo.post(PostingRules.sale(meta(), { customerId: 'c1', items: [{ kind: 'owned', amount: rs(10_000), cost: rs(8_000) }], payments: cash(4_000) }), 'a');
    await repo.post(PostingRules.expense(meta(), 'rent', rs(5_000), 'cash'), 'a');

    const d = await loadDashboard(repo, 'b1', 'month', null, TODAY);
    expect(d.todayActivity.salesValue).toBe(rs(18_500));       // invoice value
    expect(d.todayPnl.revenue).toBe(rs(17_500));               // consignment counts margin only
    expect(d.todayPnl.costOfGoodsSold).toBe(rs(13_000));
    expect(d.todayPnl.grossProfit).toBe(rs(4_500));
    expect(d.todayPnl.netProfit).toBe(rs(-500));
    expect(d.todayActivity.cashReceived).toBe(rs(12_500));     // credit portion excluded
    expect(d.todayActivity.expenses).toBe(rs(5_000));
    expect(d.todayActivity.purchasesValue).toBe(0);
    expect(d.periodActivity.purchasesValue).toBe(rs(25_000));
    expect(d.position).toMatchObject({
      cash: rs(55_400), bank: rs(5_000), upi: rs(1_500), receivables: rs(6_000), payables: rs(10_000),
      ownerPayable: rs(400), inventoryValue: rs(12_000),
    });
    expect(d.hasOpeningBalance).toBe(true);
    expect(d.trend).toHaveLength(31);
  });

  it('a reversed entry is excluded from activity totals and nets to zero', async () => {
    const { repo } = await setup();
    const sale = PostingRules.sale(meta(), { customerId: null, items: [{ kind: 'owned', amount: rs(2_000), cost: rs(1_000) }], payments: cash(2_000) });
    await repo.post(sale, 'sale.create');
    await repo.post(PostingRules.reversal(meta(), sale), 'sale.cancel');
    const d = await loadDashboard(repo, 'b1', 'today', null, TODAY);
    expect(d.todayActivity.salesValue).toBe(0);
    expect(d.todayActivity.cashReceived).toBe(0);
    expect(d.todayPnl.revenue).toBe(0);
    expect(d.position.cash).toBe(0);
    expect(d.recent.find((r) => r.id === sale.id)?.isReversed).toBe(true);
  });

  it('staff see only their own entries; other businesses are never mixed in', async () => {
    const { repo } = await setup();
    await repo.post(PostingRules.sale(meta(), { customerId: null, items: [{ kind: 'owned', amount: rs(5_000), cost: 1 }], payments: cash(5_000) }), 'a');
    await repo.post(PostingRules.sale(meta({ createdBy: 'staff1' }), { customerId: null, items: [{ kind: 'owned', amount: rs(800), cost: 1 }], payments: cash(800) }), 'a');
    await repo.post(PostingRules.expense(meta({ businessId: 'other' }), 'rent', rs(9_999), 'cash'), 'a');
    const staff = await loadDashboard(repo, 'b1', 'today', 'staff1', TODAY);
    expect(staff.todayActivity.salesValue).toBe(rs(800));
    expect(staff.recent).toHaveLength(1);
    const owner = await loadDashboard(repo, 'b1', 'today', null, TODAY);
    expect(owner.todayActivity.expenses).toBe(0);
  });
});

describe('sync', () => {
  it('push uploads the outbox, marks entries synced and empties the queue', async () => {
    const { db, repo, remote, engine } = await setup();
    await repo.post(PostingRules.expense(meta({ id: 'exp-1' }), 'rent', rs(100), 'cash'), 'expense.create');
    expect(await engine.run('b1', 'owner')).toEqual({ kind: 'success' });
    expect((await syncDao.counts(db)).total).toBe(0);
    const doc = remote.docs.get(`b1/${JOURNAL_ENTRIES}/exp-1`)!;
    expect(doc.totalDebitPaise).toBe(doc.totalCreditPaise);
    expect(doc.createdBy).toBe('owner');
    expect(Number.isInteger(doc.amountPaise)).toBe(true);
    expect((await db.first<{ synced: number }>('SELECT synced FROM journal_entries WHERE id = ?', ['exp-1']))?.synced).toBe(1);
    expect(await syncDao.getKv(db, 'sync_last_success')).toBe('9000');
  });

  it('network failure keeps operations queued; retry succeeds', async () => {
    const { db, repo, remote, engine } = await setup();
    await repo.post(PostingRules.expense(meta(), 'rent', rs(100), 'cash'), 'a');
    remote.failure = Object.assign(new Error('offline'), { code: 'unavailable' });
    expect((await engine.run('b1', 'owner')).kind).toBe('retry');
    expect((await syncDao.counts(db)).pending).toBe(2);
    remote.failure = null;
    expect(await engine.run('b1', 'owner')).toEqual({ kind: 'success' });
    expect((await syncDao.counts(db)).total).toBe(0);
  });

  it('retry after an upload that actually succeeded does not duplicate', async () => {
    const { db, repo, remote, engine } = await setup();
    await repo.post(PostingRules.expense(meta({ id: 'dup' }), 'rent', rs(100), 'cash'), 'a');
    await remote.createIfAbsent('b1', JOURNAL_ENTRIES, 'dup', { id: 'dup' }); // reached server, app died before ack
    await engine.run('b1', 'owner');
    expect([...remote.docs.keys()].filter((k) => k.endsWith('/dup'))).toHaveLength(1);
    expect((await syncDao.counts(db)).total).toBe(0);
  });

  it('permission-denied is parked as a permanent failure; manual retry works', async () => {
    const { db, repo, remote, engine } = await setup();
    await repo.post(PostingRules.expense(meta(), 'rent', rs(100), 'cash'), 'a');
    remote.failure = Object.assign(new Error('denied'), { code: 'permission-denied' });
    expect(await engine.run('b1', 'owner')).toEqual({ kind: 'success' });
    expect((await syncDao.counts(db)).failed).toBe(2);
    expect(await syncDao.nextBatch(db, 'b1', 10)).toHaveLength(0);
    remote.failure = null;
    await syncDao.resetPermanentFailures(db);
    await engine.run('b1', 'owner');
    expect((await syncDao.counts(db)).total).toBe(0);
  });

  it("pull imports other devices' balanced entries once and rejects corrupt or foreign ones", async () => {
    const { repo, remote, engine } = await setup();
    const good = entryToDto(PostingRules.expense(meta({ id: 'remote-1', createdBy: 'u2' }), 'rent', rs(300), 'cash'));
    const corrupt = { ...good, id: 'remote-bad', lines: good.lines.map((l) => ({ ...l, d: l.d > 0 ? 1 : 0 })) };
    const foreign = { ...good, id: 'remote-foreign', businessId: 'other' };
    remote.remoteEntries = [good, corrupt, foreign];
    await engine.run('b1', 'owner');
    await engine.run('b1', 'owner');
    const d = await loadDashboard(repo, 'b1', 'today', null, TODAY);
    expect(d.todayActivity.expenses).toBe(rs(300));
    expect(d.recent.map((r) => r.id)).toEqual(['remote-1']);
  });

  it('queued operations survive an app restart', async () => {
    const first = await createTestDb();
    await createLedgerRepository(first, () => {}).post(PostingRules.expense(meta({ id: 'persist-1' }), 'rent', rs(100), 'cash'), 'a');
    const bytes = first.export();
    first.close(); // app killed
    const reopened = await createTestDb(bytes);
    expect((await syncDao.counts(reopened)).total).toBe(2);
    const remote = new FakeRemote();
    expect(await createSyncEngine(reopened, remote).run('b1', 'owner')).toEqual({ kind: 'success' });
    expect((await syncDao.counts(reopened)).total).toBe(0);
  });

  it('shared phone after logout: only the signed-in user changes upload; others stay queued, none lost', async () => {
    const { db, repo, remote, engine } = await setup();
    for (let i = 0; i < 30; i++) await repo.post(PostingRules.expense(meta({ id: `other-${i}`, createdBy: 'previous-user' }), 'rent', rs(1), 'cash'), 'a');
    await repo.post(PostingRules.expense(meta({ id: 'mine', createdBy: 'owner' }), 'rent', rs(2), 'cash'), 'a');
    expect((await engine.run('b1', 'owner')).kind).toBe('success');
    expect(remote.docs.has(`b1/${JOURNAL_ENTRIES}/mine`)).toBe(true);
    expect(remote.docs.has(`b1/${JOURNAL_ENTRIES}/other-0`)).toBe(false);
    const c = await syncDao.counts(db);
    expect(c.failed).toBe(0);
    expect(c.pending).toBeGreaterThanOrEqual(30); // still queued for "previous-user"
    expect((await engine.run('b1', 'previous-user')).kind).toBe('success');
    expect((await syncDao.counts(db)).total).toBe(0);
  });
});
