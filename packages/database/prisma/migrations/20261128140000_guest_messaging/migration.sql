-- NO-06: booking confirmations by WhatsApp or SMS.
--
-- 1. `reservation.messagingConsentAt`: when the booker agreed to receive
--    booking messages on their phone. NULL for every existing row: nobody has
--    agreed yet, so nothing is sent to an existing booking.
-- 2. One outbox event type, RESERVATION_CONFIRMATION_MESSAGE.
--
-- Additive: one nullable column, one enum value. No existing row changes.

ALTER TABLE "reservation" ADD COLUMN "messagingConsentAt" TIMESTAMPTZ(6);

-- AlterEnum
ALTER TYPE "OutboxEventType" ADD VALUE 'RESERVATION_CONFIRMATION_MESSAGE';
