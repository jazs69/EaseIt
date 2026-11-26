'use client';

/**
 * "Bill to company" on the folio (GP-07): move the balance onto the stay's
 * company account, so the folio settles and the company is invoiced and owes it.
 *
 * Shown only for a stay attached to a company. The server re-checks every
 * condition under the folio lock (company, open folio, amount within the
 * balance, `direct_billing:manage`). The idempotency key is minted once per
 * opened panel, so a retry after a lost response cannot bill twice.
 */

import { Building2, Loader2 } from 'lucide-react';
import { useState } from 'react';
import type { FolioPage } from '@repo/types';

import { ApiRequestError, ApiUnreachableError } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { billFolioToCompany } from '@/lib/properties-client';

function messageOf(cause: unknown): string {
  if (cause instanceof ApiRequestError) {
    if (cause.status === 403)
      return 'Your role cannot bill to a company (needs direct_billing:manage).';
    const issues = (cause.details as { issues?: Record<string, string> } | undefined)?.issues;
    const first = issues === undefined ? undefined : Object.values(issues)[0];
    return first ?? cause.message;
  }
  if (cause instanceof ApiUnreachableError) {
    return 'The server could not be reached. Try again: the same request cannot bill twice.';
  }
  return 'Something went wrong. Try again: the same request cannot bill twice.';
}

const pill =
  'flex shrink-0 items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-semibold tracking-wider uppercase transition-colors';

export function BillToCompany({
  hotelId,
  folio,
  onBilled,
}: {
  hotelId: string;
  folio: FolioPage;
  onBilled: (page: FolioPage) => void;
}) {
  const company = folio.reservation.company;
  const balance = folio.totals.balanceDueMinor;
  const currency = folio.totals.currency;
  const open = folio.folioId !== null && folio.folioStatus === 'OPEN';
  const [panel, setPanel] = useState<{ key: string; amount: string; remark: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (company === null) return null;

  const usable = open && balance > 0;
  const reason = !open ? 'The folio is not open' : 'Nothing is owed on this folio';

  async function submit(): Promise<void> {
    if (panel === null || folio.folioId === null) return;
    const amountMinor = Math.round(Number(panel.amount) * 100);
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
      setError('Enter an amount above zero.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const page = await billFolioToCompany(hotelId, folio.folioId, {
        amountMinor,
        remark: panel.remark.trim() === '' ? null : panel.remark.trim(),
        idempotencyKey: panel.key,
      });
      setPanel(null);
      onBilled(page);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        disabled={!usable}
        title={usable ? `Bill the balance to ${company.name}` : reason}
        onClick={() => {
          setError(null);
          setPanel({ key: crypto.randomUUID(), amount: (balance / 100).toFixed(2), remark: '' });
        }}
        className={
          usable
            ? `${pill} text-foreground hover:border-foreground/25 hover:bg-foreground/[0.04]`
            : `${pill} cursor-not-allowed text-muted-foreground opacity-60`
        }
      >
        <Building2 className="size-3.5" aria-hidden="true" />
        Bill to company
      </button>
      {panel === null ? null : (
        // A centred dialog over the page, not a dropdown: the folio's action
        // row scrolls horizontally, and a scrolling row clips anything that
        // pops out of it, which made this panel invisible.
        <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-24">
          <button
            type="button"
            aria-label="Close"
            onClick={() => {
              setPanel(null);
            }}
            className="absolute inset-0 cursor-default bg-black/60"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Bill to company"
            className="relative flex w-full max-w-80 flex-col gap-3 rounded-xl border border-border bg-background p-4 text-xs text-foreground/80 shadow-xl"
          >
            <p>
              Moves the amount onto{' '}
              <span className="font-medium text-foreground">{company.name}</span>
              &apos;s account. The folio is settled by it; the company owes it and is invoiced.
              Balance due: {formatMoney(balance, currency)}.
            </p>
            <label className="flex flex-col gap-1">
              Amount ({currency})
              <input
                inputMode="decimal"
                value={panel.amount}
                onChange={(event) => setPanel({ ...panel, amount: event.target.value })}
                className="rounded-lg border border-border bg-foreground/[0.03] px-2.5 py-1.5 text-foreground focus:border-foreground/25 focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              Remark (optional)
              <input
                value={panel.remark}
                maxLength={200}
                onChange={(event) => setPanel({ ...panel, remark: event.target.value })}
                className="rounded-lg border border-border bg-foreground/[0.03] px-2.5 py-1.5 text-foreground focus:border-foreground/25 focus:outline-none"
              />
            </label>
            {error === null ? null : (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPanel(null)}
                className="rounded-lg border border-border px-3 py-1.5 text-foreground/80 hover:border-foreground/25"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void submit()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary/90 px-3 py-1.5 font-medium text-primary-foreground hover:bg-primary disabled:opacity-60"
              >
                {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : null}
                Bill to company
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
