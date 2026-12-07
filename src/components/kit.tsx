import React, { useMemo, useState, type ReactNode } from 'react';
import { FlatList, KeyboardAvoidingView, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import {
  Appbar, Button, Chip, Dialog, Divider, Icon, IconButton, Portal, Searchbar, Snackbar, Surface, Text, TouchableRipple,
} from 'react-native-paper';
import DateTimePicker from '@react-native-community/datetimepicker';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { radius, space, useAppTheme } from '@/theme/theme';
import { Field, MoneyField } from './ui';
import { TENDER_METHODS, type PaymentMethod } from '@/features/accounting/ledger';
import type { Payment } from '@/features/accounting/postingRules';
import { formatINR, parseRupees, sub, sumBy, type Paise } from '@/utils/money';
import {
  type DateRange, type EpochDay, dayRange, epochDayOf, financialYearRange, formatDay, monthRange, toParts, todayEpochDay, weekRange,
} from '@/utils/dates';

export const MAX_W = 760;

/** Standard page: app bar with back button, scrollable centred content, optional sticky footer. */
export function Screen({ title, subtitle, children, actions, back = true, scroll = true, footer, fab, padded = true }: {
  title: string; subtitle?: string; children: ReactNode; actions?: ReactNode; back?: boolean; scroll?: boolean; footer?: ReactNode; fab?: ReactNode; padded?: boolean;
}) {
  const theme = useAppTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const body = { padding: padded ? space.lg : 0, paddingBottom: space.xxl * 2, alignSelf: 'center' as const, width: '100%' as const, maxWidth: MAX_W, gap: space.sm };
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <Appbar.Header style={{ backgroundColor: theme.colors.background }} statusBarHeight={back ? undefined : insets.top}>
        {back ? <Appbar.BackAction onPress={() => (router.canGoBack() ? router.back() : router.replace('/dashboard'))} accessibilityLabel={t('action_back')} /> : null}
        <Appbar.Content title={title} subtitle={subtitle} titleStyle={{ fontFamily: 'serif', fontWeight: '600' }} />
        {actions}
      </Appbar.Header>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="height">
        {scroll ? (
          <ScrollView contentContainerStyle={body} keyboardShouldPersistTaps="handled">{children}</ScrollView>
        ) : (
          <View style={{ flex: 1, width: '100%', maxWidth: MAX_W, alignSelf: 'center' }}>{children}</View>
        )}
        {footer ? (
          <Surface elevation={3} style={{ paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.sm + insets.bottom, backgroundColor: theme.colors.surface }}>
            <View style={{ width: '100%', maxWidth: MAX_W, alignSelf: 'center' }}>{footer}</View>
          </Surface>
        ) : null}
      </KeyboardAvoidingView>
      {fab}
    </View>
  );
}

export function Card({ children, style, onPress, title, right, flush }: { children?: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; title?: string; right?: ReactNode; flush?: boolean }) {
  const theme = useAppTheme();
  const inner = (
    <View style={{ padding: flush ? 0 : space.lg }}>
      {title ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: space.sm }}>
          <Text variant="titleMedium" style={{ flex: 1 }}>{title}</Text>
          {right}
        </View>
      ) : null}
      {children}
    </View>
  );
  return (
    <Surface style={[{ borderRadius: radius.md, backgroundColor: theme.colors.surface, overflow: 'hidden' }, style]} elevation={1}>
      {onPress ? <TouchableRipple onPress={onPress} accessibilityRole="button">{inner}</TouchableRipple> : inner}
    </Surface>
  );
}

/** Label / value line (amounts right-aligned). */
export function KV({ label, value, bold, tone, note }: { label: string; value: string; bold?: boolean; tone?: 'positive' | 'negative' | 'muted'; note?: string }) {
  const theme = useAppTheme();
  const color = tone === 'positive' ? theme.ext.success : tone === 'negative' ? theme.colors.error : tone === 'muted' ? theme.colors.onSurfaceVariant : theme.colors.onSurface;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 3 }}>
      <View style={{ flex: 1, paddingRight: space.sm }}>
        <Text variant={bold ? 'titleSmall' : 'bodyMedium'} style={{ color: theme.colors.onSurfaceVariant }}>{label}</Text>
        {note ? <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{note}</Text> : null}
      </View>
      <Text variant={bold ? 'titleMedium' : 'bodyMedium'} style={{ color, fontVariant: ['tabular-nums'] }} selectable>{value}</Text>
    </View>
  );
}

export function ListRow({ title, subtitle, right, rightSub, onPress, icon, tone, strike }: {
  title: string; subtitle?: string; right?: string; rightSub?: string; onPress?: () => void; icon?: string;
  tone?: 'positive' | 'negative' | 'warning' | 'muted'; strike?: boolean;
}) {
  const theme = useAppTheme();
  const toneColor = tone === 'positive' ? theme.ext.success : tone === 'negative' ? theme.colors.error : tone === 'warning' ? theme.ext.warning : undefined;
  const content = (
    <View style={styles.row}>
      {icon ? (
        <View style={[styles.bubble, { backgroundColor: theme.colors.secondaryContainer }]}>
          <Icon source={icon} size={18} color={theme.colors.onSecondaryContainer} />
        </View>
      ) : null}
      <View style={{ flex: 1, marginLeft: icon ? space.md : 0 }}>
        <Text variant="titleSmall" numberOfLines={1} style={{ textDecorationLine: strike ? 'line-through' : 'none' }}>{title}</Text>
        {subtitle ? <Text variant="bodySmall" numberOfLines={2} style={{ color: theme.colors.onSurfaceVariant }}>{subtitle}</Text> : null}
      </View>
      {right !== undefined ? (
        <View style={{ alignItems: 'flex-end', marginLeft: space.sm }}>
          <Text variant="titleSmall" style={{ color: toneColor, fontVariant: ['tabular-nums'], textDecorationLine: strike ? 'line-through' : 'none' }}>{right}</Text>
          {rightSub ? <Text variant="bodySmall" style={{ color: toneColor ?? theme.colors.onSurfaceVariant }}>{rightSub}</Text> : null}
        </View>
      ) : null}
      {onPress ? <Icon source="chevron-right" size={20} color={theme.colors.onSurfaceVariant} /> : null}
    </View>
  );
  return onPress ? <TouchableRipple onPress={onPress} accessibilityRole="button" accessibilityLabel={`${title} ${right ?? ''}`}>{content}</TouchableRipple> : content;
}

/** A list inside a card with dividers. */
export function ListCard<T>({ items, render, empty, keyOf }: { items: T[]; render: (t: T) => ReactNode; empty?: ReactNode; keyOf: (t: T) => string }) {
  const theme = useAppTheme();
  if (!items.length) return <>{empty ?? null}</>;
  return (
    <Surface style={{ borderRadius: radius.md, backgroundColor: theme.colors.surface, overflow: 'hidden' }} elevation={1}>
      {items.map((it, i) => (
        <View key={keyOf(it)}>
          {i > 0 ? <Divider /> : null}
          {render(it)}
        </View>
      ))}
    </Surface>
  );
}

export function ChipTabs<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string; icon?: string }[]; onChange: (v: T) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm, paddingVertical: space.xs }}>
      {options.map((o) => (
        <Chip key={o.value} icon={o.icon} selected={o.value === value} showSelectedCheck={false} onPress={() => onChange(o.value)}
          accessibilityState={{ selected: o.value === value }} mode={o.value === value ? 'flat' : 'outlined'}>
          {o.label}
        </Chip>
      ))}
    </ScrollView>
  );
}

export function StatusChip({ label, tone = 'neutral' }: { label: string; tone?: 'neutral' | 'positive' | 'warning' | 'negative' }) {
  const theme = useAppTheme();
  const bg = { neutral: theme.colors.surfaceVariant, positive: theme.ext.positiveContainer, warning: '#FEF3C7', negative: theme.ext.negativeContainer }[tone];
  const fg = { neutral: theme.colors.onSurfaceVariant, positive: theme.ext.success, warning: '#92400E', negative: theme.colors.error }[tone];
  return (
    <View style={{ backgroundColor: bg, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 3, alignSelf: 'flex-start' }}>
      <Text variant="labelSmall" style={{ color: fg }}>{label}</Text>
    </View>
  );
}

/** Tappable field that opens something (date picker, list picker). */
export function SelectField({ label, value, onPress, icon = 'menu-down', errorText, disabled }: { label: string; value: string; onPress: () => void; icon?: string; errorText?: string; disabled?: boolean }) {
  return (
    <TouchableRipple onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={`${label}: ${value}`}>
      <View pointerEvents="none">
        <Field label={label} value={value} editable={false} right={undefined} icon={icon} errorText={errorText} />
      </View>
    </TouchableRipple>
  );
}

export const dayFromDate = (d: Date) => epochDayOf(d.getFullYear(), d.getMonth() + 1, d.getDate());
const dateFromDay = (day: EpochDay) => { const p = toParts(day); return new Date(p.year, p.month - 1, p.day); };

export function DateField({ label, value, onChange, max = todayEpochDay(), min, errorText }: { label: string; value: EpochDay; onChange: (d: EpochDay) => void; max?: EpochDay | null; min?: EpochDay; errorText?: string }) {
  const { i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <SelectField label={label} value={formatDay(value, i18n.language)} onPress={() => setOpen(true)} icon="calendar-month-outline" errorText={errorText} />
      {open ? (
        <DateTimePicker value={dateFromDay(value)} mode="date" maximumDate={max === null ? undefined : dateFromDay(max)} minimumDate={min !== undefined ? dateFromDay(min) : undefined}
          onChange={(e, d) => { setOpen(false); if (e.type === 'set' && d) onChange(dayFromDate(d)); }} />
      ) : null}
    </>
  );
}

export interface PickItem { key: string; title: string; subtitle?: string; right?: string; search?: string }

/** Searchable list dialog (products, customers, categories…). */
export function PickerDialog({ visible, title, items, onPick, onDismiss, onCreate, createLabel }: {
  visible: boolean; title: string; items: PickItem[]; onPick: (key: string) => void; onDismiss: () => void; onCreate?: (q: string) => void; createLabel?: string;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const [q, setQ] = useState('');
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? items.filter((i) => `${i.title} ${i.subtitle ?? ''} ${i.search ?? ''}`.toLowerCase().includes(s)) : items;
  }, [items, q]);
  return (
    <Portal>
      <Dialog visible={visible} onDismiss={() => { setQ(''); onDismiss(); }} style={{ maxHeight: '85%' }}>
        <Dialog.Title>{title}</Dialog.Title>
        <View style={{ paddingHorizontal: space.lg }}>
          <Searchbar value={q} onChangeText={setQ} placeholder={t('search')} style={{ marginBottom: space.sm }} autoFocus={false} />
        </View>
        <Dialog.ScrollArea style={{ paddingHorizontal: 0, maxHeight: 420 }}>
          <FlatList
            data={filtered}
            keyExtractor={(i) => i.key}
            keyboardShouldPersistTaps="handled"
            ItemSeparatorComponent={Divider}
            ListEmptyComponent={<Text style={{ padding: space.lg, color: theme.colors.onSurfaceVariant }}>{t('no_results')}</Text>}
            renderItem={({ item }) => <ListRow title={item.title} subtitle={item.subtitle} right={item.right} onPress={() => { setQ(''); onPick(item.key); }} />}
          />
        </Dialog.ScrollArea>
        <Dialog.Actions>
          {onCreate ? <Button icon="plus" onPress={() => { onCreate(q); setQ(''); }}>{createLabel ?? t('action_add')}</Button> : null}
          <Button onPress={() => { setQ(''); onDismiss(); }}>{t('action_close')}</Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

export const methodLabel = (m: PaymentMethod) => `method_${m}` as const;

export function MethodChips({ value, onChange, methods = TENDER_METHODS }: { value: PaymentMethod; onChange: (m: PaymentMethod) => void; methods?: PaymentMethod[] }) {
  const { t } = useTranslation();
  const icons: Record<PaymentMethod, string> = { cash: 'cash', upi: 'cellphone', card: 'credit-card-outline', bank: 'bank-outline' };
  return <ChipTabs value={value} onChange={onChange} options={methods.map((m) => ({ value: m, label: t(methodLabel(m)), icon: icons[m] }))} />;
}

export interface PaymentRow { method: PaymentMethod; amount: string }
/** Parses editor rows; null if any amount is invalid. Empty amounts are skipped. */
export function rowsToPayments(rows: PaymentRow[]): Payment[] | null {
  const out: Payment[] = [];
  for (const r of rows) {
    if (!r.amount.trim()) continue;
    const v = parseRupees(r.amount);
    if (v === null) return null;
    if (v > 0) out.push({ method: r.method, amount: v });
  }
  return out;
}

/** Split payment editor (cash + UPI + card…). Shows paid and balance against `total`. */
export function PaymentsEditor({ rows, onChange, total, label, allowCredit = true, methods }: {
  rows: PaymentRow[]; onChange: (r: PaymentRow[]) => void; total?: Paise; label?: string; allowCredit?: boolean; methods?: PaymentMethod[];
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const parsed = rowsToPayments(rows);
  const paid = parsed ? sumBy(parsed, (p) => p.amount) : null;
  const set = (i: number, r: Partial<PaymentRow>) => onChange(rows.map((x, j) => (j === i ? { ...x, ...r } : x)));
  const used = new Set(rows.map((r) => r.method));
  const next = (methods ?? TENDER_METHODS).find((m) => !used.has(m));
  return (
    <View>
      {label ? <Text variant="titleSmall" style={{ marginBottom: space.xs }}>{label}</Text> : null}
      {rows.map((r, i) => (
        <View key={i} style={{ marginBottom: space.xs }}>
          <MethodChips value={r.method} onChange={(m) => set(i, { method: m })} methods={methods} />
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <MoneyField style={{ flex: 1 }} label={t('field_amount')} value={r.amount} onChangeText={(v) => set(i, { amount: v })}
              errorText={r.amount.trim() && parseRupees(r.amount) === null ? t('error_invalid_amount') : undefined} />
            {total !== undefined && paid !== null && i === rows.length - 1 && total - paid + (parseRupees(r.amount) ?? 0) > 0 ? (
              <Button compact onPress={() => set(i, { amount: toInput(sub(total, paid - (parseRupees(r.amount) ?? 0))) })}>{t('action_full')}</Button>
            ) : null}
            {rows.length > 1 ? <IconButton icon="close" onPress={() => onChange(rows.filter((_, j) => j !== i))} accessibilityLabel={t('action_remove')} /> : null}
          </View>
        </View>
      ))}
      {next ? <Button icon="plus" mode="text" style={{ alignSelf: 'flex-start' }} onPress={() => onChange([...rows, { method: next, amount: '' }])}>{t('action_split_payment')}</Button> : null}
      {total !== undefined && paid !== null ? (
        <View style={{ marginTop: space.xs }}>
          <KV label={t('label_paid')} value={formatINR(paid)} />
          <KV label={allowCredit ? t('label_balance_due') : t('label_balance')} value={formatINR(Math.max(0, total - paid))} tone={total - paid > 0 ? 'negative' : 'positive'} bold />
          {paid > total ? <Text style={{ color: theme.colors.error }}>{t('error_exceeds_total')}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

export function QtyStepper({ value, onChange, min = 1, max = 100_000 }: { value: number; onChange: (n: number) => void; min?: number; max?: number }) {
  const { t } = useTranslation();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <IconButton icon="minus" mode="outlined" size={16} disabled={value <= min} onPress={() => onChange(Math.max(min, value - 1))} accessibilityLabel={t('action_decrease')} />
      <Text variant="titleMedium" style={{ minWidth: 32, textAlign: 'center' }} accessibilityLabel={`${t('field_qty')} ${value}`}>{value}</Text>
      <IconButton icon="plus" mode="outlined" size={16} disabled={value >= max} onPress={() => onChange(Math.min(max, value + 1))} accessibilityLabel={t('action_increase')} />
    </View>
  );
}

export type RangePreset = 'today' | 'week' | 'month' | 'year' | 'custom';
export function rangeOf(p: RangePreset, today = todayEpochDay()): DateRange {
  return p === 'today' ? dayRange(today) : p === 'week' ? weekRange(today) : p === 'month' ? monthRange(today) : p === 'year' ? financialYearRange(today) : monthRange(today);
}

/** Date filter: presets plus a custom from–to range. */
export function RangeFilter({ preset, range, onChange }: { preset: RangePreset; range: DateRange; onChange: (p: RangePreset, r: DateRange) => void }) {
  const { t } = useTranslation();
  return (
    <View>
      <ChipTabs value={preset} onChange={(p) => onChange(p, p === 'custom' ? range : rangeOf(p))}
        options={[
          { value: 'today', label: t('period_today') }, { value: 'week', label: t('period_week') }, { value: 'month', label: t('period_month') },
          { value: 'year', label: t('period_year') }, { value: 'custom', label: t('period_custom') },
        ]} />
      {preset === 'custom' ? (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View style={{ flex: 1 }}><DateField label={t('field_from')} value={range.start} max={range.end} onChange={(d) => onChange('custom', { start: d, end: range.end })} /></View>
          <View style={{ flex: 1 }}><DateField label={t('field_to')} value={range.end} min={range.start} onChange={(d) => onChange('custom', { start: range.start, end: d })} /></View>
        </View>
      ) : null}
    </View>
  );
}

export function useSnack(): [ReactNode, (msg: string) => void] {
  const [msg, setMsg] = useState<string | null>(null);
  return [<Snackbar key="snack" visible={!!msg} onDismiss={() => setMsg(null)} duration={2500}>{msg ?? ''}</Snackbar>, setMsg];
}

export function Banner({ icon, text, tone = 'info' }: { icon: string; text: string; tone?: 'info' | 'warning' | 'success' }) {
  const theme = useAppTheme();
  const bg = tone === 'warning' ? '#FEF3C7' : tone === 'success' ? theme.ext.positiveContainer : theme.colors.secondaryContainer;
  const fg = tone === 'warning' ? '#92400E' : tone === 'success' ? theme.ext.success : theme.colors.onSecondaryContainer;
  return (
    <Surface elevation={0} style={{ flexDirection: 'row', alignItems: 'center', padding: space.md, borderRadius: radius.sm, backgroundColor: bg }} accessibilityRole="alert">
      <Icon source={icon} size={20} color={fg} />
      <Text variant="bodyMedium" style={{ flex: 1, marginLeft: space.sm, color: fg }}>{text}</Text>
    </Surface>
  );
}

export const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: space.md, minHeight: 56 },
  bubble: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});

/** Locale-aware formatting of business values. */
export function useFmt() {
  const { i18n } = useTranslation();
  return { money: (p: Paise) => formatINR(p), day: (d: EpochDay) => formatDay(d, i18n.language), lang: i18n.language };
}

/** Shown instead of a screen the user's role may not open (rules block the data as well). */
export function NoAccess() {
  const { t } = useTranslation();
  return (
    <Screen title={t('error_permission_denied')}>
      <Banner icon="lock-outline" text={t('no_access_body')} tone="warning" />
    </Screen>
  );
}

/** Parses an optional rupee field: '' → 0, invalid → null. */
export const money0 = (s: string): Paise | null => (s.trim() ? parseRupees(s) : 0);
/** Paise → editable text ('' for zero). */
export const toInput = (p: Paise) => (p ? formatINR(p, { symbol: false }).replace(/,/g, '').replace(/\.00$/, '') : '');
