import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { isThemePreference, resolveScheme, themeFor, type Theme, type ThemePreference } from './theme';

const STORAGE_KEY = 'fitbro.themePreference';

interface ThemeContextValue {
  theme: Theme;
  preference: ThemePreference;
  setPreference: (p: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

/** Light/dark theme following the OS by default; the user's choice is persisted on the device. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [preference, setPref] = useState<ThemePreference>('system');

  useEffect(() => {
    void AsyncStorage.getItem(STORAGE_KEY)
      .then((v) => {
        if (isThemePreference(v)) setPref(v);
      })
      .catch(() => undefined);
  }, []);

  const setPreference = useCallback((p: ThemePreference) => {
    setPref(p);
    void AsyncStorage.setItem(STORAGE_KEY, p).catch(() => undefined);
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({ theme: themeFor(resolveScheme(preference, system)), preference, setPreference }),
    [preference, system, setPreference],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useThemeContext(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useThemeContext must be used inside ThemeProvider');
  return ctx;
}

export function useTheme(): Theme {
  return useThemeContext().theme;
}

/** Builds a StyleSheet per theme once and caches it (themes are module constants). */
export function makeStyles<T>(factory: (t: Theme) => T): () => T {
  const cache = new Map<Theme, T>();
  return function useStyles() {
    const t = useTheme();
    let v = cache.get(t);
    if (!v) {
      v = factory(t);
      cache.set(t, v);
    }
    return v;
  };
}
