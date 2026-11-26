import { MapPin } from 'lucide-react';

export interface PortfolioProperty {
  name: string;
  city: string;
  rooms: number;
  /** Tailwind gradient classes standing in for a hero photo. */
  tint: string;
}

/**
 * The ten seeded properties from packages/database/prisma/seed.ts, so the
 * marketing site and the dev portfolio tell the same story.
 */
const PROPERTIES: readonly PortfolioProperty[] = [
  { name: 'Grand Marine', city: 'Goa', rooms: 86, tint: 'from-chart-2/30 to-primary/10' },
  { name: 'Lakeview', city: 'Udaipur', rooms: 54, tint: 'from-primary/30 to-chart-5/10' },
  { name: 'Hillcrest', city: 'Manali', rooms: 42, tint: 'from-success/25 to-chart-4/10' },
  { name: 'Palm Court', city: 'Kochi', rooms: 61, tint: 'from-warning/25 to-chart-3/10' },
  { name: 'City Central', city: 'Mumbai', rooms: 148, tint: 'from-primary/30 to-chart-2/10' },
  { name: 'Heritage', city: 'Jaipur', rooms: 72, tint: 'from-destructive/25 to-chart-3/10' },
  { name: 'Backwater', city: 'Alleppey', rooms: 28, tint: 'from-chart-4/25 to-success/10' },
  {
    name: 'Summit',
    city: 'Shimla',
    rooms: 39,
    tint: 'from-muted-foreground/25 to-muted-foreground/10',
  },
  { name: 'Tech Park', city: 'Bengaluru', rooms: 112, tint: 'from-chart-5/30 to-chart-5/10' },
  { name: 'Marina Bay', city: 'Colombo', rooms: 95, tint: 'from-chart-2/30 to-chart-2/10' },
];

function PropertyCard({ property }: { property: PortfolioProperty }) {
  return (
    <div className="group w-56 shrink-0 overflow-hidden rounded-xl border border-border bg-foreground/[0.02] backdrop-blur-md transition-colors hover:border-primary/30">
      <div className={`h-20 bg-gradient-to-br ${property.tint} relative`} aria-hidden="true">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,color-mix(in_oklch,var(--foreground)_8%,transparent),transparent_60%)]" />
      </div>
      <div className="flex flex-col gap-1 p-3.5">
        <div className="text-sm font-semibold text-foreground">{property.name}</div>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <MapPin className="size-3 shrink-0" aria-hidden="true" />
            {property.city}
          </span>
          <span className="tabular text-[11px] text-muted-foreground">{property.rooms} keys</span>
        </div>
      </div>
    </div>
  );
}

export function PortfolioMarquee() {
  return (
    <section id="products" className="relative px-4 py-16 sm:px-6 lg:px-8">
      <p className="mb-8 text-center text-sm text-muted-foreground">
        Powering modern independent properties &amp; boutique stays
      </p>

      {/* The track renders the list twice and shifts by -50%, which makes the
          loop seamless. The duplicate is hidden from assistive tech. */}
      <div className="marquee-track relative overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_8%,black_92%,transparent)]">
        <div className="animate-marquee flex w-max gap-4">
          <ul className="flex gap-4">
            {PROPERTIES.map((property) => (
              <li key={property.name}>
                <PropertyCard property={property} />
              </li>
            ))}
          </ul>
          <ul className="flex gap-4" aria-hidden="true">
            {PROPERTIES.map((property) => (
              <li key={`dup-${property.name}`}>
                <PropertyCard property={property} />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
