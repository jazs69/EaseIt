import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';

import { COLOR_THEME_INIT_SCRIPT, DEFAULT_COLOR_THEME, ThemeProviders } from '@repo/ui';

import { fontVariables } from './fonts';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Book your stay', template: '%s | Book direct' },
  description: 'Book direct for the best available rate.',
  metadataBase: new URL(process.env['NEXT_PUBLIC_BOOKING_URL'] ?? 'http://localhost:3002'),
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
        {/* No theme customizer here: this is the hotel's public site, and a
            floating palette button is a staff-app feature, not a guest one. */}
        <ThemeProviders>{children}</ThemeProviders>
      </body>
    </html>
  );
}
