/**
 * FitBro design tokens, based on the FitBody UI kit: purple brand, neon-lime highlights,
 * in a dark (charcoal) and a light variant. Pure module: no React Native imports.
 */
export type ColorScheme = 'light' | 'dark';
export type ThemePreference = 'system' | ColorScheme;

export interface Palette {
  bg: string;
  surface: string;
  surfaceAlt: string;
  /** Lavender band used for hero sections and the tab bar. */
  band: string;
  text: string;
  textMuted: string;
  textFaint: string;
  border: string;
  /** Headings that FitBody draws in lime on dark (purple on light for contrast). */
  highlight: string;
  primary: string;
  primaryDark: string;
  primaryLight: string;
  primarySoft: string;
  onPrimary: string;
  lime: string;
  onLime: string;
  limeSoft: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  info: string;
  infoSoft: string;
  inputBg: string;
  overlay: string;
  white: string;
  black: string;
}

const brand = {
  primary: '#896CFE',
  primaryDark: '#7254F3',
  primaryLight: '#B3A0FF',
  lime: '#E2F163',
  onLime: '#232323',
  white: '#FFFFFF',
  black: '#232323',
};

export const darkPalette: Palette = {
  ...brand,
  bg: '#0A0A0C',
  surface: '#141418',
  surfaceAlt: '#1D1D22',
  band: '#B3A0FF',
  text: '#FFFFFF',
  textMuted: '#B4B4B8',
  textFaint: '#7C7C82',
  border: '#26262C',
  highlight: '#E2F163',
  primarySoft: '#3A3352',
  onPrimary: '#FFFFFF',
  limeSoft: '#3D4024',
  success: '#4ADE80',
  successSoft: '#1F3A2A',
  warning: '#FBBF24',
  warningSoft: '#3D3220',
  danger: '#F87171',
  dangerSoft: '#422626',
  info: '#60A5FA',
  infoSoft: '#1F2F45',
  inputBg: '#FFFFFF',
  overlay: 'rgba(0,0,0,0.55)',
};

export const lightPalette: Palette = {
  ...brand,
  bg: '#F6F4FE',
  surface: '#FFFFFF',
  surfaceAlt: '#EEEAFE',
  band: '#B3A0FF',
  text: '#1E1B2E',
  textMuted: '#6B6780',
  textFaint: '#A19DB5',
  border: '#E6E1F7',
  highlight: '#7254F3',
  primarySoft: '#EEEAFE',
  onPrimary: '#FFFFFF',
  limeSoft: '#F6FAD4',
  success: '#16A34A',
  successSoft: '#DCFCE7',
  warning: '#D97706',
  warningSoft: '#FEF3C7',
  danger: '#DC2626',
  dangerSoft: '#FEE2E2',
  info: '#2563EB',
  infoSoft: '#DBEAFE',
  inputBg: '#FFFFFF',
  overlay: 'rgba(30,27,46,0.45)',
};

export interface Theme {
  scheme: ColorScheme;
  dark: boolean;
  colors: Palette;
  /** Brand gradient for hero cards and primary buttons. */
  gradient: readonly [string, string];
  /** Accent edge stops (transparent, bright, transparent) for hairlines on matte surfaces. */
  chroma: readonly [string, string, string];
  /** Card elevation: soft shadow in light mode, hairline border in dark mode. */
  card: { borderWidth: number; borderColor: string; shadowColor: string; shadowOpacity: number; shadowRadius: number; shadowOffset: { width: number; height: number }; elevation: number };
}

export const darkTheme: Theme = {
  scheme: 'dark',
  dark: true,
  colors: darkPalette,
  gradient: ['#7254F3', '#A38BFF'],
  chroma: ['rgba(255,255,255,0.03)', 'rgba(255,255,255,0.4)', 'rgba(255,255,255,0.03)'],
  card: { borderWidth: 1, borderColor: '#2A2A31', shadowColor: '#000', shadowOpacity: 0.55, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
};

export const lightTheme: Theme = {
  scheme: 'light',
  dark: false,
  colors: lightPalette,
  gradient: ['#7254F3', '#A38BFF'],
  chroma: ['rgba(114,84,243,0.1)', '#7254F3', 'rgba(114,84,243,0.1)'],
  card: { borderWidth: 0, borderColor: 'transparent', shadowColor: '#5B3FD9', shadowOpacity: 0.1, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 3 },
};

/** Effective scheme for a stored preference and the OS setting (null/undefined = unknown, treated as dark). */
export function resolveScheme(pref: ThemePreference, system: string | null | undefined): ColorScheme {
  if (pref === 'light' || pref === 'dark') return pref;
  return system === 'light' ? 'light' : 'dark';
}

export function themeFor(scheme: ColorScheme): Theme {
  return scheme === 'light' ? lightTheme : darkTheme;
}

export function isThemePreference(v: unknown): v is ThemePreference {
  return v === 'system' || v === 'light' || v === 'dark';
}

export const radius = { sm: 12, md: 16, lg: 22, xl: 30, pill: 999 } as const;
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28 } as const;

export const font = {
  hero: { fontSize: 32, fontWeight: '800' as const, letterSpacing: -0.6 },
  title: { fontSize: 26, fontWeight: '800' as const, letterSpacing: -0.4 },
  heading: { fontSize: 18, fontWeight: '700' as const, letterSpacing: -0.2 },
  body: { fontSize: 15, lineHeight: 22 },
  small: { fontSize: 13, lineHeight: 18 },
  label: { fontSize: 12, fontWeight: '700' as const, letterSpacing: 0.4 },
};

/** 1,234 / 12.3k formatting for headline numbers. */
export function compact(n: number): string {
  if (Math.abs(n) >= 100_000) return `${Math.round(n / 1000)}k`;
  if (Math.abs(n) >= 10_000) return `${(n / 1000).toFixed(1)}k`;
  return n.toLocaleString('en-US');
}
