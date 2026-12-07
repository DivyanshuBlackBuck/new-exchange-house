import React from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { palette } from '@/theme/colors';

/** Walnut header band with a subtle sheen (SVG gradient — no extra native dependency). */
export function LinearGradientBand({ height }: { height: number }) {
  return (
    <Svg style={[StyleSheet.absoluteFill, { height }]} width="100%" height={height} pointerEvents="none">
      <Defs>
        <LinearGradient id="band" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={palette.walnut} stopOpacity="1" />
          <Stop offset="1" stopColor={palette.walnut} stopOpacity="0.82" />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height={height} fill="url(#band)" />
    </Svg>
  );
}
