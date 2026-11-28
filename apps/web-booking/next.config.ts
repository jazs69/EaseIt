import path from 'node:path';

import type { NextConfig } from 'next';

/** Where gtag.js and fbevents.js are served from. */
const TRACKER_SCRIPTS = 'https://www.googletagmanager.com https://connect.facebook.net';
/** Where they report (images are already allowed from any https host). */
const TRACKER_CONNECT = [
  'https://*.google-analytics.com',
  'https://*.analytics.google.com',
  'https://*.googletagmanager.com',
  'https://www.facebook.com',
  'https://connect.facebook.net',
].join(' ');

const nextConfig: NextConfig = {
  reactStrictMode: true,

  // @repo/ui ships TypeScript source rather than compiled output so that
  // "use client" directives survive; Next has to transpile it.
  transpilePackages: ['@repo/ui'],

  typescript: {
    // Type errors fail the build. Never set this to true.
    ignoreBuildErrors: false,
  },

  // Next 16 removed the `eslint` config key along with `next lint`; linting is
  // its own Turborepo task (`pnpm lint`) running ESLint directly.

  // The API is the only backend; no rewrites or proxies are needed because
  // CORS is configured there for these three origins.
  poweredByHeader: false,

  /**
   * Security headers for the guest site, set here rather than only at the
   * proxy so they hold behind any proxy and are testable with `next start`.
   *
   * `frame-ancestors 'none'` (and X-Frame-Options for older browsers) is the
   * point: no other site may frame "Book and pay". Scripts need
   * 'unsafe-inline' because Next inlines its bootstrap and the theme script
   * without nonces; everything else is same-origin. Payment is a top-level
   * redirect to Razorpay, which a CSP does not restrict. Production only:
   * `next dev` needs eval.
   *
   * Google Analytics and the Meta Pixel are allowed by name, and only their
   * own hosts: their scripts load only after the guest accepts cookies
   * (components/analytics-consent.tsx), and only when an ID is configured.
   */
  async headers() {
    if (process.env.NODE_ENV !== 'production') return [];
    const csp = [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline' ${TRACKER_SCRIPTS}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https:",
      "font-src 'self' data:",
      `connect-src 'self' ${TRACKER_CONNECT}`,
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join('; ');
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },

  // Container builds only (CI-14): a self-contained server under
  // .next/standalone, traced from the monorepo root so workspace packages are
  // included. Off otherwise, so `next dev` / `next start` are unchanged.
  ...(process.env.NEXT_OUTPUT === 'standalone'
    ? { output: 'standalone' as const, outputFileTracingRoot: path.resolve(process.cwd(), '../..') }
    : {}),
};

export default nextConfig;
