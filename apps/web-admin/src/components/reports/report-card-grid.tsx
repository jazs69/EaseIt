/**
 * The report directory's card grid.
 *
 * ===========================================================================
 * A server component — nothing here is interactive beyond navigation.
 *
 * Each card reads its own availability from the shared catalogue. Four of the
 * nine reports need tables that do not exist, and those cards say so instead
 * of offering a button that would open a grid of zeros. That distinction is
 * the point of the screen: a general manager who opens "Guest ledger" and sees
 * every tax at ₹0.00 will file that as a fact about the business, not about
 * the schema.
 *
 * The blocked cards are still *rendered*, not hidden. A report that silently
 * disappears is indistinguishable from one that was never specified, and the
 * operator has no way to ask when it is coming.
 * ===========================================================================
 */

import { cn } from '@repo/ui';
import { REPORT_CATALOGUE } from '@repo/types';
import { ArrowRight, Lock } from 'lucide-react';
import Link from 'next/link';

export interface ReportCardGridProps {
  hotelId: string;
}

export function ReportCardGrid({ hotelId }: ReportCardGridProps) {
  const scoped = `hotelId=${encodeURIComponent(hotelId)}`;

  return (
    <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
      {/* Only reports that exist are listed; unbuilt ones used to show as
          "Unavailable" cards that could not be opened. */}
      {REPORT_CATALOGUE.filter((report) => report.availability.available).map((report) => {
        const open = report.availability.available;

        return (
          <article
            key={report.type}
            className={cn(
              'flex flex-col rounded-xl border p-5 transition-all',
              'bg-card/70',
              open ? 'border-border hover:border-foreground/20' : 'border-border',
            )}
          >
            <div className="flex-1">
              {report.isMostUsed ? (
                <span className="mb-3 inline-block rounded-full border border-primary/20 bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                  Most used
                </span>
              ) : null}

              {!open ? (
                <span className="mb-3 inline-flex items-center gap-1 rounded-full border border-warning/30 bg-warning/[0.12] px-2 py-0.5 text-[10px] font-medium text-warning">
                  <Lock className="size-2.5" aria-hidden="true" />
                  Not built yet
                </span>
              ) : null}

              <h2
                className={cn(
                  'text-sm font-semibold',
                  open ? 'text-foreground' : 'text-muted-foreground',
                )}
              >
                {report.title}
              </h2>

              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                {report.description}
              </p>

              {/* The reason, in the operator's language. Not an error — nothing
                  went wrong; the report is downstream of work not yet done. */}
              {!open && report.availability.blockedBy !== null ? (
                <p className="mt-3 border-l-2 border-warning/30 pl-2.5 text-[11px] leading-relaxed text-warning/70">
                  {report.availability.blockedBy}
                </p>
              ) : null}
            </div>

            <div className="mt-4">
              {open ? (
                <Link
                  href={`/reports/${report.type}?${scoped}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground transition hover:bg-muted"
                >
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                  Open report
                </Link>
              ) : (
                <button
                  type="button"
                  disabled
                  title={report.availability.blockedBy ?? 'Not available yet'}
                  className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-border bg-card/50 px-3.5 py-2 text-xs font-medium text-muted-foreground/80"
                >
                  <Lock className="size-3.5" aria-hidden="true" />
                  Unavailable
                </button>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
