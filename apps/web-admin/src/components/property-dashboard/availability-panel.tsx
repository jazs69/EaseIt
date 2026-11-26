'use client';

/**
 * Right-hand sidebar: availability by category, then operational alerts.
 *
 * The inventory numbers are colour-coded by how much of the category is left,
 * as a proportion rather than an absolute: "2 left" is calm for a 4-room suite
 * category and alarming for a 40-room one, so a fixed threshold would cry wolf
 * on small categories and stay silent on big ones.
 */

import { cn } from '@repo/ui';
import type { AvailabilityBreakdown, SystemAlert } from '@repo/types';
import { ChevronDown, ExternalLink, TriangleAlert } from 'lucide-react';

import { formatMoneyRounded } from '@/lib/money';

/** Scarcity as a share of the category, not a fixed count. */
function inventoryTone(available: number, physical: number): string {
  if (available === 0) return 'text-destructive';
  if (physical === 0) return 'text-muted-foreground';
  const share = available / physical;
  if (share <= 0.2) return 'text-destructive';
  if (share <= 0.5) return 'text-warning';
  return 'text-success';
}

export interface AvailabilityPanelProps {
  availability: AvailabilityBreakdown;
  alerts: readonly SystemAlert[];
  targetDate: string;
}

export function AvailabilityPanel({ availability, alerts, targetDate }: AvailabilityPanelProps) {
  return (
    <aside className="flex w-full shrink-0 flex-col gap-4 xl:w-80">
      {/* Availability */}
      <section className="overflow-hidden rounded-xl border border-border bg-foreground/[0.02]">
        <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold text-foreground">Availability</h2>
          <span className="tabular text-[10px] text-muted-foreground">{targetDate}</span>
        </header>

        <table className="w-full border-collapse text-left">
          <caption className="sr-only">
            Rooms available by category on {targetDate}, with the base rate for each
          </caption>
          <thead>
            <tr className="border-b border-border">
              <th
                scope="col"
                className="px-4 py-2 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase"
              >
                Room category
              </th>
              <th
                scope="col"
                className="px-2 py-2 text-right text-[10px] font-semibold tracking-wider text-muted-foreground uppercase"
              >
                Inventory
              </th>
              <th
                scope="col"
                className="px-4 py-2 text-right text-[10px] font-semibold tracking-wider text-muted-foreground uppercase"
              >
                <span className="inline-flex items-center gap-0.5">
                  Base price
                  <ChevronDown className="size-2.5" aria-hidden="true" />
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {availability.rows.map((row) => (
              <tr
                key={row.roomTypeId}
                className="border-b border-border last:border-b-0 hover:bg-foreground/[0.02]"
              >
                <td className="max-w-[9rem] px-4 py-2">
                  <span className="block truncate text-xs text-foreground/80" title={row.name}>
                    {row.name}
                  </span>
                </td>
                <td className="px-2 py-2 text-right">
                  <span
                    className={cn(
                      'tabular text-xs font-semibold',
                      inventoryTone(row.availableCount, row.physical),
                    )}
                    title={`${row.availableCount} of ${row.physical} available · ${row.sold} sold · ${row.blocked} blocked`}
                  >
                    {row.availableCount}
                  </span>
                </td>
                <td className="tabular px-4 py-2 text-right text-xs text-muted-foreground">
                  {formatMoneyRounded(row.baseRateMinor, row.currency)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <footer className="flex items-center justify-between gap-2 border-t border-border bg-foreground/[0.02] px-4 py-2.5">
          <span className="text-[11px] text-muted-foreground">Total available rooms</span>
          <span className="tabular text-sm font-bold text-foreground">
            {availability.totalAvailableRooms}
            <span className="text-[11px] font-normal text-muted-foreground/80">
              {' / '}
              {availability.totalPhysicalRooms}
            </span>
          </span>
        </footer>
      </section>

      {/* Alerts */}
      {alerts.map((alert) => (
        <section
          key={alert.id}
          className={cn(
            'flex flex-col gap-2.5 rounded-xl border p-4',
            alert.severity === 'OVERDUE'
              ? 'border-destructive/25 bg-destructive/[0.06]'
              : alert.severity === 'WARNING'
                ? 'border-warning/25 bg-warning/[0.05]'
                : 'border-border bg-foreground/[0.02]',
          )}
        >
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-[9px] font-bold tracking-wider uppercase',
                alert.severity === 'OVERDUE'
                  ? 'bg-destructive/20 text-destructive'
                  : alert.severity === 'WARNING'
                    ? 'bg-warning/20 text-warning'
                    : 'bg-foreground/10 text-foreground/80',
              )}
            >
              {alert.severity}
            </span>
            <TriangleAlert
              className={cn(
                'size-3.5',
                alert.severity === 'OVERDUE' ? 'text-destructive' : 'text-warning',
              )}
              aria-hidden="true"
            />
          </div>

          <h3 className="text-sm font-semibold text-foreground">{alert.title}</h3>
          <p className="text-[11px] leading-relaxed text-muted-foreground">{alert.body}</p>

          {alert.actionLabel !== null && alert.actionHref !== null ? (
            <a
              href={alert.actionHref}
              // External and operator-facing. `noreferrer` as well as
              // `noopener` so the destination learns nothing about the
              // internal URL the clerk came from.
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-start gap-1.5 text-[11px] font-medium text-primary underline-offset-2 transition-colors hover:text-primary hover:underline"
            >
              <span>{alert.actionLabel}</span>
              <ExternalLink className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
            </a>
          ) : alert.actionLabel !== null ? (
            <span className="text-[11px] text-muted-foreground">{alert.actionLabel}</span>
          ) : null}
        </section>
      ))}
    </aside>
  );
}
