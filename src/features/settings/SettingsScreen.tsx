import React, { useEffect, useState, type ReactNode } from 'react';
import { Image, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { ChipTabs } from '@/components/kit';
import { TAX_RATES_BPS } from '@/features/sales/pricing';
import { pickPhoto } from '@/services/files';
import { useLogo } from '@/stores/logoStore';
import { can } from '@/types/roles';
import { Button, Dialog, Portal, SegmentedButtons, Snackbar, Surface, Text } from 'react-native-paper';
import Constants from 'expo-constants';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ErrorBanner, Field, PrimaryButton, SectionHeader, useErrorText, useValidationText } from '@/components/ui';
import { authService } from '@/firebase/authService';
import { businessService } from '@/firebase/businessService';
import { usePreferences } from '@/stores/preferencesStore';
import { useRole, useSession } from '@/stores/sessionStore';
import { retryFailedAndSync, useSyncStatus } from '@/services/sync/syncService';
import { AppError, type AppLanguage, type Business, type ThemeMode } from '@/types/models';
import { validators, type ValidationReason } from '@/utils/validators';
import { validateBusiness } from '@/features/business/actions';
import { radius, space, useAppTheme } from '@/theme/theme';
import { signOut, unsyncedCount } from './actions';
import type { TranslationKey } from '@/localization/i18n';

function Card({ children }: { children: ReactNode }) {
  const theme = useAppTheme();
  return <Surface style={{ padding: space.lg, borderRadius: radius.md, backgroundColor: theme.colors.surface }} elevation={1}>{children}</Surface>;
}

export function SettingsScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const vt = useValidationText();
  const et = useErrorText();
  const insets = useSafeAreaInsets();
  const session = useSession((s) => s.session)!;
  const role = useRole();
  const { prefs, setTheme, setLanguage } = usePreferences();
  const sync = useSyncStatus();
  const [name, setName] = useState(session.profile?.displayName ?? session.user.displayName ?? '');
  const [nameError, setNameError] = useState<ValidationReason | null>(null);
  const [biz, setBiz] = useState<Business | null>(session.business);
  const [bizErrors, setBizErrors] = useState<Record<string, ValidationReason>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [signOutPending, setSignOutPending] = useState<number | null>(null);
  const isOwner = role === 'owner';
  const logo = useLogo((st) => st.uris[session.business?.id ?? ''] ?? null);
  const setLogo = useLogo((st) => st.set);
  const loadLogo = useLogo((st) => st.load);
  useEffect(() => { if (session.business) loadLogo(session.business.id); }, [session.business, loadLogo]);

  // When the shared business profile changes (e.g. edited on another phone), refresh the form.
  const [seenBusiness, setSeenBusiness] = useState(session.business);
  if (session.business !== seenBusiness && !saving) {
    setSeenBusiness(session.business);
    setBiz(session.business);
  }

  const save = async (fn: () => Promise<{ ok: boolean; error?: AppError }>, msg: TranslationKey) => {
    if (saving) return;
    setSaving(true);
    setError(null);
    const r = await fn();
    setSaving(false);
    if (r.ok) setToast(t(msg)); else setError(r.error ?? new AppError('unknown'));
  };
  const saveProfile = () => {
    const r = validators.requiredText(name, 80);
    setNameError(r);
    if (!r) save(() => authService.updateDisplayName(name.trim()), 'profile_saved');
  };
  const saveBusiness = () => {
    if (!biz) return;
    const errs = validateBusiness(biz);
    setBizErrors(errs);
    if (Object.keys(errs).length) return;
    save(() => businessService.updateBusinessProfile({
      ...biz, name: biz.name.trim(), phone: biz.phone.trim(), email: biz.email.trim(), address: biz.address.trim(),
      gstin: biz.gstin.trim().toUpperCase(), invoicePrefix: biz.invoicePrefix.trim().toUpperCase(), invoiceNote: biz.invoiceNote.trim(),
      upiId: biz.upiId.trim(),
    }), 'business_saved');
  };
  const setB = (k: keyof Business) => (v: string) => setBiz((b) => (b ? { ...b, [k]: k === 'lowStockThreshold' ? Number(v.replace(/\D/g, '').slice(0, 4) || 0) : v } : b));

  const syncText = sync.running ? t('sync_running') : sync.pending > 0 ? t('sync_pending', { arg1: sync.pending }) : t('sync_all_done');
  const lastSync = sync.lastSuccessMillis
    ? t('sync_last', { arg1: new Intl.DateTimeFormat(prefs.language === 'hi' ? 'hi-IN' : 'en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(sync.lastSuccessMillis)) })
    : t('sync_never');

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <ScrollView contentContainerStyle={{ padding: space.lg, paddingTop: insets.top + space.lg, alignSelf: 'center', width: '100%', maxWidth: 720, gap: space.xs }}
        keyboardShouldPersistTaps="handled">
        <Text variant="headlineMedium">{t('settings_title')}</Text>
        <ErrorBanner message={et(error)} />

        <SectionHeader title={t('settings_profile')} />
        <Card>
          <Text variant="bodyMedium">{session.user.email}</Text>
          {role ? <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{t('field_role')}: {t(`role_${role}` as TranslationKey)}</Text> : null}
          {!session.user.emailVerified ? (
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text variant="bodySmall" style={{ color: theme.colors.error, flex: 1 }}>{t('email_not_verified')}</Text>
              <Button compact onPress={() => authService.resendVerification()}>{t('action_retry')}</Button>
            </View>
          ) : null}
          <Field label={t('field_display_name')} value={name} onChangeText={(v) => { setName(v); setNameError(null); }} errorText={vt(nameError)} style={{ marginTop: space.md }} />
          <Button mode="outlined" onPress={saveProfile} disabled={saving}>{t('action_save')}</Button>
        </Card>

        <SectionHeader title={t('settings_appearance')} />
        <Card>
          <SegmentedButtons value={prefs.theme} onValueChange={(v) => setTheme(v as ThemeMode)}
            buttons={[{ value: 'system', label: t('theme_system') }, { value: 'light', label: t('theme_light') }, { value: 'dark', label: t('theme_dark') }]} />
          <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginTop: space.sm }}>{t('preference_personal_note')}</Text>
        </Card>

        <SectionHeader title={t('settings_language')} />
        <Card>
          <SegmentedButtons value={prefs.language} onValueChange={(v) => setLanguage(v as AppLanguage)}
            buttons={[{ value: 'en', label: t('language_english') }, { value: 'hi', label: t('language_hindi') }]} />
          <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginTop: space.sm }}>{t('settings_language_note')}</Text>
        </Card>

        {biz ? (
          <>
            <SectionHeader title={t('settings_business')} />
            <Card>
              {!isOwner ? <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginBottom: space.sm }}>{t('business_owner_only')}</Text> : null}
              <Field label={t('field_business_name')} value={biz.name} onChangeText={setB('name')} editable={isOwner} errorText={vt(bizErrors.name)} />
              <Field label={t('field_phone')} value={biz.phone} onChangeText={setB('phone')} editable={isOwner} keyboardType="phone-pad" errorText={vt(bizErrors.phone)} />
              <Field label={t('field_email')} value={biz.email} onChangeText={setB('email')} editable={isOwner} keyboardType="email-address" autoCapitalize="none" errorText={vt(bizErrors.email)} />
              <Field label={t('field_address')} value={biz.address} onChangeText={setB('address')} editable={isOwner} multiline errorText={vt(bizErrors.address)} />
              <Field label={t('field_gstin')} value={biz.gstin} onChangeText={(v) => setB('gstin')(v.toUpperCase())} editable={isOwner} autoCapitalize="characters" errorText={vt(bizErrors.gstin)} />
              <View style={{ flexDirection: 'row', gap: space.sm }}>
                <Field style={{ flex: 1 }} label={t('field_invoice_prefix')} value={biz.invoicePrefix} onChangeText={(v) => setB('invoicePrefix')(v.toUpperCase().slice(0, 8))} editable={isOwner} errorText={vt(bizErrors.prefix)} />
                <Field style={{ flex: 1 }} label={t('field_low_stock')} value={String(biz.lowStockThreshold)} onChangeText={setB('lowStockThreshold')} editable={isOwner} keyboardType="number-pad" errorText={vt(bizErrors.lowStock)} />
              </View>
              <Text variant="labelLarge">{t('field_default_gst')}</Text>
              <ChipTabs value={String(biz.defaultTaxBps)} onChange={(v) => isOwner && setBiz((b) => (b ? { ...b, defaultTaxBps: Number(v) } : b))}
                options={TAX_RATES_BPS.map((x) => ({ value: String(x), label: `${x / 100}%` }))} />
              <Field label={t('field_upi_id')} value={biz.upiId} onChangeText={setB('upiId')} editable={isOwner} autoCapitalize="none" errorText={vt(bizErrors.upiId)} helper={t('upi_help')} />
              <Field label={t('field_invoice_note')} value={biz.invoiceNote} onChangeText={setB('invoiceNote')} editable={isOwner} multiline errorText={vt(bizErrors.invoiceNote)} />
              {isOwner ? <PrimaryButton onPress={saveBusiness} loading={saving}>{t('action_save')}</PrimaryButton> : null}
            </Card>

            <SectionHeader title={t('settings_logo')} />
            <Card>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
                {logo ? <Image source={{ uri: logo }} style={{ width: 64, height: 64, borderRadius: 12 }} accessibilityLabel={t('settings_logo')} /> : null}
                <View style={{ flex: 1 }}>
                  <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{t('logo_note')}</Text>
                </View>
              </View>
              <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.sm }}>
                <Button mode="outlined" icon="image-plus" onPress={async () => { const u = await pickPhoto('library'); if (u) await setLogo(biz.id, u); }}>{t('action_choose_logo')}</Button>
                {logo ? <Button onPress={() => setLogo(biz.id, null)}>{t('action_remove')}</Button> : null}
              </View>
            </Card>
          </>
        ) : null}

        <SectionHeader title={t('settings_sync')} />
        <Card>
          <Text variant="titleSmall">{syncText}</Text>
          {sync.failed > 0 ? <Text variant="bodySmall" style={{ color: theme.colors.error }}>{t('sync_failed', { arg1: sync.failed })}</Text> : null}
          <Text variant="bodySmall">{lastSync}</Text>
          {sync.lastError ? <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{t('sync_last_error', { arg1: sync.lastError })}</Text> : null}
          <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginVertical: space.sm }}>{t('sync_offline_note')}</Text>
          <Button mode="outlined" icon="sync" onPress={() => { retryFailedAndSync(session.business!.id); setToast(t('sync_requested')); }}>{t('qa_sync_now')}</Button>
        </Card>

        <SectionHeader title={t('settings_data')} />
        <Card>
          <Button mode="text" icon="bell-outline" style={{ alignSelf: 'flex-start' }} onPress={() => router.push('/alerts')}>{t('alerts_title')}</Button>
          {can(role, 'manage_backup') ? <Button mode="text" icon="database-export-outline" style={{ alignSelf: 'flex-start' }} onPress={() => router.push('/backup')}>{t('backup_title')}</Button> : null}
          {can(role, 'manage_opening_balances') ? <Button mode="text" icon="piggy-bank-outline" style={{ alignSelf: 'flex-start' }} onPress={() => router.push('/opening-balances')}>{t('qa_opening_balance')}</Button> : null}
        </Card>

        <SectionHeader title={t('settings_about')} />
        <Card>
          <Text variant="bodyMedium">{t('about_version', { arg1: Constants.expoConfig?.version ?? '' })}</Text>
          <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{t('about_free_plan')}</Text>
        </Card>

        <Button mode="contained-tonal" icon="logout" style={{ marginTop: space.lg }} buttonColor={theme.colors.errorContainer} textColor={theme.colors.onErrorContainer}
          onPress={async () => setSignOutPending(await unsyncedCount())}>
          {t('action_sign_out')}
        </Button>
      </ScrollView>

      <Portal>
        <Dialog visible={signOutPending !== null} onDismiss={() => setSignOutPending(null)}>
          <Dialog.Title>{t('signout_confirm_title')}</Dialog.Title>
          <Dialog.Content>
            <Text variant="bodyMedium" style={{ color: signOutPending ? theme.colors.error : undefined }}>
              {signOutPending ? t('signout_pending_body', { arg1: signOutPending }) : t('signout_confirm_body')}
            </Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setSignOutPending(null)}>{t('action_cancel')}</Button>
            <Button mode="contained" buttonColor={theme.colors.error} onPress={() => { setSignOutPending(null); signOut(session.user.uid); }}>
              {signOutPending ? t('action_sign_out_anyway') : t('action_sign_out')}
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
      <Snackbar visible={!!toast} onDismiss={() => setToast(null)} duration={2500}>{toast ?? ''}</Snackbar>
    </View>
  );
}
