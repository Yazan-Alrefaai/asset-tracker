import { describe, expect, it } from 'vitest';
import { dateProblem, MIN_DATE } from './dates';

describe('dates typed in a form', () => {
  const today = '2026-12-07';

  it('accepts any day from 1900 up to today, so old family gold can be entered', () => {
    for (const d of [MIN_DATE, '1965-03-15', '2026-12-06', today]) expect(dateProblem(d, today), d).toBeNull();
  });

  it('asks for a date when there is none', () => {
    expect(dateProblem('', today)).toBe('missing');
  });

  it('refuses a year before 1900, like the 0026 a browser saves for a two-digit year', () => {
    for (const d of ['0026-07-12', '0001-01-01', '1899-12-31']) expect(dateProblem(d, today), d).toBe('tooEarly');
  });

  it('refuses a day after today, also when the year has five or six digits', () => {
    for (const d of ['2026-12-08', '2099-01-01', '10000-01-01', '275760-09-13']) expect(dateProblem(d, today), d).toBe('future');
  });
});
