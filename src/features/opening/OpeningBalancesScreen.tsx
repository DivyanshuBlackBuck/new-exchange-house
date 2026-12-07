import React, { useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, View } from 'react-native';
import { Appbar, Surface, Text, TouchableRipple } from 'react-native-paper';
import DateTimePicker from '@react-native-community/datetimepicker';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ConfirmDialog, ErrorBanner, Field, InfoCard, MoneyField, PrimaryButton, useErrorText } from '@/components/ui';
import { useLedgerQuery } from '@/hooks/useLedgerQuery';
import { getLedgerRepository } from '@/repositories';
import { useSession } from '@/stores/sessionStore';
import { PAYMENT_METHODS, type PaymentMethod } from '@/features/accounting/ledger';
import { formatINR, parseRupees, sum, type Paise } from '@/utils/money';
import { epochDayOf, formatDay, todayEpochDay, toParts } from '@/utils/dates';
import { newId } from '@/utils/ids';
import { radius, space, useAppTheme } from '@/theme/theme';
import { AppError } from '@/types/models';
import { postOpeningBalances } from './actions';

type MoneyAccount = Exclude<PaymentMethod, 'card'>;
const fieldLabel: Record<MoneyAccount, 'field_cash' | 'field_bank' | 'field_upi'> = { cash: 'field_cash', bank: 'field_bank', upi: 'field_upi' };
const ACCOUNTS3 = PAYMENT_METHODS as MoneyAccount[];

export function OpeningBalancesScreen() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const et = useErrorText();
  const session = useSession((s) => s.session);
  const bid = session?.business?.id ?? '';
  // Created once per form: every submit of this form re-uses it, so the entry can never be duplicated.
  const operationId = useRef(newId()).current;
  const today = todayEpochDay();
  const [date, setDate] = useState(today);
  const [values, setValues] = useState<Record<MoneyAccount, string>>({ cash: '', bank: '', upi: '' });
  const [invalid, setInvalid] = useState<MoneyAccount[]>([]);
  const [needOne, setNeedOne] = useState(false);
  const [picking, setPicking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const exists = useLedgerQuery(async () => (await getLedgerRepository()).hasActiveEntryOfType(bid, 'opening_balance'), [bid]).data;

  const parsed = (m: MoneyAccount): Paise | null => (values[m].trim() ? parseRupees(values[m]) : 0);
  const total = sum(ACCOUNTS3.map((m) => parsed(m) ?? 0));

  const requestConfirm = () => {
    const bad = ACCOUNTS3.filter((m) => parsed(m) === null);
    setInvalid(bad);
    setNeedOne(!bad.length && total <= 0);
    if (!bad.length && total > 0) setConfirming(true);
  };
  const save = async () => {
    setConfirming(false);
    if (saving) return;
    setSaving(true);
    try {
      const r = await postOpeningBalances(await getLedgerRepository(), session, operationId, date, todayEpochDay(),
        { cash: parsed('cash') ?? 0, bank: parsed('bank') ?? 0, upi: parsed('upi') ?? 0 });
      if (r.ok) setDone(true); else setError(r.error);
    } catch {
      setError(new AppError('unknown'));
    } finally {
      setSaving(false);
    }
  };

  const lang = i18n.language;
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <Appbar.Header style={{ backgroundColor: theme.colors.background }}>
        <Appbar.BackAction onPress={() => router.back()} accessibilityLabel={t('action_back')} />
        <Appbar.Content title={t('opening_title')} />
      </Appbar.Header>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="height">
        <ScrollView contentContainerStyle={{ padding: space.lg, alignSelf: 'center', width: '100%', maxWidth: 560 }} keyboardShouldPersistTaps="handled">
          {done ? (
            <InfoCard title={t('opening_done')} body={formatINR(total)} icon="check-circle-outline" />
          ) : exists ? (
            <InfoCard title={t('opening_title')} body={t('opening_exists')} icon="information-outline" />
          ) : exists === null ? null : (
            <>
              <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant, marginBottom: space.md }}>{t('opening_subtitle')}</Text>
              <ErrorBanner message={et(error)} />
              <TouchableRipple onPress={() => setPicking(true)} accessibilityRole="button" accessibilityLabel={t('field_date')}>
                <View pointerEvents="none">
                  <Field label={t('field_date')} value={formatDay(date, lang)} icon="calendar-month-outline" editable={false} />
                </View>
              </TouchableRipple>
              {ACCOUNTS3.map((m) => (
                <MoneyField key={m} label={t(fieldLabel[m])} value={values[m]}
                  onChangeText={(v) => { setValues((p) => ({ ...p, [m]: v })); setInvalid((x) => x.filter((y) => y !== m)); setNeedOne(false); }}
                  errorText={invalid.includes(m) ? t('error_invalid_amount') : undefined} />
              ))}
              <Surface style={{ padding: space.md, borderRadius: radius.sm, backgroundColor: theme.colors.secondaryContainer, marginBottom: space.md }} elevation={0}>
                <Text variant="titleMedium">{t('opening_total', { arg1: formatINR(total) })}</Text>
              </Surface>
              {needOne ? <Text style={{ color: theme.colors.error, marginBottom: space.sm }}>{t('opening_need_one')}</Text> : null}
              <PrimaryButton onPress={requestConfirm} loading={saving}>{t('action_save')}</PrimaryButton>
            </>
          )}
          {done ? <PrimaryButton style={{ marginTop: space.md }} onPress={() => router.back()}>{t('action_close')}</PrimaryButton> : null}
        </ScrollView>
      </KeyboardAvoidingView>

      {picking ? (
        <DateTimePicker
          value={new Date(toParts(date).year, toParts(date).month - 1, toParts(date).day)}
          mode="date"
          maximumDate={new Date()}
          onChange={(e, d) => {
            setPicking(false);
            if (e.type === 'set' && d) setDate(Math.min(epochDayOf(d.getFullYear(), d.getMonth() + 1, d.getDate()), today));
          }}
        />
      ) : null}
      <ConfirmDialog
        visible={confirming}
        title={t('opening_confirm_title')}
        body={t('opening_confirm_body', {
          arg1: formatINR(parsed('cash') ?? 0), arg2: formatINR(parsed('bank') ?? 0), arg3: formatINR(parsed('upi') ?? 0), arg4: formatDay(date, lang),
        })}
        onConfirm={save}
        onDismiss={() => setConfirming(false)}
      />
    </View>
  );
}
