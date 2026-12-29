import React, { useState, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Button, Dialog, HelperText, Icon, Portal, Surface, Text, TextInput, type TextInputProps } from 'react-native-paper';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { radius, space, useAppTheme, tracking } from '@/theme/theme';
import { CountUp, Floating, PressableScale, SkeletonList, haptic } from './motion';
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
    duplicate_name: 'error_duplicate_name', already_member: 'error_already_member',
    firebase_not_configured: 'error_firebase_not_configured', validation: 'error_invalid_format', unknown: 'error_unknown',
  })[code];

type FieldProps = Omit<TextInputProps, 'error' | 'theme'> & { label: string; errorText?: string; helper?: string; icon?: string };

/**
 * Text input: soft-filled box with a 14 px radius, quiet outline that turns brand blue when focused
 * and red on error; helper/error text only takes space when there is something to say.
 */
export function Field({ errorText, helper, icon, style, ...rest }: FieldProps) {
  const theme = useAppTheme();
  const show = !!(errorText || helper);
  return (
    <View style={[{ marginBottom: show ? 0 : space.xs }, style as StyleProp<ViewStyle>]}>
      <TextInput
        mode="outlined"
        error={!!errorText}
        outlineStyle={{ borderRadius: radius.sm + 2, borderWidth: 1 }}
        outlineColor={theme.colors.outlineVariant}
        activeOutlineColor={theme.colors.secondary}
        style={{ backgroundColor: theme.ext.subtle, fontSize: 15.5 }}
        left={icon ? <TextInput.Icon icon={icon} color={theme.colors.onSurfaceVariant} /> : undefined}
        {...rest}
      />
      {show ? (
        <HelperText type={errorText ? 'error' : 'info'} visible style={{ paddingTop: 2 }}>
          {errorText ?? helper ?? ''}
        </HelperText>
      ) : null}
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
      onPress={() => { haptic(); onPress(); }}
      loading={loading}
      disabled={disabled || loading}
      icon={icon}
      style={[{ borderRadius: radius.sm + 2 }, style]}
      contentStyle={{ minHeight: 54 }}
      labelStyle={{ fontSize: 15.5, fontWeight: '700', letterSpacing: tracking(0.2) }}
      testID={testID}
    >
      {children}
    </Button>
  );
}

/** Section title: bold heading with an optional caption and a right-side action (e.g. "See all"). */
export function SectionHeader({ title, right, caption }: { title: string; right?: ReactNode; caption?: string }) {
  const theme = useAppTheme();
  return (
    <View style={styles.section}>
      <View style={{ flex: 1 }}>
        <Text variant="titleMedium" style={{ color: theme.colors.onBackground, fontWeight: '700', fontSize: 17 }} accessibilityRole="header">{title}</Text>
        {caption ? <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginTop: 1 }}>{caption}</Text> : null}
      </View>
      {right}
    </View>
  );
}

export type Tone = 'neutral' | 'positive' | 'negative' | 'accent';

/**
 * Metric tile: tinted icon, small label, large value. Pass `amount` + `format` for a count-up
 * animation; `value` is the final text (also read by screen readers).
 */
export function StatCard({ label, value, icon, tone = 'neutral', style, amount, format, hint, onPress }: {
  label: string; value: string; icon?: string; tone?: Tone; style?: StyleProp<ViewStyle>; amount?: number; format?: (v: number) => string; hint?: string; onPress?: () => void;
}) {
  const theme = useAppTheme();
  const accent = { neutral: theme.colors.secondary, positive: theme.ext.success, negative: theme.colors.error, accent: theme.ext.accent }[tone];
  const body = (
    <View style={[styles.card, styles.tile, { backgroundColor: theme.colors.surface, borderColor: theme.colors.outlineVariant, shadowColor: theme.ext.shadow }, style]}
      accessible accessibilityLabel={`${label}: ${value}`}>
      <View style={styles.row}>
        {icon ? (
          <View style={[styles.iconBubble, { backgroundColor: accent + '1F' }]}>
            <Icon source={icon} size={16} color={accent} />
          </View>
        ) : null}
        <Text variant="labelMedium" numberOfLines={2} style={{ flex: 1, color: theme.colors.onSurfaceVariant }}>{label}</Text>
      </View>
      {amount !== undefined && format ? (
        <CountUp value={amount} format={format} variant="titleLarge" style={{ marginTop: space.sm, color: tone === 'negative' ? theme.colors.error : theme.colors.onSurface }} />
      ) : (
        <Text variant="titleLarge" numberOfLines={1} adjustsFontSizeToFit style={{ marginTop: space.sm, color: tone === 'negative' ? theme.colors.error : theme.colors.onSurface, fontVariant: ['tabular-nums'] }}>
          {value}
        </Text>
      )}
      {hint ? <Text variant="bodySmall" numberOfLines={2} style={{ color: theme.colors.onSurfaceVariant, marginTop: 2 }}>{hint}</Text> : null}
    </View>
  );
  return onPress ? <PressableScale onPress={onPress} scaleTo={0.97}>{body}</PressableScale> : body;
}

export function InfoCard({ title, body, icon, children, tone = 'info' }: { title: string; body: string; icon?: string; children?: ReactNode; tone?: 'info' | 'muted' }) {
  const theme = useAppTheme();
  return (
    <Surface style={[styles.card, styles.row, { alignItems: 'flex-start', backgroundColor: tone === 'info' ? theme.ext.infoContainer : theme.colors.surfaceVariant }]} elevation={0}>
      {icon ? (
        <View style={[styles.infoIcon, { backgroundColor: tone === 'info' ? theme.colors.secondary + '22' : theme.colors.surface }]}>
          <Icon source={icon} size={20} color={tone === 'info' ? theme.colors.secondary : theme.colors.onSurfaceVariant} />
        </View>
      ) : null}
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

/**
 * Empty state: a layered "illustration" (soft rings + icon tile, gently floating), a clear title and
 * one line of guidance. Optional action (e.g. "Add product").
 */
export function EmptyState({ title, body, icon = 'inbox-outline', action }: { title: string; body: string; icon?: string; action?: ReactNode }) {
  const theme = useAppTheme();
  return (
    <Animated.View entering={FadeIn.duration(400)} style={{ alignItems: 'center', paddingVertical: space.xxl, paddingHorizontal: space.xl }}>
      <Floating>
        <View style={[styles.emptyRing, { backgroundColor: theme.colors.secondary + '0F' }]}>
          <View style={[styles.emptyRing2, { backgroundColor: theme.colors.secondary + '17' }]}>
            <View style={[styles.emptyIcon, { backgroundColor: theme.colors.surface, shadowColor: theme.ext.shadow }]}>
              <Icon source={icon} size={28} color={theme.colors.secondary} />
            </View>
          </View>
        </View>
      </Floating>
      <Text variant="titleMedium" style={{ textAlign: 'center', marginTop: space.lg, fontWeight: '700' }}>{title}</Text>
      {body ? <Text variant="bodyMedium" style={{ textAlign: 'center', marginTop: space.xs, color: theme.colors.onSurfaceVariant, maxWidth: 320 }}>{body}</Text> : null}
      {action ? <View style={{ marginTop: space.lg }}>{action}</View> : null}
    </Animated.View>
  );
}

/** Loading state: skeleton rows by default (or a spinner for tiny areas). */
export function LoadingView({ spinner, tiles }: { spinner?: boolean; tiles?: boolean } = {}) {
  const theme = useAppTheme();
  const { t } = useTranslation();
  if (!spinner) return <View style={{ flex: 1, backgroundColor: theme.colors.background }} accessibilityLabel={t('loading')}><SkeletonList tiles={tiles} /></View>;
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
      <Dialog visible={visible} onDismiss={onDismiss} style={{ backgroundColor: theme.colors.surface }}>
        <Dialog.Icon icon={destructive ? 'alert-outline' : 'help-circle-outline'} color={destructive ? theme.colors.error : theme.colors.secondary} />
        <Dialog.Title style={{ textAlign: 'center', fontWeight: '700' }}>{title}</Dialog.Title>
        <Dialog.Content><Text variant="bodyMedium" style={{ textAlign: 'center', color: theme.colors.onSurfaceVariant }}>{body}</Text></Dialog.Content>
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
  section: { flexDirection: 'row', alignItems: 'center', marginTop: space.lg, marginBottom: space.xs },
  infoIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginRight: space.md },
  emptyRing: { width: 120, height: 120, borderRadius: 60, alignItems: 'center', justifyContent: 'center' },
  emptyRing2: { width: 88, height: 88, borderRadius: 44, alignItems: 'center', justifyContent: 'center' },
  card: { borderRadius: radius.md, padding: space.lg },
  tile: { borderWidth: StyleSheet.hairlineWidth, shadowOpacity: 0.06, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 2, padding: space.md + 2 },
  row: { flexDirection: 'row', alignItems: 'center' },
  iconBubble: { width: 30, height: 30, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginRight: space.sm },
  banner: { flexDirection: 'row', alignItems: 'center', padding: space.md, borderRadius: radius.sm, marginVertical: space.sm },
  emptyIcon: { width: 58, height: 58, borderRadius: 19, alignItems: 'center', justifyContent: 'center', shadowOpacity: 0.1, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 3 },
});
