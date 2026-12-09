import { describe, expect, it } from 'vitest';
import { dueDates, MAX_CATCH_UP, nextDate, occurrenceBefore, occurrenceIn } from './recurring';

const rule = (over: Partial<{ day: number; startDate: string; lastDate: string | null; active: boolean }> = {}) => ({
  day: 27,
  startDate: '2026-11-27',
  lastDate: '2026-11-27',
  active: true,
  ...over,
});

describe('day of the month', () => {
  it('uses the last day of short months', () => {
    expect(occurrenceIn('2026-11', 27)).toBe('2026-11-27');
    expect(occurrenceIn('2026-02', 31)).toBe('2026-02-28');
    expect(occurrenceIn('2028-02', 30)).toBe('2028-02-29');
    expect(occurrenceIn('2026-04', 31)).toBe('2026-04-30');
    expect(occurrenceIn('2026-12', 31)).toBe('2026-12-31');
    expect(occurrenceIn('2026-12', 1)).toBe('2026-12-01');
  });
});

describe('what is due', () => {
  it('adds nothing until the next month’s day comes', () => {
    expect(dueDates(rule(), '2026-11-30')).toEqual([]);
    expect(dueDates(rule(), '2026-12-26')).toEqual([]);
    expect(dueDates(rule(), '2026-12-27')).toEqual(['2026-12-27']);
  });

  it('catches up on every missed month, oldest first, across the new year', () => {
    expect(dueDates(rule(), '2027-02-28')).toEqual(['2026-12-27', '2027-01-27', '2027-02-27']);
  });

  it('starts from a past start date (a salary that began in September)', () => {
    expect(dueDates(rule({ startDate: '2026-09-25', lastDate: null, day: 25 }), '2026-11-30')).toEqual([
      '2026-09-25',
      '2026-10-25',
      '2026-11-25',
    ]);
  });

  it('never adds a date before the start, even when the day is earlier in that month', () => {
    // Rule made on the 20th for the 5th of each month: the first one is next month.
    expect(dueDates(rule({ startDate: '2026-11-20', lastDate: null, day: 5 }), '2026-12-05')).toEqual(['2026-12-05']);
  });

  it('keeps month-end rules on the last day', () => {
    expect(dueDates(rule({ day: 31, startDate: '2026-01-31', lastDate: '2026-01-31' }), '2026-04-30')).toEqual([
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
    ]);
  });

  it('adds nothing while paused, and never more than the catch-up limit', () => {
    expect(dueDates(rule({ active: false }), '2027-06-01')).toEqual([]);
    expect(dueDates(rule({ startDate: '2020-01-01', lastDate: null, day: 1 }), '2026-11-30')).toHaveLength(MAX_CATCH_UP);
  });

  it('finds the last day before today a paused rule skips to when it is turned back on', () => {
    // Paid on the 1st, resumed on 7 Dec: 1 Dec fell while it was paused.
    expect(occurrenceBefore(1, '2026-12-07')).toBe('2026-12-01');
    // Paid on the 20th: 20 Dec has not come yet, so it is still added when it comes.
    expect(occurrenceBefore(20, '2026-12-07')).toBe('2026-11-20');
    // A day that falls today is still added.
    expect(occurrenceBefore(7, '2026-12-07')).toBe('2026-11-07');
    // Month ends and the new year.
    expect(occurrenceBefore(31, '2026-12-07')).toBe('2026-11-30');
    expect(occurrenceBefore(31, '2027-03-01')).toBe('2027-02-28');
    expect(occurrenceBefore(15, '2027-01-10')).toBe('2026-12-15');
  });

  it('tells the next date', () => {
    expect(nextDate(rule())).toBe('2026-12-27');
    expect(nextDate(rule({ startDate: '2026-11-20', lastDate: null, day: 5 }))).toBe('2026-12-05');
    expect(nextDate(rule({ startDate: '2026-11-20', lastDate: null, day: 25 }))).toBe('2026-11-25');
    expect(nextDate(rule({ day: 31, lastDate: '2027-01-31' }))).toBe('2027-02-28');
  });
});
