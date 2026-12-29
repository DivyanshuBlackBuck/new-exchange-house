import React, { useMemo, useState } from 'react';
import { FlatList, Linking, StyleSheet, View } from 'react-native';
import { Button, Chip, IconButton, Text, TouchableRipple } from 'react-native-paper';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  Banner, Card, ChipTabs, DateField, DivisionChip, DivisionPicker, KV, ListCard, ListRow, NoAccess, PaymentsEditor, PickerDialog, Screen, SelectField, money0, rowsToPayments, toInput, useFmt, useSnack, type PaymentRow, Fab, SearchField, HeaderButton, SummaryStrip, ActionBar, Avatar, StatusChip,
} from '@/components/kit';
import { ConfirmDialog, EmptyState, ErrorBanner, Field, InfoCard, LoadingView, MoneyField, PrimaryButton, useErrorText } from '@/components/ui';
import { useBiz, useOperationId, useTxDivision } from '@/hooks/useBiz';
import { useLive } from '@/hooks/useLive';
import { getBusinessRepository } from '@/repositories';
import { type DocType, type PartyData, type PartyKind, type PartyRole, PARTY_KINDS, PARTY_ROLES, partyRoles } from '@/features/documents/types';
import { ACCOUNTS, accountByCode, type Division } from '@/features/accounting/ledger';
import { balances } from '@/features/workflows/balances';
import { archiveParty, emptyParty, saveParty, setRecordActive } from '@/features/workflows/catalog';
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
import { elevation, radius, space, useAppTheme } from '@/theme/theme';
import { FadeInItem, PressableScale } from '@/components/motion';
import { Meter } from '@/components/charts';

const kindIcon: Record<PartyKind, string> = { customer: 'account-outline', supplier: 'truck-outline', seller: 'account-arrow-right-outline', owner: 'handshake-outline' };
/** The control account that holds this kind of party's balance. */
/** A tab lists every party that has the matching role (one directory; a dealer can also be a customer). */
const roleOfKind: Record<PartyKind, PartyRole> = { customer: 'customer', supplier: 'dealer', seller: 'seller', owner: 'owner' };
const hasKind = (d: PartyData, k: PartyKind) => partyRoles(d).includes(roleOfKind[k]) || (k === 'supplier' && partyRoles(d).includes('repair_vendor'));
const accountOf = (k: PartyKind) => (k === 'customer' ? 'RECEIVABLES' : k === 'owner' ? 'OWNER_PAYABLE' : 'PAYABLES') as 'RECEIVABLES' | 'OWNER_PAYABLE' | 'PAYABLES';

/** Documents that make up a party's business with us (+), and what reduces it (−). */
const TRADE: Record<PartyKind, { plus: DocType[]; minus: DocType[] }> = {
  customer: { plus: ['sale'], minus: ['sale_return'] },
  supplier: { plus: ['purchase', 'refurbishment'], minus: ['purchase_return'] },
  seller: { plus: ['second_hand_purchase'], minus: [] },
  owner: { plus: [], minus: [] },
};
type PartyFilter = 'all' | 'due' | 'settled';

/**
 * Parties: customers / suppliers / sellers / consignment owners. Each party is its own card with
 * phone, total business (in the current furniture mode), paid, outstanding and status, plus Edit and
 * Delete (archive). Separate figure cards on top; search by name or phone; balance filters.
 */
export function PartiesScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const et = useErrorText();
  const op = useOperationId();
  const [snack, show] = useSnack();
  const params = useLocalSearchParams<{ kind?: PartyKind }>();
  const [kind, setKind] = useState<PartyKind>(params.kind ?? 'customer');
  // Sellers are people we buy second-hand items from: not part of the New furniture mode.
  const kinds = PARTY_KINDS.filter((k) => !(k === 'seller' && biz.division === 'NEW'));
  if (!kinds.includes(kind)) setKind('customer');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<PartyFilter>('all');
  const [remove, setRemove] = useState<{ id: string; name: string } | null>(null);
  const [err, setErr] = useState<AppError | null>(null);
  const { data } = useLive(async () => {
    const repo = await getBusinessRepository();
    const parties = (await repo.listRecords(biz.bid, 'party')).filter((p) => hasKind(p.data, kind));
    const bal = await balances.allParties(repo, biz.bid, accountOf(kind), biz.division);
    // Total business per party in the current furniture mode (cancelled documents left out).
    const trade = new Map<string, Paise>();
    const { plus, minus } = TRADE[kind];
    if (plus.length) {
      for (const d of await repo.listDocuments(biz.bid, { types: [...plus, ...minus], division: biz.division })) {
        if (d.voided || !d.partyId) continue;
        trade.set(d.partyId, (trade.get(d.partyId) ?? 0) + (minus.includes(d.docType) ? -1 : 1) * docTotal(d));
      }
    }
    return { parties, bal, trade };
  }, [biz.bid, kind, biz.division]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data?.parties ?? []).filter((p) => {
      const b = data?.bal.get(p.id) ?? 0;
      return p.active && (!s || `${p.data.name} ${p.data.phone}`.toLowerCase().includes(s))
        && (filter === 'all' || (filter === 'due' ? b !== 0 : b === 0));
    });
  }, [data, q, filter]);
  if (!biz.can('manage_customers') && !biz.can('manage_purchases') && !biz.can('view_financial_summary')) return <NoAccess />;
  const showBal = biz.can('view_financial_summary') || (kind === 'customer' && biz.can('receive_payments')) || ((kind === 'supplier' || kind === 'seller') && biz.can('manage_purchases'));
  const all = (data?.parties ?? []).filter((p) => p.active);
  const outstanding = sumBy(all, (p) => Math.max(0, data?.bal.get(p.id) ?? 0));
  const doRemove = async () => {
    const x = remove;
    setRemove(null);
    if (!x) return;
    setErr(null);
    const r = await archiveParty(await biz.ctx(), op.id, x.id);
    op.renew();
    if (r.ok) show(t('party_deleted', { arg1: x.name })); else setErr(r.error);
  };
  const owesLabel = kind === 'customer' ? t('label_to_receive') : t('label_to_pay');
  return (
    <Screen title={t('nav_parties')} back={false} scroll={false}
      fab={<Fab icon="account-plus-outline" label={t(`action_add_${kind}`)} onPress={() => router.push({ pathname: '/party-edit', params: { kind } })} />}>
      {!data ? <LoadingView /> : (
        <FlatList data={rows} keyExtractor={(p) => p.id} contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: 140, gap: space.sm }}
          ListHeaderComponent={
            <View style={{ gap: space.md, marginBottom: space.xs }}>
              <ChipTabs value={kind} onChange={(k) => { setKind(k); setFilter('all'); }} options={kinds.map((k) => ({ value: k, label: t(`party_${k}_plural`), icon: kindIcon[k] }))} />
              <SummaryStrip items={[
                { label: t(`parties_total_${kind}`), value: String(all.length), icon: kindIcon[kind] },
                ...(showBal ? [{ label: t(`parties_outstanding_${kind}`), value: f.money(outstanding), tone: outstanding ? (kind === 'customer' ? 'warning' as const : 'negative' as const) : undefined, icon: 'clock-outline' }] : []),
              ]} />
              <ErrorBanner message={et(err)} />
              <SearchField value={q} onChangeText={setQ} placeholder={t('search_parties')} />
              {showBal ? (
                <ChipTabs value={filter} onChange={setFilter} options={[
                  { value: 'all', label: t('filter_all') }, { value: 'due', label: t('filter_with_balance') }, { value: 'settled', label: t('filter_settled') },
                ]} />
              ) : null}
            </View>
          }
          ListEmptyComponent={<EmptyState title={q || filter !== 'all' ? t('empty_search') : t('empty_parties')} body={q || filter !== 'all' ? '' : t('empty_parties_body')} icon={kindIcon[kind]} />}
          renderItem={({ item: p, index }) => (
            <FadeInItem index={index} key={`${kind}-${p.id}`}>
              <PartyCard name={p.data.name} phone={p.data.phone || p.data.address}
                roles={partyRoles(p.data).length > 1 ? partyRoles(p.data).map((x) => t(`prole_${x}`)).join(' · ') : ''}
                trade={TRADE[kind].plus.length ? data.trade.get(p.id) ?? 0 : null} balance={showBal ? data.bal.get(p.id) ?? 0 : null}
                kind={kind} owesLabel={owesLabel}
                onPress={() => router.push({ pathname: '/party/[id]', params: { id: p.id } })}
                onEdit={() => router.push({ pathname: '/party-edit', params: { id: p.id } })}
                onDelete={() => setRemove({ id: p.id, name: p.data.name })} />
            </FadeInItem>
          )} />
      )}
      <ConfirmDialog visible={!!remove} destructive title={t('party_delete_title')} body={t('party_delete_body', { arg1: remove?.name ?? '' })}
        confirmText={t('action_delete')} onConfirm={doRemove} onDismiss={() => setRemove(null)} />
      {snack}
    </Screen>
  );
}

/** One party: initials, name, phone, business total · paid, outstanding (coloured) and status, edit / delete. */
function PartyCard({ name, phone, roles, trade, balance, kind, owesLabel, onPress, onEdit, onDelete }: {
  name: string; phone: string; roles: string; trade: Paise | null; balance: Paise | null; kind: PartyKind; owesLabel: string;
  onPress: () => void; onEdit: () => void; onDelete: () => void;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const f = useFmt();
  const b = balance ?? 0;
  const pending = Math.max(0, b);
  const paid = trade !== null ? Math.max(0, trade - pending) : null;
  const tone = b > 0 ? (kind === 'customer' ? theme.ext.warning : theme.colors.error) : b < 0 ? theme.ext.success : theme.ext.success;
  return (
    <PressableScale onPress={onPress} scaleTo={0.98} hapticOnPress={false}
      style={[styles.partyCard, { backgroundColor: theme.colors.surface, shadowColor: theme.ext.shadow, borderColor: theme.colors.outlineVariant, borderWidth: theme.dark ? StyleSheet.hairlineWidth : 0 }, elevation[1]]}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Avatar name={name} size={46} />
        <View style={{ flex: 1, minWidth: 0, marginLeft: space.md }}>
          <Text variant="titleMedium" numberOfLines={1} style={{ fontWeight: '800' }}>{name}</Text>
          {phone ? <Text variant="bodySmall" numberOfLines={1} style={{ color: theme.colors.onSurfaceVariant, marginTop: 1 }}>{phone}</Text> : null}
          {roles ? <Text variant="labelSmall" numberOfLines={1} style={{ color: theme.colors.onSurfaceVariant, marginTop: 1 }}>{roles}</Text> : null}
        </View>
        <IconButton icon="pencil-outline" size={20} onPress={onEdit} accessibilityLabel={t('action_edit')} style={{ margin: 0 }} />
        <IconButton icon="trash-can-outline" size={20} iconColor={theme.colors.error} onPress={onDelete} accessibilityLabel={t('action_delete')} style={{ margin: 0 }} />
      </View>
      {balance !== null ? (
        <View style={[styles.partyFigures, { borderTopColor: theme.colors.outlineVariant }]}>
          {trade !== null ? (
            <View style={{ flex: 1 }}>
              <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{t(kind === 'customer' ? 'party_total_sales' : 'party_total_purchases')}</Text>
              <Text variant="titleSmall" style={{ fontWeight: '800', fontVariant: ['tabular-nums'] }}>{f.money(Math.max(0, trade))}</Text>
            </View>
          ) : null}
          {paid !== null ? (
            <View style={{ flex: 1 }}>
              <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{t(kind === 'customer' ? 'label_received' : 'label_paid')}</Text>
              <Text variant="titleSmall" style={{ fontWeight: '800', fontVariant: ['tabular-nums'] }}>{f.money(paid)}</Text>
            </View>
          ) : null}
          <View style={{ flex: 1, alignItems: 'flex-end' }}>
            {/* Full column width, right-aligned (a content-sized label gets under-measured and cut). */}
            <Text variant="labelSmall" textBreakStrategy="simple" style={{ alignSelf: 'stretch', textAlign: 'right', color: theme.colors.onSurfaceVariant }}>{b < 0 ? t('label_advance_credit') : owesLabel}</Text>
            <Text variant="titleSmall" style={{ alignSelf: 'stretch', textAlign: 'right', fontWeight: '800', fontVariant: ['tabular-nums'], color: b ? tone : theme.colors.onSurface }}>{f.money(Math.abs(b))}</Text>
            <View style={{ marginTop: 4 }}>
              <StatusChip label={b > 0 ? t('party_status_due') : t('party_status_settled')} tone={b > 0 ? (kind === 'customer' ? 'warning' : 'negative') : 'positive'} />
            </View>
          </View>
        </View>
      ) : null}
    </PressableScale>
  );
}

export function PartyDetailScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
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
    const dueOf = (d: Division | null) => (p.data.kind === 'customer' ? balances.customerDue(repo, biz.bid, id, d)
      : p.data.kind === 'owner' ? balances.ownerDue(repo, biz.bid, id, null, d) : balances.supplierDue(repo, biz.bid, id, d));
    const div = biz.division;
    const [lines, docs, due, advance, split] = await Promise.all([
      repo.lines(biz.bid, { accounts, partyId: id, division: div }),
      repo.listDocuments(biz.bid, { partyId: id, division: div }),
      dueOf(div),
      p.data.kind === 'customer' ? balances.customerAdvance(repo, biz.bid, id, div) : Promise.resolve(0),
      // Balances are kept per division: show both side by side in the Combined view.
      div ? Promise.resolve(null) : Promise.all((['NEW', 'OLD'] as const).map(async (d) => ({
        d, due: await dueOf(d), advance: p.data.kind === 'customer' ? await balances.customerAdvance(repo, biz.bid, id, d) : 0,
      }))),
    ]);
    return { p, lines, docs: docs.filter((d) => d.docType !== 'void'), due, advance, split };
  }, [id, biz.bid, biz.division]);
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
  const balColor = data.due === 0 ? theme.colors.onSurface : kind === 'customer' ? (data.due > 0 ? theme.ext.success : theme.ext.warning) : theme.colors.error;
  const balLabel = kind === 'customer' ? (data.due >= 0 ? t('label_to_receive') : t('label_customer_credit')) : t('label_to_pay');
  const isPayee = (kind === 'supplier' || kind === 'seller' || partyRoles(p.data).includes('repair_vendor')) && kind !== 'customer';
  const actions = [
    kind === 'customer' && data.due > 0 && canPostEntry(biz.role, 'customer_receipt') ? { key: 'recv', icon: 'cash-plus', label: t('action_receive_short'), primary: true, onPress: () => router.push({ pathname: '/payment', params: { mode: 'receive', partyId: id } }) } : null,
    isPayee && data.due > 0 && canPostEntry(biz.role, 'supplier_payment') ? { key: 'pay', icon: 'cash-minus', label: t('action_pay'), primary: true, onPress: () => router.push({ pathname: '/payment', params: { mode: 'pay', partyId: id } }) } : null,
    kind === 'owner' && data.due > 0 && canPostEntry(biz.role, 'consignment_payout') ? { key: 'payout', icon: 'cash-minus', label: t('action_pay_owner'), primary: true, onPress: () => router.push({ pathname: '/payment', params: { mode: 'payout', partyId: id } }) } : null,
    kind === 'customer' && biz.can('manage_sales') ? { key: 'sale', icon: 'point-of-sale', label: t('action_new_sale'), onPress: () => router.push({ pathname: '/sale-new', params: { customerId: id } }) } : null,
    kind === 'customer' && canPostEntry(biz.role, 'customer_receipt') ? { key: 'adv', icon: 'cash-lock', label: t('label_advance'), onPress: () => router.push({ pathname: '/payment', params: { mode: 'advance', partyId: id } }) } : null,
    kind === 'customer' && (data.due < 0 || data.advance > 0) && canPostEntry(biz.role, 'refund') ? { key: 'ref', icon: 'cash-refund', label: t('action_refund'), onPress: () => router.push({ pathname: '/payment', params: { mode: 'refund', partyId: id } }) } : null,
    p.data.phone ? { key: 'call', icon: 'phone-outline', label: t('action_call'), onPress: () => Linking.openURL(`tel:${p.data.phone}`) } : null,
  ].filter((a): a is NonNullable<typeof a> => !!a).slice(0, 4);
  const totalIn = ledger.reduce((s2, l) => s2 + Math.max(0, l.delta), 0);
  const totalOut = ledger.reduce((s2, l) => s2 + Math.max(0, -l.delta), 0);
  return (
    <Screen title={p.data.name} subtitle={partyRoles(p.data).map((x) => t(`prole_${x}`)).join(' · ')}
      actions={<HeaderButton icon="pencil-outline" onPress={() => router.push({ pathname: '/party-edit', params: { id } })} label={t('action_edit')} />}>
      <ErrorBanner message={et(err)} />
      {!p.active ? <Banner icon="archive-outline" tone="warning" text={t('party_inactive_note')} /> : null}

      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Avatar name={p.data.name} size={56} />
          <View style={{ flex: 1, marginLeft: space.md }}>
            <Text variant="labelMedium" style={{ color: theme.colors.onSurfaceVariant }}>{balLabel}</Text>
            <Text variant="headlineMedium" style={{ fontWeight: '800', color: balColor, fontVariant: ['tabular-nums'] }}>{f.money(Math.abs(data.due))}</Text>
            {data.advance ? <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{t('label_advance_held')}: {f.money(data.advance)}</Text> : null}
          </View>
        </View>
        {p.data.creditLimitPaise && kind === 'customer' ? (
          <View style={{ marginTop: space.md }}>
            <View style={{ flexDirection: 'row' }}>
              <Text variant="bodySmall" style={{ flex: 1, color: theme.colors.onSurfaceVariant }}>{t('field_credit_limit')}</Text>
              <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{f.money(Math.max(0, data.due))} / {f.money(p.data.creditLimitPaise)}</Text>
            </View>
            <Meter style={{ marginTop: 6 }} height={6} value={Math.max(0, data.due)} max={p.data.creditLimitPaise}
              color={data.due > p.data.creditLimitPaise ? theme.colors.error : data.due > p.data.creditLimitPaise * 0.8 ? theme.ext.warning : theme.ext.success} />
          </View>
        ) : null}
        {data.split && data.split.some((x) => x.due || x.advance) ? (
          <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.md }}>
            {data.split.map((x) => (
              <View key={x.d} style={{ flex: 1, padding: space.md, borderRadius: radius.sm + 2, backgroundColor: theme.ext.division[x.d] + '12' }}>
                <Text variant="labelMedium" style={{ color: theme.ext.division[x.d], fontWeight: '700' }}>{t(`division_${x.d}`)}</Text>
                <Text variant="titleMedium" style={{ fontWeight: '800', fontVariant: ['tabular-nums'], marginTop: 2 }}>{f.money(Math.abs(x.due))}</Text>
                {x.advance ? <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{t('label_advance')} {f.money(x.advance)}</Text> : null}
              </View>
            ))}
          </View>
        ) : null}
      </Card>

      {/* Business with this party in the current furniture mode, as separate figure cards (the outstanding
          balance is the big figure in the card above). */}
      {fin && TRADE[kind].plus.length ? (() => {
        const trade = sumBy(data.docs.filter((d) => !d.voided && [...TRADE[kind].plus, ...TRADE[kind].minus].includes(d.docType)),
          (d) => (TRADE[kind].minus.includes(d.docType) ? -1 : 1) * docTotal(d));
        const pending = Math.max(0, data.due);
        return (
          <SummaryStrip items={[
            { label: t(kind === 'customer' ? 'party_total_sales' : 'party_total_purchases'), value: f.money(Math.max(0, trade)), icon: kind === 'customer' ? 'trending-up' : 'cart-outline' },
            { label: t(kind === 'customer' ? 'label_received' : 'label_paid'), value: f.money(Math.max(0, trade - pending)), tone: 'positive', icon: 'cash-check' },
          ]} />
        );
      })() : null}

      <ActionBar actions={actions} />

      {p.data.phone || p.data.address || p.data.gstin || p.data.notes ? (
        <Card title={t('label_contact')}>
          {p.data.phone ? <KV label={t('field_phone')} value={p.data.phone} /> : null}
          {p.data.address ? <KV label={t('field_address')} value={p.data.address} /> : null}
          {p.data.gstin ? <KV label={t('field_gstin')} value={p.data.gstin} /> : null}
          {p.data.notes ? <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginTop: space.xs }}>{p.data.notes}</Text> : null}
        </Card>
      ) : null}

      <ChipTabs value={tab} onChange={setTab} options={[{ value: 'ledger', label: t('party_ledger'), icon: 'book-open-variant' }, { value: 'documents', label: t('party_history'), icon: 'file-document-multiple-outline' }]} />
      {tab === 'ledger' ? (
        <Card flush title={t('party_statement')} right={fin || ledger.length ? (
          <View style={{ flexDirection: 'row', gap: space.xs }}>
            <HeaderButton icon="file-delimited-outline" onPress={() => shareCsv(`Statement-${p.data.name}`, [header, ...statementRows])} label={t('action_export_csv')} />
            <HeaderButton icon="file-pdf-box" onPress={exportPdf} label={t('action_export_pdf')} />
          </View>
        ) : undefined}>
          {ledger.length ? (
            <View style={{ flexDirection: 'row', paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.lg }}>
              <View><Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{kind === 'customer' ? t('label_debit') : t('label_credit')}</Text>
                <Text variant="titleSmall" style={{ fontWeight: '800', fontVariant: ['tabular-nums'] }}>{f.money(totalIn)}</Text></View>
              <View><Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{kind === 'customer' ? t('label_credit') : t('label_debit')}</Text>
                <Text variant="titleSmall" style={{ fontWeight: '800', fontVariant: ['tabular-nums'] }}>{f.money(totalOut)}</Text></View>
            </View>
          ) : null}
          {ledger.length === 0 ? <EmptyState title={t('ledger_empty')} body="" icon="book-outline" /> : [...ledger].reverse().map((l, i) => (
            <StatementRow key={`${l.entryId}-${l.lineNo}`} first={i === 0}
              day={f.day(l.entryEpochDay)} title={`${t(`entry_${l.entryType}`)}${l.isAdvance ? ` · ${t('label_advance')}` : ''}`} note={l.narration}
              amount={`${l.delta > 0 ? '+' : '−'}${f.money(Math.abs(l.delta))}`} up={l.delta > 0} balance={f.money(l.balance)} strike={!!l.reversed}
              division={!biz.division ? ((l.divisionId as Division | null) ?? null) : undefined}
              onPress={fin ? () => router.push({ pathname: '/entry/[id]', params: { id: l.entryId } }) : undefined} />
          ))}
        </Card>
      ) : (
        <ListCard items={data.docs} keyOf={(d) => d.id} empty={<EmptyState title={t('history_empty')} body="" icon="history" />}
          render={(d) => (
            <ListRow icon={docIconOf(d.docType)} title={`${t(`doc_${d.docType}`)} ${d.number ?? ''}`} subtitle={f.day(d.date)} right={f.money(docTotal(d))} strike={d.voided}
              onPress={() => router.push({ pathname: '/document/[id]', params: { id: d.id } })} below={!biz.division ? <DivisionChip division={d.division} /> : undefined} />
          )} />
      )}
      <Button mode="text" icon={p.active ? 'archive-outline' : 'archive-arrow-up-outline'} textColor={p.active ? theme.colors.error : theme.colors.primary}
        onPress={() => setConfirm(true)}>{p.active ? t('action_deactivate') : t('action_activate')}</Button>
      <ConfirmDialog visible={confirm} title={p.active ? t('action_deactivate') : t('action_activate')} body={t('deactivate_party_body')} onConfirm={toggle} onDismiss={() => setConfirm(false)} destructive={p.active} />
    </Screen>
  );
}

/** One line of an account statement: date column, particulars, signed amount and running balance. */
function StatementRow({ day, title, note, amount, up, balance, strike, division, first, onPress }: {
  day: string; title: string; note: string; amount: string; up: boolean; balance: string; strike: boolean; division?: Division | null; first: boolean; onPress?: () => void;
}) {
  const theme = useAppTheme();
  const body = (
    <View style={{ flexDirection: 'row', paddingHorizontal: space.lg, paddingVertical: space.md, borderTopWidth: first ? 0 : StyleSheet.hairlineWidth, borderTopColor: theme.colors.outlineVariant }}>
      <View style={{ width: 58 }}>
        <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant, fontWeight: '600' }}>{day}</Text>
      </View>
      <View style={{ flex: 1, paddingRight: space.sm }}>
        <Text variant="titleSmall" numberOfLines={1} style={{ textDecorationLine: strike ? 'line-through' : 'none' }}>{title}</Text>
        {note ? <Text variant="bodySmall" numberOfLines={1} style={{ color: theme.colors.onSurfaceVariant }}>{note}</Text> : null}
        {division !== undefined ? <View style={{ marginTop: 4 }}><DivisionChip division={division} /></View> : null}
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text variant="titleSmall" style={{ fontWeight: '800', fontVariant: ['tabular-nums'], color: up ? theme.ext.success : theme.colors.error, textDecorationLine: strike ? 'line-through' : 'none' }}>{amount}</Text>
        <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant, fontVariant: ['tabular-nums'], marginTop: 2 }}>{balance}</Text>
      </View>
    </View>
  );
  return onPress ? <TouchableRipple onPress={onPress} rippleColor={theme.colors.primary + '14'}>{body}</TouchableRipple> : body;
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
      <Text variant="labelLarge">{t('field_party_roles')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
        {PARTY_ROLES.map((x) => {
          const roles = partyRoles(form);
          const on = roles.includes(x);
          // Roles are only ever added: a role with history can never be taken away by mistake.
          const locked = on && !!data?.p && partyRoles(data.p.data).includes(x);
          return (
            <Chip key={x} selected={on} showSelectedCheck disabled={locked}
              onPress={() => set({ roles: on ? roles.filter((y) => y !== x) : [...roles, x] })}>{t(`prole_${x}`)}</Chip>
          );
        })}
      </View>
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
  const theme = useAppTheme();
  const tx = useTxDivision();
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
    const parties = (await repo.listRecords(biz.bid, 'party', { activeOnly: true })).filter((p) => (mode === 'pay'
      ? hasKind(p.data, 'supplier') || hasKind(p.data, 'seller') : hasKind(p.data, partyKind)));
    const party = partyId ? await repo.getRecord<'party'>(partyId) : null;
    const doc = params.docId ? await repo.getDocument(params.docId) : null;
    // A payment against a bill/invoice belongs to that document's division; otherwise the user picks one.
    // Balances (and so the most that can be paid) are always per division.
    const div = doc?.division ?? tx.division;
    let available = 0;
    if (party && div) {
      if (mode === 'receive') available = await balances.customerDue(repo, biz.bid, party.id, div);
      else if (mode === 'pay') available = await balances.supplierDue(repo, biz.bid, party.id, div);
      else if (mode === 'payout') available = await balances.ownerDue(repo, biz.bid, party.id, doc?.docType === 'consignment_intake' ? doc.id : null, div);
      else if (mode === 'refund') available = from === 'advance' ? await balances.customerAdvance(repo, biz.bid, party.id, div) : Math.max(0, -(await balances.customerDue(repo, biz.bid, party.id, div)));
    }
    return { parties, party, available, doc, div };
  }, [biz.bid, partyId, mode, from, params.docId, tx.division]);
  if (!canPostEntry(biz.role, modeEntry[mode])) return <NoAccess />;
  if (!data) return <LoadingView />;
  const payments = rowsToPayments(rows);
  const amount = payments ? sumBy(payments, (p) => p.amount) : 0;
  const capped = mode !== 'advance';
  const ok = !!data.div && !!data.party && !!payments && amount > 0 && (!capped || amount <= data.available);
  const title = t(`payment_title_${mode}`);
  const save = async () => {
    if (!ok || saving || !payments || !data.party) return;
    setSaving(true);
    setErr(null);
    const ctx = await biz.ctx(data.div);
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
      <DivisionPicker {...tx.picker} value={data.div ?? null} locked={!!data.doc?.division} />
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
      {capped && amount > data.available ? <Text style={{ color: theme.colors.error }}>{t('error_exceeds_due')}</Text> : null}
      <DateField label={t('field_date')} value={date} onChange={setDate} />
      {mode !== 'advance' ? <Field label={t('field_notes')} value={note} onChangeText={setNote} /> : null}
      <PickerDialog visible={pick} title={t(`party_${partyKind}`)} onDismiss={() => setPick(false)}
        items={data.parties.map((p) => ({ key: p.id, title: p.data.name, subtitle: p.data.phone }))} onPick={(k) => { setPartyId(k); setPick(false); }} />
      {snack}
    </Screen>
  );
}

const styles = StyleSheet.create({
  partyCard: { borderRadius: radius.lg, paddingLeft: space.md, paddingRight: space.xs, paddingVertical: space.md },
  partyFigures: { flexDirection: 'row', gap: space.sm, marginTop: space.md, paddingTop: space.md, paddingRight: space.sm, borderTopWidth: StyleSheet.hairlineWidth },
});
