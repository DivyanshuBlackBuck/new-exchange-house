import React, { useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import { Button, Dialog, Divider, FAB, IconButton, Portal, Text } from 'react-native-paper';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  Banner, Card, ChipTabs, DateField, KV, ListRow, NoAccess, PaymentsEditor, PickerDialog, QtyStepper, RangeFilter, Screen, SelectField,
  money0, rangeOf, rowsToPayments, toInput, useFmt, type PaymentRow, type RangePreset,
} from '@/components/kit';
import { EmptyState, ErrorBanner, Field, LoadingView, MoneyField, PrimaryButton, useErrorText } from '@/components/ui';
import { useBiz, useOperationId } from '@/hooks/useBiz';
import { useLive } from '@/hooks/useLive';
import { getBusinessRepository } from '@/repositories';
import { CONDITIONS, type Condition, type DocType, type ProductData } from '@/features/documents/types';
import { createPurchase, createSecondHandPurchase, type PurchaseLine } from '@/features/workflows/purchases';
import { emptyProduct } from '@/features/workflows/catalog';
import { TAX_RATES_BPS, taxOn } from '@/features/sales/pricing';
import { taxLabel } from '@/features/inventory/screens';
import { docIconOf, docTotal } from '@/features/documents/screens';
import { AppError } from '@/types/models';
import { todayEpochDay } from '@/utils/dates';
import { add, mul, sumBy } from '@/utils/money';
import { space } from '@/theme/theme';

type PTab = 'purchase' | 'second_hand_purchase' | 'purchase_return';

export function PurchasesScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const [tab, setTab] = useState<PTab>('purchase');
  const [preset, setPreset] = useState<RangePreset>('month');
  const [range, setRange] = useState(rangeOf('month'));
  const { data } = useLive(async () => (await getBusinessRepository()).listDocuments(biz.bid, { types: [tab as DocType], range }), [biz.bid, tab, range]);
  if (!biz.can('manage_purchases')) return <NoAccess />;
  const rows = data ?? [];
  return (
    <Screen title={t('purchases_title')} scroll={false}
      fab={<FAB icon="plus" label={tab === 'second_hand_purchase' ? t('action_buy_used') : t('action_new_purchase')} style={{ position: 'absolute', right: space.lg, bottom: space.lg }}
        onPress={() => router.push(tab === 'second_hand_purchase' ? '/second-hand-new' : '/purchase-new')} />}>
      <View style={{ paddingHorizontal: space.lg }}>
        <ChipTabs value={tab} onChange={setTab} options={[
          { value: 'purchase', label: t('doc_purchase_plural') }, { value: 'second_hand_purchase', label: t('doc_second_hand_plural') },
          { value: 'purchase_return', label: t('doc_purchase_return_plural') },
        ]} />
        <RangeFilter preset={preset} range={range} onChange={(p, r) => { setPreset(p); setRange(r); }} />
        <Text variant="titleSmall" style={{ marginVertical: space.xs }}>{t('label_count_total', { arg1: rows.length, arg2: f.money(sumBy(rows.filter((d) => !d.voided), docTotal)) })}</Text>
      </View>
      {!data ? <LoadingView /> : (
        <FlatList data={rows} keyExtractor={(d) => d.id} ItemSeparatorComponent={Divider} contentContainerStyle={{ paddingBottom: 96 }}
          ListEmptyComponent={<EmptyState title={t('empty_purchases')} body={t('empty_purchases_body')} icon="cart-outline" />}
          renderItem={({ item: d }) => {
            const b = d.body as { supplierName?: string; sellerName?: string; productName?: string; duePaise?: number };
            return (
              <ListRow icon={docIconOf(d.docType)} title={b.productName ?? b.supplierName ?? d.number ?? ''}
                subtitle={`${f.day(d.date)}${d.number ? ` · ${d.number}` : ''}${b.sellerName ? ` · ${b.sellerName}` : ''}${d.voided ? ` · ${t('status_voided')}` : ''}`}
                right={f.money(docTotal(d))} rightSub={b.duePaise ? t('label_credit_amount', { arg1: f.money(b.duePaise) }) : undefined}
                tone={b.duePaise ? 'warning' : undefined} strike={d.voided}
                onPress={() => router.push({ pathname: '/document/[id]', params: { id: d.id } })} />
            );
          }} />
      )}
    </Screen>
  );
}

interface FormLine { productId: string | null; newProduct: ProductData | null; name: string; qty: number; cost: string; taxBps: number }

/** Supplier bill: existing or new products, transport/loading capitalised, cash or credit. */
export function PurchaseNewScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const et = useErrorText();
  const op = useOperationId();
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [newSupplier, setNewSupplier] = useState<{ name: string; phone: string } | null>(null);
  const [bill, setBill] = useState('');
  const [date, setDate] = useState(todayEpochDay());
  const [lines, setLines] = useState<FormLine[]>([]);
  const [extra, setExtra] = useState('');
  const [payments, setPayments] = useState<PaymentRow[]>([{ method: 'cash', amount: '' }]);
  const [notes, setNotes] = useState('');
  const [pickSupplier, setPickSupplier] = useState(false);
  const [pickProduct, setPickProduct] = useState(false);
  const [creating, setCreating] = useState<{ kind: 'supplier' | 'product'; name: string; phone: string; price: string } | null>(null);
  const [err, setErr] = useState<AppError | null>(null);
  const [saving, setSaving] = useState(false);
  const { data } = useLive(async () => {
    const repo = await getBusinessRepository();
    const [parties, products] = await Promise.all([repo.listRecords(biz.bid, 'party', { activeOnly: true }), repo.listRecords(biz.bid, 'product', { activeOnly: true })]);
    return { suppliers: parties.filter((p) => p.data.kind === 'supplier'), products: products.filter((p) => p.data.ownership === 'new') };
  }, [biz.bid]);
  const totals = useMemo(() => {
    const goods = lines.map((l) => { const c = money0(l.cost); return c === null ? null : mul(c, l.qty); });
    if (goods.some((g) => g === null)) return null;
    const ex = money0(extra);
    if (ex === null) return null;
    const g = sumBy(goods as number[], (x) => x);
    const tax = sumBy(lines.map((l, i) => taxOn(goods[i]!, l.taxBps)), (x) => x);
    return { goods: g, tax, extra: ex, total: add(add(g, tax), ex) };
  }, [lines, extra]);
  if (!biz.can('manage_purchases')) return <NoAccess />;
  if (!data) return <LoadingView />;
  const supplier = data.suppliers.find((s) => s.id === supplierId);
  const parsedPayments = rowsToPayments(payments);
  const ok = !!(supplier || newSupplier) && lines.length > 0 && totals && parsedPayments && sumBy(parsedPayments, (p) => p.amount) <= totals.total;
  const save = async () => {
    if (!ok || saving || !totals || !parsedPayments) return;
    setSaving(true);
    setErr(null);
    const r = await createPurchase(await biz.ctx(), {
      opId: op.id, date, supplierId: supplier?.id ?? null, newSupplier, billNumber: bill, extraCostPaise: totals.extra, payments: parsedPayments, notes,
      lines: lines.map<PurchaseLine>((l) => ({ productId: l.productId, newProduct: l.newProduct, qty: l.qty, unitCostPaise: money0(l.cost)!, taxBps: l.taxBps })),
    });
    setSaving(false);
    if (r.ok) router.replace({ pathname: '/document/[id]', params: { id: r.value.id } }); else { op.renew(); setErr(r.error); }
  };
  return (
    <Screen title={t('action_new_purchase')} footer={<PrimaryButton onPress={save} loading={saving} disabled={!ok}>{t('action_save_purchase')}</PrimaryButton>}>
      <ErrorBanner message={et(err)} />
      <SelectField label={t('party_supplier')} icon="truck-outline" value={newSupplier ? `${newSupplier.name} (${t('label_new')})` : supplier?.data.name ?? t('select_supplier')} onPress={() => setPickSupplier(true)} />
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Field style={{ flex: 1 }} label={t('field_bill_number')} value={bill} onChangeText={setBill} />
        <View style={{ flex: 1 }}><DateField label={t('field_date')} value={date} onChange={setDate} /></View>
      </View>
      {lines.map((l, i) => (
        <Card key={i} title={l.name} right={<IconButton icon="close" size={18} onPress={() => setLines(lines.filter((_, j) => j !== i))} accessibilityLabel={t('action_remove')} />}>
          {l.newProduct ? <Text variant="bodySmall">{t('label_new_product')}</Text> : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <MoneyField style={{ flex: 1 }} label={t('field_unit_cost')} value={l.cost} onChangeText={(v) => setLines(lines.map((x, j) => (j === i ? { ...x, cost: v } : x)))}
              errorText={money0(l.cost) === null ? t('error_invalid_amount') : undefined} />
            <QtyStepper value={l.qty} onChange={(n) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: n } : x)))} />
          </View>
          <ChipTabs value={String(l.taxBps)} onChange={(v) => setLines(lines.map((x, j) => (j === i ? { ...x, taxBps: Number(v) } : x)))}
            options={TAX_RATES_BPS.map((b) => ({ value: String(b), label: `${t('field_gst')} ${taxLabel(b)}` }))} />
        </Card>
      ))}
      <Button mode="outlined" icon="plus" onPress={() => setPickProduct(true)}>{t('action_add_item')}</Button>
      <MoneyField label={t('field_extra_costs')} value={extra} onChangeText={setExtra} helper={t('extra_costs_note')} />
      {totals ? (
        <Card>
          <KV label={t('label_goods')} value={f.money(totals.goods)} />
          {totals.extra ? <KV label={t('field_extra_costs')} value={f.money(totals.extra)} /> : null}
          {totals.tax ? <KV label={t('field_gst_input')} value={f.money(totals.tax)} /> : null}
          <KV label={t('label_total')} value={f.money(totals.total)} bold />
        </Card>
      ) : null}
      <Card title={t('label_payment')}>
        <PaymentsEditor rows={payments} onChange={setPayments} total={totals?.total ?? 0} />
        <Text variant="bodySmall">{t('purchase_credit_note')}</Text>
      </Card>
      <Field label={t('field_notes')} value={notes} onChangeText={setNotes} multiline />

      <PickerDialog visible={pickSupplier} title={t('party_supplier')} onDismiss={() => setPickSupplier(false)}
        items={data.suppliers.map((s) => ({ key: s.id, title: s.data.name, subtitle: s.data.phone }))}
        onPick={(k) => { setSupplierId(k); setNewSupplier(null); setPickSupplier(false); }}
        onCreate={(q) => { setPickSupplier(false); setCreating({ kind: 'supplier', name: q, phone: '', price: '' }); }} createLabel={t('action_add_supplier')} />
      <PickerDialog visible={pickProduct} title={t('action_add_item')} onDismiss={() => setPickProduct(false)}
        items={data.products.filter((p) => !lines.some((l) => l.productId === p.id)).map((p) => ({ key: p.id, title: p.data.name, subtitle: p.data.sku, search: p.data.barcode }))}
        onPick={(k) => {
          const p = data.products.find((x) => x.id === k)!;
          setLines([...lines, { productId: p.id, newProduct: null, name: p.data.name, qty: 1, cost: toInput(p.data.costPaise), taxBps: p.data.taxBps }]);
          setPickProduct(false);
        }}
        onCreate={(q) => { setPickProduct(false); setCreating({ kind: 'product', name: q, phone: '', price: '' }); }} createLabel={t('action_new_product')} />
      <Portal>
        <Dialog visible={!!creating} onDismiss={() => setCreating(null)}>
          <Dialog.Title>{creating?.kind === 'supplier' ? t('action_add_supplier') : t('action_new_product')}</Dialog.Title>
          <Dialog.Content>
            <Field label={t('field_name')} value={creating?.name ?? ''} onChangeText={(v) => setCreating((c) => c && { ...c, name: v })} />
            {creating?.kind === 'supplier'
              ? <Field label={t('field_phone')} value={creating.phone} keyboardType="phone-pad" onChangeText={(v) => setCreating((c) => c && { ...c, phone: v })} />
              : <MoneyField label={t('field_selling_price')} value={creating?.price ?? ''} onChangeText={(v) => setCreating((c) => c && { ...c, price: v })} />}
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setCreating(null)}>{t('action_cancel')}</Button>
            <Button disabled={!creating?.name.trim() || (creating.kind === 'product' && money0(creating.price) === null)} onPress={() => {
              if (!creating) return;
              if (creating.kind === 'supplier') { setNewSupplier({ name: creating.name.trim(), phone: creating.phone.trim() }); setSupplierId(null); }
              else {
                const np = emptyProduct({ name: creating.name.trim(), pricePaise: money0(creating.price) ?? 0, taxBps: biz.business.defaultTaxBps });
                setLines([...lines, { productId: null, newProduct: np, name: np.name, qty: 1, cost: '', taxBps: np.taxBps }]);
              }
              setCreating(null);
            }}>{t('action_save')}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </Screen>
  );
}

/** Buy a used item directly from a person (shop-owned stock, separate from consignment). */
export function SecondHandNewScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const et = useErrorText();
  const op = useOperationId();
  const [sellerId, setSellerId] = useState<string | null>(null);
  const [seller, setSeller] = useState({ name: '', phone: '', address: '' });
  const [idRef, setIdRef] = useState('');
  const [name, setName] = useState('');
  const [condition, setCondition] = useState<Condition>('good');
  const [description, setDescription] = useState('');
  const [m, setM] = useState({ price: '', repair: '', transport: '', loading: '', other: '', sell: '' });
  const [payments, setPayments] = useState<PaymentRow[]>([{ method: 'cash', amount: '' }]);
  const [date, setDate] = useState(todayEpochDay());
  const [pick, setPick] = useState(false);
  const [err, setErr] = useState<AppError | null>(null);
  const [saving, setSaving] = useState(false);
  const { data } = useLive(async () => (await getBusinessRepository()).listRecords(biz.bid, 'party', { activeOnly: true, subKind: 'seller' }), [biz.bid]);
  if (!biz.can('manage_purchases')) return <NoAccess />;
  const v = { price: money0(m.price), repair: money0(m.repair), transport: money0(m.transport), loading: money0(m.loading), other: money0(m.other), sell: money0(m.sell) };
  const valid = Object.values(v).every((x) => x !== null);
  const total = valid ? sumBy([v.price!, v.repair!, v.transport!, v.loading!, v.other!], (x) => x) : 0;
  const parsed = rowsToPayments(payments);
  const existing = data?.find((s) => s.id === sellerId);
  const ok = valid && (v.price ?? 0) > 0 && name.trim() && (existing || seller.name.trim()) && parsed && sumBy(parsed, (p) => p.amount) <= total;
  const save = async () => {
    if (!ok || saving || !parsed) return;
    setSaving(true);
    setErr(null);
    const repo = await getBusinessRepository();
    const r = await createSecondHandPurchase(await biz.ctx(), {
      opId: op.id, date, number: await repo.nextNumber('SH', 'second_hand'), sellerId: existing?.id ?? null, newSeller: existing ? null : seller, sellerIdRef: idRef,
      product: { name, categoryId: null, condition, description, pricePaise: v.sell!, taxBps: biz.business.defaultTaxBps },
      purchasePaise: v.price!, repairPaise: v.repair!, transportPaise: v.transport!, loadingPaise: v.loading!, otherPaise: v.other!, payments: parsed,
    });
    setSaving(false);
    if (r.ok) router.replace({ pathname: '/document/[id]', params: { id: r.value.id } }); else { op.renew(); setErr(r.error); }
  };
  const mf = (k: keyof typeof m, label: string, helper?: string) => (
    <MoneyField label={label} value={m[k]} onChangeText={(x) => setM({ ...m, [k]: x })} helper={helper} errorText={v[k] === null ? t('error_invalid_amount') : undefined} />
  );
  return (
    <Screen title={t('action_buy_used')} footer={<PrimaryButton onPress={save} loading={saving} disabled={!ok}>{t('action_save_purchase')}</PrimaryButton>}>
      <Banner icon="information-outline" text={t('second_hand_note')} />
      <ErrorBanner message={et(err)} />
      <Card title={t('field_seller')}>
        <SelectField label={t('select_existing_seller')} value={existing?.data.name ?? t('label_new_seller')} onPress={() => setPick(true)} />
        {!existing ? (
          <>
            <Field label={t('field_name')} value={seller.name} onChangeText={(x) => setSeller({ ...seller, name: x })} />
            <Field label={t('field_phone')} value={seller.phone} keyboardType="phone-pad" onChangeText={(x) => setSeller({ ...seller, phone: x })} />
            <Field label={t('field_address')} value={seller.address} onChangeText={(x) => setSeller({ ...seller, address: x })} />
          </>
        ) : null}
        <Field label={t('field_id_ref')} value={idRef} onChangeText={setIdRef} helper={t('id_ref_help')} />
      </Card>
      <Card title={t('field_item')}>
        <Field label={t('field_product_name')} value={name} onChangeText={setName} />
        <ChipTabs value={condition} onChange={setCondition} options={CONDITIONS.map((c) => ({ value: c, label: t(`condition_${c}`) }))} />
        <Field label={t('field_description')} value={description} onChangeText={setDescription} multiline />
      </Card>
      <Card title={t('label_costs')}>
        {mf('price', t('field_purchase_price'))}
        {mf('repair', t('field_repair_cost'))}
        {mf('transport', t('field_transport_cost'))}
        {mf('loading', t('field_loading_cost'))}
        {mf('other', t('field_other_cost'))}
        <KV label={t('label_total_cost')} value={f.money(total)} bold note={t('second_hand_cost_note')} />
        {mf('sell', t('field_expected_price'))}
        {v.sell ? <KV label={t('label_expected_profit')} value={f.money((v.sell ?? 0) - total)} tone={(v.sell ?? 0) >= total ? 'positive' : 'negative'} /> : null}
      </Card>
      <DateField label={t('field_date')} value={date} onChange={setDate} />
      <Card title={t('label_payment')}><PaymentsEditor rows={payments} onChange={setPayments} total={total} /></Card>
      <PickerDialog visible={pick} title={t('field_seller')} onDismiss={() => setPick(false)}
        items={[{ key: '', title: t('label_new_seller') }, ...(data ?? []).map((s) => ({ key: s.id, title: s.data.name, subtitle: s.data.phone }))]}
        onPick={(k) => { setSellerId(k || null); setPick(false); }} />
    </Screen>
  );
}
