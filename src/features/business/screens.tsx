import React, { useState } from 'react';
import { Button, SegmentedButtons, Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { BrandedForm } from '@/components/BrandedForm';
import { ErrorBanner, Field, InfoCard, PrimaryButton, useErrorText, useValidationText } from '@/components/ui';
import { useSubmit } from '@/hooks/useSubmit';
import { useSession } from '@/stores/sessionStore';
import { signOut } from '@/features/settings/actions';
import { space, useAppTheme } from '@/theme/theme';
import { createBusiness, joinBusiness } from './actions';
import { AppError, fail } from '@/types/models';

export function BusinessSetupScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const vt = useValidationText();
  const et = useErrorText();
  const user = useSession((s) => s.session?.user);
  const s = useSubmit<string>();
  const [tab, setTab] = useState<'create' | 'join'>('create');
  const [f, setF] = useState({ name: '', phone: '', email: '', address: '', gstin: '' });
  const [code, setCode] = useState('');
  const set = (k: keyof typeof f) => (v: string) => { setF((p) => ({ ...p, [k]: k === 'gstin' ? v.toUpperCase() : v })); s.clear(); };
  // On success the session listener moves the app to the dashboard automatically.
  const create = () => s.run(() => (user ? createBusiness(user, f) : Promise.resolve(fail(new AppError('not_signed_in')))));
  const join = () => s.run(() => (user ? joinBusiness(user, code) : Promise.resolve(fail(new AppError('not_signed_in')))));
  return (
    <BrandedForm title={t('setup_title')} subtitle={t('setup_subtitle')}>
      <SegmentedButtons
        value={tab}
        onValueChange={(v) => { setTab(v as 'create' | 'join'); s.clear(); }}
        buttons={[{ value: 'create', label: t('setup_tab_create'), icon: 'store-plus-outline' }, { value: 'join', label: t('setup_tab_join'), icon: 'key-outline' }]}
        style={{ marginBottom: space.md }}
      />
      <ErrorBanner message={et(s.bannerError)} />
      {tab === 'create' ? (
        <>
          <Field label={t('field_business_name')} value={f.name} onChangeText={set('name')} icon="store-outline" errorText={vt(s.fieldError('name'))} />
          <Field label={t('field_phone')} value={f.phone} onChangeText={set('phone')} icon="phone-outline" keyboardType="phone-pad" errorText={vt(s.fieldError('phone'))} helper={t('optional')} />
          <Field label={t('field_email')} value={f.email} onChangeText={set('email')} icon="email-outline" keyboardType="email-address" autoCapitalize="none" errorText={vt(s.fieldError('email'))} helper={t('optional')} />
          <Field label={t('field_address')} value={f.address} onChangeText={set('address')} icon="map-marker-outline" multiline errorText={vt(s.fieldError('address'))} helper={t('optional')} />
          <Field label={t('field_gstin')} value={f.gstin} onChangeText={set('gstin')} icon="receipt" autoCapitalize="characters" errorText={vt(s.fieldError('gstin'))} helper={t('optional')} />
          <PrimaryButton onPress={create} loading={s.busy}>{t('action_create_business')}</PrimaryButton>
        </>
      ) : (
        <>
          <InfoCard title={t('setup_tab_join')} body={t('join_help')} icon="key-outline" />
          <Field label={t('field_invite_code')} value={code} style={{ marginTop: space.md }} icon="key-outline" autoCapitalize="characters" maxLength={10}
            onChangeText={(v) => { setCode(v.toUpperCase().replace(/[^A-Z0-9]/g, '')); s.clear(); }} errorText={vt(s.fieldError('code'))} onSubmitEditing={join} />
          <PrimaryButton onPress={join} loading={s.busy}>{t('action_join_business')}</PrimaryButton>
        </>
      )}
      <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginTop: space.md }}>{t('setup_online_note')}</Text>
      <Button onPress={() => signOut(user?.uid)} style={{ marginTop: space.sm }}>{t('action_sign_out')}</Button>
    </BrandedForm>
  );
}

export function InactiveMemberScreen() {
  const { t } = useTranslation();
  const uid = useSession((s) => s.session?.user.uid);
  return (
    <BrandedForm title={t('membership_inactive_title')} subtitle={t('membership_inactive_body')}>
      <PrimaryButton icon="logout" onPress={() => signOut(uid)}>{t('action_sign_out')}</PrimaryButton>
    </BrandedForm>
  );
}

export function FirebaseSetupScreen() {
  const { t } = useTranslation();
  return <BrandedForm title={t('firebase_missing_title')} subtitle={t('firebase_missing_body')} />;
}
