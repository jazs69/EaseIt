/**
 * Which physical rooms are free for a whole stay: the one rule both the
 * booking engine's automatic assignment and its availability search use, so
 * a category is never shown to a guest that the booking would then refuse.
 *
 * ===========================================================================
 * A room is free for [arrival, departure) when:
 *   - it belongs to the property and the category, and is not retired;
 *   - it is not OUT_OF_ORDER (not physical stock at all) or OUT_OF_SERVICE
 *     (sellable on paper, but check-in refuses it, so assigning it would
 *     promise the guest a room the desk then cannot give them);
 *   - no live stay holds it on any of those nights (half-open overlap, the
 *     same '[)' rule as `reservation_room_no_overlap`);
 *   - no ACTIVE specific-room block covers any of those nights
 *     (`room_block.throughDate` is exclusive, like a departure date).
 *
 * This is a read. What makes an assignment safe is the exclusion constraint
 * on `reservation_room`: a read can be beaten by a concurrent writer, the
 * constraint cannot (section 3.1).
 * ===========================================================================
 */

import { Prisma } from '@repo/database';
import { ReservationStatus } from '@repo/types';

const NOT_HOLDING = [ReservationStatus.CANCELLED, ReservationStatus.NO_SHOW];

function utcMidnight(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

export function freeRoomWhere(input: {
  propertyId: string;
  roomTypeId?: string;
  arrivalDate: string;
  departureDate: string;
}): Prisma.RoomWhereInput {
  const arrival = utcMidnight(input.arrivalDate);
  const departure = utcMidnight(input.departureDate);
  return {
    propertyId: input.propertyId,
    ...(input.roomTypeId === undefined ? {} : { roomTypeId: input.roomTypeId }),
    retiredAt: null,
    status: { notIn: ['OUT_OF_ORDER', 'OUT_OF_SERVICE'] },
    reservationRooms: {
      none: {
        propertyId: input.propertyId,
        status: { notIn: NOT_HOLDING },
        arrivalDate: { lt: departure },
        departureDate: { gt: arrival },
      },
    },
    roomBlocks: {
      none: {
        propertyId: input.propertyId,
        status: 'ACTIVE',
        fromDate: { lt: departure },
        throughDate: { gt: arrival },
      },
    },
  };
}

/** Room numbers in the order people read them: 101, 102, 110, not 101, 110, 102. */
export function byRoomNumber(a: { number: string }, b: { number: string }): number {
  return a.number.localeCompare(b.number, 'en', { numeric: true, sensitivity: 'base' });
}
