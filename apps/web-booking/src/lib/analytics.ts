/**
 * Google Analytics and the Meta Pixel, in the guest's browser, only after the
 * guest accepts (components/analytics-consent.tsx).
 *
 * ===========================================================================
 * Nothing here runs before consent: no script is fetched, no cookie set, no
 * request made. The event helpers are no-ops until `startTrackers` has run.
 *
 * What is sent: page addresses (which never carry the booking access token,
 * see lib/booking-access), the dates and party size searched, the room
 * category and price when a guest starts booking, and the booking reference
 * and value when they book. NEVER the guest's name, email or phone: the Meta
 * Pixel's automatic configuration is switched off, which also turns off its
 * "automatic advanced matching" (reading form fields such as email).
 * ===========================================================================
 */

type Command = (...args: unknown[]) => void;

interface MetaQueue extends Command {
  callMethod?: Command;
  queue: unknown[];
  push: MetaQueue;
  loaded: boolean;
  version: string;
}

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: Command;
    fbq?: MetaQueue;
    _fbq?: MetaQueue;
  }
}

export type Consent = 'granted' | 'denied';

export const CONSENT_COOKIE = 'easeit_consent';
const CONSENT_MAX_AGE_SECONDS = 180 * 24 * 60 * 60;
/** Fired when the stored choice changes, and to ask for the banner again. */
export const CONSENT_EVENT = 'easeit:consent';
export const COOKIE_SETTINGS_EVENT = 'easeit:cookie-settings';

const active = { ga: null as string | null, meta: false };
/**
 * Events raised before the trackers started on this page (a page's own
 * effects run before the consent component's), held until they have. Only
 * when the guest has already accepted; otherwise they are dropped.
 */
const pending: (() => void)[] = [];

function emit(send: () => void): void {
  if (active.ga !== null || active.meta) send();
  else if (readConsent() === 'granted') pending.push(send);
}

export function readConsent(): Consent | null {
  const match = /(?:^|;\s*)easeit_consent=(granted|denied)/.exec(document.cookie);
  return (match?.[1] as Consent | undefined) ?? null;
}

export function writeConsent(value: Consent): void {
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${CONSENT_COOKIE}=${value}; Path=/; Max-Age=${String(CONSENT_MAX_AGE_SECONDS)}; SameSite=Lax${secure}`;
  window.dispatchEvent(new Event(CONSENT_EVENT));
}

/** Removes the cookies the trackers set on this site, after consent is withdrawn. */
export function clearTrackerCookies(): void {
  const host = window.location.hostname;
  const parent = host.split('.').slice(-2).join('.');
  for (const part of document.cookie.split(';')) {
    const name = part.split('=')[0]?.trim() ?? '';
    if (!/^(_ga|_gid|_gat|_fbp|_fbc)/.test(name)) continue;
    for (const domain of ['', `; Domain=${host}`, `; Domain=.${parent}`]) {
      document.cookie = `${name}=; Path=/; Max-Age=0${domain}`;
    }
  }
}

function addScript(src: string): void {
  const script = document.createElement('script');
  script.async = true;
  script.src = src;
  document.head.appendChild(script);
}

/** Loads whichever trackers are configured. Safe to call more than once. */
export function startTrackers(gaId: string | null, metaPixelId: string | null): void {
  if (gaId !== null && active.ga === null) {
    window.dataLayer = window.dataLayer ?? [];
    const layer = window.dataLayer;
    // gtag.js reads the `arguments` object itself, not an array copy of it.
    window.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params -- gtag.js requires the arguments object
      layer.push(arguments);
    };
    // Consent Mode v2: denied by default, granted because the guest accepted.
    window.gtag('consent', 'default', {
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
      analytics_storage: 'denied',
    });
    window.gtag('consent', 'update', {
      ad_storage: 'granted',
      ad_user_data: 'granted',
      ad_personalization: 'granted',
      analytics_storage: 'granted',
    });
    window.gtag('js', new Date());
    // The first page view is sent here; later in-site navigations are counted
    // by GA4's enhanced measurement ("page changes based on browser history").
    window.gtag('config', gaId);
    addScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaId)}`);
    active.ga = gaId;
  }

  if (metaPixelId !== null && !active.meta) {
    if (window.fbq === undefined) {
      const fbq = function (...args: unknown[]) {
        if (fbq.callMethod !== undefined) fbq.callMethod(...args);
        else fbq.queue.push(args);
      } as MetaQueue;
      fbq.push = fbq;
      fbq.loaded = true;
      fbq.version = '2.0';
      fbq.queue = [];
      window.fbq = fbq;
      window._fbq = fbq;
      addScript('https://connect.facebook.net/en_US/fbevents.js');
    }
    // Off: automatic events and automatic advanced matching (form scraping).
    window.fbq('set', 'autoConfig', false, metaPixelId);
    window.fbq('init', metaPixelId);
    // The pixel counts later in-site navigations itself (history changes).
    window.fbq('track', 'PageView');
    active.meta = true;
  }

  for (const send of pending.splice(0)) send();
}

/** Minor units to the decimal value analytics expects. Reporting only, never stored. */
const major = (minor: number) => minor / 100;

export function trackSearch(input: {
  arrivalDate: string;
  departureDate: string;
  adults: number;
  children: number;
  categoriesShown: number;
}): void {
  const term = `${input.arrivalDate} to ${input.departureDate}, ${String(input.adults)} adults, ${String(input.children)} children`;
  emit(() => {
    window.gtag?.('event', 'search', {
      search_term: term,
      nights_from: input.arrivalDate,
      nights_to: input.departureDate,
      categories_shown: input.categoriesShown,
    });
    if (active.meta) window.fbq?.('track', 'Search', { search_string: term });
  });
}

export function trackBeginCheckout(input: {
  roomTypeId: string;
  roomTypeName: string;
  ratePlanName: string;
  totalMinor: number;
  currency: string;
}): void {
  const value = major(input.totalMinor);
  emit(() => {
    window.gtag?.('event', 'begin_checkout', {
      currency: input.currency,
      value,
      items: [
        {
          item_id: input.roomTypeId,
          item_name: input.roomTypeName,
          item_variant: input.ratePlanName,
        },
      ],
    });
    if (active.meta) {
      window.fbq?.('track', 'InitiateCheckout', {
        currency: input.currency,
        value,
        content_ids: [input.roomTypeId],
        content_type: 'product',
      });
    }
  });
}

export function trackPurchase(input: {
  bookingCode: string;
  roomTypeId: string;
  roomTypeName: string;
  totalMinor: number;
  currency: string;
}): void {
  const value = major(input.totalMinor);
  emit(() => {
    window.gtag?.('event', 'purchase', {
      transaction_id: input.bookingCode,
      currency: input.currency,
      value,
      items: [{ item_id: input.roomTypeId, item_name: input.roomTypeName }],
    });
    if (active.meta) {
      window.fbq?.(
        'track',
        'Purchase',
        {
          currency: input.currency,
          value,
          content_ids: [input.roomTypeId],
          content_type: 'product',
        },
        // Lets Meta de-duplicate against a server-side event later.
        { eventID: input.bookingCode },
      );
    }
  });
}

/** Whether a tracker is running, so a page about to leave can give it a moment. */
export function trackersActive(): boolean {
  return active.ga !== null || active.meta;
}
