import React, { useMemo, useState } from 'react';
import { FlatList, Linking, View } from 'react-native';
import { Appbar, Button, Divider, FAB, Searchbar, Text } from 'react-native-paper';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  Banner, Card, ChipTabs, DateField, KV, ListCard, ListRow, NoAccess, PaymentsEditor, PickerDialog, Screen, SelectField, money0, rowsToPayments,
  toInput, useFmt, useSnack, type PaymentRow,
} from '@/components/kit';
import { ConfirmDialog, EmptyState, ErrorBanner, Field, InfoCard, LoadingView, MoneyField, PrimaryButton, useErrorText } from '@/components/ui';
import { useBiz, useOperationId } from '@/hooks/useBiz';
import { useLive } from '@/hooks/useLive';
import { getBusinessRepository } from '@/repositories';
import { type PartyData, type PartyKind, PARTY_KINDS } from '@/features/documents/types';
import { ACCOUNTS, accountByCode } from '@/features/accounting/ledger';
import { balances } from '@/features/workflows/balances';
import { emptyParty, saveParty, setRecordActive } from '@/features/workflows/catalog';
import { receivePayment, refundCustomer, takeAdvance } from '@/features/workflows/sales';
import { paySupplier } from '@/features/workflows/purchases';
import { payOwner } from '@/features/workflows/consignment';
import { docIconOf, docTotal } from '@/features/documents/screens';
import { receiptHtml, reportHtml } from '@/features/print/templates';
import { printHtml, shareCsv, sharePdf } from '@/services/files';
import { canPostEntry } from '@/types/roles';
import { AppError } from '@/types/models';
import { todayEpochDay } from '@/utils/dates';
import { csvMoney } from '@/utils/csv';
import { type Paise, runningTotals, sumBy } from '@/utils/money';
import { space } from '@/theme/theme';

const kindIcon: Record<PartyKind, string> = { customer: 'account-outline', supplier: 'truck-outline', seller: 'account-arrow-right-outline', owner: 'handshake-outline' };
/** The control account that holds this kind of party's balance. */
const accountOf = (k: PartyKind) => (k === 'customer' ? 'RECEIVABLES' : k === 'owner' ? 'OWNER_PAYABLE' : 'PAYABLES') as 'RECEIVABLES' | 'OWNER_PAYABLE' | 'PAYABLES';

export function PartiesScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const params = useLocalSearchParams<{ kind?: PartyKind }>();
  const [kind, setKind] = useState<PartyKind>(params.kind ?? 'customer');
  const [q, setQ] = useState('');
  const [onlyDue, setOnlyDue] = useState(false);
  const { data } = useLive(async () => {
    const repo = await getBusinessRepository();
    const parties = await repo.listRecords(biz.bid, 'party', { subKind: kind });
    const bal = await balances.allParties(repo, biz.bid, accountOf(kind));
    return { parties, bal };
  }, [biz.bid, kind]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data?.parties ?? []).filter((p) => p.active && (!s || `${p.data.name} ${p.data.phone}`.toLowerCase().includes(s)) && (!onlyDue || (data?.bal.get(p.id) ?? 0) !== 0));
  }, [data, q, onlyDue]);
  if (!biz.can('manage_customers') && !biz.can('manage_purchases') && !biz.can('view_financial_summary')) return <NoAccess />;
  const showBal = biz.can('view_financial_summary') || (kind === 'customer' && biz.can('receive_payments')) || ((kind === 'supplier' || kind === 'seller') && biz.can('manage_purchases'));
  const total = sumBy(rows, (p) => Math.max(0, data?.bal.get(p.id) ?? 0));
  return (
    <Screen title={t('nav_parties')} back={false} scroll={false}
      fab={<FAB icon="account-plus-outline" label={t(`action_add_${kind}`)} style={{ position: 'absolute', right: space.lg, bottom: space.lg }}
        onPress={() => router.push({ pathname: '/party-edit', params: { kind } })} />}>
      <View style={{ paddingHorizontal: space.lg }}>
        <ChipTabs value={kind} onChange={setKind} options={PARTY_KINDS.map((k) => ({ value: k, label: t(`party_${k}_plural`), icon: kindIcon[k] }))} />
        <Searchbar value={q} onChangeText={setQ} placeholder={t('search_parties')} />
        {showBal ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space.xs }}>
            <Text variant="titleSmall" style={{ flex: 1 }}>{t(kind === 'customer' ? 'label_total_receivable' : 'label_total_payable', { arg1: f.money(total) })}</Text>
            <ChipTabs value={onlyDue ? 'due' : 'all'} onChange={(v) => setOnlyDue(v === 'due')} options={[{ value: 'all', label: t('filter_all') }, { value: 'due', label: t('filter_with_balance') }]} />
          </View>
        ) : null}
      </View>
      {!data ? <LoadingView /> : (
        <FlatList data={rows} keyExtractor={(p) => p.id} ItemSeparatorComponent={Divider} contentContainerStyle={{ paddingBottom: 96 }}
          ListEmptyComponent={<EmptyState title={t('empty_parties')} body={t('empty_parties_body')} icon={kindIcon[kind]} />}
          renderItem={({ item: p }) => {
            const b = data.bal.get(p.id) ?? 0;
            return (
              <ListRow icon={kindIcon[kind]} title={p.data.name} subtitle={p.data.phone || p.data.address}
                right={showBal && b ? f.money(Math.abs(b)) : undefined}
                rightSub={showBal && b ? (b > 0 ? (kind === 'customer' ? t('label_to_receive') : t('label_to_pay')) : t('label_advance_credit')) : undefined}
                tone={b > 0 ? 'negative' : b < 0 ? 'positive' : undefined}
                onPress={() => router.push({ pathname: '/party/[id]', params: { id: p.id } })} />
            );
          }} />
      )}
    </Screen>
  );
}

export function PartyDetailScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const et = useErrorText();
  const { id } = useLocalSearchParams<{ id: string }>();
  const op = useOperationId();
  const [tab, setTab] = useState<'ledger' | 'documents'>('ledger');
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<AppError | null>(null);
  const { data } = useLive(async () => {
    const repo = await getBusinessRepository();
    const p = await repo.getRecord<'party'>(id);
    if (!p) return { p: null };
    const accounts = p.data.kind === 'customer' ? [ACCOUNTS.RECEIVABLES.code, ACCOUNTS.CUSTOMER_ADVANCES.code]
      : p.data.kind === 'owner' ? [ACCOUNTS.OWNER_PAYABLE.code] : [ACCOUNTS.PAYABLES.code];
    const [lines, docs, due, advance] = await Promise.all([
      repo.lines(biz.bid, { accounts, partyId: id }),
      repo.listDocuments(biz.bid, { partyId: id }),
      p.data.kind === 'customer' ? balances.customerDue(repo, biz.bid, id) : p.data.kind === 'owner' ? balances.ownerDue(repo, biz.bid, id) : balances.supplierDue(repo, biz.bid, id),
      p.data.kind === 'customer' ? balances.customerAdvance(repo, biz.bid, id) : Promise.resolve(0),
    ]);
    return { p, lines, docs: docs.filter((d) => d.docType !== 'void'), due, advance };
  }, [id, biz.bid]);
  if (!data) return <LoadingView />;
  if (!data.p) return <Screen title={t('not_found')}><EmptyState title={t('not_found')} body="" /></Screen>;
  const p = data.p;
  const kind = p.data.kind;
  const fin = biz.can('view_financial_summary');
  // Running balance in the party's normal direction (customer: owes us; others: we owe them).
  const sign = kind === 'customer' ? 1 : -1;
  const deltas = data.lines.map((l) => sign * (l.debitPaise - l.creditPaise));
  const totals = runningTotals(0, deltas);
  const ledger = data.lines.map((l, i) => ({ ...l, delta: deltas[i], balance: totals[i], isAdvance: accountByCode(l.accountCode) === 'CUSTOMER_ADVANCES' }));
  const statementRows = ledger.map((l) => [f.day(l.entryEpochDay), t(`entry_${l.entryType}`), l.narration, l.delta > 0 ? csvMoney(l.delta) : '', l.delta < 0 ? csvMoney(-l.delta) : '', csvMoney(l.balance)]);
  const header = [t('field_date'), t('label_type'), t('field_notes'), kind === 'customer' ? t('label_debit') : t('label_credit'), kind === 'customer' ? t('label_credit') : t('label_debit'), t('label_balance')];
  const exportPdf = () => sharePdf(`Statement-${p.data.name}`, reportHtml(biz.business, t('party_statement'), p.data.name, header.map((label, i) => ({ label, right: i >= 3 })), statementRows, null, t));
  const toggle = async () => {
    setConfirm(false);
    const r = await setRecordActive(await biz.ctx(), op.id, id, !p.active);
    op.renew();
    if (!r.ok) setErr(r.error);
  };
  return (
    <Screen title={p.data.name} subtitle={t(`party_${kind}`)}
      actions={<>
        {p.data.phone ? <Appbar.Action icon="phone-outline" onPress={() => Linking.openURL(`tel:${p.data.phone}`)} accessibilityLabel={t('action_call')} /> : null}
        <Appbar.Action icon="pencil-outline" onPress={() => router.push({ pathname: '/party-edit', params: { id } })} accessibilityLabel={t('action_edit')} />
      </>}>
      <ErrorBanner message={et(err)} />
      {!p.active ? <Banner icon="archive-outline" tone="warning" text={t('party_inactive_note')} /> : null}
      <Card>
        <KV label={kind === 'customer' ? (data.due >= 0 ? t('label_to_receive') : t('label_customer_credit')) : t('label_to_pay')} value={f.money(Math.abs(data.due))} bold tone={data.due > 0 ? 'negative' : 'positive'} />
        {data.advance ? <KV label={t('label_advance_held')} value={f.money(data.advance)} /> : null}
        {p.data.creditLimitPaise ? <KV label={t('field_credit_limit')} value={f.money(p.data.creditLimitPaise)} /> : null}
        {p.data.phone ? <KV label={t('field_phone')} value={p.data.phone} /> : null}
        {p.data.address ? <KV label={t('field_address')} value={p.data.address} /> : null}
        {p.data.gstin ? <KV label={t('field_gstin')} value={p.data.gstin} /> : null}
        {p.data.notes ? <Text variant="bodySmall">{p.data.notes}</Text> : null}
      </Card>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {kind === 'customer' && data.due > 0 && canPostEntry(biz.role, 'customer_receipt') ? <Button mode="contained" icon="cash-plus" onPress={() => router.push({ pathname: '/payment', params: { mode: 'receive', partyId: id } })}>{t('action_receive_payment')}</Button> : null}
        {kind === 'customer' && canPostEntry(biz.role, 'customer_receipt') ? <Button mode="outlined" icon="cash-lock" onPress={() => router.push({ pathname: '/payment', params: { mode: 'advance', partyId: id } })}>{t('action_take_advance')}</Button> : null}
        {kind === 'customer' && (data.due < 0 || data.advance > 0) && canPostEntry(biz.role, 'refund') ? <Button mode="outlined" icon="cash-refund" onPress={() => router.push({ pathname: '/payment', params: { mode: 'refund', partyId: id } })}>{t('action_refund')}</Button> : null}
        {(kind === 'supplier' || kind === 'seller') && data.due > 0 && canPostEntry(biz.role, 'supplier_payment') ? <Button mode="contained" icon="cash-minus" onPress={() => router.push({ pathname: '/payment', params: { mode: 'pay', partyId: id } })}>{t('action_pay')}</Button> : null}
        {kind === 'owner' && data.due > 0 && canPostEntry(biz.role, 'consignment_payout') ? <Button mode="contained" icon="cash-minus" onPress={() => router.push({ pathname: '/payment', params: { mode: 'payout', partyId: id } })}>{t('action_pay_owner')}</Button> : null}
        {kind === 'customer' && biz.can('manage_sales') ? <Button mode="outlined" icon="point-of-sale" onPress={() => router.push('/pos')}>{t('action_new_sale')}</Button> : null}
      </View>
      <ChipTabs value={tab} onChange={setTab} options={[{ value: 'ledger', label: t('party_ledger') }, { value: 'documents', label: t('party_history') }]} />
      {tab === 'ledger' ? (
        <>
          {fin || ledger.length ? (
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button icon="file-delimited-outline" onPress={() => shareCsv(`Statement-${p.data.name}`, [header, ...statementRows])}>{t('action_export_csv')}</Button>
              <Button icon="file-pdf-box" onPress={exportPdf}>{t('action_export_pdf')}</Button>
            </View>
          ) : null}
          <ListCard items={[...ledger].reverse()} keyOf={(l) => `${l.entryId}-${l.lineNo}`} empty={<EmptyState title={t('ledger_empty')} body="" icon="book-outline" />}
            render={(l) => (
              <ListRow title={`${t(`entry_${l.entryType}`)}${l.isAdvance ? ` · ${t('label_advance')}` : ''}`} subtitle={`${f.day(l.entryEpochDay)}${l.narration ? ` · ${l.narration}` : ''}`}
                right={`${l.delta > 0 ? '+' : '−'}${f.money(Math.abs(l.delta))}`} rightSub={t('label_balance_after', { arg1: f.money(l.balance) })}
                strike={!!l.reversed} onPress={fin ? () => router.push({ pathname: '/entry/[id]', params: { id: l.entryId } }) : undefined} />
            )} />
        </>
      ) : (
        <ListCard items={data.docs} keyOf={(d) => d.id} empty={<EmptyState title={t('history_empty')} body="" icon="history" />}
          render={(d) => (
            <ListRow icon={docIconOf(d.docType)} title={`${t(`doc_${d.docType}`)} ${d.number ?? ''}`} subtitle={f.day(d.date)} right={f.money(docTotal(d))} strike={d.voided}
              onPress={() => router.push({ pathname: '/document/[id]', params: { id: d.id } })} />
          )} />
      )}
      <Button mode="text" icon={p.active ? 'archive-outline' : 'archive-arrow-up-outline'} onPress={() => setConfirm(true)}>{p.active ? t('action_deactivate') : t('action_activate')}</Button>
      <ConfirmDialog visible={confirm} title={p.active ? t('action_deactivate') : t('action_activate')} body={t('deactivate_party_body')} onConfirm={toggle} onDismiss={() => setConfirm(false)} />
    </Screen>
  );
}

export function PartyEditScreen() {
  const { t } = useTranslation();
  const biz = useBiz();
  const et = useErrorText();
  const { id, kind } = useLocalSearchParams<{ id?: string; kind?: PartyKind }>();
  const op = useOperationId();
  const [form, setForm] = useState<(PartyData & { limit: string }) | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState<AppError | null>(null);
  const [saving, setSaving] = useState(false);
  const { data } = useLive(async () => ({ p: id ? await (await getBusinessRepository()).getRecord<'party'>(id) : null }), [id]);
  if (data && id && !data.p) return <Screen title={t('not_found')}><EmptyState title={t('not_found')} body="" /></Screen>;
  if (!form && data) {
    const d = data.p?.data ?? emptyParty(kind ?? 'customer');
    setForm({ ...d, limit: toInput(d.creditLimitPaise) });
  }
  if (!form) return <LoadingView />;
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });
  const save = async () => {
    const limit = money0(form.limit);
    if (limit === null) { setErrors({ creditLimit: t('error_invalid_amount') }); return; }
    setSaving(true);
    const { limit: _l, ...d } = form;
    const r = await saveParty(await biz.ctx(), op.id, id ?? null, { ...d, creditLimitPaise: limit });
    setSaving(false);
    if (r.ok) router.replace({ pathname: '/party/[id]', params: { id: r.value } });
    else {
      op.renew();
      if (r.error.code === 'validation' && r.error.field) setErrors({ [r.error.field]: et(r.error) ?? '' }); else setErr(r.error);
    }
  };
  return (
    <Screen title={id ? t('party_edit') : t(`action_add_${form.kind}`)} footer={<PrimaryButton onPress={save} loading={saving}>{t('action_save')}</PrimaryButton>}>
      <ErrorBanner message={et(err)} />
      {!id ? <ChipTabs value={form.kind} onChange={(k) => set({ kind: k })} options={PARTY_KINDS.map((k) => ({ value: k, label: t(`party_${k}`), icon: kindIcon[k] }))} /> : null}
      <Field label={t('field_name')} value={form.name} onChangeText={(v) => set({ name: v })} errorText={errors.name} />
      <Field label={t('field_phone')} value={form.phone} onChangeText={(v) => set({ phone: v })} keyboardType="phone-pad" errorText={errors.phone} />
      <Field label={t('field_email')} value={form.email} onChangeText={(v) => set({ email: v })} keyboardType="email-address" autoCapitalize="none" errorText={errors.email} />
      <Field label={t('field_address')} value={form.address} onChangeText={(v) => set({ address: v })} multiline errorText={errors.address} />
      {form.kind === 'customer' || form.kind === 'supplier' ? (
        <Field label={t('field_gstin')} value={form.gstin} onChangeText={(v) => set({ gstin: v.toUpperCase() })} autoCapitalize="characters" errorText={errors.gstin} />
      ) : null}
      {form.kind === 'customer' ? <MoneyField label={t('field_credit_limit')} value={form.limit} onChangeText={(v) => set({ limit: v })} helper={t('credit_limit_help')} errorText={errors.creditLimit} /> : null}
      <Field label={t('field_notes')} value={form.notes} onChangeText={(v) => set({ notes: v })} multiline errorText={errors.notes} />
    </Screen>
  );
}

export type PaymentMode = 'receive' | 'pay' | 'payout' | 'advance' | 'refund';
const modeEntry: Record<PaymentMode, string> = { receive: 'customer_receipt', advance: 'customer_receipt', refund: 'refund', pay: 'supplier_payment', payout: 'consignment_payout' };

/** Customer receipt, supplier payment, owner payout, advance or refund — with a printable receipt. */
export function PaymentScreen() {
  const { t, i18n } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const et = useErrorText();
  const params = useLocalSearchParams<{ mode: PaymentMode; partyId?: string; docId?: string }>();
  const mode = params.mode ?? 'receive';
  const op = useOperationId();
  const [partyId, setPartyId] = useState<string | null>(params.partyId ?? null);
  const [rows, setRows] = useState<PaymentRow[]>([{ method: 'cash', amount: '' }]);
  const [date, setDate] = useState(todayEpochDay());
  const [note, setNote] = useState('');
  const [from, setFrom] = useState<'receivable' | 'advance'>('receivable');
  const [pick, setPick] = useState(false);
  const [err, setErr] = useState<AppError | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<{ amount: Paise; remaining: Paise | null } | null>(null);
  const [snack] = useSnack();
  const partyKind: PartyKind = mode === 'pay' ? 'supplier' : mode === 'payout' ? 'owner' : 'customer';
  const { data } = useLive(async () => {
    const repo = await getBusinessRepository();
    const parties = (await repo.listRecords(biz.bid, 'party', { activeOnly: true })).filter((p) => (mode === 'pay' ? p.data.kind === 'supplier' || p.data.kind === 'seller' : p.data.kind === partyKind));
    const party = partyId ? await repo.getRecord<'party'>(partyId) : null;
    let available = 0;
    if (party) {
      if (mode === 'receive') available = await balances.customerDue(repo, biz.bid, party.id);
      else if (mode === 'pay') available = await balances.supplierDue(repo, biz.bid, party.id);
      else if (mode === 'payout') available = await balances.ownerDue(repo, biz.bid, party.id, params.docId ?? null);
      else if (mode === 'refund') available = from === 'advance' ? await balances.customerAdvance(repo, biz.bid, party.id) : Math.max(0, -(await balances.customerDue(repo, biz.bid, party.id)));
    }
    const doc = params.docId ? await repo.getDocument(params.docId) : null;
    return { parties, party, available, doc };
  }, [biz.bid, partyId, mode, from, params.docId]);
  if (!canPostEntry(biz.role, modeEntry[mode])) return <NoAccess />;
  if (!data) return <LoadingView />;
  const payments = rowsToPayments(rows);
  const amount = payments ? sumBy(payments, (p) => p.amount) : 0;
  const capped = mode !== 'advance';
  const ok = !!data.party && !!payments && amount > 0 && (!capped || amount <= data.available);
  const title = t(`payment_title_${mode}`);
  const save = async () => {
    if (!ok || saving || !payments || !data.party) return;
    setSaving(true);
    setErr(null);
    const ctx = await biz.ctx();
    const base = { opId: op.id, payments, date };
    const docId = params.docId ?? null;
    const r = mode === 'receive' ? await receivePayment(ctx, { ...base, customerId: data.party.id, invoiceId: docId, note })
      : mode === 'pay' ? await paySupplier(ctx, { ...base, supplierId: data.party.id, billId: docId, note })
        : mode === 'payout' ? await payOwner(ctx, { ...base, ownerId: data.party.id, consignmentId: data.doc?.docType === 'consignment_intake' ? docId : null, note })
          : mode === 'advance' ? await takeAdvance(ctx, { ...base, customerId: data.party.id, orderId: docId })
            : await refundCustomer(ctx, { ...base, customerId: data.party.id, from, note });
    setSaving(false);
    if (r.ok) setDone({ amount, remaining: 'remaining' in r.value ? (r.value.remaining as Paise) : null }); else { op.renew(); setErr(r.error); }
  };
  const receipt = () => receiptHtml(biz.business, {
    title, number: op.id.slice(0, 8).toUpperCase(), day: date, party: data.party?.data.name ?? '', amount: done?.amount ?? amount,
    lines: (payments ?? []).map((p) => ({ label: t(`method_${p.method}`), amount: p.amount })), note,
  }, t, i18n.language);
  if (done) {
    return (
      <Screen title={title}>
        <InfoCard title={t('payment_done', { arg1: f.money(done.amount) })} body={done.remaining !== null ? t('payment_remaining', { arg1: f.money(done.remaining) }) : ''} icon="check-circle-outline" />
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button mode="contained" icon="printer-outline" onPress={() => printHtml(receipt())}>{t('action_print_receipt')}</Button>
          <Button mode="outlined" icon="share-variant-outline" onPress={() => sharePdf(`Receipt-${op.id.slice(0, 8)}`, receipt())}>{t('action_share_pdf')}</Button>
        </View>
        <PrimaryButton onPress={() => router.back()}>{t('action_done')}</PrimaryButton>
      </Screen>
    );
  }
  return (
    <Screen title={title} footer={<PrimaryButton onPress={save} loading={saving} disabled={!ok}>{t('action_save')}</PrimaryButton>}>
      <ErrorBanner message={et(err)} />
      <SelectField label={t(`party_${partyKind}`)} value={data.party?.data.name ?? t('select_party')} onPress={() => setPick(true)} disabled={!!params.partyId} />
      {data.doc ? <Banner icon="file-document-outline" text={t('payment_against', { arg1: `${t(`doc_${data.doc.docType}`)} ${data.doc.number ?? ''}` })} /> : null}
      {mode === 'refund' ? (
        <ChipTabs value={from} onChange={setFrom} options={[{ value: 'receivable', label: t('refund_from_credit') }, { value: 'advance', label: t('refund_from_advance') }]} />
      ) : null}
      {data.party && mode !== 'advance' ? (
        <Card><KV label={t(`payment_available_${mode}`)} value={f.money(data.available)} bold /></Card>
      ) : null}
      {mode === 'advance' ? <Banner icon="information-outline" text={t('advance_note')} /> : null}
      {mode === 'payout' ? <Banner icon="information-outline" text={t('payout_note')} /> : null}
      <PaymentsEditor rows={rows} onChange={setRows} total={mode === 'advance' ? undefined : data.available} allowCredit={false} />
      {capped && amount > data.available ? <Text style={{ color: '#EF4444' }}>{t('error_exceeds_due')}</Text> : null}
      <DateField label={t('field_date')} value={date} onChange={setDate} />
      {mode !== 'advance' ? <Field label={t('field_notes')} value={note} onChangeText={setNote} /> : null}
      <PickerDialog visible={pick} title={t(`party_${partyKind}`)} onDismiss={() => setPick(false)}
        items={data.parties.map((p) => ({ key: p.id, title: p.data.name, subtitle: p.data.phone }))} onPick={(k) => { setPartyId(k); setPick(false); }} />
      {snack}
    </Screen>
  );
}
