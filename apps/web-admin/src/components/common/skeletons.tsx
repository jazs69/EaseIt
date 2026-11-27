/**
 * Loading skeletons for the staff app's route-level `loading.tsx` files.
 *
 * Why these exist: every staff page renders on the server with live data, and
 * without a loading boundary Next can neither show anything on click nor
 * prefetch the page shell, so each navigation sat on the previous screen until
 * the whole new one had been fetched. A `loading.tsx` gives the click an
 * immediate response and lets the top bar's links prefetch up to it.
 *
 * Shapes follow each screen's real layout, so content lands where the
 * placeholder was instead of jumping. Server components: no JavaScript ships
 * for them. The pulse is motion-safe only.
 */

import type { ReactNode } from 'react';

function Bar({ className }: { className: string }) {
  return <div className={`rounded-md bg-muted motion-safe:animate-pulse ${className}`} />;
}

function Busy({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className: string;
}) {
  return (
    <div className={className} aria-busy="true" aria-live="polite">
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

/** A heading, a row of stat cards and a table: most staff screens. */
export function PageSkeleton() {
  return (
    <Busy
      label="Loading…"
      className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-8 sm:px-6"
    >
      <div className="flex flex-col gap-2">
        <Bar className="h-7 w-64" />
        <Bar className="h-4 w-96 max-w-full" />
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <Bar key={index} className="h-20" />
        ))}
      </div>
      <div className="flex flex-col gap-2 rounded-xl border border-border p-4">
        {Array.from({ length: 8 }, (_, index) => (
          <Bar key={index} className="h-9" />
        ))}
      </div>
    </Busy>
  );
}

/** The reservation calendar: toolbar, then a room-by-day grid. */
export function CalendarSkeleton() {
  return (
    <Busy
      label="Loading the calendar…"
      className="flex min-h-0 w-full flex-1 flex-col gap-2 px-2 py-2 sm:px-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Bar className="h-8 w-40" />
        <Bar className="h-8 w-20" />
        <Bar className="h-8 w-24" />
        <div className="ml-auto flex gap-2">
          <Bar className="h-8 w-20" />
          <Bar className="h-8 w-32" />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden rounded-xl border border-border p-2">
        <Bar className="h-12" />
        {Array.from({ length: 14 }, (_, index) => (
          <div key={index} className="flex gap-1">
            <Bar className="h-8 w-28 shrink-0" />
            <Bar className="h-8 flex-1 opacity-60" />
          </div>
        ))}
      </div>
    </Busy>
  );
}

/** A folio: guest header with totals, action row, tabs, line table. */
export function FolioSkeleton() {
  return (
    <Busy label="Loading the folio…" className="flex w-full flex-col gap-4 px-4 py-4">
      <div className="flex flex-col gap-3 rounded-xl border border-border p-4">
        <div className="flex flex-wrap items-center gap-3">
          <Bar className="h-7 w-56" />
          <Bar className="h-6 w-24" />
          <div className="ml-auto flex gap-3">
            {Array.from({ length: 3 }, (_, index) => (
              <Bar key={index} className="h-12 w-24" />
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {Array.from({ length: 7 }, (_, index) => (
            <Bar key={index} className="h-10" />
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 6 }, (_, index) => (
          <Bar key={index} className="h-8 w-28" />
        ))}
      </div>
      <div className="flex flex-col gap-2 rounded-xl border border-border p-4">
        {Array.from({ length: 8 }, (_, index) => (
          <Bar key={index} className="h-9" />
        ))}
      </div>
    </Busy>
  );
}
