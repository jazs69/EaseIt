'use client';

import { ThemeProvider as NextThemesProvider, useTheme } from 'next-themes';
import { useEffect } from 'react';
import type { ReactNode } from 'react';

import { MODE_STORAGE_KEY, writePreferenceCookie } from '../../lib/themes';
import { ColorThemeProvider } from './color-theme-provider';

/** Mirrors the light/dark/system choice into a cookie for server rendering. */
function ModeCookieSync() {
  const { theme } = useTheme();
  useEffect(() => {
    if (theme !== undefined) writePreferenceCookie(MODE_STORAGE_KEY, theme);
  }, [theme]);
  return null;
}

/**
 * Mode (light/dark/system) via next-themes as a `.dark` class on <html>, and
 * the colour theme via ColorThemeProvider as `data-theme`. The two are
 * independent: every theme works in every mode.
 */
export function ThemeProviders({ children }: { children: ReactNode }) {
  return (
    <NextThemesProvider
      attribute="class"
      storageKey={MODE_STORAGE_KEY}
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
    >
      <ModeCookieSync />
      <ColorThemeProvider>{children}</ColorThemeProvider>
    </NextThemesProvider>
  );
}
