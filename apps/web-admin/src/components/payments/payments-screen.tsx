'use client';

/**
 * Payments (FO-16): the money taken and returned at this property in a
 * window, by method; recent Razorpay payment links; and the gateway switch
 * (FO-15).
 *
 * Every figure is the server's, summed from folio lines. Money billed to a
 * company account is listed but not counted as received. The gateway toggle
 * is offered only with `property:settings`, which the server enforces anyway.
 */

import { cn } from '@repo/ui';
import { Loader2, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import {
  STORED_PAYMENT_METHOD_LABELS,
  type PaymentLink,
  type PaymentsOverview,
  type StoredPaymentMethod,
} from '@repo/types';

import { ApiRequestError, ApiUnreachableError } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import {
  fetchPaymentsOverview,
  refreshPaymentLink,
  setPaymentGateway,
} from '@/lib/properties-client';

const FIELD =
  'rounded-lg border border-border bg-foreground/[0.03] px-2.5 py-1.5 text-xs text-foreground focus:border-foreground/20 focus:outline-none';

function messageOf(cause: unknown): string {
  if (cause instanceof ApiRequestError) {
    if (cause.status === 403) return 'Your role cannot do this here.';
    const issues = (cause.details as { issues?: Record<string, string> } | undefined)?.issues;
    const first = issues === undefined ? undefined : Object.values(issues)[0];
    return first ?? cause.message;
  }
  if (cause instanceof ApiUnreachableError) return 'The server could not be reached.';
  return 'Something went wrong.';
}

const LINK_STATUS: Record<PaymentLink['status'], string> = {
  CREATING: 'Creating',
  ACTIVE: 'Awaiting payment',
  PARTIALLY_PAID: 'Partly paid',
  PAID: 'Paid',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
  FAILED: 'Not sent',
  NEEDS_ATTENTION: 'Needs attention',
};

function methodLabel(method: string): string {
  return method in STORED_PAYMENT_METHOD_LABELS
    ? STORED_PAYMENT_METHOD_LABELS[method as StoredPaymentMethod]
    : method;
}

export function PaymentsScreen({
  hotelId,
  initial,
  canConfigure,
}: {
  hotelId: string;
  initial: PaymentsOverview;
  canConfigure: boolean;
}) {
  const [data, setData] = useState(initial);
  const [from, setFrom] = useState<string>(initial.from);
  const [to, setTo] = useState<string>(initial.to);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const money = (minor: number) => formatMoney(minor, data.currency);
  const gateway = data.gateway;

  async function run(label: string, work: () => Promise<void>): Promise<void> {
    setBusy(label);
    setError(null);
    try {
      await work();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(null);
    }
  }

  const reload = (window: { from?: string; to?: string }) =>
    run('load', async () => {
      const next = await fetchPaymentsOverview(hotelId, window);
      setData(next);
      setFrom(next.from);
      setTo(next.to);
    });

  return (
    <div className="flex flex-col gap-5">
      {/* ---- Gateway --------------------------------------------------- */}
      <section
        aria-label="Payment gateway"
        className={cn(
          'flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-xs',
          gateway.canSendLinks
            ? 'border-success/20 bg-success/[0.06] text-success'
            : 'border-border bg-foreground/[0.03] text-foreground/80',
        )}
      >
        <span className="font-semibold">
          Razorpay {gateway.mode === null ? '' : `(${gateway.mode} mode)`}
        </span>
        <span>
          {gateway.canSendLinks
            ? 'Payment links can be sent from folios at this property.'
            : gateway.reason}
        </span>
        {gateway.configured && !gateway.webhookConfigured ? (
          <span className="text-warning">
            No webhook secret: payments post only when someone presses &ldquo;Check payment&rdquo;.
          </span>
        ) : null}
        {canConfigure && gateway.configured ? (
          <button
            type="button"
            disabled={busy === 'gateway'}
            onClick={() =>
              void run('gateway', async () => {
                const next = await setPaymentGateway(
                  hotelId,
                  gateway.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                );
                setData({ ...data, gateway: next });
              })
            }
            className="ml-auto rounded-lg border border-foreground/15 px-3 py-1.5 text-foreground hover:border-foreground/30 disabled:opacity-60"
          >
            {gateway.status === 'ACTIVE' ? 'Switch off' : 'Switch on for this property'}
          </button>
        ) : null}
      </section>

      {error === null ? null : (
        <p
          role="alert"
          className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {error}
        </p>
      )}

      {/* ---- Window and totals ------------------------------------------- */}
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void reload({ from, to });
        }}
      >
        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          From
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className={FIELD}
            required
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          To
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className={FIELD}
            required
          />
        </label>
        <button
          type="submit"
          disabled={busy === 'load'}
          className="inline-flex items-center gap-1.5 rounded-lg bg-primary/90 px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary disabled:opacity-60"
        >
          {busy === 'load' ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          ) : null}
          Show
        </button>
      </form>

      <section aria-label="Totals" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          ['Received', data.totals.receivedMinor],
          ['Refunded', data.totals.refundedMinor],
          ['Net', data.totals.netMinor],
        ].map(([label, value]) => (
          <div
            key={String(label)}
            className="flex flex-col gap-1 rounded-xl border border-border bg-foreground/[0.03] px-4 py-3"
          >
            <span className="text-[11px] tracking-wide text-muted-foreground uppercase">
              {label}
            </span>
            <span className="tabular text-lg font-semibold text-foreground">
              {money(Number(value))}
            </span>
          </div>
        ))}
        <div className="flex flex-col gap-1 rounded-xl border border-border bg-foreground/[0.03] px-4 py-3 text-xs">
          <span className="text-[11px] tracking-wide text-muted-foreground uppercase">
            By method (net)
          </span>
          {Object.keys(data.totals.byMethod).length === 0 ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            Object.entries(data.totals.byMethod).map(([method, value]) => (
              <span key={method} className="tabular flex justify-between gap-3 text-foreground/80">
                <span>{methodLabel(method)}</span>
                <span>{money(value)}</span>
              </span>
            ))
          )}
        </div>
      </section>

      {/* ---- Entries ------------------------------------------------------ */}
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[48rem] text-left text-xs">
          <thead className="bg-foreground/[0.03] text-[11px] tracking-wide text-muted-foreground uppercase">
            <tr>
              <th className="px-3 py-2 font-medium">Date</th>
              <th className="px-3 py-2 font-medium">Booking</th>
              <th className="px-3 py-2 font-medium">Kind</th>
              <th className="px-3 py-2 font-medium">Method</th>
              <th className="px-3 py-2 text-right font-medium">Amount</th>
              <th className="px-3 py-2 font-medium">Detail</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {data.entries.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                  No payments or refunds in this window.
                </td>
              </tr>
            ) : (
              data.entries.map((entry) => (
                <tr key={entry.lineId} className="tabular text-foreground/80">
                  <td className="px-3 py-2">{entry.date}</td>
                  <td className="px-3 py-2 font-mono text-foreground">{entry.bookingCode}</td>
                  <td className="px-3 py-2">{entry.kind === 'PAYMENT' ? 'Payment' : 'Refund'}</td>
                  <td className="px-3 py-2">
                    {entry.method === null ? '—' : methodLabel(entry.method)}
                    {entry.viaGateway ? (
                      <span className="ml-1.5 text-[10px] text-chart-2">online</span>
                    ) : null}
                  </td>
                  <td
                    className={cn(
                      'px-3 py-2 text-right',
                      entry.amountMinor < 0 ? 'text-destructive' : 'text-foreground',
                    )}
                  >
                    {money(entry.amountMinor)}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">
                    {[entry.cardLast4 === null ? null : `•••• ${entry.cardLast4}`, entry.remark]
                      .filter((part) => part !== null && part !== '')
                      .join(' · ')}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* ---- Links -------------------------------------------------------- */}
      <section aria-label="Payment links" className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-foreground">Recent payment links</h2>
        {data.links.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            None yet. Send one from a folio (&ldquo;Payment link&rdquo;).
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
            {data.links.map((link) => (
              <li
                key={link.id}
                className="tabular flex flex-wrap items-center gap-3 px-3 py-2 text-xs"
              >
                <span className="font-mono text-foreground">{link.bookingCode}</span>
                <span className="text-foreground">
                  {formatMoney(link.amountMinor, link.currency)}
                </span>
                <span
                  className={
                    link.status === 'PAID'
                      ? 'text-success'
                      : link.status === 'NEEDS_ATTENTION' || link.status === 'FAILED'
                        ? 'text-destructive'
                        : 'text-muted-foreground'
                  }
                >
                  {LINK_STATUS[link.status]}
                </span>
                <span className="text-muted-foreground">{link.createdAt.slice(0, 10)}</span>
                {link.lastError === null ? null : (
                  <span className="w-full text-destructive">{link.lastError}</span>
                )}
                {link.providerLinkId === null ? null : (
                  <button
                    type="button"
                    title="Check payment: ask Razorpay and post what was paid"
                    disabled={busy === link.id}
                    onClick={() =>
                      void run(link.id, async () => {
                        await refreshPaymentLink(hotelId, link.id);
                        const next = await fetchPaymentsOverview(hotelId, {
                          from: data.from,
                          to: data.to,
                        });
                        setData(next);
                      })
                    }
                    className="ml-auto inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] text-foreground/80 hover:border-foreground/25 disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`size-3 ${busy === link.id ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    Check payment
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
