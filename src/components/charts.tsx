import React, { useEffect, useMemo, useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from 'react-native-paper';
import Svg, { Circle, Defs, G, Line, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import Animated, { Easing, useAnimatedProps, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { radius, space, useAppTheme } from '@/theme/theme';

/**
 * Chart kit (react-native-svg + Reanimated, no extra native dependency). Every chart draws itself
 * in on mount and when its data changes, respects "reduce motion", has an accessibility summary and
 * scales to the width it is given (phones first). Values are plain numbers (paise); they are only
 * scaled for drawing — labels are formatted by the caller.
 */

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedRect = Animated.createAnimatedComponent(Rect);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const EASE = Easing.bezier(0.22, 1, 0.36, 1);

function useProgress(key: string, duration = 900, delay = 0) {
  const reduced = useReducedMotion();
  const p = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    if (reduced) { p.value = 1; return; }
    p.value = 0;
    p.value = withDelay(delay, withTiming(1, { duration, easing: EASE }));
  }, [key, duration, delay, reduced, p]);
  return p;
}

function useWidth(): [number, (w: number) => void] {
  const [w, setW] = useState(0);
  return [w, (n) => { if (Math.abs(n - w) > 1) setW(n); }];
}

/** Smooth path through points (monotone-ish cubic, no overshoot below the baseline). */
function smoothPath(pts: [number, number][]): string {
  if (!pts.length) return '';
  if (pts.length === 1) return `M${pts[0][0]},${pts[0][1]}`;
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
    const cx = (x0 + x1) / 2;
    d += ` C${cx},${y0} ${cx},${y1} ${x1},${y1}`;
  }
  return d;
}

const approxLength = (pts: [number, number][]) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) * 1.15 : 0), 0) + 10;

export interface Series { key: string; label: string; color: string; values: number[] }

/**
 * Area/line chart with up to 3 series: the lines draw from left to right, the soft gradient fill
 * fades in underneath. `labels` are the x-axis captions (thinned out automatically).
 */
export function AreaChart({ series, labels, height = 170, description, formatAxis, style }: {
  series: Series[]; labels: string[]; height?: number; description: string; formatAxis?: (v: number) => string; style?: StyleProp<ViewStyle>;
}) {
  const theme = useAppTheme();
  const [w, setW] = useWidth();
  const key = series.map((s) => s.values.join(',')).join('|') + w;
  const p = useProgress(key, 1100);
  const top = 10, bottom = height - 6, left = formatAxis ? 0 : 0;
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const n = Math.max(1, labels.length - 1);
  const xs = (i: number) => left + (w - left) * (labels.length <= 1 ? 0.5 : i / n);
  const ys = (v: number) => bottom - ((bottom - top) * Math.max(0, v)) / max;
  const paths = useMemo(() => series.map((s) => {
    const pts = s.values.map((v, i) => [xs(i), ys(v)] as [number, number]);
    const line = smoothPath(pts);
    const area = pts.length ? `${line} L${pts[pts.length - 1][0]},${bottom} L${pts[0][0]},${bottom} Z` : '';
    return { ...s, line, area, len: approxLength(pts), last: pts[pts.length - 1] };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [key, height]);
  const every = labels.length <= 7 ? 1 : labels.length <= 14 ? 2 : labels.length <= 31 ? 5 : 2;
  const fade = useAnimatedStyle(() => ({ opacity: p.value }));
  return (
    <View style={style} accessible accessibilityLabel={description} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      {w > 0 ? (
        <View>
          <Svg width={w} height={height}>
            <Defs>
              {paths.map((s) => (
                <LinearGradient key={s.key} id={`fill-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={s.color} stopOpacity={0.22} />
                  <Stop offset="1" stopColor={s.color} stopOpacity={0} />
                </LinearGradient>
              ))}
            </Defs>
            {[0, 1, 2, 3].map((i) => (
              <Line key={i} x1={0} x2={w} y1={top + ((bottom - top) * i) / 3} y2={top + ((bottom - top) * i) / 3}
                stroke={theme.colors.outlineVariant} strokeWidth={1} strokeDasharray={i === 3 ? undefined : '3 5'} />
            ))}
            {paths.map((s) => <AreaFill key={`a-${s.key}`} d={s.area} fill={`url(#fill-${s.key})`} p={p} />)}
            {paths.map((s) => <DrawnLine key={`l-${s.key}`} d={s.line} color={s.color} len={s.len} p={p} />)}
            {paths.map((s) => s.last ? <EndDot key={`d-${s.key}`} x={s.last[0]} y={s.last[1]} color={s.color} bg={theme.colors.surface} p={p} /> : null)}
          </Svg>
          {formatAxis ? (
            <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0 }, fade]}>
              <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant, backgroundColor: theme.colors.surface + 'CC', paddingRight: 4 }}>{formatAxis(max)}</Text>
            </Animated.View>
          ) : null}
        </View>
      ) : <View style={{ height }} />}
      <View style={{ flexDirection: 'row', marginTop: 6 }}>
        {/* Each shown label may be wider than its slot (e.g. day "16" in a 31-day month): it overflows the
            slot instead of collapsing to "…"; only every n-th label is drawn, so they never collide. */}
        {labels.map((l, i) => {
          const first = i === 0, last = i === labels.length - 1;
          return (
            <View key={i} style={{ flex: 1, alignItems: first ? 'flex-start' : last ? 'flex-end' : 'center', overflow: 'visible' }}>
              {i % every === 0 || last ? (
                <Text variant="labelSmall" numberOfLines={1} style={{ width: 48, textAlign: first ? 'left' : last ? 'right' : 'center', color: theme.colors.onSurfaceVariant, fontWeight: '500' }}>{l}</Text>
              ) : null}
            </View>
          );
        })}
      </View>
    </View>
  );
}

function DrawnLine({ d, color, len, p }: { d: string; color: string; len: number; p: { value: number } }) {
  const props = useAnimatedProps(() => ({ strokeDashoffset: len * (1 - p.value) }));
  return <AnimatedPath d={d} stroke={color} strokeWidth={2.5} fill="none" strokeLinecap="round" strokeLinejoin="round" strokeDasharray={`${len} ${len}`} animatedProps={props} />;
}
function AreaFill({ d, fill, p }: { d: string; fill: string; p: { value: number } }) {
  const props = useAnimatedProps(() => ({ opacity: p.value }));
  return <AnimatedPath d={d} fill={fill} animatedProps={props} />;
}
function EndDot({ x, y, color, bg, p }: { x: number; y: number; color: string; bg: string; p: { value: number } }) {
  const props = useAnimatedProps(() => ({ r: p.value > 0.92 ? 4.5 * ((p.value - 0.92) / 0.08) : 0 }));
  return <AnimatedCircle cx={x} cy={y} fill={color} stroke={bg} strokeWidth={2} animatedProps={props} />;
}

/** Grouped bars that grow from the baseline (one group per month/day). Rounded tops. */
export function BarChart({ groups, series, height = 150, description, highlightLast }: {
  groups: string[]; series: Series[]; height?: number; description: string; highlightLast?: boolean;
}) {
  const theme = useAppTheme();
  const [w, setW] = useWidth();
  const key = series.map((s) => s.values.join(',')).join('|') + w;
  const p = useProgress(key, 800);
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const slot = groups.length ? w / groups.length : 0;
  const gap = 3;
  const bw = Math.max(4, Math.min(16, (slot * 0.62 - gap * (series.length - 1)) / Math.max(1, series.length)));
  return (
    <View accessible accessibilityLabel={description} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      {w > 0 ? (
        <Svg width={w} height={height}>
          {[0, 1, 2].map((i) => <Line key={i} x1={0} x2={w} y1={(height * i) / 2} y2={(height * i) / 2} stroke={theme.colors.outlineVariant} strokeWidth={1} strokeDasharray={i === 2 ? undefined : '3 5'} />)}
          {groups.map((_, gi) => {
            const groupW = series.length * bw + (series.length - 1) * gap;
            const x0 = slot * gi + (slot - groupW) / 2;
            const dim = highlightLast && gi !== groups.length - 1;
            return series.map((s, si) => (
              <GrowBar key={`${gi}-${si}`} x={x0 + si * (bw + gap)} width={bw} h={(height * Math.max(0, s.values[gi] ?? 0)) / max} base={height}
                color={s.color} opacity={dim ? 0.45 : 1} p={p} delay={gi / Math.max(1, groups.length)} />
            ));
          })}
        </Svg>
      ) : <View style={{ height }} />}
      <View style={{ flexDirection: 'row', marginTop: 6 }}>
        {groups.map((g, i) => (
          <Text key={i} variant="labelSmall" numberOfLines={1} style={{ flex: 1, textAlign: 'center', color: highlightLast && i === groups.length - 1 ? theme.colors.onSurface : theme.colors.onSurfaceVariant, fontWeight: highlightLast && i === groups.length - 1 ? '700' : '500' }}>
            {g}
          </Text>
        ))}
      </View>
    </View>
  );
}

function GrowBar({ x, width, h, base, color, opacity, p, delay }: { x: number; width: number; h: number; base: number; color: string; opacity: number; p: { value: number }; delay: number }) {
  const props = useAnimatedProps(() => {
    const t = Math.min(1, Math.max(0, (p.value - delay * 0.35) / 0.65));
    const hh = h * t;
    return { y: base - hh, height: Math.max(0, hh) };
  });
  return <AnimatedRect x={x} width={width} rx={Math.min(5, width / 2)} fill={color} opacity={opacity} animatedProps={props} />;
}

export interface Slice { key: string; label: string; value: number; color: string }

/** Donut with animated sweep and a centre caption (e.g. total stock value). */
export function DonutChart({ slices, size = 132, thickness = 16, center, description }: {
  slices: Slice[]; size?: number; thickness?: number; center?: React.ReactNode; description: string;
}) {
  const theme = useAppTheme();
  const total = slices.reduce((s, x) => s + Math.max(0, x.value), 0);
  const key = slices.map((s) => s.value).join(',');
  const p = useProgress(key, 1000);
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  let acc = 0;
  return (
    <View style={{ width: size, height: size }} accessible accessibilityLabel={description}>
      <Svg width={size} height={size}>
        <G rotation={-90} origin={`${size / 2}, ${size / 2}`}>
          <Circle cx={size / 2} cy={size / 2} r={r} stroke={theme.colors.surfaceVariant} strokeWidth={thickness} fill="none" />
          {total > 0 ? slices.map((s) => {
            const frac = Math.max(0, s.value) / total;
            const start = acc;
            acc += frac;
            return <Arc key={s.key} cx={size / 2} r={r} c={c} start={start} frac={frac} color={s.color} thickness={thickness} p={p} gap={slices.filter((x) => x.value > 0).length > 1 ? 0.012 : 0} />;
          }) : null}
        </G>
      </Svg>
      {center ? <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }} pointerEvents="none">{center}</View> : null}
    </View>
  );
}

function Arc({ cx, r, c, start, frac, color, thickness, p, gap }: { cx: number; r: number; c: number; start: number; frac: number; color: string; thickness: number; p: { value: number }; gap: number }) {
  const props = useAnimatedProps(() => {
    const visible = Math.max(0, Math.min(frac, p.value - start)) - (frac > gap ? gap : 0);
    return { strokeDasharray: [Math.max(0, visible) * c, c], strokeDashoffset: -start * c };
  });
  return <AnimatedCircle cx={cx} cy={cx} r={r} stroke={color} strokeWidth={thickness} strokeLinecap="butt" fill="none" animatedProps={props} />;
}

/** Tiny trend line (no axes) for KPI rows. */
export function Sparkline({ values, color, width = 84, height = 28 }: { values: number[]; color: string; width?: number; height?: number }) {
  const key = values.join(',');
  const p = useProgress(key, 900, 150);
  const max = Math.max(1, ...values), min = Math.min(0, ...values);
  const pts = values.map((v, i) => [values.length <= 1 ? width / 2 : (width * i) / (values.length - 1), height - 2 - ((height - 4) * (v - min)) / (max - min || 1)] as [number, number]);
  const d = smoothPath(pts);
  const len = approxLength(pts);
  if (values.length < 2) return <View style={{ width, height }} />;
  return (
    <Svg width={width} height={height}>
      <DrawnLine d={d} color={color} len={len} p={p} />
    </Svg>
  );
}

/** Horizontal meter that fills to `value / max` (stock levels, shares, progress). */
export function Meter({ value, max, color, track, height = 8, style }: { value: number; max: number; color: string; track?: string; height?: number; style?: StyleProp<ViewStyle> }) {
  const theme = useAppTheme();
  const reduced = useReducedMotion();
  const frac = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const v = useSharedValue(reduced ? frac : 0);
  useEffect(() => { v.value = reduced ? frac : withTiming(frac, { duration: 800, easing: EASE }); }, [frac, reduced, v]);
  const fill = useAnimatedStyle(() => ({ width: `${v.value * 100}%` }));
  return (
    <View style={[{ height, borderRadius: height / 2, backgroundColor: track ?? theme.colors.surfaceVariant, overflow: 'hidden' }, style]}>
      <Animated.View style={[{ height, borderRadius: height / 2, backgroundColor: color }, fill]} />
    </View>
  );
}

/** Proportion bar split between several parts (e.g. New vs Old), with animated widths. */
export function SplitMeter({ parts, height = 10 }: { parts: { key: string; value: number; color: string }[]; height?: number }) {
  const theme = useAppTheme();
  const total = parts.reduce((s, x) => s + Math.max(0, x.value), 0);
  return (
    <View style={{ flexDirection: 'row', height, borderRadius: height / 2, overflow: 'hidden', backgroundColor: theme.colors.surfaceVariant, gap: total ? 2 : 0 }}>
      {total ? parts.map((x) => <Grow key={x.key} frac={Math.max(0, x.value) / total} color={x.color} />) : null}
    </View>
  );
}
function Grow({ frac, color }: { frac: number; color: string }) {
  const reduced = useReducedMotion();
  const v = useSharedValue(reduced ? frac : 0);
  useEffect(() => { v.value = reduced ? frac : withTiming(frac, { duration: 800, easing: EASE }); }, [frac, reduced, v]);
  const s = useAnimatedStyle(() => ({ flexGrow: v.value, flexBasis: 0 }));
  return <Animated.View style={[{ backgroundColor: color }, s]} />;
}

/** Small colour key for charts. */
export function Legend({ items }: { items: { label: string; color: string; value?: string }[] }) {
  const theme = useAppTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
      {items.map((i) => (
        <View key={i.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={{ width: 8, height: 8, borderRadius: radius.xs, backgroundColor: i.color }} />
          <Text variant="labelMedium" style={{ color: theme.colors.onSurfaceVariant }}>{i.label}</Text>
          {i.value ? <Text variant="labelMedium" style={{ color: theme.colors.onSurface, fontWeight: '700' }}>{i.value}</Text> : null}
        </View>
      ))}
    </View>
  );
}
