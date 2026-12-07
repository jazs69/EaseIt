/**
 * Guest data requests (SE-05): find everything held about a person, give
 * them a copy, and erase it where the law lets the hotel.
 *
 * ===========================================================================
 * A person is identified the way they write in: by email and/or phone,
 * matched with the same normalisation guest profiles use. A request never
 * carries them in a URL (they are POST bodies), and they are never written to
 * the audit log -- only counts are.
 *
 * Erasure is two-step on purpose. A lookup lists every booking and profile
 * that matches, each with any reason it cannot be erased yet; staff choose
 * which to erase (a family shares a phone, so a match is not proof), and the
 * server re-checks every chosen id against the person before touching it.
 * ===========================================================================
 */

import { z } from 'zod';

import { businessDateSchema, reservationStatusSchema } from '../domain.js';
import { normaliseEmail, normalisePhone } from './guest-profile.dto.js';

const contact = {
  email: z.string().trim().max(254).nullable().default(null),
  phone: z.string().trim().max(32).nullable().default(null),
};

/** Who the request is about. At least one usable email or phone. */
export const privacySubjectSchema = z
  .object(contact)
  .refine((s) => normaliseEmail(s.email) !== null || normalisePhone(s.phone) !== null, {
    message: 'Give an email address or a phone number (at least seven digits).',
    path: ['email'],
  });
export type PrivacySubject = z.infer<typeof privacySubjectSchema>;

/** Why a matched booking cannot be erased yet. */
export const privacyBlockerSchema = z.enum([
  /** Upcoming or in house: an open contract with the guest. */
  'STAY_NOT_ENDED',
  /** The folio is open and does not balance: money is still owed either way. */
  'FOLIO_UNSETTLED',
  /** An OTA message about it has not been processed yet. */
  'CHANNEL_MESSAGE_PENDING',
]);
export type PrivacyBlocker = z.infer<typeof privacyBlockerSchema>;

export const privacyMatchedReservationSchema = z.object({
  reservationId: z.uuid(),
  bookingCode: z.string(),
  status: reservationStatusSchema,
  arrivalDate: businessDateSchema,
  departureDate: businessDateSchema,
  /** The person booked it (the reservation's own guest columns are theirs). */
  isBooker: z.boolean(),
  /** Their rows on the booking's guest list, by position (1 is the booker). */
  guestOrdinals: z.array(z.number().int().positive()),
  blockers: z.array(privacyBlockerSchema),
});
export type PrivacyMatchedReservation = z.infer<typeof privacyMatchedReservationSchema>;

export const privacyMatchedProfileSchema = z.object({
  profileId: z.uuid(),
  name: z.string(),
  linkedStays: z.number().int().nonnegative(),
});

/** Kept after erasure because a law requires it; listed so staff can say so. */
export const privacyRetainedInvoiceSchema = z.object({
  invoiceNumber: z.string(),
  bookingCode: z.string(),
  issuedOn: businessDateSchema,
  /**
   * The earliest date it may be destroyed: 72 months after the due date of
   * the annual GST return for its financial year (CGST Act s.36, read with
   * s.44). An estimate for the hotel's accountant to confirm.
   */
  keepUntil: businessDateSchema,
});

export const privacyLookupSchema = z.object({
  reservations: z.array(privacyMatchedReservationSchema),
  profiles: z.array(privacyMatchedProfileSchema),
  retainedInvoices: z.array(privacyRetainedInvoiceSchema),
});
export type PrivacyLookup = z.infer<typeof privacyLookupSchema>;

export const privacyEraseSchema = z.object({
  ...contact,
  /** The bookings chosen from the lookup. Each must still match the person. */
  reservationIds: z.array(z.uuid()).max(500).default([]),
  profileIds: z.array(z.uuid()).max(50).default([]),
  /** The basis for the erasure (the request's date and channel). Stored in the audit log. */
  reason: z.string().trim().min(10).max(500),
});
export type PrivacyEraseCommand = z.infer<typeof privacyEraseSchema>;

export const privacyEraseResultSchema = z.object({
  reservationsErased: z.number().int().nonnegative(),
  guestRowsErased: z.number().int().nonnegative(),
  notesErased: z.number().int().nonnegative(),
  channelMessagesRedacted: z.number().int().nonnegative(),
  profilesDeleted: z.number().int().nonnegative(),
  retainedInvoices: z.array(privacyRetainedInvoiceSchema),
});
export type PrivacyEraseResult = z.infer<typeof privacyEraseResultSchema>;

/* -------------------------------------------------------------------------- */
/*  The copy given to the person (right of access)                            */
/* -------------------------------------------------------------------------- */

const exportedGuestSchema = z.object({
  ordinal: z.number().int(),
  firstName: z.string(),
  lastName: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  addressLine1: z.string().nullable(),
  addressLine2: z.string().nullable(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  postalCode: z.string().nullable(),
  countryCode: z.string().nullable(),
  gender: z.string().nullable(),
  dateOfBirth: businessDateSchema.nullable(),
  nationality: z.string().nullable(),
  occupation: z.string().nullable(),
  /** Masked like everywhere else: the person is not authenticated here. */
  govtId: z.string().nullable(),
  specialRequest: z.string().nullable(),
});

export const guestDataExportSchema = z.object({
  generatedAt: z.iso.datetime(),
  hotel: z.object({ name: z.string(), email: z.string().nullable(), phone: z.string().nullable() }),
  requestedFor: z.object({ email: z.string().nullable(), phone: z.string().nullable() }),
  profiles: z.array(
    z.object({
      firstName: z.string(),
      lastName: z.string(),
      email: z.string().nullable(),
      phone: z.string().nullable(),
      countryCode: z.string().nullable(),
      preferences: z.string().nullable(),
      createdAt: z.iso.datetime(),
    }),
  ),
  stays: z.array(
    z.object({
      bookingCode: z.string(),
      status: reservationStatusSchema,
      arrivalDate: businessDateSchema,
      departureDate: businessDateSchema,
      adults: z.number().int(),
      children: z.number().int(),
      bookedVia: z.string(),
      bookedAt: z.iso.datetime(),
      totalAmountMinor: z.number().int(),
      currency: z.string(),
      /** Only the person's own rows from the guest list. */
      guests: z.array(exportedGuestSchema),
      charges: z.array(
        z.object({
          date: businessDateSchema,
          kind: z.string(),
          description: z.string(),
          amountMinor: z.number().int(),
          currency: z.string(),
        }),
      ),
      invoices: z.array(z.object({ invoiceNumber: z.string(), issuedOn: businessDateSchema })),
    }),
  ),
  notes: z.array(z.string()),
});
export type GuestDataExport = z.infer<typeof guestDataExportSchema>;
