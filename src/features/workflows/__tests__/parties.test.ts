/**
 * @jest-environment node
 *
 * Deleting a party archives it (history kept) and is refused while money is still owed.
 */
import { cash, must, rs, setup, TODAY } from './helpers';
import { archiveParty, emptyParty, saveParty } from '../catalog';
import { createSale, receivePayment } from '../sales';

describe('archive (delete) party', () => {
  it('refuses while the customer owes money; archives once settled, keeping the invoice', async () => {
    const t = await setup();
    const sofa = await t.product('Sofa', 1_000, 600, 2);
    const c = must(await saveParty(t.ctx, 'pc', null, emptyParty('customer', 'Ravi', '9876543210')));
    must(await createSale(t.ctx, { opId: 's1', number: 'N1', date: TODAY, customerId: c, lines: [{ productId: sofa, qty: 1, unitPaise: rs(1_000), discountPaise: 0, taxBps: 0 }], invoiceDiscountPaise: 0, deliveryPaise: 0, payments: [] }));
    const r = await archiveParty(t.ctx, 'a1', c);
    expect(r.ok ? null : r.error.reason).toBe('has_balance');
    must(await receivePayment(t.ctx, { opId: 'r1', customerId: c, payments: cash(1_000), date: TODAY }));
    must(await archiveParty(t.ctx, 'a2', c));
    expect((await t.repo.getRecord(c))?.active).toBe(false);
    expect(await t.repo.getDocument('s1')).not.toBeNull();
  });
});
