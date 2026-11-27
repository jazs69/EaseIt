/**
 * Server-only session helpers.
 *
 * A server component has no ambient cookie jar — `fetch` from the server does
 * not carry the browser's cookies — so every API call made during a render has
 * to forward the incoming request's own `Cookie` header explicitly. Collecting
 * that here keeps the two-line `cookies()` dance out of every page, and keeps
 * one place to change if the session ever moves.
 */

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import type { Session } from '@repo/types';

import { fetchSession } from './auth-client';

/** The incoming request's Cookie header, for forwarding to the API. */
export async function requireCookieHeader(): Promise<string> {
  return (await cookies()).toString();
}

/**
 * One session lookup per request.
 *
 * The property layout and most pages both ask for the session; without this
 * each render made two identical round trips to the API before any data could
 * be fetched. React's `cache` is scoped to a single server request, so a later
 * request (a new navigation, a sign-out elsewhere) always asks again.
 */
const sessionForCookie = cache((cookieHeader: string) => fetchSession(cookieHeader));

/**
 * The current session, or a redirect to sign-in.
 *
 * Redirects rather than returning null: middleware has already bounced a
 * request carrying no cookie at all, so reaching here without a session means
 * the cookie was present but the API rejected it — expired, forged, or
 * belonging to a deactivated account. All three mean "sign in again".
 */
export async function requireSession(): Promise<{ session: Session; cookieHeader: string }> {
  const cookieHeader = await requireCookieHeader();
  const session = await sessionForCookie(cookieHeader);

  if (session === null) {
    redirect('/login');
  }

  return { session, cookieHeader };
}
