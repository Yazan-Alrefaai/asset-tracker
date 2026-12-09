/** Repeating income & expenses: when the next entries are due. Pure functions, no React or database. */
import { monthOf, shiftMonth } from './cashflow';
import type { Recurring } from './model';

/** Most entries added at once for one rule (e.g. after a long time without opening the app). */
export const MAX_CATCH_UP = 24;

/** The date in month "YYYY-MM" for a day of the month; short months use their last day (31 → 30 Apr, 28/29 Feb). */
export function occurrenceIn(month: string, day: number): string {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return `${month}-${String(Math.min(Math.max(1, Math.round(day)), last)).padStart(2, '0')}`;
}

/** Dates that are due (on or before `today`) and not added yet, oldest first. */
export function dueDates(
  r: Pick<Recurring, 'day' | 'startDate' | 'lastDate' | 'active'>,
  today: string,
  limit = MAX_CATCH_UP,
): string[] {
  if (!r.active) return [];
  let month = r.lastDate ? shiftMonth(monthOf(r.lastDate), 1) : monthOf(r.startDate);
  const out: string[] = [];
  while (out.length < limit) {
    const date = occurrenceIn(month, r.day);
    if (date > today) break;
    if (date >= r.startDate) out.push(date);
    month = shiftMonth(month, 1);
  }
  return out;
}

/**
 * The latest date of this day of the month that is before `today` (today itself does not count).
 * A paused rule resumes from here, so the days that passed while it was paused are skipped.
 */
export function occurrenceBefore(day: number, today: string): string {
  const month = monthOf(today);
  const date = occurrenceIn(month, day);
  return date < today ? date : occurrenceIn(shiftMonth(month, -1), day);
}

/** The next date this rule will add an entry, after the last one added. */
export function nextDate(r: Pick<Recurring, 'day' | 'startDate' | 'lastDate'>): string {
  let month = r.lastDate ? shiftMonth(monthOf(r.lastDate), 1) : monthOf(r.startDate);
  let date = occurrenceIn(month, r.day);
  if (date < r.startDate) {
    month = shiftMonth(month, 1);
    date = occurrenceIn(month, r.day);
  }
  return date;
}
