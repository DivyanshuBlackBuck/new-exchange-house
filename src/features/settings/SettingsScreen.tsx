import React, { useEffect, useState, type ReactNode } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Avatar, Banner, Card, ChipTabs, Screen, StatusChip } from '@/components/kit';
import { Collapsible, PressableScale, PulseDot, SegmentedSlider } from '@/components/motion';
import { TAX_RATES_BPS } from '@/features/sales/pricing';
import { pickPhoto } from '@/services/files';
import { useLogo } from '@/stores/logoStore';
import { can } from '@/types/roles';
import { ActivityIndicator, Button, Dialog, Icon, Portal, Snackbar, Text, TouchableRipple } from 'react-native-paper';
import Constants from 'expo-constants';
import { useTranslation } from 'react-i18next';
import { ErrorBanner, Field, PrimaryButton, useErrorText, useValidationText } from '@/components/ui';
import { authService } from '@/firebase/authService';
import { businessService } from '@/firebase/businessService';
import { usePreferences } from '@/stores/preferencesStore';
import { useRole, useSession } from '@/stores/sessionStore';
import { retryFailedAndSync, useSyncStatus } from '@/services/sync/syncService';
import { AppError, type AppLanguage, type Business, type FurnitureMode, type ThemeMode } from '@/types/models';
import { validators, type ValidationReason } from '@/utils/validators';
import { validateBusiness } from '@/features/business/actions';
import { radius, space, useAppTheme, tracking } from '@/theme/theme';
import { signOut, unsyncedCount } from './actions';
import type { TranslationKey } from '@/localization/i18n';

/** One settings row: tinted icon tile, title, value/subtitle, optional right element or chevron. */
function Row({ icon, title, value, onPress, right, tint, danger, first }: {
  icon: string; title: string; value?: string; onPress?: () => void; right?: ReactNode; tint?: string; danger?: boolean; first?: boolean;
}) {
  const theme = useAppTheme();
  const c = danger ? theme.colors.error : tint ?? theme.colors.secondary;
  const body = (
    <View style={[st.row, { borderTopWidth: first ? 0 : StyleSheet.hairlineWidth, borderTopColor: theme.colors.outlineVariant }]}>
      <View style={[st.tile, { backgroundColor: c + '1A' }]}><Icon source={icon} size={19} color={c} /></View>
      <View style={{ flex: 1, marginLeft: space.md }}>
        <Text variant="titleSmall" style={{ color: danger ? theme.colors.error : theme.colors.onSurface, fontWeight: '600' }}>{title}</Text>
        {value ? <Text variant="bodySmall" numberOfLines={2} style={{ color: theme.colors.onSurfaceVariant, marginTop: 1 }}>{value}</Text> : null}
      </View>
      {right ?? (onPress ? <Icon source="chevron-right" size={18} color={theme.colors.outline} /> : null)}
    </View>
  );
  return onPress ? <TouchableRipple onPress={onPress} rippleColor={theme.colors.primary + '14'}>{body}</TouchableRipple> : body;
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const theme = useAppTheme();
  return (
    <View style={{ marginTop: space.md }}>
      <Text variant="titleMedium" style={{ color: theme.colors.onBackground, fontWeight: '800', letterSpacing: tracking(-0.2), marginBottom: space.sm, marginLeft: space.xs }}>{title}</Text>
      <Card flush>{children}</Card>
    </View>
  );
}

/**
 * Furniture display preference: the one app-wide mode (New / Old / Combined). Only the owner can
 * change it; everyone else sees which mode the business is in.
 */
function FurnitureModeOptions({ value, pending, editable, onChange }: {
  value: FurnitureMode; pending: FurnitureMode | null; editable: boolean; onChange: (m: FurnitureMode) => void;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const opts: { mode: FurnitureMode; icon: string; title: TranslationKey; sub: TranslationKey; color: string }[] = [
    { mode: 'NEW', icon: 'sofa-outline', title: 'furniture_mode_new', sub: 'furniture_mode_new_sub', color: theme.ext.division.NEW },
    { mode: 'OLD', icon: 'history', title: 'furniture_mode_old', sub: 'furniture_mode_old_sub', color: theme.ext.division.OLD },
    { mode: 'ALL', icon: 'store-outline', title: 'furniture_mode_all', sub: 'furniture_mode_all_sub', color: theme.colors.primary },
  ];
  return (
    <View style={{ padding: space.lg, gap: space.sm }}>
      {opts.map((o) => {
        const on = value === o.mode;
        return (
          <PressableScale key={o.mode} onPress={() => onChange(o.mode)} disabled={!editable || on || pending !== null} scaleTo={0.98}
            accessibilityRole="tab" accessibilityLabel={t(o.title)}
            style={[st.modeOpt, { borderColor: on ? o.color : theme.colors.outlineVariant, borderWidth: on ? 2 : StyleSheet.hairlineWidth, backgroundColor: on ? o.color + '14' : 'transparent' }]}>
            <View style={[st.tile, { backgroundColor: o.color + (on ? '29' : '1A') }]}><Icon source={o.icon} size={20} color={o.color} /></View>
            <View style={{ flex: 1 }}>
              <Text variant="titleSmall" style={{ fontWeight: on ? '800' : '600', color: theme.colors.onSurface }}>{t(o.title)}</Text>
              <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginTop: 2 }}>{t(o.sub)}</Text>
            </View>
            {pending === o.mode ? <ActivityIndicator size={18} color={o.color} />
              : <Icon source={on ? 'check-circle' : 'checkbox-blank-circle-outline'} size={22} color={on ? o.color : theme.colors.outline} />}
          </PressableScale>
        );
      })}
      <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{t(editable ? 'furniture_mode_note' : 'furniture_mode_owner_only')}</Text>
    </View>
  );
}

/** Theme choice as three mini previews (system / light / dark). */
function ThemeTiles({ value, onChange, labels }: { value: ThemeMode; onChange: (m: ThemeMode) => void; labels: Record<ThemeMode, string> }) {
  const theme = useAppTheme();
  const preview = (m: ThemeMode) => (m === 'dark' ? ['#091525', '#11243B', '#48A8E5'] : m === 'light' ? ['#F6F8FC', '#FFFFFF', '#173B70'] : ['#F6F8FC', '#11243B', '#268ED0']);
  return (
    <View style={{ flexDirection: 'row', gap: space.sm, padding: space.lg, paddingTop: space.md }}>
      {(['system', 'light', 'dark'] as const).map((m) => {
        const [bg, card, accent] = preview(m);
        const on = value === m;
        return (
          <PressableScale key={m} onPress={() => onChange(m)} scaleTo={0.95} accessibilityRole="tab" accessibilityLabel={labels[m]}
            style={[st.themeTile, { borderColor: on ? theme.colors.primary : theme.colors.outlineVariant, borderWidth: on ? 2 : StyleSheet.hairlineWidth }]}>
            <View style={[st.preview, { backgroundColor: bg }]}>
              {m === 'system' ? <View style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: '50%', backgroundColor: '#091525' }} /> : null}
              <View style={{ height: 8, width: '70%', borderRadius: 4, backgroundColor: accent, marginBottom: 6 }} />
              <View style={{ height: 18, borderRadius: 5, backgroundColor: card }} />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginTop: space.sm, gap: 4 }}>
              {on ? <Icon source="check-circle" size={14} color={theme.colors.primary} /> : null}
              <Text variant="labelMedium" style={{ fontWeight: on ? '800' : '600', color: on ? theme.colors.primary : theme.colors.onSurface }}>{labels[m]}</Text>
            </View>
          </PressableScale>
        );
      })}
    </View>
  );
}

export function SettingsScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const vt = useValidationText();
  const et = useErrorText();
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
  const [editName, setEditName] = useState(false);
  const [editBiz, setEditBiz] = useState(false);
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
  const [modePending, setModePending] = useState<FurnitureMode | null>(null);
  const changeMode = async (m: FurnitureMode) => {
    if (!session.business || modePending) return;
    setModePending(m);
    setError(null);
    const r = await businessService.setFurnitureMode(session.business.id, m);
    setModePending(null);
    if (r.ok) setToast(t('furniture_mode_saved')); else setError(r.error);
  };
  const setB = (k: keyof Business) => (v: string) => setBiz((b) => (b ? { ...b, [k]: k === 'lowStockThreshold' ? Number(v.replace(/\D/g, '').slice(0, 4) || 0) : v } : b));

  const syncText = sync.running ? t('sync_running') : sync.pending > 0 ? t('sync_pending', { arg1: sync.pending }) : t('sync_all_done');
  const lastSync = sync.lastSuccessMillis
    ? t('sync_last', { arg1: new Intl.DateTimeFormat(prefs.language === 'hi' ? 'hi-IN' : 'en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(sync.lastSuccessMillis)) })
    : t('sync_never');

  const who = session.profile?.displayName || session.user.displayName || session.user.email;
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <Screen title={t('settings_title')}>
        <ErrorBanner message={et(error)} />

        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Avatar name={who} size={56} />
            <View style={{ flex: 1, marginLeft: space.md }}>
              <Text variant="titleMedium" numberOfLines={1} style={{ fontWeight: '800' }}>{who}</Text>
              <Text variant="bodySmall" numberOfLines={1} style={{ color: theme.colors.onSurfaceVariant }}>{session.user.email}</Text>
              <View style={{ flexDirection: 'row', gap: space.xs, marginTop: space.xs, flexWrap: 'wrap' }}>
                {role ? <StatusChip label={t(`role_${role}` as TranslationKey)} tone="info" /> : null}
                {!session.user.emailVerified ? <StatusChip label={t('email_unverified_short')} tone="warning" /> : <StatusChip label={t('email_verified')} tone="positive" />}
              </View>
            </View>
          </View>
          {!session.user.emailVerified ? <Button compact mode="text" style={{ alignSelf: 'flex-start', marginTop: space.xs }} onPress={() => authService.resendVerification()}>{t('action_resend_verification')}</Button> : null}
        </Card>

        <Group title={t('settings_profile')}>
          <Row first icon="account-edit-outline" title={t('field_display_name')} value={name || '—'} onPress={() => setEditName((v) => !v)}
            right={<Icon source={editName ? 'chevron-up' : 'chevron-down'} size={18} color={theme.colors.outline} />} />
          <Collapsible open={editName}>
            <View style={{ paddingHorizontal: space.lg, paddingBottom: space.lg }}>
              <Field label={t('field_display_name')} value={name} onChangeText={(v) => { setName(v); setNameError(null); }} errorText={vt(nameError)} helper={t('display_name_login_note')} />
              <PrimaryButton onPress={saveProfile} loading={saving}>{t('action_save')}</PrimaryButton>
            </View>
          </Collapsible>
        </Group>

        {session.business ? (
          <Group title={t('furniture_mode_title')}>
            <FurnitureModeOptions value={session.business.furnitureMode} pending={modePending} editable={can(role, 'manage_business_settings')} onChange={changeMode} />
          </Group>
        ) : null}

        <Group title={t('settings_appearance')}>
          <ThemeTiles value={prefs.theme} onChange={setTheme} labels={{ system: t('theme_system'), light: t('theme_light'), dark: t('theme_dark') }} />
          <View style={{ paddingHorizontal: space.lg, paddingBottom: space.lg }}>
            <Text variant="labelLarge" style={{ color: theme.colors.onSurfaceVariant, marginBottom: space.sm }}>{t('settings_language')}</Text>
            <SegmentedSlider compact value={prefs.language} onChange={(v) => setLanguage(v as AppLanguage)}
              options={[{ value: 'en', label: t('language_english') }, { value: 'hi', label: t('language_hindi') }]} />
            <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginTop: space.sm }}>{t('preference_personal_note')}</Text>
          </View>
        </Group>

        {biz ? (
          <Group title={t('settings_business')}>
            <Row first icon="storefront-outline" title={biz.name} value={[biz.phone, biz.gstin].filter(Boolean).join(' · ') || t('business_details_hint')}
              onPress={() => setEditBiz((v) => !v)} right={<Icon source={editBiz ? 'chevron-up' : 'chevron-down'} size={18} color={theme.colors.outline} />} />
            <Collapsible open={editBiz}>
              <View style={{ paddingHorizontal: space.lg, paddingBottom: space.lg }}>
                {!isOwner ? <Banner icon="lock-outline" text={t('business_owner_only')} /> : null}
                <Field label={t('field_business_name')} value={biz.name} onChangeText={setB('name')} editable={isOwner} errorText={vt(bizErrors.name)} style={{ marginTop: space.sm }} />
                <Field label={t('field_phone')} value={biz.phone} onChangeText={setB('phone')} editable={isOwner} keyboardType="phone-pad" errorText={vt(bizErrors.phone)} />
                <Field label={t('field_email')} value={biz.email} onChangeText={setB('email')} editable={isOwner} keyboardType="email-address" autoCapitalize="none" errorText={vt(bizErrors.email)} />
                <Field label={t('field_address')} value={biz.address} onChangeText={setB('address')} editable={isOwner} multiline errorText={vt(bizErrors.address)} />
                <Field label={t('field_gstin')} value={biz.gstin} onChangeText={(v) => setB('gstin')(v.toUpperCase())} editable={isOwner} autoCapitalize="characters" errorText={vt(bizErrors.gstin)} />
                <View style={{ flexDirection: 'row', gap: space.sm }}>
                  <Field style={{ flex: 1 }} label={t('field_invoice_prefix')} value={biz.invoicePrefix} onChangeText={(v) => setB('invoicePrefix')(v.toUpperCase().slice(0, 8))} editable={isOwner} errorText={vt(bizErrors.prefix)} />
                  <Field style={{ flex: 1 }} label={t('field_low_stock')} value={String(biz.lowStockThreshold)} onChangeText={setB('lowStockThreshold')} editable={isOwner} keyboardType="number-pad" errorText={vt(bizErrors.lowStock)} />
                </View>
                <Text variant="labelLarge" style={{ color: theme.colors.onSurfaceVariant }}>{t('field_default_gst')}</Text>
                <ChipTabs value={String(biz.defaultTaxBps)} onChange={(v) => isOwner && setBiz((b) => (b ? { ...b, defaultTaxBps: Number(v) } : b))}
                  options={TAX_RATES_BPS.map((x) => ({ value: String(x), label: `${x / 100}%` }))} />
                <Field label={t('field_upi_id')} value={biz.upiId} onChangeText={setB('upiId')} editable={isOwner} autoCapitalize="none" errorText={vt(bizErrors.upiId)} helper={t('upi_help')} style={{ marginTop: space.sm }} />
                <Field label={t('field_invoice_note')} value={biz.invoiceNote} onChangeText={setB('invoiceNote')} editable={isOwner} multiline errorText={vt(bizErrors.invoiceNote)} />
                {isOwner ? <PrimaryButton onPress={saveBusiness} loading={saving}>{t('action_save')}</PrimaryButton> : null}
              </View>
            </Collapsible>
            <Row icon="image-outline" title={t('settings_logo')} value={t('logo_note')}
              right={logo ? <Image source={{ uri: logo }} style={{ width: 40, height: 40, borderRadius: 10 }} accessibilityLabel={t('settings_logo')} /> : undefined}
              onPress={async () => { const u = await pickPhoto('library'); if (u) await setLogo(biz.id, u); }} />
            {logo ? <Row icon="image-remove" title={t('action_remove_logo')} onPress={() => setLogo(biz.id, null)} danger /> : null}
          </Group>
        ) : null}

        <Group title={t('settings_sync')}>
          <Row first icon="cloud-sync-outline" tint={sync.failed ? theme.colors.error : theme.ext.success} title={syncText}
            value={[lastSync, sync.failed > 0 ? t('sync_failed', { arg1: sync.failed }) : ''].filter(Boolean).join(' · ')}
            right={<PulseDot color={sync.failed ? theme.colors.error : sync.running || sync.pending ? theme.ext.warning : theme.ext.success} active={sync.running} />} />
          {sync.lastError ? <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, paddingHorizontal: space.lg }}>{t('sync_last_error', { arg1: sync.lastError })}</Text> : null}
          <Row icon="sync" title={t('qa_sync_now')} value={t('sync_offline_note')} onPress={() => { retryFailedAndSync(session.business!.id); setToast(t('sync_requested')); }} />
        </Group>

        <Group title={t('settings_data')}>
          <Row first icon="bell-outline" tint={theme.ext.warning} title={t('alerts_title')} onPress={() => router.push('/alerts')} />
          {can(role, 'manage_backup') ? <Row icon="database-export-outline" tint={theme.ext.accent} title={t('backup_title')} value={t('more_backup_sub')} onPress={() => router.push('/backup')} /> : null}
          {can(role, 'manage_opening_balances') ? <Row icon="piggy-bank-outline" tint={theme.ext.chart[4]} title={t('qa_opening_balance')} onPress={() => router.push('/opening-balances')} /> : null}
        </Group>

        <Group title={t('settings_about')}>
          <Row first icon="information-outline" tint={theme.ext.chart[3]} title={t('about_version', { arg1: Constants.expoConfig?.version ?? '' })} value={t('about_free_plan')} />
        </Group>

        <Card style={{ marginTop: space.md }} flush>
          <Row first icon="logout" title={t('action_sign_out')} danger onPress={async () => setSignOutPending(await unsyncedCount())} />
        </Card>
      </Screen>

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

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: space.md, minHeight: 60 },
  tile: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  themeTile: { flex: 1, borderRadius: radius.sm + 2, padding: space.sm },
  modeOpt: { flexDirection: 'row', alignItems: 'center', gap: space.md, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.md },
  preview: { height: 62, borderRadius: 10, padding: 8, justifyContent: 'flex-end', overflow: 'hidden' },
});
