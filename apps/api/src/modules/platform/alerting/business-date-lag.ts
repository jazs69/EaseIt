/**
 * How far a property's business date has fallen behind (item 11 of the
 * production-readiness audit).
 *
 * ===========================================================================
 * Why this needs its own alert.
 *
 * The business date advances only when the night audit's step 7 commits
 * (CLAUDE.md section 3.3). If a night is missed -- the server was down at
 * audit time, or a run was blocked on something a person had to fix and
 * nobody did -- the scheduler deliberately does not catch up a stale day
 * (`auditDue` answers STALE), so the date simply stops. Nothing else notices:
 * room charges and no-shows for those nights are not posted, financial
 * postings carry the wrong date, and the booking engine still treats the old
 * date as "today". A blocked run already alerts once, as a dead letter; this
 * is the alert for the state that follows, and for the server that was off.
 *
 * WHEN IS A DATE "BEHIND"? The audit that closes day D runs on local day D+1
 * at the audit time. Once that time plus a grace period has passed, the
 * business date should be today's local date; before it, yesterday's. The
 * grace covers a long-running audit and the scheduler's tick.
 *
 * Pure: no database, no clock, no Nest. Unit-tested in business-date-lag.test.ts.
 * ===========================================================================
 */

import { addDays, currentDateInTimeZone, type BusinessDate } from '@repo/types';

import { localTimeInTimeZone } from '../../nightaudit/night-audit.schedule.js';

export interface BusinessDateLagInput {
  businessDate: BusinessDate;
  timeZone: string;
  now: Date;
  /** "HH:MM" local to the property: when the scheduler runs the audit. */
  auditTime: string;
  /** Minutes after the audit time before a missing roll counts as behind. */
  graceMinutes: number;
}

export interface BusinessDateLag {
  /** Whole days the business date is behind what it should be; 0 when on time or ahead. */
  daysBehind: number;
  /** The business date the property should have now. */
  expected: BusinessDate;
  /** The property's own calendar date now. */
  localDate: BusinessDate;
}

const DAY_MS = 86_400_000;

const minutesOf = (hhmm: string): number => {
  const [hours = '0', minutes = '0'] = hhmm.split(':');
  return Number.parseInt(hours, 10) * 60 + Number.parseInt(minutes, 10);
};

export function businessDateLag(input: BusinessDateLagInput): BusinessDateLag {
  const localDate = currentDateInTimeZone(input.timeZone, input.now);
  const localMinutes = minutesOf(localTimeInTimeZone(input.timeZone, input.now));
  const dueMinutes = minutesOf(input.auditTime) + input.graceMinutes;
  // 0 once today's deadline has passed, -1 before it, -2 when the grace pushes
  // the deadline past the next midnight and that has not come yet either.
  const offset = Math.floor((localMinutes - dueMinutes) / 1_440);
  const expected = addDays(localDate, offset);
  const days = Math.round(
    (Date.parse(`${expected}T00:00:00Z`) - Date.parse(`${input.businessDate}T00:00:00Z`)) / DAY_MS,
  );
  return { daysBehind: Math.max(0, days), expected, localDate };
}
