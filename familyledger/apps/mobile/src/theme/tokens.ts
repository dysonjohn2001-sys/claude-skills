/** FamilyLedger design tokens: deep navy + emerald, tuned for WCAG AA contrast in both modes. */
export const palette = {
  navy950: '#060D1F',
  navy900: '#0B1630',
  navy800: '#12224A',
  navy700: '#1B2F63',
  navy600: '#26408A',
  navy100: '#E3E9F7',
  navy50: '#F3F6FC',
  emerald700: '#047857',
  emerald600: '#059669',
  emerald500: '#10B981',
  emerald400: '#34D399',
  emerald100: '#D1FAE5',
  amber600: '#B45309',
  amber400: '#FBBF24',
  amber100: '#FEF3C7',
  red600: '#DC2626',
  red400: '#F87171',
  red100: '#FEE2E2',
  sky600: '#0284C7',
  sky400: '#38BDF8',
  white: '#FFFFFF',
  gray50: '#F8FAFC',
  gray100: '#F1F5F9',
  gray200: '#E2E8F0',
  gray300: '#CBD5E1',
  gray400: '#94A3B8',
  gray500: '#64748B',
  gray600: '#475569',
  gray700: '#334155',
  gray900: '#0F172A',
};

export interface Theme {
  dark: boolean;
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  textMuted: string;
  textFaint: string;
  primary: string; // navy brand
  onPrimary: string;
  accent: string; // emerald
  onAccent: string;
  accentSoft: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  info: string;
  hero: [string, string];
  chart: string[];
}

export const lightTheme: Theme = {
  dark: false,
  bg: palette.gray50,
  surface: palette.white,
  surfaceAlt: palette.navy50,
  border: palette.gray200,
  text: palette.gray900,
  textMuted: palette.gray600,
  textFaint: palette.gray500,
  primary: palette.navy800,
  onPrimary: palette.white,
  accent: palette.emerald700,
  onAccent: palette.white,
  accentSoft: palette.emerald100,
  success: palette.emerald700,
  successSoft: palette.emerald100,
  warning: palette.amber600,
  warningSoft: palette.amber100,
  danger: palette.red600,
  dangerSoft: palette.red100,
  info: palette.sky600,
  hero: [palette.navy800, palette.navy600],
  chart: ['#10B981', '#26408A', '#F59E0B', '#0EA5E9', '#EC4899', '#8B5CF6', '#EF4444', '#14B8A6', '#64748B'],
};

export const darkTheme: Theme = {
  dark: true,
  bg: palette.navy950,
  surface: palette.navy900,
  surfaceAlt: palette.navy800,
  border: '#1F2E57',
  text: '#F1F5F9',
  textMuted: '#A9B6D3',
  textFaint: '#8090B3',
  primary: palette.navy700,
  onPrimary: palette.white,
  accent: palette.emerald400,
  onAccent: palette.navy950,
  accentSoft: '#073B2E',
  success: palette.emerald400,
  successSoft: '#073B2E',
  warning: palette.amber400,
  warningSoft: '#3A2A05',
  danger: palette.red400,
  dangerSoft: '#3B0D0D',
  info: palette.sky400,
  hero: [palette.navy800, '#0E1C40'],
  chart: ['#34D399', '#7C9BF2', '#FBBF24', '#38BDF8', '#F472B6', '#A78BFA', '#F87171', '#2DD4BF', '#94A3B8'],
};

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };
export const radius = { sm: 8, md: 12, lg: 16, xl: 24, pill: 999 };
export const type = {
  display: { fontSize: 34, fontWeight: '800' as const, letterSpacing: -0.5 },
  title: { fontSize: 22, fontWeight: '700' as const, letterSpacing: -0.3 },
  heading: { fontSize: 17, fontWeight: '700' as const },
  body: { fontSize: 15, fontWeight: '400' as const },
  label: { fontSize: 13, fontWeight: '600' as const },
  caption: { fontSize: 12, fontWeight: '500' as const },
  money: { fontVariant: ['tabular-nums' as const] },
};
