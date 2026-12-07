'use client';

/**
 * Guest data requests (SE-05): when a guest asks what the hotel holds about
 * them, or asks to be erased.
 *
 * Find them by the email and/or phone they wrote in with. Every matching
 * booking and profile is listed, each saying whether it can be erased yet.
 * "Download a copy" gives the file to send them. "Erase" removes their
 * details from the ticked bookings and profiles only: a family shares a
 * phone, so a match is checked by a person, and the server re-checks every
 * ticked id before it erases anything. Invoices are kept, because tax law
 * requires it, and the screen says until when.
 */

import { cn } from '@repo/ui';
import { Download, Loader2, Search, ShieldAlert, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { PrivacyBlocker, PrivacyEraseResult, PrivacyLookup } from '@repo/types';

import { ApiRequestError, ApiUnreachableError } from '@/lib/api';
import { eraseGuestData, exportGuestData, lookupGuestData } from '@/lib/properties-client';

const FIELD =
  'rounded-lg border border-border bg-foreground/[0.03] px-2.5 py-1.5 text-sm text-foreground focus:border-foreground/20 focus:outline-none';
const BUTTON =
  'inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-foreground/[0.06] disabled:cursor-not-allowed disabled:opacity-40';

const BLOCKER_TEXT: Record<PrivacyBlocker, string> = {
  STAY_NOT_ENDED: 'Stay not ended',
  FOLIO_UNSETTLED: 'Folio not settled',
  CHANNEL_MESSAGE_PENDING: 'OTA message waiting',
};

function messageOf(cause: unknown): string {
  if (cause instanceof ApiRequestError) {
    if (cause.status === 403) return 'Your role cannot do this here.';
    const details = cause.details as
      | { blocked?: { bookingCode: string; blockers: PrivacyBlocker[] }[]; notMatching?: string[] }
      | undefined;
    if (details?.blocked !== undefined) {
      return `${cause.message} ${details.blocked
        .map((b) => `${b.bookingCode}: ${b.blockers.map((x) => BLOCKER_TEXT[x]).join(', ')}`)
        .join(' · ')}`;
    }
    return cause.message;
  }
  if (cause instanceof ApiUnreachableError)
    return 'The server could not be reached. Nothing was changed.';
  return 'Something went wrong. Nothing was changed.';
}

function download(name: string, data: unknown): void {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function GuestDataRequests({ hotelId, canErase }: { hotelId: string; canErase: boolean }) {
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [result, setResult] = useState<PrivacyLookup | null>(null);
  const [asked, setAsked] = useState<{ email: string | null; phone: string | null } | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'lookup' | 'export' | 'erase' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<PrivacyEraseResult | null>(null);

  const subject = () => ({
    email: email.trim() === '' ? null : email.trim(),
    phone: phone.trim() === '' ? null : phone.trim(),
  });

  const find = async () => {
    setBusy('lookup');
    setError(null);
    setDone(null);
    try {
      const who = subject();
      const found = await lookupGuestData(hotelId, who);
      setAsked(who);
      setResult(found);
      // Ticked by default: everything that can be erased, and their profiles.
      setChosen(
        new Set([
          ...found.reservations.filter((r) => r.blockers.length === 0).map((r) => r.reservationId),
          ...found.profiles.map((p) => p.profileId),
        ]),
      );
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(null);
    }
  };

  const copy = async () => {
    if (asked === null) return;
    setBusy('export');
    setError(null);
    try {
      download(
        `guest-data-${new Date().toISOString().slice(0, 10)}.json`,
        await exportGuestData(hotelId, asked),
      );
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(null);
    }
  };

  const erase = async () => {
    if (asked === null || result === null) return;
    const reservationIds = result.reservations
      .filter((r) => chosen.has(r.reservationId))
      .map((r) => r.reservationId);
    const profileIds = result.profiles
      .filter((p) => chosen.has(p.profileId))
      .map((p) => p.profileId);
    setBusy('erase');
    setError(null);
    try {
      setDone(
        await eraseGuestData(hotelId, {
          ...asked,
          reservationIds,
          profileIds,
          reason: reason.trim(),
        }),
      );
      setResult(await lookupGuestData(hotelId, asked));
      setChosen(new Set());
      setReason('');
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(null);
    }
  };

  const toggle = (id: string) => {
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const nothingFound =
    result !== null && result.reservations.length === 0 && result.profiles.length === 0;
  const canSubmitErase = canErase && chosen.size > 0 && reason.trim().length >= 10 && busy === null;

  return (
    <div className="flex flex-col gap-6">
      <form
        className="flex flex-wrap items-end gap-3 rounded-xl border border-border p-4"
        onSubmit={(event) => {
          event.preventDefault();
          void find();
        }}
      >
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Email
          <input
            className={cn(FIELD, 'w-64')}
            type="email"
            value={email}
            autoComplete="off"
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Phone
          <input
            className={cn(FIELD, 'w-48')}
            type="tel"
            value={phone}
            autoComplete="off"
            onChange={(e) => setPhone(e.target.value)}
          />
        </label>
        <button
          type="submit"
          className={BUTTON}
          disabled={busy !== null || (email.trim() === '' && phone.trim() === '')}
        >
          {busy === 'lookup' ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Search className="size-3.5" />
          )}
          Find
        </button>
        <p className="w-full text-xs text-muted-foreground">
          Use what the guest wrote in with. Matching ignores case, spaces and a +91 prefix.
        </p>
      </form>

      {error !== null && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
        >
          {error}
        </p>
      )}

      {done !== null && (
        <p
          role="status"
          className="rounded-lg border border-border bg-foreground/[0.03] px-3 py-2 text-sm"
        >
          Erased: {done.reservationsErased} booking(s) they made, {done.guestRowsErased} guest entr
          {done.guestRowsErased === 1 ? 'y' : 'ies'}, {done.notesErased} note(s),{' '}
          {done.profilesDeleted} profile(s)
          {done.channelMessagesRedacted > 0
            ? `, ${String(done.channelMessagesRedacted)} OTA message(s)`
            : ''}
          .
          {done.retainedInvoices.length > 0 &&
            ` ${String(done.retainedInvoices.length)} invoice(s) kept, as tax law requires.`}
        </p>
      )}

      {nothingFound && (
        <p className="text-sm text-muted-foreground">Nothing at this property matches.</p>
      )}

      {result !== null && !nothingFound && (
        <section className="flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">What this property holds about them</h2>
            <button
              type="button"
              className={BUTTON}
              disabled={busy !== null}
              onClick={() => void copy()}
            >
              {busy === 'export' ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Download className="size-3.5" />
              )}
              Download a copy
            </button>
          </div>

          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                {canErase && <th className="w-8 py-1" />}
                <th className="py-1">Booking</th>
                <th className="py-1">Stay</th>
                <th className="py-1">Status</th>
                <th className="py-1">Them on it</th>
                <th className="py-1">Can erase</th>
              </tr>
            </thead>
            <tbody>
              {result.reservations.map((r) => (
                <tr key={r.reservationId} className="border-t border-border">
                  {canErase && (
                    <td className="py-1.5">
                      <input
                        type="checkbox"
                        aria-label={`Erase from ${r.bookingCode}`}
                        disabled={r.blockers.length > 0}
                        checked={chosen.has(r.reservationId)}
                        onChange={() => toggle(r.reservationId)}
                      />
                    </td>
                  )}
                  <td className="py-1.5 font-mono text-xs">{r.bookingCode}</td>
                  <td className="py-1.5">
                    {r.arrivalDate} → {r.departureDate}
                  </td>
                  <td className="py-1.5">{r.status.replace('_', ' ').toLowerCase()}</td>
                  <td className="py-1.5">
                    {r.isBooker ? 'Booker' : `Guest #${r.guestOrdinals.join(', #')}`}
                  </td>
                  <td className="py-1.5">
                    {r.blockers.length === 0 ? (
                      'Yes'
                    ) : (
                      <span className="text-muted-foreground">
                        {r.blockers.map((b) => BLOCKER_TEXT[b]).join(', ')}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {result.profiles.map((p) => (
                <tr key={p.profileId} className="border-t border-border">
                  {canErase && (
                    <td className="py-1.5">
                      <input
                        type="checkbox"
                        aria-label={`Delete profile ${p.name}`}
                        checked={chosen.has(p.profileId)}
                        onChange={() => toggle(p.profileId)}
                      />
                    </td>
                  )}
                  <td className="py-1.5" colSpan={4}>
                    Guest profile: {p.name} ({p.linkedStays} linked stay
                    {p.linkedStays === 1 ? '' : 's'})
                  </td>
                  <td className="py-1.5">Yes</td>
                </tr>
              ))}
            </tbody>
          </table>

          {result.retainedInvoices.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Kept after erasure (GST records):{' '}
              {result.retainedInvoices
                .map((i) => `${i.invoiceNumber} until ${i.keepUntil}`)
                .join(', ')}
              . Confirm the date with your accountant.
            </p>
          )}

          {canErase && (
            <div className="flex flex-col gap-2 rounded-xl border border-destructive/30 p-4">
              <p className="flex items-center gap-1.5 text-sm font-medium">
                <ShieldAlert className="size-4" /> Erase their details from the ticked rows
              </p>
              <p className="text-xs text-muted-foreground">
                Names become “Erased guest”; contact, address, ID and notes are removed. Dates,
                rooms and money stay, so reports still add up. This cannot be undone.
              </p>
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                Reason (kept in the audit log): when and how they asked
                <input
                  className={FIELD}
                  value={reason}
                  maxLength={500}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <button
                type="button"
                className={cn(BUTTON, 'w-fit border-destructive/40 text-destructive')}
                disabled={!canSubmitErase}
                onClick={() => void erase()}
              >
                {busy === 'erase' ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Trash2 className="size-3.5" />
                )}
                Erase {chosen.size} item{chosen.size === 1 ? '' : 's'}
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
