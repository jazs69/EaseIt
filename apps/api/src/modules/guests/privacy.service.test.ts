/**
 * SE-05: how long an invoice must be kept after a guest's erasure.
 * 72 months after the annual-return due date (31 December after the April to
 * March financial year it falls in).
 */

import { describe, expect, it, vi } from 'vitest';

// The service's imports reach @repo/database, which builds its client on
// import; nothing here connects.
vi.hoisted(() => {
  process.env['DATABASE_URL'] ??= 'postgresql://unused:unused@127.0.0.1:1/unused';
});

import { invoiceKeepUntil } from './privacy.service.js';

describe('invoiceKeepUntil', () => {
  it.each([
    // FY 2026-27 (Apr 2026 .. Mar 2027): return due 31 Dec 2027, kept to 31 Dec 2033.
    ['2026-04-01', '2033-12-31'],
    ['2026-11-28', '2033-12-31'],
    ['2027-03-31', '2033-12-31'],
    // FY 2025-26.
    ['2026-03-31', '2032-12-31'],
    ['2025-04-01', '2032-12-31'],
  ])('an invoice dated %s is kept until %s', (date, until) => {
    expect(invoiceKeepUntil(new Date(`${date}T00:00:00Z`))).toBe(until);
  });
});
