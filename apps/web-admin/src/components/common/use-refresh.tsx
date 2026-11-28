'use client';

/**
 * Re-render the current page's server data, with visible progress.
 *
 * After an action that changes the whole stay (a room move, a cancellation, a
 * date change, a check-out) the screen is redrawn from the server with
 * `router.refresh()`. On its own that gives no feedback: the old screen stays
 * up until the new one arrives, and a clerk cannot tell "working" from
 * "nothing happened". Running it inside a transition keeps the page responsive
 * and exposes `refreshing`, which `RefreshBar` turns into a thin progress bar.
 *
 * Actions that the server answers with the updated data (payments, charges,
 * discounts, housekeeping status) patch the screen directly and do not need
 * this.
 */

import { useRouter } from 'next/navigation';
import { useCallback, useTransition } from 'react';

export function useRefresh(): { refresh: () => void; refreshing: boolean } {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const refresh = useCallback(() => {
    startTransition(() => {
      router.refresh();
    });
  }, [router]);
  return { refresh, refreshing };
}

/** A thin bar across the top of the window while a refresh is in flight. */
export function RefreshBar({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-0 z-[80] h-0.5 overflow-hidden bg-primary/20"
    >
      <span className="sr-only">Updating…</span>
      <div className="h-full w-1/3 bg-primary motion-safe:animate-[refresh-slide_1s_ease-in-out_infinite]" />
    </div>
  );
}
