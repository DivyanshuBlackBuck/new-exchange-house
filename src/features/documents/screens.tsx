import React, { useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import { Appbar, Button, Dialog, Divider, Portal, Searchbar, Text } from 'react-native-paper';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  Banner, Card, ChipTabs, KV, ListCard, ListRow, NoAccess, PaymentsEditor, QtyStepper, RangeFilter, Screen, StatusChip, rangeOf, rowsToPayments,
  useFmt, useSnack, type PaymentRow, type RangePreset,
} from '@/components/kit';
import { EmptyState, ErrorBanner, Field, LoadingView, PrimaryButton, useErrorText } from '@/components/ui';
import { useBiz, useOperationId } from '@/hooks/useBiz';
import { useLive } from '@/hooks/useLive';
import { getBusinessRepository } from '@/repositories';
import type {
  BusinessDocument, ConsignmentBody, DocItem, DocType, PurchaseBody, PurchaseReturnBody, SaleBody, SaleReturnBody, SecondHandBody,
  StockAdjustmentBody, VoidBody,
} from '@/features/documents/types';
import { documentDues } from '@/features/workflows/balances';
import { returnedQtyOf, voidDocument } from '@/features/workflows/documents';
import { createSaleReturn } from '@/features/workflows/sales';
import { createPurchaseReturn } from '@/features/workflows/purchases';
import { documentHtmlWithLogo } from '@/services/printing';
import { printHtml, sharePdf } from '@/services/files';
import { canCreateDoc, canPostEntry } from '@/types/roles';
import { AppError } from '@/types/models';
import { todayEpochDay } from '@/utils/dates';
import { type Paise, mulDivRound, sumBy } from '@/utils/money';
import { space, useAppTheme } from '@/theme/theme';

const docIcon: Record<DocType, string> = {
  sale: 'receipt-text-outline', sale_return: 'keyboard-return', purchase: 'cart-arrow-down', purchase_return: 'cart-arrow-up',
  second_hand_purchase: 'recycle', consignment_intake: 'handshake-outline', consignment_return: 'hand-back-left-outline',
  stock_adjustment: 'tune-vertical', void: 'cancel',
};

/** Headline amount of any document. */
export function docTotal(d: BusinessDocument): Paise {
  const b = d.body as unknown as Record<string, number>;
  return b.totalPaise ?? b.totalCostPaise ?? b.valuePaise ?? 0;
}
export const docIconOf = (d: DocType) => docIcon[d];

/** Any document: items, totals, payments, live balance, linked documents and actions. */
export function DocumentScreen() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const f = useFmt();
  const biz = useBiz();
  const et = useErrorText();
  const { id } = useLocalSearchParams<{ id: string }>();
  const op = useOperationId();
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<AppError | null>(null);
  const [snack, show] = useSnack();
  const { data } = useLive(async () => {
    const repo = await getBusinessRepository();
    const doc = await repo.getDocument(id);
    if (!doc) return { doc: null };
    const linked = await repo.listDocuments(biz.bid, { refId: id });
    const party = doc.partyId ? await repo.getRecord<'party'>(doc.partyId) : null;
    let due: Paise | null = null;
    if (doc.partyId && !doc.voided && (doc.docType === 'sale' || doc.docType === 'purchase' || doc.docType === 'second_hand_purchase')) {
      const isSale = doc.docType === 'sale';
      const docs = await repo.listDocuments(biz.bid, { types: isSale ? ['sale'] : ['purchase', 'second_hand_purchase'], partyId: doc.partyId });
      const dues = await documentDues(repo, biz.bid, doc.partyId, isSale ? 'RECEIVABLES' : 'PAYABLES',
        docs.filter((d) => !d.voided).map((d) => ({ id: d.id, day: d.date, createdAtMillis: d.createdAtMillis, amount: docTotal(d) })));
      due = dues.find((x) => x.id === id)?.due ?? 0;
    }
    return { doc, linked, party, due };
  }, [id, biz.bid]);
  if (!data) return <LoadingView />;
  const doc = data.doc;
  if (!doc) return <Screen title={t('not_found')}><EmptyState title={t('not_found')} body="" /></Screen>;
  const isFin = biz.can('view_financial_summary');
  const mine = doc.createdBy === biz.uid;
  if (!isFin && !mine && !biz.can('view_inventory')) return <NoAccess />;
  const costs = biz.can('view_costs');

  const html = () => documentHtmlWithLogo(biz.business, doc, t, i18n.language);
  const doVoid = async () => {
    const r = await voidDocument(await biz.ctx(), { opId: op.id, documentId: id, reason });
    op.renew();
    setVoiding(false);
    if (r.ok) show(t('doc_voided_done')); else setErr(r.error);
  };
  const canReturn = !doc.voided && ((doc.docType === 'sale' && canCreateDoc(biz.role, 'sale_return')) || (doc.docType === 'purchase' && canCreateDoc(biz.role, 'purchase_return')));
  const canVoid = !doc.voided && doc.docType !== 'void' && biz.can('void_documents') && canCreateDoc(biz.role, 'void');

  return (
    <Screen title={`${t(`doc_${doc.docType}`)}${doc.number ? ` ${doc.number}` : ''}`} subtitle={f.day(doc.date)}
      actions={<>
        <Appbar.Action icon="printer-outline" onPress={async () => printHtml(await html())} accessibilityLabel={t('action_print')} />
        <Appbar.Action icon="share-variant-outline" onPress={async () => sharePdf(`${doc.docType}-${doc.number ?? doc.id.slice(0, 8)}`, await html())} accessibilityLabel={t('action_share_pdf')} />
      </>}>
      <ErrorBanner message={et(err)} />
      {doc.voided ? <Banner icon="cancel" tone="warning" text={t('doc_is_voided')} /> : null}
      {data.party ? (
        <Card onPress={() => router.push({ pathname: '/party/[id]', params: { id: data.party!.id } })}>
          <Text variant="labelMedium">{t(`party_${data.party.data.kind}`)}</Text>
          <Text variant="titleMedium">{data.party.data.name}</Text>
          {data.party.data.phone ? <Text variant="bodySmall">{data.party.data.phone}</Text> : null}
        </Card>
      ) : null}
      <DocBody doc={doc} costs={costs} />
      {data.due !== null && data.due > 0 ? (
        <Card>
          <KV label={t('label_balance_due_now')} value={f.money(data.due)} tone="negative" bold />
          {doc.docType === 'sale' && canPostEntry(biz.role, 'customer_receipt') ? (
            <Button mode="contained" icon="cash-plus" style={{ marginTop: space.sm }}
              onPress={() => router.push({ pathname: '/payment', params: { mode: 'receive', partyId: doc.partyId!, docId: doc.id } })}>{t('action_receive_payment')}</Button>
          ) : null}
          {doc.docType !== 'sale' && canPostEntry(biz.role, 'supplier_payment') ? (
            <Button mode="contained" icon="cash-minus" style={{ marginTop: space.sm }}
              onPress={() => router.push({ pathname: '/payment', params: { mode: 'pay', partyId: doc.partyId!, docId: doc.id } })}>{t('action_pay')}</Button>
          ) : null}
        </Card>
      ) : data.due === 0 ? <StatusChip label={t('status_paid')} tone="positive" /> : null}
      {data.linked.length ? (
        <>
          <Text variant="titleMedium">{t('linked_documents')}</Text>
          <ListCard items={data.linked} keyOf={(d) => d.id} render={(d) => (
            <ListRow icon={docIcon[d.docType]} title={`${t(`doc_${d.docType}`)} ${d.number ?? ''}`} subtitle={f.day(d.date)} right={docTotal(d) ? f.money(docTotal(d)) : undefined}
              strike={d.voided} onPress={() => router.push({ pathname: '/document/[id]', params: { id: d.id } })} />
          )} />
        </>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {canReturn ? <Button mode="outlined" icon="keyboard-return" onPress={() => router.push({ pathname: '/return-new', params: { docId: doc.id } })}>{t('action_return')}</Button> : null}
        {doc.journalEntryId && isFin ? <Button mode="text" icon="book-open-outline" onPress={() => router.push({ pathname: '/entry/[id]', params: { id: doc.journalEntryId! } })}>{t('action_view_entry')}</Button> : null}
        {doc.refId && doc.docType !== 'sale' ? <Button mode="text" icon="link-variant" onPress={() => router.push({ pathname: '/document/[id]', params: { id: doc.refId! } })}>{t('action_view_original')}</Button> : null}
        {canVoid ? <Button mode="text" icon="cancel" textColor={theme.colors.error} onPress={() => setVoiding(true)}>{t('action_void')}</Button> : null}
      </View>
      <Portal>
        <Dialog visible={voiding} onDismiss={() => setVoiding(false)}>
          <Dialog.Title>{t('action_void')}</Dialog.Title>
          <Dialog.Content>
            <Text variant="bodyMedium" style={{ marginBottom: space.sm }}>{t('void_body')}</Text>
            <Field label={t('field_reason')} value={reason} onChangeText={setReason} />
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setVoiding(false)}>{t('action_cancel')}</Button>
            <Button textColor={theme.colors.error} disabled={!reason.trim()} onPress={doVoid}>{t('action_void')}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
      {snack}
    </Screen>
  );
}

function Items({ items, costs, showCost }: { items: DocItem[]; costs: boolean; showCost?: boolean }) {
  const { t } = useTranslation();
  const f = useFmt();
  return (
    <Card title={t('label_items', { arg1: items.length })}>
      {items.map((i, n) => (
        <View key={`${i.productId}-${n}`}>
          {n ? <Divider style={{ marginVertical: 4 }} /> : null}
          <ListRow title={i.name}
            subtitle={[`${i.qty} × ${f.money(i.unitPaise)}`, i.discountPaise ? `${t('field_discount')} ${f.money(i.discountPaise)}` : '', i.taxPaise ? `${t('field_gst')} ${f.money(i.taxPaise)}` : '',
              i.kind === 'consignment' ? t('ownership_consignment') : '', costs && showCost && i.costPaise ? `${t('label_cost')} ${f.money(i.costPaise)}` : ''].filter(Boolean).join(' · ')}
            right={f.money(i.netPaise + i.taxPaise)}
            onPress={() => router.push({ pathname: '/product/[id]', params: { id: i.productId } })} />
        </View>
      ))}
    </Card>
  );
}

function Pays({ label, list }: { label: string; list: { method: string; amount: Paise }[] }) {
  const { t } = useTranslation();
  const f = useFmt();
  return <>{list.map((p, i) => <KV key={i} label={`${label} · ${t(`method_${p.method}`)}`} value={f.money(p.amount)} />)}</>;
}

function DocBody({ doc, costs }: { doc: BusinessDocument; costs: boolean }) {
  const { t } = useTranslation();
  const f = useFmt();
  switch (doc.docType) {
    case 'sale': {
      const s = doc.body as SaleBody;
      const cost = sumBy(s.items, (i) => i.costPaise);
      return (
        <>
          {!doc.partyId ? <Text variant="bodyMedium">{t('walk_in_customer')}</Text> : null}
          <Items items={s.items} costs={costs} showCost />
          <Card>
            <KV label={t('label_subtotal')} value={f.money(s.grossPaise)} />
            {s.discountPaise ? <KV label={t('field_discount')} value={`− ${f.money(s.discountPaise)}`} /> : null}
            {s.taxPaise ? <KV label={t('field_gst')} value={f.money(s.taxPaise)} /> : null}
            {s.deliveryPaise ? <KV label={t('field_delivery_charge')} value={f.money(s.deliveryPaise)} /> : null}
            <KV label={t('label_total')} value={f.money(s.totalPaise)} bold />
            <Pays label={t('label_paid')} list={s.payments} />
            {s.advanceAppliedPaise ? <KV label={t('label_advance_applied')} value={f.money(s.advanceAppliedPaise)} /> : null}
            <KV label={t('label_credit_at_sale')} value={f.money(s.duePaise)} tone={s.duePaise ? 'negative' : 'muted'} />
            {costs && cost ? <KV label={t('label_gross_margin')} value={f.money(s.netPaise - cost - sumBy(s.items.filter((i) => i.kind === 'consignment'), (i) => i.ownerAmountPaise ?? 0))} tone="positive" /> : null}
            {s.notes ? <Text variant="bodySmall" style={{ marginTop: space.sm }}>{s.notes}</Text> : null}
          </Card>
        </>
      );
    }
    case 'sale_return': {
      const r = doc.body as SaleReturnBody;
      return (
        <>
          <Items items={r.items} costs={costs} />
          <Card>
            <KV label={t('label_total')} value={f.money(r.totalPaise)} bold />
            <Pays label={t('label_refunded')} list={r.refunds} />
            {r.creditPaise ? <KV label={t('label_credited')} value={f.money(r.creditPaise)} /> : null}
            {r.reason ? <Text variant="bodySmall">{r.reason}</Text> : null}
          </Card>
        </>
      );
    }
    case 'purchase': {
      const p = doc.body as PurchaseBody;
      return (
        <>
          <Items items={p.items} costs={costs} showCost />
          <Card>
            <KV label={t('label_goods')} value={f.money(p.goodsPaise)} />
            {p.extraCostPaise ? <KV label={t('field_extra_costs')} value={f.money(p.extraCostPaise)} note={t('extra_costs_note')} /> : null}
            {p.taxPaise ? <KV label={t('field_gst_input')} value={f.money(p.taxPaise)} /> : null}
            <KV label={t('label_total')} value={f.money(p.totalPaise)} bold />
            <Pays label={t('label_paid')} list={p.payments} />
            <KV label={t('label_credit_at_purchase')} value={f.money(p.duePaise)} tone={p.duePaise ? 'negative' : 'muted'} />
          </Card>
        </>
      );
    }
    case 'purchase_return': {
      const p = doc.body as PurchaseReturnBody;
      return (<><Items items={p.items} costs={costs} /><Card><KV label={t('label_total')} value={f.money(p.totalPaise)} bold /><Pays label={t('label_refund_received')} list={p.refunds} /></Card></>);
    }
    case 'second_hand_purchase': {
      const s = doc.body as SecondHandBody;
      return (
        <Card>
          <KV label={t('field_item')} value={s.productName} bold />
          <KV label={t('field_condition')} value={t(`condition_${s.condition}`)} />
          {s.sellerIdRef ? <KV label={t('field_id_ref')} value={s.sellerIdRef} /> : null}
          <KV label={t('field_purchase_price')} value={f.money(s.purchasePaise)} />
          {s.repairPaise ? <KV label={t('field_repair_cost')} value={f.money(s.repairPaise)} /> : null}
          {s.transportPaise ? <KV label={t('field_transport_cost')} value={f.money(s.transportPaise)} /> : null}
          {s.loadingPaise ? <KV label={t('field_loading_cost')} value={f.money(s.loadingPaise)} /> : null}
          {s.otherPaise ? <KV label={t('field_other_cost')} value={f.money(s.otherPaise)} /> : null}
          <KV label={t('label_total_cost')} value={f.money(s.totalCostPaise)} bold />
          <Pays label={t('label_paid')} list={s.payments} />
          <KV label={t('label_credit_at_purchase')} value={f.money(s.duePaise)} />
          <Button icon="sofa-outline" onPress={() => router.push({ pathname: '/product/[id]', params: { id: s.productId } })}>{t('action_view_item')}</Button>
        </Card>
      );
    }
    case 'consignment_intake': {
      const c = doc.body as ConsignmentBody;
      return (
        <Card>
          <KV label={t('field_item')} value={c.productName} bold />
          <KV label={t('field_qty')} value={String(c.qty)} />
          <KV label={t('field_owner_amount')} value={f.money(c.ownerAmountPerUnitPaise)} />
          <KV label={t('field_expected_price')} value={f.money(c.expectedPricePaise)} />
          {c.terms ? <Text variant="bodySmall">{c.terms}</Text> : null}
          <Button icon="handshake-outline" onPress={() => router.push({ pathname: '/consignment/[id]', params: { id: doc.id } })}>{t('consignment_status')}</Button>
        </Card>
      );
    }
    case 'stock_adjustment': {
      const a = doc.body as StockAdjustmentBody;
      return (
        <Card>
          <KV label={t('field_item')} value={a.productName} bold />
          <KV label={t('field_qty')} value={a.qtyDelta > 0 ? `+${a.qtyDelta}` : String(a.qtyDelta)} />
          <KV label={t('field_reason')} value={t(`reason_${a.reason}`)} />
          {costs ? <KV label={t('label_value')} value={f.money(a.valuePaise)} /> : null}
          {a.notes ? <Text variant="bodySmall">{a.notes}</Text> : null}
        </Card>
      );
    }
    case 'void': {
      const v = doc.body as VoidBody;
      return <Card><KV label={t('label_voids')} value={`${t(`doc_${v.voidsType}`)} ${v.voidsNumber}`} bold /><Text>{v.reason}</Text></Card>;
    }
    default: {
      const b = doc.body as { productName?: string; qty?: number; reason?: string };
      return <Card><KV label={t('field_item')} value={b.productName ?? ''} /><KV label={t('field_qty')} value={String(b.qty ?? '')} />{b.reason ? <Text>{b.reason}</Text> : null}</Card>;
    }
  }
}

/** Sales history with date filter and search. */
export function SalesListScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const [preset, setPreset] = useState<RangePreset>('month');
  const [range, setRange] = useState(rangeOf('month'));
  const [tab, setTab] = useState<'sale' | 'sale_return'>('sale');
  const [q, setQ] = useState('');
  const { data } = useLive(async () => (await getBusinessRepository()).listDocuments(biz.bid, { types: [tab], range }), [biz.bid, tab, range]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    const mineOnly = !biz.can('view_financial_summary');
    return (data ?? []).filter((d) => (!mineOnly || d.createdBy === biz.uid) && (!s || `${d.number} ${(d.body as SaleBody).customerName ?? ''}`.toLowerCase().includes(s)));
  }, [data, q, biz]);
  if (!biz.can('manage_sales') && !biz.can('view_financial_summary')) return <NoAccess />;
  const total = sumBy(rows.filter((d) => !d.voided), docTotal);
  return (
    <Screen title={t('sales_history')} scroll={false}>
      <View style={{ paddingHorizontal: space.lg, gap: space.xs }}>
        <ChipTabs value={tab} onChange={setTab} options={[{ value: 'sale', label: t('doc_sale_plural') }, { value: 'sale_return', label: t('doc_sale_return_plural') }]} />
        <RangeFilter preset={preset} range={range} onChange={(p, r) => { setPreset(p); setRange(r); }} />
        <Searchbar value={q} onChangeText={setQ} placeholder={t('search_invoices')} />
        <Text variant="titleSmall" style={{ marginVertical: space.xs }}>{t('label_count_total', { arg1: rows.length, arg2: f.money(total) })}</Text>
      </View>
      <FlatList data={rows} keyExtractor={(d) => d.id} ItemSeparatorComponent={Divider} contentContainerStyle={{ paddingBottom: 80 }}
        ListEmptyComponent={<EmptyState title={t('empty_sales')} body="" icon="receipt-text-outline" />}
        renderItem={({ item: d }) => {
          const b = d.body as SaleBody;
          return (
            <ListRow icon={docIcon[d.docType]} title={`${d.number ?? ''} · ${b.customerName || (d.docType === 'sale' ? t('walk_in_customer') : '')}`}
              subtitle={`${f.day(d.date)}${d.voided ? ` · ${t('status_voided')}` : ''}${d.docType === 'sale' && b.duePaise ? ` · ${t('label_credit_amount', { arg1: f.money(b.duePaise) })}` : ''}`}
              right={f.money(docTotal(d))} strike={d.voided} tone={d.docType === 'sale' && b.duePaise ? 'warning' : undefined}
              onPress={() => router.push({ pathname: '/document/[id]', params: { id: d.id } })} />
          );
        }} />
    </Screen>
  );
}

/** Return some/all items of a sale (customer return) or a purchase (back to the supplier). */
export function ReturnScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const et = useErrorText();
  const { docId } = useLocalSearchParams<{ docId: string }>();
  const op = useOperationId();
  const [qty, setQty] = useState<Record<string, number>>({});
  const [refunds, setRefunds] = useState<PaymentRow[]>([{ method: 'cash', amount: '' }]);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<AppError | null>(null);
  const [saving, setSaving] = useState(false);
  const { data } = useLive(async () => {
    const repo = await getBusinessRepository();
    const doc = await repo.getDocument<'sale' | 'purchase'>(docId);
    if (!doc) return null;
    const ctx = await biz.ctx();
    const done = await returnedQtyOf(ctx, docId, doc.docType === 'sale' ? 'sale_return' : 'purchase_return');
    return { doc, done };
  }, [docId]);
  if (!data) return <LoadingView />;
  const isSale = data.doc.docType === 'sale';
  if (!canCreateDoc(biz.role, isSale ? 'sale_return' : 'purchase_return')) return <NoAccess />;
  const items = (data.doc.body as { items: DocItem[] }).items;
  // Preview (the workflow computes the exact shares).
  const estimate = sumBy(items, (i) => {
    const q = qty[i.productId] ?? 0;
    return q ? mulDivRound(isSale ? i.netPaise + i.taxPaise : i.costPaise + i.taxPaise, q, i.qty) : 0;
  });
  const parsed = rowsToPayments(refunds);
  const save = async () => {
    if (!parsed || saving) return;
    setSaving(true);
    const ctx = await biz.ctx();
    const lines = Object.entries(qty).filter(([, n]) => n > 0).map(([productId, n]) => ({ productId, qty: n }));
    const r = isSale
      ? await createSaleReturn(ctx, { opId: op.id, saleId: docId, date: todayEpochDay(), lines, refunds: parsed, reason })
      : await createPurchaseReturn(ctx, { opId: op.id, purchaseId: docId, date: todayEpochDay(), lines, refunds: parsed, reason });
    setSaving(false);
    if (r.ok) router.replace({ pathname: '/document/[id]', params: { id: r.value.id } }); else { op.renew(); setErr(r.error); }
  };
  return (
    <Screen title={isSale ? t('return_sale_title') : t('return_purchase_title')} subtitle={data.doc.number ?? ''}
      footer={<PrimaryButton onPress={save} loading={saving} disabled={!estimate || !parsed}>{t('action_save_return')}</PrimaryButton>}>
      <ErrorBanner message={et(err)} />
      {items.map((i) => {
        const left = i.qty - (data.done.get(i.productId) ?? 0);
        return (
          <Card key={i.productId}>
            <Text variant="titleSmall">{i.name}</Text>
            <Text variant="bodySmall">{t('return_left', { arg1: i.qty, arg2: left })}</Text>
            {left > 0 ? <QtyStepper value={qty[i.productId] ?? 0} min={0} max={left} onChange={(n) => setQty({ ...qty, [i.productId]: n })} /> : <StatusChip label={t('status_returned')} />}
          </Card>
        );
      })}
      <Card>
        <KV label={t('label_return_value')} value={f.money(estimate)} bold />
        <Text variant="bodySmall">{isSale ? (data.doc.partyId ? t('return_credit_note_help') : t('return_walkin_help')) : t('return_supplier_help')}</Text>
      </Card>
      <PaymentsEditor label={isSale ? t('label_refund_now') : t('label_refund_received')} rows={refunds} onChange={setRefunds} total={estimate} />
      <Field label={t('field_reason')} value={reason} onChangeText={setReason} />
      {!isSale ? null : <Banner icon="information-outline" text={t('return_stock_note')} />}
    </Screen>
  );
}
