import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text as RNText, Vibration, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import { Icon, Portal, Text } from 'react-native-paper';
import Svg, { Circle, Path } from 'react-native-svg';
import Animated, {
  Easing, FadeInDown, FadeOut, interpolate, runOnJS, useAnimatedProps, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat,
  withSpring, withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { setStatusBarStyle } from 'expo-status-bar';
import { motion, radius, space, useAppTheme, tracking } from '@/theme/theme';

/**
 * Motion kit. Every animation is short, purposeful and skipped when the phone's "Remove
 * animations" accessibility setting is on. Long lists only animate their first rows.
 */

/** Light haptic tick (uses the vibrator directly; no extra native module). */
export const haptic = (kind: 'tap' | 'success' | 'warning' = 'tap') => {
  try { Vibration.vibrate(kind === 'tap' ? 8 : kind === 'success' ? [0, 12, 60, 18] : [0, 25, 50, 25]); } catch { /* not available */ }
};

const SPRING = { damping: 18, stiffness: 320, mass: 0.6 };
const OUTER_KEYS = new Set(['flex', 'flexGrow', 'flexShrink', 'flexBasis', 'width', 'minWidth', 'maxWidth', 'margin', 'marginTop', 'marginBottom', 'marginLeft',
  'marginRight', 'marginHorizontal', 'marginVertical', 'alignSelf', 'position', 'left', 'right', 'top', 'bottom', 'zIndex']);

/** Pressable with spring "press-in" scale feedback (buttons 0.96, cards 0.98). */
export function PressableScale({ children, onPress, onLongPress, scaleTo = 0.97, style, disabled, hapticOnPress = true, accessibilityLabel, accessibilityRole = 'button', testID }: {
  children: ReactNode; onPress?: () => void; onLongPress?: () => void; scaleTo?: number; style?: StyleProp<ViewStyle>; disabled?: boolean;
  hapticOnPress?: boolean; accessibilityLabel?: string; accessibilityRole?: 'button' | 'tab' | 'link'; testID?: string;
}) {
  const scale = useSharedValue(1);
  const reduced = useReducedMotion();
  const a = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  // Layout props (size, flex, margins, position) belong to the pressable so it takes the right
  // space in its parent; the visual box (colour, radius, padding, shadow) scales inside it.
  const flat = (StyleSheet.flatten(style) ?? {}) as Record<string, unknown>;
  const outer: Record<string, unknown> = {}, inner: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(flat)) (OUTER_KEYS.has(k) ? outer : inner)[k] = v;
  // Grow the inner box only when the pressable itself grows along its parent's axis. (A fixed `width`
  // needs no grow — the inner box stretches across — and growing would make it fill a fixed-height row.)
  const fills = 'flex' in outer || 'flexGrow' in outer || 'flexBasis' in outer;
  return (
    <Pressable
      style={outer as ViewStyle}
      onPressIn={() => { if (!reduced) scale.set(withSpring(scaleTo, SPRING)); }}
      onPressOut={() => { scale.set(withSpring(1, SPRING)); }}
      onPress={onPress ? () => { if (hapticOnPress) haptic(); onPress(); } : undefined}
      onLongPress={onLongPress}
      disabled={disabled}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: !!disabled }}
      testID={testID}
    >
      <Animated.View style={[a, inner as ViewStyle, fills ? { flexGrow: 1 } : null, disabled ? { opacity: 0.5 } : null]}>{children}</Animated.View>
    </Pressable>
  );
}

/** Staggered fade-up entrance for list rows / cards (first `limit` items only). */
export function FadeInItem({ index, children, style, limit = 8 }: { index: number; children: ReactNode; style?: StyleProp<ViewStyle>; limit?: number }) {
  const reduced = useReducedMotion();
  if (reduced || index >= limit) return <View style={style}>{children}</View>;
  return (
    <Animated.View style={style} entering={FadeInDown.delay(index * motion.stagger).duration(motion.slow).springify().damping(20)}>
      {children}
    </Animated.View>
  );
}

/** A number that counts up to its value (e.g. ₹ amounts on the dashboard). */
export function CountUp({ value, format, style, variant = 'titleLarge', duration = motion.countUp }: {
  value: number; format: (v: number) => string; style?: StyleProp<import('react-native').TextStyle>; variant?: 'titleLarge' | 'headlineMedium' | 'headlineSmall' | 'titleMedium' | 'displaySmall' | 'displayMedium';
  duration?: number;
}) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(reduced ? value : 0);
  const from = useRef(0);
  useEffect(() => {
    if (reduced) return;
    const start = Date.now(), a = from.current, b = value;
    let raf = 0;
    const step = () => {
      const t = Math.min(1, (Date.now() - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      // Intermediate frames are display-only; the final frame shows the exact value.
      setShown(t >= 1 ? b : Math.round(a + (b - a) * eased));
      if (t < 1) raf = requestAnimationFrame(step); else from.current = b;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, duration, reduced]);
  return <Text variant={variant} style={[{ fontVariant: ['tabular-nums'] }, style]} numberOfLines={1} adjustsFontSizeToFit>{format(reduced ? value : shown)}</Text>;
}

/** Placeholder block with a soft light sweep moving across it while data loads. */
export function Skeleton({ width = '100%', height = 16, r = radius.xs, style }: { width?: number | `${number}%`; height?: number; r?: number; style?: StyleProp<ViewStyle> }) {
  const theme = useAppTheme();
  const reduced = useReducedMotion();
  const x = useSharedValue(0);
  const [w, setW] = useState(0);
  useEffect(() => { if (!reduced) x.value = withRepeat(withTiming(1, { duration: 1300, easing: Easing.inOut(Easing.quad) }), -1); }, [x, reduced]);
  const sweep = useAnimatedStyle(() => ({ transform: [{ translateX: -w + x.value * w * 2 }] }));
  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={[{ width, height, borderRadius: r, backgroundColor: theme.colors.surfaceVariant, overflow: 'hidden' }, style]}>
      {w && !reduced ? <Animated.View style={[{ position: 'absolute', top: 0, bottom: 0, width: w * 0.6, backgroundColor: theme.dark ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.55)' }, sweep]} /> : null}
    </View>
  );
}

/** Gentle up-and-down float (empty-state illustrations): two cycles, then still. */
export function Floating({ children, distance = 5 }: { children: ReactNode; distance?: number }) {
  const reduced = useReducedMotion();
  const v = useSharedValue(0);
  // A couple of gentle floats, then rest: an endless loop would redraw the screen forever (battery, slow phones).
  useEffect(() => { if (!reduced) v.value = withRepeat(withTiming(1, { duration: 2200, easing: Easing.inOut(Easing.sin) }), 4, true); }, [v, reduced]);
  const a = useAnimatedStyle(() => ({ transform: [{ translateY: -distance * v.value }] }));
  return <Animated.View style={a}>{children}</Animated.View>;
}

/** Section entrance: fades and rises in, `order` staggers sections down the page. */
export function Rise({ order = 0, children, style }: { order?: number; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  // Animates only opacity/transform (not a layout "entering" animation): a section that appears
  // later — e.g. alerts loading after the page — always takes its own space and pushes the rest down.
  const v = useSharedValue(reduced ? 1 : 0);
  const [delay] = useState(60 + order * 70); // fixed at mount: a later change of `order` does not replay it
  useEffect(() => { v.value = withDelay(delay, withSpring(1, { damping: 22, stiffness: 140 })); }, [v, delay]);
  const a = useAnimatedStyle(() => ({ opacity: Math.min(1, v.value), transform: [{ translateY: (1 - v.value) * 24 }] }));
  return <Animated.View style={[style, a]}>{children}</Animated.View>;
}

/** Smooth expand/collapse of its content (height animates; content fades). */
export function Collapsible({ open, children }: { open: boolean; children: ReactNode }) {
  const [h, setH] = useState(0);
  const reduced = useReducedMotion();
  const v = useSharedValue(open ? 1 : 0);
  useEffect(() => { v.value = reduced ? (open ? 1 : 0) : withTiming(open ? 1 : 0, { duration: motion.base, easing: Easing.out(Easing.cubic) }); }, [open, reduced, v]);
  const a = useAnimatedStyle(() => ({ height: h ? h * v.value : open ? undefined : 0, opacity: v.value, overflow: 'hidden' }));
  return (
    <Animated.View style={a}>
      <View style={{ position: h ? 'absolute' : 'relative', left: 0, right: 0 }} onLayout={(e) => setH(e.nativeEvent.layout.height)}>{children}</View>
    </Animated.View>
  );
}

/** Small "live" dot that pulses (sync running, attention needed). */
export function PulseDot({ color, size = 8, active = true }: { color: string; size?: number; active?: boolean }) {
  const reduced = useReducedMotion();
  const v = useSharedValue(0);
  useEffect(() => { if (active && !reduced) v.value = withRepeat(withTiming(1, { duration: 1400, easing: Easing.out(Easing.quad) }), -1); else v.value = 0; }, [v, active, reduced]);
  const halo = useAnimatedStyle(() => ({ opacity: 0.55 * (1 - v.value), transform: [{ scale: 1 + v.value * 1.6 }] }));
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={[{ position: 'absolute', width: size, height: size, borderRadius: size / 2, backgroundColor: color }, halo]} />
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />
    </View>
  );
}

/** Skeleton for a list screen (rows) or a dashboard (tiles). */
export function SkeletonList({ rows = 6, tiles = false }: { rows?: number; tiles?: boolean }) {
  return (
    <View style={{ padding: space.lg, gap: space.md }} accessibilityLabel="Loading">
      {tiles ? (
        <>
          <Skeleton height={150} r={radius.lg} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} width="47%" height={96} r={radius.md} />)}
          </View>
        </>
      ) : null}
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <Skeleton width={40} height={40} r={13} />
          <View style={{ flex: 1, gap: 6 }}><Skeleton width="60%" height={14} /><Skeleton width="35%" height={11} /></View>
          <Skeleton width={64} height={14} />
        </View>
      ))}
    </View>
  );
}

const AnimatedPath = Animated.createAnimatedComponent(Path);

/** Success / error pop-up: the mark pops in and draws itself, then hides after 1.5 s. */
export function FeedbackPopup({ visible, kind = 'success', title, onHide }: { visible: boolean; kind?: 'success' | 'error'; title: string; onHide: () => void }) {
  const theme = useAppTheme();
  const scale = useSharedValue(0.6), draw = useSharedValue(0), opacity = useSharedValue(0);
  useEffect(() => {
    if (!visible) return;
    haptic(kind === 'success' ? 'success' : 'warning');
    opacity.value = withTiming(1, { duration: motion.fast });
    scale.value = withSpring(1, { damping: 12, stiffness: 220 });
    draw.value = withDelay(120, withTiming(1, { duration: 420, easing: Easing.out(Easing.cubic) }));
    const t = setTimeout(() => {
      opacity.value = withTiming(0, { duration: motion.fast }, (done) => { if (done) runOnJS(onHide)(); });
    }, 1500);
    return () => clearTimeout(t);
  }, [visible, kind, draw, opacity, scale, onHide]);
  const box = useAnimatedStyle(() => ({ opacity: opacity.value, transform: [{ scale: scale.value }] }));
  const pathProps = useAnimatedProps(() => ({ strokeDashoffset: 60 * (1 - draw.value) }));
  if (!visible) return null;
  const color = kind === 'success' ? theme.ext.success : theme.colors.error;
  return (
    <Portal>
      <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]} pointerEvents="none">
        <Animated.View style={[styles.popup, { backgroundColor: theme.colors.surface, shadowColor: theme.ext.shadow }, box]} accessibilityLiveRegion="polite" accessibilityLabel={title}>
          <Svg width={64} height={64} viewBox="0 0 64 64">
            <Circle cx={32} cy={32} r={30} fill={kind === 'success' ? theme.ext.positiveContainer : theme.ext.negativeContainer} />
            <AnimatedPath d={kind === 'success' ? 'M19 33 L28 42 L45 24' : 'M22 22 L42 42 M42 22 L22 42'} stroke={color} strokeWidth={5} strokeLinecap="round"
              strokeLinejoin="round" fill="none" strokeDasharray="60" animatedProps={pathProps} />
          </Svg>
          <Text variant="titleMedium" style={{ marginTop: space.md, textAlign: 'center' }}>{title}</Text>
        </Animated.View>
      </View>
    </Portal>
  );
}

/** Inline success mark for "done" screens: ring pulses out, the circle pops and the tick draws. */
export function SuccessMark({ size = 96 }: { size?: number }) {
  const theme = useAppTheme();
  const reduced = useReducedMotion();
  const scale = useSharedValue(reduced ? 1 : 0.5), draw = useSharedValue(reduced ? 1 : 0), ring = useSharedValue(0);
  useEffect(() => {
    haptic('success');
    if (reduced) return;
    scale.value = withSpring(1, { damping: 10, stiffness: 180 });
    draw.value = withDelay(180, withTiming(1, { duration: 480, easing: Easing.out(Easing.cubic) }));
    ring.value = withDelay(120, withTiming(1, { duration: 900, easing: Easing.out(Easing.quad) }));
  }, [scale, draw, ring, reduced]);
  const box = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const halo = useAnimatedStyle(() => ({ opacity: 0.5 * (1 - ring.value), transform: [{ scale: 1 + ring.value * 0.7 }] }));
  const pathProps = useAnimatedProps(() => ({ strokeDashoffset: 60 * (1 - draw.value) }));
  return (
    <View style={{ width: size * 1.7, height: size * 1.7, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={[{ position: 'absolute', width: size, height: size, borderRadius: size / 2, backgroundColor: theme.ext.success }, halo]} />
      <Animated.View style={box}>
        <Svg width={size} height={size} viewBox="0 0 64 64">
          <Circle cx={32} cy={32} r={31} fill={theme.ext.success} />
          <AnimatedPath d="M19 33 L28 42 L45 24" stroke="#FFFFFF" strokeWidth={5.5} strokeLinecap="round" strokeLinejoin="round" fill="none" strokeDasharray="60" animatedProps={pathProps} />
        </Svg>
      </Animated.View>
    </View>
  );
}

/**
 * Bottom sheet: slides up (280 ms) over a fading backdrop; tap outside, the close button or Back to
 * dismiss. Rounded top, title row with a close button, scrollable content that stays above the
 * keyboard, and an optional `footer` (e.g. Save) pinned at the bottom.
 */
export function BottomSheet({ visible, onDismiss, title, children, footer, closeLabel = 'Close' }: {
  visible: boolean; onDismiss: () => void; title?: string; children: ReactNode; footer?: ReactNode; closeLabel?: string;
}) {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const [mounted, setMounted] = useState(visible);
  const y = useSharedValue(1);
  // Mount as soon as it should show (adjusting state during render, not in an effect).
  if (visible && !mounted) setMounted(true);
  useEffect(() => {
    if (visible) y.set(withTiming(0, { duration: 280, easing: Easing.out(Easing.cubic) }));
    else if (mounted) y.set(withTiming(1, { duration: 220, easing: Easing.in(Easing.cubic) }, (done) => { if (done) runOnJS(setMounted)(false); }));
  }, [visible, mounted, y]);
  const sheet = useAnimatedStyle(() => ({ transform: [{ translateY: interpolate(y.value, [0, 1], [0, 700]) }] }));
  const backdrop = useAnimatedStyle(() => ({ opacity: 1 - y.value }));
  if (!mounted) return null;
  return (
    <Modal transparent visible statusBarTranslucent onRequestClose={onDismiss} animationType="none">
      <KeyboardAvoidingView style={{ flex: 1, justifyContent: 'flex-end' }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.backdrop }, backdrop]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onDismiss} accessibilityLabel={closeLabel} />
        </Animated.View>
        <Animated.View style={[styles.sheet, { backgroundColor: theme.colors.surface, paddingBottom: insets.bottom + space.md }, sheet]}>
          <View style={[styles.grabber, { backgroundColor: theme.colors.outline }]} />
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: space.sm }}>
            <Text variant="titleLarge" numberOfLines={1} style={{ flex: 1, fontWeight: '800' }}>{title ?? ''}</Text>
            <Pressable onPress={onDismiss} accessibilityRole="button" accessibilityLabel={closeLabel} hitSlop={8}
              style={[styles.sheetClose, { backgroundColor: theme.colors.surfaceVariant }]}>
              <Icon source="close" size={18} color={theme.colors.onSurfaceVariant} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: space.md, paddingBottom: space.sm }}>
            {children}
          </ScrollView>
          {footer ? <View style={{ paddingTop: space.sm }}>{footer}</View> : null}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * Segmented control with an animated sliding indicator (division switcher, filters).
 * Each option can carry its own accent colour.
 */
export function SegmentedSlider<T extends string>({ value, options, onChange, compact, onDark, fit }: {
  value: T; options: { value: T; label: string; color?: string; icon?: string }[]; onChange: (v: T) => void; compact?: boolean; onDark?: boolean;
  /**
   * Size each option to its label (spare width shared evenly) instead of equal widths, so long labels
   * are never cut off; the active indicator follows each option's measured box exactly.
   */
  fit?: boolean;
}) {
  const theme = useAppTheme();
  const [w, setW] = useState(0);
  const [boxes, setBoxes] = useState<Record<number, { x: number; w: number }>>({});
  const idx = Math.max(0, options.findIndex((o) => o.value === value));
  const x = useSharedValue(0);
  const iw = useSharedValue(0);
  // The track has 3 px padding on each side; equal mode shares the inner width.
  const seg = options.length && w ? (w - 6) / options.length : 0;
  const box = fit ? boxes[idx] : seg ? { x: 3 + idx * seg, w: seg } : undefined;
  const bx = box?.x ?? -1, bw = box?.w ?? 0;
  useEffect(() => {
    if (bx < 0) return;
    x.value = withSpring(bx, SPRING);
    iw.value = iw.value ? withSpring(bw, SPRING) : bw;
  }, [bx, bw, x, iw]);
  const ind = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }], width: iw.value }));
  const h = compact ? 36 : 44;
  const track = onDark ? 'rgba(255,255,255,0.14)' : theme.colors.surfaceVariant;
  const activeBg = onDark ? '#FFFFFF' : theme.colors.surface;
  return (
    <View onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)} style={{ height: h, borderRadius: radius.pill, backgroundColor: track, flexDirection: 'row', padding: 3, overflow: 'hidden' }}
      accessibilityRole="tablist">
      {box ? <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 3, left: 0, height: h - 6, borderRadius: radius.pill, backgroundColor: activeBg, ...{ shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 } }, ind]} /> : null}
      {options.map((o, i) => {
        const active = o.value === value;
        const fg = active ? (o.color ?? theme.colors.primary) : onDark ? 'rgba(255,255,255,0.85)' : theme.colors.onSurfaceVariant;
        return (
          <Pressable key={o.value}
            style={fit ? { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6 }
              : { flex: 1, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6 }}
            onLayout={fit ? (e) => { const l = e.nativeEvent.layout; setBoxes((b) => (b[i]?.x === l.x && b[i]?.w === l.width ? b : { ...b, [i]: { x: l.x, w: l.width } })); } : undefined}
            onPress={() => { if (!active) { haptic(); onChange(o.value); } }} accessibilityRole="tab" accessibilityState={{ selected: active }} accessibilityLabel={o.label}>
            {o.icon ? <Icon source={o.icon} size={16} color={fg} /> : null}
            <RNText numberOfLines={1} textBreakStrategy="simple" style={{ fontSize: compact ? 12.5 : 13.5, fontWeight: active ? '700' : '600', color: fg }}>{o.label}</RNText>
          </Pressable>
        );
      })}
    </View>
  );
}

function useRing(v: { value: number }) {
  return useAnimatedStyle(() => ({ opacity: 0.45 * (1 - v.value), transform: [{ scale: 0.8 + v.value * 1.4 }] }));
}

/** Animated splash: logo drops in, two ripple rings expand, title fades up. */
export function AnimatedSplash({ title, subtitle }: { title: string; subtitle: string }) {
  const theme = useAppTheme();
  useEffect(() => { setStatusBarStyle('light'); }, []);
  const drop = useSharedValue(-40), op = useSharedValue(0), r1 = useSharedValue(0), r2 = useSharedValue(0), t = useSharedValue(0);
  useEffect(() => {
    op.value = withTiming(1, { duration: 300 });
    drop.value = withSpring(0, { damping: 9, stiffness: 140 });
    r1.value = withDelay(250, withRepeat(withTiming(1, { duration: 1600, easing: Easing.out(Easing.quad) }), -1));
    r2.value = withDelay(850, withRepeat(withTiming(1, { duration: 1600, easing: Easing.out(Easing.quad) }), -1));
    t.value = withDelay(350, withTiming(1, { duration: 420 }));
  }, [drop, op, r1, r2, t]);
  const logo = useAnimatedStyle(() => ({ opacity: op.value, transform: [{ translateY: drop.value }] }));
  const ring1 = useRing(r1), ring2 = useRing(r2);
  const text = useAnimatedStyle(() => ({ opacity: t.value, transform: [{ translateY: (1 - t.value) * 12 }] }));
  const [a, , c] = theme.ext.hero;
  return (
    <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', backgroundColor: a }]} accessibilityLabel={title}>
      <View style={{ alignItems: 'center', justifyContent: 'center' }}>
        <Animated.View style={[styles.ring, { borderColor: c }, ring1]} />
        <Animated.View style={[styles.ring, { borderColor: theme.ext.accent }, ring2]} />
        <Animated.View style={[styles.logo, logo]}>
          <Icon source="sofa-single" size={46} color="#FFFFFF" />
        </Animated.View>
      </View>
      <Animated.View style={[{ alignItems: 'center', marginTop: space.xl }, text]}>
        <RNText style={{ color: '#FFFFFF', fontSize: 26, fontWeight: '700', letterSpacing: tracking(-0.4) }}>{title}</RNText>
        <RNText style={{ color: 'rgba(255,255,255,0.75)', fontSize: 13.5, marginTop: 6 }}>{subtitle}</RNText>
      </Animated.View>
    </View>
  );
}

export { FadeOut };

const styles = StyleSheet.create({
  popup: { minWidth: 220, maxWidth: 300, alignItems: 'center', padding: space.xl, borderRadius: radius.lg, shadowOpacity: 0.18, shadowRadius: 24, shadowOffset: { width: 0, height: 10 }, elevation: 10 },
  sheet: { borderTopLeftRadius: radius.lg + 6, borderTopRightRadius: radius.lg + 6, paddingHorizontal: space.lg, paddingTop: space.sm, maxHeight: '88%' },
  sheetClose: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  grabber: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: space.md, opacity: 0.6 },
  ring: { position: 'absolute', width: 110, height: 110, borderRadius: 55, borderWidth: 2 },
  logo: { width: 92, height: 92, borderRadius: 28, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
});
