/**
 * The hotel's public profile, loaded once per request.
 *
 * The layout (footer), the page and `generateMetadata` all need it; React's
 * `cache` makes those one API call rather than three. A hotel that does not
 * exist, or is not active, is a 404 everywhere.
 */

import { notFound } from 'next/navigation';
import { cache } from 'react';
import {
  bookingEnginePropertySchema,
  type BookingEngineProperty,
  type PublicPolicy,
  type PublicPolicyType,
} from '@repo/types';

import { BookingApiError, bookingApi } from './booking-api';

export const loadProperty = cache(async (slug: string): Promise<BookingEngineProperty> => {
  try {
    return await bookingApi(`/${encodeURIComponent(slug)}`, bookingEnginePropertySchema);
  } catch (error) {
    if (error instanceof BookingApiError && error.status === 404) notFound();
    throw error;
  }
});

export function policiesOf(
  property: BookingEngineProperty,
  type: PublicPolicyType,
): PublicPolicy[] {
  return property.policies.filter((policy) => policy.type === type);
}

/**
 * One sentence from the structured cancellation terms, or null when the hotel
 * set none (its prose policy, if any, is then the whole story).
 */
export function cancellationSummary(policy: PublicPolicy | undefined): string | null {
  if (policy === undefined || policy.freeCancellationHours === null) return null;
  const hours = policy.freeCancellationHours;
  const window =
    hours === 0
      ? 'Free cancellation until check-in time on the day of arrival'
      : `Free cancellation until ${String(hours)} hours before check-in`;
  return policy.retentionChargePercent === null
    ? `${window}.`
    : `${window}; after that, ${String(policy.retentionChargePercent)}% of the booking value is charged.`;
}

/** The legal documents every hotel's booking site publishes. */
export const LEGAL_DOCS = {
  terms: 'Terms of booking',
  cancellation: 'Cancellation and refund policy',
  privacy: 'Privacy notice',
  contact: 'Contact us',
} as const;
export type LegalDoc = keyof typeof LEGAL_DOCS;

export const isLegalDoc = (value: string): value is LegalDoc => value in LEGAL_DOCS;

export const legalHref = (slug: string, doc: LegalDoc) =>
  `/${encodeURIComponent(slug)}/legal/${doc}`;

/** The supplier: the registered legal name where the hotel set one. */
export const supplierName = (property: BookingEngineProperty) =>
  property.contact.legalName ?? property.name;

export function addressLines(property: BookingEngineProperty): string[] {
  const c = property.contact;
  const locality = [c.city, c.state, c.postalCode].filter((part) => part !== null && part !== '');
  return [c.addressLine1, c.addressLine2, locality.join(', ')].filter(
    (line): line is string => line !== null && line !== '',
  );
}
