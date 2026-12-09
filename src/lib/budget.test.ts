import { describe, expect, it } from 'vitest';
import { valueFromPercent } from './alerts';
import { budgetPace, budgetStatus, budgetWarning, daysLeftInMonth, PACE_FROM_DAY, upcomingRepeating, type Budget } from './budget';
import type { CashFlow, Recurring } from './model';
import { flow, market } from './test-fixtures';

const month = '2026-11';
const flows = [
  flow({ kind: 'expense', date: '2026-11-02', amount: 300, currency: 'USD', sypRate: 150, portfolioId: 1 }),
  flow({ kind: 'expense', date: '2026-11-10', amount: 76_500, currency: 'SYP', usdRate: 153, sypRate: 153, portfolioId: 1 }), // $500
  flow({ kind: 'expense', date: '2026-11-11', amount: 1000, currency: 'USD', sypRate: 153, portfolioId: 2 }), // business
  flow({ kind: 'expense', date: '2026-10-30', amount: 999, currency: 'USD', portfolioId: 1 }), // last month
  flow({ kind: 'income', date: '2026-11-01', amount: 5000, currency: 'USD', portfolioId: 1 }), // income never counts
];

describe('monthly budget', () => {
  it('adds only this month’s expenses of the chosen portfolio', () => {
    const s = budgetStatus(flows, month, { limit: 1000, currency: 'USD', portfolioId: 1 }, 153)!;
    expect(s.spent).toBeCloseTo(800, 9);
    expect(s.ratio).toBeCloseTo(0.8, 9);
    expect(s.remaining).toBeCloseTo(200, 9);
    expect(s.level).toBe(80);
  });

  it('counts every portfolio when none is chosen', () => {
    const s = budgetStatus(flows, month, { limit: 1500, currency: 'USD', portfolioId: null }, 153)!;
    expect(s.spent).toBeCloseTo(1800, 9);
    expect(s.level).toBe(100);
    expect(s.remaining).toBeCloseTo(-300, 9);
  });

  it('works in Syrian pounds at each day’s rate', () => {
    const s = budgetStatus(flows, month, { limit: 200_000, currency: 'SYP', portfolioId: 1 }, 153)!;
    expect(s.spent).toBe(300 * 150 + 76_500);
    expect(s.level).toBe(0);
  });

  it('uses today’s rate for SYP budgets when an entry has no SYP rate', () => {
    const noRate = [flow({ kind: 'expense', date: '2026-11-03', amount: 100, currency: 'USD', sypRate: null })];
    expect(budgetStatus(noRate, month, { limit: 20_000, currency: 'SYP', portfolioId: null }, 153)!.spent).toBe(15_300);
    expect(budgetStatus(noRate, month, { limit: 20_000, currency: 'SYP', portfolioId: null }, null)).toBeNull();
  });

  it('keeps pounds paid as typed when another entry has no SYP rate, and converts only that entry', () => {
    const mixed = [
      flow({ kind: 'expense', date: '2026-12-02', amount: 900_000, currency: 'SYP', usdRate: 150, sypRate: 150 }),
      flow({ kind: 'expense', date: '2026-12-03', amount: 10, currency: 'USD', usdRate: 1, sypRate: null }), // offline entry or CSV import
    ];
    const s = budgetStatus(mixed, '2026-12', { limit: 910_000, currency: 'SYP', portfolioId: null }, 152.5)!;
    // 900,000 paid in pounds + $10 × 152.5 = 901,525: 99% of the budget, the 80% warning (not "over budget")
    expect(s.spent).toBeCloseTo(901_525, 6);
    expect(s.level).toBe(80);
    // Without today's rate the entry without one cannot be counted, so there is no status at all.
    expect(budgetStatus(mixed, '2026-12', { limit: 910_000, currency: 'SYP', portfolioId: null }, null)).toBeNull();
  });

  it('has no status without a budget', () => {
    expect(budgetStatus(flows, month, { limit: null, currency: 'USD', portfolioId: null }, 153)).toBeNull();
    expect(budgetStatus(flows, month, { limit: 0, currency: 'USD', portfolioId: null }, 153)).toBeNull();
  });

  it('is 0% for a month with no expenses', () => {
    expect(budgetStatus(flows, '2026-12', { limit: 100, currency: 'USD', portfolioId: null }, 153)).toMatchObject({ spent: 0, level: 0 });
  });
});

describe('budget warnings', () => {
  const at = (level: 0 | 80 | 100, m = month) => ({ month: m, currency: 'USD' as const, limit: 1, spent: 1, ratio: 1, remaining: 0, level });

  it('sends 80% once, then 100% once, each month', () => {
    expect(budgetWarning(at(80), '')).toBe(80);
    expect(budgetWarning(at(80), '2026-11:80')).toBeNull();
    expect(budgetWarning(at(100), '2026-11:80')).toBe(100);
    expect(budgetWarning(at(100), '2026-11:100')).toBeNull();
    // jumping straight past the limit sends only the 100% warning
    expect(budgetWarning(at(100), '')).toBe(100);
  });

  it('starts again in a new month', () => {
    expect(budgetWarning(at(80, '2026-12'), '2026-11:100')).toBe(80);
  });

  it('sends nothing below 80% or without a budget', () => {
    expect(budgetWarning(at(0), '')).toBeNull();
    expect(budgetWarning(null, '')).toBeNull();
    expect(budgetWarning(at(80), 'garbage')).toBe(80);
  });

  it('counts the days left in the month, including today', () => {
    expect(daysLeftInMonth('2026-11-27')).toBe(4);
    expect(daysLeftInMonth('2026-11-30')).toBe(1);
    expect(daysLeftInMonth('2026-02-01')).toBe(28);
    expect(daysLeftInMonth('2028-02-01')).toBe(29);
  });
});

describe('budget pace', () => {
  const usd600: Budget = { limit: 600, currency: 'USD', portfolioId: null };
  const paceOn = (today: string, list: CashFlow[], b: Budget = usd600) => budgetPace(budgetStatus(list, today.slice(0, 7), b, 153)!, today);
  const groceries = flow({ kind: 'expense', date: '2026-12-02', amount: 70 });

  it('says what can still be spent each day, and where this pace ends the month', () => {
    const p = paceOn('2026-12-07', [groceries])!;
    // $530 left over 25 days (the 7th to the 31st); $70 in 7 days is $310 over 31 days.
    expect(p.perDay).toBeCloseTo(21.2, 9);
    expect(p.daysLeft).toBe(25);
    expect(p.lastDay).toBe('2026-12-31');
    expect(p.projected).toBeCloseTo(310, 9);
  });

  it('counts repeating entries once and stretches only the rest over the month', () => {
    const rent = flow({ kind: 'expense', date: '2026-12-01', amount: 300, recurringId: 4 });
    const s = budgetStatus([rent, groceries], '2026-12', usd600, 153)!;
    expect(s.spent).toBeCloseTo(370, 9);
    expect(s.repeating).toBeCloseTo(300, 9);
    // Stretching the rent too would say $1,638.57; it comes once, so: $300 + $70 ÷ 7 × 31.
    expect(budgetPace(s, '2026-12-07')!.projected).toBeCloseTo(610, 9);
  });

  it('waits a full week before saying where the month lands, and stops on its last day', () => {
    expect(PACE_FROM_DAY).toBe(7);
    expect(paceOn('2026-12-06', [groceries])!.projected).toBeNull();
    expect(paceOn('2026-12-07', [groceries])!.projected).not.toBeNull();
    expect(paceOn('2026-12-30', [groceries])!.projected).toBeCloseTo((70 / 30) * 31, 9);
    const last = paceOn('2026-12-31', [groceries])!;
    expect(last.projected).toBeNull(); // the month is over: what was spent is the answer
    expect(last.daysLeft).toBe(1);
    expect(last.perDay).toBeCloseTo(530, 9);
  });

  it('leaves nothing a day once the budget is used up', () => {
    const big = flow({ kind: 'expense', date: '2026-12-03', amount: 650 });
    expect(paceOn('2026-12-07', [big])!.perDay).toBe(0);
    expect(paceOn('2026-12-07', [flow({ kind: 'expense', date: '2026-12-03', amount: 600 })])!.perDay).toBe(0);
  });

  it('has no pace for a month that is not running', () => {
    const s = budgetStatus([groceries], '2026-11', usd600, 153)!;
    expect(budgetPace(s, '2026-12-07')).toBeNull();
    expect(budgetPace(s, '2026-10-15')).toBeNull();
  });

  it('knows how long February is, in leap years too', () => {
    const feb = (date: string) => flow({ kind: 'expense', date, amount: 100 });
    const p2026 = paceOn('2026-02-10', [feb('2026-02-03')])!;
    expect([p2026.lastDay, p2026.daysLeft]).toEqual(['2026-02-28', 19]);
    expect(p2026.projected).toBeCloseTo(280, 9);
    const p2028 = paceOn('2028-02-10', [feb('2028-02-03')])!;
    expect([p2028.lastDay, p2028.daysLeft]).toEqual(['2028-02-29', 20]);
    expect(p2028.projected).toBeCloseTo(290, 9);
    expect(p2028.perDay).toBeCloseTo(25, 9);
  });

  it('works in the budget’s own currency', () => {
    const bread = flow({ kind: 'expense', date: '2026-12-04', amount: 70_000, currency: 'SYP', usdRate: 152, sypRate: 152 });
    const p = paceOn('2026-12-07', [bread], { limit: 500_000, currency: 'SYP', portfolioId: null })!;
    expect(p.perDay).toBeCloseTo(430_000 / 25, 6);
    expect(p.projected).toBeCloseTo(310_000, 6);
  });
});

describe('budget pace: repeating expenses due later this month', () => {
  const usd600: Budget = { limit: 600, currency: 'USD', portfolioId: null };
  // 1 USD = 150 SYP both ways, so the numbers stay round.
  const m = market({ sypBuy: 150, sypSell: 150 });
  /** What "Repeat every month on this day" saves for rent entered on 25 November. */
  const rent = (over: Partial<Recurring> = {}): Recurring => ({
    id: 4,
    portfolioId: 1,
    kind: 'expense',
    amount: 300,
    currency: 'USD',
    category: 'housing',
    note: 'Rent',
    day: 25,
    startDate: '2026-11-25',
    lastDate: '2026-11-25',
    active: true,
    createdAt: '',
    ...over,
  });
  const groceries = flow({ kind: 'expense', date: '2026-12-02', amount: 70 });
  const upcoming = (today: string, rules: Recurring[], b: Budget = usd600) => upcomingRepeating(rules, today, b, m);

  it('sets aside a bill the app adds later this month, for the pace only', () => {
    const s = budgetStatus([groceries], '2026-12', usd600, 150)!;
    const p = budgetPace(s, '2026-12-07', upcoming('2026-12-07', [rent()]))!;
    // ($530 left − $300 rent on the 25th) ÷ 25 days, and $300 once + $70 ÷ 7 × 31.
    expect(p.upcoming).toBeCloseTo(300, 9);
    expect(p.perDay).toBeCloseTo(9.2, 9);
    expect(p.projected).toBeCloseTo(610, 9);
    // What was spent (and so the 80% and 100% warnings) stays on real entries.
    expect([s.spent, s.remaining, s.level]).toEqual([70, 530, 0]);
  });

  it('leaves a day that has come to the app: due today or earlier is added, not set aside', () => {
    expect(upcoming('2026-12-25', [rent()])).toBe(0); // added today
    expect(upcoming('2026-12-26', [rent()])).toBe(0); // waiting for a rate, or for the app to add it
    expect(upcoming('2026-12-24', [rent()])).toBeCloseTo(300, 9);
  });

  it('counts a bill once: not when this month’s is already added', () => {
    expect(upcoming('2026-12-07', [rent({ day: 3, lastDate: '2026-12-03' })])).toBe(0);
    expect(upcoming('2026-12-07', [rent({ lastDate: '2026-12-25' })])).toBe(0); // December's is in, whatever its day
    // Months behind (the app was not opened): October and November are added at once, and only December's day is still to come.
    expect(upcoming('2026-12-07', [rent({ startDate: '2026-09-25', lastDate: '2026-09-25' })])).toBeCloseTo(300, 9);
  });

  it('ignores paused rules, income, and rules that start later', () => {
    expect(upcoming('2026-12-07', [rent({ active: false })])).toBe(0);
    expect(upcoming('2026-12-07', [rent({ kind: 'income', category: 'salary' })])).toBe(0);
    expect(upcoming('2026-12-07', [rent({ startDate: '2027-01-25', lastDate: null })])).toBe(0);
    // A rule with nothing added yet still counts its first day.
    expect(upcoming('2026-12-07', [rent({ startDate: '2026-12-25', lastDate: null })])).toBeCloseTo(300, 9);
  });

  it('counts only the budget’s portfolio', () => {
    const business = rent({ id: 5, portfolioId: 2, amount: 1000 });
    expect(upcoming('2026-12-07', [rent(), business], { ...usd600, portfolioId: 1 })).toBeCloseTo(300, 9);
    expect(upcoming('2026-12-07', [rent(), business], { ...usd600, portfolioId: 2 })).toBeCloseTo(1000, 9);
    expect(upcoming('2026-12-07', [rent(), business])).toBeCloseTo(1300, 9); // all portfolios
  });

  it('prices each bill the way the app will add it: at today’s rate, in the budget’s currency', () => {
    const internet = rent({ id: 6, amount: 45_000, currency: 'SYP' });
    const syp: Budget = { limit: 900_000, currency: 'SYP', portfolioId: null };
    expect(upcoming('2026-12-07', [internet])).toBeCloseTo(300, 9); // 45,000 pounds at 150 in a dollar budget
    expect(upcoming('2026-12-07', [internet], syp)).toBe(45_000); // pounds stay as typed
    expect(upcoming('2026-12-07', [rent()], syp)).toBeCloseTo(45_000, 9); // $300 at 150
    // The app waits for a rate before adding such a bill, so it is not counted yet either.
    expect(upcomingRepeating([internet], '2026-12-07', usd600, market({ sypBuy: null, sypSell: null }))).toBe(0);
    expect(upcoming('2026-12-07', [rent({ currency: 'XYZ' })])).toBe(0);
  });

  it('prices each bill at the sell rate the app adds it at, not the buy rate, when the two differ', () => {
    // The app adds the entry at today's sell rate (runRecurring) and the budget then counts it at that rate:
    // set aside at the buy rate, the bill would make the pace jump on its day.
    const spread = market({ sypBuy: 150, sypSell: 155 });
    const syp: Budget = { limit: 900_000, currency: 'SYP', portfolioId: null };
    expect(upcomingRepeating([rent()], '2026-12-07', syp, spread)).toBeCloseTo(46_500, 9); // $300 at 155, not 45,000 at 150
    const internet = rent({ id: 6, amount: 46_500, currency: 'SYP' });
    expect(upcomingRepeating([internet], '2026-12-07', usd600, spread)).toBeCloseTo(300, 9); // 46,500 pounds at 155, not $310 at 150
    // The rent the app adds on the 25th counts just what was set aside for it.
    const added = flow({ kind: 'expense', date: '2026-12-25', amount: 300, usdRate: 1, sypRate: spread.sypSell, recurringId: 4 });
    expect(budgetStatus([added], '2026-12', syp, spread.sypBuy)!.spent).toBeCloseTo(46_500, 9);
  });

  it('knows day 31 is the last day of a 30-day month', () => {
    const r = rent({ day: 31, startDate: '2026-10-31', lastDate: '2026-10-31' });
    expect(upcoming('2026-11-29', [r])).toBeCloseTo(300, 9); // added on the 30th
    expect(upcoming('2026-11-30', [r])).toBe(0); // the 30th is today: the app adds it
  });

  it('sets nothing aside on the month’s last day', () => {
    const r = rent({ day: 31 });
    expect(upcoming('2026-12-30', [r])).toBeCloseTo(300, 9);
    expect(upcoming('2026-12-31', [r])).toBe(0);
    const s = budgetStatus([groceries], '2026-12', usd600, 150)!;
    const last = budgetPace(s, '2026-12-31', upcoming('2026-12-31', [r]))!;
    expect([last.daysLeft, last.perDay, last.projected]).toEqual([1, 530, null]);
  });

  it('leaves nothing a day when the bills still to come use up what is left', () => {
    const s = budgetStatus([flow({ kind: 'expense', date: '2026-12-03', amount: 350 })], '2026-12', usd600, 150)!;
    const p = budgetPace(s, '2026-12-07', upcoming('2026-12-07', [rent()]))!;
    expect(p.perDay).toBe(0);
    expect(p.projected).toBeCloseTo(300 + (350 / 7) * 31, 9);
  });

  it('does not jump when the app adds the bill', () => {
    const before = budgetStatus([flow({ kind: 'expense', date: '2026-12-02', amount: 240 })], '2026-12', usd600, 150)!;
    const added = flow({ kind: 'expense', date: '2026-12-25', amount: 300, recurringId: 4 });
    const after = budgetStatus([flow({ kind: 'expense', date: '2026-12-02', amount: 250 }), added], '2026-12', usd600, 150)!;
    // The same $10 a day: $300 + $10 × 31 on both days.
    expect(budgetPace(before, '2026-12-24', upcoming('2026-12-24', [rent()]))!.projected).toBeCloseTo(610, 9);
    expect(budgetPace(after, '2026-12-25', upcoming('2026-12-25', [rent({ lastDate: '2026-12-25' })]))!.projected).toBeCloseTo(610, 9);
  });
});

describe('alert line from a percentage', () => {
  it('goes up for "above" and down for "below"', () => {
    expect(valueFromPercent(3600, 3, 'above')).toBeCloseTo(3708, 9);
    expect(valueFromPercent(153, 2, 'below')).toBeCloseTo(149.94, 9);
  });

  it('refuses missing prices, zero or negative percentages, and lines at or below zero', () => {
    expect(valueFromPercent(null, 3, 'above')).toBeNull();
    expect(valueFromPercent(100, 0, 'above')).toBeNull();
    expect(valueFromPercent(100, -5, 'above')).toBeNull();
    expect(valueFromPercent(100, 100, 'below')).toBeNull();
    expect(valueFromPercent(100, null, 'below')).toBeNull();
  });
});
