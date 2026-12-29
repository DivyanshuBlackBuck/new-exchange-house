import i18n from '@/localization/i18n';
import { useColorScheme } from 'react-native';
import { MD3DarkTheme, MD3LightTheme, configureFonts, useTheme, type MD3Theme } from 'react-native-paper';
import { dark as D, divisionColor, heroGradient, light as L, soft } from './colors';
import type { ThemeMode } from '@/types/models';

export interface AppTheme extends MD3Theme {
  ext: {
    success: string; warning: string; gold: string; accent: string; muted: string; border: string; surface2: string;
    positiveContainer: string; negativeContainer: string; warningContainer: string; infoContainer: string; accentContainer: string;
    division: { NEW: string; OLD: string; SHARED: string };
    hero: readonly string[];
    /** Card shadow colour for this mode. */
    shadow: string;
    /** Chart series colours, in order (sales, purchases, expenses, profit, extra). */
    chart: readonly string[];
    /** Barely-tinted surface for grouped sections and input fills. */
    subtle: string;
    /** Text on the hero band / brand surfaces. */
    onHero: string; onHeroMuted: string;
  };
}

/**
 * Typography (system font — Roboto on Android — with full Devanagari coverage). Sizes follow the
 * design system: display 32 · h1 26 · h2 20 · h3 16 · body 14.5 · label 13 · caption 12.
 * Text scales with the phone's font-size setting.
 */
const TYPE = {
    displayMedium: { fontSize: 40, lineHeight: 46, fontWeight: '800', letterSpacing: -1.2 },
    displaySmall: { fontSize: 32, lineHeight: 38, fontWeight: '700', letterSpacing: -0.6 },
    headlineMedium: { fontSize: 26, lineHeight: 32, fontWeight: '700', letterSpacing: -0.4 },
    headlineSmall: { fontSize: 22, lineHeight: 28, fontWeight: '700', letterSpacing: -0.3 },
    titleLarge: { fontSize: 20, lineHeight: 26, fontWeight: '600', letterSpacing: -0.2 },
    titleMedium: { fontSize: 16, lineHeight: 22, fontWeight: '600', letterSpacing: 0 },
    titleSmall: { fontSize: 14.5, lineHeight: 20, fontWeight: '600', letterSpacing: 0 },
    bodyLarge: { fontSize: 16, lineHeight: 23, fontWeight: '400', letterSpacing: 0 },
    bodyMedium: { fontSize: 14.5, lineHeight: 21, fontWeight: '400', letterSpacing: 0 },
    bodySmall: { fontSize: 12, lineHeight: 17, fontWeight: '400', letterSpacing: 0.1 },
    labelLarge: { fontSize: 13, lineHeight: 18, fontWeight: '600', letterSpacing: 0.1 },
    labelMedium: { fontSize: 12.5, lineHeight: 17, fontWeight: '500', letterSpacing: 0.1 },
    labelSmall: { fontSize: 11, lineHeight: 15, fontWeight: '600', letterSpacing: 0.4 },
} as const;
const fonts = configureFonts({ config: TYPE });

/**
 * Hindi (Devanagari) typography: the same sizes and weights, but NO letter-spacing — on Android any
 * tracking makes Devanagari (conjuncts, matras) measure narrower than it draws, so words wrap out of
 * sight or get cut — and taller lines (≥ 1.5 × size) so matras above and below are never clipped.
 */
const hindiFonts = configureFonts({
  config: Object.fromEntries(Object.entries(TYPE).map(([k, v]) => [k, { ...v, letterSpacing: 0, lineHeight: Math.max(v.lineHeight, Math.ceil(v.fontSize * 1.5)) }])) as unknown as typeof TYPE,
});

/** Letter-spacing for inline styles: none in Hindi (see `hindiFonts`). */
export const tracking = (v: number) => (i18n.language?.startsWith('hi') ? 0 : v);

export const lightTheme: AppTheme = {
  ...MD3LightTheme,
  fonts,
  roundness: 4,
  colors: {
    ...MD3LightTheme.colors,
    primary: L.primary, onPrimary: '#FFFFFF', primaryContainer: soft.light.primary, onPrimaryContainer: L.primary,
    secondary: L.secondary, onSecondary: '#FFFFFF', secondaryContainer: soft.light.info, onSecondaryContainer: L.primary,
    tertiary: L.accent, onTertiary: '#FFFFFF', tertiaryContainer: soft.light.accent, onTertiaryContainer: '#0E5A55',
    background: L.background, onBackground: L.text,
    surface: L.surface, onSurface: L.text, surfaceVariant: L.surfaceSecondary, onSurfaceVariant: L.muted,
    outline: '#C9D5E3', outlineVariant: L.border,
    error: L.error, onError: '#FFFFFF', errorContainer: soft.light.error, onErrorContainer: '#8A2A31',
    surfaceDisabled: 'rgba(38,54,77,0.10)', onSurfaceDisabled: 'rgba(38,54,77,0.38)', backdrop: 'rgba(9,21,37,0.45)',
    elevation: { level0: 'transparent', level1: L.surface, level2: '#FAFBFE', level3: L.surfaceSecondary, level4: '#E8EEF6', level5: '#E3EAF2' },
  },
  ext: {
    success: L.success, warning: L.warning, gold: L.accent, accent: L.accent, muted: L.muted, border: L.border, surface2: L.surfaceSecondary,
    positiveContainer: soft.light.success, negativeContainer: soft.light.error, warningContainer: soft.light.warning, infoContainer: soft.light.info,
    accentContainer: soft.light.accent, division: divisionColor.light, hero: heroGradient.light, shadow: '#173B70',
    chart: ['#268ED0', '#27B8B0', '#E5A02A', '#173B70', '#8B7FD1'], subtle: '#F1F5FA', onHero: '#FFFFFF', onHeroMuted: 'rgba(255,255,255,0.72)',
  },
};

export const darkTheme: AppTheme = {
  ...MD3DarkTheme,
  fonts,
  roundness: 4,
  colors: {
    ...MD3DarkTheme.colors,
    // In dark mode the brand navy is too dark for controls: interactive colour = secondary blue.
    primary: D.secondary, onPrimary: '#06182B', primaryContainer: D.primary, onPrimaryContainer: '#D6E8F8',
    secondary: D.secondary, onSecondary: '#06182B', secondaryContainer: soft.dark.info, onSecondaryContainer: '#D6E8F8',
    tertiary: D.accent, onTertiary: '#062523', tertiaryContainer: soft.dark.accent, onTertiaryContainer: '#C8F1EE',
    background: D.background, onBackground: D.text,
    surface: D.surface, onSurface: D.text, surfaceVariant: D.surfaceSecondary, onSurfaceVariant: D.muted,
    outline: '#3A5272', outlineVariant: D.border,
    error: D.error, onError: '#2B0A0E', errorContainer: soft.dark.error, onErrorContainer: '#FFD9DC',
    surfaceDisabled: 'rgba(231,238,248,0.12)', onSurfaceDisabled: 'rgba(231,238,248,0.38)', backdrop: 'rgba(0,0,0,0.6)',
    elevation: { level0: 'transparent', level1: D.surface, level2: '#13283F', level3: D.surfaceSecondary, level4: '#1A304C', level5: '#1D3451' },
  },
  ext: {
    success: D.success, warning: D.warning, gold: D.accent, accent: D.accent, muted: D.muted, border: D.border, surface2: D.surfaceSecondary,
    positiveContainer: soft.dark.success, negativeContainer: soft.dark.error, warningContainer: soft.dark.warning, infoContainer: soft.dark.info,
    accentContainer: soft.dark.accent, division: divisionColor.dark, hero: heroGradient.dark, shadow: '#000000',
    chart: ['#48A8E5', '#36C6BC', '#FBBF24', '#9DB8E0', '#A99CF0'], subtle: '#0E1F33', onHero: '#FFFFFF', onHeroMuted: 'rgba(231,238,248,0.72)',
  },
};

const hindiLight: AppTheme = { ...lightTheme, fonts: hindiFonts };
const hindiDark: AppTheme = { ...darkTheme, fonts: hindiFonts };

/** Theme for the colour mode and the app language (Hindi gets Devanagari-safe typography). */
export function useResolvedTheme(mode: ThemeMode, language: string = 'en'): AppTheme {
  const system = useColorScheme();
  const dark = mode === 'dark' || (mode === 'system' && system === 'dark');
  if (language.startsWith('hi')) return dark ? hindiDark : hindiLight;
  return dark ? darkTheme : lightTheme;
}

export const useAppTheme = () => useTheme<AppTheme>();

/** Spacing scale (4-pt grid). */
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
/** Radius scale: inputs/buttons 12, cards 16, sheets 22, pills 999. */
export const radius = { xs: 8, sm: 12, md: 16, lg: 22, pill: 999 } as const;
/** Two soft elevation levels (shadows are subtle on purpose). */
export const elevation = {
  1: { shadowOpacity: 0.06, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
  2: { shadowOpacity: 0.12, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
  3: { shadowOpacity: 0.18, shadowRadius: 28, shadowOffset: { width: 0, height: 14 }, elevation: 12 },
} as const;
/** Motion tokens (ms). */
export const motion = { fast: 160, base: 240, slow: 380, stagger: 45, countUp: 900 } as const;
/** Touch target minimum (Android guideline). */
export const touch = 48;
