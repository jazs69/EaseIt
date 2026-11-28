import { connection } from 'next/server';
import type { ReactNode } from 'react';

import { AnalyticsConsent } from '@/components/analytics-consent';
import { PropertyFooter } from '@/components/property-footer';
import { analyticsConfig, analyticsEnabled } from '@/lib/analytics-config';
import { legalHref, loadProperty } from '@/lib/property';

/** Every page of one hotel's site carries its contact details and policies. */
export default async function PropertyLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ propertySlug: string }>;
}) {
  const { propertySlug } = await params;
  const property = await loadProperty(propertySlug);
  // Read per request, so the analytics IDs are runtime settings (a restart,
  // not a rebuild): see lib/analytics-config.
  await connection();
  const analytics = analyticsConfig();
  const tracking = analyticsEnabled(analytics);
  return (
    <>
      {children}
      <PropertyFooter slug={propertySlug} property={property} cookieSettings={tracking} />
      {tracking && (
        <AnalyticsConsent
          gaId={analytics.gaId}
          metaPixelId={analytics.metaPixelId}
          privacyHref={legalHref(propertySlug, 'privacy')}
        />
      )}
    </>
  );
}
