import { useLocalName } from '@/localization/dynamic';
import React, { useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import { Button, Dialog, Divider, Icon, Portal, Text } from 'react-native-paper';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  Banner, Card, ChipTabs, DivisionChip, KV, ListCard, ListRow, NoAccess, PaymentsEditor, QtyStepper, RangeFilter, Screen, StatusChip, rangeOf, rowsToPayments, useFmt, useSnack, type PaymentRow, type RangePreset, DEFAULT_RANGE_PRESET, SearchField, HeaderButton, GroupedItem, SummaryStrip, Avatar, Fab,
} from '@/components/kit';
import { EmptyState, ErrorBanner, Field, LoadingView, PrimaryButton, useErrorText } from '@/components/ui';
import { useBiz, useOperationId } from '@/hooks/useBiz';
import { useLive } from '@/hooks/useLive';
import { getBusinessRepository } from '@/repositories';
import type {
  BusinessDocument, ConsignmentBody, DocItem, DocType, PurchaseBody, PurchaseReturnBody, SaleBody, SaleReturnBody, SecondHandBody, RefurbishmentBody,
  StockAdjustmentBody, VoidBody,
} from '@/features/documents/types';
import { secondHandItems } from '@/features/documents/types';
import { documentDues } from '@/features/workflows/balances';
import { invoiceDues } from '@/features/analytics/analytics';
import { returnedQtyOf, voidDocument } from '@/features/workflows/documents';
import { createSaleReturn } from '@/features/workflows/sales';
import { createPurchaseReturn } from '@/features/workflows/purchases';
import { documentHtmlWithLogo } from '@/services/printing';
import { printHtml, sharePdf } from '@/services/files';
import { canCreateDoc, canPostEntry } from '@/types/roles';
import { AppError } from '@/types/models';
import { todayEpochDay } from '@/utils/dates';
import { type Paise, formatCompact, mulDivRound, sumBy } from '@/utils/money';
import { radius, space, useAppTheme } from '@/theme/theme';
import { PressableScale } from '@/components/motion';

const docIcon: Record<DocType, string> = {
  sale: 'receipt-text-outline', sale_return: 'keyboard-return', purchase: 'cart-arrow-down', purchase_return: 'cart-arrow-up',
  second_hand_purchase: 'recycle', consignment_intake: 'handshake-outline', consignment_return: 'hand-back-left-outline',
  stock_adjustment: 'tune-vertical', refurbishment: 'hammer-wrench', void: 'cancel',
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
    // A document outside the app-wide furniture mode is not shown, even from an old link.
    if (!doc || (biz.division && doc.division !== biz.division)) return { doc: null };
    const linked = await repo.listDocuments(biz.bid, { refId: id });
    const party = doc.partyId ? await repo.getRecord<'party'>(doc.partyId) : null;
    let due: Paise | null = null;
    if (doc.partyId && !doc.voided && doc.division && (doc.docType === 'sale' || doc.docType === 'purchase' || doc.docType === 'second_hand_purchase' || doc.docType === 'refurbishment')) {
      const isSale = doc.docType === 'sale';
      // Dues are per division: a bill is settled only by payments in its own division.
      const docs = await repo.listDocuments(biz.bid, { types: isSale ? ['sale'] : ['purchase', 'second_hand_purchase', 'refurbishment'], partyId: doc.partyId, division: doc.division });
      const dues = await documentDues(repo, biz.bid, doc.partyId, isSale ? 'RECEIVABLES' : 'PAYABLES',
        docs.filter((d) => !d.voided).map((d) => ({ id: d.id, day: d.date, createdAtMillis: d.createdAtMillis, amount: docTotal(d) })), doc.division);
      due = dues.find((x) => x.id === id)?.due ?? 0;
    }
    return { doc, linked, party, due };
  }, [id, biz.bid, biz.division]);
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
  // Edit = cancel and re-save in one step; not for sales with returns, an applied advance or a linked order.
  const canEdit = canVoid && doc.docType === 'sale' && canCreateDoc(biz.role, 'sale') && !doc.refId
    && !((doc.body as SaleBody).advanceAppliedPaise > 0) && !data.linked.some((l) => !l.voided && l.docType !== 'void');

  return (
    <Screen title={`${t(`doc_${doc.docType}`)}${doc.number ? ` ${doc.number}` : ''}`} subtitle={f.day(doc.date)}
      actions={<>
        <HeaderButton icon="printer-outline" onPress={async () => printHtml(await html())} label={t('action_print')} />
        <HeaderButton icon="share-variant-outline" onPress={async () => sharePdf(`${doc.docType}-${doc.number ?? doc.id.slice(0, 8)}`, await html())} label={t('action_share_pdf')} />
      </>}>
      <ErrorBanner message={et(err)} />
      {doc.voided ? <Banner icon="cancel" tone="warning" text={t('doc_is_voided')} /> : null}
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ width: 52, height: 52, borderRadius: 16, backgroundColor: theme.ext.infoContainer, alignItems: 'center', justifyContent: 'center' }}>
            <Icon source={docIcon[doc.docType]} size={26} color={theme.colors.secondary} />
          </View>
          <View style={{ flex: 1, marginLeft: space.md }}>
            <Text variant="labelMedium" style={{ color: theme.colors.onSurfaceVariant }}>{t(`doc_${doc.docType}`)}{doc.number ? ` · ${doc.number}` : ''}</Text>
            <Text variant="headlineSmall" style={{ fontWeight: '800', fontVariant: ['tabular-nums'], textDecorationLine: doc.voided ? 'line-through' : 'none' }}>{f.money(docTotal(doc))}</Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: space.xs, marginTop: space.md, flexWrap: 'wrap' }}>
          <DivisionChip division={doc.division} />
          {doc.voided ? <StatusChip label={t('status_voided')} tone="negative" />
            : data.due !== null && data.due > 0 ? <StatusChip label={`${t('label_due')} ${f.money(data.due)}`} tone="warning" />
              : data.due === 0 ? <StatusChip label={t('status_paid')} tone="positive" /> : null}
          <StatusChip label={f.day(doc.date)} tone="neutral" />
        </View>
        {data.party ? (
          <PressableScale onPress={() => router.push({ pathname: '/party/[id]', params: { id: data.party!.id } })} scaleTo={0.98} hapticOnPress={false}
            style={{ flexDirection: 'row', alignItems: 'center', marginTop: space.md, padding: space.md, borderRadius: radius.sm + 2, backgroundColor: theme.colors.surfaceVariant }}>
            <Avatar name={data.party.data.name} size={36} />
            <View style={{ flex: 1, marginLeft: space.md }}>
              <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{t(`party_${data.party.data.kind}`)}</Text>
              <Text variant="titleSmall" style={{ fontWeight: '700' }}>{data.party.data.name}</Text>
              {data.party.data.phone ? <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{data.party.data.phone}</Text> : null}
            </View>
            <Icon source="chevron-right" size={18} color={theme.colors.outline} />
          </PressableScale>
        ) : null}
      </Card>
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
      ) : null}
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
        {canEdit ? <Button mode="contained-tonal" icon="pencil-outline" onPress={() => router.push({ pathname: '/sale-new', params: { edit: doc.id } })}>{t('action_edit_sale')}</Button> : null}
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
  const ln = useLocalName();
  const { t } = useTranslation();
  const f = useFmt();
  return (
    <Card title={t('label_items', { arg1: items.length })}>
      {items.map((i, n) => (
        <View key={`${i.productId}-${n}`}>
          {n ? <Divider style={{ marginVertical: 4 }} /> : null}
          <ListRow title={ln(i.name)}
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
  const ln = useLocalName();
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
      const items = secondHandItems(s);
      return (
        <>
          {items.map((it) => (
            <Card key={it.productId} onPress={() => router.push({ pathname: '/product/[id]', params: { id: it.productId } })}>
              <KV label={t('field_item')} value={ln(it.productName)} bold />
              <KV label={t('field_condition')} value={t(`condition_${it.condition}`)} />
              <KV label={t('field_purchase_price')} value={f.money(it.purchasePaise)} />
              {it.repairPaise ? <KV label={t('field_repair_cost')} value={f.money(it.repairPaise)} /> : null}
              {it.transportPaise ? <KV label={t('field_transport_cost')} value={f.money(it.transportPaise)} /> : null}
              {it.loadingPaise ? <KV label={t('field_loading_cost')} value={f.money(it.loadingPaise)} /> : null}
              {it.otherPaise ? <KV label={t('field_other_cost')} value={f.money(it.otherPaise)} /> : null}
              <KV label={t('label_item_cost')} value={f.money(it.totalCostPaise)} bold />
              {it.expectedPricePaise ? <KV label={t('field_expected_price')} value={f.money(it.expectedPricePaise)} tone="muted" /> : null}
            </Card>
          ))}
          <Card>
            {s.sellerIdRef ? <KV label={t('field_id_ref')} value={s.sellerIdRef} /> : null}
            <KV label={t('label_total_cost')} value={f.money(s.totalCostPaise)} bold />
            <Pays label={t('label_paid')} list={s.payments} />
            <KV label={t('label_credit_at_purchase')} value={f.money(s.duePaise)} />
          </Card>
        </>
      );
    }
    case 'refurbishment': {
      const r = doc.body as RefurbishmentBody;
      return (
        <Card>
          <KV label={t('field_item')} value={ln(r.productName)} bold />
          <KV label={t('field_repair_category')} value={t(`repair_${r.category}`)} />
          {r.details ? <Text variant="bodySmall">{r.details}</Text> : null}
          {r.vendorName ? <KV label={t('field_repair_vendor')} value={r.vendorName} /> : null}
          {r.repairPaise ? <KV label={t('field_repair_cost')} value={f.money(r.repairPaise)} /> : null}
          {r.polishPaise ? <KV label={t('field_polish_cost')} value={f.money(r.polishPaise)} /> : null}
          {r.materialPaise ? <KV label={t('field_material_cost')} value={f.money(r.materialPaise)} /> : null}
          {r.transportPaise ? <KV label={t('field_transport_cost')} value={f.money(r.transportPaise)} /> : null}
          {r.otherPaise ? <KV label={t('field_other_cost')} value={f.money(r.otherPaise)} /> : null}
          <KV label={t('label_total')} value={f.money(r.totalPaise)} bold note={t('refurbish_cost_note')} />
          <Pays label={t('label_paid')} list={r.payments} />
          {r.duePaise ? <KV label={t('label_due')} value={f.money(r.duePaise)} tone="negative" /> : null}
          <Button icon="sofa-outline" onPress={() => router.push({ pathname: '/product/[id]', params: { id: r.productId } })}>{t('action_view_item')}</Button>
        </Card>
      );
    }
    case 'consignment_intake': {
      const c = doc.body as ConsignmentBody;
      return (
        <Card>
          <KV label={t('field_item')} value={ln(c.productName)} bold />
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
          <KV label={t('field_item')} value={ln(a.productName)} bold />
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
      return <Card><KV label={t('field_item')} value={ln(b.productName ?? '')} /><KV label={t('field_qty')} value={String(b.qty ?? '')} />{b.reason ? <Text>{b.reason}</Text> : null}</Card>;
    }
  }
}

/** Sales history with date filter and search. */
type PayStatus = 'paid' | 'partial' | 'unpaid' | 'cancelled';
const payTone: Record<PayStatus, 'positive' | 'warning' | 'negative' | 'neutral'> = { paid: 'positive', partial: 'warning', unpaid: 'negative', cancelled: 'neutral' };

/**
 * Sales history (the Sales tab): every invoice of the current furniture mode with customer, items,
 * total, received, pending (live — later payments included) and payment status. Search, date and
 * status filters, summary cards, and "+ New sale".
 */
export function SalesListScreen({ tab: isTab = false }: { tab?: boolean }) {
  const ln = useLocalName();
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const [preset, setPreset] = useState<RangePreset>(DEFAULT_RANGE_PRESET);
  const [range, setRange] = useState(rangeOf(DEFAULT_RANGE_PRESET));
  const [kind, setKind] = useState<'sale' | 'sale_return'>('sale');
  const [status, setStatus] = useState<'all' | PayStatus>('all');
  const [q, setQ] = useState('');
  const { data } = useLive(async () => {
    const repo = await getBusinessRepository();
    const docs = await repo.listDocuments(biz.bid, { types: [kind], range, division: biz.division });
    // What is still pending on each invoice right now: the customer's payments are matched to
    // their invoices oldest first, per division (same rule as the invoice screen).
    const due = kind === 'sale' ? await invoiceDues(repo, biz.bid, docs) : new Map<string, Paise>();
    return { docs, due };
  }, [biz.bid, kind, range, biz.division]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    const mineOnly = !biz.can('view_financial_summary');
    return (data?.docs ?? []).map((d) => {
      const b = d.body as SaleBody;
      const total = docTotal(d);
      const pending = d.voided || kind !== 'sale' ? 0 : data?.due.get(d.id) ?? b.duePaise ?? 0;
      const st: PayStatus = d.voided ? 'cancelled' : pending <= 0 ? 'paid' : pending >= total ? 'unpaid' : 'partial';
      return { d, b, total, pending, received: d.voided ? 0 : total - pending, st };
    }).filter((r) => (!mineOnly || r.d.createdBy === biz.uid)
      && (kind !== 'sale' || status === 'all' || r.st === status)
      && (!s || `${r.d.number ?? ''} ${r.b.customerName ?? ''} ${r.b.customerPhone ?? ''}`.toLowerCase().includes(s)));
  }, [data, q, biz, kind, status]);
  if (!biz.can('manage_sales') && !biz.can('view_financial_summary')) return <NoAccess />;
  const live = rows.filter((r) => !r.d.voided);
  const items = (b: SaleBody) => {
    const names = (b.items ?? []).map((i) => (i.qty > 1 ? `${ln(i.name)} ×${i.qty}` : ln(i.name)));
    return names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ');
  };
  return (
    <Screen title={t('nav_sales')} back={!isTab} scroll={false}
      fab={biz.can('manage_sales') && kind === 'sale' ? <Fab icon="plus" label={t('action_new_sale')} onPress={() => router.push('/sale-new')} /> : undefined}>
      {!data ? <LoadingView /> : (
      <FlatList data={rows} keyExtractor={(r) => r.d.id} contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: 140 }}
        ListHeaderComponent={
          <View style={{ gap: space.md, marginBottom: space.md }}>
            <SummaryStrip items={[
              { label: t('metric_sales_count'), value: String(live.length), icon: 'receipt-text-outline' },
              { label: kind === 'sale' ? t('metric_revenue') : t('label_total'), value: formatCompact(sumBy(live, (r) => r.total)), icon: 'trending-up' },
            ]} />
            {kind === 'sale' ? (
              <SummaryStrip items={[
                { label: t('label_received'), value: formatCompact(sumBy(live, (r) => r.received)), tone: 'positive', icon: 'cash-check' },
                { label: t('label_pending'), value: formatCompact(sumBy(live, (r) => r.pending)), tone: 'warning', icon: 'clock-outline' },
              ]} />
            ) : null}
            <SearchField value={q} onChangeText={setQ} placeholder={t('search_sales')} />
            <ChipTabs value={kind} onChange={setKind} options={[{ value: 'sale', label: t('doc_sale_plural'), icon: 'receipt-text-outline' }, { value: 'sale_return', label: t('doc_sale_return_plural'), icon: 'keyboard-return' }]} />
            <RangeFilter preset={preset} range={range} onChange={(p, r) => { setPreset(p); setRange(r); }} />
            {kind === 'sale' ? (
              <ChipTabs value={status} onChange={setStatus} options={[
                { value: 'all', label: t('filter_all') }, { value: 'paid', label: t('pay_status_paid') }, { value: 'partial', label: t('pay_status_partial') },
                { value: 'unpaid', label: t('pay_status_unpaid') }, { value: 'cancelled', label: t('pay_status_cancelled') },
              ]} />
            ) : null}
          </View>
        }
        ListEmptyComponent={<EmptyState title={q || status !== 'all' ? t('empty_sales_filtered') : t('empty_sales')} body={q || status !== 'all' ? '' : t('empty_sales_body')} icon="receipt-text-outline" />}
        renderItem={({ item: r, index }) => (
          <GroupedItem index={index} count={rows.length}>
            <ListRow icon={docIcon[r.d.docType]} iconTone={r.d.docType === 'sale_return' ? 'warning' : r.st === 'paid' ? 'positive' : r.st === 'cancelled' ? 'neutral' : 'warning'}
              title={`${r.b.customerName || (r.d.docType === 'sale' ? t('walk_in_customer') : '—')}`}
              subtitle={[r.d.number, f.day(r.d.date), items(r.b)].filter(Boolean).join(' · ')}
              right={f.money(r.total)} strike={r.d.voided}
              onPress={() => router.push({ pathname: '/document/[id]', params: { id: r.d.id } })}
              below={r.d.docType === 'sale' ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.xs }}>
                  <StatusChip label={t(`pay_status_${r.st}`)} tone={payTone[r.st]} />
                  {!r.d.voided && r.st !== 'paid' ? <Text variant="labelSmall" style={{ fontVariant: ['tabular-nums'] }}>{t('sale_paid_pending', { arg1: f.money(r.received), arg2: f.money(r.pending) })}</Text> : null}
                  {!biz.division ? <DivisionChip division={r.d.division} /> : null}
                </View>
              ) : !biz.division ? <DivisionChip division={r.d.division} /> : undefined} />
          </GroupedItem>
        )} />
      )}
    </Screen>
  );
}

/** Return some/all items of a sale (customer return) or a purchase (back to the supplier). */
export function ReturnScreen() {
  const ln = useLocalName();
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
            <Text variant="titleSmall">{ln(i.name)}</Text>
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
