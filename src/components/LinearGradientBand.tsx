import React from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { useAppTheme } from '@/theme/theme';

/**
 * Hero band: navy → blue gradient (SVG — no extra native dependency). `vertical` runs it top to
 * bottom only, so its top edge is ONE colour and joins a solid navy header above without a seam.
 */
export function LinearGradientBand({ height, vertical }: { height: number; vertical?: boolean }) {
  const [a, b, c] = useAppTheme().ext.hero;
  return (
    <Svg style={[StyleSheet.absoluteFill, { height }]} width="100%" height={height} pointerEvents="none">
      <Defs>
        <LinearGradient id="band" x1="0" y1="0" x2={vertical ? '0' : '1'} y2="1">
          <Stop offset="0" stopColor={a} />
          <Stop offset="0.55" stopColor={b} />
          <Stop offset="1" stopColor={c} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height={height} fill="url(#band)" />
    </Svg>
  );
}
