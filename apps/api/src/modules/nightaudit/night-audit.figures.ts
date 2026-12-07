/**
 * The arithmetic the night audit and its dry run share (NA-04, NA-08), so a
 * dry run cannot predict one price or one figure and the run post another.
 */

import { Prisma } from '@repo/database';

type Tx = Prisma.TransactionClient;

const DAY_MS = 86_400_000;

/**
 * One night's room charge and tax: the `reservation_night` row written when
 * the stay was booked (F9), corrections included, never today's rate. A stay
 * booked before per-night pricing has none and takes the even split check-in
 * uses for its arrival night, so every night of such a stay is charged alike.
 */
export function nightCharge(
  stay: {
    arrivalDate: Date;
    departureDate: Date;
    totalAmountMinor: number;
    taxAmountMinor: number;
  },
  priced: { rateMinor: number; taxMinor: number } | null,
): { roomMinor: number; taxMinor: number } {
  const nights = Math.max(
    1,
    Math.round((stay.departureDate.getTime() - stay.arrivalDate.getTime()) / DAY_MS),
  );
  const nightTotalMinor = Math.round(stay.totalAmountMinor / nights);
  const taxMinor = priced?.taxMinor ?? Math.round(stay.taxAmountMinor / nights);
  const roomMinor = priced?.rateMinor ?? nightTotalMinor - taxMinor;
  return { roomMinor, taxMinor };
}

export type DayFigures = {
  roomsPhysical: number;
  roomsBlocked: number;
  roomsAvailable: number;
  roomsSold: number;
  occupancyBp: number;
  currency: string;
  roomRevenueMinor: number;
  adrMinor: number;
  revparMinor: number;
  serviceRevenueMinor: number;
  taxMinor: number;
  paymentsMinor: number;
  refundsMinor: number;
};

/** The raw counts and sums a snapshot is computed from. */
export interface DayTotals {
  physical: number;
  blocked: number;
  sold: number;
  roomRevenueMinor: number;
  serviceRevenueMinor: number;
  taxMinor: number;
  paymentsMinor: number;
  refundsMinor: number;
  currency: string;
}

/**
 * Rooms from `inventory_day` for the date; money from the ledger lines
 * charged to it. Room revenue is room charges plus the net of corrections to
 * them, the same rule as the master report.
 */
export async function readDayTotals(tx: Tx, propertyId: string, date: Date): Promise<DayTotals> {
  const rooms = await tx.$queryRaw<{ physical: bigint; blocked: bigint; sold: bigint }[]>`
    SELECT COALESCE(SUM("physical"), 0) AS physical,
           COALESCE(SUM("blocked"), 0)  AS blocked,
           COALESCE(SUM("sold"), 0)     AS sold
      FROM "inventory_day"
     WHERE "propertyId" = ${propertyId}::uuid AND "stayDate" = ${date}::date`;
  const money = await tx.$queryRaw<
    { room: bigint; service: bigint; tax: bigint; payments: bigint; refunds: bigint }[]
  >`
    SELECT
      COALESCE(SUM(CASE WHEN l."kind" = 'ROOM_CHARGE'
                          OR (l."kind" = 'ADJUSTMENT' AND NOT l."isTaxAdjustment" AND p."kind" = 'ROOM_CHARGE')
                        THEN l."amountMinor" ELSE 0 END), 0) AS room,
      COALESCE(SUM(CASE WHEN l."kind" = 'SERVICE_CHARGE'
                          OR (l."kind" = 'ADJUSTMENT' AND NOT l."isTaxAdjustment" AND p."kind" = 'SERVICE_CHARGE')
                        THEN l."amountMinor" ELSE 0 END), 0) AS service,
      COALESCE(SUM(CASE WHEN l."kind" = 'TAX' OR l."isTaxAdjustment"
                        THEN l."amountMinor" ELSE 0 END), 0) AS tax,
      -- Money received only: a transfer to the company account (GP-07)
      -- settles the folio but receives nothing.
      COALESCE(SUM(CASE WHEN l."kind" = 'PAYMENT'
                         AND l."paymentMethod" IS DISTINCT FROM 'CITY_LEDGER'
                        THEN -l."amountMinor" ELSE 0 END), 0) AS payments,
      COALESCE(SUM(CASE WHEN l."kind" = 'REFUND' THEN l."amountMinor" ELSE 0 END), 0) AS refunds
      FROM "folio_line" l
      LEFT JOIN "folio_line" p ON p."id" = l."derivedFromLineId" AND p."propertyId" = ${propertyId}::uuid
     WHERE l."propertyId" = ${propertyId}::uuid AND l."chargeDate" = ${date}::date`;
  const property = await tx.property.findFirst({
    where: { id: propertyId },
    select: { currency: true },
  });

  // Postgres SUM returns bigint; every figure is a room count or minor units
  // well inside the safe-integer range, so the narrowing is lossless.
  return {
    physical: Number(rooms[0]?.physical ?? 0),
    blocked: Number(rooms[0]?.blocked ?? 0),
    sold: Number(rooms[0]?.sold ?? 0),
    roomRevenueMinor: Number(money[0]?.room ?? 0),
    serviceRevenueMinor: Number(money[0]?.service ?? 0),
    taxMinor: Number(money[0]?.tax ?? 0),
    paymentsMinor: Number(money[0]?.payments ?? 0),
    refundsMinor: Number(money[0]?.refunds ?? 0),
    currency: property?.currency ?? 'INR',
  };
}

/** The snapshot's figures from the day's totals. Integer ratios, rounded once. */
export function dayFigures(totals: DayTotals): DayFigures {
  const available = Math.max(0, totals.physical - totals.blocked);
  const sold = totals.sold;
  const roomRevenue = totals.roomRevenueMinor;
  return {
    roomsPhysical: totals.physical,
    roomsBlocked: totals.blocked,
    roomsAvailable: available,
    roomsSold: sold,
    // Basis points and per-room minor units.
    occupancyBp: available === 0 ? 0 : Math.round((sold * 10_000) / available),
    currency: totals.currency,
    roomRevenueMinor: roomRevenue,
    adrMinor: sold === 0 ? 0 : Math.round(roomRevenue / sold),
    revparMinor: available === 0 ? 0 : Math.round(roomRevenue / available),
    serviceRevenueMinor: totals.serviceRevenueMinor,
    taxMinor: totals.taxMinor,
    paymentsMinor: totals.paymentsMinor,
    refundsMinor: totals.refundsMinor,
  };
}
