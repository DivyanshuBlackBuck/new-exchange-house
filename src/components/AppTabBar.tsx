import React, { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon } from 'react-native-paper';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { haptic } from './motion';
import { elevation, radius, space, useAppTheme } from '@/theme/theme';

type TabBarProps = {
  state: { index: number; routes: { key: string; name: string }[] };
  descriptors: Record<string, { options: { title?: string; tabBarIcon?: (p: { color: string; size: number; focused: boolean }) => React.ReactNode; hidden?: boolean; tabBarAccessibilityLabel?: string } }>;
  /** expo-router 58 (its own bottom-tabs): events go through `emitter`, switching through `navigateToTab`. */
  emitter?: { emit: (e: { type: 'tabPress'; target: string; canPreventDefault: true }) => { defaultPrevented: boolean } };
  navigateToTab?: (routeKey: string) => void;
  /** Older React Navigation tab bars pass `navigation` instead. */
  navigation?: { emit: (e: { type: 'tabPress'; target: string; canPreventDefault: true }) => { defaultPrevented: boolean }; navigate: (name: string) => void };
};

const SPRING = { damping: 18, stiffness: 260, mass: 0.7 };

/**
 * Floating bottom navigation: rounded bar, a pill that slides to the active tab, and the active
 * icon lifting slightly. Hidden routes (href: null) are skipped.
 */
export function AppTabBar({ state, descriptors, emitter, navigateToTab, navigation }: TabBarProps) {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const visible = state.routes.filter((r) => !descriptors[r.key]?.options.hidden);
  const activeKey = state.routes[state.index]?.key;
  return (
    <View style={{ paddingHorizontal: space.md, paddingBottom: Math.max(insets.bottom, space.sm), paddingTop: space.xs, backgroundColor: theme.colors.background }} pointerEvents="box-none">
      <View
        style={[styles.bar, { backgroundColor: theme.colors.surface, borderColor: theme.colors.outlineVariant, shadowColor: theme.ext.shadow }, elevation[2]]}
        accessibilityRole="tablist">
        {visible.map((r) => {
          const { options } = descriptors[r.key];
          const focused = r.key === activeKey;
          const color = focused ? theme.colors.primary : theme.colors.onSurfaceVariant;
          const press = () => {
            const ev = (emitter ?? navigation)?.emit({ type: 'tabPress', target: r.key, canPreventDefault: true });
            if (focused || ev?.defaultPrevented) return;
            haptic();
            if (navigateToTab) navigateToTab(r.key); else navigation?.navigate(r.name);
          };
          if (r.name === CENTER) {
            return <CenterButton key={r.key} focused={focused} label={options.title ?? r.name} icon={options.tabBarIcon?.({ color: '#FFFFFF', size: 26, focused })} onPress={press} />;
          }
          return (
            <TabButton key={r.key} focused={focused} label={options.title ?? r.name} color={color}
              icon={options.tabBarIcon?.({ color, size: 22, focused })}
              onPress={press} />
          );
        })}
      </View>
    </View>
  );
}

/**
 * One tab: the active state is a compact pill centred exactly behind the icon (it grows in from the
 * centre and fades), with the label below in brand colour — balanced and always aligned to its icon.
 */
function TabButton({ focused, label, color, icon, onPress }: { focused: boolean; label: string; color: string; icon: React.ReactNode; onPress: () => void }) {
  const theme = useAppTheme();
  const v = useSharedValue(focused ? 1 : 0);
  useEffect(() => { v.value = withSpring(focused ? 1 : 0, SPRING); }, [focused, v]);
  const pill = useAnimatedStyle(() => ({ opacity: v.value, transform: [{ scaleX: 0.6 + 0.4 * v.value }] }));
  return (
    <Pressable onPress={onPress} style={styles.tab} accessibilityRole="tab" accessibilityState={{ selected: focused }} accessibilityLabel={label}>
      <View style={styles.iconBox}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.iconPill, { backgroundColor: theme.colors.secondaryContainer }, pill]} pointerEvents="none" />
        {icon}
      </View>
      <Text numberOfLines={1} textBreakStrategy="simple" style={{ fontSize: 11, marginTop: 4, fontWeight: focused ? '700' : '500', color }}>{label}</Text>
    </Pressable>
  );
}

const CENTER = 'dashboard';

/** The raised tab in the middle of the bar: the Dashboard (default tab). */
function CenterButton({ focused, label, icon, onPress }: { focused: boolean; label: string; icon: React.ReactNode; onPress: () => void }) {
  const theme = useAppTheme();
  const s = useSharedValue(1);
  useEffect(() => { s.value = withSpring(focused ? 1.06 : 1, SPRING); }, [focused, s]);
  const a = useAnimatedStyle(() => ({ transform: [{ scale: s.value }] }));
  return (
    <Pressable onPress={onPress} style={styles.tab} accessibilityRole="tab" accessibilityState={{ selected: focused }} accessibilityLabel={label}
      onPressIn={() => s.set(withSpring(0.92, SPRING))} onPressOut={() => s.set(withSpring(focused ? 1.06 : 1, SPRING))}>
      <Animated.View style={[styles.center, { backgroundColor: theme.colors.primary, shadowColor: theme.colors.primary, borderColor: theme.colors.background }, a]}>
        {icon}
      </Animated.View>
      <Text numberOfLines={1} textBreakStrategy="simple" style={{ fontSize: 11, marginTop: 2, fontWeight: '800', color: focused ? theme.colors.primary : theme.colors.onSurface }}>{label}</Text>
    </Pressable>
  );
}

export { Icon };

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', height: 64, borderRadius: radius.lg + 6, borderWidth: StyleSheet.hairlineWidth, overflow: 'visible' },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 48 },
  iconBox: { width: 56, height: 30, alignItems: 'center', justifyContent: 'center' },
  iconPill: { borderRadius: radius.pill },
  center: { width: 58, height: 58, borderRadius: 22, marginTop: -30, alignItems: 'center', justifyContent: 'center', borderWidth: 4,
    shadowOpacity: 0.35, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 8 },
});
