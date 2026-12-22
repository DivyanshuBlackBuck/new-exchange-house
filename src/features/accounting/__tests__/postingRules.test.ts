/** The brief's mandatory accounting scenarios (TEST 1–5) and edge cases, verified at ledger level. */
import { rupees as rs, ZERO } from '@/utils/money';
import { type EntryMeta, type Payment, PostingError, PostingRules } from '../postingRules';
import { type JournalEntry, type AccountKey, UnbalancedEntryError, validateEntry, totalDebit, totalCredit } from '../ledger';
import { netsOf, partyBalance, position, profitAndLoss } from '../calculator';

let seq = 0;
const meta = (): EntryMeta => ({ id: `e${++seq}`, businessId: 'b1', branchId: 'main', division: 'NEW', date: 20_000, createdBy: 'u1', createdAtMillis: 0 });
const cash = (r: number): Payment[] => [{ method: 'cash', amount: rs(r) }];
const pnl = (...e: JournalEntry[]) => profitAndLoss(netsOf(e));
const pos = (...e: JournalEntry[]) => position(netsOf(e));
const party = (a: AccountKey, id: string, ...e: JournalEntry[]) => partyBalance(netsOf(e, true), a, id);

describe('TEST 1: new stock', () => {
  it('buy 5 cupboards at 5000, sell one at 7000 → COGS 5000, gross profit 2000', () => {
    const opening = PostingRules.openingBalances(meta(), { cash: rs(50_000) });
    const purchase = PostingRules.purchase(meta(), { supplierId: 'sup1', goodsCost: rs(5_000) * 5, payments: cash(25_000) });
    const sale = PostingRules.sale(meta(), { customerId: null, items: [{ kind: 'owned', amount: rs(7_000), cost: rs(5_000) }], payments: cash(7_000) });
    expect(purchase.amount).toBe(rs(25_000));
    const p = pnl(opening, purchase, sale);
    expect(p.costOfGoodsSold).toBe(rs(5_000));
    expect(p.revenue).toBe(rs(7_000));
    expect(p.grossProfit).toBe(rs(2_000));
    expect(pos(opening, purchase, sale).inventoryValue).toBe(rs(20_000)); // unsold stock is not COGS
    expect(pos(opening, purchase, sale).cash).toBe(rs(32_000));
  });
  it('capitalises extra purchase costs into inventory', () => {
    const p = PostingRules.purchase(meta(), { supplierId: 's', goodsCost: rs(10_000), extraCosts: rs(500), payments: cash(10_500) });
    expect(pos(p).inventoryValue).toBe(rs(10_500));
    expect(pnl(p).netProfit).toBe(ZERO);
  });
});

describe('TEST 2: direct second-hand purchase', () => {
  it('buy 1000, sell 1500 → gross profit 500', () => {
    const buy = PostingRules.secondHandPurchase(meta(), { sellerId: 's1', purchasePrice: rs(1_000), payments: cash(1_000) });
    const sell = PostingRules.sale(meta(), { customerId: null, items: [{ kind: 'owned', amount: rs(1_500), cost: rs(1_000) }], payments: cash(1_500) });
    expect(pnl(buy, sell).grossProfit).toBe(rs(500));
    expect(pos(buy, sell).inventoryValue).toBe(ZERO);
  });
  it('total cost includes repair, transport, loading and other', () => {
    const buy = PostingRules.secondHandPurchase(meta(), {
      sellerId: 's1', purchasePrice: rs(1_000), repairCost: rs(200), transportCost: rs(100), loadingCost: rs(50), otherCost: rs(25), payments: cash(1_375),
    });
    expect(buy.amount).toBe(rs(1_375));
    const sell = PostingRules.sale(meta(), { customerId: null, items: [{ kind: 'owned', amount: rs(2_000), cost: rs(1_375) }], payments: cash(2_000) });
    expect(pnl(buy, sell).grossProfit).toBe(rs(625));
  });
  it('partial seller payment leaves a payable', () => {
    const buy = PostingRules.secondHandPurchase(meta(), { sellerId: 's1', purchasePrice: rs(3_000), payments: cash(1_000) });
    expect(party('PAYABLES', 's1', buy)).toBe(rs(2_000));
    const pay = PostingRules.supplierPayment(meta(), 's1', cash(2_000));
    expect(party('PAYABLES', 's1', buy, pay)).toBe(ZERO);
  });
});

describe('TEST 3: consignment', () => {
  it('margin 500, owner payable 1000, payouts 600 then 400, full 1500 never profit', () => {
    const sale = PostingRules.sale(meta(), { customerId: null, items: [{ kind: 'consignment', amount: rs(1_500), ownerId: 'ravi', ownerAmount: rs(1_000) }], payments: cash(1_500) });
    expect(pnl(sale).revenue).toBe(rs(500));
    expect(pnl(sale).consignmentCommission).toBe(rs(500));
    expect(pnl(sale).salesRevenue).toBe(ZERO);
    expect(pnl(sale).netProfit).toBe(rs(500));
    expect(pos(sale).ownerPayable).toBe(rs(1_000));
    expect(pos(sale).inventoryValue).toBe(ZERO);
    expect(pnl(sale).costOfGoodsSold).toBe(ZERO);
    const p1 = PostingRules.consignmentPayout(meta(), 'ravi', cash(600));
    expect(party('OWNER_PAYABLE', 'ravi', sale, p1)).toBe(rs(400));
    const p2 = PostingRules.consignmentPayout(meta(), 'ravi', cash(400));
    expect(party('OWNER_PAYABLE', 'ravi', sale, p1, p2)).toBe(ZERO);
    expect(pnl(sale, p1, p2).netProfit).toBe(rs(500));
    expect(pnl(sale, p1, p2).operatingExpenses).toBe(ZERO);
    expect(pos(sale, p1, p2).cash).toBe(rs(500));
  });
  it('sold below agreed amount: owner still owed in full', () => {
    const sale = PostingRules.sale(meta(), { customerId: null, items: [{ kind: 'consignment', amount: rs(900), ownerId: 'ravi', ownerAmount: rs(1_000) }], payments: cash(900) });
    expect(pos(sale).ownerPayable).toBe(rs(1_000));
    expect(pnl(sale).revenue).toBe(rs(-100));
  });
  it('mixed cart', () => {
    const sale = PostingRules.sale(meta(), {
      customerId: null,
      items: [{ kind: 'owned', amount: rs(7_000), cost: rs(5_000) }, { kind: 'consignment', amount: rs(1_500), ownerId: 'ravi', ownerAmount: rs(1_000) }],
      payments: cash(8_500),
    });
    expect(sale.amount).toBe(rs(8_500));
    expect(pnl(sale).revenue).toBe(rs(7_500));
    expect(pnl(sale).grossProfit).toBe(rs(2_500));
  });
});

describe('TEST 4: customer credit', () => {
  it('sell 10000, paid 4000 → outstanding 6000', () => {
    const sale = PostingRules.sale(meta(), { customerId: 'c1', items: [{ kind: 'owned', amount: rs(10_000), cost: rs(7_000) }], payments: cash(4_000) });
    expect(party('RECEIVABLES', 'c1', sale)).toBe(rs(6_000));
    expect(pos(sale).cash).toBe(rs(4_000));
    expect(pnl(sale).revenue).toBe(rs(10_000));
    const r = PostingRules.customerReceipt(meta(), 'c1', [{ method: 'upi', amount: rs(2_500) }]);
    expect(party('RECEIVABLES', 'c1', sale, r)).toBe(rs(3_500));
    expect(pnl(sale, r).revenue).toBe(rs(10_000));
  });
  it('rejects credit to walk-in and overpayment; supports split payment', () => {
    expect(() => PostingRules.sale(meta(), { customerId: null, items: [{ kind: 'owned', amount: rs(1_000), cost: rs(500) }], payments: cash(400) })).toThrow(PostingError);
    expect(() => PostingRules.sale(meta(), { customerId: 'c', items: [{ kind: 'owned', amount: rs(1_000), cost: rs(500) }], payments: cash(1_001) })).toThrow(PostingError);
    const s = PostingRules.sale(meta(), {
      customerId: null, items: [{ kind: 'owned', amount: rs(10_000), cost: rs(6_000) }],
      payments: [{ method: 'cash', amount: rs(2_000) }, { method: 'upi', amount: rs(3_000) }, { method: 'bank', amount: rs(5_000) }],
    });
    expect(pos(s)).toMatchObject({ cash: rs(2_000), upi: rs(3_000), bank: rs(5_000), receivables: ZERO });
  });
});

describe('TEST 5: expense', () => {
  it('expense 5000 reduces cash and net profit', () => {
    const opening = PostingRules.openingBalances(meta(), { cash: rs(20_000), bank: rs(10_000) });
    const e = PostingRules.expense(meta(), 'rent', rs(5_000), 'cash');
    expect(pos(opening, e).cash).toBe(rs(15_000));
    expect(pos(opening, e).bank).toBe(rs(10_000));
    expect(pnl(opening, e).netProfit).toBe(rs(-5_000));
    expect(pnl(opening).revenue).toBe(ZERO); // opening balance is equity, not income
  });
});

describe('other accounting rules', () => {
  it('supplier credit and partial payments; outstanding is not expense', () => {
    const p = PostingRules.purchase(meta(), { supplierId: 's', goodsCost: rs(30_000), payments: cash(10_000) });
    expect(party('PAYABLES', 's', p)).toBe(rs(20_000));
    expect(pnl(p).operatingExpenses).toBe(ZERO);
    const p1 = PostingRules.supplierPayment(meta(), 's', cash(5_000));
    const p2 = PostingRules.supplierPayment(meta(), 's', [{ method: 'bank', amount: rs(15_000) }]);
    expect(party('PAYABLES', 's', p, p1, p2)).toBe(ZERO);
  });
  it('GST collected is a liability; input credit offsets it', () => {
    const sale = PostingRules.sale(meta(), { customerId: null, items: [{ kind: 'owned', amount: rs(1_000), cost: rs(600) }], tax: rs(180), payments: cash(1_180) });
    expect(pnl(sale).revenue).toBe(rs(1_000));
    expect(pos(sale).gstPayable).toBe(rs(180));
    const pur = PostingRules.purchase(meta(), { supplierId: 's', goodsCost: rs(1_000), claimableTax: rs(50), payments: cash(1_050) });
    expect(pos(pur, sale).gstPayable).toBe(rs(130));
  });
  it('transfers are neither income nor expense', () => {
    const o = PostingRules.openingBalances(meta(), { cash: rs(10_000) });
    const t = PostingRules.transfer(meta(), 'cash', 'bank', rs(4_000));
    expect(pos(o, t)).toMatchObject({ cash: rs(6_000), bank: rs(4_000) });
    expect(pnl(o, t).netProfit).toBe(ZERO);
    expect(() => PostingRules.transfer(meta(), 'cash', 'cash', rs(1))).toThrow(PostingError);
  });
  it('reversal exactly cancels a sale incl. consignment and receivable', () => {
    const sale = PostingRules.sale(meta(), {
      customerId: 'c1',
      items: [{ kind: 'owned', amount: rs(7_000), cost: rs(5_000) }, { kind: 'consignment', amount: rs(1_500), ownerId: 'ravi', ownerAmount: rs(1_000) }],
      tax: rs(100), payments: cash(3_000),
    });
    const rev = PostingRules.reversal(meta(), sale);
    expect(rev.reversesEntryId).toBe(sale.id);
    expect(netsOf([sale, rev], true).every((n) => n.net === 0)).toBe(true);
    expect(() => PostingRules.reversal(meta(), rev)).toThrow(PostingError);
  });
  it('builders always balance; validator rejects bad entries', () => {
    const es = [
      PostingRules.openingBalances(meta(), { cash: 1, upi: 2 }),
      PostingRules.purchase(meta(), { supplierId: 's', goodsCost: rs(100), extraCosts: rs(7), claimableTax: rs(18), payments: cash(50) }),
      PostingRules.sale(meta(), { customerId: 'c', items: [{ kind: 'owned', amount: rs(100), cost: rs(60) }], tax: rs(18), deliveryCharge: rs(10), payments: cash(20) }),
      PostingRules.expense(meta(), 'misc', 1, 'upi'),
    ];
    es.forEach((e) => expect(totalDebit(e)).toBe(totalCredit(e)));
    const base = es[3];
    expect(() => validateEntry({ ...base, lines: [base.lines[0], { ...base.lines[1], credit: 0 }] })).toThrow(UnbalancedEntryError);
    expect(() => validateEntry({ ...base, lines: [{ ...base.lines[0], credit: 1 }, base.lines[1]] })).toThrow(UnbalancedEntryError);
    expect(() => validateEntry({ ...base, lines: [{ ...base.lines[0], debit: 0.5 }, { ...base.lines[1], credit: 0.5 }] })).toThrow(UnbalancedEntryError);
    expect(() => validateEntry({ ...base, type: 'reversal', reversesEntryId: null })).toThrow(UnbalancedEntryError);
  });
  it('rejects zero / negative amounts', () => {
    expect(() => PostingRules.expense(meta(), 'x', 0, 'cash')).toThrow(PostingError);
    expect(() => PostingRules.openingBalances(meta(), { cash: -1 })).toThrow(PostingError);
    expect(() => PostingRules.consignmentPayout(meta(), 'o', cash(0))).toThrow(PostingError);
    expect(() => PostingRules.sale(meta(), { customerId: null, items: [] })).toThrow(PostingError);
  });
});
