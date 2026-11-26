import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { SignInPanel } from '@/components/login/sign-in-panel';
import { ShowcasePanel } from '@/components/login/showcase-panel';
import { signedInDestination } from '@/lib/auth-routing';
import { fetchSession } from '@/lib/auth-client';
import { requireCookieHeader } from '@/lib/server-session';
import { X } from 'lucide-react';

export const metadata: Metadata = {
  title: 'Log in',
  description: 'Staff sign-in for the EaseIt hotel operating system.',
  robots: { index: false, follow: false },
};

/**
 * Never cached: this page now asks the API whether the caller is already
 * signed in, and a cached answer would be somebody else's.
 */
export const dynamic = 'force-dynamic';

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Is the caller already signed in, really?
 *
 * ===========================================================================
 * The question middleware cannot ask, asked by the layer that can.
 *
 * Middleware sees only that a cookie exists. It used to redirect on that
 * alone, which meant an expired or revoked session bounced here, bounced back
 * to the dashboard, got a 401, and bounced here again — forever, because no
 * hop ever cleared the cookie. The sign-in form was unreachable for exactly
 * the operators who most needed it.
 *
 * So the convenience redirect lives here instead, behind a real answer from
 * the API. A confirmed session redirects; everything else renders the form.
 *
 * **A failure is not a session, and must not be a 500.** `fetchSession`
 * deliberately rethrows anything that is not a 401/403 — a timeout, a
 * connection refused, a 500 from the API — because elsewhere rendering a
 * signed-out shell would hide a real fault. Here that reasoning inverts: this
 * is the one page that has to render when the rest of the system is down, or
 * an API outage locks every operator out of the product entirely. So the
 * throw is caught and the form is rendered.
 * ===========================================================================
 */
async function alreadySignedIn(): Promise<boolean> {
  try {
    return (await fetchSession(await requireCookieHeader())) !== null;
  } catch {
    // Unreachable, timed out, or 5xx. Render the form.
    return false;
  }
}

const MARKETING_URL = process.env.NEXT_PUBLIC_MARKETING_URL ?? 'http://localhost:3000';

/**
 * Blurred suggestion of the reservation grid behind the dialog.
 *
 * The reference design dims the real page behind its modal. A login route has
 * no page behind it, so rather than fake a dashboard — which would imply the
 * operator is already signed in — this renders abstract stay bars, blurred
 * past legibility. Decorative, so it is hidden from assistive tech and never
 * takes pointer events.
 */
function BackdropGrid() {
  const rows = [
    [
      { left: '2%', width: '18%', tone: 'bg-success' },
      { left: '26%', width: '30%', tone: 'bg-primary' },
      { left: '62%', width: '22%', tone: 'bg-primary' },
    ],
    [
      { left: '8%', width: '34%', tone: 'bg-primary' },
      { left: '50%', width: '16%', tone: 'bg-warning' },
      { left: '72%', width: '24%', tone: 'bg-success' },
    ],
    [
      { left: '0%', width: '24%', tone: 'bg-warning' },
      { left: '30%', width: '40%', tone: 'bg-success' },
      { left: '76%', width: '20%', tone: 'bg-primary' },
    ],
    [
      { left: '12%', width: '28%', tone: 'bg-primary' },
      { left: '46%', width: '26%', tone: 'bg-success' },
      { left: '80%', width: '18%', tone: 'bg-destructive' },
    ],
    [
      { left: '4%', width: '20%', tone: 'bg-success' },
      { left: '34%', width: '32%', tone: 'bg-primary' },
      { left: '70%', width: '26%', tone: 'bg-primary' },
    ],
    [
      { left: '18%', width: '36%', tone: 'bg-primary' },
      { left: '60%', width: '14%', tone: 'bg-warning' },
      { left: '80%', width: '16%', tone: 'bg-success' },
    ],
  ] as const;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 flex flex-col justify-center gap-6 px-10 opacity-[0.18] blur-[6px]"
    >
      {rows.map((row, rowIndex) => (
        <div key={rowIndex} className="relative h-8 rounded-md bg-foreground/[0.04]">
          {row.map((bar, barIndex) => (
            <span
              key={barIndex}
              className={`absolute inset-y-1 rounded ${bar.tone}`}
              style={{ left: bar.left, width: bar.width }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * Staff sign-in, styled as a centred modal over a dimmed backdrop.
 *
 * Two columns above `lg`: the sign-in flow on the left, product showcase on
 * the right. Below `lg` the showcase drops out and the dialog becomes a single
 * column — a clerk on a phone wants the form, not the pitch.
 *
 * Sign-in is two steps (password, then an emailed code) and both render into
 * the left column, so the surrounding chrome never moves between them.
 * `SignInPanel` owns that switch; this page stays a server component.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  // Validated here as well as at the point of navigation: a destination that
  // arrives in a URL is attacker input, whoever wrote it first.
  const destination = signedInDestination(first(query['next']));

  if (await alreadySignedIn()) {
    redirect(destination);
  }

  return (
    <div className="relative grid min-h-screen place-items-center overflow-hidden bg-background px-4 py-10 sm:px-6">
      {/* Ambient wash + blurred grid, then a scrim to push both back. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(circle at 50% 0%, color-mix(in oklch, var(--primary) 16%, transparent), transparent 55%), radial-gradient(circle at 80% 90%, color-mix(in oklch, var(--chart-2) 10%, transparent), transparent 50%)',
        }}
      />
      <BackdropGrid />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-background/55" />

      <div
        role="dialog"
        aria-modal="false"
        aria-labelledby="login-heading"
        className="relative w-full max-w-5xl overflow-hidden rounded-2xl border border-border bg-background/95 shadow-2xl backdrop-blur-2xl"
      >
        {/* Dismiss back to the public site — the modal's close affordance, but
            pointing somewhere real since there is no page underneath. */}
        <a
          href={MARKETING_URL}
          aria-label="Back to easeit.com"
          className="absolute top-4 right-4 z-10 grid size-8 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
        >
          <X className="size-4" aria-hidden="true" />
        </a>

        <div className="grid lg:grid-cols-[minmax(0,26rem)_1fr]">
          <SignInPanel />
          <ShowcasePanel />
        </div>
      </div>

      <p className="relative mt-6 text-center text-[11px] text-muted-foreground/60">
        © 2026 EaseIt Hospitality Systems
      </p>
    </div>
  );
}
