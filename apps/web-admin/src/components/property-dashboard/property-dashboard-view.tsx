'use client';

/**
 * The operations dashboard body: greeting, date picker, the eight KPI tabs,
 * the filter toolbar and the reservation feed.
 *
 * ===========================================================================
 * Metric and date changes are **URL state**, not component state.
 *
 * Each tab selects a different slice of the database — `ARRIVALS` and
 * `DEPARTURES` differ by which date column they match, `NEW_BOOKINGS` by
 * creation instant — so switching tabs is a new server query, not a filter
 * over data already in hand. Driving that through the URL means a clerk can
 * bookmark "departures today", the back button works through their own tab
 * history, and a refresh lands on the same view. Holding it in `useState`
 * would lose all three.
 *
 * The free-text search is the opposite case: it runs over the rows already
 * loaded, so it stays local and filters on every keystroke with no round trip.
 * ===========================================================================
 */

import { cn } from '@repo/ui';
import { DASHBOARD_METRIC_LABELS, type DashboardMetric, type PropertyDashboard } from '@repo/types';
import { CalendarDays, Download, Funnel, Loader2, Search } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';

import { formatMoney } from '@/lib/money';

import { ReservationCard } from './reservation-card';

/** Tab order and colour, matching the reference screen. */
const METRIC_ORDER: readonly DashboardMetric[] = [
  'NEW_BOOKINGS',
  'IN_HOUSE',
  'ARRIVALS',
  'DEPARTURES',
  'CANCELLATIONS',
  'ON_HOLD',
  'NO_SHOWS',
  'MAGIC_LINK',
];

const METRIC_TONE: Record<DashboardMetric, { idle: string; active: string; value: string }> = {
  NEW_BOOKINGS: {
    idle: 'border-primary/15 bg-primary/[0.07] hover:border-primary/35',
    active: 'border-primary bg-primary/[0.16]',
    value: 'text-primary',
  },
  IN_HOUSE: {
    idle: 'border-success/15 bg-success/[0.07] hover:border-success/35',
    active: 'border-success bg-success/[0.16]',
    value: 'text-success',
  },
  ARRIVALS: {
    idle: 'border-warning/15 bg-warning/[0.07] hover:border-warning/35',
    active: 'border-warning bg-warning/[0.16]',
    value: 'text-warning',
  },
  DEPARTURES: {
    idle: 'border-chart-2/15 bg-chart-2/[0.07] hover:border-chart-2/35',
    active: 'border-chart-2 bg-chart-2/[0.16]',
    value: 'text-chart-2',
  },
  CANCELLATIONS: {
    idle: 'border-destructive/15 bg-destructive/[0.07] hover:border-destructive/35',
    active: 'border-destructive bg-destructive/[0.16]',
    value: 'text-destructive',
  },
  ON_HOLD: {
    idle: 'border-muted-foreground/15 bg-muted-foreground/[0.07] hover:border-muted-foreground/35',
    active: 'border-muted-foreground bg-muted-foreground/[0.16]',
    value: 'text-foreground',
  },
  NO_SHOWS: {
    idle: 'border-muted-foreground/15 bg-muted-foreground/[0.07] hover:border-muted-foreground/35',
    active: 'border-muted-foreground bg-muted-foreground/[0.16]',
    value: 'text-foreground',
  },
  MAGIC_LINK: {
    idle: 'border-chart-5/15 bg-chart-5/[0.07] hover:border-chart-5/35',
    active: 'border-chart-5 bg-chart-5/[0.16]',
    value: 'text-chart-5',
  },
};

const METRIC_COUNT_KEY: Record<DashboardMetric, keyof PropertyDashboard['metrics']> = {
  NEW_BOOKINGS: 'newBookingsCount',
  IN_HOUSE: 'inHouseCount',
  ARRIVALS: 'arrivalsCount',
  DEPARTURES: 'departuresCount',
  CANCELLATIONS: 'cancellationsCount',
  ON_HOLD: 'onHoldCount',
  NO_SHOWS: 'noShowsCount',
  MAGIC_LINK: 'magicLinkCount',
};

/** `2026-10-16` -> `16 Oct 2026`. */
function formatLongDate(isoDate: string): string {
  const [year = '', month = '01', day = '01'] = isoDate.split('-');
  const monthName =
    ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][
      Number(month) - 1
    ] ?? month;
  return `${day} ${monthName} ${year}`;
}

/**
 * Greeting from the property's own wall clock.
 *
 * Takes the hour as an argument rather than reading `new Date()` so that the
 * caller decides which clock applies — a hotel in Asia/Kolkata should not be
 * greeted "good evening" because the browser is in London.
 */
function greetingFor(hour: number): string {
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export interface PropertyDashboardViewProps {
  dashboard: PropertyDashboard;
  /** Hour 0-23 at the property, resolved server-side from its timezone. */
  localHour: number;
}

export function PropertyDashboardView({ dashboard, localHour }: PropertyDashboardViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  // `useTransition` keeps the current rows on screen while the new slice
  // loads, instead of blanking the feed on every tab click.
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState('');

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (needle.length === 0) return dashboard.reservations;

    return dashboard.reservations.filter((reservation) =>
      [
        reservation.guestName,
        reservation.bookingCode,
        reservation.roomNumber,
        reservation.guestPhone,
        reservation.roomTypeName,
      ]
        .filter((field): field is string => field !== null)
        .some((field) => field.toLowerCase().includes(needle)),
    );
  }, [dashboard.reservations, search]);

  /**
   * Pushes changed parameters, preserving the rest.
   *
   * `null` removes a parameter, which is how "Today" works: dropping `date`
   * lets the server supply the property's own current date, rather than this
   * component guessing it from the browser's clock and timezone.
   */
  function navigate(changes: Record<string, string | null>): void {
    const next = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) {
        next.delete(key);
      } else {
        next.set(key, value);
      }
    }
    startTransition(() => {
      router.push(`/property-dashboard?${next.toString()}`, { scroll: false });
    });
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Greeting and date */}
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          {greetingFor(localHour)}
        </h1>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span>Here is what is going on with your property on</span>
          <label className="relative inline-flex items-center">
            <CalendarDays
              className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="date"
              value={dashboard.targetDate}
              onChange={(event) => {
                if (event.target.value.length > 0) navigate({ date: event.target.value });
              }}
              aria-label="Operational date"
              className="tabular rounded-lg border border-border bg-card/60 py-1.5 pr-2 pl-8 text-xs font-medium text-foreground focus:border-primary focus:ring-1 focus:ring-ring focus:outline-none"
            />
          </label>
          {/* Only when it would do something — a "Today" button on today is
              a control that does nothing, and the calendar's behaves the same
              way: it drops the parameter rather than setting a date. */}
          {dashboard.targetDate === dashboard.property.today ? null : (
            <button
              type="button"
              onClick={() => {
                navigate({ date: null });
              }}
              title={`Back to ${dashboard.property.today} (${dashboard.property.timezone})`}
              className="rounded-lg border border-border bg-card/60 px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-foreground/25"
            >
              Today
            </button>
          )}
          <span className="tabular text-xs text-muted-foreground/80">
            {formatLongDate(dashboard.targetDate)}
            {dashboard.targetDate === dashboard.property.today ? (
              <span className="ml-1.5 text-[10px] text-muted-foreground">(today)</span>
            ) : null}
            {/* The books being behind the calendar means an audit is overdue.
                Worth saying on the operational screen, because every charge
                posted now lands on that older date. */}
            {dashboard.targetDate !== dashboard.property.businessDate ? (
              <span className="ml-1.5 rounded border border-warning/25 bg-warning/10 px-1.5 py-0.5 text-[10px] text-warning">
                business date {dashboard.property.businessDate}
              </span>
            ) : null}
          </span>
        </div>
      </header>

      {/* The last closed day, as the night audit froze it (GR-02). Present
          only for a caller who may read financial reports, and only when the
          audit closed that day. */}
      {dashboard.lastClosedDay === null ? null : (
        <section
          aria-label="Last closed day"
          className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-xl border border-border bg-card/40 px-4 py-2.5 text-xs text-muted-foreground"
        >
          <span className="font-medium text-foreground/80">
            Closed {formatLongDate(dashboard.lastClosedDay.businessDate)}
          </span>
          <span className="tabular">
            Occupancy{' '}
            <span className="text-foreground">
              {(dashboard.lastClosedDay.occupancyBp / 100).toFixed(1)}%
            </span>{' '}
            ({dashboard.lastClosedDay.roomsSold}/{dashboard.lastClosedDay.roomsAvailable})
          </span>
          <span className="tabular">
            ADR{' '}
            <span className="text-foreground">
              {dashboard.lastClosedDay.adrMinor === null
                ? '—'
                : formatMoney(dashboard.lastClosedDay.adrMinor, dashboard.property.currency)}
            </span>
          </span>
          <span className="tabular">
            RevPAR{' '}
            <span className="text-foreground">
              {formatMoney(dashboard.lastClosedDay.revparMinor, dashboard.property.currency)}
            </span>
          </span>
          <span className="tabular">
            Room revenue{' '}
            <span className="text-foreground">
              {formatMoney(dashboard.lastClosedDay.roomRevenueMinor, dashboard.property.currency)}
            </span>
          </span>
          <Link
            href={`/revenue?hotelId=${encodeURIComponent(dashboard.property.code)}`}
            className="ml-auto text-primary hover:text-primary"
          >
            Revenue →
          </Link>
        </section>
      )}

      {/* KPI tabs */}
      <div
        role="tablist"
        aria-label="Operational metrics"
        className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8"
      >
        {METRIC_ORDER.map((metric) => {
          const active = dashboard.activeMetric === metric;
          const tone = METRIC_TONE[metric];
          const count = dashboard.metrics[METRIC_COUNT_KEY[metric]];

          return (
            <button
              key={metric}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                navigate({ metric });
              }}
              className={cn(
                'flex flex-col items-start gap-1 rounded-xl border px-3 py-2.5 text-left transition-colors',
                active ? tone.active : tone.idle,
              )}
            >
              <span className="flex w-full items-center justify-between gap-1">
                <span className={cn('tabular text-xl font-bold', tone.value)}>{count}</span>
                {active ? (
                  <span
                    aria-hidden="true"
                    className="size-1.5 shrink-0 rounded-full bg-current opacity-80"
                  />
                ) : null}
              </span>
              <span className="text-[11px] leading-tight font-medium text-foreground/80">
                {DASHBOARD_METRIC_LABELS[metric]}
              </span>
            </button>
          );
        })}
      </div>

      {/* Filter toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
            }}
            placeholder="Search tags..."
            aria-label="Filter the loaded reservations by guest, room, booking code or category"
            className="w-56 rounded-lg border border-border bg-card/60 py-2 pr-3 pl-9 text-xs text-foreground placeholder:text-muted-foreground/80 focus:border-primary focus:ring-1 focus:ring-ring focus:outline-none"
          />
        </div>

        <button
          type="button"
          disabled
          title="Alternative sort orders arrive with the reporting module"
          className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-border bg-card/60 px-3 py-2 text-xs text-muted-foreground opacity-70"
        >
          <Funnel className="size-3.5" aria-hidden="true" />
          Booking made on
        </button>

        <button
          type="button"
          disabled
          title="CSV export arrives with the reporting module"
          className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-border bg-card/60 px-3 py-2 text-xs text-muted-foreground opacity-70"
        >
          <Download className="size-3.5" aria-hidden="true" />
          Download
        </button>

        <span className="tabular ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          {pending ? (
            <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden="true" />
          ) : null}
          {visible.length} result{visible.length === 1 ? '' : 's'} found
        </span>
      </div>

      {/* Feed */}
      {visible.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-14 text-center">
          <Search className="size-5 text-muted-foreground/80" aria-hidden="true" />
          <p className="text-sm font-medium text-foreground/80">
            {dashboard.reservations.length === 0
              ? `No ${DASHBOARD_METRIC_LABELS[dashboard.activeMetric].toLowerCase()} on ${formatLongDate(dashboard.targetDate)}.`
              : 'No reservations match your search.'}
          </p>
          <p className="max-w-sm text-xs leading-relaxed text-muted-foreground/80">
            {dashboard.reservations.length === 0
              ? 'Try another metric above, or pick a different date.'
              : 'Clear the search box to see the full list again.'}
          </p>
        </div>
      ) : (
        <ul className={cn('flex flex-col gap-2.5', pending && 'opacity-60')}>
          {visible.map((reservation) => (
            <ReservationCard key={reservation.id} reservation={reservation} />
          ))}
        </ul>
      )}
    </div>
  );
}
