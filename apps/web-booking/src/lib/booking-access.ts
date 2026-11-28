/**
 * Where a guest's booking access token lives once they have it.
 *
 * ===========================================================================
 * The token proves "this is my booking" (the API refuses the booking page
 * without it). It arrives in an address — after booking, from Razorpay's
 * return redirect, or from a saved link — but must not STAY in the address:
 * analytics scripts (Google Analytics, the Meta Pixel) report the page
 * address, browsers keep it in history and send it as a Referer, and proxies
 * log it. So `middleware.ts` moves it into this cookie and redirects to the
 * clean address before any page script runs.
 *
 * The cookie is httpOnly (no page script can read it), scoped to that one
 * booking's path (sent nowhere else, not even to another booking), and kept
 * for a year so the guest's own browser can open the booking again.
 * ===========================================================================
 */

export const ACCESS_COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

/** The booking page's path, without any query. */
export function bookingPath(slug: string, bookingCode: string): string {
  return `/${encodeURIComponent(slug)}/booking/${encodeURIComponent(bookingCode)}`;
}

/** One cookie per booking. Codes are letters, digits, `-` and `_`. */
export function accessCookieName(bookingCode: string): string {
  return `bk_${bookingCode.replace(/[^A-Za-z0-9_-]/g, '')}`;
}

export function accessCookieOptions(slug: string, bookingCode: string) {
  return {
    httpOnly: true,
    secure: process.env['NODE_ENV'] === 'production',
    sameSite: 'lax' as const,
    path: bookingPath(slug, bookingCode),
    maxAge: ACCESS_COOKIE_MAX_AGE_SECONDS,
  };
}
