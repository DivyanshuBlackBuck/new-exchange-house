/**
 * @jest-environment node
 *
 * Editing a sale: the old invoice is cancelled and the corrected one saved in ONE commit — stock,
 * books and customer balance always match, a retry never saves twice.
 */
import { position, trialBalance } from '@/features/accounting/calculator';
import { cash, must, rs, setup, TODAY } from './helpers';
import { createSale, receivePayment, reviseSale } from '../sales';
import { emptyParty, saveParty } from '../catalog';
import { balances } from '../balances';

const line = (productId: string, qty: number, unit: number) => ({ productId, qty, unitPaise: rs(unit), discountPaise: 0, taxBps: 0 });
const base = { date: TODAY, invoiceDiscountPaise: 0, deliveryPaise: 0 };

describe('edit sale', () => {
  it('replaces the invoice atomically: stock, revenue and customer due follow the new values', async () => {
    const t = await setup();
    const sofa = await t.product('Sofa', 1_000, 600, 5);
    const c = must(await saveParty(t.ctx, 'c1', null, emptyParty('customer', 'Ravi', '9876543210')));
    const s = must(await createSale(t.ctx, { ...base, opId: 's1', number: 'NEH-1', customerId: c, lines: [line(sofa, 2, 1_000)], payments: cash(500) }));
    expect(await t.stock(sofa)).toBe(3);
    must(await receivePayment(t.ctx, { opId: 'r1', customerId: c, payments: cash(500), invoiceId: s.id, date: TODAY }));

    // The edit form starts with the payments taken at the counter (they are re-recorded on the new invoice).
    const edit = { opId: 'e1', saleId: s.id, reason: 'Wrong quantity', sale: { ...base, customerId: c, lines: [line(sofa, 3, 1_000)], payments: cash(500) } };
    const r = must(await reviseSale(t.ctx, edit));
    expect(r.number).toBe('NEH-1');
    expect(r.total).toBe(rs(3_000));
    // Old 2 back, new 3 out: 5 − 3.
    expect(await t.stock(sofa)).toBe(2);
    // ₹500 at the counter + ₹500 received later settle part of the new ₹3,000 invoice.
    expect(await balances.customerDue(t.repo, 'b1', c)).toBe(rs(2_000));
    const nets = await t.ledger.nets('b1', null, TODAY, null, null);
    expect(trialBalance(nets).balanced).toBe(true);
    expect(position(nets).inventoryValue).toBe(rs(1_200));

    // A double tap / retry writes nothing more.
    must(await reviseSale(t.ctx, edit));
    expect(await t.stock(sofa)).toBe(2);
    const old = await t.repo.getDocument(s.id);
    expect(old?.voided).toBe(true);
  });

  it('may reuse the stock the old invoice held, but never more than is on hand', async () => {
    const t = await setup();
    const bed = await t.product('Bed', 2_000, 1_000, 2);
    const s = must(await createSale(t.ctx, { ...base, opId: 's1', number: 'NEH-1', customerId: null, lines: [line(bed, 2, 2_000)], payments: cash(4_000) }));
    expect(await t.stock(bed)).toBe(0);
    const ok = await reviseSale(t.ctx, { opId: 'e1', saleId: s.id, reason: 'Price', sale: { ...base, customerId: null, lines: [line(bed, 2, 1_900)], payments: cash(3_800) } });
    expect(ok.ok).toBe(true);
    const tooMany = await reviseSale(t.ctx, { opId: 'e2', saleId: ok.ok ? ok.value.id : '', reason: 'More', sale: { ...base, customerId: null, lines: [line(bed, 3, 1_900)], payments: cash(5_700) } });
    expect(tooMany.ok).toBe(false);
    expect(await t.stock(bed)).toBe(0);
  });

  it('staff without permission to cancel documents cannot edit a sale', async () => {
    const t = await setup();
    const bed = await t.product('Bed', 2_000, 1_000, 2);
    const s = must(await createSale(t.ctx, { ...base, opId: 's1', number: 'NEH-1', customerId: null, lines: [line(bed, 1, 2_000)], payments: cash(2_000) }));
    const r = await reviseSale(t.ctxFor('sales'), { opId: 'e1', saleId: s.id, reason: 'x', sale: { ...base, customerId: null, lines: [line(bed, 1, 1_000)], payments: cash(1_000) } });
    expect(r.ok).toBe(false);
  });
});
