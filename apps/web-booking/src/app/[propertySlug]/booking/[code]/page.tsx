import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { format, money, publicBookingSchema } from '@repo/types';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@repo/ui';

import { accessCookieName } from '@/lib/booking-access';
import { BookingApiError, bookingApi } from '@/lib/booking-api';
import { loadProperty } from '@/lib/property';
import { LivePayment } from './live-payment';
import { PayButton } from './pay-button';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Your booking',
  robots: { index: false, follow: false },
};

/**
 * A guest's confirmation page. Reachable only with the booking's access
 * token, which `middleware.ts` (or the booking action) put in a cookie scoped
 * to this page; without it, or with another hotel's slug, the API answers
 * not-found and so does this page.
 */
export default async function BookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ propertySlug: string; code: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { propertySlug, code } = await params;
  const query = await searchParams;
  // The middleware turns an ?access= link into this cookie before we get here.
  const access = (await cookies()).get(accessCookieName(code))?.value;
  // Set by the middleware when Razorpay sent the guest back after paying.
  const returnedFromPayment = query['returned'] === '1';
  if (access === undefined) notFound();

  let booking;
  let prepayAvailable = false;
  try {
    const [found, property] = await Promise.all([
      bookingApi(
        `/${encodeURIComponent(propertySlug)}/bookings/${encodeURIComponent(code)}?access=${encodeURIComponent(access)}`,
        publicBookingSchema,
      ),
      loadProperty(propertySlug),
    ]);
    booking = found;
    // Offer online payment only where the hotel takes it (found in the browser
    // test: the button was offered, then refused, at a hotel without a gateway).
    prepayAvailable = property.prepayAvailable;
  } catch (error) {
    if (error instanceof BookingApiError && (error.status === 404 || error.status === 400))
      notFound();
    throw error;
  }

  const price = (minor: number) => format(money(minor, booking.currency));
  const owed = booking.balanceMinor > 0 && booking.status === 'CONFIRMED';
  const canPayOnline = owed && prepayAvailable;
  // A link is open, or the guest is back from paying and it has not posted yet.
  const watching =
    booking.status === 'CONFIRMED' &&
    (booking.payment?.status === 'ACTIVE' || (returnedFromPayment && booking.paidMinor === 0));
  const justPaid = returnedFromPayment && booking.paidMinor > 0;

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-2">
        <Badge variant="secondary" className="w-fit">
          {booking.status === 'CONFIRMED'
            ? 'Confirmed'
            : booking.status.replaceAll('_', ' ').toLowerCase()}
        </Badge>
        <h1 className="text-3xl font-semibold tracking-tight">Thank you, {booking.guestName}</h1>
        <p className="text-sm text-muted-foreground">
          Booking reference{' '}
          <span className="font-mono font-medium text-foreground">{booking.bookingCode}</span>. A
          confirmation has been emailed to you.
        </p>
      </header>
      <Card>
        <CardHeader>
          <CardTitle>{booking.roomTypeName}</CardTitle>
          <p className="text-sm text-muted-foreground">
            {booking.arrivalDate} to {booking.departureDate} · {booking.nights} night
            {booking.nights === 1 ? '' : 's'}
          </p>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-1 text-sm">
            <dt className="text-muted-foreground">Total</dt>
            <dd className="tabular text-right">{price(booking.totalMinor)}</dd>
            <dt className="text-muted-foreground">Paid</dt>
            <dd className="tabular text-right">{price(booking.paidMinor)}</dd>
            <dt className="font-medium">{owed ? 'To pay' : 'Balance'}</dt>
            <dd className="tabular text-right font-semibold">{price(booking.balanceMinor)}</dd>
          </dl>
        </CardContent>
      </Card>
      <LivePayment watching={watching} returned={returnedFromPayment} />
      {justPaid && (
        <p role="status" className="text-sm font-medium text-foreground">
          Payment received. Thank you.
        </p>
      )}
      {canPayOnline && !(returnedFromPayment && watching) && (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">
            {booking.paymentChoice === 'PAY_NOW'
              ? 'Your payment has not been received yet. You can pay now, or at the hotel.'
              : 'You chose to pay at the hotel. You can also pay now online.'}
          </p>
          <PayButton
            slug={propertySlug}
            code={booking.bookingCode}
            access={access}
            existingUrl={booking.payment?.url ?? null}
          />
        </div>
      )}
      {owed && !canPayOnline && (
        <p className="text-sm text-muted-foreground">
          The balance is payable at the hotel when you arrive.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        This browser remembers this booking. Keep your confirmation email and quote your booking
        reference if you contact the hotel.
      </p>
    </main>
  );
}
