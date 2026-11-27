import type { MetadataRoute } from 'next';

/**
 * Hotels' pages and policies are public and indexable. A booking's own page
 * is not: its address carries the guest's access token, so it is disallowed
 * here as well as marked `noindex` on the page itself.
 */
export default function robots(): MetadataRoute.Robots {
  const base = (process.env['NEXT_PUBLIC_BOOKING_URL'] ?? '').replace(/\/$/, '');
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/*/booking/'] }],
    ...(base === '' ? {} : { sitemap: `${base}/sitemap.xml` }),
  };
}
