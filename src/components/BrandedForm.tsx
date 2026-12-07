import React, { type ReactNode } from 'react';
import { Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Surface, Text } from 'react-native-paper';
import { LinearGradientBand } from './LinearGradientBand';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { palette } from '@/theme/colors';
import { radius, space, useAppTheme } from '@/theme/theme';

/** Brand header + card layout shared by sign-in, registration and business setup. */
export function BrandedForm({ title, subtitle, children }: { title: string; subtitle: string; children?: ReactNode }) {
  const theme = useAppTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <LinearGradientBand height={280} />
      <ScrollView contentContainerStyle={[styles.scroll, { paddingTop: insets.top + space.xl }]} keyboardShouldPersistTaps="handled">
        <Image source={require('../../assets/icon.png')} style={styles.logo} accessibilityIgnoresInvertColors />
        <Text variant="headlineMedium" style={{ color: palette.gold, textAlign: 'center' }}>{t('app_name')}</Text>
        <Text variant="labelMedium" style={{ color: '#FFFFFFD9', marginBottom: space.xl }}>{t('app_tagline')}</Text>
        <Surface style={[styles.card, { backgroundColor: theme.colors.surface }]} elevation={3}>
          <Text variant="headlineSmall">{title}</Text>
          <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant, marginTop: space.xs, marginBottom: space.lg }}>{subtitle}</Text>
          <View>{children}</View>
        </Surface>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scroll: { alignItems: 'center', paddingHorizontal: space.lg, paddingBottom: space.xxl },
  logo: { width: 84, height: 84, borderRadius: 24, marginBottom: space.sm },
  card: { width: '100%', maxWidth: 520, borderRadius: radius.lg, padding: space.xl },
});
