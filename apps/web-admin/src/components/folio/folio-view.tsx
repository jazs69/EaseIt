'use client';

/**
 * The folio and billing screen.
 *
 * ===========================================================================
 * The ledger is the page; everything else is a projection of it.
 *
 * The header KPIs, the transaction table and the bottom summary are three
 * views of one `folio_line` list, all summed server-side (CLAUDE.md section
 * 3.4). Nothing here recomputes a total from another total, so no two figures
 * on screen can disagree.
 *
 * WHAT IS WIRED, AND WHAT SAYS IT IS NOT
 * Collect payment, Add charge and Apply discount are real: they post to the
 * ledger and the whole page comes back recomputed. Every other pill — booking
 * actions, registration card, payment link, email, rollback, print — needs a
 * module that is not built, and each says which one rather than pretending.
 * The tab row is the same: Summary, Itemized, Taxes and Payments are
 * projections of data that exists; Guest management, Deposits, Notes,
 * Audit log and Documents are not, and are marked.
 * ===========================================================================
 */

import { cn } from '@repo/ui';
import {
  ArrowLeft,
  Check,
  Copy,
  CreditCard,
  FileText,
  IdCard,
  Loader2,
  Lock,
  Mail,
  Percent,
  Plus,
  RotateCcw,
  TriangleAlert,
  Undo2,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import {
  blocksPaymentSubmission,
  classifyOutcome,
  conflictFields,
  isFormEditable,
  mayDispatchPost,
  type PaymentAction as PaymentIntentAction,
  type PaymentEffect,
  type PaymentIntent,
  type PaymentSnapshot,
} from './payment-intent';
import { usePaymentIntent } from './use-payment-intent';
import {
  PAYMENT_METHOD_LABELS,
  STORED_PAYMENT_METHOD_LABELS,
  paymentMethodSchema,
  type FolioPage,
  type FolioTransaction,
  type PaymentMethod,
} from '@repo/types';

import { BookingActionsMenu } from './booking-actions-menu';
import { BillToCompany } from './bill-to-company';
import { PaymentLinks } from './payment-links';
import { InvoiceActions } from './invoice-actions';
import { useFolioSummaryRows, type FolioSummaryRow } from './use-folio-summary-rows';
import { EditableFolioCell } from './editable-folio-cell';

import {
  correctFolioCharge,
  correctRoomCharges,
  postFolioCharge,
  postFolioDiscount,
  fetchPaymentByKey,
  postFolioPayment,
  postFolioPaymentByBooking,
  postFolioRefund,
  closeFolio,
} from '@/lib/properties-client';

/** `₹1,234.50` from integer minor units. Never a float (section 3.4). */
function money(minor: number, currency: string): string {
  const sign = minor < 0 ? '-' : '';
  const symbol = currency === 'INR' ? '₹' : `${currency} `;
  return `${sign}${symbol}${(Math.abs(minor) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** `2026-10-18` -> `Oct 18 2026`. Parsed as UTC, never through local time. */
function formatDate(iso: string): string {
  const [year = '', month = '01', day = '01'] = iso.split('-');
  const name =
    ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][
      Number(month) - 1
    ] ?? month;
  return `${name} ${day} ${year}`;
}

function formatClock(wallClock: string): string {
  const [hourText = '0', minute = '00'] = wallClock.split(':');
  const hour24 = Number(hourText);
  const meridiem = hour24 < 12 ? 'AM' : 'PM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${String(hour12)}:${minute} ${meridiem}`;
}

function formatInstant(iso: string): string {
  const date = new Date(iso);
  return `${date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}, ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

const TABS = [
  { id: 'summary', label: 'Summary', ready: true },
  { id: 'itemized', label: 'Itemized', ready: true },
  { id: 'taxes', label: 'Taxes', ready: true },
  { id: 'payments', label: 'Payments', ready: true },
  { id: 'guests', label: 'Guest management', ready: false, needs: 'the guest-management path' },
  { id: 'deposits', label: 'Deposits', ready: false, needs: 'a deposit instrument in the schema' },
  { id: 'notes', label: 'Notes', ready: false, needs: 'folio-scoped notes' },
  { id: 'audit', label: 'Audit log', ready: false, needs: 'the audit-log reader' },
  { id: 'documents', label: 'Documents', ready: false, needs: 'document storage' },
] as const;

type TabId = (typeof TABS)[number]['id'];

export interface FolioViewProps {
  folio: FolioPage;
  hotelId: string;
}

export function FolioView({ folio: initial, hotelId }: FolioViewProps) {
  /**
   * The page, tagged with the server payload it was derived from.
   *
   * ===========================================================================
   * A plain `useState(initial)` captures the first server render forever.
   *
   * Each posting replaces this wholesale with the server's recomputed page, so
   * the KPIs, the table and the summary move together or not at all. But a
   * bare `useState(initial)` then *ignores* every later server render: after a
   * `router.refresh()` — which is how a room move updates this screen — the
   * fresh props arrive and the stale state keeps winning. The room moved in
   * the database and the page went on showing the old room.
   *
   * Tagging the local copy with the prop it came from fixes it without an
   * effect to copy props into state, which is the cascading render
   * `react-hooks/set-state-in-effect` rejects: when the server sends a new
   * payload, `from` no longer matches and the fresh one is used.
   * ===========================================================================
   */
  const [local, setLocal] = useState<{ from: FolioPage; value: FolioPage } | null>(null);
  const folio = local !== null && local.from === initial ? local.value : initial;

  const setFolio = (page: FolioPage): void => {
    setLocal({ from: initial, value: page });
  };
  const [tab, setTab] = useState<TabId>('summary');
  const [sheet, setSheet] = useState<'payment' | 'charge' | 'discount' | null>(null);
  const [settleSheet, setSettleSheet] = useState<'refund' | 'close' | null>(null);
  const router = useRouter();

  /**
   * The payment reference lives here, not in the sheet.
   *
   * ===========================================================================
   * The sheet unmounts when it closes; this does not.
   *
   * A key minted inside `PostingSheet` was lost the moment a clerk closed it,
   * so after a lost response they reopened a fresh sheet with a fresh
   * reference and posted the same money twice. `FolioView` stays mounted
   * across sheet open/close and across `router.refresh()` (which is why the
   * local-page tagging above exists), and `sessionStorage` carries it across a
   * reload of the tab.
   * ===========================================================================
   */
  const payment = usePaymentIntent(hotelId, folio.reservation.bookingCode);

  const { reservation, totals, breakdown } = folio;
  const currency = totals.currency;
  const settled = totals.balanceDueMinor <= 0;
  const folioOpen = folio.folioId !== null && folio.folioStatus === 'OPEN';
  // A closed folio is settled history: the server refuses every posting (409
  // FOLIO_ALREADY_CLOSED), so the screen does not offer them.
  const folioClosed = folio.folioId !== null && folio.folioStatus !== 'OPEN';
  const stayClosable = CLOSABLE_STAY_STATUSES.has(reservation.status);
  const refundablePayments = folio.transactions.filter(
    (entry) => entry.kind === 'PAYMENT' && entry.isPosted && (entry.refundableMinor ?? 0) > 0,
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* ---- Header ribbon ------------------------------------------- */}
      <header className="flex flex-col gap-4 border-b border-border bg-card px-4 py-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <Link
              href={`/calendar?hotelId=${encodeURIComponent(hotelId)}`}
              aria-label="Back to the reservation calendar"
              className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg border border-border text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
            </Link>

            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold tracking-tight text-foreground uppercase">
                {reservation.guestName}
              </h1>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <CopyChip label={`#${reservation.bookingCode}`} value={reservation.bookingCode} />
                <StatusPill status={reservation.status} />
                {reservation.isWalkIn ? (
                  <span className="rounded border border-border bg-muted/40 px-2 py-0.5 text-[10px] font-bold tracking-wider text-foreground/80 uppercase">
                    Walk-in
                  </span>
                ) : (
                  <span className="rounded border border-muted-foreground/20 bg-muted-foreground/[0.14] px-2 py-0.5 text-[10px] font-bold tracking-wider text-foreground/80 uppercase">
                    {reservation.source.replace(/_/g, ' ')}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Financial KPI */}
          <div className="flex items-center gap-5">
            <Kpi label="Total" value={money(totals.grossTotalMinor, currency)} />
            <Kpi
              label="Due"
              value={money(totals.balanceDueMinor, currency)}
              tone={settled ? 'text-success' : 'text-destructive'}
            />
            <Kpi
              label="Payments"
              value={money(totals.paidMinor, currency)}
              tone={totals.paidMinor > 0 ? 'text-success' : undefined}
            />
            {reservation.canCheckOut ? (
              <button
                type="button"
                disabled
                title="Needs the frontdesk module's check-out path (CLAUDE.md section 2)"
                className="cursor-not-allowed rounded-lg border border-border px-3 py-2 text-xs font-semibold text-muted-foreground opacity-60"
              >
                Check out →
              </button>
            ) : null}
          </div>
        </div>

        {/* Stay metadata */}
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-t border-border pt-3 sm:grid-cols-4 lg:grid-cols-7">
          <Meta label="Booked" value={formatInstant(reservation.bookedAt)} />
          <Meta
            label="Stay"
            value={`${formatDate(reservation.arrivalDate)} ${formatClock(reservation.checkInTime)} → ${formatDate(reservation.departureDate)} ${formatClock(reservation.checkOutTime)}`}
          />
          <Meta
            label="Rooms"
            value={`${String(reservation.roomCount)} ${reservation.roomCount === 1 ? 'room' : 'rooms'}`}
          />
          <Meta label="Nights" value={String(reservation.nights)} />
          <Meta
            label="Occupancy"
            value={`${String(reservation.adults)} adults, ${String(reservation.children)} children`}
          />
          {/* "Board", not "rate plan": the rates module is not built, so
              naming a RatePlan here would name something that does not exist. */}
          <Meta label="Board" value={reservation.mealPlan} />
          <Meta
            label="Room type"
            value={
              reservation.roomNumber === null
                ? reservation.roomTypeName
                : `${reservation.roomTypeName} · ${reservation.roomNumber}`
            }
          />
        </dl>

        {/* ---- Quick actions ------------------------------------------ */}
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
          <BookingActionsMenu
            hotelId={hotelId}
            reservationId={reservation.id}
            hasRoom={reservation.roomNumber !== null}
            guestName={reservation.guestName}
            confirmationCode={reservation.bookingCode}
            stay={{
              status: reservation.status,
              arrivalDate: reservation.arrivalDate,
              departureDate: reservation.departureDate,
            }}
            onMoved={() => {
              // The move changed the room on the stay, which the whole page is
              // drawn from, so it is refetched rather than patched.
              router.refresh();
            }}
            onCancelled={() => {
              // The status, the room and the stay dates on this page all come
              // from the reservation, so the same refetch covers it.
              router.refresh();
            }}
          />
          <ActionPill
            icon={IdCard}
            label="Registration card"
            needs="the frontdesk module's registration card"
          />
          {/* FO-15: a Razorpay link; a captured payment posts to this folio. */}
          <PaymentLinks
            hotelId={hotelId}
            folio={folio}
            onPosted={() => {
              router.refresh();
            }}
          />
          <ActionPill
            icon={Plus}
            label="Add charge"
            onClick={() => {
              setSheet('charge');
            }}
            disabled={folio.folioId === null || folioClosed}
            disabledReason={
              folioClosed ? 'The folio is closed' : 'No folio yet — one opens at check-in'
            }
          />
          <ActionPill
            icon={Percent}
            label="Apply discount"
            onClick={() => {
              setSheet('discount');
            }}
            disabled={folio.folioId === null || folioClosed}
            disabledReason={
              folioClosed ? 'The folio is closed' : 'No folio yet — one opens at check-in'
            }
          />
          {/* FO-12: refund against a posted payment. FO-13: close a settled
              folio for a stay that is no longer accruing charges. */}
          <ActionPill
            icon={Undo2}
            label="Refund"
            onClick={() => {
              setSettleSheet('refund');
            }}
            disabled={!folioOpen || refundablePayments.length === 0}
            disabledReason={
              !folioOpen ? 'The folio is not open' : 'No payment with anything left to refund'
            }
          />
          <ActionPill
            icon={Lock}
            label="Close folio"
            onClick={() => {
              setSettleSheet('close');
            }}
            disabled={!folioOpen || !stayClosable}
            disabledReason={
              !folioOpen
                ? 'The folio is not open'
                : 'Upcoming and in-house stays close their folio at check-out'
            }
          />
          {/* GP-07: settle the balance onto the stay's company account. */}
          <BillToCompany hotelId={hotelId} folio={folio} onBilled={setFolio} />
          <ActionPill icon={Mail} label="Email folio" needs="the platform module's mail outbox" />
          <ActionPill
            icon={RotateCcw}
            label="Rollback"
            needs="reversing entries in the folios module"
          />
          {/* FO-14: issued from a closed folio, then downloaded as PDF or CSV. */}
          <InvoiceActions
            hotelId={hotelId}
            folioId={folio.folioId}
            folioClosed={folio.folioStatus === 'CLOSED'}
            invoice={folio.invoice}
            onIssued={() => {
              router.refresh();
            }}
          />
          {/* Always live, even with no folio: taking money is a deliberate act
              by a named clerk, and the server opens the container for it. The
              charge and discount pills still need a folio, because posting a
              charge to a stay nobody has arrived at is a different claim. */}
          <button
            type="button"
            title={folioClosed ? 'The folio is closed' : 'Collect payment'}
            disabled={folioClosed}
            onClick={() => {
              /**
               * Opening the reference belongs here, in the click.
               *
               * Not in `PostingSheet`'s body: dispatching during another
               * component's render is a setState-in-render bug, and this is a
               * genuine user intent anyway. `OPEN_SHEET` mints a key only when
               * this booking has no intent, so reopening after an ambiguous
               * attempt returns the same reference and the same frozen amount
               * rather than a blank form.
               */
              payment.dispatch({
                type: 'OPEN_SHEET',
                hotelId,
                bookingCode: reservation.bookingCode,
                key: crypto.randomUUID(),
                now: new Date().toISOString(),
                // Mint into whichever generation boot found live. Every
                // earlier generation -- including every corrupt one -- is
                // left exactly where it is.
                generation: payment.generation,
              });
              setSheet('payment');
            }}
            className="flex shrink-0 items-center gap-1.5 rounded-lg bg-success px-3 py-1.5 text-[11px] font-bold tracking-wider text-success-foreground uppercase transition-colors hover:bg-success disabled:cursor-not-allowed disabled:opacity-40"
          >
            <CreditCard className="size-3.5" aria-hidden="true" />
            Collect payment
          </button>
        </div>
      </header>

      {/* ---- Tabs ------------------------------------------------------ */}
      <nav
        className="flex gap-1 overflow-x-auto border-b border-border px-4"
        aria-label="Folio views"
      >
        {TABS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            disabled={!entry.ready}
            onClick={() => {
              if (entry.ready) setTab(entry.id);
            }}
            title={entry.ready ? undefined : `Not built yet — needs ${entry.needs}`}
            aria-current={tab === entry.id ? 'page' : undefined}
            className={cn(
              'shrink-0 border-b-2 px-3 py-2.5 text-xs font-medium transition-colors',
              tab === entry.id
                ? 'border-primary text-foreground'
                : entry.ready
                  ? 'border-transparent text-muted-foreground hover:text-foreground'
                  : 'cursor-not-allowed border-transparent text-muted-foreground/80 opacity-60',
            )}
          >
            {entry.label}
          </button>
        ))}
      </nav>

      {/* ---- Table ----------------------------------------------------- */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <TransactionTable
          transactions={folio.transactions}
          tab={tab}
          currency={currency}
          hotelId={hotelId}
          // Only an open folio is correctable inline; a closed one is read-only.
          folioId={folioOpen ? folio.folioId : null}
          roomNumber={reservation.roomNumber}
          onCorrected={setFolio}
          onOpenItemized={() => {
            setTab('itemized');
          }}
        />
      </div>

      {/* ---- Folio summary --------------------------------------------- */}
      <footer className="grid shrink-0 gap-4 border-t border-border bg-card px-4 py-3.5 lg:grid-cols-3">
        <section>
          <h2 className="mb-1.5 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
            Charges
          </h2>
          <SummaryRow label="Subtotal (ex. tax)" value={money(breakdown.subtotalMinor, currency)} />
          {/* The ledger-only figure, shown when part of the stay is still
              scheduled — that is the number an invoice may be raised from. */}
          {totals.hasUnpostedCharges ? (
            <SummaryRow
              label="Of which posted"
              value={money(breakdown.postedSubtotalMinor, currency)}
              hint="Charges in the ledger. The rest is scheduled and posts at check-in or by the night audit."
            />
          ) : null}
          {breakdown.taxIsSplit ? (
            <>
              <SummaryRow label="CGST" value={money(breakdown.cgstMinor, currency)} />
              <SummaryRow label="SGST" value={money(breakdown.sgstMinor, currency)} />
            </>
          ) : (
            <SummaryRow label="GST" value={money(breakdown.taxMinor, currency)} />
          )}
        </section>

        <section>
          <h2 className="mb-1.5 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
            Payments &amp; deposits
          </h2>
          <SummaryRow
            label="Payments received"
            value={money(breakdown.paymentsReceivedMinor, currency)}
          />
          <SummaryRow
            label="Refunds issued"
            value={money(breakdown.refundsIssuedMinor, currency)}
          />
          {/* Always zero: there is no deposit instrument in the schema. Shown
              rather than hidden, so nobody assumes it is tracked elsewhere. */}
          <SummaryRow
            label="Deposits held"
            value={money(breakdown.depositsHeldMinor, currency)}
            hint="Deposits are not tracked yet"
          />
        </section>

        <section className="flex items-center justify-between gap-3 rounded-xl border border-border bg-foreground/[0.02] px-3.5 py-2.5 lg:justify-end">
          <span className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
            {settled ? null : (
              <TriangleAlert className="size-3.5 text-destructive" aria-hidden="true" />
            )}
            Balance due
          </span>
          <span
            className={cn(
              'tabular text-xl font-bold',
              settled ? 'text-success' : 'text-destructive',
            )}
          >
            {money(totals.balanceDueMinor, currency)}
          </span>
        </section>
      </footer>

      {settleSheet === null || folio.folioId === null ? null : (
        <SettleSheet
          kind={settleSheet}
          hotelId={hotelId}
          folioId={folio.folioId}
          currency={currency}
          balanceDueMinor={totals.balanceDueMinor}
          payments={refundablePayments}
          onClose={() => {
            setSettleSheet(null);
          }}
          onPosted={(page) => {
            setFolio(page);
            setSettleSheet(null);
          }}
        />
      )}

      {sheet === null ? null : (
        <PostingSheet
          kind={sheet}
          hotelId={hotelId}
          folioId={folio.folioId}
          bookingCode={reservation.bookingCode}
          currency={currency}
          balanceDueMinor={totals.balanceDueMinor}
          intent={payment.intent}
          dispatch={payment.dispatch}
          peek={payment.peek}
          onClose={() => {
            setSheet(null);
          }}
          onPosted={(page) => {
            setFolio(page);
            setSheet(null);
          }}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Table                                                                      */
/* -------------------------------------------------------------------------- */

function TransactionTable({
  transactions,
  tab,
  currency,
  hotelId,
  folioId,
  roomNumber,
  onCorrected,
  onOpenItemized,
}: {
  transactions: readonly FolioTransaction[];
  tab: TabId;
  currency: string;
  hotelId: string;
  folioId: string | null;
  roomNumber: string | null;
  onCorrected: (page: FolioPage) => void;
  onOpenItemized: () => void;
}) {
  /**
   * The tabs are projections of one ledger, not separate fetches.
   *
   * Summary rolls the nightly tariff into a single "Booking Price" and answers
   * "what is this stay costing?"; Itemized is the night-by-night ledger. Taxes
   * and Payments narrow to the rows that carry each.
   */
  const summaryRows = useFolioSummaryRows(transactions, roomNumber);

  const rows: readonly FolioSummaryRow[] = (
    tab === 'summary'
      ? summaryRows
      : transactions.map((entry) => ({
          ...entry,
          rolledUpCount: 1,
          postedGrossMinor: entry.isPosted ? entry.grossMinor : 0,
        }))
  ).filter((entry) => {
    if (tab === 'taxes') return entry.taxMinor !== 0;
    if (tab === 'payments') return entry.kind === 'PAYMENT' || entry.kind === 'REFUND';
    return true;
  });

  return (
    <div className="overflow-hidden rounded-xl border border-border">
      <div className="flex items-center justify-between gap-3 border-b border-border bg-foreground/[0.02] px-3 py-2">
        <h2 className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
          {tab === 'summary' ? 'Summary details' : 'Transactions'}
        </h2>
        {tab === 'summary' ? (
          <button
            type="button"
            onClick={onOpenItemized}
            className="text-[10px] font-medium text-primary transition-colors hover:text-primary"
          >
            Open transactions
          </button>
        ) : null}
      </div>
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-border bg-foreground/[0.02] text-[10px] tracking-wider text-muted-foreground uppercase">
            <th scope="col" className="px-3 py-2 text-left font-semibold">
              Date
            </th>
            <th scope="col" className="px-3 py-2 text-left font-semibold">
              Room
            </th>
            <th scope="col" className="px-3 py-2 text-left font-semibold">
              Description
            </th>
            <th scope="col" className="px-3 py-2 text-left font-semibold">
              Type
            </th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">
              Net
            </th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">
              Tax
            </th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">
              Gross
            </th>
          </tr>
        </thead>
        <tbody>
          {/* The headers stay even with nothing to show. A table that
              collapses into an empty panel reads as a broken screen; one
              explicit row says which of the two situations this is. */}
          {rows.length === 0 ? (
            <tr>
              <td colSpan={7} className="px-3 py-8 text-center text-[11px] text-muted-foreground">
                {transactions.length === 0
                  ? 'No charges on this stay yet.'
                  : 'No rows in this view.'}
              </td>
            </tr>
          ) : null}

          {rows.map((entry) => (
            <tr
              key={entry.id}
              className={cn(
                'border-b border-border last:border-0',
                // Dimmed, because a scheduled charge is a forecast and a
                // posted one is a fact.
                !entry.isPosted && 'bg-foreground/[0.015]',
              )}
            >
              <td className="tabular px-3 py-2 whitespace-nowrap text-muted-foreground">
                {formatDate(entry.date)}
              </td>
              <td className="tabular px-3 py-2 text-muted-foreground">{entry.room ?? '—'}</td>
              <td className="px-3 py-2 text-foreground">
                {entry.description}
                {entry.rolledUpCount > 1 ? (
                  <span
                    title={
                      entry.postedGrossMinor === entry.grossMinor
                        ? `${String(entry.rolledUpCount)} nights, all posted`
                        : `${String(entry.rolledUpCount)} nights · ${money(entry.postedGrossMinor, currency)} posted, the rest scheduled`
                    }
                    className="ml-2 rounded bg-foreground/[0.07] px-1.5 py-px text-[9px] font-semibold tracking-wider text-muted-foreground uppercase"
                  >
                    {entry.rolledUpCount} nights
                  </span>
                ) : null}
                {entry.isPosted ? null : (
                  <span
                    title="Agreed but not yet charged. A night posts at check-in or by the night audit; an invoice may only be raised from posted lines."
                    className="ml-2 rounded bg-warning/15 px-1.5 py-px text-[9px] font-semibold tracking-wider text-warning uppercase"
                  >
                    Scheduled
                  </span>
                )}
              </td>
              <td className="px-3 py-2">
                <span
                  className={cn(
                    'rounded px-1.5 py-0.5 text-[9px] font-bold tracking-wider uppercase',
                    entry.direction === 'CREDIT'
                      ? 'bg-success/15 text-success'
                      : 'bg-foreground/[0.06] text-muted-foreground',
                  )}
                >
                  {entry.direction}
                </span>
              </td>
              <EditableFolioCell
                valueMinor={entry.netMinor}
                field="net"
                direction={entry.direction}
                // Net is only a separate instruction where there is tax to
                // compute forward from it. On a credit, or a tax-free charge,
                // net and gross are the same number and two editable cells
                // for one value is a way to disagree with yourself.
                editable={entry.isCorrectable && folioId !== null && entry.taxMinor !== 0}
                format={(minor) => money(minor, currency)}
                title="Click to correct the pre-tax amount"
                onSave={async (magnitudeMinor) => {
                  if (folioId === null) return;
                  onCorrected(
                    // The consolidated row stands for several ledger lines, so
                    // it corrects them in one transaction rather than N calls
                    // that could fail half way.
                    entry.rolledUpCount > 1
                      ? await correctRoomCharges(hotelId, folioId, {
                          netAmountMinor: magnitudeMinor,
                          reason: null,
                        })
                      : await correctFolioCharge(hotelId, folioId, entry.id, {
                          netAmountMinor: magnitudeMinor,
                          reason: null,
                        }),
                  );
                }}
              />
              <td className="tabular px-3 py-2 text-right text-muted-foreground">
                {entry.taxMinor === 0 ? '—' : money(entry.taxMinor, currency)}
              </td>
              <EditableFolioCell
                valueMinor={entry.grossMinor}
                field="gross"
                direction={entry.direction}
                editable={entry.isCorrectable && folioId !== null}
                format={(minor) => money(minor, currency)}
                title={
                  entry.correctionCount === 0
                    ? 'Click to correct the gross amount'
                    : `Click to correct. Posted at ${money(entry.originalGrossMinor, currency)}, corrected ${String(entry.correctionCount)} time${entry.correctionCount === 1 ? '' : 's'}.`
                }
                onSave={async (magnitudeMinor) => {
                  if (folioId === null) return;
                  onCorrected(
                    entry.rolledUpCount > 1
                      ? await correctRoomCharges(hotelId, folioId, {
                          grossAmountMinor: magnitudeMinor,
                          reason: null,
                        })
                      : await correctFolioCharge(hotelId, folioId, entry.id, {
                          grossAmountMinor: magnitudeMinor,
                          reason: null,
                        }),
                  );
                }}
                suffix={
                  entry.correctionCount > 0 ? (
                    <span
                      title={`Originally posted at ${money(entry.originalGrossMinor, currency)}`}
                      className="ml-1.5 text-[9px] font-normal text-warning/80"
                    >
                      corrected
                    </span>
                  ) : null
                }
              />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Posting sheet                                                              */
/* -------------------------------------------------------------------------- */

function PostingSheet({
  kind,
  hotelId,
  folioId,
  bookingCode,
  currency,
  balanceDueMinor,
  intent,
  dispatch,
  peek,
  onClose,
  onPosted,
}: {
  kind: 'payment' | 'charge' | 'discount';
  hotelId: string;
  /** Null until a folio exists; a payment opens one server-side. */
  folioId: string | null;
  bookingCode: string;
  currency: string;
  balanceDueMinor: number;
  /** The booking's payment reference, owned by `FolioView`. */
  intent: PaymentIntent | null;
  dispatch: (action: PaymentIntentAction) => PaymentEffect;
  /** The live intent, for the network boundary. Never read during render. */
  peek: () => PaymentIntent | null;
  onClose: () => void;
  onPosted: (page: FolioPage) => void;
}) {
  const [amount, setAmount] = useState(
    kind === 'payment' && balanceDueMinor > 0 ? String(balanceDueMinor / 100) : '',
  );
  const [description, setDescription] = useState('');
  const [tax, setTax] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [remark, setRemark] = useState('');
  const [saving, setSaving] = useState(false);
  /** Step 2 of quarantine recovery. Resets on every mount, deliberately. */
  const [riskAccepted, setRiskAccepted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * The reference is opened once per booking, by `FolioView`.
   *
   * =========================================================================
   * It used to be minted here, and that was the bug.
   *
   * This component is mounted only while the sheet is open, so a key minted in
   * its own state died the moment a clerk closed it. After a lost response
   * they reopened the sheet, got a fresh reference, and posted the same money
   * twice — and a folio line is immutable (section 3.4), so that duplicate can
   * only be corrected, never removed.
   *
   * What this sheet renders is therefore not always a blank form: a booking
   * whose last attempt is unaccounted for comes back frozen, showing what was
   * sent and offering the two safe ways out.
   * =========================================================================
   */
  const unresolved = kind === 'payment' && intent !== null && intent.status === 'UNRESOLVED';
  const conflicted = kind === 'payment' && intent !== null && intent.status === 'CONFLICTED';
  const reconciling = kind === 'payment' && intent !== null && intent.status === 'RECONCILING';
  const quarantined = kind === 'payment' && intent !== null && intent.status === 'QUARANTINED';
  const frozen = kind === 'payment' && !isFormEditable(intent);
  /**
   * The single authority on whether a payment may be submitted.
   *
   * =========================================================================
   * One value, consulted by the button, the handler and the dispatch path.
   *
   * The three used to disagree. `frozen` was derived from `isFormEditable`,
   * which returned true for a null intent — so after a corrupt slot the form
   * was editable, the button rendered, and a payment went out under a fresh
   * key. `blocksNewPayment` read like the guard and was called nowhere.
   *
   * Now every path asks `blocksPaymentSubmission`, which allows exactly one
   * state: a live DRAFT. Null, QUARANTINED, IN_FLIGHT, UNRESOLVED,
   * RECONCILING, CONFLICTED and anything added later are all refused.
   * =========================================================================
   */
  const paymentBlocked = kind === 'payment' && blocksPaymentSubmission(intent);
  const shown = intent?.snapshot ?? null;

  // Rounded once, at the boundary, into integer minor units — never carried
  // as a float into the request (section 3.4).
  const amountMinor = amount.trim() === '' ? 0 : Math.round(Number(amount) * 100);
  const taxMinor = tax.trim() === '' ? 0 : Math.round(Number(tax) * 100);

  const valid =
    Number.isFinite(amountMinor) &&
    amountMinor > 0 &&
    (kind === 'payment' || description.trim().length > 0);

  /**
   * Sends whatever the reducer released, and reports the outcome back to it.
   *
   * ===========================================================================
   * The body comes from the **effect**, never from the form.
   *
   * `SUBMIT` and `CONFIRM` both return a `post` effect carrying the frozen
   * snapshot, and that is what goes on the wire. A confirmation therefore
   * resends exactly what the first attempt sent, under the original key, which
   * is what makes it a reconciliation rather than a second payment — the
   * unique index turns it into a replay.
   *
   * The intent is persisted and read back *before* the effect is emitted (see
   * `use-payment-intent.ts`), so a crash between the two leaves a recoverable
   * reference rather than an untraceable payment.
   * ===========================================================================
   */
  async function sendPayment(effect: PaymentEffect): Promise<void> {
    /**
     * The reference could not be stored, so nothing was sent — say so.
     *
     * This is the visible half of the durability rule. The reducer withheld
     * the request and kept the key; this tells the clerk the money was **not**
     * taken and what to do about it, which is the one thing they cannot work
     * out from a form that simply did nothing.
     */
    if (effect.type === 'blocked') {
      /**
       * Nothing is set here on purpose.
       *
       * The reducer already recorded `lastFailure`, and the notice below
       * renders from that in **every** state — including UNRESOLVED, where
       * the generic error banner is suppressed. Calling `setError` as well
       * printed the same sentence twice, one above the other.
       */
      return;
    }
    if (effect.type !== 'post') return;

    /**
     * The one gate before the network, and it asks the **live** intent.
     *
     * =====================================================================
     * This used to read the `intent` **prop** — the value from the last
     * render — and that was a defect a browser found. On the confirm path
     * the rendered intent is always UNRESOLVED, so the check refused every
     * Confirm: the reducer had accepted it, spent the submission token and
     * persisted IN_FLIGHT, and then the request was dropped on the floor
     * with no outcome ever dispatched. The only way out of an unresolved
     * payment could not send.
     *
     * `peek()` returns the ref the reducer actually writes, so the question
     * is now asked of the authority. `mayDispatchPost` holds the rule, in a
     * module the unit suite can reach — the previous version was wrong in
     * production while every test was green, because nothing could test it.
     *
     * Durability is still required, and the check is strictly tighter than
     * before: DRAFT no longer passes, and the live key must match the
     * effect's, so a late effect from an earlier submission cannot ride a
     * newer intent.
     * =====================================================================
     */
    if (!mayDispatchPost(effect, peek())) return;
    setSaving(true);
    setError(null);
    try {
      const body = {
        method: effect.snapshot.method,
        amountMinor: effect.snapshot.amountMinor,
        remark: effect.snapshot.remark,
        idempotencyKey: effect.key,
      };
      const page =
        effect.snapshot.folioId === null
          ? // By booking code when there is no folio, so the server opens one;
            // by folio id otherwise, which is one fewer lookup.
            await postFolioPaymentByBooking(hotelId, bookingCode, body)
          : await postFolioPayment(hotelId, effect.snapshot.folioId, body);

      dispatch({ type: 'OUTCOME', outcome: { kind: 'settled' } });
      onPosted(page);
    } catch (caught) {
      /**
       * Classified, not merely displayed.
       *
       * The old handler printed `caught.message` and moved on, which is how a
       * lost response became indistinguishable from a rejected one. The class
       * decides whether the reference is kept, and `api.ts` already draws the
       * line: no response at all is ambiguous, a 4xx is definitive.
       */
      dispatch({
        type: 'OUTCOME',
        outcome: classifyOutcome(caught),
        differing: conflictFields(caught),
      });
      setError(caught instanceof Error ? caught.message : 'The posting could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  async function submit(): Promise<void> {
    if (!valid || saving) return;

    if (kind === 'payment') {
      /**
       * The outer guard. Not the authoritative one — see below.
       *
       * `intent` is a prop, so this reads the value from the last render, not
       * the hook's live `held.current`. It is still worth asking here rather
       * than reusing the `paymentBlocked` constant the button was rendered
       * from, because it is one step fresher and costs nothing.
       *
       * The authority is `reducePaymentIntent`, which reduces against the ref:
       * `SUBMIT` is rejected unless that ref is a DRAFT, which is what
       * actually makes a duplicate click, a stale handler and a second
       * in-flight submission impossible. An earlier comment here claimed this
       * line read the live intent; it does not, and an audit was right to say
       * so.
       */
      if (blocksPaymentSubmission(intent)) return;
      const snapshot: PaymentSnapshot = {
        folioId,
        amountMinor,
        method,
        remark: remark.trim() === '' ? null : remark.trim(),
      };
      await sendPayment(dispatch({ type: 'SUBMIT', snapshot, now: new Date().toISOString() }));
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const page =
        kind === 'charge'
          ? await postFolioCharge(hotelId, folioId as string, {
              description: description.trim(),
              netAmountMinor: amountMinor,
              taxAmountMinor: Number.isFinite(taxMinor) ? taxMinor : 0,
              chargeDate: null,
            })
          : await postFolioDiscount(hotelId, folioId as string, {
              reason: description.trim(),
              amountMinor,
            });
      onPosted(page);
    } catch (caught) {
      // Surfaced, never swallowed: a posting that silently failed leaves a
      // clerk believing money was taken.
      setError(caught instanceof Error ? caught.message : 'The posting could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  /** Resend the frozen snapshot under the original key. */
  async function confirmPayment(): Promise<void> {
    if (saving) return;
    await sendPayment(dispatch({ type: 'CONFIRM', now: new Date().toISOString() }));
  }

  /**
   * Ask the database what the key resolves to. Writes nothing.
   *
   * `found: false` is deliberately **not** treated as proof that the original
   * never landed — the reducer keeps the key and the snapshot either way and
   * only changes what the clerk is told. A request still in flight can commit
   * a moment after this read.
   */
  async function reconcile(): Promise<void> {
    if (saving || intent === null) return;
    const effect = dispatch({ type: 'RECONCILE' });
    if (effect.type !== 'read') return;
    setError(null);
    try {
      const answer = await fetchPaymentByKey(hotelId, effect.key);
      dispatch({
        type: 'RECONCILED',
        outcome:
          answer.found &&
          answer.folioId !== null &&
          answer.amountMinor !== null &&
          answer.method !== null
            ? {
                kind: 'found',
                folioId: answer.folioId,
                amountMinor: answer.amountMinor,
                method: answer.method,
              }
            : { kind: 'not-found' },
      });
    } catch (caught) {
      dispatch({ type: 'RECONCILED', outcome: { kind: 'failed' } });
      setError(caught instanceof Error ? caught.message : 'The check could not be completed.');
    }
  }

  const title =
    kind === 'payment' ? 'Collect payment' : kind === 'charge' ? 'Add charge' : 'Apply discount';

  return (
    <>
      <button
        type="button"
        aria-label="Close"
        onClick={() => {
          if (!saving) onClose();
        }}
        className="fixed inset-0 z-50 cursor-default bg-black/60"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="fixed top-1/2 left-1/2 z-50 flex w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-2xl border border-border bg-card p-5 shadow-2xl"
      >
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>

        {kind === 'payment' ? (
          <label className="flex flex-col gap-1.5">
            <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
              Method
            </span>
            <select
              value={shown?.method ?? method}
              disabled={frozen}
              aria-describedby={frozen ? 'payment-intent-frozen' : undefined}
              onChange={(event) => {
                setMethod(event.target.value as PaymentMethod);
              }}
              className="h-10 rounded-lg border border-border bg-foreground/[0.03] px-2.5 text-xs text-foreground outline-none focus:border-primary/50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {paymentMethodSchema.options.map((option) => (
                <option key={option} value={option} className="bg-card">
                  {PAYMENT_METHOD_LABELS[option]}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label className="flex flex-col gap-1.5">
            <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
              {kind === 'charge' ? 'Description' : 'Reason'}
            </span>
            <input
              value={description}
              onChange={(event) => {
                setDescription(event.target.value);
              }}
              placeholder={kind === 'charge' ? 'Laundry, minibar, spa…' : 'Goodwill, rate match…'}
              className="h-10 rounded-lg border border-border bg-foreground/[0.03] px-3 text-xs text-foreground outline-none placeholder:text-muted-foreground/80 focus:border-primary/50"
            />
          </label>
        )}

        <div className={cn('grid gap-3', kind === 'charge' && 'grid-cols-2')}>
          <label className="flex flex-col gap-1.5">
            <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
              {kind === 'charge' ? 'Net amount' : 'Amount'}
            </span>
            <input
              inputMode="decimal"
              value={shown === null ? amount : String(shown.amountMinor / 100)}
              disabled={frozen}
              aria-describedby={frozen ? 'payment-intent-frozen' : undefined}
              onChange={(event) => {
                setAmount(event.target.value);
              }}
              placeholder={currency}
              className="tabular h-10 rounded-lg border border-border bg-foreground/[0.03] px-3 text-xs text-foreground outline-none placeholder:text-muted-foreground/80 focus:border-primary/50 disabled:cursor-not-allowed disabled:opacity-60"
            />
          </label>

          {kind === 'charge' ? (
            <label className="flex flex-col gap-1.5">
              <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                Tax
              </span>
              <input
                inputMode="decimal"
                value={tax}
                onChange={(event) => {
                  setTax(event.target.value);
                }}
                placeholder="0.00"
                title="Supplied explicitly: an outlet item may be zero-rated or sit in a different slab from the room tariff."
                className="tabular h-10 rounded-lg border border-border bg-foreground/[0.03] px-3 text-xs text-foreground outline-none placeholder:text-muted-foreground/80 focus:border-primary/50"
              />
            </label>
          ) : null}
        </div>

        {kind === 'payment' ? (
          <input
            value={remark}
            onChange={(event) => {
              setRemark(event.target.value);
            }}
            placeholder="Reference or remark (optional)"
            className="h-9 rounded-lg border border-border bg-foreground/[0.03] px-3 text-xs text-foreground outline-none placeholder:text-muted-foreground/80 focus:border-primary/50"
          />
        ) : null}

        {quarantined ? (
          <div
            role="alert"
            className="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/[0.07] px-3 py-2.5 text-[11px] leading-relaxed text-destructive"
          >
            <span className="font-semibold">
              A payment reference for this booking could not be read. An earlier payment attempt may
              have succeeded, but we cannot verify it using the missing reference.
            </span>
            <span className="text-destructive/80">
              {intent?.quarantine === 'unidentified'
                ? 'The saved value is unreadable and does not identify a booking, so we have to treat it as this one.'
                : 'The saved value names this booking but is unreadable.'}{' '}
              No payment can be taken here until you check the ledger.
            </span>

            <ol className="flex flex-col gap-2 text-destructive/90">
              <li className="flex flex-col gap-1">
                <span className="font-semibold text-destructive">1. Review the folio ledger</span>
                <Link
                  href={`/folio/${encodeURIComponent(bookingCode)}?hotelId=${encodeURIComponent(hotelId)}`}
                  onClick={() => {
                    // Records the fact, then lets the navigation happen. The
                    // reducer refuses to acknowledge until this has run.
                    dispatch({ type: 'OPEN_LEDGER', now: new Date().toISOString() });
                  }}
                  className="self-start rounded-lg border border-destructive/30 px-3 py-1.5 font-semibold text-destructive"
                >
                  Open the ledger
                </Link>
                {intent?.ledgerOpenedAt !== null && intent?.ledgerOpenedAt !== undefined ? (
                  <span className="text-destructive/70">
                    Opened at {formatInstant(intent.ledgerOpenedAt)}
                  </span>
                ) : null}
              </li>

              <li className="flex flex-col gap-1.5">
                <span className="font-semibold text-destructive">2. Accept the risk</span>
                <label className="flex items-start gap-2 text-destructive/90">
                  <input
                    type="checkbox"
                    checked={riskAccepted}
                    disabled={intent?.ledgerOpenedAt === null || saving}
                    onChange={(event) => {
                      setRiskAccepted(event.target.checked);
                    }}
                    className="mt-0.5 size-3.5 shrink-0 accent-destructive disabled:opacity-40"
                  />
                  <span>
                    I have reviewed the folio ledger and understand that an earlier payment attempt
                    may still have succeeded. I accept the risk of a possible duplicate collection.
                  </span>
                </label>
              </li>
            </ol>

            <button
              type="button"
              disabled={intent?.ledgerOpenedAt === null || !riskAccepted || saving}
              onClick={() => {
                dispatch({ type: 'ACKNOWLEDGE_UNREADABLE', now: new Date().toISOString() });
              }}
              className="self-start rounded-lg bg-destructive px-3 py-1.5 text-[11px] font-semibold text-destructive-foreground transition-colors hover:bg-destructive disabled:cursor-not-allowed disabled:opacity-40"
            >
              Start a new payment
            </button>

            <span className="break-all text-destructive/60">
              The unreadable value is kept untouched for support. Booking {bookingCode}.
            </span>
          </div>
        ) : null}

        {unresolved || reconciling ? (
          <div
            role="alert"
            className="flex flex-col gap-1.5 rounded-lg border border-warning/25 bg-warning/[0.07] px-3 py-2.5 text-[11px] leading-relaxed text-warning"
          >
            <span className="font-semibold">This payment may already have been recorded.</span>
            {shown !== null ? (
              <span className="tabular text-warning/90">
                {money(shown.amountMinor, currency)} · {PAYMENT_METHOD_LABELS[shown.method]}
                {/*
                  `attempts` counts how many times the clerk asked to send —
                  every accepted SUBMIT and CONFIRM — which is NOT the same
                  as the number of requests that reached the server. One that
                  failed the durability check incremented this and sent
                  nothing. So the wording says "tries", not "attempts sent",
                  and the sentence below is what tells them what is actually
                  known about the money.
                */}
                {intent?.attempts !== undefined && intent.attempts > 1
                  ? ` · ${String(intent.attempts)} tries from this terminal`
                  : null}
              </span>
            ) : null}
            <span className="text-warning/80">
              {reconciling
                ? 'Checking the ledger…'
                : intent?.lastReconcile === 'not-found'
                  ? // Deliberately not "it never landed": the read describes the
                    // instant it ran, and a request still in flight can commit
                    // after it.
                    'No payment is recorded under this reference yet. Confirming will record it exactly once.'
                  : intent?.lastReconcile === 'failed'
                    ? 'We could not check the ledger. Confirming is still safe — it cannot take the money twice.'
                    : 'We did not get a reply from the server, so we cannot tell whether it went through. Confirming is safe: it cannot take the money twice.'}
            </span>
            {intent?.lastFailure !== null && intent?.lastFailure !== undefined ? (
              <span className="text-warning/80">
                Last reply from the server: {intent.lastFailure.message}
              </span>
            ) : null}
            <div className="mt-0.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={saving || reconciling}
                onClick={() => {
                  void confirmPayment();
                }}
                className="rounded-lg bg-warning px-3 py-1.5 text-[11px] font-semibold text-warning-foreground transition-colors hover:bg-warning disabled:cursor-not-allowed disabled:opacity-40"
              >
                Confirm this payment
              </button>
              <button
                type="button"
                disabled={saving || reconciling}
                onClick={() => {
                  void reconcile();
                }}
                className="rounded-lg border border-warning/30 px-3 py-1.5 text-[11px] text-warning disabled:opacity-40"
              >
                Check again
              </button>
              <Link
                href={`/folio/${encodeURIComponent(bookingCode)}?hotelId=${encodeURIComponent(hotelId)}`}
                onClick={onClose}
                className="text-[11px] font-semibold text-warning underline decoration-warning/40 underline-offset-2"
              >
                Open the ledger
              </Link>
            </div>
            <span id="payment-intent-frozen" className="text-warning/70">
              A new payment cannot be started until this one is resolved, so the amount and method
              are locked to what was sent.
            </span>
            {intent?.durability === 'memory-only' ? (
              <span className="text-warning/70">
                This reference is not saved in this browser — if you reload before confirming, check
                the ledger.
              </span>
            ) : null}
          </div>
        ) : null}

        {conflicted ? (
          <div
            role="alert"
            className="flex flex-col gap-1.5 rounded-lg border border-destructive/30 bg-destructive/[0.07] px-3 py-2.5 text-[11px] leading-relaxed text-destructive"
          >
            <span className="font-semibold">
              This payment reference is already attached to a different payment.
            </span>
            {shown !== null ? (
              <span className="tabular text-destructive/90">
                Your attempt: {money(shown.amountMinor, currency)} ·{' '}
                {PAYMENT_METHOD_LABELS[shown.method]}
              </span>
            ) : null}
            {intent?.lastConflictFields !== null &&
            intent?.lastConflictFields !== undefined &&
            intent.lastConflictFields.length > 0 ? (
              <span className="text-destructive/80">
                Differs in: {intent.lastConflictFields.join(', ')}
              </span>
            ) : null}
            <span className="text-destructive/80">
              This needs a supervisor. Confirming cannot help, and a new payment cannot be started
              on this booking until it is resolved.
            </span>
            <div className="mt-0.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={saving || reconciling}
                onClick={() => {
                  void reconcile();
                }}
                className="rounded-lg border border-destructive/30 px-3 py-1.5 text-[11px] text-destructive disabled:opacity-40"
              >
                Check again
              </button>
              <Link
                href={`/folio/${encodeURIComponent(bookingCode)}?hotelId=${encodeURIComponent(hotelId)}`}
                onClick={onClose}
                className="text-[11px] font-semibold text-destructive underline decoration-destructive/40 underline-offset-2"
              >
                Open the ledger
              </Link>
            </div>
            {/* Everything a supervisor needs to chase it, and nothing a
                shoulder-surfer can read as a guest's detail. */}
            <span className="break-all text-destructive/60">
              Reference {intent?.key ?? '—'} · booking {bookingCode}
            </span>
          </div>
        ) : null}

        {/* Shown in every state, unlike the generic error banner below: a
            confirm that was refused for durability lands in UNRESOLVED, and
            that is exactly the case the clerk most needs told about. */}
        {intent?.lastFailure?.code === 'STORAGE_NOT_DURABLE' ? (
          <p
            role="alert"
            className="rounded-lg border border-warning/30 bg-warning/[0.07] px-3 py-2 text-[11px] leading-relaxed text-warning"
          >
            {intent.lastFailure.message}
          </p>
        ) : null}

        {error !== null && !unresolved && !conflicted && !reconciling ? (
          <p className="rounded-lg border border-destructive/25 bg-destructive/[0.07] px-3 py-2 text-[11px] text-destructive">
            {error}
          </p>
        ) : null}

        <div className="mt-1 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg border border-border px-3 py-2 text-xs text-foreground/80 disabled:opacity-50"
          >
            Cancel
          </button>
          {/* Hidden while frozen: the only safe actions are Confirm and
              Check again, both of which live in the panel above. A Post
              button here would invite exactly the second payment this
              feature exists to prevent. */}
          {paymentBlocked || frozen ? null : (
            <button
              type="button"
              disabled={!valid || saving}
              onClick={() => {
                void submit();
              }}
              className="flex items-center gap-1.5 rounded-lg bg-success px-4 py-2 text-xs font-semibold text-success-foreground transition-colors hover:bg-success disabled:cursor-not-allowed disabled:opacity-40"
            >
              {saving ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : null}
              Post
            </button>
          )}
        </div>
      </div>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/*  Refund and close (FO-12, FO-13)                                            */
/* -------------------------------------------------------------------------- */

/** Stays whose folio closes here rather than at check-out (mirrors the API). */
const CLOSABLE_STAY_STATUSES: ReadonlySet<string> = new Set([
  'CANCELLED',
  'NO_SHOW',
  'CHECKED_OUT',
]);

function SettleSheet({
  kind,
  hotelId,
  folioId,
  currency,
  balanceDueMinor,
  payments,
  onClose,
  onPosted,
}: {
  kind: 'refund' | 'close';
  hotelId: string;
  folioId: string;
  currency: string;
  balanceDueMinor: number;
  payments: readonly FolioTransaction[];
  onClose: () => void;
  onPosted: (page: FolioPage) => void;
}) {
  const [paymentId, setPaymentId] = useState(payments[0]?.id ?? '');
  const selected = payments.find((entry) => entry.id === paymentId) ?? null;
  const refundable = selected?.refundableMinor ?? 0;
  // Prefilled with what clears a credit, capped at what the payment can return.
  const [amount, setAmount] = useState(() => {
    const suggested = Math.min(refundable, Math.max(0, -balanceDueMinor));
    return suggested > 0 ? String(suggested / 100) : '';
  });
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per refund the clerk intends, kept across retries of it: a lost
  // response resent with the same key is answered as the original refund.
  const [refundKey] = useState(() => crypto.randomUUID());

  const amountMinor = amount.trim() === '' ? 0 : Math.round(Number(amount) * 100);
  const valid =
    kind === 'close'
      ? true
      : selected !== null &&
        Number.isFinite(amountMinor) &&
        amountMinor > 0 &&
        amountMinor <= refundable &&
        reason.trim().length > 0;

  async function submit(): Promise<void> {
    if (!valid || saving) return;
    setSaving(true);
    setError(null);
    try {
      const page =
        kind === 'refund'
          ? await postFolioRefund(hotelId, folioId, paymentId, {
              amountMinor,
              reason: reason.trim(),
              idempotencyKey: refundKey,
            })
          : await closeFolio(hotelId, folioId, {
              reason: reason.trim() === '' ? null : reason.trim(),
            });
      onPosted(page);
    } catch (caught) {
      // Surfaced, never swallowed: a refund that silently failed leaves a
      // clerk believing money went back.
      setError(caught instanceof Error ? caught.message : 'That could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  const title = kind === 'refund' ? 'Refund a payment' : 'Close folio';

  return (
    <>
      <button
        type="button"
        aria-label="Close"
        onClick={() => {
          if (!saving) onClose();
        }}
        className="fixed inset-0 z-50 cursor-default bg-black/60"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="fixed top-1/2 left-1/2 z-50 flex w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-2xl border border-border bg-card p-5 shadow-2xl"
      >
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>

        {kind === 'refund' ? (
          <>
            <label className="flex flex-col gap-1.5">
              <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                Payment
              </span>
              <select
                value={paymentId}
                onChange={(event) => {
                  setPaymentId(event.target.value);
                }}
                className="h-10 rounded-lg border border-border bg-foreground/[0.03] px-2.5 text-xs text-foreground outline-none focus:border-primary/50"
              >
                {payments.map((entry) => (
                  <option key={entry.id} value={entry.id} className="bg-card">
                    {`${formatDate(entry.date)} · ${
                      entry.paymentMethod === null
                        ? 'Payment'
                        : STORED_PAYMENT_METHOD_LABELS[entry.paymentMethod]
                    } · ${money(entry.refundableMinor ?? 0, currency)} refundable`}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                Amount (returned by the same method)
              </span>
              <input
                inputMode="decimal"
                value={amount}
                onChange={(event) => {
                  setAmount(event.target.value);
                }}
                placeholder={currency}
                className="tabular h-10 rounded-lg border border-border bg-foreground/[0.03] px-3 text-xs text-foreground outline-none placeholder:text-muted-foreground/80 focus:border-primary/50"
              />
            </label>
          </>
        ) : (
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {balanceDueMinor === 0
              ? 'The folio sums to zero. Closing it is final: nothing more can be posted to it.'
              : `The folio is not settled (${money(balanceDueMinor, currency)} due). It can only be closed at exactly zero.`}
          </p>
        )}

        <input
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
          }}
          placeholder={kind === 'refund' ? 'Reason (required)' : 'Note (optional)'}
          className="h-9 rounded-lg border border-border bg-foreground/[0.03] px-3 text-xs text-foreground outline-none placeholder:text-muted-foreground/80 focus:border-primary/50"
        />

        {error !== null ? (
          <p
            role="alert"
            className="rounded-lg border border-destructive/25 bg-destructive/[0.07] px-3 py-2 text-[11px] text-destructive"
          >
            {error}
          </p>
        ) : null}

        <div className="mt-1 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg border border-border px-3 py-2 text-xs text-foreground/80 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!valid || saving}
            onClick={() => {
              void submit();
            }}
            className="flex items-center gap-1.5 rounded-lg bg-success px-4 py-2 text-xs font-semibold text-success-foreground transition-colors hover:bg-success disabled:cursor-not-allowed disabled:opacity-40"
          >
            {saving ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : null}
            {kind === 'refund' ? 'Refund' : 'Close folio'}
          </button>
        </div>
      </div>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/*  Small pieces                                                               */
/* -------------------------------------------------------------------------- */

function CopyChip({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => {
            setCopied(false);
          }, 1200);
        });
      }}
      title={`Copy ${value}`}
      className="flex items-center gap-1 rounded border border-border bg-muted/30 px-2 py-0.5 font-mono text-[10px] text-muted-foreground transition-colors hover:text-foreground"
    >
      {copied ? (
        <Check className="size-2.5 text-success" aria-hidden="true" />
      ) : (
        <Copy className="size-2.5" aria-hidden="true" />
      )}
      {label}
    </button>
  );
}

function StatusPill({ status }: { status: string }) {
  const tone =
    status === 'CHECKED_IN'
      ? 'border-success/30 bg-success/[0.14] text-success'
      : status === 'CONFIRMED'
        ? 'border-warning/30 bg-warning/[0.14] text-warning'
        : 'border-border bg-foreground/[0.04] text-foreground/80';

  return (
    <span
      className={cn(
        'rounded border px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase',
        tone,
      )}
    >
      {status.replace(/_/g, ' ')}
    </span>
  );
}

function Kpi({ label, value, tone }: { label: string; value: string; tone?: string | undefined }) {
  return (
    <div className="text-right">
      <p className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
        {label}
      </p>
      <p className={cn('tabular text-sm font-bold', tone ?? 'text-foreground')}>{value}</p>
    </div>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[9px] font-semibold tracking-wider text-muted-foreground/80 uppercase">
        {label}
      </dt>
      <dd className="mt-0.5 truncate text-[11px] text-foreground/80" title={value}>
        {value}
      </dd>
    </div>
  );
}

function SummaryRow({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string | undefined;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[11px] text-muted-foreground" title={hint}>
        {label}
      </span>
      <span className="tabular text-xs text-foreground">{value}</span>
    </div>
  );
}

function ActionPill({
  icon: Icon,
  label,
  needs,
  onClick,
  disabled = false,
  disabledReason,
}: {
  icon: typeof FileText;
  label: string;
  needs?: string;
  onClick?: () => void;
  disabled?: boolean;
  disabledReason?: string;
}) {
  const inert = needs !== undefined || disabled;
  return (
    <button
      type="button"
      disabled={inert}
      onClick={onClick}
      title={
        needs !== undefined
          ? `Not built yet — needs ${needs} (CLAUDE.md section 2)`
          : (disabledReason ?? label)
      }
      className={cn(
        'flex shrink-0 items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5',
        'text-[11px] font-semibold tracking-wider uppercase transition-colors',
        inert
          ? 'cursor-not-allowed text-muted-foreground opacity-60'
          : 'text-foreground hover:border-foreground/25 hover:bg-foreground/[0.04]',
      )}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {label}
    </button>
  );
}
