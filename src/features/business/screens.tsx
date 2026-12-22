import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Button, Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { BrandedForm } from '@/components/BrandedForm';
import { ErrorBanner, InfoCard, PrimaryButton, useErrorText } from '@/components/ui';
import { useSession } from '@/stores/sessionStore';
import { signOut } from '@/features/settings/actions';
import { space, useAppTheme } from '@/theme/theme';
import type { AppError } from '@/types/models';
import { businessService, type HomeBusiness } from '@/firebase/businessService';
import { toAppError } from '@/firebase/errors';

type HomeState = 'loading' | 'offline' | 'error' | 'not_setup' | HomeBusiness;

/**
 * A signed-in account that is not yet a member of New Exchange House (right after signup, or an
 * older account). It joins automatically as "sales" — no code, no approval — and the session
 * listener then opens the app. Only a real failure (offline, not provisioned) is shown, with Retry.
 */
export function BusinessSetupScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const et = useErrorText();
  const session = useSession((st) => st.session);
  const user = session?.user;
  const profileName = session?.profile?.displayName;
  const [home, setHome] = useState<HomeState>('loading');
  const [err, setErr] = useState<AppError | null>(null);
  const started = useRef(false);
  const join = useCallback(async () => {
    if (!user) return;
    setErr(null);
    setHome('loading');
    try {
      const h = await businessService.homeBusiness();
      if (!h) { setHome('not_setup'); return; }
      setHome(h);
      const r = await businessService.joinHomeBusiness(user, h.businessId, profileName || user.displayName || '');
      if (!r.ok) setErr(r.error);
    } catch (e) {
      setHome(toAppError(e).code === 'network' ? 'offline' : 'error');
    }
  }, [user, profileName]);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const id = setTimeout(join, 0);
    return () => clearTimeout(id);
  }, [join]);
  const failed = typeof home === 'string' && home !== 'loading';
  return (
    <BrandedForm title={t('setup_joining_title')} subtitle={t('setup_joining_body')}>
      <ErrorBanner message={et(err)} />
      {failed ? (
        <InfoCard
          title={t(home === 'offline' ? 'setup_offline_title' : home === 'not_setup' ? 'setup_not_ready_title' : 'setup_error_title')}
          body={t(home === 'offline' ? 'setup_online_note' : home === 'not_setup' ? 'setup_not_ready_body' : 'setup_error_body')}
          icon={home === 'offline' ? 'wifi-off' : 'store-alert-outline'} />
      ) : null}
      {failed || err ? <PrimaryButton icon="refresh" onPress={join} style={{ marginTop: space.md }}>{t('action_retry')}</PrimaryButton>
        : <ActivityIndicator style={{ marginVertical: space.lg }} />}
      {user ? <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginTop: space.md }}>{t('signed_in_as', { arg1: user.email })}</Text> : null}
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
