/**
 * Persistence for guest data requests (SE-05).
 *
 * Every query names `propertyId` itself, on top of the tenancy extension and
 * row-level security (CLAUDE.md section 3.2), and raw SQL states it on every
 * table it reads. Matching uses the same normalisation as guest profiles:
 * lower-cased trimmed email; the last ten digits of a phone with at least
 * seven. The service owns every rule.
 */

import { Injectable } from '@nestjs/common';
import { Prisma } from '@repo/database';

import { PrismaService } from '../../prisma/prisma.service.js';

type Db = Prisma.TransactionClient;

export interface MatchKeys {
  email: string | null;
  phone: string | null;
}

export interface MatchedGuestRow {
  id: string;
  reservationId: string;
  ordinal: number;
}

export interface ReservationFacts {
  id: string;
  confirmationCode: string;
  status: string;
  arrivalDate: Date;
  departureDate: Date;
  folioOpenBalance: number | null;
  pendingChannelMessages: number;
}

/** The SQL twin of `normalisePhone`: digits only, the last ten, at least seven. */
const phoneMatches = (column: Prisma.Sql, phone: string | null) => Prisma.sql`(
  ${phone}::text IS NOT NULL
  AND length(regexp_replace(coalesce(${column}, ''), '\\D', '', 'g')) >= 7
  AND right(regexp_replace(${column}, '\\D', '', 'g'), 10) = ${phone}::text)`;

const emailMatches = (column: Prisma.Sql, email: string | null) =>
  Prisma.sql`(${email}::text IS NOT NULL AND lower(btrim(${column})) = ${email}::text)`;

@Injectable()
export class PrivacyRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Every request runs in one transaction: a lookup is one consistent read. */
  transaction<T>(work: (tx: Db) => Promise<T>): Promise<T> {
    return this.prisma.client.$transaction(work, {
      timeout: 30_000,
      isolationLevel: 'ReadCommitted',
    });
  }

  matchingProfiles(db: Db, propertyId: string, keys: MatchKeys) {
    const or: Prisma.GuestProfileWhereInput[] = [];
    if (keys.email !== null) or.push({ emailNormalized: keys.email });
    if (keys.phone !== null) or.push({ phoneNormalized: keys.phone });
    if (or.length === 0) return Promise.resolve([]);
    return db.guestProfile.findMany({
      where: { propertyId, OR: or },
      select: { id: true, firstName: true, lastName: true, _count: { select: { stays: true } } },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });
  }

  /** Guest-list rows that are the person's: by contact, or linked to one of their profiles. */
  async matchingGuestRows(
    db: Db,
    propertyId: string,
    keys: MatchKeys,
    profileIds: readonly string[],
  ): Promise<MatchedGuestRow[]> {
    const g = Prisma.sql`g`;
    return db.$queryRaw<MatchedGuestRow[]>`
      SELECT g."id"::text AS id, g."reservationId"::text AS "reservationId", g."ordinal"
        FROM "reservation_guest" g
       WHERE g."propertyId" = ${propertyId}::uuid
         AND g."personalDataErasedAt" IS NULL
         AND (${emailMatches(Prisma.sql`${g}."email"`, keys.email)}
              OR ${phoneMatches(Prisma.sql`${g}."phone"`, keys.phone)}
              OR g."guestProfileId" = ANY(${[...profileIds]}::uuid[]))
       ORDER BY g."reservationId", g."ordinal"
       LIMIT 2000`;
  }

  /** Bookings whose booker columns are the person's. */
  async matchingBookerReservations(db: Db, propertyId: string, keys: MatchKeys): Promise<string[]> {
    const rows = await db.$queryRaw<{ id: string }[]>`
      SELECT r."id"::text AS id
        FROM "reservation" r
       WHERE r."propertyId" = ${propertyId}::uuid
         AND r."personalDataErasedAt" IS NULL
         AND (${emailMatches(Prisma.sql`r."guestEmail"`, keys.email)}
              OR ${phoneMatches(Prisma.sql`r."guestPhone"`, keys.phone)})
       LIMIT 1000`;
    return rows.map((row) => row.id);
  }

  /** What decides whether each booking can be erased, read in one go. */
  async facts(db: Db, propertyId: string, ids: readonly string[]): Promise<ReservationFacts[]> {
    if (ids.length === 0) return [];
    const rows = await db.$queryRaw<
      {
        id: string;
        confirmationCode: string;
        status: string;
        arrivalDate: Date;
        departureDate: Date;
        folioOpenBalance: bigint | null;
        pendingChannelMessages: bigint;
      }[]
    >`
      SELECT r."id"::text AS id, r."confirmationCode", r."status"::text AS status,
             r."arrivalDate", r."departureDate",
             (SELECT COALESCE(SUM(l."amountMinor"), 0)
                FROM "folio" f
                LEFT JOIN "folio_line" l ON l."folioId" = f."id" AND l."propertyId" = ${propertyId}::uuid
               WHERE f."reservationId" = r."id" AND f."propertyId" = ${propertyId}::uuid
                 AND f."status" = 'OPEN') AS "folioOpenBalance",
             (SELECT count(*)
                FROM "channel_reservation" cr
                JOIN "channel_inbound_message" m
                  ON m."connectionId" = cr."connectionId"
                 AND m."externalBookingId" = cr."externalBookingId"
                 AND m."propertyId" = ${propertyId}::uuid
               WHERE cr."reservationId" = r."id" AND cr."propertyId" = ${propertyId}::uuid
                 AND m."status" IN ('RECEIVED', 'NEEDS_ATTENTION')) AS "pendingChannelMessages"
        FROM "reservation" r
       WHERE r."propertyId" = ${propertyId}::uuid AND r."id" = ANY(${[...ids]}::uuid[])
       ORDER BY r."arrivalDate" DESC, r."id"`;
    // SUM and count return bigint; minor units and counts here are far inside
    // the safe-integer range.
    return rows.map((row) => ({
      ...row,
      folioOpenBalance: row.folioOpenBalance === null ? null : Number(row.folioOpenBalance),
      pendingChannelMessages: Number(row.pendingChannelMessages),
    }));
  }

  invoices(db: Db, propertyId: string, reservationIds: readonly string[]) {
    if (reservationIds.length === 0) return Promise.resolve([]);
    return db.invoice.findMany({
      where: { propertyId, reservationId: { in: [...reservationIds] } },
      select: { number: true, invoiceDate: true, reservationId: true },
      orderBy: { invoiceDate: 'asc' },
    });
  }

  /** Reservation rows first, in id order, scoped by property (section 3.1.1). */
  async lockReservations(db: Db, propertyId: string, ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await db.$queryRaw`
      SELECT 1 FROM "reservation"
       WHERE "propertyId" = ${propertyId}::uuid AND "id" = ANY(${[...ids]}::uuid[])
       ORDER BY "id" FOR UPDATE`;
  }

  /* -- The copy for the person -------------------------------------------- */

  exportReservations(db: Db, propertyId: string, ids: readonly string[]) {
    return db.reservation.findMany({
      where: { propertyId, id: { in: [...ids] } },
      select: {
        id: true,
        confirmationCode: true,
        status: true,
        arrivalDate: true,
        departureDate: true,
        adults: true,
        children: true,
        source: true,
        createdAt: true,
        totalAmountMinor: true,
        currency: true,
        folio: {
          select: {
            lines: {
              select: {
                chargeDate: true,
                kind: true,
                description: true,
                amountMinor: true,
                currency: true,
              },
              orderBy: { createdAt: 'asc' },
            },
          },
        },
        invoices: { select: { number: true, invoiceDate: true }, orderBy: { invoiceDate: 'asc' } },
        internalNotes: { select: { body: true }, orderBy: { createdAt: 'asc' } },
      },
      orderBy: { arrivalDate: 'asc' },
    });
  }

  exportGuestRows(db: Db, propertyId: string, ids: readonly string[]) {
    return db.reservationGuest.findMany({
      where: { propertyId, id: { in: [...ids] } },
      select: {
        reservationId: true,
        ordinal: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        addressLine1: true,
        addressLine2: true,
        city: true,
        state: true,
        postalCode: true,
        countryCode: true,
        gender: true,
        dateOfBirth: true,
        nationality: true,
        occupation: true,
        govtIdNumber: true,
        specialRequest: true,
      },
      orderBy: [{ reservationId: 'asc' }, { ordinal: 'asc' }],
    });
  }

  exportProfiles(db: Db, propertyId: string, ids: readonly string[]) {
    return db.guestProfile.findMany({
      where: { propertyId, id: { in: [...ids] } },
      select: {
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        countryCode: true,
        preferences: true,
        notes: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  hotel(db: Db, propertyId: string) {
    return db.property.findFirst({
      where: { id: propertyId },
      select: { name: true, email: true, phone: true },
    });
  }

  /* -- Erasure ------------------------------------------------------------ */

  async eraseBooker(db: Db, propertyId: string, reservationIds: readonly string[], at: Date) {
    if (reservationIds.length === 0) return { reservations: 0, notes: 0, messages: 0 };
    const ids = [...reservationIds];
    const reservations = await db.reservation.updateMany({
      where: { propertyId, id: { in: ids }, personalDataErasedAt: null },
      data: {
        guestFirstName: ERASED_FIRST_NAME,
        guestLastName: ERASED_LAST_NAME,
        guestEmail: null,
        guestPhone: null,
        govtIdNumber: null,
        govtIdType: null,
        notes: null,
        personalDataErasedAt: at,
      },
    });
    // Staff notes on the booking are about the guest; the author stays.
    const notes = await db.reservationNote.updateMany({
      where: { propertyId, reservationId: { in: ids } },
      data: { body: ERASED_NOTE },
    });
    // The OTA's raw message carries the guest's name and contact. Only
    // processed ones reach here: a pending one blocks the erasure.
    const messages = await db.$executeRaw`
      UPDATE "channel_inbound_message" m
         SET "rawPayload" = jsonb_build_object('erased', true, 'erasedAt', ${at.toISOString()}::text),
             "updatedAt" = now()
        FROM "channel_reservation" cr
       WHERE cr."reservationId" = ANY(${ids}::uuid[]) AND cr."propertyId" = ${propertyId}::uuid
         AND m."propertyId" = ${propertyId}::uuid
         AND m."connectionId" = cr."connectionId"
         AND m."externalBookingId" = cr."externalBookingId"
         AND NOT (m."rawPayload" ? 'erased')`;
    return { reservations: reservations.count, notes: notes.count, messages };
  }

  async eraseGuestRows(
    db: Db,
    propertyId: string,
    ids: readonly string[],
    at: Date,
  ): Promise<number> {
    if (ids.length === 0) return 0;
    const result = await db.reservationGuest.updateMany({
      where: { propertyId, id: { in: [...ids] }, personalDataErasedAt: null },
      data: {
        firstName: ERASED_FIRST_NAME,
        lastName: ERASED_LAST_NAME,
        email: null,
        phone: null,
        addressLine1: null,
        addressLine2: null,
        city: null,
        state: null,
        postalCode: null,
        countryCode: null,
        gender: null,
        dateOfBirth: null,
        nationality: null,
        occupation: null,
        govtIdType: null,
        govtIdNumber: null,
        specialRequest: null,
        guestProfileId: null,
        personalDataErasedAt: at,
      },
    });
    return result.count;
  }

  async deleteProfiles(db: Db, propertyId: string, ids: readonly string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const result = await db.guestProfile.deleteMany({
      where: { propertyId, id: { in: [...ids] } },
    });
    return result.count;
  }

  /**
   * Counts only, never the email or phone asked about (section 5). The
   * entity is a per-request id, so each request is one findable row.
   */
  audit(
    db: Db,
    propertyId: string,
    actorUserId: string,
    requestId: string,
    event: string,
    after: Prisma.InputJsonValue,
    reason: string | null,
  ) {
    return db.auditLog.create({
      data: {
        propertyId,
        actorUserId,
        event,
        entityType: 'guest_data_request',
        entityId: requestId,
        before: Prisma.JsonNull,
        after,
        reason,
      },
    });
  }
}

/** What an erased person's name becomes: plainly not a guest's name. */
export const ERASED_FIRST_NAME = 'Erased';
export const ERASED_LAST_NAME = 'guest';
export const ERASED_NOTE = '[Erased at the guest’s request]';
