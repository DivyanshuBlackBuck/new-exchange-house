import React, { useState, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Button, Dialog, HelperText, Icon, Portal, Surface, Text, TextInput, type TextInputProps } from 'react-native-paper';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { radius, space, useAppTheme } from '@/theme/theme';
import type { ValidationReason } from '@/utils/validators';
import type { AppError } from '@/types/models';

/** Translated text for a validation reason. */
export function useValidationText() {
  const { t } = useTranslation();
  return (r: ValidationReason | null | undefined) => (r ? t(`error_${r}`) : undefined);
}

/** Translated message for an AppError (raw exception text is never shown). */
export function useErrorText() {
  const { t } = useTranslation();
  return (e: AppError | null | undefined) => (e ? (e.code === 'validation' ? t(`error_${e.reason ?? 'invalid_format'}`) : t(errorKey(e.code))) : undefined);
}
const errorKey = (code: AppError['code']) =>
  ({
    network: 'error_network', invalid_credentials: 'error_invalid_credentials', email_in_use: 'error_email_in_use',
    weak_password: 'error_weak_password', user_not_found: 'error_user_not_found', too_many_requests: 'error_too_many_requests',
    permission_denied: 'error_permission_denied', not_signed_in: 'error_not_signed_in', no_business: 'error_no_business',
    invite_invalid: 'error_invite_invalid', invite_expired: 'error_invite_expired', already_member: 'error_already_member',
    firebase_not_configured: 'error_firebase_not_configured', validation: 'error_invalid_format', unknown: 'error_unknown',
  })[code];

type FieldProps = Omit<TextInputProps, 'error' | 'theme'> & { label: string; errorText?: string; helper?: string; icon?: string };

export function Field({ errorText, helper, icon, style, ...rest }: FieldProps) {
  return (
    <View style={style as StyleProp<ViewStyle>}>
      <TextInput
        mode="outlined"
        error={!!errorText}
        left={icon ? <TextInput.Icon icon={icon} /> : undefined}
        {...rest}
      />
      <HelperText type={errorText ? 'error' : 'info'} visible={!!(errorText || helper)}>
        {errorText ?? helper ?? ''}
      </HelperText>
    </View>
  );
}

export function PasswordField(props: FieldProps) {
  const [visible, setVisible] = useState(false);
  const { t } = useTranslation();
  return (
    <Field
      {...props}
      secureTextEntry={!visible}
      autoCapitalize="none"
      autoComplete="password"
      right={
        <TextInput.Icon
          icon={visible ? 'eye-off-outline' : 'eye-outline'}
          onPress={() => setVisible((v) => !v)}
          accessibilityLabel={visible ? t('hide_password') : t('show_password')}
        />
      }
    />
  );
}

/** Rupee input: digits and one decimal point with at most 2 decimals (parsed exactly with parseRupees). */
export function MoneyField({ value, onChangeText, ...rest }: FieldProps & { value: string; onChangeText: (v: string) => void }) {
  return (
    <Field
      {...rest}
      value={value}
      keyboardType="decimal-pad"
      left={<TextInput.Affix text="₹" />}
      onChangeText={(raw) => {
        const f = raw.replace(/[^\d.]/g, '');
        if ((f.match(/\./g) ?? []).length <= 1 && (f.split('.')[1] ?? '').length <= 2 && f.length <= 14) onChangeText(f);
      }}
    />
  );
}

/**
 * Primary action. While `loading` it is disabled and shows a spinner, which (with idempotent
 * operation ids) prevents duplicate submissions from repeated taps.
 */
export function PrimaryButton({ children, loading, disabled, onPress, icon, style, testID }: {
  children: ReactNode; loading?: boolean; disabled?: boolean; onPress: () => void; icon?: string; style?: StyleProp<ViewStyle>; testID?: string;
}) {
  return (
    <Button
      mode="contained"
      onPress={onPress}
      loading={loading}
      disabled={disabled || loading}
      icon={icon}
      style={[{ borderRadius: radius.sm }, style]}
      contentStyle={{ minHeight: 52 }}
      labelStyle={{ fontSize: 15, fontWeight: '600' }}
      testID={testID}
    >
      {children}
    </Button>
  );
}

export function SectionHeader({ title, right }: { title: string; right?: ReactNode }) {
  const theme = useAppTheme();
  return (
    <View style={styles.section}>
      <View style={[styles.sectionBar, { backgroundColor: theme.colors.secondary }]} />
      <Text variant="titleLarge" style={{ flex: 1, color: theme.colors.onBackground }}>{title}</Text>
      {right}
    </View>
  );
}

export type Tone = 'neutral' | 'positive' | 'negative' | 'accent';

/** Elegant metric tile used on the dashboard. */
export function StatCard({ label, value, icon, tone = 'neutral', style }: { label: string; value: string; icon?: string; tone?: Tone; style?: StyleProp<ViewStyle> }) {
  const theme = useAppTheme();
  const accent = { neutral: theme.colors.primary, positive: theme.ext.success, negative: theme.colors.error, accent: theme.ext.gold }[tone];
  return (
    <Surface style={[styles.card, { backgroundColor: theme.colors.surface }, style]} elevation={1} accessible accessibilityLabel={`${label}: ${value}`}>
      <View style={styles.row}>
        {icon ? (
          <View style={[styles.iconBubble, { backgroundColor: accent + '24' }]}>
            <Icon source={icon} size={17} color={accent} />
          </View>
        ) : null}
        <Text variant="labelMedium" numberOfLines={2} style={{ flex: 1, color: theme.colors.onSurfaceVariant }}>{label}</Text>
      </View>
      <Text variant="titleLarge" numberOfLines={1} adjustsFontSizeToFit style={{ marginTop: space.sm, color: tone === 'negative' ? theme.colors.error : theme.colors.onSurface }}>
        {value}
      </Text>
    </Surface>
  );
}

export function InfoCard({ title, body, icon, children, tone = 'info' }: { title: string; body: string; icon?: string; children?: ReactNode; tone?: 'info' | 'muted' }) {
  const theme = useAppTheme();
  return (
    <Surface style={[styles.card, styles.row, { alignItems: 'flex-start', backgroundColor: tone === 'info' ? theme.colors.secondaryContainer : theme.colors.surfaceVariant }]} elevation={0}>
      {icon ? <View style={{ marginRight: space.md }}><Icon source={icon} size={22} color={theme.colors.primary} /></View> : null}
      <View style={{ flex: 1 }}>
        <Text variant="titleMedium">{title}</Text>
        <Text variant="bodyMedium" style={{ marginTop: space.xs }}>{body}</Text>
        {children ? <View style={{ marginTop: space.sm, alignItems: 'flex-start' }}>{children}</View> : null}
      </View>
    </Surface>
  );
}

export function ErrorBanner({ message, onRetry }: { message?: string | null; onRetry?: () => void }) {
  const theme = useAppTheme();
  const { t } = useTranslation();
  if (!message) return null;
  return (
    <Animated.View entering={FadeIn} exiting={FadeOut}>
      <Surface style={[styles.banner, { backgroundColor: theme.colors.errorContainer }]} elevation={0} accessibilityRole="alert">
        <Icon source="alert-circle-outline" size={20} color={theme.colors.error} />
        <Text variant="bodyMedium" style={{ flex: 1, marginLeft: space.sm, color: theme.colors.onErrorContainer }}>{message}</Text>
        {onRetry ? <Button onPress={onRetry}>{t('action_retry')}</Button> : null}
      </Surface>
    </Animated.View>
  );
}

export function EmptyState({ title, body, icon = 'inbox-outline' }: { title: string; body: string; icon?: string }) {
  const theme = useAppTheme();
  return (
    <View style={{ alignItems: 'center', padding: space.xl }}>
      <View style={[styles.emptyIcon, { backgroundColor: theme.colors.secondaryContainer }]}>
        <Icon source={icon} size={26} color={theme.colors.onSecondaryContainer} />
      </View>
      <Text variant="titleMedium" style={{ textAlign: 'center', marginTop: space.md }}>{title}</Text>
      <Text variant="bodyMedium" style={{ textAlign: 'center', marginTop: space.xs, color: theme.colors.onSurfaceVariant }}>{body}</Text>
    </View>
  );
}

export function LoadingView() {
  const theme = useAppTheme();
  const { t } = useTranslation();
  return (
    <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.background }]} accessibilityLabel={t('loading')}>
      <ActivityIndicator size="large" color={theme.colors.primary} />
    </View>
  );
}

export function ConfirmDialog({ visible, title, body, onConfirm, onDismiss, confirmText, destructive }: {
  visible: boolean; title: string; body: string; onConfirm: () => void; onDismiss: () => void; confirmText?: string; destructive?: boolean;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  return (
    <Portal>
      <Dialog visible={visible} onDismiss={onDismiss}>
        <Dialog.Title>{title}</Dialog.Title>
        <Dialog.Content><Text variant="bodyMedium" style={{ color: destructive ? theme.colors.error : undefined }}>{body}</Text></Dialog.Content>
        <Dialog.Actions>
          <Button onPress={onDismiss}>{t('action_cancel')}</Button>
          <Button mode="contained" buttonColor={destructive ? theme.colors.error : undefined} onPress={onConfirm}>
            {confirmText ?? t('action_confirm')}
          </Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

const styles = StyleSheet.create({
  section: { flexDirection: 'row', alignItems: 'center', marginTop: space.lg, marginBottom: space.sm },
  sectionBar: { width: 4, height: 18, borderRadius: 2, marginRight: space.sm },
  card: { borderRadius: radius.md, padding: space.lg },
  row: { flexDirection: 'row', alignItems: 'center' },
  iconBubble: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', marginRight: space.sm },
  banner: { flexDirection: 'row', alignItems: 'center', padding: space.md, borderRadius: radius.sm, marginVertical: space.sm },
  emptyIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
});
