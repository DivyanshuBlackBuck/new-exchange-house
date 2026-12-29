import React, { useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import { Button, Dialog, IconButton, Portal, Text } from 'react-native-paper';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  Banner, Card, ChipTabs, DateField, DivisionChip, DivisionPicker, KV, ListRow, NoAccess, PaymentsEditor, PickerDialog, QtyStepper, RangeFilter, Screen, SelectField, money0, rangeOf, rowsToPayments, toInput, useFmt, type PaymentRow, type RangePreset, DEFAULT_RANGE_PRESET, Fab, GroupedItem, SummaryStrip,
} from '@/components/kit';
import { EmptyState, ErrorBanner, Field, LoadingView, MoneyField, PrimaryButton, useErrorText } from '@/components/ui';
import { useBiz, useOperationId, useTxDivision } from '@/hooks/useBiz';
import { useLive } from '@/hooks/useLive';
import { searchNames, useLocalName } from '@/localization/dynamic';
import { getBusinessRepository } from '@/repositories';
import { CONDITIONS, REPAIR_CATEGORIES, partyRoles, type Condition, type DocType, type ProductData } from '@/features/documents/types';
import { createPurchase, createSecondHandPurchase, recordRefurbishment, type PurchaseLine } from '@/features/workflows/purchases';
import { emptyProduct } from '@/features/workflows/catalog';
import { TAX_RATES_BPS, taxOn } from '@/features/sales/pricing';
import { taxLabel } from '@/features/inventory/screens';
import { docIconOf, docTotal } from '@/features/documents/screens';
import { AppError } from '@/types/models';
import { todayEpochDay } from '@/utils/dates';
import { add, formatCompact, mul, sumBy } from '@/utils/money';
import { space } from '@/theme/theme';

type PTab = 'purchase' | 'second_hand_purchase' | 'purchase_return';

export function PurchasesScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const [tab, setTab] = useState<PTab>('purchase');
  // Second-hand buying is Old furniture only: no tab for it in the New furniture mode.
  const usedTab = biz.division !== 'NEW' && biz.allowed.includes('OLD');
  if (tab === 'second_hand_purchase' && !usedTab) setTab('purchase');
  const [preset, setPreset] = useState<RangePreset>(DEFAULT_RANGE_PRESET);
  const [range, setRange] = useState(rangeOf(DEFAULT_RANGE_PRESET));
  const { data } = useLive(async () => (await getBusinessRepository()).listDocuments(biz.bid, { types: [tab as DocType], range, division: biz.division }), [biz.bid, tab, range, biz.division]);
  if (!biz.can('manage_purchases')) return <NoAccess />;
  const rows = data ?? [];
  return (
    <Screen title={t('purchases_title')} scroll={false}
      fab={<Fab icon="plus" label={tab === 'second_hand_purchase' ? t('action_buy_used') : t('action_new_purchase')} onPress={() => router.push(tab === 'second_hand_purchase' ? '/second-hand-new' : '/purchase-new')} />}>
      {!data ? <LoadingView /> : (
        <FlatList data={rows} keyExtractor={(d) => d.id} contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: 120 }}
          ListHeaderComponent={
            <View style={{ gap: space.md, marginBottom: space.md }}>
              <ChipTabs value={tab} onChange={setTab} options={[
                { value: 'purchase', label: t('doc_purchase_plural'), icon: 'cart-outline' }, ...(usedTab ? [{ value: 'second_hand_purchase' as const, label: t('doc_second_hand_plural'), icon: 'recycle' }] : []),
                { value: 'purchase_return', label: t('doc_purchase_return_plural'), icon: 'cart-arrow-up' },
              ]} />
              <RangeFilter preset={preset} range={range} onChange={(p, r) => { setPreset(p); setRange(r); }} />
              <SummaryStrip items={[
                { label: t('label_bills'), value: String(rows.filter((d) => !d.voided).length) },
                { label: t('label_total'), value: formatCompact(sumBy(rows.filter((d) => !d.voided), docTotal)) },
                { label: t('label_on_credit'), value: formatCompact(sumBy(rows.filter((d) => !d.voided), (d) => (d.body as { duePaise?: number }).duePaise ?? 0)), tone: 'warning' },
              ]} />
            </View>
          }
          ListEmptyComponent={<EmptyState title={t('empty_purchases')} body={t('empty_purchases_body')} icon="cart-outline" />}
          renderItem={({ item: d, index }) => {
            const b = d.body as { supplierName?: string; sellerName?: string; productName?: string; duePaise?: number };
            return (
              <GroupedItem index={index} count={rows.length}>
                <ListRow icon={docIconOf(d.docType)} iconTone={d.docType === 'purchase_return' ? 'warning' : d.docType === 'second_hand_purchase' ? 'accent' : 'info'}
                  title={b.productName ?? b.supplierName ?? d.number ?? ''}
                  subtitle={`${f.day(d.date)}${d.number ? ` · ${d.number}` : ''}${b.sellerName ? ` · ${b.sellerName}` : ''}${d.voided ? ` · ${t('status_voided')}` : ''}`}
                  right={f.money(docTotal(d))} rightSub={b.duePaise ? t('label_credit_amount', { arg1: f.money(b.duePaise) }) : undefined}
                  tone={b.duePaise ? 'warning' : undefined} strike={d.voided}
                  onPress={() => router.push({ pathname: '/document/[id]', params: { id: d.id } })}
                  below={!biz.division ? <DivisionChip division={d.division} /> : undefined} />
              </GroupedItem>
            );
          }} />
      )}
    </Screen>
  );
}

interface FormLine { productId: string | null; newProduct: ProductData | null; name: string; qty: number; cost: string; taxBps: number }

/** Supplier bill: existing or new products, transport/loading capitalised, cash or credit. */
export function PurchaseNewScreen() {
  const ln = useLocalName();
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const et = useErrorText();
  const op = useOperationId();
  const tx = useTxDivision();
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
    return { suppliers: parties.filter((p) => partyRoles(p.data).includes('dealer')), products: products.filter((p) => p.data.ownership !== 'consignment') };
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
  const ok = !!tx.division && !!(supplier || newSupplier) && lines.length > 0 && totals && parsedPayments && sumBy(parsedPayments, (p) => p.amount) <= totals.total;
  const save = async () => {
    if (!ok || saving || !totals || !parsedPayments) return;
    setSaving(true);
    setErr(null);
    const r = await createPurchase(await biz.ctx(tx.division), {
      opId: op.id, date, supplierId: supplier?.id ?? null, newSupplier, billNumber: bill, extraCostPaise: totals.extra, payments: parsedPayments, notes,
      lines: lines.map<PurchaseLine>((l) => ({ productId: l.productId, newProduct: l.newProduct, qty: l.qty, unitCostPaise: money0(l.cost)!, taxBps: l.taxBps })),
    });
    setSaving(false);
    if (r.ok) router.replace({ pathname: '/document/[id]', params: { id: r.value.id } }); else { op.renew(); setErr(r.error); }
  };
  return (
    <Screen title={t('action_new_purchase')} footer={<PrimaryButton onPress={save} loading={saving} disabled={!ok}>{t('action_save_purchase')}</PrimaryButton>}>
      <DivisionPicker {...tx.picker} locked={lines.length > 0} />
      <ErrorBanner message={et(err)} />
      <SelectField label={t('party_supplier')} icon="truck-outline" value={newSupplier ? `${newSupplier.name} (${t('label_new')})` : supplier?.data.name ?? t('select_supplier')} onPress={() => setPickSupplier(true)} />
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Field style={{ flex: 1 }} label={t('field_bill_number')} value={bill} onChangeText={setBill} />
        <View style={{ flex: 1 }}><DateField label={t('field_date')} value={date} onChange={setDate} /></View>
      </View>
      {lines.map((l, i) => (
        <Card key={i} title={ln(l.name, data.products.find((x) => x.id === l.productId)?.data.names)} right={<IconButton icon="close" size={18} onPress={() => setLines(lines.filter((_, j) => j !== i))} accessibilityLabel={t('action_remove')} />}>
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
      <Button mode="outlined" icon="plus" disabled={!tx.division} onPress={() => setPickProduct(true)}>{t('action_add_item')}</Button>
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
        items={data.products.filter((p) => p.division === tx.division && !lines.some((l) => l.productId === p.id)).map((p) => ({ key: p.id, title: ln(p.data.name, p.data.names), subtitle: p.data.sku, search: `${p.data.barcode} ${searchNames(p.data.name, p.data.names)}` }))}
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

type UsedRow = { key: number; name: string; condition: Condition; description: string; price: string; repair: string; transport: string; loading: string; other: string; sell: string };
const blankRow = (key: number): UsedRow => ({ key, name: '', condition: 'good', description: '', price: '', repair: '', transport: '', loading: '', other: '', sell: '' });
const MONEY_KEYS = ['price', 'repair', 'transport', 'loading', 'other', 'sell'] as const;

/** Buy one or more used items from a person (OLD furniture only; shop-owned stock, separate from consignment). */
export function SecondHandNewScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const et = useErrorText();
  const op = useOperationId();
  const [sellerId, setSellerId] = useState<string | null>(null);
  const [seller, setSeller] = useState({ name: '', phone: '', address: '' });
  const [idRef, setIdRef] = useState('');
  const [rows, setRows] = useState<UsedRow[]>([blankRow(1)]);
  const [payments, setPayments] = useState<PaymentRow[]>([{ method: 'cash', amount: '' }]);
  const [date, setDate] = useState(todayEpochDay());
  const [pick, setPick] = useState(false);
  const [err, setErr] = useState<AppError | null>(null);
  const [saving, setSaving] = useState(false);
  const { data } = useLive(async () => (await getBusinessRepository()).listRecords(biz.bid, 'party', { activeOnly: true }), [biz.bid]);
  if (!biz.can('manage_purchases')) return <NoAccess />;
  if (!biz.allowed.includes('OLD')) return <NoAccess />;
  const parsedRows = rows.map((r) => {
    const v = Object.fromEntries(MONEY_KEYS.map((k) => [k, money0(r[k])])) as Record<(typeof MONEY_KEYS)[number], number | null>;
    const valid = MONEY_KEYS.every((k) => v[k] !== null);
    const cost = valid ? sumBy([v.price!, v.repair!, v.transport!, v.loading!, v.other!], (x) => x) : 0;
    return { r, v, valid, cost, ok: valid && (v.price ?? 0) > 0 && !!r.name.trim() };
  });
  const total = sumBy(parsedRows, (p) => p.cost);
  const parsed = rowsToPayments(payments);
  const sellers = (data ?? []).filter((p) => partyRoles(p.data).some((x) => x === 'seller' || x === 'customer' || x === 'dealer'));
  const existing = sellers.find((s) => s.id === sellerId);
  const ok = parsedRows.every((p) => p.ok) && (existing || seller.name.trim()) && parsed && sumBy(parsed, (p) => p.amount) <= total;
  const setRow = (key: number, patch: Partial<UsedRow>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const save = async () => {
    if (!ok || saving || !parsed) return;
    setSaving(true);
    setErr(null);
    const repo = await getBusinessRepository();
    const r = await createSecondHandPurchase(await biz.ctx('OLD'), {
      opId: op.id, date, number: await repo.nextNumber('SH', 'second_hand'), sellerId: existing?.id ?? null, newSeller: existing ? null : seller, sellerIdRef: idRef,
      items: parsedRows.map(({ r: x, v }) => ({
        name: x.name, categoryId: null, condition: x.condition, description: x.description, pricePaise: v.sell!, taxBps: biz.business.defaultTaxBps,
        purchasePaise: v.price!, repairPaise: v.repair!, transportPaise: v.transport!, loadingPaise: v.loading!, otherPaise: v.other!,
      })),
      payments: parsed,
    });
    setSaving(false);
    if (r.ok) router.replace({ pathname: '/document/[id]', params: { id: r.value.id } }); else { op.renew(); setErr(r.error); }
  };
  return (
    <Screen title={t('action_buy_used')} subtitle={t('division_saving_to', { arg1: t('division_OLD') })}
      footer={<PrimaryButton onPress={save} loading={saving} disabled={!ok}>{t('action_save_purchase')}</PrimaryButton>}>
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
      {parsedRows.map(({ r, v, cost }, n) => (
        <Card key={r.key} title={t('label_item_n', { arg1: n + 1 })}
          right={rows.length > 1 ? <IconButton icon="close" size={18} onPress={() => setRows(rows.filter((x) => x.key !== r.key))} accessibilityLabel={t('action_remove')} /> : undefined}>
          <Field label={t('field_product_name')} value={r.name} onChangeText={(x) => setRow(r.key, { name: x })} />
          <ChipTabs value={r.condition} onChange={(c) => setRow(r.key, { condition: c })} options={CONDITIONS.map((c) => ({ value: c, label: t(`condition_${c}`) }))} />
          <Field label={t('field_description')} value={r.description} onChangeText={(x) => setRow(r.key, { description: x })} multiline />
          {([['price', 'field_purchase_price'], ['repair', 'field_repair_cost'], ['transport', 'field_transport_cost'], ['loading', 'field_loading_cost'], ['other', 'field_other_cost']] as const).map(([k, label]) => (
            <MoneyField key={k} label={t(label)} value={r[k]} onChangeText={(x) => setRow(r.key, { [k]: x })} errorText={v[k] === null ? t('error_invalid_amount') : undefined} />
          ))}
          <KV label={t('label_item_cost')} value={f.money(cost)} bold />
          <MoneyField label={t('field_expected_price')} value={r.sell} onChangeText={(x) => setRow(r.key, { sell: x })} helper={t('estimated_margin_note')}
            errorText={v.sell === null ? t('error_invalid_amount') : undefined} />
          {v.sell ? <KV label={t('label_estimated_margin')} value={f.money((v.sell ?? 0) - cost)} tone="muted" /> : null}
        </Card>
      ))}
      <Button icon="plus" mode="outlined" onPress={() => setRows([...rows, blankRow(Math.max(...rows.map((x) => x.key)) + 1)])} style={{ marginBottom: space.md }}>{t('action_add_item')}</Button>
      <Card>
        <KV label={t('label_total_cost')} value={f.money(total)} bold note={t('second_hand_cost_note')} />
      </Card>
      <DateField label={t('field_date')} value={date} onChange={setDate} />
      <Card title={t('label_payment')}><PaymentsEditor rows={payments} onChange={setPayments} total={total} /></Card>
      <PickerDialog visible={pick} title={t('field_seller')} onDismiss={() => setPick(false)}
        items={[{ key: '', title: t('label_new_seller') }, ...sellers.map((s) => ({ key: s.id, title: s.data.name, subtitle: s.data.phone }))]}
        onPick={(k) => { setSellerId(k || null); setPick(false); }} />
    </Screen>
  );
}

/**
 * Repair / polishing / material / transport for one used (OLD) item after purchase. The cost is
 * added to that item's cost, so it shows in the item's profit when it sells — never as an expense.
 */
export function RefurbishScreen() {
  const ln = useLocalName();
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const et = useErrorText();
  const op = useOperationId();
  const { productId } = useLocalSearchParams<{ productId: string }>();
  const [category, setCategory] = useState<(typeof REPAIR_CATEGORIES)[number]>('carpentry');
  const [details, setDetails] = useState('');
  const [vendorId, setVendorId] = useState<string | null>(null);
  const [newVendor, setNewVendor] = useState({ name: '', phone: '' });
  const [m, setM] = useState({ repair: '', polish: '', material: '', transport: '', other: '' });
  const [payments, setPayments] = useState<PaymentRow[]>([{ method: 'cash', amount: '' }]);
  const [date, setDate] = useState(todayEpochDay());
  const [pick, setPick] = useState(false);
  const [err, setErr] = useState<AppError | null>(null);
  const [saving, setSaving] = useState(false);
  const { data } = useLive(async () => {
    const repo = await getBusinessRepository();
    const [p, parties] = await Promise.all([repo.getRecord<'product'>(productId), repo.listRecords(biz.bid, 'party', { activeOnly: true })]);
    return { p, vendors: parties.filter((x) => partyRoles(x.data).some((r) => r === 'repair_vendor' || r === 'dealer')) };
  }, [productId, biz.bid]);
  if (!biz.can('manage_purchases') || !biz.allowed.includes('OLD')) return <NoAccess />;
  if (!data) return <LoadingView />;
  if (!data.p) return <Screen title={t('not_found')}><EmptyState title={t('not_found')} body="" /></Screen>;
  const v = { repair: money0(m.repair), polish: money0(m.polish), material: money0(m.material), transport: money0(m.transport), other: money0(m.other) };
  const valid = Object.values(v).every((x) => x !== null);
  const total = valid ? sumBy(Object.values(v) as number[], (x) => x) : 0;
  const parsed = rowsToPayments(payments);
  const paid = parsed ? sumBy(parsed, (p) => p.amount) : 0;
  const vendor = data.vendors.find((x) => x.id === vendorId);
  const hasVendor = !!vendor || !!newVendor.name.trim();
  // Anything left unpaid is owed to the vendor, so a vendor is needed then.
  const ok = valid && total > 0 && !!parsed && paid <= total && (paid === total || hasVendor);
  const save = async () => {
    if (!ok || saving || !parsed) return;
    setSaving(true);
    setErr(null);
    const r = await recordRefurbishment(await biz.ctx('OLD'), {
      opId: op.id, date, productId, category, details, vendorId: vendor?.id ?? null, newVendor: vendor || !newVendor.name.trim() ? null : newVendor,
      repairPaise: v.repair!, polishPaise: v.polish!, materialPaise: v.material!, transportPaise: v.transport!, otherPaise: v.other!, payments: parsed,
    });
    setSaving(false);
    if (r.ok) router.replace({ pathname: '/document/[id]', params: { id: r.value.id } }); else { op.renew(); setErr(r.error); }
  };
  const mf = (k: keyof typeof m, label: string) => (
    <MoneyField key={k} label={label} value={m[k]} onChangeText={(x) => setM({ ...m, [k]: x })} errorText={v[k] === null ? t('error_invalid_amount') : undefined} />
  );
  return (
    <Screen title={t('action_refurbish')} subtitle={ln(data.p.data.name, data.p.data.names)} footer={<PrimaryButton onPress={save} loading={saving} disabled={!ok}>{t('action_save')}</PrimaryButton>}>
      <Banner icon="information-outline" text={t('refurbish_cost_note')} />
      <ErrorBanner message={et(err)} />
      <Card>
        <KV label={t('label_current_cost')} value={f.money(data.p.data.costPaise)} />
        <KV label={t('label_cost_after')} value={f.money(data.p.data.costPaise + total)} bold />
      </Card>
      <Text variant="labelLarge">{t('field_repair_category')}</Text>
      <ChipTabs value={category} onChange={setCategory} options={REPAIR_CATEGORIES.map((c) => ({ value: c, label: t(`repair_${c}`) }))} />
      <Field label={t('field_details')} value={details} onChangeText={setDetails} multiline />
      <Card title={t('label_costs')}>
        {mf('repair', t('field_repair_cost'))}
        {mf('polish', t('field_polish_cost'))}
        {mf('material', t('field_material_cost'))}
        {mf('transport', t('field_transport_cost'))}
        {mf('other', t('field_other_cost'))}
        <KV label={t('label_total')} value={f.money(total)} bold />
      </Card>
      <Card title={t('field_repair_vendor')}>
        <SelectField label={t('field_repair_vendor')} value={vendor?.data.name ?? t('label_new_or_none')} onPress={() => setPick(true)} />
        {!vendor ? (
          <>
            <Field label={t('field_name')} value={newVendor.name} onChangeText={(x) => setNewVendor({ ...newVendor, name: x })} />
            <Field label={t('field_phone')} value={newVendor.phone} keyboardType="phone-pad" onChangeText={(x) => setNewVendor({ ...newVendor, phone: x })} />
          </>
        ) : null}
        {paid < total && !hasVendor ? <Text variant="bodySmall">{t('refurbish_vendor_needed')}</Text> : null}
      </Card>
      <DateField label={t('field_date')} value={date} onChange={setDate} />
      <Card title={t('label_payment')}><PaymentsEditor rows={payments} onChange={setPayments} total={total} /></Card>
      <PickerDialog visible={pick} title={t('field_repair_vendor')} onDismiss={() => setPick(false)}
        items={[{ key: '', title: t('label_new_or_none') }, ...data.vendors.map((x) => ({ key: x.id, title: x.data.name, subtitle: x.data.phone }))]}
        onPick={(k) => { setVendorId(k || null); setPick(false); }} />
    </Screen>
  );
}
