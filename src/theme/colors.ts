/**
 * New Exchange House design tokens — the single source of colour. Screens never hard-code colours:
 * they read them from the active theme (useAppTheme), so light and dark both always work.
 */
export const light = {
  background: '#F6F8FC',
  surface: '#FFFFFF',
  surfaceSecondary: '#EDF2F8',
  primary: '#173B70',
  secondary: '#268ED0',
  accent: '#27B8B0',
  text: '#26364D',
  muted: '#718096',
  border: '#E3EAF2',
  success: '#16A477',
  warning: '#E5A02A',
  error: '#DC5B62',
} as const;

export const dark = {
  background: '#091525',
  surface: '#11243B',
  surfaceSecondary: '#172C46',
  primary: '#1B3F6B',
  secondary: '#48A8E5',
  accent: '#36C6BC',
  text: '#E7EEF8',
  muted: '#94A8C1',
  border: '#263B55',
  success: '#34D399',
  warning: '#FBBF24',
  error: '#F87171',
} as const;

/** Soft backgrounds behind status colours (badges, banners). */
export const soft = {
  light: { success: '#E3F6EF', warning: '#FCF1DC', error: '#FBE7E8', info: '#E4F1FA', accent: '#E1F5F3', primary: '#E6ECF5' },
  dark: { success: '#123A30', warning: '#3D3112', error: '#3E1E24', info: '#12324C', accent: '#10363A', primary: '#1B3254' },
} as const;

/** Division identity colours (used consistently on chips, switcher and charts). */
export const divisionColor = {
  light: { NEW: '#268ED0', OLD: '#B7791F', SHARED: '#718096' },
  dark: { NEW: '#48A8E5', OLD: '#E0A84A', SHARED: '#94A8C1' },
} as const;

/** Hero gradient (header band) — navy to blue, diagonal. Used sparingly. */
export const heroGradient = { light: ['#173B70', '#1E5591', '#268ED0'], dark: ['#0B1E36', '#14365E', '#1F5F99'] } as const;

/**
 * @deprecated Kept for older imports; maps the previous brand names onto the new palette.
 */
export const palette = {
  walnut: light.primary,
  ivory: light.background,
  gold: light.accent,
  darkBg: dark.background,
  darkCard: dark.surface,
  white: '#FFFFFF',
  textPrimary: light.text,
  textSecondary: light.muted,
  success: light.success,
  warning: light.warning,
  error: light.error,
} as const;
