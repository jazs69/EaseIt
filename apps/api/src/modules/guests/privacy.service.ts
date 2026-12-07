/**
 * Guest data requests (SE-05): a person's right to a copy of their data and
 * to have it erased. Retention rules are in docs/release/DATA-RETENTION.md.
 *
 * ===========================================================================
 * Who: found by email and/or phone, matched the way guest profiles match.
 * A booking is the person's when its booker columns match (they booked it)
 * or a row on its guest list does, or that row is linked to one of their
 * profiles. Only the person's own rows are copied or erased: a companion on
 * the same booking is somebody else.
 *
 * Erasure, in one transaction:
 *   - the chosen bookings' reservation rows are locked first, in id order and
 *     scoped by property (section 3.1.1), and every rule is re-checked under
 *     the locks: each id must still be the person's, and each booking must
 *     have ended, with its folio settled and no OTA message waiting;
 *   - names become "Erased guest"; email, phone, address, date of birth,
 *     nationality, ID document, special requests and the booking's notes are
 *     removed; processed OTA messages lose their raw payload; the chosen
 *     profiles are deleted;
 *   - status, dates, rooms, inventory, money and invoices are untouched. The
 *     ledger has no names in it, and an issued invoice is a tax record the
 *     hotel must keep (CGST Act s.36), so it is retained and listed.
 *
 * No `inventory_day` row is read or written, so the lock order adds no cycle.
 * Audit rows hold counts and the stated reason, never the contact asked about.
 * Lookup and copy need `data:export`; erasure needs `guest_data:erase`.
 * No grant at the property is not found (section 3.2).
 * ===========================================================================
 */

import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import {
  normaliseEmail,
  normalisePhone,
  Permission,
  ReservationStatus,
  type BusinessDate,
  type GuestDataExport,
  type PrivacyBlocker,
  type PrivacyEraseCommand,
  type PrivacyEraseResult,
  type PrivacyLookup,
  type PrivacyMatchedReservation,
  type PrivacySubject,
} from '@repo/types';
import { Prisma } from '@repo/database';

import {
  GuestDataErasureBlockedError,
  TenantScopeViolationError,
  TransactionConflictError,
} from '../../common/errors/domain-error.js';
import { isLockTimeout, ROW_LOCK_TIMEOUT_MS } from '../../common/errors/sql-state.js';
import { grantedPropertyWhere } from '../../common/property-scope/property-identifier.js';
import { requirePermissionFromGrants } from '../../common/property-scope/require-permission.js';
import { ClockService } from '../platform/clock.service.js';
import { GuestsRepository } from './guests.repository.js';
import { PrivacyRepository, type MatchKeys, type ReservationFacts } from './privacy.repository.js';

type Tx = Prisma.TransactionClient;

/** A stay that has not ended is an open contract with the guest. */
const NOT_ENDED: ReadonlySet<string> = new Set([
  ReservationStatus.CONFIRMED,
  ReservationStatus.TENTATIVE,
  ReservationStatus.ON_HOLD,
  ReservationStatus.CHECKED_IN,
]);

const iso = (date: Date) => date.toISOString().slice(0, 10) as BusinessDate;

/**
 * The earliest an invoice may be destroyed: 72 months after the due date of
 * the annual return for its financial year (CGST Act s.36 with s.44). The
 * year runs April to March; its annual return is due on 31 December after.
 */
export function invoiceKeepUntil(invoiceDate: Date): BusinessDate {
  const year = invoiceDate.getUTCFullYear();
  const fyEndYear = invoiceDate.getUTCMonth() >= 3 ? year + 1 : year;
  return `${String(fyEndYear + 6)}-12-31` as BusinessDate;
}

function keysOf(subject: { email: string | null; phone: string | null }): MatchKeys {
  return { email: normaliseEmail(subject.email), phone: normalisePhone(subject.phone) };
}

function blockersOf(facts: ReservationFacts): PrivacyBlocker[] {
  const blockers: PrivacyBlocker[] = [];
  if (NOT_ENDED.has(facts.status)) blockers.push('STAY_NOT_ENDED');
  if (facts.folioOpenBalance !== null && facts.folioOpenBalance !== 0)
    blockers.push('FOLIO_UNSETTLED');
  if (facts.pendingChannelMessages > 0) blockers.push('CHANNEL_MESSAGE_PENDING');
  return blockers;
}

/** Everything that is the person's at one property, read in one transaction. */
interface Matches {
  profiles: { id: string; firstName: string; lastName: string; _count: { stays: number } }[];
  /** reservation id -> the person's guest-list rows on it */
  guestRows: Map<string, { id: string; ordinal: number }[]>;
  bookerOf: Set<string>;
  reservationIds: string[];
}

@Injectable()
export class PrivacyService {
  constructor(
    private readonly repository: PrivacyRepository,
    private readonly guests: GuestsRepository,
    private readonly clock: ClockService,
  ) {}

  async lookup(userId: string, hotelId: string, subject: PrivacySubject): Promise<PrivacyLookup> {
    const propertyId = await this.authorise(userId, hotelId, Permission.DATA_EXPORT);
    const keys = keysOf(subject);
    return this.repository.transaction(async (tx) => {
      const matches = await this.match(tx, propertyId, keys);
      const facts = await this.repository.facts(tx, propertyId, matches.reservationIds);
      const invoices = await this.repository.invoices(tx, propertyId, matches.reservationIds);
      return {
        reservations: facts.map((f) => this.describe(f, matches)),
        profiles: matches.profiles.map((p) => ({
          profileId: p.id,
          name: `${p.firstName} ${p.lastName}`.trim(),
          linkedStays: p._count.stays,
        })),
        retainedInvoices: this.retained(invoices, facts),
      };
    });
  }

  async export(userId: string, hotelId: string, subject: PrivacySubject): Promise<GuestDataExport> {
    const propertyId = await this.authorise(userId, hotelId, Permission.DATA_EXPORT);
    const keys = keysOf(subject);
    return this.repository.transaction(async (tx) => {
      const matches = await this.match(tx, propertyId, keys);
      const rowIds = [...matches.guestRows.values()].flat().map((row) => row.id);
      const [hotel, reservations, rows, profiles] = await Promise.all([
        this.repository.hotel(tx, propertyId),
        this.repository.exportReservations(tx, propertyId, matches.reservationIds),
        this.repository.exportGuestRows(tx, propertyId, rowIds),
        this.repository.exportProfiles(
          tx,
          propertyId,
          matches.profiles.map((p) => p.id),
        ),
      ]);
      if (hotel === null) throw new TenantScopeViolationError('Property');
      const generatedAt = this.clock.now();

      const copy: GuestDataExport = {
        generatedAt: generatedAt.toISOString(),
        hotel,
        requestedFor: { email: subject.email, phone: subject.phone },
        profiles: profiles.map((p) => ({
          firstName: p.firstName,
          lastName: p.lastName,
          email: p.email,
          phone: p.phone,
          countryCode: p.countryCode,
          preferences: p.preferences,
          createdAt: p.createdAt.toISOString(),
        })),
        stays: reservations.map((r) => ({
          bookingCode: r.confirmationCode,
          status: r.status,
          arrivalDate: iso(r.arrivalDate),
          departureDate: iso(r.departureDate),
          adults: r.adults,
          children: r.children,
          bookedVia: r.source,
          bookedAt: r.createdAt.toISOString(),
          totalAmountMinor: r.totalAmountMinor,
          currency: r.currency,
          guests: rows
            .filter((row) => row.reservationId === r.id)
            .map((row) => ({
              ordinal: row.ordinal,
              firstName: row.firstName,
              lastName: row.lastName,
              email: row.email,
              phone: row.phone,
              addressLine1: row.addressLine1,
              addressLine2: row.addressLine2,
              city: row.city,
              state: row.state,
              postalCode: row.postalCode,
              countryCode: row.countryCode,
              gender: row.gender,
              dateOfBirth: row.dateOfBirth === null ? null : iso(row.dateOfBirth),
              nationality: row.nationality,
              occupation: row.occupation,
              govtId: maskGovtId(row.govtIdNumber),
              specialRequest: row.specialRequest,
            })),
          charges: (r.folio?.lines ?? []).map((line) => ({
            date: iso(line.chargeDate),
            kind: line.kind,
            description: line.description,
            amountMinor: line.amountMinor,
            currency: line.currency,
          })),
          invoices: r.invoices.map((inv) => ({
            invoiceNumber: inv.number,
            issuedOn: iso(inv.invoiceDate),
          })),
        })),
        notes: [
          ...profiles.flatMap((p) => (p.notes === null ? [] : [p.notes])),
          // Notes on a booking are about its booker; a companion's are not theirs.
          ...reservations
            .filter((r) => matches.bookerOf.has(r.id))
            .flatMap((r) => r.internalNotes.map((note) => note.body)),
        ],
      };

      await this.repository.audit(
        tx,
        propertyId,
        userId,
        randomUUID(),
        'GUEST_DATA_EXPORTED',
        { stays: copy.stays.length, profiles: copy.profiles.length },
        null,
      );
      return copy;
    });
  }

  async erase(
    userId: string,
    hotelId: string,
    command: PrivacyEraseCommand,
  ): Promise<PrivacyEraseResult> {
    const propertyId = await this.authorise(userId, hotelId, Permission.GUEST_DATA_ERASE);
    const keys = keysOf(command);
    if (keys.email === null && keys.phone === null) {
      throw new GuestDataErasureBlockedError(
        'Give the email or phone the request was made with.',
        {},
      );
    }
    const chosen = [...new Set(command.reservationIds)];
    const chosenProfiles = [...new Set(command.profileIds)];
    try {
      return await this.repository.transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('lock_timeout', ${String(ROW_LOCK_TIMEOUT_MS)}, true)`;
        await this.repository.lockReservations(tx, propertyId, chosen);

        // Everything below is read under the locks; the lookup was advisory.
        const matches = await this.match(tx, propertyId, keys);
        const notTheirs = [
          ...chosen.filter((id) => !matches.reservationIds.includes(id)),
          ...chosenProfiles.filter((id) => !matches.profiles.some((p) => p.id === id)),
        ];
        if (notTheirs.length > 0) {
          throw new GuestDataErasureBlockedError(
            'Some of the chosen records do not belong to this person (or were already erased). Look them up again.',
            { notMatching: notTheirs },
          );
        }
        const facts = await this.repository.facts(tx, propertyId, chosen);
        const blocked = facts
          .map((f) => ({ bookingCode: f.confirmationCode, blockers: blockersOf(f) }))
          .filter((b) => b.blockers.length > 0);
        if (blocked.length > 0) {
          throw new GuestDataErasureBlockedError(
            'Some chosen bookings cannot be erased yet: a stay that has not ended, an unsettled folio, or an OTA message still waiting.',
            { blocked },
          );
        }

        const at = this.clock.now();
        const booked = chosen.filter((id) => matches.bookerOf.has(id));
        const rowIds = chosen.flatMap((id) =>
          (matches.guestRows.get(id) ?? []).map((row) => row.id),
        );
        const bookers = await this.repository.eraseBooker(tx, propertyId, booked, at);
        const guestRowsErased = await this.repository.eraseGuestRows(tx, propertyId, rowIds, at);
        const profilesDeleted = await this.repository.deleteProfiles(
          tx,
          propertyId,
          chosenProfiles,
        );
        const invoices = await this.repository.invoices(tx, propertyId, chosen);

        const result: PrivacyEraseResult = {
          reservationsErased: bookers.reservations,
          guestRowsErased,
          notesErased: bookers.notes,
          channelMessagesRedacted: bookers.messages,
          profilesDeleted,
          retainedInvoices: this.retained(invoices, facts),
        };
        await this.repository.audit(
          tx,
          propertyId,
          userId,
          randomUUID(),
          'GUEST_DATA_ERASED',
          {
            bookings: chosen.length,
            reservationsErased: result.reservationsErased,
            guestRowsErased,
            notesErased: result.notesErased,
            channelMessagesRedacted: result.channelMessagesRedacted,
            profilesDeleted,
            invoicesRetained: result.retainedInvoices.length,
          },
          command.reason,
        );
        return result;
      });
    } catch (error) {
      if (isLockTimeout(error)) throw new TransactionConflictError('guest data erasure');
      throw error;
    }
  }

  /* -------------------------------------------------------------------- */

  private async match(tx: Tx, propertyId: string, keys: MatchKeys): Promise<Matches> {
    const profiles = await this.repository.matchingProfiles(tx, propertyId, keys);
    const rows = await this.repository.matchingGuestRows(
      tx,
      propertyId,
      keys,
      profiles.map((p) => p.id),
    );
    const guestRows = new Map<string, { id: string; ordinal: number }[]>();
    for (const row of rows) {
      const list = guestRows.get(row.reservationId) ?? [];
      list.push({ id: row.id, ordinal: row.ordinal });
      guestRows.set(row.reservationId, list);
    }
    // The booker's own columns, or their row at position 1, which mirrors them.
    const bookerOf = new Set(
      await this.repository.matchingBookerReservations(tx, propertyId, keys),
    );
    for (const row of rows) if (row.ordinal === 1) bookerOf.add(row.reservationId);
    return {
      profiles,
      guestRows,
      bookerOf,
      reservationIds: [...new Set([...guestRows.keys(), ...bookerOf])],
    };
  }

  private describe(facts: ReservationFacts, matches: Matches): PrivacyMatchedReservation {
    return {
      reservationId: facts.id,
      bookingCode: facts.confirmationCode,
      status: facts.status as PrivacyMatchedReservation['status'],
      arrivalDate: iso(facts.arrivalDate),
      departureDate: iso(facts.departureDate),
      isBooker: matches.bookerOf.has(facts.id),
      guestOrdinals: (matches.guestRows.get(facts.id) ?? []).map((row) => row.ordinal),
      blockers: blockersOf(facts),
    };
  }

  private retained(
    invoices: { number: string; invoiceDate: Date; reservationId: string }[],
    facts: ReservationFacts[],
  ) {
    const code = new Map(facts.map((f) => [f.id, f.confirmationCode]));
    return invoices.map((inv) => ({
      invoiceNumber: inv.number,
      bookingCode: code.get(inv.reservationId) ?? '',
      issuedOn: iso(inv.invoiceDate),
      keepUntil: invoiceKeepUntil(inv.invoiceDate),
    }));
  }

  private async authorise(userId: string, hotelId: string, required: Permission): Promise<string> {
    const grants = await this.guests.grantsAt(
      grantedPropertyWhere({ userId, codeOrId: hotelId, operableOnly: false }),
    );
    const first = grants[0];
    if (first === undefined) throw new TenantScopeViolationError('Property');
    requirePermissionFromGrants(grants, required);
    return first.property.id;
  }
}

/** `XXXX-1234`, as every other screen shows it: this copy may be emailed. */
function maskGovtId(raw: string | null): string | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length <= 4) return 'XXXX';
  const groups = Math.max(1, Math.ceil((trimmed.length - 4) / 4));
  return `${Array.from({ length: groups }, () => 'XXXX').join('-')}-${trimmed.slice(-4)}`;
}
