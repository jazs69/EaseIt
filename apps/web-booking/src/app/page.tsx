import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Book your stay',
  robots: { index: false, follow: true },
};

/**
 * The booking site's bare address.
 *
 * Each hotel's site lives at `/{slug}`. A deployment for one hotel sets
 * `DEFAULT_PROPERTY_SLUG` (server-side, read at request time) and its bare
 * address goes straight there; guests should never land on a page that
 * explains routing. Without it, a neutral page that is never indexed.
 */
export default function BookingRootPage() {
  const slug = process.env['DEFAULT_PROPERTY_SLUG']?.trim().toLowerCase() ?? '';
  if (/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) redirect(`/${slug}`);

  return (
    <main className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center gap-3 px-6 py-20 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">Book your stay</h1>
      <p className="text-sm text-muted-foreground">
        Please use the booking link from the hotel’s own website or confirmation email.
      </p>
    </main>
  );
}
