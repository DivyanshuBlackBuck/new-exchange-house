import React, { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { FlatList, KeyboardAvoidingView, RefreshControl, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { Extrapolation, FadeInUp, interpolate, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import {
  Button, Dialog, Divider, Icon, IconButton, Portal, Searchbar, Snackbar, Text, TouchableRipple,
} from 'react-native-paper';
import DateTimePicker from '@react-native-community/datetimepicker';
import { router, useFocusEffect } from 'expo-router';
import { setStatusBarStyle } from 'expo-status-bar';
import Svg, { Circle, Defs, LinearGradient as SvgGradient, Rect, Stop } from 'react-native-svg';
import { useBiz } from '@/hooks/useBiz';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { elevation, radius, space, useAppTheme } from '@/theme/theme';
import { FadeInItem, PressableScale, SegmentedSlider, haptic } from './motion';
import { useSession } from '@/stores/sessionStore';
import { retryFailedAndSync, useSyncStatus } from '@/services/sync/syncService';
import { TENDER_METHODS, type Division, type PaymentMethod } from '@/features/accounting/ledger';
import type { DivisionView } from '@/stores/divisionStore';
import { Field, MoneyField } from './ui';
import type { Payment } from '@/features/accounting/postingRules';
import { formatINR, parseRupees, sub, sumBy, type Paise } from '@/utils/money';
import {
  type DateRange, type EpochDay, dayRange, epochDayOf, financialYearRange, formatDay, monthRange, toParts, todayEpochDay, weekRange,
} from '@/utils/dates';

export const MAX_W = 760;

/**
 * Pull-to-refresh: asks the sync engine to upload/download now and waits (briefly) for it to
 * finish. Screens read SQLite live, so whatever arrives appears by itself.
 */
export function useSyncRefresh(): [boolean, () => Promise<void>] {
  const bid = useSession((s) => s.session?.business?.id);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    if (!bid || refreshing) return;
    setRefreshing(true);
    haptic('tap');
    try {
      await retryFailedAndSync(bid);
      const until = Date.now() + 8000;
      await new Promise((r) => setTimeout(r, 400));
      while (useSyncStatus.getState().running && Date.now() < until) await new Promise((r) => setTimeout(r, 250));
    } finally {
      setRefreshing(false);
    }
  };
  return [refreshing, refresh];
}

/** True inside a screen's navy hero (header buttons switch to the dashboard's translucent style). */
const OnHero = createContext(false);
/** Set by <DivisionBar/> anywhere inside a Screen: the switcher is then shown in the hero, like the dashboard. */
type HeroDivision = { note: boolean } | null;
const HeroDivisionCtx = createContext<((v: HeroDivision) => void) | null>(null);
export const useHeroDivision = () => useContext(HeroDivisionCtx);

/** Round icon button. In a hero it is translucent white (as on the dashboard); elsewhere a raised surface. */
export function HeaderButton({ icon, onPress, label, tint }: { icon: string; onPress: () => void; label: string; tint?: string }) {
  const theme = useAppTheme();
  const onHero = useContext(OnHero);
  return (
    <PressableScale onPress={onPress} scaleTo={0.9} accessibilityLabel={label}
      style={[styles.headerBtn, onHero ? { backgroundColor: 'rgba(255,255,255,0.14)' } : [{ backgroundColor: theme.colors.surface, shadowColor: theme.ext.shadow }, elevation[1]]]}>
      <Icon source={icon} size={20} color={onHero ? '#FFFFFF' : tint ?? theme.colors.onSurface} />
    </PressableScale>
  );
}

/** The dashboard's hero background: navy gradient with soft translucent circles for depth. */
export function HeroBackground({ height }: { height?: number }) {
  const [a, b, c] = useAppTheme().ext.hero;
  // Drawn at the hero's measured height: an SVG does not re-measure itself when the hero grows.
  return (
    <Svg key={height ?? 0} style={[StyleSheet.absoluteFill, height ? { height } : null]} height={height ?? '100%'} width="100%" pointerEvents="none">
      <Defs>
        <SvgGradient id="hero" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={a} />
          <Stop offset="0.55" stopColor={b} />
          <Stop offset="1" stopColor={c} />
        </SvgGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#hero)" />
      <Circle cx="92%" cy="8%" r="120" fill="rgba(255,255,255,0.06)" />
      <Circle cx="102%" cy="70%" r="70" fill="rgba(54,198,188,0.12)" />
      <Circle cx="-6%" cy="100%" r="110" fill="rgba(255,255,255,0.045)" />
    </Svg>
  );
}

/** Division switcher shown inside a hero (same control as the dashboard's). */
function HeroDivisionSwitcher({ note }: { note: boolean }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const biz = useBiz();
  return (
    <View style={{ marginTop: space.md, gap: space.xs }}>
      {biz.views.length > 1
        ? <DivisionSwitcher value={biz.view} views={biz.views} onChange={biz.setView} onDark compact />
        : <View style={{ alignSelf: 'flex-start', backgroundColor: 'rgba(255,255,255,0.92)', borderRadius: radius.pill, padding: 2 }}><DivisionChip division={biz.allowed[0] ?? null} /></View>}
      {note && biz.division ? <Text variant="bodySmall" style={{ color: theme.ext.onHeroMuted }}>{t('division_money_note')}</Text> : null}
    </View>
  );
}

/**
 * Standard page, styled after the dashboard: a navy gradient hero (with the same depth circles)
 * carries the round back/action buttons, a bold white title and, when the screen has one, the
 * division switcher. As you scroll the hero moves away and a solid navy bar with the small title
 * fades in. Light/dark both keep the navy hero (as the dashboard does). Pull down to sync;
 * optional sticky footer and floating action.
 */
export function Screen({ title, subtitle, children, actions, back = true, scroll = true, footer, fab, padded = true, header, refreshable = true }: {
  title: string; subtitle?: string; children: ReactNode; actions?: ReactNode; back?: boolean; scroll?: boolean; footer?: ReactNode; fab?: ReactNode; padded?: boolean;
  /** Pinned content under the hero (e.g. a filter row). */
  header?: ReactNode;
  /** Pull down to sync (default on for scrolling screens). */
  refreshable?: boolean;
}) {
  const theme = useAppTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const y = useSharedValue(0);
  const [refreshing, refresh] = useSyncRefresh();
  const [heroDivision, setHeroDivision] = useState<HeroDivision>(null);
  const [heroH, setHeroH] = useState(0);
  const onScroll = useAnimatedScrollHandler((e) => { y.value = e.contentOffset.y; });
  // Navy hero in both themes → light status-bar icons, like the dashboard.
  useFocusEffect(useCallback(() => { setStatusBarStyle('light'); }, []));
  const BAR = 52;
  const small = useAnimatedStyle(() => ({ opacity: interpolate(y.value, [40, 80], [0, 1], Extrapolation.CLAMP),
    transform: [{ translateY: interpolate(y.value, [40, 80], [6, 0], Extrapolation.CLAMP) }] }));
  const barBg = useAnimatedStyle(() => ({ opacity: interpolate(y.value, [20, 70], [0, 1], Extrapolation.CLAMP) }));
  const body = { paddingHorizontal: padded ? space.lg : 0, paddingTop: space.lg, paddingBottom: space.xxl * 2 + (fab ? 64 : 0), alignSelf: 'center' as const, width: '100%' as const, maxWidth: MAX_W, gap: space.md };
  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/dashboard'));
  const buttons = (titleNode: ReactNode) => (
    <OnHero.Provider value>
      <View style={{ width: '100%', maxWidth: MAX_W + space.lg * 2, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.md, minHeight: back || actions ? BAR : space.sm, gap: space.sm }}>
        {back ? <HeaderButton icon="arrow-left" onPress={goBack} label={t('action_back')} /> : null}
        <View style={{ flex: 1 }}>{titleNode}</View>
        {actions ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>{actions}</View> : null}
      </View>
    </OnHero.Provider>
  );
  const hero = (topPad: number, withButtons: boolean) => (
    <View style={[styles.hero, { paddingTop: topPad }]} onLayout={(e) => { const h = Math.round(e.nativeEvent.layout.height); if (h !== heroH) setHeroH(h); }}>
      <HeroBackground height={heroH || undefined} />
      {withButtons ? buttons(null) : null}
      <View style={{ width: '100%', maxWidth: MAX_W, alignSelf: 'center', paddingHorizontal: space.lg, paddingTop: withButtons && (back || actions) ? space.sm : space.xs }}>
        <Text variant="headlineMedium" accessibilityRole="header" numberOfLines={2} style={{ color: theme.ext.onHero, fontWeight: '800', letterSpacing: -0.5 }}>{title}</Text>
        {subtitle ? <Text variant="bodyMedium" numberOfLines={2} style={{ color: theme.ext.onHeroMuted, marginTop: 2 }}>{subtitle}</Text> : null}
        {heroDivision ? <HeroDivisionSwitcher note={heroDivision.note} /> : null}
      </View>
    </View>
  );
  return (
    <HeroDivisionCtx.Provider value={setHeroDivision}>
      <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
        {scroll ? (
          <>
            <KeyboardAvoidingView style={{ flex: 1 }} behavior="height">
              <Animated.ScrollView contentContainerStyle={{ paddingBottom: 0 }} keyboardShouldPersistTaps="handled" onScroll={onScroll} scrollEventThrottle={16}
                refreshControl={refreshable ? <RefreshControl refreshing={refreshing} onRefresh={refresh} progressViewOffset={insets.top + BAR} colors={[theme.colors.primary]} progressBackgroundColor={theme.colors.surface} tintColor="#FFFFFF" /> : undefined}>
                {hero(insets.top + space.xs + (back || actions ? BAR : 0), false)}
                {header}
                <View style={body}>{children}</View>
              </Animated.ScrollView>
              {footer ? (
                <View style={[styles.footer, { paddingBottom: space.sm + insets.bottom, backgroundColor: theme.colors.surface, borderTopColor: theme.colors.outlineVariant, shadowColor: theme.ext.shadow }]}>
                  <View style={{ width: '100%', maxWidth: MAX_W, alignSelf: 'center' }}>{footer}</View>
                </View>
              ) : null}
            </KeyboardAvoidingView>
            {/* Sticky bar over the hero: transparent at the top, solid navy with the small title once scrolled. */}
            <View style={[styles.bar, { paddingTop: insets.top + space.xs }]} pointerEvents="box-none">
              <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: theme.ext.hero[0], borderBottomLeftRadius: 0 }, barBg]} pointerEvents="none" />
              {buttons(
                <Animated.Text numberOfLines={1} style={[{ fontSize: 17, fontWeight: '800', letterSpacing: -0.2, color: theme.ext.onHero, marginLeft: back ? 0 : space.xs }, small]}>{title}</Animated.Text>,
              )}
            </View>
          </>
        ) : (
          <>
            {hero(insets.top + space.xs, true)}
            {header}
            <KeyboardAvoidingView style={{ flex: 1 }} behavior="height">
              <View style={{ flex: 1, width: '100%', maxWidth: MAX_W, alignSelf: 'center', paddingTop: space.md }}>{children}</View>
              {footer ? (
                <View style={[styles.footer, { paddingBottom: space.sm + insets.bottom, backgroundColor: theme.colors.surface, borderTopColor: theme.colors.outlineVariant, shadowColor: theme.ext.shadow }]}>
                  <View style={{ width: '100%', maxWidth: MAX_W, alignSelf: 'center' }}>{footer}</View>
                </View>
              ) : null}
            </KeyboardAvoidingView>
          </>
        )}
        {fab}
      </View>
    </HeroDivisionCtx.Provider>
  );
}

/**
 * Surface for grouped content. No border in light mode (soft shadow does the separation); a
 * hairline in dark mode where shadows don't show. `tone` tints it for highlighted blocks.
 */
export function Card({ children, style, onPress, title, right, flush, subtitle, tone }: {
  children?: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; title?: string; right?: ReactNode; flush?: boolean; subtitle?: string;
  tone?: 'info' | 'positive' | 'warning' | 'negative';
}) {
  const theme = useAppTheme();
  const bg = tone ? { info: theme.ext.infoContainer, positive: theme.ext.positiveContainer, warning: theme.ext.warningContainer, negative: theme.ext.negativeContainer }[tone] : theme.colors.surface;
  const inner = (
    <View style={{ padding: flush ? 0 : space.lg }}>
      {title ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: space.md, paddingHorizontal: flush ? space.lg : 0, paddingTop: flush ? space.lg : 0 }}>
          <View style={{ flex: 1 }}>
            <Text variant="titleMedium" style={{ fontWeight: '800', letterSpacing: -0.2 }}>{title}</Text>
            {subtitle ? <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginTop: 1 }}>{subtitle}</Text> : null}
          </View>
          {right}
        </View>
      ) : null}
      {children}
    </View>
  );
  const box = [{ borderRadius: radius.lg, backgroundColor: bg, borderWidth: theme.dark ? StyleSheet.hairlineWidth : 0, borderColor: theme.colors.outlineVariant,
    shadowColor: theme.ext.shadow, ...(tone ? {} : elevation[1]), overflow: 'hidden' as const }, style];
  return onPress ? <PressableScale onPress={onPress} scaleTo={0.985} style={box}>{inner}</PressableScale> : <View style={box}>{inner}</View>;
}

/** Search box for list screens: soft surface, rounded, no elevation. */
export function SearchField({ value, onChangeText, placeholder, onSubmitEditing, style }: {
  value: string; onChangeText: (v: string) => void; placeholder: string; onSubmitEditing?: () => void; style?: StyleProp<ViewStyle>;
}) {
  const theme = useAppTheme();
  return (
    <Searchbar value={value} onChangeText={onChangeText} placeholder={placeholder} onSubmitEditing={onSubmitEditing} elevation={0}
      style={[{ backgroundColor: theme.colors.surface, borderRadius: radius.sm + 2, height: 48, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }, style]}
      inputStyle={{ minHeight: 48, fontSize: 15 }} iconColor={theme.colors.onSurfaceVariant} placeholderTextColor={theme.colors.onSurfaceVariant} />
  );
}

/** Primary floating action: a pill with icon + label that springs in and presses with a tick. */
export function Fab({ icon, label, onPress }: { icon: string; label: string; onPress: () => void }) {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  return (
    <Animated.View entering={FadeInUp.delay(200).springify().damping(16)} style={{ position: 'absolute', right: space.lg, bottom: space.lg + Math.max(0, insets.bottom - 8) }}>
      <PressableScale onPress={onPress} scaleTo={0.94} accessibilityLabel={label}
        style={[styles.fab, { backgroundColor: theme.colors.primary, shadowColor: theme.colors.primary }, elevation[2]]}>
        <Icon source={icon} size={20} color={theme.colors.onPrimary} />
        <Text variant="labelLarge" style={{ color: theme.colors.onPrimary, fontWeight: '700', marginLeft: space.sm, fontSize: 14.5 }}>{label}</Text>
      </PressableScale>
    </Animated.View>
  );
}

/**
 * A row of headline figures on one surface, styled like the dashboard's KPI panel: muted label
 * (optionally with a tinted icon tile) over a bold figure; hairlines separate the figures.
 */
export function SummaryStrip({ items }: { items: { label: string; value: string; tone?: 'positive' | 'negative' | 'warning'; icon?: string }[] }) {
  const theme = useAppTheme();
  const color = (tone?: string) => (tone === 'positive' ? theme.ext.success : tone === 'negative' ? theme.colors.error : tone === 'warning' ? theme.ext.warning : theme.colors.onSurface);
  return (
    <View style={[styles.strip, { backgroundColor: theme.colors.surface, shadowColor: theme.ext.shadow, borderColor: theme.colors.outlineVariant, borderWidth: theme.dark ? StyleSheet.hairlineWidth : 0 }, elevation[1]]}>
      {items.map((x, i) => (
        <React.Fragment key={x.label}>
          {i > 0 ? <View style={{ width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: theme.colors.outlineVariant }} /> : null}
          <View style={{ flex: 1, paddingHorizontal: space.md }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              {x.icon ? (
                <View style={{ width: 22, height: 22, borderRadius: 8, backgroundColor: theme.ext.chart[i % theme.ext.chart.length] + '1C', alignItems: 'center', justifyContent: 'center', marginRight: 6 }}>
                  <Icon source={x.icon} size={13} color={theme.ext.chart[i % theme.ext.chart.length]} />
                </View>
              ) : null}
              <Text variant="labelMedium" numberOfLines={1} style={{ flex: 1, color: theme.colors.onSurfaceVariant }}>{x.label}</Text>
            </View>
            <Text variant="titleLarge" numberOfLines={1} adjustsFontSizeToFit style={{ fontWeight: '800', color: color(x.tone), fontVariant: ['tabular-nums'], marginTop: 4 }}>{x.value}</Text>
          </View>
        </React.Fragment>
      ))}
    </View>
  );
}

/**
 * Row of primary actions on a detail page (Sell · Adjust · Repair…): equal-width icon buttons. The
 * first one (`primary`) is filled; the rest are quiet. Disabled ones are omitted by the caller.
 */
export function ActionBar({ actions }: { actions: { key: string; icon: string; label: string; onPress: () => void; primary?: boolean; danger?: boolean }[] }) {
  const theme = useAppTheme();
  if (!actions.length) return null;
  return (
    <View style={{ flexDirection: 'row', gap: space.sm }}>
      {actions.map((a) => {
        const fg = a.primary ? theme.colors.onPrimary : a.danger ? theme.colors.error : theme.colors.primary;
        return (
          <PressableScale key={a.key} onPress={a.onPress} scaleTo={0.95} accessibilityLabel={a.label}
            style={[styles.action, a.primary ? { backgroundColor: theme.colors.primary } : { backgroundColor: theme.colors.surface, borderColor: theme.colors.outlineVariant, borderWidth: StyleSheet.hairlineWidth }]}>
            <Icon source={a.icon} size={20} color={fg} />
            <Text variant="labelMedium" numberOfLines={1} style={{ color: fg, fontWeight: '700', marginTop: 4 }}>{a.label}</Text>
          </PressableScale>
        );
      })}
    </View>
  );
}

/** Vertical timeline row (stock history, statement lines): dot + connector, title/sub, right value. */
export function TimelineRow({ title, subtitle, right, tone, last, onPress }: {
  title: string; subtitle?: string; right?: string; tone?: 'positive' | 'negative' | 'neutral'; last?: boolean; onPress?: () => void;
}) {
  const theme = useAppTheme();
  const c = tone === 'positive' ? theme.ext.success : tone === 'negative' ? theme.colors.error : theme.colors.secondary;
  const body = (
    <View style={{ flexDirection: 'row', paddingHorizontal: space.lg }}>
      <View style={{ width: 18, alignItems: 'center' }}>
        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c, marginTop: 18, borderWidth: 2, borderColor: theme.colors.surface }} />
        {!last ? <View style={{ flex: 1, width: 2, backgroundColor: theme.colors.outlineVariant, marginTop: 2 }} /> : null}
      </View>
      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingVertical: space.md, marginLeft: space.sm }}>
        <View style={{ flex: 1 }}>
          <Text variant="titleSmall" numberOfLines={1}>{title}</Text>
          {subtitle ? <Text variant="bodySmall" numberOfLines={1} style={{ color: theme.colors.onSurfaceVariant }}>{subtitle}</Text> : null}
        </View>
        {right ? <Text variant="titleSmall" style={{ color: c, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{right}</Text> : null}
      </View>
    </View>
  );
  return onPress ? <TouchableRipple onPress={onPress} rippleColor={theme.colors.primary + '14'}>{body}</TouchableRipple> : body;
}

/** Label / value line (amounts right-aligned). */
export function KV({ label, value, bold, tone, note }: { label: string; value: string; bold?: boolean; tone?: 'positive' | 'negative' | 'muted'; note?: string }) {
  const theme = useAppTheme();
  const color = tone === 'positive' ? theme.ext.success : tone === 'negative' ? theme.colors.error : tone === 'muted' ? theme.colors.onSurfaceVariant : theme.colors.onSurface;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 3 }}>
      <View style={{ flex: 1, paddingRight: space.sm }}>
        <Text variant={bold ? 'titleSmall' : 'bodyMedium'} style={{ color: theme.colors.onSurfaceVariant }}>{label}</Text>
        {note ? <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{note}</Text> : null}
      </View>
      <Text variant={bold ? 'titleMedium' : 'bodyMedium'} style={{ color, fontVariant: ['tabular-nums'] }} selectable>{value}</Text>
    </View>
  );
}

type RowTone = 'positive' | 'negative' | 'warning' | 'muted';

/** Coloured initials avatar (people, parties). The colour is stable per name. */
export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  const theme = useAppTheme();
  const palette = theme.ext.chart;
  const initials = name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const c = palette[h % palette.length];
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2.6, backgroundColor: c + '22', alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: c, fontWeight: '800', fontSize: size * 0.36 }}>{initials}</Text>
    </View>
  );
}

/**
 * One line of a list: tinted icon tile (or avatar), title + subtitle, right-aligned amount with an
 * optional caption, and a chevron when it opens something.
 */
export function ListRow({ title, subtitle, right, rightSub, onPress, icon, tone, strike, below, avatar, iconTone }: {
  title: string; subtitle?: string; right?: string; rightSub?: string; onPress?: () => void; icon?: string;
  tone?: RowTone; strike?: boolean;
  /** Extra content under the subtitle (e.g. a division chip). */
  below?: ReactNode;
  /** Show initials of this name instead of an icon. */
  avatar?: string;
  /** Colour of the icon tile (defaults to brand blue). */
  iconTone?: 'info' | 'positive' | 'negative' | 'warning' | 'accent' | 'neutral';
}) {
  const theme = useAppTheme();
  const toneColor = tone === 'positive' ? theme.ext.success : tone === 'negative' ? theme.colors.error : tone === 'warning' ? theme.ext.warning : tone === 'muted' ? theme.colors.onSurfaceVariant : undefined;
  const tile = { info: [theme.ext.infoContainer, theme.colors.secondary], positive: [theme.ext.positiveContainer, theme.ext.success], negative: [theme.ext.negativeContainer, theme.colors.error],
    warning: [theme.ext.warningContainer, theme.ext.warning], accent: [theme.ext.accentContainer, theme.ext.accent], neutral: [theme.colors.surfaceVariant, theme.colors.onSurfaceVariant] }[iconTone ?? 'info'];
  const content = (
    <View style={styles.row}>
      {avatar !== undefined ? <Avatar name={avatar} /> : icon ? (
        <View style={[styles.bubble, { backgroundColor: tile[0] }]}>
          <Icon source={icon} size={19} color={tile[1]} />
        </View>
      ) : null}
      <View style={{ flex: 1, marginLeft: icon || avatar !== undefined ? space.md : 0 }}>
        <Text variant="titleSmall" numberOfLines={1} style={{ textDecorationLine: strike ? 'line-through' : 'none', color: strike ? theme.colors.onSurfaceVariant : theme.colors.onSurface }}>{title}</Text>
        {subtitle ? <Text variant="bodySmall" numberOfLines={2} style={{ color: theme.colors.onSurfaceVariant, marginTop: 1 }}>{subtitle}</Text> : null}
        {below ? <View style={{ marginTop: 5 }}>{below}</View> : null}
      </View>
      {right !== undefined ? (
        <View style={{ alignItems: 'flex-end', marginLeft: space.sm, maxWidth: '42%' }}>
          <Text variant="titleSmall" numberOfLines={1} style={{ color: toneColor ?? theme.colors.onSurface, fontWeight: '700', fontVariant: ['tabular-nums'], textDecorationLine: strike ? 'line-through' : 'none' }}>{right}</Text>
          {rightSub ? <Text variant="bodySmall" numberOfLines={1} style={{ color: toneColor ?? theme.colors.onSurfaceVariant, marginTop: 1 }}>{rightSub}</Text> : null}
        </View>
      ) : null}
      {onPress ? <Icon source="chevron-right" size={18} color={theme.colors.outline} /> : null}
    </View>
  );
  return onPress
    ? <TouchableRipple onPress={onPress} rippleColor={theme.colors.primary + '14'} accessibilityRole="button" accessibilityLabel={`${title} ${right ?? ''}`}>{content}</TouchableRipple>
    : content;
}

/**
 * One item of a long (virtualised) list drawn as a single grouped surface: the first item rounds
 * the top corners, the last the bottom ones, and inset hairlines separate the rows.
 */
export function GroupedItem({ index, count, children }: { index: number; count: number; children: ReactNode }) {
  const theme = useAppTheme();
  const first = index === 0, last = index === count - 1;
  return (
    <FadeInItem index={index}>
      <View style={{ backgroundColor: theme.colors.surface, overflow: 'hidden',
        borderTopLeftRadius: first ? radius.lg : 0, borderTopRightRadius: first ? radius.lg : 0,
        borderBottomLeftRadius: last ? radius.lg : 0, borderBottomRightRadius: last ? radius.lg : 0 }}>
        {!first ? <View style={{ height: StyleSheet.hairlineWidth, marginLeft: 68, backgroundColor: theme.colors.outlineVariant }} /> : null}
        {children}
      </View>
    </FadeInItem>
  );
}

/** A list inside a card with dividers. */
export function ListCard<T>({ items, render, empty, keyOf }: { items: T[]; render: (t: T) => ReactNode; empty?: ReactNode; keyOf: (t: T) => string }) {
  const theme = useAppTheme();
  if (!items.length) return <>{empty ?? null}</>;
  return (
    <View style={{ borderRadius: radius.lg, backgroundColor: theme.colors.surface, overflow: 'hidden', borderWidth: theme.dark ? StyleSheet.hairlineWidth : 0,
      borderColor: theme.colors.outlineVariant, shadowColor: theme.ext.shadow, ...elevation[1] }}>
      {items.map((it, i) => (
        <FadeInItem key={keyOf(it)} index={i}>
          {i > 0 ? <Divider style={{ marginLeft: 68, backgroundColor: theme.colors.outlineVariant }} /> : null}
          {render(it)}
        </FadeInItem>
      ))}
    </View>
  );
}

/**
 * Filter / option pills. The selected pill is filled (brand), others are quiet; a press springs and
 * ticks. Scrolls horizontally when there are many.
 */
export function ChipTabs<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string; icon?: string }[]; onChange: (v: T) => void }) {
  const theme = useAppTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm, paddingVertical: space.xs }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <PressableScale key={o.value} onPress={() => onChange(o.value)} scaleTo={0.94} accessibilityRole="tab"
            style={[styles.pill, on ? { backgroundColor: theme.colors.primary } : { backgroundColor: theme.colors.surface, borderColor: theme.colors.outlineVariant, borderWidth: StyleSheet.hairlineWidth }]}>
            {o.icon ? <Icon source={o.icon} size={16} color={on ? theme.colors.onPrimary : theme.colors.onSurfaceVariant} /> : null}
            <Text variant="labelLarge" style={{ color: on ? theme.colors.onPrimary : theme.colors.onSurface, fontWeight: on ? '700' : '600' }}>{o.label}</Text>
          </PressableScale>
        );
      })}
    </ScrollView>
  );
}

export function StatusChip({ label, tone = 'neutral' }: { label: string; tone?: 'neutral' | 'positive' | 'warning' | 'negative' | 'info' }) {
  const theme = useAppTheme();
  const bg = { neutral: theme.colors.surfaceVariant, positive: theme.ext.positiveContainer, warning: theme.ext.warningContainer, negative: theme.ext.negativeContainer, info: theme.ext.infoContainer }[tone];
  const fg = { neutral: theme.colors.onSurfaceVariant, positive: theme.ext.success, warning: theme.ext.warning, negative: theme.colors.error, info: theme.colors.secondary }[tone];
  return (
    <View style={{ backgroundColor: bg, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: fg }} />
      <Text variant="labelSmall" style={{ color: fg, fontWeight: '700' }}>{label}</Text>
    </View>
  );
}

/** Tappable field that opens something (date picker, list picker). */
export function SelectField({ label, value, onPress, icon = 'menu-down', errorText, disabled }: { label: string; value: string; onPress: () => void; icon?: string; errorText?: string; disabled?: boolean }) {
  return (
    <TouchableRipple onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={`${label}: ${value}`}>
      <View pointerEvents="none">
        <Field label={label} value={value} editable={false} right={undefined} icon={icon} errorText={errorText} />
      </View>
    </TouchableRipple>
  );
}

export const dayFromDate = (d: Date) => epochDayOf(d.getFullYear(), d.getMonth() + 1, d.getDate());
const dateFromDay = (day: EpochDay) => { const p = toParts(day); return new Date(p.year, p.month - 1, p.day); };

export function DateField({ label, value, onChange, max = todayEpochDay(), min, errorText }: { label: string; value: EpochDay; onChange: (d: EpochDay) => void; max?: EpochDay | null; min?: EpochDay; errorText?: string }) {
  const { i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <SelectField label={label} value={formatDay(value, i18n.language)} onPress={() => setOpen(true)} icon="calendar-month-outline" errorText={errorText} />
      {open ? (
        <DateTimePicker value={dateFromDay(value)} mode="date" maximumDate={max === null ? undefined : dateFromDay(max)} minimumDate={min !== undefined ? dateFromDay(min) : undefined}
          onChange={(e, d) => { setOpen(false); if (e.type === 'set' && d) onChange(dayFromDate(d)); }} />
      ) : null}
    </>
  );
}

export interface PickItem { key: string; title: string; subtitle?: string; right?: string; search?: string }

/** Searchable list dialog (products, customers, categories…). */
export function PickerDialog({ visible, title, items, onPick, onDismiss, onCreate, createLabel }: {
  visible: boolean; title: string; items: PickItem[]; onPick: (key: string) => void; onDismiss: () => void; onCreate?: (q: string) => void; createLabel?: string;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const [q, setQ] = useState('');
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? items.filter((i) => `${i.title} ${i.subtitle ?? ''} ${i.search ?? ''}`.toLowerCase().includes(s)) : items;
  }, [items, q]);
  return (
    <Portal>
      <Dialog visible={visible} onDismiss={() => { setQ(''); onDismiss(); }} style={{ maxHeight: '85%' }}>
        <Dialog.Title>{title}</Dialog.Title>
        <View style={{ paddingHorizontal: space.lg }}>
          <Searchbar value={q} onChangeText={setQ} placeholder={t('search')} style={{ marginBottom: space.sm }} autoFocus={false} />
        </View>
        <Dialog.ScrollArea style={{ paddingHorizontal: 0, maxHeight: 420 }}>
          <FlatList
            data={filtered}
            keyExtractor={(i) => i.key}
            keyboardShouldPersistTaps="handled"
            ItemSeparatorComponent={Divider}
            ListEmptyComponent={<Text style={{ padding: space.lg, color: theme.colors.onSurfaceVariant }}>{t('no_results')}</Text>}
            renderItem={({ item }) => <ListRow title={item.title} subtitle={item.subtitle} right={item.right} onPress={() => { setQ(''); onPick(item.key); }} />}
          />
        </Dialog.ScrollArea>
        <Dialog.Actions>
          {onCreate ? <Button icon="plus" onPress={() => { onCreate(q); setQ(''); }}>{createLabel ?? t('action_add')}</Button> : null}
          <Button onPress={() => { setQ(''); onDismiss(); }}>{t('action_close')}</Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

export const methodLabel = (m: PaymentMethod) => `method_${m}` as const;

export function MethodChips({ value, onChange, methods = TENDER_METHODS }: { value: PaymentMethod; onChange: (m: PaymentMethod) => void; methods?: PaymentMethod[] }) {
  const { t } = useTranslation();
  const icons: Record<PaymentMethod, string> = { cash: 'cash', upi: 'cellphone', card: 'credit-card-outline', bank: 'bank-outline' };
  return <ChipTabs value={value} onChange={onChange} options={methods.map((m) => ({ value: m, label: t(methodLabel(m)), icon: icons[m] }))} />;
}

export interface PaymentRow { method: PaymentMethod; amount: string }
/** Parses editor rows; null if any amount is invalid. Empty amounts are skipped. */
export function rowsToPayments(rows: PaymentRow[]): Payment[] | null {
  const out: Payment[] = [];
  for (const r of rows) {
    if (!r.amount.trim()) continue;
    const v = parseRupees(r.amount);
    if (v === null) return null;
    if (v > 0) out.push({ method: r.method, amount: v });
  }
  return out;
}

/** Split payment editor (cash + UPI + card…). Shows paid and balance against `total`. */
export function PaymentsEditor({ rows, onChange, total, label, allowCredit = true, methods }: {
  rows: PaymentRow[]; onChange: (r: PaymentRow[]) => void; total?: Paise; label?: string; allowCredit?: boolean; methods?: PaymentMethod[];
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const parsed = rowsToPayments(rows);
  const paid = parsed ? sumBy(parsed, (p) => p.amount) : null;
  const set = (i: number, r: Partial<PaymentRow>) => onChange(rows.map((x, j) => (j === i ? { ...x, ...r } : x)));
  const used = new Set(rows.map((r) => r.method));
  const next = (methods ?? TENDER_METHODS).find((m) => !used.has(m));
  return (
    <View>
      {label ? <Text variant="titleSmall" style={{ marginBottom: space.xs }}>{label}</Text> : null}
      {rows.map((r, i) => (
        <View key={i} style={{ marginBottom: space.xs }}>
          <MethodChips value={r.method} onChange={(m) => set(i, { method: m })} methods={methods} />
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <MoneyField style={{ flex: 1 }} label={t('field_amount')} value={r.amount} onChangeText={(v) => set(i, { amount: v })}
              errorText={r.amount.trim() && parseRupees(r.amount) === null ? t('error_invalid_amount') : undefined} />
            {total !== undefined && paid !== null && i === rows.length - 1 && total - paid + (parseRupees(r.amount) ?? 0) > 0 ? (
              <Button compact onPress={() => set(i, { amount: toInput(sub(total, paid - (parseRupees(r.amount) ?? 0))) })}>{t('action_full')}</Button>
            ) : null}
            {rows.length > 1 ? <IconButton icon="close" onPress={() => onChange(rows.filter((_, j) => j !== i))} accessibilityLabel={t('action_remove')} /> : null}
          </View>
        </View>
      ))}
      {next ? <Button icon="plus" mode="text" style={{ alignSelf: 'flex-start' }} onPress={() => onChange([...rows, { method: next, amount: '' }])}>{t('action_split_payment')}</Button> : null}
      {total !== undefined && paid !== null ? (
        <View style={{ marginTop: space.xs }}>
          <KV label={t('label_paid')} value={formatINR(paid)} />
          <KV label={allowCredit ? t('label_balance_due') : t('label_balance')} value={formatINR(Math.max(0, total - paid))} tone={total - paid > 0 ? 'negative' : 'positive'} bold />
          {paid > total ? <Text style={{ color: theme.colors.error }}>{t('error_exceeds_total')}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

export function QtyStepper({ value, onChange, min = 1, max = 100_000 }: { value: number; onChange: (n: number) => void; min?: number; max?: number }) {
  const { t } = useTranslation();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <IconButton icon="minus" mode="outlined" size={16} disabled={value <= min} onPress={() => onChange(Math.max(min, value - 1))} accessibilityLabel={t('action_decrease')} />
      <Text variant="titleMedium" style={{ minWidth: 32, textAlign: 'center' }} accessibilityLabel={`${t('field_qty')} ${value}`}>{value}</Text>
      <IconButton icon="plus" mode="outlined" size={16} disabled={value >= max} onPress={() => onChange(Math.min(max, value + 1))} accessibilityLabel={t('action_increase')} />
    </View>
  );
}

export type RangePreset = 'today' | 'week' | 'month' | 'year' | 'custom';
export function rangeOf(p: RangePreset, today = todayEpochDay()): DateRange {
  return p === 'today' ? dayRange(today) : p === 'week' ? weekRange(today) : p === 'month' ? monthRange(today) : p === 'year' ? financialYearRange(today) : monthRange(today);
}

/** Date filter: presets plus a custom from–to range. */
export function RangeFilter({ preset, range, onChange }: { preset: RangePreset; range: DateRange; onChange: (p: RangePreset, r: DateRange) => void }) {
  const { t } = useTranslation();
  return (
    <View>
      <ChipTabs value={preset} onChange={(p) => onChange(p, p === 'custom' ? range : rangeOf(p))}
        options={[
          { value: 'today', label: t('period_today') }, { value: 'week', label: t('period_week') }, { value: 'month', label: t('period_month') },
          { value: 'year', label: t('period_year') }, { value: 'custom', label: t('period_custom') },
        ]} />
      {preset === 'custom' ? (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View style={{ flex: 1 }}><DateField label={t('field_from')} value={range.start} max={range.end} onChange={(d) => onChange('custom', { start: d, end: range.end })} /></View>
          <View style={{ flex: 1 }}><DateField label={t('field_to')} value={range.end} min={range.start} onChange={(d) => onChange('custom', { start: range.start, end: d })} /></View>
        </View>
      ) : null}
    </View>
  );
}

export function useSnack(): [ReactNode, (msg: string) => void] {
  const [msg, setMsg] = useState<string | null>(null);
  return [<Snackbar key="snack" visible={!!msg} onDismiss={() => setMsg(null)} duration={2500}>{msg ?? ''}</Snackbar>, setMsg];
}

export function Banner({ icon, text, tone = 'info' }: { icon: string; text: string; tone?: 'info' | 'warning' | 'success' }) {
  const theme = useAppTheme();
  const bg = tone === 'warning' ? theme.ext.warningContainer : tone === 'success' ? theme.ext.positiveContainer : theme.ext.infoContainer;
  const fg = tone === 'warning' ? theme.ext.warning : tone === 'success' ? theme.ext.success : theme.colors.onSecondaryContainer;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', padding: space.md, borderRadius: radius.sm + 2, backgroundColor: bg }} accessibilityRole="alert">
      <View style={{ width: 28, height: 28, borderRadius: 9, backgroundColor: fg + '22', alignItems: 'center', justifyContent: 'center' }}>
        <Icon source={icon} size={17} color={fg} />
      </View>
      <Text variant="bodyMedium" style={{ flex: 1, marginLeft: space.md, color: theme.dark ? theme.colors.onSurface : fg, marginTop: 4 }}>{text}</Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: space.md, minHeight: 60 },
  bubble: { width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 36, paddingHorizontal: 14, borderRadius: radius.pill },
  bar: { position: 'absolute', left: 0, right: 0, top: 0, zIndex: 2 },
  hero: { overflow: 'hidden', borderBottomLeftRadius: 30, borderBottomRightRadius: 30, paddingBottom: space.xl },
  action: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 64, borderRadius: radius.sm + 2, paddingHorizontal: 4 },
  fab: { flexDirection: 'row', alignItems: 'center', height: 54, paddingHorizontal: 20, borderRadius: radius.pill },
  strip: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.lg, paddingVertical: space.lg, paddingHorizontal: space.sm },
  headerBtn: { width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  footer: { paddingHorizontal: space.lg, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth, shadowOpacity: 0.08, shadowRadius: 16, shadowOffset: { width: 0, height: -4 }, elevation: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});

/** Locale-aware formatting of business values. */
export function useFmt() {
  const { i18n } = useTranslation();
  return { money: (p: Paise) => formatINR(p), day: (d: EpochDay) => formatDay(d, i18n.language), lang: i18n.language };
}

/** Shown instead of a screen the user's role may not open (rules block the data as well). */
export function NoAccess() {
  const { t } = useTranslation();
  return (
    <Screen title={t('error_permission_denied')}>
      <Banner icon="lock-outline" text={t('no_access_body')} tone="warning" />
    </Screen>
  );
}

/** Parses an optional rupee field: '' → 0, invalid → null. */
export const money0 = (s: string): Paise | null => (s.trim() ? parseRupees(s) : 0);
/** Paise → editable text ('' for zero). */
export const toInput = (p: Paise) => (p ? formatINR(p, { symbol: false }).replace(/,/g, '').replace(/\.00$/, '') : '');

/** Division switcher: Combined / New furniture / Old furniture, with a sliding indicator. */
export function DivisionSwitcher({ value, views, onChange, onDark, compact }: {
  value: DivisionView; views: DivisionView[]; onChange: (v: DivisionView) => void; onDark?: boolean; compact?: boolean;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  if (views.length < 2) return null;
  const label: Record<DivisionView, string> = { ALL: t('division_all'), NEW: t('division_NEW'), OLD: t('division_OLD') };
  const icon: Record<DivisionView, string> = { ALL: 'store-outline', NEW: 'sofa-outline', OLD: 'history' };
  return (
    <SegmentedSlider value={value} onChange={onChange} onDark={onDark} compact={compact}
      options={views.map((v) => ({ value: v, label: label[v], icon: icon[v], color: v === 'ALL' ? theme.colors.primary : theme.ext.division[v] }))} />
  );
}

/** Small coloured tag showing which division a record belongs to. */
export function DivisionChip({ division }: { division: Division | 'SHARED' | null | undefined }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const d = division ?? 'SHARED';
  const color = division ? theme.ext.division[d] : theme.colors.onSurfaceVariant;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 5, paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: color + '1F' }}>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
      <Text variant="labelSmall" style={{ color }}>{division ? t(`division_${d}`) : t('division_unclassified')}</Text>
    </View>
  );
}

/**
 * Shows which division a new transaction goes to — and, in the Combined view, makes the user
 * choose it before saving (never assigned silently).
 */
export function DivisionPicker({ value, onChange, allowed, locked }: { value: Division | null; onChange: (d: Division) => void; allowed: Division[]; locked?: boolean }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  if (locked || allowed.length < 2) {
    return value ? (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.xs }}>
        <Text variant="labelLarge" style={{ color: theme.colors.onSurfaceVariant }}>{t('division_saving_to')}</Text>
        <DivisionChip division={value} />
      </View>
    ) : null;
  }
  return (
    <View style={{ gap: space.xs }}>
      <Text variant="labelLarge" style={{ color: value ? theme.colors.onSurfaceVariant : theme.colors.error }}>
        {value ? t('division_saving_to') : t('division_choose')}
      </Text>
      <SegmentedSlider value={(value ?? '') as Division} onChange={onChange} compact
        options={allowed.map((d) => ({ value: d, label: t(`division_${d}`), color: theme.ext.division[d], icon: d === 'NEW' ? 'sofa-outline' : 'history' }))} />
    </View>
  );
}
