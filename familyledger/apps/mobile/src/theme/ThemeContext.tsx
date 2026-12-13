import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { darkTheme, lightTheme, type Theme } from './tokens';

export type ThemePref = 'system' | 'light' | 'dark';
const KEY = 'familyledger.theme';

const Ctx = createContext<{ theme: Theme; pref: ThemePref; setPref: (p: ThemePref) => void }>({ theme: lightTheme, pref: 'system', setPref: () => {} });

export function AppThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [pref, setPrefState] = useState<ThemePref>('system');
  useEffect(() => {
    AsyncStorage.getItem(KEY).then((v) => v && setPrefState(v as ThemePref)).catch(() => {});
  }, []);
  const value = useMemo(() => {
    const dark = pref === 'dark' || (pref === 'system' && system === 'dark');
    return {
      theme: dark ? darkTheme : lightTheme,
      pref,
      setPref: (p: ThemePref) => {
        setPrefState(p);
        AsyncStorage.setItem(KEY, p).catch(() => {});
      },
    };
  }, [pref, system]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useTheme = () => useContext(Ctx).theme;
export const useThemePref = () => useContext(Ctx);
