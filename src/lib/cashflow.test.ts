import { describe, expect, it } from 'vitest';
import {
  builtInCategories,
  byCategory,
  COMPARE_RECORDED_BY_DAY,
  customCategories,
  filterFlows,
  firstDate,
  flowSyp,
  flowUsd,
  inPeriod,
  isBuiltInCategory,
  matchesSearch,
  monthlySeries,
  monthsInPeriod,
  monthsWithData,
  normalizeFlowMoney,
  normalizeSearch,
  parsePeriod,
  periodChange,
  periodToString,
  previousPeriod,
  shiftMonth,
  sortNewestFirst,
  summarizeFlows,
  yearsWithData,
} from './cashflow';
import { flow } from './test-fixtures';

describe('cash flow money', () => {
  it('values USD entries as they are, and in SYP at that day’s rate', () => {
    const f = flow({ amount: 500, currency: 'USD', usdRate: 1, sypRate: 150 });
    expect(flowUsd(f)).toBe(500);
    expect(flowSyp(f)).toBe(75_000);
  });

  it('values SYP entries exactly in SYP, and in USD at that day’s rate', () => {
    const f = flow({ amount: 1_530_000, currency: 'SYP', usdRate: 153, sypRate: 153 });
    expect(flowUsd(f)).toBeCloseTo(10_000, 6);
    expect(flowSyp(f)).toBe(1_530_000);
  });

  it('converts other currencies through their USD rate', () => {
    // 1 USD = 0.9 EUR that day, 1 USD = 150 SYP
    const f = flow({ amount: 90, currency: 'EUR', usdRate: 0.9, sypRate: 150 });
    expect(flowUsd(f)).toBeCloseTo(100, 9);
    expect(flowSyp(f)).toBeCloseTo(15_000, 6);
  });

  it('has no SYP value when the day’s SYP rate is unknown', () => {
    expect(flowSyp(flow({ amount: 10, currency: 'USD', sypRate: null }))).toBeNull();
    expect(flowSyp(flow({ amount: 10, currency: 'USD', sypRate: 0 }))).toBeNull();
  });

  it('never divides by zero for a broken rate', () => {
    expect(flowUsd(flow({ amount: 10, usdRate: 0 }))).toBe(10);
  });

  it('turns old Syrian pounds and old-pound rates into new ones', () => {
    expect(normalizeFlowMoney('SYP_OLD', 1_500_000, 15_300)).toEqual({ currency: 'SYP', amount: 15_000, sypRate: 153 });
    expect(normalizeFlowMoney('USD', 200, 153)).toEqual({ currency: 'USD', amount: 200, sypRate: 153 });
    expect(normalizeFlowMoney('SYP', 15_000, null)).toEqual({ currency: 'SYP', amount: 15_000, sypRate: null });
  });
});

describe('periods', () => {
  it('moves months across year boundaries', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-11', -11)).toBe('2025-12');
    expect(shiftMonth('2026-05', 0)).toBe('2026-05');
    expect(shiftMonth('2026-03', -27)).toBe('2023-12');
  });

  it('round-trips periods through strings and rejects junk', () => {
    for (const p of [{ kind: 'all' }, { kind: 'month', key: '2026-11' }, { kind: 'year', key: '2026' }] as const) {
      expect(parsePeriod(periodToString(p))).toEqual(p);
    }
    expect(parsePeriod('m:2026-1')).toEqual({ kind: 'all' });
    expect(parsePeriod('nonsense', { kind: 'month', key: '2026-11' })).toEqual({ kind: 'month', key: '2026-11' });
  });

  it('matches dates to months and years', () => {
    expect(inPeriod('2026-11-30', { kind: 'month', key: '2026-11' })).toBe(true);
    expect(inPeriod('2026-12-01', { kind: 'month', key: '2026-11' })).toBe(false);
    expect(inPeriod('2026-01-01', { kind: 'year', key: '2026' })).toBe(true);
    expect(inPeriod('2025-12-31', { kind: 'year', key: '2026' })).toBe(false);
    expect(inPeriod('1999-01-01', { kind: 'all' })).toBe(true);
  });

  it('counts months for per-month averages', () => {
    const today = '2026-11-27';
    expect(monthsInPeriod({ kind: 'month', key: '2026-11' }, [], today)).toBe(1);
    expect(monthsInPeriod({ kind: 'year', key: '2026' }, [], today)).toBe(11);
    expect(monthsInPeriod({ kind: 'year', key: '2025' }, [], today)).toBe(12);
    expect(monthsInPeriod({ kind: 'all' }, [{ date: '2026-02-10' }, { date: '2025-12-01' }], today)).toBe(12);
    expect(monthsInPeriod({ kind: 'all' }, [], today)).toBe(1);
  });

  it('counts a year’s months from when recording started, like “all” does', () => {
    const today = '2026-12-07';
    const flows = [{ date: '2026-11-03' }, { date: '2026-12-02' }];
    // Started in November: this year has 2 months of data, not 12.
    expect(monthsInPeriod({ kind: 'year', key: '2026' }, flows, today)).toBe(2);
    expect(monthsInPeriod({ kind: 'year', key: '2026' }, flows, today)).toBe(monthsInPeriod({ kind: 'all' }, flows, today));
    // A past year counts from the first entry to December.
    expect(monthsInPeriod({ kind: 'year', key: '2025' }, [{ date: '2025-12-20' }, ...flows], today)).toBe(1);
    expect(monthsInPeriod({ kind: 'year', key: '2025' }, [{ date: '2025-04-01' }, ...flows], today)).toBe(9);
    // Recording that started in an earlier year covers the whole year (up to this month for this year).
    expect(monthsInPeriod({ kind: 'year', key: '2026' }, [{ date: '2024-07-15' }, ...flows], today)).toBe(12);
    expect(monthsInPeriod({ kind: 'year', key: '2025' }, [{ date: '2024-07-15' }, ...flows], today)).toBe(12);
    // A year before recording started, or still to come, is never less than one month.
    expect(monthsInPeriod({ kind: 'year', key: '2024' }, flows, today)).toBe(1);
    expect(monthsInPeriod({ kind: 'year', key: '2027' }, flows, today)).toBe(1);
  });
});

describe('comparing with the period before', () => {
  const today = '2026-12-07';
  const ids = (list: { id: number }[] | undefined) => list?.map((f) => f.id);
  const oct1 = flow({ id: 1, date: '2026-10-02', amount: 100 });
  const oct2 = flow({ id: 2, date: '2026-10-20', amount: 50 });
  const nov1 = flow({ id: 3, date: '2026-11-05', amount: 200 });
  const nov2 = flow({ id: 4, date: '2026-11-25', amount: 100 });
  const dec1 = flow({ id: 5, date: '2026-12-03', amount: 80 });
  const all = [oct1, oct2, nov1, nov2, dec1];

  it('finds the oldest entry', () => {
    expect(firstDate(all)).toBe('2026-10-02');
    expect(firstDate([])).toBeNull();
  });

  it('compares a month that is over with the whole month before', () => {
    const before = previousPeriod(all, { kind: 'month', key: '2026-11' }, today)!;
    expect(before.period).toEqual({ kind: 'month', key: '2026-10' });
    expect(before.sameDays).toBe(false);
    expect(ids(before.flows)).toEqual([1, 2]);
  });

  it('compares this month with the same days of the month before', () => {
    const before = previousPeriod(all, { kind: 'month', key: '2026-12' }, today)!;
    expect(before.period).toEqual({ kind: 'month', key: '2026-11' });
    expect(before.sameDays).toBe(true);
    expect(ids(before.flows)).toEqual([3]); // 1–7 November, not the 25th
    // On the 30th of March, the whole of a 28-day February counts.
    const feb = [flow({ id: 6, date: '2026-01-15' }), flow({ id: 7, date: '2026-02-28' })];
    expect(ids(previousPeriod(feb, { kind: 'month', key: '2026-03' }, '2026-03-30')?.flows)).toEqual([7]);
  });

  it('goes back across the new year', () => {
    const dec = [flow({ id: 8, date: '2025-12-01' }), flow({ id: 9, date: '2026-01-04' })];
    const before = previousPeriod(dec, { kind: 'month', key: '2026-01' }, '2026-01-10')!;
    expect(before.period).toEqual({ kind: 'month', key: '2025-12' });
    expect(ids(before.flows)).toEqual([8]);
  });

  it('compares years the same way', () => {
    const years = [
      flow({ id: 10, date: '2024-01-03' }),
      flow({ id: 11, date: '2025-03-01' }),
      flow({ id: 12, date: '2025-12-20' }),
      flow({ id: 13, date: '2026-05-05' }),
    ];
    const running = previousPeriod(years, { kind: 'year', key: '2026' }, today)!;
    expect(running.period).toEqual({ kind: 'year', key: '2025' });
    expect(running.sameDays).toBe(true);
    expect(ids(running.flows)).toEqual([11]); // up to 7 December 2025
    const past = previousPeriod(years, { kind: 'year', key: '2025' }, today)!;
    expect(past.period).toEqual({ kind: 'year', key: '2024' });
    expect(past.sameDays).toBe(false);
    expect(ids(past.flows)).toEqual([10]);
  });

  it('has nothing to compare with for “all” or when the period before has no entries', () => {
    expect(previousPeriod(all, { kind: 'all' }, today)).toBeNull();
    expect(previousPeriod(all, { kind: 'month', key: '2026-10' }, today)).toBeNull(); // nothing in September
    expect(previousPeriod([], { kind: 'month', key: '2026-12' }, today)).toBeNull();
    // November has entries, but none in its first 7 days.
    expect(previousPeriod([oct1, nov2, dec1], { kind: 'month', key: '2026-12' }, today)).toBeNull();
  });

  it('does not compare with a period whose recording started after its first week', () => {
    expect(COMPARE_RECORDED_BY_DAY).toBe(7);
    // Recording started on 20 November: the month before December was only partly recorded.
    const late = [flow({ date: '2026-11-20' }), flow({ date: '2026-11-25' }), flow({ date: '2026-12-02' })];
    expect(previousPeriod(late, { kind: 'month', key: '2026-12' }, '2026-12-28')).toBeNull();
    // Started on the 7th: close enough to the start of the month.
    const onTime = [flow({ date: '2026-11-07' }), flow({ date: '2026-12-02' })];
    expect(previousPeriod(onTime, { kind: 'month', key: '2026-12' }, today)).not.toBeNull();
    // A year needs recording from its first week of January.
    const y = (first: string) => previousPeriod([flow({ date: first }), flow({ date: '2026-01-05' })], { kind: 'year', key: '2026' }, today);
    expect(y('2025-01-07')).not.toBeNull();
    expect(y('2025-01-08')).toBeNull();
  });

  it('gives the change in income and expenses as a share, and what was kept as a difference', () => {
    const now = summarizeFlows([flow({ kind: 'income', amount: 1100 }), flow({ kind: 'expense', amount: 560 })]);
    const before = summarizeFlows([flow({ kind: 'income', amount: 1000 }), flow({ kind: 'expense', amount: 500 })]);
    const c = periodChange(now, before, 'USD');
    expect(c.income).toBeCloseTo(0.1, 12);
    expect(c.expense).toBeCloseTo(0.12, 12);
    expect(c.net).toBeCloseTo(40, 9);
    expect(c.netCurrency).toBe('USD');
    // Less spent this time: a negative change, worded the same way.
    expect(periodChange(before, now, 'USD').expense).toBeCloseTo(-60 / 560, 12);
  });

  it('has no share for something the period before did not have', () => {
    const c = periodChange(summarizeFlows([flow({ kind: 'income', amount: 900 })]), summarizeFlows([flow({ kind: 'expense', amount: 50 })]), 'USD');
    expect(c.income).toBeNull();
    expect(c.expense).toBe(-1);
    expect(c.net).toBe(950);
  });

  it('works in pounds when they are the main currency and both periods have them', () => {
    // The pound fell from 150 to 160: the same $500 spent is 6.7% more in pounds.
    const now = summarizeFlows([flow({ kind: 'expense', amount: 500, sypRate: 160 })]);
    const before = summarizeFlows([flow({ kind: 'expense', amount: 500, sypRate: 150 })]);
    expect(periodChange(now, before, 'SYP').expense).toBeCloseTo(5_000 / 75_000, 12);
    expect(periodChange(now, before, 'SYP')).toMatchObject({ net: -5000, netCurrency: 'SYP' });
    expect(periodChange(now, before, 'USD').expense).toBe(0);
    // One entry without an SYP rate: that figure falls back to dollars.
    const noRate = summarizeFlows([flow({ kind: 'expense', amount: 500, sypRate: null })]);
    expect(periodChange(now, noRate, 'SYP')).toMatchObject({ expense: 0, net: 0, netCurrency: 'USD' });
  });

  it('says nothing changed when the same money was kept, however big the amounts', () => {
    // $4,000,000 kept both months at 145.7, this month as $4,000,000.10 in and $0.10 out: 582,800,000 pounds
    // each time, but the two sums differ by 1.2e-7 pounds of rounding ("-SYP 0.000000119 vs last month").
    const now = summarizeFlows([flow({ kind: 'income', amount: 4_000_000.1, sypRate: 145.7 }), flow({ kind: 'expense', amount: 0.1, sypRate: 145.7 })]);
    const before = summarizeFlows([flow({ kind: 'income', amount: 4_000_000, sypRate: 145.7 })]);
    expect(periodChange(now, before, 'SYP')).toMatchObject({ net: 0, netCurrency: 'SYP' });
    // A real difference stays: a cent more kept is 1.457 pounds.
    const more = summarizeFlows([flow({ kind: 'income', amount: 4_000_000.11, sypRate: 145.7 }), flow({ kind: 'expense', amount: 0.1, sypRate: 145.7 })]);
    expect(periodChange(more, before, 'SYP').net).toBeCloseTo(1.457, 6);
  });
});

describe('filtering and lists', () => {
  const salary = flow({ id: 1, kind: 'income', category: 'salary', date: '2026-11-01', amount: 800, portfolioId: 1 });
  const rent = flow({ id: 2, kind: 'expense', category: 'housing', date: '2026-11-03', amount: 200, portfolioId: 1 });
  const shop = flow({ id: 3, kind: 'expense', category: 'Shop supplies', date: '2026-10-20', amount: 50, portfolioId: 2 });
  const gen = flow({ id: 4, kind: 'expense', category: 'Generator', date: '2026-11-03', amount: 20, portfolioId: 1 });
  const gen2 = flow({ id: 5, kind: 'expense', category: 'Generator', date: '2025-06-03', amount: 20, portfolioId: 1 });
  const all = [salary, rent, shop, gen, gen2];

  it('filters by portfolio, period, kind and category', () => {
    expect(filterFlows(all, { portfolioId: 'all', period: { kind: 'month', key: '2026-11' } }).map((f) => f.id)).toEqual([1, 2, 4]);
    expect(filterFlows(all, { portfolioId: 2, period: { kind: 'all' } }).map((f) => f.id)).toEqual([3]);
    expect(filterFlows(all, { portfolioId: 'all', period: { kind: 'year', key: '2026' }, kind: 'expense' }).map((f) => f.id)).toEqual([2, 3, 4]);
    expect(filterFlows(all, { portfolioId: 'all', period: { kind: 'all' }, category: 'Generator' }).map((f) => f.id)).toEqual([4, 5]);
  });

  it('sorts newest first, and the last added first on the same day', () => {
    expect(sortNewestFirst(all).map((f) => f.id)).toEqual([4, 2, 1, 3, 5]);
  });

  it('lists months and years that have data, newest first', () => {
    expect(monthsWithData(all)).toEqual(['2026-11', '2026-10', '2025-06']);
    expect(yearsWithData(all)).toEqual(['2026', '2025']);
  });

  it('suggests the user’s own categories, most used first', () => {
    expect(customCategories(all, 'expense')).toEqual(['Generator', 'Shop supplies']);
    expect(customCategories(all, 'income')).toEqual([]);
  });

  it('knows the built-in categories of each kind', () => {
    expect(builtInCategories('income')).toContain('salary');
    expect(builtInCategories('expense')).toContain('food');
    expect(isBuiltInCategory('expense', 'salary')).toBe(false);
    expect(isBuiltInCategory('income', 'other')).toBe(true);
    expect(isBuiltInCategory('expense', 'other')).toBe(true);
  });
});

describe('totals', () => {
  it('adds income and expenses at each day’s own rate', () => {
    const s = summarizeFlows([
      flow({ kind: 'income', amount: 1000, currency: 'USD', sypRate: 150 }),
      flow({ kind: 'income', amount: 306_000, currency: 'SYP', usdRate: 153, sypRate: 153 }),
      flow({ kind: 'expense', amount: 450, currency: 'USD', sypRate: 152 }),
    ]);
    expect(s.incomeUsd).toBeCloseTo(3000, 6);
    expect(s.expenseUsd).toBeCloseTo(450, 6);
    expect(s.netUsd).toBeCloseTo(2550, 6);
    expect(s.incomeSyp).toBeCloseTo(150_000 + 306_000, 6);
    expect(s.expenseSyp).toBeCloseTo(68_400, 6);
    expect(s.netSyp).toBeCloseTo(387_600, 6);
    expect(s.savingsRate).toBeCloseTo(0.85, 9);
    expect(s.incomeCount).toBe(2);
    expect(s.expenseCount).toBe(1);
  });

  it('shows a negative net and savings rate when spending more than earning', () => {
    const s = summarizeFlows([flow({ kind: 'income', amount: 100 }), flow({ kind: 'expense', amount: 150 })]);
    expect(s.netUsd).toBe(-50);
    expect(s.savingsRate).toBe(-0.5);
  });

  it('keeps nothing when everything that came in went out, however big the amounts', () => {
    // $3,750,000 in and the same out at 145.7: 546,375,000 pounds each way, but the sums differ by
    // 1.2e-7 pounds of rounding, which the net used to show as "+SYP 0.000000119" in green.
    const s = summarizeFlows([
      flow({ kind: 'income', amount: 3_750_000, sypRate: 145.7 }),
      flow({ kind: 'expense', amount: 2_625_000, sypRate: 145.7 }),
      flow({ kind: 'expense', amount: 750_000, sypRate: 145.7 }),
      flow({ kind: 'expense', amount: 375_000, sypRate: 145.7 }),
    ]);
    expect(s.netUsd).toBe(0);
    expect(s.netSyp).toBe(0);
    expect(s.savingsRate).toBe(0);
    // A cent kept is still kept.
    const cent = summarizeFlows([flow({ kind: 'income', amount: 3_750_000.01, sypRate: 145.7 }), flow({ kind: 'expense', amount: 3_750_000, sypRate: 145.7 })]);
    expect(cent.netUsd).toBeCloseTo(0.01, 6);
    expect(cent.netSyp).toBeCloseTo(1.457, 4);
  });

  it('has no savings rate without income, and no SYP totals when a rate is missing', () => {
    const s = summarizeFlows([flow({ kind: 'expense', amount: 10, sypRate: null })]);
    expect(s.savingsRate).toBeNull();
    expect(s.expenseSyp).toBeNull();
    expect(s.netSyp).toBeNull();
    expect(s.incomeSyp).toBe(0);
  });

  it('is all zeros for no entries', () => {
    expect(summarizeFlows([])).toEqual({
      incomeUsd: 0,
      expenseUsd: 0,
      netUsd: 0,
      incomeSyp: 0,
      expenseSyp: 0,
      netSyp: 0,
      savingsRate: null,
      incomeCount: 0,
      expenseCount: 0,
    });
  });

  it('groups by category with shares of the kind’s total', () => {
    const slices = byCategory(
      [
        flow({ kind: 'expense', category: 'food', amount: 300 }),
        flow({ kind: 'expense', category: 'housing', amount: 500 }),
        flow({ kind: 'expense', category: 'food', amount: 200 }),
        flow({ kind: 'income', category: 'salary', amount: 9999 }),
      ],
      'expense',
    );
    expect(slices.map((s) => [s.category, s.usd, s.count])).toEqual([
      ['food', 500, 2],
      ['housing', 500, 1],
    ]);
    expect(slices.reduce((a, s) => a + s.share, 0)).toBeCloseTo(1, 12);
    expect(byCategory([], 'income')).toEqual([]);
  });

  it('builds a monthly series with empty months as zero', () => {
    const pts = monthlySeries(
      [
        flow({ kind: 'income', date: '2026-11-01', amount: 800 }),
        flow({ kind: 'expense', date: '2026-11-15', amount: 300 }),
        flow({ kind: 'expense', date: '2026-09-02', amount: 100, sypRate: null }),
        flow({ kind: 'income', date: '2025-01-01', amount: 5 }), // outside the window
      ],
      '2026-11',
      3,
    );
    expect(pts.map((p) => p.month)).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(pts.map((p) => [p.incomeUsd, p.expenseUsd, p.netUsd])).toEqual([
      [0, 100, -100],
      [0, 0, 0],
      [800, 300, 500],
    ]);
    expect(pts[0].expenseSyp).toBeNull();
    expect(pts[1].incomeSyp).toBe(0);
  });
});

describe('search', () => {
  const gen = flow({ note: 'مُولِّدة الحارة – أمبيرات', category: 'bills', amount: 25_000 });
  const salary = flow({ note: 'November salary', category: 'salary', kind: 'income', amount: 900 });

  it('finds Arabic however it is typed', () => {
    expect(matchesSearch(gen, 'مولده', 'Bills & utilities')).toBe(true); // ة typed as ه, no diacritics
    expect(matchesSearch(gen, 'امبيرات', 'Bills & utilities')).toBe(true); // أ typed as ا
    expect(matchesSearch(gen, 'الحارة امبيرات', 'Bills & utilities')).toBe(true); // every word, any order
    expect(matchesSearch(gen, 'بنزين', 'Bills & utilities')).toBe(false);
  });

  it('finds by category as shown, by note, and by amount (Arabic digits too)', () => {
    expect(matchesSearch(salary, 'SALARY', 'Salary')).toBe(true);
    expect(matchesSearch(gen, 'utilities', 'Bills & utilities')).toBe(true);
    expect(matchesSearch(gen, 'فواتير', 'فواتير وخدمات')).toBe(true);
    expect(matchesSearch(gen, '25,000', 'x')).toBe(true);
    expect(matchesSearch(gen, '٢٥٠٠٠', 'x')).toBe(true);
    expect(matchesSearch(salary, '901', 'Salary')).toBe(false);
  });

  it('matches everything for an empty search', () => {
    expect(matchesSearch(gen, '   ', 'x')).toBe(true);
    expect(normalizeSearch('  آإأٱ  ى ة ـ ')).toBe('اااا ي ه');
  });
});
