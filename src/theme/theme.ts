import { useColorScheme } from 'react-native';
import { MD3DarkTheme, MD3LightTheme, configureFonts, useTheme, type MD3Theme } from 'react-native-paper';
import { palette as p } from './colors';
import type { ThemeMode } from '@/types/models';

export interface AppTheme extends MD3Theme {
  ext: { success: string; warning: string; gold: string; positiveContainer: string; negativeContainer: string };
}

// Serif headings give a premium showroom feel; body uses the system sans-serif. Both are system
// fonts on Android (no download) with full Devanagari coverage.
const serif = 'serif';
const fonts = configureFonts({
  config: {
    displaySmall: { fontFamily: serif, fontWeight: '600' },
    headlineLarge: { fontFamily: serif, fontWeight: '600' },
    headlineMedium: { fontFamily: serif, fontWeight: '600' },
    headlineSmall: { fontFamily: serif, fontWeight: '600' },
    titleLarge: { fontFamily: serif, fontWeight: '600' },
  },
});

export const lightTheme: AppTheme = {
  ...MD3LightTheme,
  fonts,
  roundness: 4,
  colors: {
    ...MD3LightTheme.colors,
    primary: p.walnut, onPrimary: p.white, primaryContainer: p.walnutContainer, onPrimaryContainer: p.textPrimary,
    secondary: p.gold, onSecondary: p.textPrimary, secondaryContainer: p.goldContainer, onSecondaryContainer: p.textPrimary,
    tertiary: p.success, onTertiary: p.white,
    background: p.ivory, onBackground: p.textPrimary,
    surface: p.white, onSurface: p.textPrimary, surfaceVariant: p.ivoryVariant, onSurfaceVariant: p.textSecondary,
    outline: p.outlineLight, outlineVariant: p.ivoryVariant,
    error: p.error, onError: p.white, errorContainer: '#FEE2E2', onErrorContainer: '#7F1D1D',
    elevation: { level0: 'transparent', level1: p.white, level2: '#FBF8F2', level3: '#F3ECE0', level4: '#F0E8DA', level5: p.ivoryVariant },
  },
  ext: { success: p.success, warning: p.warning, gold: p.gold, positiveContainer: '#DCFCE7', negativeContainer: '#FEE2E2' },
};

export const darkTheme: AppTheme = {
  ...MD3DarkTheme,
  fonts,
  roundness: 4,
  colors: {
    ...MD3DarkTheme.colors,
    primary: p.gold, onPrimary: p.darkBg, primaryContainer: '#4A3A1A', onPrimaryContainer: p.goldContainer,
    secondary: p.walnutLight, onSecondary: p.darkBg, secondaryContainer: '#4A3426', onSecondaryContainer: p.walnutContainer,
    tertiary: p.success, onTertiary: p.white,
    background: p.darkBg, onBackground: p.ivory,
    surface: p.darkCard, onSurface: p.ivory, surfaceVariant: p.darkCardHigh, onSurfaceVariant: p.darkSecondaryText,
    outline: p.outlineDark, outlineVariant: p.darkCardHigh,
    error: p.error, onError: p.white, errorContainer: '#3F1D1D', onErrorContainer: '#FECACA',
    elevation: { level0: 'transparent', level1: p.darkCard, level2: '#2E2C2B', level3: p.darkCardHigh, level4: '#363331', level5: '#3A3634' },
  },
  ext: { success: p.success, warning: p.warning, gold: p.gold, positiveContainer: '#14361F', negativeContainer: '#3F1D1D' },
};

export function useResolvedTheme(mode: ThemeMode): AppTheme {
  const system = useColorScheme();
  const dark = mode === 'dark' || (mode === 'system' && system === 'dark');
  return dark ? darkTheme : lightTheme;
}

export const useAppTheme = () => useTheme<AppTheme>();

/** Spacing scale for consistent rhythm. */
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 10, md: 16, lg: 22 } as const;
