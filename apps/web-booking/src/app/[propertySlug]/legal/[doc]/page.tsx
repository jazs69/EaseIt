import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  PRIVACY_NOTICE_VERSION,
  QUOTE_HOLD_MINUTES,
  type BookingEngineProperty,
  type PublicPolicy,
} from '@repo/types';

import { analyticsConfig } from '@/lib/analytics-config';
import {
  LEGAL_DOCS,
  addressLines,
  cancellationSummary,
  isLegalDoc,
  legalHref,
  loadProperty,
  policiesOf,
  supplierName,
} from '@/lib/property';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ propertySlug: string; doc: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { propertySlug, doc } = await params;
  if (!isLegalDoc(doc)) return {};
  const property = await loadProperty(propertySlug);
  return { title: `${LEGAL_DOCS[doc]} · ${property.name}` };
}

/**
 * A hotel's terms of booking, cancellation and refund policy, privacy notice
 * and contact page.
 *
 * ===========================================================================
 * Built from the hotel's own data: its legal name, address and contact
 * details, and the policies staff publish under Settings → Policies. The
 * fixed text says only what this software actually does (what it collects,
 * who it shares with, how payment and refunds work) so it stays true when the
 * hotel changes. It is a starting point, not legal advice: the hotel should
 * have it reviewed, and bump PRIVACY_NOTICE_VERSION when the privacy text
 * changes, because every online booking records the version accepted.
 * ===========================================================================
 */
export default async function LegalPage({ params }: Params) {
  const { propertySlug, doc } = await params;
  if (!isLegalDoc(doc)) notFound();
  const property = await loadProperty(propertySlug);

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-10 sm:px-6">
      <p className="text-sm">
        <Link className="text-muted-foreground hover:underline" href={`/${propertySlug}`}>
          ← {property.name}
        </Link>
      </p>
      <h1 className="text-3xl font-semibold tracking-tight">{LEGAL_DOCS[doc]}</h1>
      <div className="flex flex-col gap-6 text-sm leading-relaxed">
        {doc === 'terms' && <Terms slug={propertySlug} property={property} />}
        {doc === 'cancellation' && <Cancellation slug={propertySlug} property={property} />}
        {doc === 'privacy' && (
          <Privacy slug={propertySlug} property={property} tracking={trackingTools()} />
        )}
        {doc === 'contact' && <Contact property={property} />}
      </div>
    </main>
  );
}

type DocProps = { slug: string; property: BookingEngineProperty };

/** Which measurement tools this site may load (only with the visitor's consent). */
type TrackingTools = { google: boolean; meta: boolean };

function trackingTools(): TrackingTools {
  const config = analyticsConfig();
  return { google: config.gaId !== null, meta: config.metaPixelId !== null };
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** Staff-written policy text: plain text, line breaks kept, escaped by React. */
function PolicyText({ policy }: { policy: PublicPolicy }) {
  return (
    <Section title={policy.title}>
      <p className="whitespace-pre-line">{policy.content}</p>
    </Section>
  );
}

function HowToReach({ property }: { property: BookingEngineProperty }) {
  const { email, phone } = property.contact;
  if (email === null && phone === null) return <>the hotel directly</>;
  return (
    <>
      {email !== null && (
        <a className="underline" href={`mailto:${email}`}>
          {email}
        </a>
      )}
      {email !== null && phone !== null && ' or '}
      {phone !== null && <>{phone}</>}
    </>
  );
}

function Terms({ slug, property }: DocProps) {
  const supplier = supplierName(property);
  const city = property.contact.city;
  const hotelTerms = [
    ...policiesOf(property, 'TERMS_AND_CONDITIONS'),
    ...policiesOf(property, 'CHECK_IN_CHECK_OUT'),
    ...policiesOf(property, 'HOUSE_RULES'),
    ...policiesOf(property, 'AMENDMENT'),
  ];
  return (
    <>
      <p>
        These terms apply to rooms booked on this website at {property.name}, operated by {supplier}
        . By booking you agree to them, to the{' '}
        <Link className="underline" href={legalHref(slug, 'cancellation')}>
          cancellation and refund policy
        </Link>{' '}
        and to the{' '}
        <Link className="underline" href={legalHref(slug, 'privacy')}>
          privacy notice
        </Link>
        .
      </p>
      <Section title="Prices and confirmation">
        <p>
          Prices are per stay and include all applicable taxes; the GST in each price is shown
          before you book. A quoted price is held for {QUOTE_HOLD_MINUTES} minutes. Your booking is
          confirmed when you receive a booking reference on screen and by email. Rooms are allocated
          at check-in; the room category you booked is guaranteed.
        </p>
      </Section>
      <Section title="Check-in and identification">
        <p>
          Check-in is from {property.checkInTime ?? '14:00'} and check-out is by{' '}
          {property.checkOutTime ?? '11:00'}. Indian law requires every guest to show a valid
          government-issued photo ID at check-in, and foreign nationals to show their passport and
          visa. The hotel may refuse check-in without it.
        </p>
      </Section>
      <Section title="Payment">
        <p>
          You can pay at the hotel, or, where the hotel offers it, pay now through Razorpay’s secure
          payment page by card, UPI or netbanking. Your booking is confirmed either way; anything
          not paid online is payable at the hotel. Extra services used during your stay are charged
          at the hotel.
        </p>
      </Section>
      <Section title="Changes, cancellations and no-shows">
        <p>
          To change or cancel a booking, contact the hotel with your booking reference at{' '}
          <HowToReach property={property} />. Cancellation charges and refunds follow the{' '}
          <Link className="underline" href={legalHref(slug, 'cancellation')}>
            cancellation and refund policy
          </Link>
          . If you do not arrive on your arrival date and have not cancelled, the booking may be
          recorded as a no-show and charged under that policy.
        </p>
      </Section>
      {hotelTerms.map((policy) => (
        <PolicyText key={`${policy.type}-${policy.title}`} policy={policy} />
      ))}
      <Section title="Governing law">
        <p>
          These terms are governed by the laws of India. Disputes are subject to the courts
          {city === null ? ' having jurisdiction where the hotel is located' : ` at ${city}`}.
        </p>
      </Section>
    </>
  );
}

function Cancellation({ slug, property }: DocProps) {
  const policies = policiesOf(property, 'CANCELLATION');
  const summary = cancellationSummary(policies[0]);
  return (
    <>
      {policies.length === 0 ? (
        <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2">
          This hotel has not yet published its cancellation terms online. Please contact the hotel
          at <HowToReach property={property} /> to confirm them before you book.
        </p>
      ) : (
        <>
          {summary !== null && <p className="font-medium">{summary}</p>}
          {policies.map((policy) => (
            <PolicyText key={policy.title} policy={policy} />
          ))}
        </>
      )}
      <Section title="How to cancel">
        <p>
          Contact the hotel with your booking reference at <HowToReach property={property} />. The
          hotel will confirm your cancellation and any charge that applies.
        </p>
      </Section>
      <Section title="Refunds">
        <p>
          If you paid online and a refund is due under this policy, the hotel refunds it to the same
          card, UPI account or bank account through Razorpay. Banks usually take 5–7 working days to
          show a refund. Payments made at the hotel are refunded by the hotel in the way agreed with
          you at the time. If the hotel cannot provide the stay you booked, anything you paid for it
          is refunded in full.
        </p>
      </Section>
      <p className="text-muted-foreground">
        See also the{' '}
        <Link className="underline" href={legalHref(slug, 'terms')}>
          terms of booking
        </Link>
        .
      </p>
    </>
  );
}

function Privacy({ property, tracking }: DocProps & { tracking: TrackingTools }) {
  const supplier = supplierName(property);
  const address = addressLines(property);
  const tools = [
    tracking.google ? 'Google Analytics (Google)' : null,
    tracking.meta ? 'the Meta Pixel (Meta)' : null,
  ].filter((tool) => tool !== null);
  const measuring = tools.length > 0;
  return (
    <>
      <p className="text-muted-foreground">Version {PRIVACY_NOTICE_VERSION}</p>
      <Section title="Who we are">
        <p>
          {supplier}
          {address.length > 0 ? ` (${address.join(', ')})` : ''} operates {property.name} and this
          booking website. We decide how the personal data you give us here is used, and are
          responsible for it under the Digital Personal Data Protection Act, 2023.
        </p>
      </Section>
      <Section title="What we collect">
        <ul className="list-disc space-y-1 pl-5">
          <li>
            When you book: your name, email address, phone number and any special requests you type.
          </li>
          <li>
            When you pay online: payment is handled by Razorpay. We receive confirmation of the
            payment and, for cards, only the last four digits and the issuing bank. We never see or
            store your full card number, CVV, UPI PIN or bank login.
          </li>
          <li>
            At check-in: the details Indian law requires hotels to record, including a government
            photo ID for each guest and, for foreign nationals, passport and visa details.
          </li>
          <li>
            When you use this site: your internet (IP) address, used to protect the site against
            abuse.
          </li>
        </ul>
      </Section>
      <Section title="Why we use it">
        <p>
          To make, confirm and manage your booking and contact you about it; to take payment, issue
          GST invoices and make refunds; to meet our legal duties, such as the guest register,
          reports to police and immigration authorities, and tax records; and to protect the site
          against fraud. We do not sell your data or use it for marketing.
        </p>
      </Section>
      <Section title="Who we share it with">
        <p>
          Razorpay, to process online payments; our email and hosting providers, to send your
          confirmation and run this site;
          {property.guestMessaging === 'whatsapp'
            ? ' WhatsApp (Meta), to send your confirmation to your phone if you ask for it when booking;'
            : property.guestMessaging === 'sms'
              ? ' our SMS provider (MSG91), to send your confirmation to your phone if you ask for it when booking;'
              : ''}
          {measuring ? ` ${tools.join(' and ')}, only if you accept cookies (below);` : ''} and
          government authorities where the law requires it. If you booked through an online travel
          agency, it holds your details under its own policy.
        </p>
      </Section>
      <Section title="Cookies">
        <p>
          After you book, this site keeps a small cookie in your browser so that this browser can
          show your booking again. It is needed for the site to work, is used for nothing else, and
          is sent only to this booking&rsquo;s page.
        </p>
        {measuring ? (
          <>
            <p>
              With your permission only, this site also uses {tools.join(' and ')} to count visits
              and bookings and to measure and improve our advertising. Nothing is loaded and no
              cookie is set for them unless you press &ldquo;Accept&rdquo;. If you do, they receive
              the pages you visit, the dates and number of guests you search for, the room and price
              when you start a booking, and the booking reference and value when you book, together
              with your device&rsquo;s internet address and identifiers stored in their cookies.
              They never receive your name, email address or phone number. They process this data
              under their own privacy policies, and it may be processed outside India.
            </p>
            <p>
              Your choice is remembered for six months. You can change it at any time with
              &ldquo;Cookie settings&rdquo; at the bottom of every page; withdrawing it removes
              their cookies from this site.
            </p>
          </>
        ) : (
          <p>This site uses no advertising, analytics or tracking tools.</p>
        )}
      </Section>
      <Section title="How long we keep it">
        <p>
          For as long as your booking and stay need it, and then for as long as Indian tax,
          accounting and hotel-registration laws require us to keep records. After that it is
          deleted or anonymised.
        </p>
      </Section>
      <Section title="How we protect it">
        <p>
          The site is encrypted in transit (HTTPS), only staff who need your details can see them,
          and identity document numbers are masked on staff screens and reports.
        </p>
      </Section>
      <Section title="Your rights">
        <p>
          You can ask us for a summary of the personal data we hold about you, to correct, complete
          or update it, or to erase it where the law does not require us to keep it. You can
          nominate someone to exercise these rights for you, and you can raise a grievance with us.
          Contact us at <HowToReach property={property} />. If you are not satisfied with our
          answer, you may complain to the Data Protection Board of India.
        </p>
      </Section>
      <Section title="Changes">
        <p>
          We will update the version above whenever this notice changes. The version in force when
          you booked is recorded with your booking.
        </p>
      </Section>
    </>
  );
}

function Contact({ property }: { property: BookingEngineProperty }) {
  const { phone, email, gstin } = property.contact;
  return (
    <address className="flex flex-col gap-1 not-italic">
      <span className="font-medium">{supplierName(property)}</span>
      {addressLines(property).map((line) => (
        <span key={line}>{line}</span>
      ))}
      {phone !== null && (
        <span>
          Phone:{' '}
          <a className="underline" href={`tel:${phone.replace(/[^+0-9]/g, '')}`}>
            {phone}
          </a>
        </span>
      )}
      {email !== null && (
        <span>
          Email:{' '}
          <a className="underline" href={`mailto:${email}`}>
            {email}
          </a>
        </span>
      )}
      {gstin !== null && <span>GSTIN: {gstin}</span>}
      {phone === null && email === null && (
        <span className="text-muted-foreground">
          The hotel has not published contact details yet.
        </span>
      )}
    </address>
  );
}
