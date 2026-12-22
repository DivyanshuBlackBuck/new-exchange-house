import React, { useState } from 'react';
import { View } from 'react-native';
import { Button, Snackbar, Text } from 'react-native-paper';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { BrandedForm } from '@/components/BrandedForm';
import { ErrorBanner, Field, InfoCard, PasswordField, PrimaryButton, useErrorText, useValidationText } from '@/components/ui';
import { useSubmit } from '@/hooks/useSubmit';
import { space } from '@/theme/theme';
import { register, resetPassword, signIn } from './actions';
import { isEmailLike } from '@/utils/loginName';

export function LoginScreen() {
  const { t } = useTranslation();
  const vt = useValidationText();
  const et = useErrorText();
  const s = useSubmit();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  // On success the session store switches the whole app to the right screen.
  const submit = () => s.run(() => signIn(identifier, password));
  const byEmail = isEmailLike(identifier);
  return (
    <BrandedForm title={t('login_title')} subtitle={t('login_subtitle')}>
      <ErrorBanner message={et(s.bannerError)} />
      <Field label={t('field_name_or_email')} value={identifier} onChangeText={(v) => { setIdentifier(v); s.clear(); }}
        icon={byEmail ? 'email-outline' : 'account-outline'} autoCapitalize="none" autoComplete="username" autoCorrect={false}
        errorText={vt(s.fieldError('identifier'))} helper={t('login_identifier_help')} testID="login-identifier" />
      <PasswordField label={t('field_password')} value={password} onChangeText={(v) => { setPassword(v); s.clear(); }}
        errorText={vt(s.fieldError('password'))} onSubmitEditing={submit} returnKeyType="done" testID="login-password" />
      <Button style={{ alignSelf: 'flex-end', marginBottom: space.sm }} onPress={() => router.push('/forgot-password')}>{t('action_forgot_password')}</Button>
      <PrimaryButton onPress={submit} loading={s.busy} testID="login-submit">{t('action_sign_in')}</PrimaryButton>
      <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: space.md }}>
        <Text variant="bodyMedium">{t('no_account_prompt')}</Text>
        <Button onPress={() => router.push('/register')} testID="login-to-register">{t('action_create_account')}</Button>
      </View>
    </BrandedForm>
  );
}

export function RegisterScreen() {
  const { t } = useTranslation();
  const vt = useValidationText();
  const et = useErrorText();
  const s = useSubmit();
  const [f, setF] = useState({ name: '', email: '', phone: '', password: '', confirm: '' });
  const set = (k: keyof typeof f) => (v: string) => { setF((p) => ({ ...p, [k]: v })); s.clear(); };
  const submit = () => s.run(() => register(f.name, f.email, f.phone, f.password, f.confirm));
  return (
    <BrandedForm title={t('register_title')} subtitle={t('register_subtitle')}>
      <ErrorBanner message={et(s.bannerError)} />
      <Field label={t('field_full_name')} value={f.name} onChangeText={set('name')} icon="account-outline" errorText={vt(s.fieldError('name'))} autoComplete="name" testID="register-name" />
      <Field label={t('field_email')} value={f.email} onChangeText={set('email')} icon="email-outline" keyboardType="email-address" autoCapitalize="none"
        errorText={vt(s.fieldError('email'))} testID="register-email" />
      <Field label={t('field_mobile')} value={f.phone} onChangeText={(v) => set('phone')(v.replace(/[^\d+ -]/g, '').slice(0, 16))} icon="phone-outline"
        keyboardType="phone-pad" autoComplete="tel" errorText={vt(s.fieldError('phone'))} testID="register-phone" />
      <PasswordField label={t('field_password')} value={f.password} onChangeText={set('password')}
        errorText={s.fieldError('password') ? t('error_password_rule') : undefined} helper={t('error_password_rule')} />
      <PasswordField label={t('field_confirm_password')} value={f.confirm} onChangeText={set('confirm')} errorText={s.fieldError('confirm') ? t('error_password_mismatch') : undefined}
        onSubmitEditing={submit} />
      <PrimaryButton onPress={submit} loading={s.busy}>{t('action_create_account')}</PrimaryButton>
      <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: space.md }}>
        <Text variant="bodyMedium">{t('have_account_prompt')}</Text>
        <Button onPress={() => router.back()}>{t('action_sign_in')}</Button>
      </View>
    </BrandedForm>
  );
}

export function ForgotPasswordScreen() {
  const { t } = useTranslation();
  const vt = useValidationText();
  const et = useErrorText();
  const s = useSubmit<void>();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [toast, setToast] = useState(false);
  const submit = async () => { const r = await s.run(() => resetPassword(email)); if (r?.ok) { setSent(true); setToast(true); } };
  return (
    <BrandedForm title={t('forgot_title')} subtitle={t('forgot_subtitle')}>
      {sent ? (
        <InfoCard title={t('forgot_title')} body={t('forgot_sent')} icon="email-check-outline" />
      ) : (
        <>
          <ErrorBanner message={et(s.bannerError)} />
          <Field label={t('field_email')} value={email} onChangeText={(v) => { setEmail(v); s.clear(); }} icon="email-outline" keyboardType="email-address"
            autoCapitalize="none" errorText={vt(s.fieldError('email'))} onSubmitEditing={submit} />
          <PrimaryButton onPress={submit} loading={s.busy}>{t('action_send_reset_link')}</PrimaryButton>
        </>
      )}
      <Button style={{ marginTop: space.sm }} onPress={() => router.back()}>{t('action_back')}</Button>
      <Snackbar visible={toast} onDismiss={() => setToast(false)} duration={3000}>{t('forgot_toast')}</Snackbar>
    </BrandedForm>
  );
}
