'use client';

/**
 * The cookie banner, and the switch that starts Google Analytics and the Meta
 * Pixel. Rendered only when at least one of them is configured.
 *
 * Nothing loads until the guest presses "Accept". "Reject" is remembered just
 * as long, and "Cookie settings" in the footer brings the banner back. Taking
 * consent back clears the trackers' cookies and reloads the page, which is
 * the only way to unload scripts that are already running.
 */

import Link from 'next/link';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Button } from '@repo/ui';

import {
  CONSENT_EVENT,
  COOKIE_SETTINGS_EVENT,
  clearTrackerCookies,
  readConsent,
  startTrackers,
  writeConsent,
  type Consent,
} from '@/lib/analytics';

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CONSENT_EVENT, onChange);
  return () => {
    window.removeEventListener(CONSENT_EVENT, onChange);
  };
}

/** `unknown` on the server and during hydration: the banner is not drawn then. */
const serverSnapshot = (): Consent | null | 'unknown' => 'unknown';

export function AnalyticsConsent({
  gaId,
  metaPixelId,
  privacyHref,
}: {
  gaId: string | null;
  metaPixelId: string | null;
  privacyHref: string;
}) {
  const consent = useSyncExternalStore(subscribe, readConsent, serverSnapshot);
  const [reopened, setReopened] = useState(false);

  useEffect(() => {
    if (consent === 'granted') startTrackers(gaId, metaPixelId);
  }, [consent, gaId, metaPixelId]);

  useEffect(() => {
    const open = () => {
      setReopened(true);
    };
    window.addEventListener(COOKIE_SETTINGS_EVENT, open);
    return () => {
      window.removeEventListener(COOKIE_SETTINGS_EVENT, open);
    };
  }, []);

  if (consent === 'unknown' || (consent !== null && !reopened)) return null;

  const tools = [gaId !== null ? 'Google Analytics' : null, metaPixelId !== null ? 'Meta' : null]
    .filter((tool) => tool !== null)
    .join(' and ');

  const choose = (choice: Consent) => {
    const wasGranted = consent === 'granted';
    writeConsent(choice);
    setReopened(false);
    if (choice === 'denied' && wasGranted) {
      clearTrackerCookies();
      window.location.reload();
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Cookie choices"
      className="fixed inset-x-3 bottom-3 z-50 mx-auto flex max-w-2xl flex-col gap-3 rounded-xl border bg-background p-4 text-sm shadow-lg sm:flex-row sm:items-center"
    >
      <p className="flex-1 text-muted-foreground">
        With your permission, we use cookies from {tools} to count visits and bookings and to
        improve our ads. Nothing is set unless you accept. Your name, email and phone are never
        shared with them.{' '}
        <Link className="underline" href={privacyHref}>
          Privacy notice
        </Link>
      </p>
      <div className="flex gap-2">
        <Button
          variant="outline"
          onClick={() => {
            choose('denied');
          }}
        >
          Reject
        </Button>
        <Button
          onClick={() => {
            choose('granted');
          }}
        >
          Accept
        </Button>
      </div>
    </div>
  );
}

/** "Cookie settings" in the footer: shows the banner again. */
export function CookieSettingsButton() {
  return (
    <button
      type="button"
      className="w-fit text-left hover:underline"
      onClick={() => {
        window.dispatchEvent(new Event(COOKIE_SETTINGS_EVENT));
      }}
    >
      Cookie settings
    </button>
  );
}
