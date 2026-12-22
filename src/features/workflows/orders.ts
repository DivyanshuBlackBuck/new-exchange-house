import { type OrderData, type OrderStatus, ORDER_STATUSES } from '@/features/documents/types';
import { can, canEditRecord } from '@/types/roles';
import { newId } from '@/utils/ids';
import { validators } from '@/utils/validators';
import { divisionOfProduct, nextRecord } from './catalog';
import { type Ctx, Invalid, assertDivision, checkText, deny, run, txDivision } from './context';

export function validateOrder(d: OrderData) {
  checkText('name', d.name, 120, true);
  const ph = validators.phone(d.phone);
  if (ph) throw new Invalid('phone', ph);
  checkText('address', d.address, 300);
  checkText('notes', d.notes, 500);
  checkText('slot', d.deliverySlot, 40);
  if (!d.items.length) throw new Invalid('items', 'required');
  if (d.items.length > 40) throw new Invalid('items', 'too_many_items');
  for (const i of d.items) {
    if (!Number.isSafeInteger(i.qty) || i.qty <= 0) throw new Invalid('items', 'invalid_format');
    if (!Number.isSafeInteger(i.unitPaise) || i.unitPaise < 0) throw new Invalid('items', 'negative');
  }
  if (!Number.isSafeInteger(d.deliveryPaise) || d.deliveryPaise < 0) throw new Invalid('delivery', 'negative');
  if (!ORDER_STATUSES.includes(d.status)) throw new Invalid('status', 'invalid_format');
}

/**
 * Customer order with delivery schedule. Orders are operational records (no money is posted);
 * an advance is a separate customer_receipt, and the invoice is created by the POS from the order.
 */
export function saveOrder(ctx: Ctx, opId: string, id: string | null, data: OrderData) {
  return run(async () => {
    if (!can(ctx.role, 'manage_orders') || !canEditRecord(ctx.role, 'order')) throw deny();
    const d = { ...data, name: data.name.trim(), phone: data.phone.trim(), address: data.address.trim() };
    validateOrder(d);
    const existing = id ? await ctx.repo.getRecord<'order'>(id) : null;
    if (existing) d.saleId = existing.data.saleId;
    // An order belongs to one division for life; all its items must be that division's stock.
    d.division = existing ? assertDivision(ctx, existing.data.division ?? null) : txDivision(ctx);
    for (const i of d.items) if ((await divisionOfProduct(ctx, i.productId)) !== d.division) throw new Invalid('items', 'wrong_division');
    const rid = existing?.id ?? newId();
    await ctx.repo.commit({
      opId, businessId: ctx.businessId, userId: ctx.uid, action: existing ? 'order.update' : 'order.create',
      records: [nextRecord(ctx, 'order', rid, d, existing?.active ?? true, existing)],
      audit: { recordType: 'order', recordId: rid, before: existing ? { status: existing.data.status } : null, after: { number: d.number, status: d.status } },
    });
    return rid;
  });
}

export function setOrderStatus(ctx: Ctx, opId: string, id: string, status: OrderStatus) {
  return run(async () => {
    if (!can(ctx.role, 'manage_orders') || !canEditRecord(ctx.role, 'order')) throw deny();
    const o = await ctx.repo.getRecord<'order'>(id);
    if (!o || o.kind !== 'order') throw new Invalid('order', 'required');
    if (!ORDER_STATUSES.includes(status)) throw new Invalid('status', 'invalid_format');
    assertDivision(ctx, o.data.division ?? null);
    await ctx.repo.commit({
      opId, businessId: ctx.businessId, userId: ctx.uid, action: 'order.status',
      records: [nextRecord(ctx, 'order', id, { ...o.data, status }, o.active, o)],
      audit: { recordType: 'order', recordId: id, before: { status: o.data.status }, after: { status } },
    });
  });
}
