'use client';

/**
 * Live payments on a staff screen.
 *
 * While a booking's folio or drawer is open, ask the API every few seconds
 * to check the booking's open Razorpay links (it posts any captured payment;
 * each link is asked about at Razorpay at most once every few seconds however
 * many screens poll), and call `onChange` when what the booking has been paid
 * moves. So a guest paying online appears on the desk's screen without anyone
 * pressing "Check payment" or reloading, webhook or not.
 *
 * Polls only while the tab is visible. A failed poll is not an error the clerk
 * needs to see: the next one asks again, and "Check payment" stays available.
 */

import { useEffect, useRef } from 'react';

import { syncReservationPayments } from '@/lib/properties-client';

const EVERY_MS = 8_000;

export function useLivePayments({
  hotelId,
  reservationId,
  enabled,
  onChange,
}: {
  hotelId: string;
  reservationId: string | null;
  /** Off for a stay that can no longer take a payment, or when nothing is open. */
  enabled: boolean;
  onChange: () => void;
}): void {
  // The latest callback, without restarting the poll each render.
  const changed = useRef(onChange);
  useEffect(() => {
    changed.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!enabled || reservationId === null) return;
    let last: number | null = null;
    let inFlight: AbortController | null = null;

    const poll = (): void => {
      if (document.visibilityState !== 'visible' || inFlight !== null) return;
      const controller = new AbortController();
      inFlight = controller;
      syncReservationPayments(hotelId, reservationId, controller.signal)
        .then((result) => {
          if (last !== null && result.paidAmountMinor !== last) changed.current();
          last = result.paidAmountMinor;
        })
        .catch(() => {
          // Deliberately quiet: the next tick retries, and the screen still
          // shows what it last knew. Nothing is lost by a missed poll.
        })
        .finally(() => {
          if (inFlight === controller) inFlight = null;
        });
    };

    poll();
    const timer = setInterval(poll, EVERY_MS);
    return () => {
      clearInterval(timer);
      inFlight?.abort();
    };
  }, [hotelId, reservationId, enabled]);
}
