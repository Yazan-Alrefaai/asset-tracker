import { describe, expect, it } from 'vitest';
import type { Snapshot } from '../model';
import { asset, market, tx } from '../test-fixtures';
import { gainBetween, perfPoint, perfSeries, rangeStart, rangeView, todayChange } from './performance';
import { computeHolding, summarize, type Summary } from './portfolio';

function snap(date: string, valueUsd: number, costUsd: number, over: Partial<Snapshot> = {}): Snapshot {
  return {
    date,
    portfolioId: 0,
    valueUsd,
    costUsd,
    valueSyp: valueUsd * 150,
    costSyp: costUsd * 150,
    realizedUsd: 0,
    realizedSyp: 0,
    ...over,
  };
}

describe('range start', () => {
  const today = '2026-11-27';
  it('goes back a week, a month, three months or a year', () => {
    expect(rangeStart('1W', today)).toBe('2026-11-20');
    expect(rangeStart('1M', today)).toBe('2026-10-27');
    expect(rangeStart('3M', today)).toBe('2026-08-27');
    expect(rangeStart('1Y', today)).toBe('2025-11-27');
    expect(rangeStart('ALL', today)).toBeNull();
  });

  it('keeps to real days at month ends and across years', () => {
    expect(rangeStart('1M', '2026-03-31')).toBe('2026-02-28');
    expect(rangeStart('1M', '2028-03-31')).toBe('2028-02-29');
    expect(rangeStart('3M', '2026-01-15')).toBe('2025-10-15');
    expect(rangeStart('1W', '2026-01-03')).toBe('2025-12-27');
  });
});

describe('gains leave out money added or taken out', () => {
  it('a price move is a gain', () => {
    const [a, b] = perfSeries([snap('2026-11-01', 1000, 1000), snap('2026-11-02', 1100, 1000)], 0, 'USD');
    expect(gainBetween(a, b)).toEqual({ amount: 100, pct: 0.1, from: '2026-11-01', to: '2026-11-02' });
  });

  it('buying more is not a gain', () => {
    const [a, b] = perfSeries([snap('2026-11-01', 1000, 1000), snap('2026-11-02', 1500, 1500)], 0, 'USD');
    expect(gainBetween(a, b).amount).toBe(0);
  });

  it('selling is not a loss: the profit moves from value to "taken"', () => {
    // Held 1,200 bought for 1,000; sold half at today's price: value 600, cost 500, profit taken 100.
    const pts = perfSeries([snap('2026-11-01', 1200, 1000), snap('2026-11-02', 600, 500, { realizedUsd: 100, realizedSyp: 15_000 })], 0, 'USD');
    expect(gainBetween(pts[0], pts[1]).amount).toBe(0);
  });

  it('works in SYP, and estimates SYP cost for snapshots saved before 0.3', () => {
    const old = snap('2026-11-01', 1000, 1000, { valueSyp: 150_000, costSyp: null, realizedUsd: null, realizedSyp: null });
    const now = snap('2026-11-02', 1000, 1000, { valueSyp: 155_000, costSyp: 150_000 });
    const [a, b] = perfSeries([old, now], 0, 'SYP');
    expect(a.invested).toBe(150_000);
    expect(gainBetween(a, b).amount).toBe(5_000);
  });

  it('skips days without an SYP value and keeps portfolios apart', () => {
    const list = [snap('2026-11-01', 1, 1, { valueSyp: null }), snap('2026-11-02', 2, 2), snap('2026-11-02', 9, 9, { portfolioId: 2 })];
    expect(perfSeries(list, 0, 'SYP').map((p) => p.date)).toEqual(['2026-11-02']);
    expect(perfSeries(list, 2, 'USD').map((p) => p.value)).toEqual([9]);
  });
});

describe('ranges and today', () => {
  const today = '2026-11-27';
  const pts = perfSeries(
    [
      snap('2026-10-20', 900, 1000),
      snap('2026-10-27', 950, 1000),
      snap('2026-11-20', 1000, 1000),
      snap('2026-11-26', 1050, 1000),
      snap('2026-11-27', 1100, 1200), // bought 200 more today and it went up 50
    ],
    0,
    'USD',
  );

  it('measures a range from the day on or before its start', () => {
    const w = rangeView(pts, '1W', today);
    expect(w.shown.map((p) => p.date)).toEqual(['2026-11-20', '2026-11-26', '2026-11-27']);
    expect(w.change).toMatchObject({ amount: (1100 - 1200) - (1000 - 1000), from: '2026-11-20' });
    const m = rangeView(pts, '1M', today);
    expect(m.change).toMatchObject({ from: '2026-10-27', amount: (1100 - 1200) - (950 - 1000) });
  });

  it('starts "All" at the first day recorded', () => {
    expect(rangeView(pts, 'ALL', today).change).toMatchObject({ from: '2026-10-20', amount: -100 - -100 });
  });

  it('has no change with fewer than two days', () => {
    expect(rangeView([], '1M', today)).toEqual({ shown: [], change: null });
    expect(rangeView(pts.slice(-1), '1W', today).change).toBeNull();
  });

  it('compares today’s live totals with the last day before today', () => {
    const c = todayChange(pts, { date: today, value: 1110, invested: 1200 }, today)!;
    expect(c.from).toBe('2026-11-26');
    expect(c.amount).toBe((1110 - 1200) - (1050 - 1000));
    expect(c.pct).toBeCloseTo(-140 / 1050, 12);
    expect(todayChange(pts.slice(-1), { date: today, value: 1, invested: 1 }, today)).toBeNull();
    expect(todayChange(pts, null, today)).toBeNull();
  });
});

describe('today’s live point', () => {
  const m = market({ stocks: { SPY: { price: 100, currency: 'USD' } } });
  const today = '2026-12-07';
  // Yesterday's snapshot as recordSnapshots saves it, with the same prices as today.
  const yesterday = (s: Summary): Snapshot => ({
    date: '2026-12-06',
    portfolioId: 0,
    valueUsd: s.valueUsd,
    costUsd: s.costUsd,
    valueSyp: s.valueSyp,
    costSyp: s.costSyp,
    realizedUsd: s.realizedUsd,
    realizedSyp: s.realizedSyp,
  });
  const expectNoChange = (s: Summary) => {
    for (const cur of ['USD', 'SYP'] as const) {
      const c = todayChange(perfSeries([yesterday(s)], 0, cur), perfPoint(today, s, cur), today);
      expect(c!.amount).toBeCloseTo(0, 6);
    }
  };

  it('shows no change when nothing moved, even though a sale has no SYP profit', () => {
    // Bitcoin bought without an SYP rate and sold since, so the profit taken is unknown in pounds.
    const btc = asset({ type: 'crypto', symbol: 'bitcoin' });
    const spy = asset({ type: 'stock', symbol: 'SPY' });
    const s = summarize([
      computeHolding(
        btc,
        [
          tx(btc, { date: '2026-11-20', quantity: 0.1, price: 50_000, sypRate: null }),
          tx(btc, { date: '2026-12-01', kind: 'sell', quantity: 0.1, price: 60_000, sypRate: 153 }),
        ],
        m,
      ),
      computeHolding(spy, [tx(spy, { date: '2026-11-20', quantity: 10, price: 90, sypRate: 150 })], m),
    ]);
    expect(s.realizedSyp).toBeNull();
    expect(s.costSyp).not.toBeNull();
    expectNoChange(s);
  });

  it('shows no change when nothing moved, even though a buy still held has no SYP rate', () => {
    const spy = asset({ type: 'stock', symbol: 'SPY' });
    const s = summarize([computeHolding(spy, [tx(spy, { quantity: 10, price: 90, sypRate: null })], m)]);
    expect(s.costSyp).toBeNull();
    expectNoChange(s);
  });

  it('works out a saved day exactly as the daily series does', () => {
    const old = snap('2026-11-01', 1000, 900, { valueSyp: 150_000, costSyp: null, realizedUsd: 50, realizedSyp: null });
    expect(perfPoint(old.date, old, 'USD')).toEqual(perfSeries([old], 0, 'USD')[0]);
    expect(perfPoint(old.date, old, 'SYP')).toEqual(perfSeries([old], 0, 'SYP')[0]);
    // In pounds: cost and profit taken are estimated at that day's own rate (150,000 ÷ 1,000 = 150).
    expect(perfPoint(old.date, old, 'SYP')).toEqual({
      date: '2026-11-01',
      value: 150_000,
      invested: 900 * 150 - 50 * 150,
      costEstimated: true,
      realizedEstimated: true,
    });
  });

  it('says which pound figures of a day are estimated', () => {
    const real = snap(today, 1000, 900);
    expect(perfPoint(today, real, 'SYP')).toMatchObject({ costEstimated: false, realizedEstimated: false });
    expect(perfPoint(today, { ...real, costSyp: null }, 'SYP')).toMatchObject({ costEstimated: true, realizedEstimated: false });
    expect(perfPoint(today, { ...real, realizedSyp: null }, 'SYP')).toMatchObject({ costEstimated: false, realizedEstimated: true });
  });

  it('has no SYP change for today when only one of the two days has a real pound cost', () => {
    // Yesterday: SYP 3,000 bought for SYP 1,000. Today the same, plus a $5 buy saved without an SYP rate,
    // so the cost of what is held is no longer known in pounds and is estimated at today's rate (150).
    // Nothing moved: the gap between the old rate and today's is not a gain or a loss.
    const prev = perfSeries([snap('2026-12-06', 20, 10, { valueSyp: 3000, costSyp: 1000 })], 0, 'SYP');
    const now = perfPoint(today, snap(today, 25, 15, { valueSyp: 3750, costSyp: null }), 'SYP');
    expect(todayChange(prev, now, today)).toBeNull();
    // The other way round (the rate filled in since yesterday's day was saved) neither.
    const before = perfSeries([snap('2026-12-06', 25, 15, { valueSyp: 3750, costSyp: null })], 0, 'SYP');
    expect(todayChange(before, perfPoint(today, snap(today, 25, 15, { valueSyp: 3750, costSyp: 1750 }), 'SYP'), today)).toBeNull();
    // Dollars are always known, so the dollar change stays.
    const usd = todayChange(perfSeries([snap('2026-12-06', 20, 10)], 0, 'USD'), perfPoint(today, snap(today, 25, 15), 'USD'), today);
    expect(usd!.amount).toBe(0);
  });

  it('has no SYP change for today when a sale saved today has no SYP rate', () => {
    // Yesterday the profit taken was known in pounds (0); today a sale without an SYP rate makes it unknown.
    const prev = perfSeries([snap('2026-12-06', 20, 10, { valueSyp: 3000, costSyp: 1000, realizedSyp: 0 })], 0, 'SYP');
    const now = perfPoint(today, snap(today, 10, 5, { valueSyp: 1500, costSyp: 500, realizedUsd: 5, realizedSyp: null }), 'SYP');
    expect(todayChange(prev, now, today)).toBeNull();
  });

  it('keeps the SYP change when both days estimate the same figures', () => {
    const prev = perfSeries([snap('2026-12-06', 25, 15, { valueSyp: 3750, costSyp: null })], 0, 'SYP');
    const now = perfPoint(today, snap(today, 30, 15, { valueSyp: 4500, costSyp: null }), 'SYP');
    // Both days estimate the cost at their own rate (150): $5 more value is SYP 750.
    expect(todayChange(prev, now, today)!.amount).toBeCloseTo(750, 9);
  });

  it('has no SYP point without an SYP value', () => {
    expect(perfPoint(today, snap(today, 1000, 900, { valueSyp: null }), 'SYP')).toBeNull();
  });
});
