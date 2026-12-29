import { useLocalName } from '@/localization/dynamic';
import React, { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Button, Dialog, Icon, IconButton, Portal, Text } from 'react-native-paper';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  Banner, Card, ChipTabs, DateField, DivisionChip, DivisionPicker, KV, ListCard, ListRow, MethodChips, NoAccess, PaymentsEditor, PickerDialog, RangeFilter, Screen, SelectField, StatusChip, money0, rangeOf, rowsToPayments, useFmt, useSnack, type PaymentRow, type RangePreset, DEFAULT_RANGE_PRESET, Fab, HeaderButton,
} from '@/components/kit';
import { EmptyState, ErrorBanner, Field, LoadingView, MoneyField, PrimaryButton, useErrorText } from '@/components/ui';
import { useBiz, useOperationId, useTxDivision } from '@/hooks/useBiz';
import { useLive } from '@/hooks/useLive';
import { getBusinessRepository, getLedgerRepository } from '@/repositories';
import { ACCOUNTS, MONEY_ACCOUNTS, PAYMENT_METHODS, type AccountKey, type Division, type PaymentMethod } from '@/features/accounting/ledger';
import { balanceSheet, profitAndLoss, trialBalance } from '@/features/accounting/calculator';
import { EXPENSE_CATEGORIES } from '@/features/documents/types';
import { ownerFunds, recordExpense, recordSharedExpense, transferMoney } from '@/features/workflows/money';
import { AllocationError, allocateShared, type AllocationMode } from '@/features/accounting/postingRules';
import { saveExpenseCategory } from '@/features/workflows/catalog';
import { reverseEntry } from '@/features/workflows/documents';
import { pickPhoto, printHtml, shareCsv, sharePdf } from '@/services/files';
import { receiptHtml, reportHtml } from '@/features/print/templates';
import { AppError } from '@/types/models';
import { todayEpochDay } from '@/utils/dates';
import { csvMoney } from '@/utils/csv';
import { add, runningTotals, sub, sumBy, type Paise } from '@/utils/money';
import { radius, space, useAppTheme } from '@/theme/theme';
import { CountUp, PressableScale } from '@/components/motion';
import { DonutChart, SplitMeter } from '@/components/charts';
import { formatCompact } from '@/utils/money';

/** Translated name of an expense category code (built-in) or the business's own name for it. */
export function useCategoryName() {
  const { t } = useTranslation();
  const ln = useLocalName();
  const biz = useBiz();
  const { data } = useLive(async () => (await getBusinessRepository()).listRecords(biz.bid, 'expense_category'), [biz.bid]);
  return (code: string | null) => {
    if (!code) return t('expcat_misc');
    if ((EXPENSE_CATEGORIES as readonly string[]).includes(code)) return t(`expcat_${code}`);
    const own = data?.find((c) => c.data.code === code)?.data.name;
    return own ? ln(own) : code;
  };
}
export const accountLabel = (k: AccountKey) => `account_${k}` as const;

export function ExpensesScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const f = useFmt();
  const biz = useBiz();
  const cat = useCategoryName();
  const [preset, setPreset] = useState<RangePreset>(DEFAULT_RANGE_PRESET);
  const [range, setRange] = useState(rangeOf(DEFAULT_RANGE_PRESET));
  const { data } = useLive(async () => (await getBusinessRepository()).lines(biz.bid, { accounts: [ACCOUNTS.OPERATING_EXPENSES.code], range, division: biz.division }), [biz.bid, range, biz.division]);
  if (!biz.can('manage_expenses')) return <NoAccess />;
  const rows = (data ?? []).filter((l) => l.entryType === 'expense').reverse();
  const net = sumBy(data ?? [], (l) => sub(l.debitPaise, l.creditPaise));
  const byCat = new Map<string, Paise>();
  for (const l of data ?? []) byCat.set(l.tag ?? 'misc', add(byCat.get(l.tag ?? 'misc') ?? 0, sub(l.debitPaise, l.creditPaise)));
  const cats = [...byCat.entries()].filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]);
  return (
    <Screen title={t('expenses_title')}
      actions={<HeaderButton icon="chart-pie" onPress={() => router.push({ pathname: '/report', params: { type: 'expenses' } })} label={t('report_expenses')} />}
      fab={<Fab icon="plus" label={t('action_add_expense')} onPress={() => router.push('/expense-new')} />}>
      <RangeFilter preset={preset} range={range} onChange={(p, r) => { setPreset(p); setRange(r); }} />
      {net ? (
        <Card title={t('label_total_expenses')}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <DonutChart size={120} thickness={14} description={t('label_total_expenses')}
              slices={cats.slice(0, 5).map(([k, v], i) => ({ key: k, label: cat(k), value: Math.max(0, v), color: theme.ext.chart[i % theme.ext.chart.length] }))}
              center={<View style={{ alignItems: 'center' }}><Text variant="titleSmall" style={{ fontWeight: '800' }}>{formatCompact(net)}</Text><Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{t('label_total')}</Text></View>} />
            <View style={{ flex: 1, marginLeft: space.lg, gap: space.sm }}>
              {cats.slice(0, 5).map(([k, v], i) => (
                <View key={k} style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <View style={{ width: 8, height: 8, borderRadius: 3, backgroundColor: theme.ext.chart[i % theme.ext.chart.length], marginRight: 8 }} />
                  <Text variant="bodySmall" numberOfLines={1} style={{ flex: 1 }}>{cat(k)}</Text>
                  <Text variant="labelLarge" style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}>{formatCompact(v)}</Text>
                </View>
              ))}
            </View>
          </View>
        </Card>
      ) : null}
      <ListCard items={rows} keyOf={(l) => `${l.entryId}-${l.lineNo}`} empty={<EmptyState title={t('empty_expenses')} body={t('empty_expenses_body')} icon="wallet-outline" />}
        render={(l) => (
          <ListRow icon="cash-minus" iconTone="negative" title={cat(l.tag)} subtitle={`${f.day(l.entryEpochDay)}${l.narration ? ` · ${l.narration}` : ''}`} right={f.money(l.debitPaise)} strike={!!l.reversed}
            onPress={() => router.push({ pathname: '/entry/[id]', params: { id: l.entryId } })}
            below={!biz.division ? <DivisionChip division={(l.divisionId as Division | null) ?? null} /> : undefined} />
        )} />
    </Screen>
  );
}

export function ExpenseNewScreen() {
  const ln = useLocalName();
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const et = useErrorText();
  const theme = useAppTheme();
  const op = useOperationId();
  const cat = useCategoryName();
  const tx = useTxDivision();
  /** NEW / OLD = that division's own expense; SHARED = one bill split between both (recorded once). */
  const [scope, setScope] = useState<Division | 'SHARED' | null>(null);
  const [mode, setMode] = useState<AllocationMode>('equal');
  const [split, setSplit] = useState({ NEW: '50', OLD: '50' });
  const [code, setCode] = useState<string>('rent');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [payee, setPayee] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(todayEpochDay());
  const [receipt, setReceipt] = useState<string | null>(null);
  const [pick, setPick] = useState(false);
  const [err, setErr] = useState<AppError | null>(null);
  const [saving, setSaving] = useState(false);
  const { data } = useLive(async () => (await getBusinessRepository()).listRecords(biz.bid, 'expense_category', { activeOnly: true }), [biz.bid]);
  if (!biz.can('manage_expenses')) return <NoAccess />;
  const amt = money0(amount);
  const where = scope ?? tx.division;
  const shared = where === 'SHARED';
  const splitValue = mode === 'percent' ? { NEW: Math.round(Number(split.NEW) * 100), OLD: Math.round(Number(split.OLD) * 100) }
    : mode === 'fixed' ? { NEW: money0(split.NEW) ?? -1, OLD: money0(split.OLD) ?? -1 } : undefined;
  let allocation: Record<Division, Paise> | null = null;
  let allocError = false;
  if (shared && amt) {
    try { allocation = allocateShared(amt, mode, splitValue); } catch (e) { if (e instanceof AllocationError) allocError = true; else throw e; }
  }
  const valid = !!amt && !!where && (!shared || !!allocation);
  const save = async () => {
    if (!valid || !amt || !where || saving) return;
    setSaving(true);
    const base = { opId: op.id, date, categoryCode: code, amountPaise: amt, method, payee, note };
    const r = where === 'SHARED'
      ? await recordSharedExpense(await biz.ctx(null), { ...base, mode, value: splitValue })
      : await recordExpense(await biz.ctx(where), base);
    if (r.ok && receipt) await (await getBusinessRepository()).addFile(biz.bid, 'entry', r.value.id, receipt);
    setSaving(false);
    if (r.ok) router.back(); else { op.renew(); setErr(r.error); }
  };
  const cats = [...EXPENSE_CATEGORIES.map((c) => ({ key: c, title: t(`expcat_${c}`) })), ...(data ?? []).map((c) => ({ key: c.data.code, title: ln(c.data.name), search: c.data.name }))];
  return (
    <Screen title={t('action_add_expense')} footer={<PrimaryButton onPress={save} loading={saving} disabled={!valid}>{t('action_save')}</PrimaryButton>}>
      {biz.both ? (
        <Card title={where ? t('division_saving_to') : t('division_choose')}>
          <ChipTabs value={where ?? ''} onChange={(v) => setScope(v as Division | 'SHARED')}
            options={[...tx.allowed.map((d) => ({ value: d, label: t(`division_${d}`) })), { value: 'SHARED', label: t('division_SHARED'), icon: 'call-split' }]} />
          {shared ? (
            <>
              <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginTop: space.xs }}>{t('shared_expense_note')}</Text>
              <ChipTabs value={mode} onChange={setMode} options={[
                { value: 'equal', label: t('alloc_equal') }, { value: 'percent', label: t('alloc_percent') }, { value: 'fixed', label: t('alloc_fixed') },
              ]} />
              {mode !== 'equal' ? (
                <View style={{ flexDirection: 'row', gap: space.sm }}>
                  {(['NEW', 'OLD'] as const).map((d) => mode === 'percent'
                    ? <Field key={d} style={{ flex: 1 }} label={`${t(`division_${d}`)} %`} value={split[d]} keyboardType="decimal-pad" onChangeText={(v) => setSplit({ ...split, [d]: v })} />
                    : <MoneyField key={d} style={{ flex: 1 }} label={t(`division_${d}`)} value={split[d]} onChangeText={(v) => setSplit({ ...split, [d]: v })} />)}
                </View>
              ) : null}
              {allocation ? (
                <>
                  <KV label={t('division_NEW')} value={f.money(allocation.NEW)} />
                  <KV label={t('division_OLD')} value={f.money(allocation.OLD)} />
                </>
              ) : allocError ? <Text variant="bodySmall" style={{ color: theme.colors.error }}>{t(mode === 'percent' ? 'alloc_percent_error' : 'alloc_fixed_error')}</Text> : null}
            </>
          ) : null}
        </Card>
      ) : <DivisionPicker {...tx.picker} locked />}
      <ErrorBanner message={et(err)} />
      <SelectField label={t('field_category')} value={cat(code)} onPress={() => setPick(true)} />
      <MoneyField label={t('field_amount')} value={amount} onChangeText={setAmount} errorText={amount && amt === null ? t('error_invalid_amount') : undefined} />
      <Text variant="labelLarge">{t('field_paid_from')}</Text>
      <MethodChips value={method} onChange={setMethod} />
      <Field label={t('field_payee')} value={payee} onChangeText={setPayee} />
      <Field label={t('field_notes')} value={note} onChangeText={setNote} multiline />
      <DateField label={t('field_date')} value={date} onChange={setDate} />
      <Card title={t('field_receipt')} right={<View style={{ flexDirection: 'row' }}>
        <IconButton icon="camera-outline" onPress={async () => setReceipt((await pickPhoto('camera')) ?? receipt)} accessibilityLabel={t('action_take_photo')} />
        <IconButton icon="image-plus" onPress={async () => setReceipt((await pickPhoto('library')) ?? receipt)} accessibilityLabel={t('action_add_photo')} />
      </View>}>
        {receipt ? <Image source={{ uri: receipt }} style={{ width: 140, height: 140, borderRadius: 12 }} /> : <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{t('receipt_local_note')}</Text>}
      </Card>
      <Banner icon="information-outline" text={t('expense_note')} />
      <PickerDialog visible={pick} title={t('field_category')} items={cats} onDismiss={() => setPick(false)} onPick={(k) => { setCode(k); setPick(false); }}
        onCreate={async (q) => {
          setPick(false);
          if (!q.trim()) return;
          const r = await saveExpenseCategory(await biz.ctx(), `ec-${op.id}-${q}`, q);
          if (r.ok) setCode(r.value); else setErr(r.error);
        }} createLabel={t('action_add_category')} />
    </Screen>
  );
}

/** Transfer between Cash/Bank/UPI, owner's capital in, drawings out. */
export function MoneyScreen() {
  const { t } = useTranslation();
  const biz = useBiz();
  const et = useErrorText();
  const params = useLocalSearchParams<{ mode?: 'transfer' | 'capital' | 'drawings' }>();
  const op = useOperationId();
  const [mode, setMode] = useState(params.mode ?? 'transfer');
  const [from, setFrom] = useState<PaymentMethod>('cash');
  const [to, setTo] = useState<PaymentMethod>('bank');
  const [amount, setAmount] = useState('');
  const [rows, setRows] = useState<PaymentRow[]>([{ method: 'cash', amount: '' }]);
  const [note, setNote] = useState('');
  const [date, setDate] = useState(todayEpochDay());
  const [err, setErr] = useState<AppError | null>(null);
  const [saving, setSaving] = useState(false);
  const [snack, show] = useSnack();
  if (!biz.can('manage_accounting') || !biz.both) return <NoAccess />;
  const save = async () => {
    if (saving) return;
    setSaving(true);
    setErr(null);
    // Transfers, capital and drawings move the business's pooled money (SHARED, not a division).
    const ctx = await biz.ctx(null);
    const r = mode === 'transfer'
      ? await transferMoney(ctx, { opId: op.id, date, from, to, amountPaise: money0(amount) ?? -1, note })
      : await ownerFunds(ctx, { opId: op.id, date, kind: mode, payments: rowsToPayments(rows) ?? [], note });
    setSaving(false);
    op.renew();
    if (r.ok) { show(t('saved')); setAmount(''); setRows([{ method: 'cash', amount: '' }]); setNote(''); } else setErr(r.error);
  };
  return (
    <Screen title={t('money_title')} footer={<PrimaryButton onPress={save} loading={saving}>{t('action_save')}</PrimaryButton>}>
      <ChipTabs value={mode} onChange={setMode} options={[
        { value: 'transfer', label: t('money_transfer'), icon: 'bank-transfer' }, { value: 'capital', label: t('money_capital'), icon: 'bank-plus' },
        { value: 'drawings', label: t('money_drawings'), icon: 'bank-minus' },
      ]} />
      <Banner icon="information-outline" text={t(`money_${mode}_note`)} />
      <DivisionChip division="SHARED" />
      <ErrorBanner message={et(err)} />
      {mode === 'transfer' ? (
        <>
          <Text variant="labelLarge">{t('field_from')}</Text>
          <MethodChips value={from} onChange={setFrom} methods={PAYMENT_METHODS} />
          <Text variant="labelLarge">{t('field_to')}</Text>
          <MethodChips value={to} onChange={setTo} methods={PAYMENT_METHODS} />
          <MoneyField label={t('field_amount')} value={amount} onChangeText={setAmount} />
        </>
      ) : <PaymentsEditor rows={rows} onChange={setRows} />}
      <DateField label={t('field_date')} value={date} onChange={setDate} />
      <Field label={t('field_notes')} value={note} onChangeText={setNote} />
      {snack}
    </Screen>
  );
}

export function AccountingScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const f = useFmt();
  const biz = useBiz();
  const { data } = useLive(async () => (await getLedgerRepository()).nets(biz.bid, null, todayEpochDay(), null, biz.division), [biz.bid, biz.division]);
  if (!biz.can('manage_accounting') && !biz.can('view_financial_summary')) return <NoAccess />;
  const tb = data ? trialBalance(data) : null;
  const money = (k: AccountKey) => (data ?? []).filter((n) => n.account === k).reduce((s, n) => s + n.net, 0);
  const books = MONEY_ACCOUNTS.map((k, i) => ({ k, v: money(k), icon: k === 'CASH' ? 'cash' : k === 'BANK' ? 'bank-outline' : 'cellphone',
    color: [theme.ext.success, theme.ext.chart[0], theme.ext.chart[4]][i % 3] }));
  const total = books.reduce((n, b) => n + b.v, 0);
  const links = [
    { icon: 'book-open-page-variant-outline', title: t('daybook_title'), sub: t('daybook_sub'), path: '/daybook', tone: 'info' as const },
    { icon: 'chart-line', title: t('pnl_title'), sub: t('pnl_sub'), path: '/profit-loss', tone: 'positive' as const },
    { icon: 'scale-balance', title: t('trial_balance_title'), sub: t('trial_balance_sub'), path: '/trial-balance', tone: 'accent' as const },
    { icon: 'file-table-outline', title: t('balance_sheet_title'), sub: t('balance_sheet_sub'), path: '/balance-sheet', tone: 'neutral' as const },
    ...(biz.both ? [{ icon: 'bank-transfer', title: t('money_title'), sub: t('money_menu_sub'), path: '/money', tone: 'warning' as const }] : []),
    { icon: 'wallet-outline', title: t('expenses_title'), sub: t('more_expenses_sub'), path: '/expenses', tone: 'negative' as const },
  ];
  return (
    <Screen title={t('accounting_title')}>
      <Card>
        <Text variant="labelMedium" style={{ color: theme.colors.onSurfaceVariant }}>{t('metric_total_money')}</Text>
        <CountUp value={total} format={f.money} variant="headlineMedium" style={{ fontWeight: '800', color: total < 0 ? theme.colors.error : theme.colors.onSurface }} />
        <View style={{ marginTop: space.md }}>
          <SplitMeter height={10} parts={books.map((b) => ({ key: b.k, value: Math.max(0, b.v), color: b.color }))} />
        </View>
        <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.md }}>
          {books.map((b) => (
            <PressableScale key={b.k} onPress={() => router.push({ pathname: '/account-book', params: { account: b.k } })} scaleTo={0.96}
              style={{ flex: 1, padding: space.md, borderRadius: radius.sm + 2, backgroundColor: b.color + '12' }}>
              <Icon source={b.icon} size={18} color={b.color} />
              <Text variant="labelMedium" style={{ color: theme.colors.onSurfaceVariant, marginTop: space.xs }}>{t(`book_${b.k}`)}</Text>
              <Text variant="titleSmall" numberOfLines={1} adjustsFontSizeToFit style={{ fontWeight: '800', fontVariant: ['tabular-nums'], color: b.v < 0 ? theme.colors.error : theme.colors.onSurface }}>{f.money(b.v)}</Text>
            </PressableScale>
          ))}
        </View>
      </Card>
      {tb ? <Banner icon={tb.balanced ? 'scale-balance' : 'alert'} tone={tb.balanced ? 'success' : 'warning'} text={tb.balanced ? t('books_balanced', { arg1: f.money(tb.totalDebit) }) : t('books_unbalanced')} /> : null}
      <Card flush>
        {links.map((l, i) => (
          <View key={l.path}>
            {i > 0 ? <View style={{ height: StyleSheet.hairlineWidth, marginLeft: 68, backgroundColor: theme.colors.outlineVariant }} /> : null}
            <ListRow icon={l.icon} iconTone={l.tone} title={l.title} subtitle={l.sub} onPress={() => router.push(l.path as never)} />
          </View>
        ))}
      </Card>
    </Screen>
  );
}

/** All journal entries by day (daybook) with type filter. */
export function DaybookScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const [preset, setPreset] = useState<RangePreset>('today');
  const [range, setRange] = useState(rangeOf('today'));
  const { data } = useLive(async () => (await getBusinessRepository()).entries(biz.bid, range, null, biz.can('view_financial_summary') ? null : biz.uid, biz.division), [biz.bid, range, biz.division]);
  const rows = data ?? [];
  const exportCsv = () => shareCsv('Daybook', [[t('field_date'), t('label_type'), t('field_notes'), t('field_amount'), t('label_status')],
    ...rows.map((e) => [f.day(e.entryEpochDay), t(`entry_${e.type}`), e.narration, csvMoney(e.amountPaise), e.reversed ? t('status_reversed') : ''])]);
  return (
    <Screen title={t('daybook_title')} actions={<HeaderButton icon="file-delimited-outline" onPress={exportCsv} label={t('action_export_csv')} />}>
      <RangeFilter preset={preset} range={range} onChange={(p, r) => { setPreset(p); setRange(r); }} />
      <ListCard items={rows} keyOf={(e) => e.id} empty={<EmptyState title={t('daybook_empty')} body="" icon="book-open-outline" />}
        render={(e) => (
          <ListRow title={t(`entry_${e.type}`)} subtitle={`${f.day(e.entryEpochDay)}${e.narration ? ` · ${e.narration}` : ''}`} right={f.money(e.amountPaise)}
            strike={!!e.reversed} rightSub={e.reversed ? t('status_reversed') : undefined} onPress={() => router.push({ pathname: '/entry/[id]', params: { id: e.id } })}
            below={!biz.division ? <DivisionChip division={(e.divisionId as Division | null) ?? null} /> : undefined} />
        )} />
    </Screen>
  );
}

/** Cashbook / bankbook / UPI book with opening balance and running balance. */
export function AccountBookScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const { account } = useLocalSearchParams<{ account: AccountKey }>();
  const [preset, setPreset] = useState<RangePreset>(DEFAULT_RANGE_PRESET);
  const [range, setRange] = useState(rangeOf(DEFAULT_RANGE_PRESET));
  const { data } = useLive(async () => {
    const repo = await getBusinessRepository();
    const code = ACCOUNTS[account].code;
    const [before, lines] = await Promise.all([
      repo.accountTotals(biz.bid, range.start - 1, null, biz.division),
      repo.lines(biz.bid, { accounts: [code], range, division: biz.division }),
    ]);
    const o = before.find((r) => r.accountCode === code);
    return { opening: o ? o.debitPaise - o.creditPaise : 0, lines };
  }, [biz.bid, account, range, biz.division]);
  if (!biz.can('view_financial_summary')) return <NoAccess />;
  const lines = data?.lines ?? [];
  const balancesAfter = runningTotals(data?.opening ?? 0, lines.map((l) => sub(l.debitPaise, l.creditPaise)));
  const rows = lines.map((l, i) => ({ ...l, balance: balancesAfter[i] }));
  const run = balancesAfter.at(-1) ?? data?.opening ?? 0;
  const inflow = sumBy(rows, (r) => r.debitPaise), outflow = sumBy(rows, (r) => r.creditPaise);
  const header = [t('field_date'), t('label_type'), t('field_notes'), t('label_in'), t('label_out'), t('label_balance')];
  const body = rows.map((r) => [f.day(r.entryEpochDay), t(`entry_${r.entryType}`), r.narration, r.debitPaise ? csvMoney(r.debitPaise) : '', r.creditPaise ? csvMoney(r.creditPaise) : '', csvMoney(r.balance)]);
  return (
    <Screen title={t(`book_${account}`)} actions={<>
      <HeaderButton icon="file-delimited-outline" onPress={() => shareCsv(t(`book_${account}`), [header, ...body])} label={t('action_export_csv')} />
      <HeaderButton icon="file-pdf-box" onPress={() => sharePdf(t(`book_${account}`), reportHtml(biz.business, t(`book_${account}`), `${f.day(range.start)} – ${f.day(range.end)}`, header.map((label, i) => ({ label, right: i >= 3 })), body, null, t))} label={t('action_export_pdf')} />
    </>}>
      <RangeFilter preset={preset} range={range} onChange={(p, r) => { setPreset(p); setRange(r); }} />
      <Card>
        <KV label={t('label_opening_balance')} value={f.money(data?.opening ?? 0)} />
        <KV label={t('label_in')} value={f.money(inflow)} tone="positive" />
        <KV label={t('label_out')} value={f.money(outflow)} tone="negative" />
        <KV label={t('label_closing_balance')} value={f.money(run)} bold />
      </Card>
      <ListCard items={[...rows].reverse()} keyOf={(l) => `${l.entryId}-${l.lineNo}`} empty={<EmptyState title={t('book_empty')} body="" icon="cash" />}
        render={(l) => (
          <ListRow title={t(`entry_${l.entryType}`)} subtitle={`${f.day(l.entryEpochDay)}${l.tag === 'card' ? ` · ${t('method_card')}` : ''}${l.narration ? ` · ${l.narration}` : ''}`}
            right={l.debitPaise ? `+${f.money(l.debitPaise)}` : `−${f.money(l.creditPaise)}`} tone={l.debitPaise ? 'positive' : 'negative'} rightSub={f.money(l.balance)}
            strike={!!l.reversed} onPress={() => router.push({ pathname: '/entry/[id]', params: { id: l.entryId } })} />
        )} />
    </Screen>
  );
}

export function TrialBalanceScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const [day, setDay] = useState(todayEpochDay());
  const { data } = useLive(async () => trialBalance(await (await getLedgerRepository()).nets(biz.bid, null, day, null, biz.division)), [biz.bid, day, biz.division]);
  if (!biz.can('view_financial_summary')) return <NoAccess />;
  const rows = (data?.rows ?? []).map((r) => [t(accountLabel(r.account)), r.debit ? csvMoney(r.debit) : '', r.credit ? csvMoney(r.credit) : '']);
  const cols = [{ label: t('label_account') }, { label: t('label_debit'), right: true }, { label: t('label_credit'), right: true }];
  return (
    <Screen title={t('trial_balance_title')} actions={data ? <HeaderButton icon="file-pdf-box" label={t('action_export_pdf')}
      onPress={() => sharePdf('Trial-balance', reportHtml(biz.business, t('trial_balance_title'), t('label_as_of', { arg1: f.day(day) }), cols, rows, ['', csvMoney(data.totalDebit), csvMoney(data.totalCredit)], t))} /> : null}>
      <DateField label={t('label_as_of_date')} value={day} onChange={setDay} />
      {data ? (
        <Card>
          <View style={{ flexDirection: 'row' }}>
            <Text variant="labelLarge" style={{ flex: 2 }}>{t('label_account')}</Text>
            <Text variant="labelLarge" style={{ flex: 1, textAlign: 'right' }}>{t('label_debit')}</Text>
            <Text variant="labelLarge" style={{ flex: 1, textAlign: 'right' }}>{t('label_credit')}</Text>
          </View>
          {data.rows.map((r) => (
            <View key={r.account} style={{ flexDirection: 'row', paddingVertical: 4 }}>
              <Text style={{ flex: 2 }}>{t(accountLabel(r.account))}</Text>
              <Text style={{ flex: 1, textAlign: 'right' }}>{r.debit ? f.money(r.debit) : ''}</Text>
              <Text style={{ flex: 1, textAlign: 'right' }}>{r.credit ? f.money(r.credit) : ''}</Text>
            </View>
          ))}
          <View style={{ flexDirection: 'row', paddingTop: space.sm }}>
            <Text variant="titleSmall" style={{ flex: 2 }}>{t('label_total')}</Text>
            <Text variant="titleSmall" style={{ flex: 1, textAlign: 'right' }}>{f.money(data.totalDebit)}</Text>
            <Text variant="titleSmall" style={{ flex: 1, textAlign: 'right' }}>{f.money(data.totalCredit)}</Text>
          </View>
          <StatusChip label={data.balanced ? t('books_balanced_short') : t('books_unbalanced')} tone={data.balanced ? 'positive' : 'negative'} />
        </Card>
      ) : <LoadingView />}
    </Screen>
  );
}

export function ProfitLossScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const cat = useCategoryName();
  const [preset, setPreset] = useState<RangePreset>(DEFAULT_RANGE_PRESET);
  const [range, setRange] = useState(rangeOf(DEFAULT_RANGE_PRESET));
  const { data } = useLive(async () => {
    const [nets, exp] = await Promise.all([
      (await getLedgerRepository()).nets(biz.bid, range, null, null, biz.division),
      (await getBusinessRepository()).lines(biz.bid, { accounts: [ACCOUNTS.OPERATING_EXPENSES.code], range, division: biz.division }),
    ]);
    const byCat = new Map<string, Paise>();
    for (const l of exp) byCat.set(l.tag ?? 'misc', add(byCat.get(l.tag ?? 'misc') ?? 0, sub(l.debitPaise, l.creditPaise)));
    return { pnl: profitAndLoss(nets), byCat };
  }, [biz.bid, range, biz.division]);
  if (!biz.can('view_financial_summary')) return <NoAccess />;
  const p = data?.pnl;
  const lines: [string, Paise, boolean?][] = p ? [
    [t('pnl_sales_revenue'), p.salesRevenue], [t('pnl_consignment_commission'), p.consignmentCommission], [t('pnl_revenue'), p.revenue, true],
    [t('pnl_cogs'), -p.costOfGoodsSold], [t('pnl_gross_profit'), p.grossProfit, true],
    ...[...(data?.byCat ?? new Map()).entries()].filter(([, v]) => v).map(([k, v]) => [`  ${cat(k)}`, -v] as [string, Paise]),
    [t('pnl_operating_expenses'), -p.operatingExpenses], [t('pnl_stock_loss'), -p.stockLoss], [t('pnl_other_income'), p.otherIncome],
    [t('pnl_net_profit'), p.netProfit, true],
  ] : [];
  return (
    <Screen title={t('pnl_title')} actions={p ? <HeaderButton icon="file-pdf-box" label={t('action_export_pdf')}
      onPress={() => sharePdf('Profit-and-loss', reportHtml(biz.business, t('pnl_title'), `${f.day(range.start)} – ${f.day(range.end)}`, [{ label: '' }, { label: t('field_amount'), right: true }], lines.map(([l, v]) => [l.trim(), csvMoney(v)]), null, t))} /> : null}>
      <RangeFilter preset={preset} range={range} onChange={(pp, r) => { setPreset(pp); setRange(r); }} />
      {p ? <Card>{lines.map(([l, v, b], i) => <KV key={i} label={l} value={f.money(v)} bold={b} tone={b ? (v < 0 ? 'negative' : 'positive') : undefined} />)}</Card> : <LoadingView />}
      <Banner icon="information-outline" text={t('pnl_note')} />
    </Screen>
  );
}

export function BalanceSheetScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const [day, setDay] = useState(todayEpochDay());
  const { data } = useLive(async () => balanceSheet(await (await getLedgerRepository()).nets(biz.bid, null, day, null, biz.division)), [biz.bid, day, biz.division]);
  if (!biz.can('view_financial_summary')) return <NoAccess />;
  const b = data;
  return (
    <Screen title={t('balance_sheet_title')}>
      <DateField label={t('label_as_of_date')} value={day} onChange={setDay} />
      {b ? (
        <>
          <Card title={t('bs_assets')}>
            {b.assets.map((l) => <KV key={l.account} label={t(accountLabel(l.account))} value={f.money(l.amount)} />)}
            <KV label={t('bs_total_assets')} value={f.money(b.totalAssets)} bold />
          </Card>
          <Card title={t('bs_liabilities')}>
            {b.liabilities.map((l) => <KV key={l.account} label={t(accountLabel(l.account))} value={f.money(l.amount)} />)}
            <KV label={t('bs_total_liabilities')} value={f.money(b.totalLiabilities)} bold />
          </Card>
          <Card title={t('bs_equity')}>
            {b.equity.map((l) => <KV key={l.account} label={t(accountLabel(l.account))} value={f.money(l.amount)} />)}
            <KV label={t('bs_retained_profit')} value={f.money(b.retainedProfit)} />
            <KV label={t('bs_total_equity')} value={f.money(b.totalEquity)} bold />
          </Card>
          <Banner icon={b.balanced ? 'scale-balance' : 'alert'} tone={b.balanced ? 'success' : 'warning'}
            text={b.balanced ? t('bs_balanced', { arg1: f.money(b.totalAssets) }) : t('books_unbalanced')} />
        </>
      ) : <LoadingView />}
    </Screen>
  );
}

/** One journal entry: lines, links, receipt photo, and reversal (corrections never edit history). */
export function EntryScreen() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const f = useFmt();
  const biz = useBiz();
  const et = useErrorText();
  const { id } = useLocalSearchParams<{ id: string }>();
  const op = useOperationId();
  const [reversing, setReversing] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<AppError | null>(null);
  const [snack, show] = useSnack();
  const { data } = useLive(async () => {
    const repo = await getBusinessRepository();
    const e = await repo.getEntry(id);
    const files = await repo.filesFor('entry', id);
    const doc = e?.sourceId ? await repo.getDocument(e.sourceId) : null;
    const parties = new Map((await repo.listRecords(biz.bid, 'party')).map((p) => [p.id, p.data.name]));
    return { e, files, doc, parties };
  }, [id, biz.bid]);
  if (!data) return <LoadingView />;
  const e = data.e;
  if (!e) return <Screen title={t('not_found')}><EmptyState title={t('not_found')} body="" /></Screen>;
  if (!biz.can('view_financial_summary') && e.createdBy !== biz.uid) return <NoAccess />;
  const isDocEntry = !!data.doc && data.doc.journalEntryId === e.id;
  const canReverse = biz.can('manage_accounting') && !e.reversedBy && e.type !== 'reversal' && !isDocEntry;
  const doReverse = async () => {
    setReversing(false);
    const r = await reverseEntry(await biz.ctx(), { opId: op.id, entryId: id, reason });
    op.renew();
    if (r.ok) show(t('entry_reversed_done')); else setErr(r.error);
  };
  const party = e.lines.find((l) => l.partyId)?.partyId;
  const voucher = () => receiptHtml(biz.business, {
    title: t(`entry_${e.type}`), number: e.id.slice(0, 8).toUpperCase(), day: e.date, party: party ? data.parties.get(party) ?? '' : '', amount: e.amount,
    lines: e.lines.filter((l) => MONEY_ACCOUNTS.includes(l.account)).map((l) => ({ label: t(accountLabel(l.account)), amount: l.debit || l.credit })), note: e.narration,
  }, t, i18n.language);
  return (
    <Screen title={t(`entry_${e.type}`)} subtitle={f.day(e.date)} actions={<HeaderButton icon="printer-outline" onPress={() => printHtml(voucher())} label={t('action_print')} />}>
      <ErrorBanner message={et(err)} />
      {e.reversedBy ? <Banner icon="undo-variant" tone="warning" text={t('entry_is_reversed')} /> : null}
      <Card>
        <DivisionChip division={e.division} />
        <KV label={t('field_amount')} value={f.money(e.amount)} bold />
        {e.narration ? <KV label={t('field_notes')} value={e.narration} /> : null}
        {party ? <KV label={t('label_party')} value={data.parties.get(party) ?? '—'} /> : null}
        <KV label={t('label_sync')} value={e.synced ? t('status_synced') : t('status_pending_sync')} tone="muted" />
      </Card>
      <Card title={t('label_ledger_lines')}>
        {e.lines.map((l, i) => (
          <View key={i} style={{ flexDirection: 'row', paddingVertical: 3 }}>
            <Text style={{ flex: 2 }}>{t(accountLabel(l.account))}{l.partyId ? ` · ${data.parties.get(l.partyId) ?? ''}` : ''}{l.division && l.division !== e.division ? ` · ${t(`division_${l.division}`)}` : ''}</Text>
            <Text style={{ flex: 1, textAlign: 'right' }}>{l.debit ? f.money(l.debit) : ''}</Text>
            <Text style={{ flex: 1, textAlign: 'right' }}>{l.credit ? f.money(l.credit) : ''}</Text>
          </View>
        ))}
        <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginTop: space.xs }}>{t('entry_lines_note')}</Text>
      </Card>
      {data.files.map((file) => <Image key={file.id} source={{ uri: file.uri }} style={{ width: 200, height: 200, borderRadius: 12 }} accessibilityLabel={t('field_receipt')} />)}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {data.doc ? <Button mode="outlined" icon="file-document-outline" onPress={() => router.push({ pathname: '/document/[id]', params: { id: data.doc!.id } })}>{t('action_view_document')}</Button> : null}
        {e.reversesEntryId ? <Button mode="outlined" icon="link-variant" onPress={() => router.push({ pathname: '/entry/[id]', params: { id: e.reversesEntryId! } })}>{t('action_view_original')}</Button> : null}
        {e.reversedBy ? <Button mode="outlined" icon="undo-variant" onPress={() => router.push({ pathname: '/entry/[id]', params: { id: e.reversedBy! } })}>{t('action_view_reversal')}</Button> : null}
        {canReverse ? <Button mode="text" icon="undo-variant" textColor={theme.colors.error} onPress={() => setReversing(true)}>{t('action_reverse')}</Button> : null}
      </View>
      {isDocEntry && !e.reversedBy ? <Text variant="bodySmall">{t('entry_use_void_note')}</Text> : null}
      <Portal>
        <Dialog visible={reversing} onDismiss={() => setReversing(false)}>
          <Dialog.Title>{t('action_reverse')}</Dialog.Title>
          <Dialog.Content>
            <Text variant="bodyMedium" style={{ marginBottom: space.sm }}>{t('reverse_body')}</Text>
            <Field label={t('field_reason')} value={reason} onChangeText={setReason} />
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setReversing(false)}>{t('action_cancel')}</Button>
            <Button textColor={theme.colors.error} disabled={!reason.trim()} onPress={doReverse}>{t('action_reverse')}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
      {snack}
    </Screen>
  );
}
