/** Item 11: when is a property's business date behind? */

import type { BusinessDate } from '@repo/types';
import { describe, expect, it } from 'vitest';

import { businessDateLag } from './business-date-lag.js';

const IST = 'Asia/Kolkata'; // UTC+05:30, no daylight saving
const d = (s: string) => s as BusinessDate;
/** An instant given as Indian local time. */
const ist = (local: string) => new Date(`${local}+05:30`);

const lag = (businessDate: string, now: Date, auditTime = '03:00', graceMinutes = 120) =>
  businessDateLag({ businessDate: d(businessDate), timeZone: IST, now, auditTime, graceMinutes });

describe('businessDateLag', () => {
  it('before audit time + grace, yesterday is the right business date', () => {
    // 04:59 on the 28th: the audit closing the 27th may still be running.
    expect(lag('2026-11-27', ist('2026-11-28T04:59:00'))).toMatchObject({
      daysBehind: 0,
      expected: '2026-11-27',
      localDate: '2026-11-28',
    });
  });

  it('after audit time + grace, the audit must have rolled the date to today', () => {
    expect(lag('2026-11-27', ist('2026-11-28T05:00:00')).daysBehind).toBe(1);
    expect(lag('2026-11-28', ist('2026-11-28T05:00:00')).daysBehind).toBe(0);
  });

  it('counts every missed night', () => {
    expect(lag('2026-11-24', ist('2026-11-28T10:00:00')).daysBehind).toBe(4);
  });

  it('a date ahead of the calendar is not "behind"', () => {
    expect(lag('2026-11-30', ist('2026-11-28T10:00:00')).daysBehind).toBe(0);
  });

  it('uses the property zone, not UTC: 23:30 UTC on the 27th is already the 28th in India', () => {
    const now = new Date('2026-11-27T23:30:00Z'); // 05:00 IST on the 28th
    expect(lag('2026-11-27', now)).toMatchObject({ daysBehind: 1, localDate: '2026-11-28' });
  });

  it('a grace that runs past midnight pushes the deadline to the next day', () => {
    // Audit at 23:00 with 120 min grace: due 01:00 the day after next.
    expect(lag('2026-11-26', ist('2026-11-28T00:30:00'), '23:00', 120).daysBehind).toBe(0);
    expect(lag('2026-11-26', ist('2026-11-28T01:00:00'), '23:00', 120).daysBehind).toBe(1);
  });
});
