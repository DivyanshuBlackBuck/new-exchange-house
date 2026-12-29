import { useLocalName } from '@/localization/dynamic';
import React, { useState } from 'react';
import { View } from 'react-native';
import { Button, Dialog, Portal, Text } from 'react-native-paper';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  Banner, Card, ChipTabs, DateField, DivisionChip, DivisionPicker, KV, ListCard, ListRow, NoAccess, PickerDialog, QtyStepper, Screen, SelectField, StatusChip, money0, useFmt, useSnack, Fab, HeaderButton,
} from '@/components/kit';
import { EmptyState, ErrorBanner, Field, LoadingView, MoneyField, PrimaryButton, useErrorText } from '@/components/ui';
import { useBiz, useOperationId, useTxDivision } from '@/hooks/useBiz';
import { useLive } from '@/hooks/useLive';
import { getBusinessRepository } from '@/repositories';
import { CONDITIONS, type Condition } from '@/features/documents/types';
import { consignmentSummary, createConsignment, returnConsignment, type ConsignmentStatus } from '@/features/workflows/consignment';
import { documentHtmlWithLogo } from '@/services/printing';
import { printHtml, sharePdf } from '@/services/files';
import { canPostEntry } from '@/types/roles';
import { AppError } from '@/types/models';
import { todayEpochDay } from '@/utils/dates';
import { space } from '@/theme/theme';

const tone = (s: ConsignmentStatus) =>
  s === 'settled' ? 'positive' : s === 'sold_unpaid' || s === 'partly_paid' ? 'warning' : s === 'voided' || s === 'returned' ? 'neutral' : 'neutral';

export function ConsignmentsScreen() {
  const ln = useLocalName();
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const [filter, setFilter] = useState<'open' | 'payable' | 'all'>('open');
  const { data } = useLive(async () => {
    const ctx = await biz.ctx();
    const docs = await ctx.repo.listDocuments(biz.bid, { types: ['consignment_intake'], division: biz.division });
    return Promise.all(docs.map((d) => consignmentSummary(ctx, d.id)));
  }, [biz.bid, biz.division]);
  if (!biz.can('manage_consignment') && !biz.can('view_financial_summary')) return <NoAccess />;
  const fin = biz.can('view_financial_summary');
  const rows = (data ?? []).filter((s): s is NonNullable<typeof s> => !!s).filter((s) =>
    filter === 'all' ? true : filter === 'payable' ? s.outstanding > 0 : !['settled', 'returned', 'voided'].includes(s.status));
  return (
    <Screen title={t('consignments_title')}
      fab={biz.can('manage_consignment') ? <Fab icon="plus" label={t('action_accept_consignment')} onPress={() => router.push('/consignment-new')} /> : null}>
      <Banner icon="information-outline" text={t('consignment_explainer')} />
      <ChipTabs value={filter} onChange={setFilter} options={[
        { value: 'open', label: t('filter_open') }, ...(fin ? [{ value: 'payable' as const, label: t('filter_owner_payable') }] : []), { value: 'all', label: t('filter_all') },
      ]} />
      {!data ? <LoadingView /> : (
        <ListCard items={rows} keyOf={(s) => s.doc.id} empty={<EmptyState title={t('empty_consignments')} body={t('empty_consignments_body')} icon="handshake-outline" />}
          render={(s) => (
            <ListRow icon="handshake-outline" title={ln((s.doc.body as { productName: string }).productName)}
              subtitle={`${(s.doc.body as { ownerName: string }).ownerName} · ${t(`cstatus_${s.status}`)}`}
              right={fin && s.outstanding ? f.money(s.outstanding) : undefined} rightSub={fin && s.outstanding ? t('label_owner_due') : undefined}
              tone={s.outstanding > 0 ? 'warning' : undefined} strike={s.status === 'voided'}
              onPress={() => router.push({ pathname: '/consignment/[id]', params: { id: s.doc.id } })}
              below={!biz.division ? <DivisionChip division={s.doc.division} /> : undefined} />
          )} />
      )}
    </Screen>
  );
}

export function ConsignmentNewScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const et = useErrorText();
  const op = useOperationId();
  const tx = useTxDivision();
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [owner, setOwner] = useState({ name: '', phone: '', address: '' });
  const [name, setName] = useState('');
  const [condition, setCondition] = useState<Condition>('good');
  const [description, setDescription] = useState('');
  const [qty, setQty] = useState(1);
  const [ownerAmount, setOwnerAmount] = useState('');
  const [price, setPrice] = useState('');
  const [terms, setTerms] = useState('');
  const [date, setDate] = useState(todayEpochDay());
  const [pick, setPick] = useState(false);
  const [err, setErr] = useState<AppError | null>(null);
  const [saving, setSaving] = useState(false);
  const { data } = useLive(async () => (await getBusinessRepository()).listRecords(biz.bid, 'party', { activeOnly: true, subKind: 'owner' }), [biz.bid]);
  if (!biz.can('manage_consignment')) return <NoAccess />;
  const oa = money0(ownerAmount), pr = money0(price);
  const existing = data?.find((o) => o.id === ownerId);
  const ok = !!tx.division && name.trim() && (existing || owner.name.trim()) && oa !== null && oa > 0 && pr !== null;
  const save = async () => {
    if (!ok || saving) return;
    setSaving(true);
    setErr(null);
    const repo = await getBusinessRepository();
    const r = await createConsignment(await biz.ctx(tx.division), {
      opId: op.id, date, number: await repo.nextNumber('CN', 'consignment'), ownerId: existing?.id ?? null, newOwner: existing ? null : owner,
      product: { name, categoryId: null, condition, description, taxBps: 0 }, qty, ownerAmountPerUnitPaise: oa!, expectedPricePaise: pr!, terms,
    });
    setSaving(false);
    if (r.ok) router.replace({ pathname: '/consignment/[id]', params: { id: r.value.id } }); else { op.renew(); setErr(r.error); }
  };
  return (
    <Screen title={t('action_accept_consignment')} footer={<PrimaryButton onPress={save} loading={saving} disabled={!ok}>{t('action_save')}</PrimaryButton>}>
      <Banner icon="information-outline" text={t('consignment_new_note')} />
      <DivisionPicker {...tx.picker} />
      <ErrorBanner message={et(err)} />
      <Card title={t('party_owner')}>
        <SelectField label={t('select_existing_owner')} value={existing?.data.name ?? t('label_new_owner')} onPress={() => setPick(true)} />
        {!existing ? (
          <>
            <Field label={t('field_name')} value={owner.name} onChangeText={(x) => setOwner({ ...owner, name: x })} />
            <Field label={t('field_phone')} value={owner.phone} keyboardType="phone-pad" onChangeText={(x) => setOwner({ ...owner, phone: x })} />
            <Field label={t('field_address')} value={owner.address} onChangeText={(x) => setOwner({ ...owner, address: x })} />
          </>
        ) : null}
      </Card>
      <Card title={t('field_item')}>
        <Field label={t('field_product_name')} value={name} onChangeText={setName} />
        <ChipTabs value={condition} onChange={setCondition} options={CONDITIONS.map((c) => ({ value: c, label: t(`condition_${c}`) }))} />
        <Field label={t('field_description')} value={description} onChangeText={setDescription} multiline />
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text variant="bodyLarge">{t('field_qty')}</Text>
          <QtyStepper value={qty} onChange={setQty} max={1000} />
        </View>
      </Card>
      <Card title={t('label_agreement')}>
        <MoneyField label={t('field_owner_amount')} value={ownerAmount} onChangeText={setOwnerAmount} helper={t('owner_amount_help')} />
        <MoneyField label={t('field_expected_price')} value={price} onChangeText={setPrice} />
        {oa && pr ? <KV label={t('label_expected_commission')} value={f.money(pr - oa)} tone={pr >= oa ? 'positive' : 'negative'} /> : null}
        <Field label={t('field_terms')} value={terms} onChangeText={setTerms} multiline helper={t('terms_help')} />
      </Card>
      <DateField label={t('field_date')} value={date} onChange={setDate} />
      <PickerDialog visible={pick} title={t('party_owner')} onDismiss={() => setPick(false)}
        items={[{ key: '', title: t('label_new_owner') }, ...(data ?? []).map((o) => ({ key: o.id, title: o.data.name, subtitle: o.data.phone }))]}
        onPick={(k) => { setOwnerId(k || null); setPick(false); }} />
    </Screen>
  );
}

export function ConsignmentDetailScreen() {
  const { t, i18n } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const et = useErrorText();
  const { id } = useLocalSearchParams<{ id: string }>();
  const op = useOperationId();
  const [returning, setReturning] = useState(false);
  const [rqty, setRqty] = useState(1);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<AppError | null>(null);
  const [snack, show] = useSnack();
  const { data } = useLive(async () => {
    const ctx = await biz.ctx();
    const s = await consignmentSummary(ctx, id);
    const payouts = s ? (await ctx.repo.lines(biz.bid, { accounts: ['2100'], tag: id })).filter((l) => l.entryType === 'consignment_payout') : [];
    return { s, payouts };
  }, [id, biz.bid]);
  if (!data) return <LoadingView />;
  const s = data.s;
  if (!s) return <Screen title={t('not_found')}><EmptyState title={t('not_found')} body="" /></Screen>;
  const b = s.doc.body as { productName: string; ownerName: string; ownerPhone: string; productId: string; ownerAmountPerUnitPaise: number; expectedPricePaise: number; terms: string };
  const fin = biz.can('view_financial_summary');
  const html = () => documentHtmlWithLogo(biz.business, s.doc, t, i18n.language);
  const doReturn = async () => {
    setReturning(false);
    const r = await returnConsignment(await biz.ctx(), { opId: op.id, consignmentId: id, qty: rqty, reason, date: todayEpochDay() });
    op.renew();
    if (r.ok) show(t('consignment_returned_done')); else setErr(r.error);
  };
  return (
    <Screen title={b.productName} subtitle={`${s.doc.number ?? ''} · ${b.ownerName}`}
      actions={<>
        <HeaderButton icon="printer-outline" onPress={async () => printHtml(await html())} label={t('action_print')} />
        <HeaderButton icon="share-variant-outline" onPress={async () => sharePdf(`Consignment-${s.doc.number}`, await html())} label={t('action_share_pdf')} />
      </>}>
      <ErrorBanner message={et(err)} />
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: space.sm }}>
          <Text variant="titleMedium" style={{ flex: 1 }}>{t('consignment_status')}</Text>
          <StatusChip label={t(`cstatus_${s.status}`)} tone={tone(s.status)} />
        </View>
        <KV label={t('label_received_qty')} value={String(s.qty)} />
        <KV label={t('label_in_shop')} value={String(s.inStock)} />
        <KV label={t('label_sold_qty')} value={String(s.soldQty)} />
        {s.returnedQty ? <KV label={t('label_returned_to_owner')} value={String(s.returnedQty)} /> : null}
        <KV label={t('field_owner_amount')} value={f.money(b.ownerAmountPerUnitPaise)} />
        <KV label={t('field_expected_price')} value={f.money(b.expectedPricePaise)} />
      </Card>
      {fin ? (
        <Card title={t('label_owner_account')}>
          <KV label={t('label_owner_earned')} value={f.money(s.ownerEarned)} />
          <KV label={t('label_paid_to_owner')} value={f.money(s.paidOut)} />
          <KV label={t('label_owner_due')} value={f.money(s.outstanding)} bold tone={s.outstanding > 0 ? 'negative' : 'positive'} />
          <KV label={t('label_shop_commission')} value={f.money(s.commission)} tone={s.commission >= 0 ? 'positive' : 'negative'} />
          {s.outstanding > 0 && canPostEntry(biz.role, 'consignment_payout') ? (
            <Button mode="contained" icon="cash-minus" style={{ marginTop: space.sm }}
              onPress={() => router.push({ pathname: '/payment', params: { mode: 'payout', partyId: s.doc.partyId!, docId: id } })}>{t('action_pay_owner')}</Button>
          ) : null}
          {s.status === 'settled' ? <Banner icon="check-circle-outline" tone="success" text={t('consignment_settled_note')} /> : null}
        </Card>
      ) : null}
      {data.payouts.length ? (
        <>
          <Text variant="titleMedium">{t('label_payout_history')}</Text>
          <ListCard items={data.payouts} keyOf={(l) => `${l.entryId}-${l.lineNo}`} render={(l) => (
            <ListRow title={f.money(l.debitPaise)} subtitle={f.day(l.entryEpochDay)} strike={!!l.reversed}
              onPress={fin ? () => router.push({ pathname: '/entry/[id]', params: { id: l.entryId } }) : undefined} />
          )} />
        </>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        <Button mode="outlined" icon="sofa-outline" onPress={() => router.push({ pathname: '/product/[id]', params: { id: b.productId } })}>{t('action_view_item')}</Button>
        {s.inStock > 0 && biz.can('manage_consignment') && s.status !== 'voided' ? (
          <Button mode="outlined" icon="hand-back-left-outline" onPress={() => { setRqty(s.inStock); setReturning(true); }}>{t('action_return_to_owner')}</Button>
        ) : null}
        <Button mode="text" icon="file-document-outline" onPress={() => router.push({ pathname: '/document/[id]', params: { id } })}>{t('action_view_document')}</Button>
      </View>
      <Portal>
        <Dialog visible={returning} onDismiss={() => setReturning(false)}>
          <Dialog.Title>{t('action_return_to_owner')}</Dialog.Title>
          <Dialog.Content>
            <QtyStepper value={rqty} onChange={setRqty} max={s.inStock} />
            <Field label={t('field_reason')} value={reason} onChangeText={setReason} />
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setReturning(false)}>{t('action_cancel')}</Button>
            <Button onPress={doReturn}>{t('action_confirm')}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
      {snack}
    </Screen>
  );
}
