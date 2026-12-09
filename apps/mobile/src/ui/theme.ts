/** Nourvana Club design tokens in a light and a dark variant. Pure module: no React Native imports. */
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

/*
 * Nourvana Club palette: calm wellness tones. Ink navy for structure, sage for growth,
 * clay as the single warm accent, sand for soft highlights, on a warm cream base.
 * Key names are kept from the original kit (`lime` is the accent slot) to avoid churn.
 */
const brand = {
  primary: '#3D405B',
  primaryDark: '#2A2C40',
  primaryLight: '#9295B8',
  lime: '#E07A5F',
  onLime: '#FFFFFF',
  white: '#FFFFFF',
  black: '#23263A',
};
export const darkPalette: Palette = {
  ...brand,
  primary: '#81B29A',
  primaryDark: '#5E9479',
  primaryLight: '#B5D6C5',
  bg: '#12131C',
  surface: '#1B1D29',
  surfaceAlt: '#252838',
  band: '#252838',
  text: '#F4F1E6',
  textMuted: '#A9AABB',
  textFaint: '#6F7186',
  border: '#2C2F41',
  highlight: '#F2CC8F',
  primarySoft: '#23352D',
  onPrimary: '#12131C',
  limeSoft: '#3A2620',
  success: '#81B29A',
  successSoft: '#1F3129',
  warning: '#F2CC8F',
  warningSoft: '#3A3222',
  danger: '#EF8A7B',
  dangerSoft: '#3D2422',
  info: '#9DB4E0',
  infoSoft: '#222C40',
  inputBg: '#F4F1E6',
  overlay: 'rgba(5,6,12,0.65)',
};
export const lightPalette: Palette = {
  ...brand,
  bg: '#F6F3EA',
  surface: '#FFFFFF',
  surfaceAlt: '#EEEADC',
  band: '#E3EDE4',
  text: '#23263A',
  textMuted: '#6B6E80',
  textFaint: '#A3A5B3',
  border: '#E5E0D1',
  highlight: '#3F7D63',
  primarySoft: '#E7E7F0',
  onPrimary: '#FFFFFF',
  limeSoft: '#F9E3DB',
  success: '#3F7D63',
  successSoft: '#DDEDE3',
  warning: '#B7832F',
  warningSoft: '#F7EBD3',
  danger: '#C0473A',
  dangerSoft: '#F8DEDA',
  info: '#4E6AA8',
  infoSoft: '#E1E8F5',
  inputBg: '#FFFFFF',
  overlay: 'rgba(35,38,58,0.45)',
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
  gradient: ['#3F7D63', '#81B29A'],
  chroma: ['rgba(129,178,154,0.05)', 'rgba(129,178,154,0.6)', 'rgba(129,178,154,0.05)'],
  card: { borderWidth: 1, borderColor: '#2C2F41', shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 4 },
};
export const lightTheme: Theme = {
  scheme: 'light',
  dark: false,
  colors: lightPalette,
  gradient: ['#3D405B', '#565A80'],
  chroma: ['rgba(61,64,91,0.08)', '#81B29A', 'rgba(61,64,91,0.08)'],
  card: { borderWidth: 0, borderColor: 'transparent', shadowColor: '#3D405B', shadowOpacity: 0.08, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 2 },
};
/** Tier accent colours (own scheme, independent of the website). */
export const TIER_COLORS = {
  nour: { fg: '#3F7D63', bg: '#DDEDE3', ring: ['#81B29A', '#3F7D63'] },
  rise: { fg: '#B7832F', bg: '#F7EBD3', ring: ['#F2CC8F', '#D9A24E'] },
  flow: { fg: '#4E6AA8', bg: '#E1E8F5', ring: ['#9DB4E0', '#4E6AA8'] },
  nirvana: { fg: '#C0473A', bg: '#F9E3DB', ring: ['#E07A5F', '#B84A4A'] },
} as const;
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
