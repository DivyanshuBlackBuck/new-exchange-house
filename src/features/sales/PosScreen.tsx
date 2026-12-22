import React, { useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Dialog, Divider, Icon, IconButton, Portal, Text } from 'react-native-paper';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  Banner, Card, ChipTabs, DivisionPicker, KV, ListRow, NoAccess, PaymentsEditor, PickerDialog, QtyStepper, Screen, SelectField, money0, rowsToPayments, toInput, useFmt, type PaymentRow, SearchField, HeaderButton, ActionBar, StatusChip,
} from '@/components/kit';
import { ConfirmDialog, EmptyState, ErrorBanner, Field, LoadingView, MoneyField, PrimaryButton, useErrorText } from '@/components/ui';
import { useBiz, useOperationId, useTxDivision } from '@/hooks/useBiz';
import { useLive } from '@/hooks/useLive';
import { getBusinessRepository } from '@/repositories';
import { createSale, type CartLine } from '@/features/workflows/sales';
import { balances } from '@/features/workflows/balances';
import { priceInvoice, PricingError, TAX_RATES_BPS } from '@/features/sales/pricing';
import type { OrderData } from '@/features/documents/types';
import { documentHtmlWithLogo } from '@/services/printing';
import { printHtml, sharePdf } from '@/services/files';
import { AppError } from '@/types/models';
import { todayEpochDay } from '@/utils/dates';
import { type Paise, sumBy } from '@/utils/money';
import { elevation, radius, space, useAppTheme } from '@/theme/theme';
import { FadeInItem, PressableScale, SuccessMark } from '@/components/motion';
import { taxLabel } from '@/features/inventory/screens';

interface Line extends CartLine { name: string; stock: number; kind: string; division: string | null }

export function PosScreen() {
  const { t, i18n } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const et = useErrorText();
  const theme = useAppTheme();
  const params = useLocalSearchParams<{ add?: string; orderId?: string }>();
  const op = useOperationId();
  const tx = useTxDivision();
  const numberRef = useRef<{ op: string; number: string } | null>(null);
  const [q, setQ] = useState('');
  const [cart, setCart] = useState<Line[]>([]);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [newCustomer, setNewCustomer] = useState<{ name: string; phone: string } | null>(null);
  const [discount, setDiscount] = useState('');
  const [delivery, setDelivery] = useState('');
  const [payments, setPayments] = useState<PaymentRow[]>([{ method: 'cash', amount: '' }]);
  const [useAdvance, setUseAdvance] = useState(false);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [pickCustomer, setPickCustomer] = useState(false);
  const [addCustomer, setAddCustomer] = useState<{ name: string; phone: string } | null>(null);
  const [editLine, setEditLine] = useState<number | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<AppError | null>(null);
  const [stockProblem, setStockProblem] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: string; number: string; total: Paise; due: Paise } | null>(null);
  const [handled, setHandled] = useState<string | null>(null);
  const [mixProblem, setMixProblem] = useState<string | null>(null);

  const { data } = useLive(async () => {
    const repo = await getBusinessRepository();
    const [products, stock, customers] = await Promise.all([
      repo.listRecords(biz.bid, 'product', { activeOnly: true }), repo.stockMap(biz.bid), repo.listRecords(biz.bid, 'party', { activeOnly: true }),
    ]);
    // Advances and dues are kept per division: only this sale's division counts here.
    const advance = customerId && tx.division ? await balances.customerAdvance(repo, biz.bid, customerId, tx.division) : 0;
    const due = customerId && tx.division ? await balances.customerDue(repo, biz.bid, customerId, tx.division) : 0;
    const order = params.orderId ? await repo.getRecord<'order'>(params.orderId) : null;
    return { products, stock, customers: customers.filter((c) => c.data.kind === 'customer'), advance, due, order };
  }, [biz.bid, customerId, params.orderId, tx.division]);

  const add = (productId: string, qty = 1, unitPaise?: number) => {
    const p = data?.products.find((x) => x.id === productId);
    if (!p) return;
    // A sale belongs to one division: the first item fixes it (taken from the item itself, never guessed);
    // items of the other division cannot be added to the same bill.
    const pd = p.division ?? null;
    if (!pd) { setMixProblem(t('error_unclassified')); return; }
    if (tx.division && pd !== tx.division) { setMixProblem(t('error_mixed_division', { arg1: t(`division_${tx.division}`) })); return; }
    if (!tx.allowed.includes(pd)) return;
    setMixProblem(null);
    if (!tx.division) tx.setDivision(pd);
    setCart((c) => {
      const i = c.findIndex((l) => l.productId === productId);
      if (i >= 0) return c.map((l, j) => (j === i ? { ...l, qty: l.qty + qty } : l));
      return [...c, { productId, qty, unitPaise: unitPaise ?? p.data.pricePaise, discountPaise: 0, taxBps: p.data.taxBps, name: p.data.name, stock: data?.stock.get(p.id) ?? 0, kind: p.data.ownership, division: pd }];
    });
  };
  // Deep links: "Sell" from a product, or invoice an order.
  const key = `${params.add ?? ''}|${params.orderId ?? ''}`;
  if (data && handled !== key) {
    setHandled(key);
    if (params.add) add(params.add);
    const o = data.order;
    if (o && o.kind === 'order' && !o.data.saleId) {
      const od = o.data as OrderData;
      od.items.forEach((i) => add(i.productId, i.qty, i.unitPaise));
      setCustomerId(od.customerId);
      setDelivery(toInput(od.deliveryPaise));
      setOrderId(o.id);
    }
  }

  const priced = useMemo(() => {
    try {
      const disc = money0(discount), del = money0(delivery);
      if (disc === null || del === null) return null;
      return priceInvoice(cart, disc, del);
    } catch (e) {
      if (e instanceof PricingError) return null;
      throw e;
    }
  }, [cart, discount, delivery]);
  const results = useMemo(() => {
    if (!data || !q.trim()) return [];
    const s = q.trim().toLowerCase();
    return data.products.filter((p) => !tx.division || p.division === tx.division).filter((p) => `${p.data.name} ${p.data.sku} ${p.data.barcode}`.toLowerCase().includes(s)).slice(0, 8);
  }, [data, q, tx.division]);

  const quick = useMemo(() => (data ? data.products
    .filter((p) => (data.stock.get(p.id) ?? 0) > 0 && (!tx.division || p.division === tx.division) && !cart.some((l) => l.productId === p.id))
    .slice(0, 12) : []), [data, tx.division, cart]);
  if (!biz.can('manage_sales')) return <NoAccess />;
  if (!data) return <LoadingView />;
  const customer = data.customers.find((c) => c.id === customerId);
  const advance = useAdvance && priced ? Math.min(data.advance, priced.total) : 0;
  const paid = rowsToPayments(payments);
  const total = priced?.total ?? 0;
  const due = paid ? total - sumBy(paid, (p) => p.amount) - advance : 0;
  const canCheckout = !!tx.division && cart.length > 0 && !!priced && !!paid && due >= 0 && (due === 0 || !!customer || !!newCustomer);

  const reset = () => {
    setCart([]); setCustomerId(null); setNewCustomer(null); setDiscount(''); setDelivery(''); setPayments([{ method: 'cash', amount: '' }]);
    setUseAdvance(false); setOrderId(null); setDone(null); setMixProblem(null); setErr(null); setStockProblem(null); op.renew(); numberRef.current = null;
  };
  const submit = async (allowNegativeStock = false) => {
    setConfirm(false);
    if (saving || !paid) return;
    setSaving(true);
    setErr(null);
    setStockProblem(null);
    const repo = await getBusinessRepository();
    if (numberRef.current?.op !== op.id) numberRef.current = { op: op.id, number: await repo.nextNumber(biz.business.invoicePrefix || 'NEH', 'sale') };
    const r = await createSale(await biz.ctx(tx.division), {
      opId: op.id, number: numberRef.current.number, date: todayEpochDay(), customerId: customer?.id ?? null, newCustomer,
      lines: cart.map(({ productId, qty, unitPaise, discountPaise, taxBps }) => ({ productId, qty, unitPaise, discountPaise, taxBps })),
      invoiceDiscountPaise: money0(discount) ?? 0, deliveryPaise: money0(delivery) ?? 0, payments: paid, advanceAppliedPaise: advance,
      orderId, allowNegativeStock,
    });
    setSaving(false);
    if (r.ok) setDone({ id: r.value.id, number: r.value.number, total: r.value.total, due: r.value.due });
    else if (r.error.reason === 'insufficient_stock') setStockProblem(cart.find((l) => r.error.field === `stock:${l.productId}`)?.name ?? '');
    else setErr(r.error);
  };
  const printInvoice = async (mode: 'print' | 'share') => {
    if (!done) return;
    const doc = await (await getBusinessRepository()).getDocument(done.id);
    if (!doc) return;
    const html = await documentHtmlWithLogo(biz.business, doc, t, i18n.language);
    if (mode === 'print') await printHtml(html); else await sharePdf(`Invoice-${done.number}`, html);
  };

  if (done) {
    return (
      <Screen title={t('nav_sell')} back={false} refreshable={false} footer={<PrimaryButton icon="plus" onPress={reset}>{t('action_new_sale')}</PrimaryButton>}>
        <View style={{ alignItems: 'center', marginTop: space.lg }}>
          <SuccessMark />
          <Text variant="titleLarge" style={{ fontWeight: '800', textAlign: 'center' }}>{t('sale_done_title', { arg1: done.number })}</Text>
          <Text variant="displaySmall" style={{ fontWeight: '800', marginTop: space.sm, fontVariant: ['tabular-nums'] }}>{f.money(done.total)}</Text>
          {done.due > 0 ? <StatusChip label={`${t('label_balance_due')} ${f.money(done.due)}`} tone="warning" /> : <StatusChip label={t('label_paid_full')} tone="positive" />}
        </View>
        <View style={{ marginTop: space.lg }}>
          <ActionBar actions={[
            { key: 'print', icon: 'printer-outline', label: t('action_print'), primary: true, onPress: () => printInvoice('print') },
            { key: 'share', icon: 'share-variant-outline', label: t('action_share_pdf'), onPress: () => printInvoice('share') },
            { key: 'view', icon: 'file-document-outline', label: t('action_view_invoice'), onPress: () => router.push({ pathname: '/document/[id]', params: { id: done.id } }) },
          ]} />
        </View>
      </Screen>
    );
  }

  const line = editLine !== null ? cart[editLine] : null;
  return (
    <Screen title={t('nav_sell')} back={false}
      actions={<HeaderButton icon="history" onPress={() => router.push('/sales')} label={t('sales_history')} />}
      footer={cart.length ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <View style={{ flex: 1 }}>
            <Text variant="labelMedium" style={{ color: theme.colors.onSurfaceVariant }}>{t('pos_items_total', { arg1: cart.reduce((n, l) => n + l.qty, 0) })}</Text>
            <Text variant="headlineSmall" style={{ fontWeight: '800', fontVariant: ['tabular-nums'] }}>{f.money(total)}</Text>
          </View>
          <PrimaryButton icon="check" onPress={() => setConfirm(true)} disabled={!canCheckout} loading={saving} style={{ minWidth: 150 }}>{t('action_checkout')}</PrimaryButton>
        </View>
      ) : undefined}>
      <DivisionPicker {...tx.picker} locked={cart.length > 0} onChange={(d) => { tx.setDivision(d); setUseAdvance(false); }} />
      <ErrorBanner message={et(err)} />
      {mixProblem ? <Banner icon="alert-outline" tone="warning" text={mixProblem} /> : null}
      {stockProblem !== null ? (
        <Card>
          <Banner icon="alert-outline" tone="warning" text={t('error_stock_item', { arg1: stockProblem })} />
          {biz.role === 'owner' || biz.role === 'manager' ? <Button onPress={() => submit(true)}>{t('action_sell_anyway')}</Button> : null}
        </Card>
      ) : null}
      {orderId ? <Banner icon="truck-delivery-outline" text={t('pos_from_order', { arg1: data.order?.data.number ?? '' })} /> : null}
      <SearchField value={q} onChangeText={setQ} placeholder={t('pos_search')}
        onSubmitEditing={() => {
          const s = q.trim().toLowerCase();
          const exact = data.products.find((p) => p.data.barcode === q.trim() || p.data.sku.toLowerCase() === s);
          const pick = exact ?? (results.length === 1 ? results[0] : null);
          if (pick) { add(pick.id); setQ(''); }
        }} />
      {results.length ? (
        <Card flush>
          {results.map((p, i) => (
            <View key={p.id}>
              {i ? <Divider style={{ marginLeft: 68 }} /> : null}
              <ListRow icon="plus" iconTone="positive" title={p.data.name} subtitle={`${p.data.sku ? `${p.data.sku} · ` : ''}${t('label_in_stock', { arg1: data.stock.get(p.id) ?? 0 })}`}
                right={f.money(p.data.pricePaise)} tone={(data.stock.get(p.id) ?? 0) <= 0 ? 'negative' : undefined}
                onPress={() => { add(p.id); setQ(''); }} />
            </View>
          ))}
        </Card>
      ) : !q.trim() && quick.length ? (
        <View>
          <Text variant="labelLarge" style={{ color: theme.colors.onSurfaceVariant, marginBottom: space.sm }}>{t('pos_quick_add')}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
            {quick.map((p) => (
              <PressableScale key={p.id} onPress={() => add(p.id)} scaleTo={0.94} accessibilityLabel={`${t('action_add')} ${p.data.name}`}
                style={[styles.quick, { backgroundColor: theme.colors.surface, borderColor: theme.colors.outlineVariant, borderWidth: theme.dark ? StyleSheet.hairlineWidth : 0, shadowColor: theme.ext.shadow }, elevation[1]]}>
                <View style={[styles.quickIcon, { backgroundColor: (p.division ? theme.ext.division[p.division] : theme.colors.secondary) + '18' }]}>
                  <Icon source={p.data.ownership === 'second_hand' ? 'recycle' : p.data.ownership === 'consignment' ? 'handshake-outline' : 'sofa-outline'} size={20}
                    color={p.division ? theme.ext.division[p.division] : theme.colors.secondary} />
                </View>
                <Text variant="labelLarge" numberOfLines={2} style={{ marginTop: space.sm, fontWeight: '700' }}>{p.data.name}</Text>
                <Text variant="labelMedium" style={{ color: theme.colors.secondary, fontWeight: '700', marginTop: 2 }}>{f.money(p.data.pricePaise)}</Text>
              </PressableScale>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {cart.length === 0 ? <EmptyState title={t('pos_empty_title')} body={t('pos_empty')} icon="cart-outline" /> : (
        <Card title={t('pos_cart', { arg1: cart.length })} right={<Button compact textColor={theme.colors.error} onPress={() => setCart([])}>{t('action_clear')}</Button>}>
          {cart.map((l, i) => {
            const pl = priced?.lines[i];
            return (
              <FadeInItem key={l.productId} index={i}>
                {i ? <Divider style={{ marginVertical: space.xs }} /> : null}
                <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: space.xs }}>
                  <View style={{ flex: 1 }}>
                    <Text variant="titleSmall" style={{ fontWeight: '700' }} onPress={() => setEditLine(i)}>{l.name}</Text>
                    <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }} onPress={() => setEditLine(i)}>
                      {f.money(l.unitPaise)}{l.discountPaise ? ` − ${f.money(l.discountPaise)}` : ''}{l.taxBps ? ` · ${t('field_gst')} ${taxLabel(l.taxBps)}` : ''}
                      {l.qty > l.stock ? ` · ${t('label_in_stock', { arg1: l.stock })}` : ''}
                    </Text>
                  </View>
                  <IconButton icon="close" size={16} onPress={() => setCart(cart.filter((_, j) => j !== i))} accessibilityLabel={t('action_remove')} />
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <QtyStepper value={l.qty} onChange={(n) => setCart(cart.map((x, j) => (j === i ? { ...x, qty: n } : x)))} />
                  <Text variant="titleMedium" style={{ flex: 1, textAlign: 'right', fontWeight: '800', fontVariant: ['tabular-nums'] }}>{pl ? f.money(pl.net + pl.tax) : '—'}</Text>
                </View>
              </FadeInItem>
            );
          })}
        </Card>
      )}

      <SelectField label={t('party_customer')} icon="account-outline"
        value={newCustomer ? `${newCustomer.name} (${t('label_new')})` : customer ? `${customer.data.name}${customer.data.phone ? ` · ${customer.data.phone}` : ''}` : t('walk_in_customer')}
        onPress={() => setPickCustomer(true)} />
      {customer && (data.due !== 0 || data.advance > 0) ? (
        <Text variant="bodySmall">
          {data.due > 0 ? t('customer_due_note', { arg1: f.money(data.due) }) : data.due < 0 ? t('customer_credit_note', { arg1: f.money(-data.due) }) : ''}
          {data.advance > 0 ? ` ${t('customer_advance_note', { arg1: f.money(data.advance) })}` : ''}
        </Text>
      ) : null}
      {customer && data.advance > 0 ? (
        <ChipTabs value={useAdvance ? 'y' : 'n'} onChange={(v) => setUseAdvance(v === 'y')}
          options={[{ value: 'n', label: t('advance_keep') }, { value: 'y', label: t('advance_apply', { arg1: f.money(Math.min(data.advance, total)) }) }]} />
      ) : null}

      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <MoneyField style={{ flex: 1 }} label={t('field_invoice_discount')} value={discount} onChangeText={setDiscount}
          errorText={money0(discount) === null || (cart.length > 0 && !priced) ? t('error_invalid_amount') : undefined} />
        <MoneyField style={{ flex: 1 }} label={t('field_delivery_charge')} value={delivery} onChangeText={setDelivery} />
      </View>
      {priced && cart.length ? (
        <Card>
          <KV label={t('label_subtotal')} value={f.money(priced.gross)} />
          {priced.discount ? <KV label={t('field_discount')} value={`− ${f.money(priced.discount)}`} /> : null}
          {priced.tax ? <KV label={t('field_gst')} value={f.money(priced.tax)} /> : null}
          {priced.delivery ? <KV label={t('field_delivery_charge')} value={f.money(priced.delivery)} /> : null}
          {advance ? <KV label={t('label_advance_applied')} value={`− ${f.money(advance)}`} /> : null}
          <KV label={t('label_total')} value={f.money(priced.total)} bold />
        </Card>
      ) : null}
      {cart.length ? (
        <Card title={t('label_payment')}>
          <PaymentsEditor rows={payments} onChange={setPayments} total={total - advance} />
          {due > 0 && !customer && !newCustomer ? <Text style={{ color: theme.colors.error }}>{t('error_customer_required')}</Text> : null}
        </Card>
      ) : null}

      <PickerDialog visible={pickCustomer} title={t('party_customer')} onDismiss={() => setPickCustomer(false)}
        items={[{ key: '', title: t('walk_in_customer') }, ...data.customers.map((c) => ({ key: c.id, title: c.data.name, subtitle: c.data.phone, search: c.data.phone }))]}
        onPick={(k) => { setCustomerId(k || null); setNewCustomer(null); setUseAdvance(false); setPickCustomer(false); }}
        onCreate={(q2) => { setPickCustomer(false); setAddCustomer({ name: /^\d+$/.test(q2) ? '' : q2, phone: /^\d+$/.test(q2) ? q2 : '' }); }}
        createLabel={t('action_add_customer')} />
      <Portal>
        <Dialog visible={!!addCustomer} onDismiss={() => setAddCustomer(null)}>
          <Dialog.Title>{t('action_add_customer')}</Dialog.Title>
          <Dialog.Content>
            <Field label={t('field_name')} value={addCustomer?.name ?? ''} onChangeText={(v) => setAddCustomer((c) => c && { ...c, name: v })} />
            <Field label={t('field_phone')} value={addCustomer?.phone ?? ''} keyboardType="phone-pad" onChangeText={(v) => setAddCustomer((c) => c && { ...c, phone: v })} />
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setAddCustomer(null)}>{t('action_cancel')}</Button>
            <Button disabled={!addCustomer?.name.trim()} onPress={() => { setNewCustomer(addCustomer); setCustomerId(null); setAddCustomer(null); }}>{t('action_save')}</Button>
          </Dialog.Actions>
        </Dialog>
        <Dialog visible={!!line} onDismiss={() => setEditLine(null)}>
          <Dialog.Title>{line?.name}</Dialog.Title>
          {line ? <LineEditor line={line} onDone={(l) => { setCart(cart.map((x, j) => (j === editLine ? l : x))); setEditLine(null); }} onCancel={() => setEditLine(null)} /> : null}
        </Dialog>
      </Portal>
      <ConfirmDialog visible={confirm} title={t('action_checkout')}
        body={t('checkout_confirm', { arg1: f.money(total), arg2: f.money(Math.max(0, due)), arg3: newCustomer?.name ?? customer?.data.name ?? t('walk_in_customer') })}
        onConfirm={() => submit(false)} onDismiss={() => setConfirm(false)} />
    </Screen>
  );
}

function LineEditor({ line, onDone, onCancel }: { line: Line; onDone: (l: Line) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const [price, setPrice] = useState(toInput(line.unitPaise));
  const [disc, setDisc] = useState(toInput(line.discountPaise));
  const [tax, setTax] = useState(line.taxBps);
  const p = money0(price), d = money0(disc);
  const bad = p === null || d === null || (d ?? 0) > (p ?? 0) * line.qty;
  return (
    <>
      <Dialog.Content>
        <MoneyField label={t('field_rate')} value={price} onChangeText={setPrice} errorText={p === null ? t('error_invalid_amount') : undefined} />
        <MoneyField label={t('field_line_discount')} value={disc} onChangeText={setDisc} errorText={bad && p !== null ? t('error_exceeds_total') : undefined} />
        <Text variant="labelLarge">{t('field_gst')}</Text>
        <ChipTabs value={String(tax)} onChange={(v) => setTax(Number(v))} options={TAX_RATES_BPS.map((b) => ({ value: String(b), label: taxLabel(b) }))} />
      </Dialog.Content>
      <Dialog.Actions>
        <Button onPress={onCancel}>{t('action_cancel')}</Button>
        <Button disabled={bad} onPress={() => onDone({ ...line, unitPaise: p!, discountPaise: d!, taxBps: tax })}>{t('action_done')}</Button>
      </Dialog.Actions>
    </>
  );
}

const styles = StyleSheet.create({
  quick: { width: 132, borderRadius: radius.md, padding: space.md },
  quickIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
