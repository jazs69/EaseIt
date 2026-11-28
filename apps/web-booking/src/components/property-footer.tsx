import Link from 'next/link';
import type { BookingEngineProperty } from '@repo/types';

import { LEGAL_DOCS, addressLines, legalHref, supplierName, type LegalDoc } from '@/lib/property';

import { CookieSettingsButton } from './analytics-consent';

/**
 * On every page of a hotel's booking site: who the guest is dealing with, how
 * to reach them, and the policies they agree to. Payment providers check for
 * exactly these links before they enable live payments.
 */
export function PropertyFooter({
  slug,
  property,
  cookieSettings,
}: {
  slug: string;
  property: BookingEngineProperty;
  /** Offer "Cookie settings": only when an analytics tool is configured. */
  cookieSettings: boolean;
}) {
  const { phone, email, gstin } = property.contact;
  const address = addressLines(property);
  return (
    <footer className="mt-12 border-t">
      <div className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-8 text-sm text-muted-foreground sm:flex-row sm:justify-between sm:px-6">
        <address className="flex flex-col gap-1 not-italic">
          <span className="font-medium text-foreground">{supplierName(property)}</span>
          {address.map((line) => (
            <span key={line}>{line}</span>
          ))}
          {phone !== null && (
            <a className="hover:underline" href={`tel:${phone.replace(/[^+0-9]/g, '')}`}>
              {phone}
            </a>
          )}
          {email !== null && (
            <a className="hover:underline" href={`mailto:${email}`}>
              {email}
            </a>
          )}
          {gstin !== null && <span>GSTIN {gstin}</span>}
        </address>
        <nav aria-label="Policies" className="flex flex-col gap-1">
          {(Object.keys(LEGAL_DOCS) as LegalDoc[]).map((doc) => (
            <Link key={doc} className="hover:underline" href={legalHref(slug, doc)}>
              {LEGAL_DOCS[doc]}
            </Link>
          ))}
          {cookieSettings && <CookieSettingsButton />}
        </nav>
      </div>
    </footer>
  );
}
