/**
 * Sends the booking confirmation by WhatsApp or SMS (NO-06), from the worker.
 *
 * ===========================================================================
 * The email's twin (booking-confirmation.handler.ts), with the same shape:
 *
 * - **Enqueued once, in the booking's own transaction**, beside the email,
 *   only when the booker gave a phone and agreed to messages
 *   (`messagingConsentAt`), with a `UNIQUE_FOREVER` key per reservation.
 * - **Read at send time.** The payload is the id. A booking cancelled or
 *   marked no-show first is not confirmed; consent or a phone removed since
 *   (an erasure, an edit) means nothing is sent; no provider configured is a
 *   completed no-op. None of these is a failure.
 * - **Sent once, as far as the provider allows.** An audit row records the
 *   provider's message id after it accepts, and a retried delivery that finds
 *   it does not send again. The window left is a crash between the provider
 *   accepting and that row committing.
 * - A refusal the provider will repeat (bad number, unapproved template,
 *   credentials) is permanent and ends DEAD with an alert; a timeout, 429 or
 *   5xx is retried by the outbox with backoff.
 *
 * The phone number is never logged or audited (section 5).
 * ===========================================================================
 */

import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@repo/database';
import {
  reservationConfirmationPayloadSchema,
  ReservationStatus,
  type OutboxEventType,
} from '@repo/types';

import { PrismaService } from '../../prisma/prisma.service.js';
import {
  GUEST_MESSENGER,
  MessagingPermanentError,
  toMsisdn,
  type GuestMessenger,
} from '../platform/messaging/guest-messenger.js';
import {
  OutboxHandlerRegistry,
  OutboxPermanentError,
  type OutboxHandler,
  type OutboxHandlerContext,
} from '../platform/outbox/outbox-handler.registry.js';

export const CONFIRMATION_MESSAGE_SENT_EVENT = 'RESERVATION_CONFIRMATION_MESSAGE_SENT';

const NOT_CONFIRMABLE: ReadonlySet<string> = new Set([
  ReservationStatus.CANCELLED,
  ReservationStatus.NO_SHOW,
]);

export type MessageOutcome =
  'SENT' | 'ALREADY_SENT' | 'NOT_CONFIRMABLE' | 'NO_CONSENT' | 'NO_PHONE' | 'NOT_CONFIGURED';

/** "28 Nov 2026": unambiguous in every locale a guest might read it in. */
function guestDate(date: Date): string {
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

@Injectable()
export class BookingConfirmationMessageHandler implements OutboxHandler {
  readonly eventType: OutboxEventType = 'RESERVATION_CONFIRMATION_MESSAGE';
  private readonly logger = new Logger(BookingConfirmationMessageHandler.name);
  private readonly countryCode: string;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(GUEST_MESSENGER) private readonly messenger: GuestMessenger,
    config: ConfigService,
  ) {
    this.countryCode = config.get<string>('GUEST_MESSAGING_DEFAULT_COUNTRY_CODE') ?? '91';
  }

  async handle(context: OutboxHandlerContext): Promise<void> {
    const outcome = await this.deliver(context);
    // Ids only: no name or number in the log (section 5).
    this.logger.log(
      `Confirmation message for reservation ${this.reservationIdOf(context)}: ${outcome}`,
    );
  }

  async deliver(context: OutboxHandlerContext): Promise<MessageOutcome> {
    const parsed = reservationConfirmationPayloadSchema.safeParse(context.payload);
    if (!parsed.success)
      throw new OutboxPermanentError('Malformed RESERVATION_CONFIRMATION_MESSAGE payload.');
    const { reservationId } = parsed.data;

    const stay = await this.prisma.client.reservation.findFirst({
      where: { id: reservationId, propertyId: context.propertyId },
      select: {
        confirmationCode: true,
        status: true,
        guestFirstName: true,
        guestLastName: true,
        guestPhone: true,
        messagingConsentAt: true,
        arrivalDate: true,
        departureDate: true,
        property: { select: { name: true } },
      },
    });
    if (stay === null) throw new OutboxPermanentError('No such reservation for this property.');

    const alreadySent = await this.prisma.client.auditLog.count({
      where: {
        propertyId: context.propertyId,
        entityId: reservationId,
        event: CONFIRMATION_MESSAGE_SENT_EVENT,
      },
    });
    if (alreadySent > 0) return 'ALREADY_SENT';
    if (NOT_CONFIRMABLE.has(stay.status)) return 'NOT_CONFIRMABLE';
    if (stay.messagingConsentAt === null) return 'NO_CONSENT';
    if (this.messenger.channel === null) return 'NOT_CONFIGURED';
    const to = toMsisdn(stay.guestPhone, this.countryCode);
    if (to === null) return 'NO_PHONE';

    let providerMessageId: string;
    try {
      ({ providerMessageId } = await this.messenger.sendBookingConfirmation({
        to,
        guestName: `${stay.guestFirstName} ${stay.guestLastName}`.trim(),
        propertyName: stay.property.name,
        bookingCode: stay.confirmationCode,
        arrival: guestDate(stay.arrivalDate),
        departure: guestDate(stay.departureDate),
      }));
    } catch (error) {
      if (error instanceof MessagingPermanentError) throw new OutboxPermanentError(error.message);
      throw error;
    }

    await this.prisma.client.auditLog.create({
      data: {
        propertyId: context.propertyId,
        actorUserId: null,
        event: CONFIRMATION_MESSAGE_SENT_EVENT,
        entityType: 'reservation',
        entityId: reservationId,
        before: Prisma.JsonNull,
        // The channel and the provider's id, never the number (section 5).
        after: {
          channel: this.messenger.channel,
          providerMessageId,
          outboxEventId: context.outboxEventId,
          attempt: context.attempt,
        },
        reason: null,
      },
    });
    return 'SENT';
  }

  private reservationIdOf(context: OutboxHandlerContext): string {
    const parsed = reservationConfirmationPayloadSchema.safeParse(context.payload);
    return parsed.success ? parsed.data.reservationId : 'unknown';
  }
}

/** Registers the handler once per process, before the worker drains. */
@Injectable()
export class BookingConfirmationMessageRegistrar implements OnModuleInit {
  constructor(
    private readonly registry: OutboxHandlerRegistry,
    private readonly handler: BookingConfirmationMessageHandler,
  ) {}

  onModuleInit(): void {
    this.registry.register(this.handler);
  }
}
