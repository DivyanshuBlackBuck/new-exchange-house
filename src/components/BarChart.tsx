import React, { useEffect } from 'react';
import { View } from 'react-native';
import { Text } from 'react-native-paper';
import Svg, { Line, Rect } from 'react-native-svg';
import Animated, { useAnimatedProps, useSharedValue, withTiming } from 'react-native-reanimated';
import { space, useAppTheme } from '@/theme/theme';

export interface BarGroup { label: string; first: number; second: number }
const AnimatedRect = Animated.createAnimatedComponent(Rect);
const H = 160;

function Bar({ x, width, value, max, color }: { x: number; width: number; value: number; max: number; color: string }) {
  const progress = useSharedValue(0);
  useEffect(() => { progress.value = 0; progress.value = withTiming(1, { duration: 450 }); }, [value, max, progress]);
  const props = useAnimatedProps(() => {
    const h = (H * value * progress.value) / max;
    return { y: H - h, height: h };
  });
  return <AnimatedRect x={x} width={width} rx={3} fill={color} animatedProps={props} />;
}

/** Lightweight grouped bar chart (react-native-svg). Values are paise; scaled only for drawing. */
export function GroupedBarChart({ groups, firstColor, secondColor, firstLabel, secondLabel, description }: {
  groups: BarGroup[]; firstColor: string; secondColor: string; firstLabel: string; secondLabel: string; description: string;
}) {
  const theme = useAppTheme();
  const [width, setWidth] = React.useState(0);
  const max = Math.max(1, ...groups.map((g) => Math.max(g.first, g.second)));
  const slot = groups.length ? width / groups.length : 0;
  const bw = Math.min(slot * 0.32, 14);
  const labelEvery = groups.length <= 8 ? 1 : groups.length <= 16 ? 2 : 5;
  return (
    <View accessible accessibilityLabel={description} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <Svg width="100%" height={H}>
        {[0, 1, 2, 3].map((i) => (
          <Line key={i} x1={0} x2={width} y1={(H * i) / 3} y2={(H * i) / 3} stroke={theme.colors.outlineVariant} strokeDasharray="4 4" strokeWidth={1} />
        ))}
        {groups.map((g, i) => {
          const cx = slot * i + slot / 2;
          return (
            <React.Fragment key={i}>
              <Bar x={cx - bw - 1.5} width={bw} value={g.first} max={max} color={firstColor} />
              <Bar x={cx + 1.5} width={bw} value={g.second} max={max} color={secondColor} />
            </React.Fragment>
          );
        })}
      </Svg>
      <View style={{ flexDirection: 'row' }}>
        {groups.map((g, i) => (
          <Text key={i} variant="labelSmall" numberOfLines={1} style={{ flex: 1, textAlign: 'center', color: theme.colors.onSurfaceVariant }}>
            {i % labelEvery === 0 ? g.label : ''}
          </Text>
        ))}
      </View>
      <View style={{ flexDirection: 'row', marginTop: space.sm, gap: space.lg }}>
        {[[firstColor, firstLabel], [secondColor, secondLabel]].map(([c, l]) => (
          <View key={l} style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: c, marginRight: space.xs }} />
            <Text variant="labelMedium">{l}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
