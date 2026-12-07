import type { Metadata } from 'next';
import { ShieldCheck } from 'lucide-react';
import { Permission } from '@repo/types';

import { PlaceholderScreen } from '@/components/dashboard/placeholder-screen';
import { GuestDataRequests } from '@/components/guests/guest-data-requests';
import { requireHotelId } from '@/lib/property-route';
import { requireSession } from '@/lib/server-session';

export const metadata: Metadata = {
  title: 'Guest data requests',
  description: 'Give a guest a copy of their data, or erase it, when they ask.',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * Guest data requests, at `/guest-data?hotelId=31336` (SE-05).
 *
 * Finding and copying needs `data:export`; erasing needs `guest_data:erase`.
 * The server enforces both; this only decides what to show.
 */
export default async function GuestDataPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const hotelId = requireHotelId(params);
  const { session } = await requireSession();
  const canExport = session.permissions.includes(Permission.DATA_EXPORT);
  const canErase = session.permissions.includes(Permission.GUEST_DATA_ERASE);

  if (!canExport) {
    return (
      <main className="mx-auto flex w-full max-w-5xl flex-col px-4 py-8 sm:px-6">
        <PlaceholderScreen
          icon={ShieldCheck}
          title="Guest data requests"
          summary="Give a guest a copy of their data, or erase it, when they ask."
          blockedBy="Your role at this property does not include data:export."
        />
      </main>
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-8 sm:px-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Guest data requests</h1>
        <p className="text-sm text-muted-foreground">
          When a guest asks what you hold about them, or asks to be forgotten. Every step is
          recorded in the audit log, without their contact details.
        </p>
      </header>
      <GuestDataRequests hotelId={hotelId} canErase={canErase} />
    </main>
  );
}
