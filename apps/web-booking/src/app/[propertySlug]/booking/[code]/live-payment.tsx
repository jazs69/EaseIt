'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

/** How often the page asks again while a payment is open. */
const EVERY_MS = 4_000;
/** A guest who leaves the tab open is not polled for ever. */
const GIVE_UP_AFTER_MS = 15 * 60_000;

/**
 * Keeps the booking page current while a payment is open.
 *
 * Each refresh re-renders the page on the server, whose read of the booking
 * asks Razorpay about the open link and posts a captured payment (the API
 * throttles that per link). So the moment Razorpay has the money, "Paid"
 * changes here, with or without the webhook. Polls only while the tab is
 * visible, and stops once nothing is open or after fifteen minutes.
 */
export function LivePayment({ watching, returned }: { watching: boolean; returned: boolean }) {
  const router = useRouter();
  const [gaveUp, setGaveUp] = useState(false);

  useEffect(() => {
    if (!watching) return;
    const started = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - started > GIVE_UP_AFTER_MS) {
        clearInterval(timer);
        setGaveUp(true);
        return;
      }
      if (document.visibilityState === 'visible') router.refresh();
    }, EVERY_MS);
    return () => {
      clearInterval(timer);
    };
  }, [watching, router]);

  if (!watching || !returned) return null;
  return (
    <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
      {gaveUp
        ? 'We have not received your payment yet. If you paid, it will show here shortly; reload this page to check.'
        : 'Confirming your payment with Razorpay…'}
    </p>
  );
}
