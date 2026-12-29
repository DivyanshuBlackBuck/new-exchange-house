import React, { useState } from 'react';
import { View } from 'react-native';
import { Button, IconButton, Text } from 'react-native-paper';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  Banner, Card, ChipTabs, DateField, DivisionChip, DivisionPicker, KV, ListCard, ListRow, NoAccess, PickerDialog, QtyStepper, Screen, SelectField, StatusChip, money0, toInput, useFmt, Fab,
} from '@/components/kit';
import { EmptyState, ErrorBanner, Field, LoadingView, MoneyField, PrimaryButton, useErrorText } from '@/components/ui';
import { useBiz, useOperationId, useTxDivision } from '@/hooks/useBiz';
import { useLive } from '@/hooks/useLive';
import { searchNames, useLocalName } from '@/localization/dynamic';
import { getBusinessRepository } from '@/repositories';
import { type OrderData, type OrderStatus, ORDER_STATUSES } from '@/features/documents/types';
import { saveOrder, setOrderStatus } from '@/features/workflows/orders';
import { balances } from '@/features/workflows/balances';
import { canPostEntry } from '@/types/roles';
import { AppError } from '@/types/models';
import { todayEpochDay } from '@/utils/dates';
import { add, mul, sumBy } from '@/utils/money';
import { space } from '@/theme/theme';

const statusTone = (s: OrderStatus) => (s === 'delivered' ? 'positive' : s === 'cancelled' ? 'neutral' : s === 'out_for_delivery' ? 'warning' : 'neutral');

export function OrdersScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const [filter, setFilter] = useState<'open' | 'today' | 'delivered' | 'all'>('open');
  const { data } = useLive(async () => (await getBusinessRepository()).listRecords(biz.bid, 'order', { division: biz.division }), [biz.bid, biz.division]);
  if (!biz.can('manage_orders')) return <NoAccess />;
  const today = todayEpochDay();
  const rows = (data ?? []).filter((o) => {
    const d = o.data as OrderData;
    if (filter === 'open') return d.status !== 'delivered' && d.status !== 'cancelled';
    if (filter === 'today') return d.deliveryDay !== null && d.deliveryDay <= today && d.status !== 'delivered' && d.status !== 'cancelled';
    if (filter === 'delivered') return d.status === 'delivered';
    return true;
  }).sort((a, b) => ((a.data as OrderData).deliveryDay ?? 1e9) - ((b.data as OrderData).deliveryDay ?? 1e9));
  return (
    <Screen title={t('orders_title')} fab={<Fab icon="plus" label={t('action_new_order')} onPress={() => router.push('/order-edit')} />}>
      <ChipTabs value={filter} onChange={setFilter} options={[
        { value: 'open', label: t('filter_open') }, { value: 'today', label: t('filter_due_today') }, { value: 'delivered', label: t('ostatus_delivered') }, { value: 'all', label: t('filter_all') },
      ]} />
      <ListCard items={rows} keyOf={(o) => o.id} empty={<EmptyState title={t('empty_orders')} body={t('empty_orders_body')} icon="truck-delivery-outline" />}
        render={(o) => {
          const d = o.data as OrderData;
          const late = d.deliveryDay !== null && d.deliveryDay < today && d.status !== 'delivered' && d.status !== 'cancelled';
          return (
            <ListRow icon="truck-delivery-outline" title={`${d.number} · ${d.name}`}
              subtitle={`${t(`ostatus_${d.status}`)}${d.deliveryDay !== null ? ` · ${f.day(d.deliveryDay)}${d.deliverySlot ? ` ${d.deliverySlot}` : ''}` : ''}${d.saleId ? ` · ${t('label_invoiced')}` : ''}`}
              right={f.money(add(sumBy(d.items, (i) => mul(i.unitPaise, i.qty)), d.deliveryPaise))} tone={late ? 'negative' : undefined} rightSub={late ? t('label_late') : undefined}
              onPress={() => router.push({ pathname: '/order-edit', params: { id: o.id } })}
              below={!biz.division ? <DivisionChip division={o.division ?? null} /> : undefined} />
          );
        }} />
    </Screen>
  );
}

interface Form { data: OrderData; delivery: string; prices: string[] }

export function OrderEditScreen() {
  const ln = useLocalName();
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const et = useErrorText();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const op = useOperationId();
  const tx = useTxDivision();
  const [form, setForm] = useState<Form | null>(null);
  const [pickProduct, setPickProduct] = useState(false);
  const [pickCustomer, setPickCustomer] = useState(false);
  const [err, setErr] = useState<AppError | null>(null);
  const [saving, setSaving] = useState(false);
  const { data } = useLive(async () => {
    const repo = await getBusinessRepository();
    const order = id ? await repo.getRecord<'order'>(id) : null;
    const [products, customers] = await Promise.all([repo.listRecords(biz.bid, 'product', { activeOnly: true, division: biz.division }), repo.listRecords(biz.bid, 'party', { activeOnly: true, subKind: 'customer' })]);
    const advance = order?.data.customerId && order.division ? await balances.customerAdvance(repo, biz.bid, order.data.customerId, order.division) : 0;
    const number = order ? order.data.number : await repo.nextNumber('ORD', 'order');
    return { order, products, customers, advance, number };
  }, [id, biz.bid, biz.division]);
  if (data && !form) {
    const d: OrderData = data.order?.data ?? {
      number: data.number, name: '', customerId: null, phone: '', address: '', items: [], deliveryPaise: 0, deliveryDay: todayEpochDay() + 1,
      deliverySlot: '', status: 'pending', saleId: null, notes: '',
    };
    setForm({ data: d, delivery: toInput(d.deliveryPaise), prices: d.items.map((i) => toInput(i.unitPaise)) });
  }
  if (!biz.can('manage_orders')) return <NoAccess />;
  if (!form || !data) return <LoadingView />;
  // An order outside the app-wide furniture mode is not shown, even from an old link.
  if (data.order && biz.division && data.order.division !== biz.division) return <Screen title={t('order_title')}><EmptyState title={t('not_found')} body="" /></Screen>;
  const d = form.data;
  const set = (patch: Partial<OrderData>) => setForm({ ...form, data: { ...d, ...patch } });
  const prices = form.prices.map(money0);
  const total = prices.every((p) => p !== null) ? add(sumBy(d.items.map((it, k) => mul(prices[k]!, it.qty)), (x) => x), money0(form.delivery) ?? 0) : null;
  const save = async (status?: OrderStatus) => {
    if (saving || prices.some((p) => p === null) || money0(form.delivery) === null) return;
    setSaving(true);
    setErr(null);
    const division = data.order?.division ?? tx.division;
    if (!division) { setSaving(false); return; }
    const ctx = await biz.ctx(division);
    const next = { ...d, deliveryPaise: money0(form.delivery)!, items: d.items.map((i, k) => ({ ...i, unitPaise: prices[k]! })), status: status ?? d.status };
    const r = id && status && status !== d.status ? await setOrderStatus(ctx, op.id, id, status) : await saveOrder(ctx, op.id, id ?? null, next);
    setSaving(false);
    op.renew();
    if (r.ok) { if (!id) router.replace({ pathname: '/order-edit', params: { id: r.value as string } }); else setForm({ ...form, data: next }); }
    else setErr(r.error);
  };
  const locked = d.status === 'delivered' || d.status === 'cancelled';
  return (
    <Screen title={id ? `${t('order_title')} ${d.number}` : t('action_new_order')}
      footer={!locked ? <PrimaryButton onPress={() => save()} loading={saving}>{t('action_save')}</PrimaryButton> : undefined}>
      {data.order ? <DivisionPicker value={data.order.division ?? null} onChange={() => undefined} allowed={tx.allowed} locked />
        : <DivisionPicker {...tx.picker} locked={d.items.length > 0} />}
      <ErrorBanner message={et(err)} />
      {id ? (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: space.sm }}>
            <Text variant="titleMedium" style={{ flex: 1 }}>{t('label_status')}</Text>
            <StatusChip label={t(`ostatus_${d.status}`)} tone={statusTone(d.status)} />
          </View>
          <ChipTabs value={d.status} onChange={(s) => save(s)} options={ORDER_STATUSES.map((s) => ({ value: s, label: t(`ostatus_${s}`) }))} />
          {data.advance ? <KV label={t('label_advance_held')} value={f.money(data.advance)} /> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.sm }}>
            {d.customerId && !d.saleId && canPostEntry(biz.role, 'customer_receipt') ? (
              <Button mode="outlined" icon="cash-lock" onPress={() => router.push({ pathname: '/payment', params: { mode: 'advance', partyId: d.customerId!, docId: id } })}>{t('action_take_advance')}</Button>
            ) : null}
            {!d.saleId && d.status !== 'cancelled' && biz.can('manage_sales') ? (
              <Button mode="contained" icon="receipt-text-outline" onPress={() => router.push({ pathname: '/sale-new', params: { orderId: id } })}>{t('action_create_invoice')}</Button>
            ) : null}
            {d.saleId ? <Button mode="outlined" icon="file-document-outline" onPress={() => router.push({ pathname: '/document/[id]', params: { id: d.saleId! } })}>{t('action_view_invoice')}</Button> : null}
          </View>
          {!d.customerId ? <Text variant="bodySmall">{t('order_advance_needs_customer')}</Text> : null}
        </Card>
      ) : null}
      <Card title={t('party_customer')}>
        <SelectField label={t('select_existing_customer')} value={data.customers.find((c) => c.id === d.customerId)?.data.name ?? t('none')} onPress={() => setPickCustomer(true)} disabled={locked} />
        <Field label={t('field_name')} value={d.name} onChangeText={(v) => set({ name: v })} editable={!locked} />
        <Field label={t('field_phone')} value={d.phone} onChangeText={(v) => set({ phone: v })} keyboardType="phone-pad" editable={!locked} />
        <Field label={t('field_delivery_address')} value={d.address} onChangeText={(v) => set({ address: v })} multiline editable={!locked} />
      </Card>
      <Card title={t('label_items', { arg1: d.items.length })}>
        {d.items.map((i, k) => (
          <View key={i.productId} style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
            <Text style={{ flex: 1 }}>{ln(i.name, data.products.find((x) => x.id === i.productId)?.data.names)}</Text>
            <MoneyField style={{ width: 110 }} label={t('field_rate')} value={form.prices[k]} onChangeText={(v) => setForm({ ...form, prices: form.prices.map((x, j) => (j === k ? v : x)) })} editable={!locked} />
            <QtyStepper value={i.qty} onChange={(n) => set({ items: d.items.map((x, j) => (j === k ? { ...x, qty: n } : x)) })} />
            {!locked ? <IconButton icon="close" size={16} onPress={() => { set({ items: d.items.filter((_, j) => j !== k) }); setForm((fm) => fm && { ...fm, prices: fm.prices.filter((_, j) => j !== k) }); }} accessibilityLabel={t('action_remove')} /> : null}
          </View>
        ))}
        {!locked ? <Button icon="plus" disabled={!(data.order?.division ?? tx.division)} onPress={() => setPickProduct(true)}>{t('action_add_item')}</Button> : null}
      </Card>
      <Card title={t('label_delivery')}>
        <DateField label={t('field_delivery_date')} value={d.deliveryDay ?? todayEpochDay()} max={null} onChange={(v) => set({ deliveryDay: v })} />
        <Field label={t('field_delivery_slot')} value={d.deliverySlot} onChangeText={(v) => set({ deliverySlot: v })} helper={t('delivery_slot_help')} editable={!locked} />
        <MoneyField label={t('field_delivery_charge')} value={form.delivery} onChangeText={(v) => setForm({ ...form, delivery: v })} editable={!locked} />
        {total !== null ? <KV label={t('label_order_total')} value={f.money(total)} bold /> : null}
      </Card>
      <Field label={t('field_notes')} value={d.notes} onChangeText={(v) => set({ notes: v })} multiline editable={!locked} />
      {locked ? <Banner icon="lock-outline" text={t('order_locked')} /> : null}
      <PickerDialog visible={pickProduct} title={t('action_add_item')} onDismiss={() => setPickProduct(false)}
        items={data.products.filter((p) => p.division === (data.order?.division ?? tx.division) && !d.items.some((i) => i.productId === p.id)).map((p) => ({ key: p.id, title: ln(p.data.name, p.data.names), subtitle: p.data.sku, search: searchNames(p.data.name, p.data.names), right: f.money(p.data.pricePaise) }))}
        onPick={(k) => {
          const p = data.products.find((x) => x.id === k)!;
          setForm({ ...form, data: { ...d, items: [...d.items, { productId: p.id, name: p.data.name, qty: 1, unitPaise: p.data.pricePaise }] }, prices: [...form.prices, toInput(p.data.pricePaise)] });
          setPickProduct(false);
        }} />
      <PickerDialog visible={pickCustomer} title={t('party_customer')} onDismiss={() => setPickCustomer(false)}
        items={[{ key: '', title: t('none') }, ...data.customers.map((c) => ({ key: c.id, title: c.data.name, subtitle: c.data.phone }))]}
        onPick={(k) => {
          const c = data.customers.find((x) => x.id === k);
          set({ customerId: k || null, name: c?.data.name ?? d.name, phone: c?.data.phone ?? d.phone, address: c?.data.address || d.address });
          setPickCustomer(false);
        }} />
    </Screen>
  );
}
