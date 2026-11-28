import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';

import {
  COLOR_THEME_INIT_SCRIPT,
  DEFAULT_COLOR_THEME,
  ThemeCustomizer,
  ThemeProviders,
} from '@repo/ui';

import { fontVariables } from './fonts';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'EaseIt PMS', template: '%s | EaseIt PMS' },
  description: 'Staff dashboard: reservations, folios, housekeeping and night audit.',
  // Internal tooling must never be indexed.
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  // Browser chrome follows the mode; the palette-specific colour is not worth
  // a client round-trip.
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#09090b' },
  ],
  colorScheme: 'light dark',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      data-theme={DEFAULT_COLOR_THEME}
      className={fontVariables}
      suppressHydrationWarning
    >
      <head>
        {/* Before paint: sets data-theme from the saved choice so a reload never
            flashes the default palette. next-themes injects its own for .dark. */}
        <script dangerouslySetInnerHTML={{ __html: COLOR_THEME_INIT_SCRIPT }} />
      </head>
      {/* Browser extensions (e.g. ColorZilla's cz-shortcut-listen) add attributes to
          <body> before React loads. This covers <body>'s own attributes only. */}
      <body
        className="min-h-screen bg-background font-sans text-foreground antialiased"
        suppressHydrationWarning
      >
        <ThemeProviders>
          {children}
          <ThemeCustomizer />
        </ThemeProviders>
      </body>
    </html>
  );
}
