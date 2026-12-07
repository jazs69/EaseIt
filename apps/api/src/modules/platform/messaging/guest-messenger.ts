/**
 * Messages to a guest's phone (NO-06): WhatsApp or SMS.
 *
 * ===========================================================================
 * One interface, two providers, chosen by GUEST_MESSAGING_PROVIDER:
 *
 *   whatsapp  Meta's WhatsApp Cloud API, sending an approved template
 *             (whatsapp-cloud.messenger.ts)
 *   msg91     MSG91's Flow API, sending a DLT-registered SMS template
 *             (msg91.messenger.ts); Indian SMS must use a registered template
 *   none      (default) nothing is sent; the outbox row completes as a no-op
 *
 * Both send a TEMPLATE, never free text: WhatsApp allows free text only
 * inside a 24-hour window the guest opened, and Indian SMS only on a template
 * registered on DLT. So the wording lives with the provider, and EaseIt fills
 * in five values, always in this order:
 *
 *   1 guest name   2 hotel name   3 booking code   4 arrival   5 departure
 *
 * An adapter maps only; the rules (consent, status, once per booking) are
 * the handler's. Errors are classified for the outbox: a refusal the provider
 * will repeat (a bad number, an unapproved template, bad credentials) is
 * permanent; a timeout, 429 or 5xx is retried with backoff. A phone number is
 * never logged or put in an error message (section 5).
 * ===========================================================================
 */

export const GUEST_MESSENGER = Symbol('GUEST_MESSENGER');

export type MessagingChannel = 'whatsapp' | 'sms';

export interface BookingConfirmationMessage {
  /** Country code and number, digits only (E.164 without the +). */
  to: string;
  guestName: string;
  propertyName: string;
  bookingCode: string;
  /** "28 Nov 2026" style, already formatted for the guest. */
  arrival: string;
  departure: string;
}

export interface GuestMessenger {
  /** Null: no provider is configured, and nothing is sent. */
  readonly channel: MessagingChannel | null;
  sendBookingConfirmation(
    message: BookingConfirmationMessage,
  ): Promise<{ providerMessageId: string }>;
}

/** The provider will refuse this again: do not retry. */
export class MessagingPermanentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MessagingPermanentError';
  }
}

/** Worth trying again later (timeout, 429, 5xx, network). */
export class MessagingRetryableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MessagingRetryableError';
  }
}

export const DISABLED_MESSENGER: GuestMessenger = {
  channel: null,
  sendBookingConfirmation: () =>
    Promise.reject(new MessagingPermanentError('No guest messaging provider is configured.')),
};

/**
 * A phone as typed into a booking, as the digits a provider wants: country
 * code then number. A number written with + or 00 keeps its own country
 * code; a ten-digit number, or eleven starting with a trunk 0, gets
 * `defaultCountryCode` (the hotel's country). Anything else is null rather
 * than a guess: a message to the wrong person is worse than none.
 */
export function toMsisdn(phone: string | null, defaultCountryCode: string): string | null {
  if (phone === null) return null;
  const trimmed = phone.trim();
  const international = trimmed.startsWith('+') || trimmed.startsWith('00');
  let digits = trimmed.replace(/\D/g, '');
  if (trimmed.startsWith('00')) digits = digits.slice(2);
  if (international) return digits.length >= 8 && digits.length <= 15 ? digits : null;
  if (digits.length === 10) return `${defaultCountryCode}${digits}`;
  if (digits.length === 11 && digits.startsWith('0'))
    return `${defaultCountryCode}${digits.slice(1)}`;
  if (digits.length === defaultCountryCode.length + 10 && digits.startsWith(defaultCountryCode))
    return digits;
  return null;
}

/** 4xx other than 429 is the provider's final answer; the rest may pass. */
export function classifyHttpFailure(provider: string, status: number, code: string | null): Error {
  const detail = `${provider} refused the message (HTTP ${String(status)}${code === null ? '' : `, ${code}`})`;
  if (status >= 400 && status < 500 && status !== 408 && status !== 429)
    return new MessagingPermanentError(detail);
  return new MessagingRetryableError(detail);
}
