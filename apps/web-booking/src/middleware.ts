/**
 * Takes the booking access token out of the address (see lib/booking-access).
 *
 * A request for `/{slug}/booking/{code}?access=…` gets the token as an
 * httpOnly cookie scoped to that booking, and a redirect to the same page with
 * no query. Razorpay's return parameters are dropped too; the page only needs
 * to know the guest is back from paying, so that becomes `?returned=1`.
 *
 * Runs before any page script, so no analytics tag, browser history entry or
 * Referer ever carries the token.
 */

import { NextResponse, type NextRequest } from 'next/server';

import { accessCookieName, accessCookieOptions, bookingPath } from './lib/booking-access';

const BOOKING_PAGE = /^\/([^/]+)\/booking\/([^/]+)\/?$/;

export function middleware(request: NextRequest): NextResponse {
  const match = BOOKING_PAGE.exec(request.nextUrl.pathname);
  const access = request.nextUrl.searchParams.get('access');
  if (match === null || access === null || access === '') return NextResponse.next();

  const slug = decodeURIComponent(match[1] ?? '');
  const code = decodeURIComponent(match[2] ?? '');
  const clean = request.nextUrl.clone();
  clean.pathname = bookingPath(slug, code);
  clean.search = request.nextUrl.searchParams.has('razorpay_payment_id') ? '?returned=1' : '';

  const response = NextResponse.redirect(clean, 303);
  response.cookies.set(accessCookieName(code), access, accessCookieOptions(slug, code));
  // The redirect itself must not be cached with the token in it.
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}

export const config = {
  matcher: ['/:slug/booking/:code'],
};
