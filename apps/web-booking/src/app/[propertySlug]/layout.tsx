import type { ReactNode } from 'react';

import { PropertyFooter } from '@/components/property-footer';
import { loadProperty } from '@/lib/property';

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
  return (
    <>
      {children}
      <PropertyFooter slug={propertySlug} property={property} />
    </>
  );
}
