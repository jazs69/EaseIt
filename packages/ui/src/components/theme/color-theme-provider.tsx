'use client';

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';

import {
  COLOR_THEME_STORAGE_KEY,
  DEFAULT_COLOR_THEME,
  isColorTheme,
  writePreferenceCookie,
  type ColorTheme,
} from '../../lib/themes';

/**
 * The active colour theme lives in one place: the `data-theme` attribute on
 * <html>. The blocking head script sets it before paint; this provider reads
 * it as an external store and writes it (plus localStorage and a cookie) on
 * change. Holding a second copy in React state is how the two drift apart.
 */

interface ColorThemeContextValue {
  colorTheme: ColorTheme;
  setColorTheme: (theme: ColorTheme) => void;
}

const ColorThemeContext = createContext<ColorThemeContextValue | null>(null);

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab changing the theme should re-skin this one too.
  const onStorage = (event: StorageEvent): void => {
    if (event.key === COLOR_THEME_STORAGE_KEY && isColorTheme(event.newValue)) {
      applyColorTheme(event.newValue, false);
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

function getSnapshot(): ColorTheme {
  const value = document.documentElement.getAttribute('data-theme');
  return isColorTheme(value) ? value : DEFAULT_COLOR_THEME;
}

function getServerSnapshot(): ColorTheme {
  return DEFAULT_COLOR_THEME;
}

let transitionTimer: ReturnType<typeof setTimeout> | undefined;

function applyColorTheme(theme: ColorTheme, persist: boolean): void {
  const root = document.documentElement;
  if (root.getAttribute('data-theme') !== theme) {
    // Cross-fade for one change only; the CSS rule itself is skipped under
    // prefers-reduced-motion.
    root.classList.add('theme-transition');
    clearTimeout(transitionTimer);
    transitionTimer = setTimeout(() => {
      root.classList.remove('theme-transition');
    }, 200);
    root.setAttribute('data-theme', theme);
  }
  if (persist) {
    try {
      window.localStorage.setItem(COLOR_THEME_STORAGE_KEY, theme);
    } catch {
      // Storage can be unavailable (private mode, quota). The cookie below
      // still carries the choice, so this is handled, not swallowed.
    }
    writePreferenceCookie(COLOR_THEME_STORAGE_KEY, theme);
  }
  for (const listener of listeners) listener();
}

export function ColorThemeProvider({ children }: { children: ReactNode }) {
  const colorTheme = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const setColorTheme = useCallback((theme: ColorTheme) => {
    applyColorTheme(theme, true);
  }, []);
  const value = useMemo(() => ({ colorTheme, setColorTheme }), [colorTheme, setColorTheme]);
  return <ColorThemeContext.Provider value={value}>{children}</ColorThemeContext.Provider>;
}

export function useColorTheme(): ColorThemeContextValue {
  const ctx = useContext(ColorThemeContext);
  if (ctx === null) {
    throw new Error('useColorTheme must be used inside <ThemeProviders>');
  }
  return ctx;
}
