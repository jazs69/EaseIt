import type { MetadataRoute } from 'next';

import { LEGAL_DOCS } from '@/lib/property';

export const dynamic = 'force-dynamic';

/**
 * The hotel's booking page and its policies.
 *
 * Lists the hotel named by `DEFAULT_PROPERTY_SLUG`: there is no public list of
 * hotels to enumerate, and a single-hotel deployment is the one that sets it.
 * Without it the sitemap is empty rather than guessed.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const base = (process.env['NEXT_PUBLIC_BOOKING_URL'] ?? '').replace(/\/$/, '');
  const slug = process.env['DEFAULT_PROPERTY_SLUG']?.trim().toLowerCase() ?? '';
  if (base === '' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) return [];
  return [
    { url: `${base}/${slug}`, changeFrequency: 'daily', priority: 1 },
    ...Object.keys(LEGAL_DOCS).map((doc) => ({
      url: `${base}/${slug}/legal/${doc}`,
      changeFrequency: 'monthly' as const,
      priority: 0.3,
    })),
  ];
}
