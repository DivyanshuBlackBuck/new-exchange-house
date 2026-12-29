import React, { useEffect, type ReactNode } from 'react';
import { Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Icon, Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { FadeInDown, FadeInUp, useReducedMotion } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { setStatusBarStyle } from 'expo-status-bar';
import { LinearGradientBand } from './LinearGradientBand';
import { elevation, radius, space, useAppTheme, tracking } from '@/theme/theme';

/**
 * Brand layout for sign-in, sign-up, password reset and account setup: a navy hero with soft depth
 * circles, the logo dropping in, and the form card rising over the hero edge.
 */
export function BrandedForm({ title, subtitle, children }: { title: string; subtitle: string; children?: ReactNode }) {
  const theme = useAppTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  useEffect(() => { setStatusBarStyle('light'); }, []);
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <View style={[StyleSheet.absoluteFill, { height: 330, overflow: 'hidden', borderBottomLeftRadius: 36, borderBottomRightRadius: 36 }]}>
        <LinearGradientBand height={330} />
        <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
          <Circle cx="88%" cy="14%" r="130" fill="rgba(255,255,255,0.06)" />
          <Circle cx="4%" cy="88%" r="90" fill="rgba(54,198,188,0.14)" />
        </Svg>
      </View>
      <ScrollView contentContainerStyle={[styles.scroll, { paddingTop: insets.top + space.xxl }]} keyboardShouldPersistTaps="handled">
        <Animated.View entering={reduced ? undefined : FadeInDown.duration(520).springify().damping(16)} style={{ alignItems: 'center' }}>
          <View style={styles.logoRing}>
            <Image source={require('../../assets/icon.png')} style={styles.logo} accessibilityIgnoresInvertColors />
          </View>
          <Text variant="headlineMedium" style={{ color: theme.ext.onHero, fontWeight: '800', textAlign: 'center', marginTop: space.md, letterSpacing: tracking(-0.5) }}>{t('app_name')}</Text>
          <Text variant="labelMedium" style={{ color: theme.ext.onHeroMuted, marginTop: 2, marginBottom: space.xl, textAlign: 'center' }}>{t('app_tagline')}</Text>
        </Animated.View>
        <Animated.View entering={reduced ? undefined : FadeInUp.delay(120).duration(560).springify().damping(18)}
          style={[styles.card, { backgroundColor: theme.colors.surface, shadowColor: theme.ext.shadow, borderColor: theme.colors.outlineVariant, borderWidth: theme.dark ? StyleSheet.hairlineWidth : 0 }, elevation[3]]}>
          <Text variant="headlineSmall" style={{ fontWeight: '800', letterSpacing: tracking(-0.4) }}>{title}</Text>
          <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant, marginTop: space.xs, marginBottom: space.lg }}>{subtitle}</Text>
          <View>{children}</View>
        </Animated.View>
        <View style={styles.secure}>
          <Icon source="shield-lock-outline" size={14} color={theme.colors.onSurfaceVariant} />
          <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginLeft: 6 }}>{t('auth_secure_note')}</Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scroll: { alignItems: 'center', paddingHorizontal: space.lg, paddingBottom: space.xxl },
  logoRing: { padding: 6, borderRadius: 32, backgroundColor: 'rgba(255,255,255,0.12)' },
  logo: { width: 76, height: 76, borderRadius: 24 },
  card: { width: '100%', maxWidth: 520, borderRadius: radius.lg + 2, padding: space.xl },
  secure: { flexDirection: 'row', alignItems: 'center', marginTop: space.lg },
});
