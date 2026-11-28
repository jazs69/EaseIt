'use client';

/**
 * The arrivals / departures board (FD-09).
 *
 * Three lists for the business date. Each row opens the stay's folio, where
 * check-in, check-out, room moves and payments already live, so the board
 * adds no second way to do any of them. Overdue arrivals and overstays sort
 * first and are tinted, because they are the rows that need a decision.
 */

import { cn } from '@repo/ui';
import { BedDouble, LogIn, LogOut, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import type { FrontDeskBoard, FrontDeskRow, FrontDeskRowFlag } from '@repo/types';

import { formatMoney } from '@/lib/money';
import { fetchFrontDeskBoard } from '@/lib/properties-client';

type Tab = 'arrivals' | 'departures' | 'inHouse';

const FLAG: Record<FrontDeskRowFlag, { label: string; tone: string }> = {
  OVERDUE_ARRIVAL: {
    label: 'Overdue',
    tone: 'border-destructive/30 bg-destructive/10 text-destructive',
  },
  DUE_IN: { label: 'Due in', tone: 'border-chart-2/30 bg-chart-2/10 text-chart-2' },
  ARRIVED: { label: 'Arrived', tone: 'border-success/30 bg-success/10 text-success' },
  OVERSTAY: { label: 'Overstay', tone: 'border-destructive/30 bg-destructive/10 text-destructive' },
  DUE_OUT: { label: 'Due out', tone: 'border-warning/30 bg-warning/10 text-warning' },
  DEPARTED: {
    label: 'Departed',
    tone: 'border-muted-foreground/30 bg-muted-foreground/10 text-foreground/80',
  },
  STAYING: { label: 'In house', tone: 'border-primary/30 bg-primary/10 text-primary' },
};

function roomLabel(status: string | null): string {
  return status === null ? '' : status.toLowerCase().replace(/_/g, ' ');
}

export function FrontDeskBoardView({
  hotelId,
  initial,
}: {
  hotelId: string;
  initial: FrontDeskBoard;
}) {
  const [board, setBoard] = useState(initial);
  const [tab, setTab] = useState<Tab>('arrivals');
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refresh(): Promise<void> {
    setRefreshing(true);
    setError(null);
    try {
      setBoard(await fetchFrontDeskBoard(hotelId));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The board could not be refreshed.');
    } finally {
      setRefreshing(false);
    }
  }

  const { counts } = board;
  const tabs: { key: Tab; label: string; icon: typeof LogIn; summary: string }[] = [
    {
      key: 'arrivals',
      label: 'Arrivals',
      icon: LogIn,
      summary: `${String(counts.dueIn)} due · ${String(counts.arrived)} arrived${counts.overdueArrivals > 0 ? ` · ${String(counts.overdueArrivals)} overdue` : ''}`,
    },
    {
      key: 'departures',
      label: 'Departures',
      icon: LogOut,
      summary: `${String(counts.dueOut)} due · ${String(counts.departed)} left${counts.overstays > 0 ? ` · ${String(counts.overstays)} overstay` : ''}`,
    },
    {
      key: 'inHouse',
      label: 'In house',
      icon: BedDouble,
      summary: `${String(counts.inHouse)} stays`,
    },
  ];
  const rows = board[tab];

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-stretch gap-2">
        {tabs.map(({ key, label, icon: Icon, summary }) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setTab(key);
            }}
            aria-pressed={tab === key}
            className={cn(
              'flex min-w-[10rem] flex-col items-start gap-0.5 rounded-xl border px-4 py-2.5 text-left transition',
              tab === key
                ? 'border-chart-2/40 bg-chart-2/10'
                : 'border-border bg-foreground/[0.02] hover:bg-foreground/[0.05]',
            )}
          >
            <span className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
              {label}
            </span>
            <span className="text-[11px] text-muted-foreground">{summary}</span>
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            void refresh();
          }}
          disabled={refreshing}
          className="ml-auto flex items-center gap-1.5 self-center rounded-lg border border-border px-3 py-2 text-xs text-foreground/80 disabled:opacity-50"
        >
          <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {error !== null ? (
        <p className="rounded-lg border border-destructive/25 bg-destructive/[0.07] px-3 py-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}

      {rows.length === 0 ? (
        <p className="rounded-xl border border-border bg-foreground/[0.02] px-4 py-8 text-center text-sm text-muted-foreground">
          Nothing on this list for {board.businessDate}.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[44rem] text-left text-xs">
            <thead className="bg-foreground/[0.03] text-[11px] tracking-wide text-muted-foreground uppercase">
              <tr>
                <th className="px-3 py-2 font-medium">Guest</th>
                <th className="px-3 py-2 font-medium">State</th>
                <th className="px-3 py-2 font-medium">Stay</th>
                <th className="px-3 py-2 font-medium">Room</th>
                <th className="px-3 py-2 font-medium">Pax</th>
                {board.showsBalances ? (
                  <th
                    className="px-3 py-2 text-right font-medium"
                    title="Charges posted so far, less payments. The folio's Due also counts nights not yet posted, so the two agree on the departure day."
                  >
                    Posted balance
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <BoardRow
                  key={`${tab}:${row.reservationId}`}
                  hotelId={hotelId}
                  row={row}
                  tab={tab}
                  showsBalances={board.showsBalances}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function BoardRow({
  hotelId,
  row,
  tab,
  showsBalances,
}: {
  hotelId: string;
  row: FrontDeskRow;
  tab: Tab;
  showsBalances: boolean;
}) {
  const flag = FLAG[row.flag];
  const urgent = row.flag === 'OVERDUE_ARRIVAL' || row.flag === 'OVERSTAY';
  const needsRoom = tab === 'arrivals' && row.flag === 'DUE_IN';

  return (
    <tr className={cn('border-t border-border', urgent && 'bg-destructive/[0.04]')}>
      <td className="px-3 py-2.5">
        <Link
          href={`/folio/${encodeURIComponent(row.bookingCode)}?hotelId=${encodeURIComponent(hotelId)}`}
          className="font-medium text-foreground hover:underline"
        >
          {row.guestName}
        </Link>
        <div className="text-[11px] text-muted-foreground">{row.bookingCode}</div>
      </td>
      <td className="px-3 py-2.5">
        <span className={cn('rounded-full border px-2 py-0.5 text-[11px]', flag.tone)}>
          {flag.label}
        </span>
      </td>
      <td className="px-3 py-2.5 text-foreground/80">
        {row.arrivalDate} → {row.departureDate}
        <div className="text-[11px] text-muted-foreground">
          {row.nights} night{row.nights === 1 ? '' : 's'}
        </div>
      </td>
      <td className="px-3 py-2.5 text-foreground/80">
        {row.roomNumber ?? <span className="text-warning">Unassigned</span>}
        <div className="text-[11px] text-muted-foreground">
          {row.roomTypeName ?? ''}
          {row.roomStatus !== null ? ` · ${roomLabel(row.roomStatus)}` : ''}
        </div>
        {needsRoom && row.roomNumber !== null && !row.roomReady ? (
          <div className="text-[11px] text-warning">Room not ready</div>
        ) : null}
      </td>
      <td className="px-3 py-2.5 text-foreground/80">
        {row.adults}
        {row.children > 0 ? ` + ${String(row.children)}` : ''}
      </td>
      {showsBalances ? (
        <td
          className={cn(
            'px-3 py-2.5 text-right tabular-nums',
            (row.balanceMinor ?? 0) > 0 ? 'text-warning' : 'text-muted-foreground',
          )}
        >
          {row.balanceMinor === null
            ? '—'
            : row.balanceMinor < 0
              ? `${formatMoney(-row.balanceMinor, row.currency)} credit`
              : formatMoney(row.balanceMinor, row.currency)}
        </td>
      ) : null}
    </tr>
  );
}
