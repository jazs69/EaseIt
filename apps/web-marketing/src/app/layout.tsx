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

const SITE_URL = process.env['NEXT_PUBLIC_MARKETING_URL'] ?? 'http://localhost:3000';

export const metadata: Metadata = {
  title: {
    default: 'EaseIt — The autonomous operating system for modern hotels',
    template: '%s | EaseIt',
  },
  description:
    'One platform for property management, two-way OTA distribution and an AI guest concierge. Zero overbooking, deterministic night audit, commission-free direct bookings.',
  metadataBase: new URL(SITE_URL),
  keywords: [
    'hotel PMS',
    'channel manager',
    'direct booking engine',
    'hospitality software',
    'night audit',
    'multi-property hotel management',
  ],
  openGraph: {
    type: 'website',
    siteName: 'EaseIt',
    title: 'EaseIt — The autonomous operating system for modern hotels',
    description: 'PMS, channel manager and AI guest concierge in one tenant-isolated platform.',
    url: SITE_URL,
  },
  twitter: {
    card: 'summary_large_image',
    title: 'EaseIt — The autonomous operating system for modern hotels',
    description: 'PMS, channel manager and AI guest concierge in one tenant-isolated platform.',
  },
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
