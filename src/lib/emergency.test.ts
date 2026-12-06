import { describe, expect, it } from 'vitest';
import { computeHolding } from './calc/portfolio';
import { averageSpending, emergencyStatus, ownSpending, type EmergencySettings } from './emergency';
import type { Asset, Tx } from './model';
import { asset, flow, market, tx } from './test-fixtures';

const today = '2026-12-06';
const m = market(); // 1 USD = 152.5 SYP (buy) / 153 SYP (sell)

function holding(a: Asset, txs: Tx[], mk = m) {
  return computeHolding(a, txs, mk);
}
function cash(symbol: string, quantity: number, over: Partial<Asset> = {}) {
  const a = asset({ type: 'cash', symbol, ...over });
  return holding(a, [tx(a, { quantity, price: 1, currency: symbol === 'SYP' ? 'SYP' : 'USD', usdRate: symbol === 'SYP' ? 150 : 1 })]);
}
const own = (over: Partial<EmergencySettings> = {}): EmergencySettings => ({
  emergencyMonths: 6,
  emergencyMonthly: null,
  emergencyCurrency: 'USD',
  ...over,
});

describe('average monthly spending', () => {
  it('averages the full months before this one and ignores income', () => {
    const s = averageSpending(
      [
        flow({ kind: 'expense', date: '2026-10-01', amount: 400 }),
        flow({ kind: 'expense', date: '2026-10-20', amount: 200 }),
        flow({ kind: 'expense', date: '2026-11-05', amount: 1000 }),
        flow({ kind: 'income', date: '2026-11-01', amount: 9000 }),
        flow({ kind: 'expense', date: '2026-12-02', amount: 5000 }), // this month: not over yet
      ],
      today,
    )!;
    expect(s.months).toEqual(['2026-10', '2026-11']);
    expect(s.usd).toBeCloseTo(800, 9);
    expect(s.syp).toBeCloseTo(800 * 150, 6);
  });

  it('is unknown before the first full month is over', () => {
    expect(averageSpending([flow({ kind: 'expense', date: '2026-12-01', amount: 100 })], today)).toBeNull();
    expect(averageSpending([flow({ kind: 'income', date: '2026-11-01', amount: 100 })], today)).toBeNull();
    expect(averageSpending([], today)).toBeNull();
  });

  it('skips months with no expenses instead of counting them as spending nothing', () => {
    const s = averageSpending(
      [
        flow({ kind: 'expense', date: '2026-08-03', amount: 600 }),
        flow({ kind: 'income', date: '2026-09-01', amount: 900 }), // September: income only
        flow({ kind: 'expense', date: '2026-11-03', amount: 900 }),
      ],
      today,
    )!;
    expect(s.months).toEqual(['2026-08', '2026-11']);
    expect(s.usd).toBeCloseTo(750, 9);
  });

  it('leaves out a first month that was only partly recorded', () => {
    const late = [
      flow({ kind: 'expense', date: '2026-10-20', amount: 100 }), // started on the 20th
      flow({ kind: 'expense', date: '2026-11-04', amount: 900 }),
    ];
    expect(averageSpending(late, today)!.months).toEqual(['2026-11']);
    expect(averageSpending(late, today)!.usd).toBeCloseTo(900, 9);

    // Started early in the month: the whole month counts.
    const early = [flow({ kind: 'expense', date: '2026-10-07', amount: 100 }), flow({ kind: 'expense', date: '2026-11-04', amount: 900 })];
    expect(averageSpending(early, today)!.months).toEqual(['2026-10', '2026-11']);

    // An income on the 1st means recording started then, even if the first expense came later.
    const fromIncome = [flow({ kind: 'income', date: '2026-10-01', amount: 1 }), ...late];
    expect(averageSpending(fromIncome, today)!.months).toEqual(['2026-10', '2026-11']);

    // The only full month there is still counts, even if partial.
    expect(averageSpending([flow({ kind: 'expense', date: '2026-11-25', amount: 300 })], today)!.months).toEqual(['2026-11']);
  });

  it('averages at most the last 6 months', () => {
    const flows = ['2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].map((mo, i) =>
      flow({ kind: 'expense', date: `${mo}-01`, amount: (i + 1) * 100 }),
    );
    const s = averageSpending(flows, today)!;
    expect(s.months).toEqual(['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']);
    expect(s.usd).toBeCloseTo((400 + 500 + 600 + 700 + 800 + 900) / 6, 9);
  });

  it('has no SYP average when an entry has no SYP rate for its day', () => {
    const s = averageSpending([flow({ kind: 'expense', date: '2026-11-02', amount: 100, sypRate: null })], today)!;
    expect(s.usd).toBe(100);
    expect(s.syp).toBeNull();
  });
});

describe('own monthly amount', () => {
  it('converts like the rest of the app (dollars at the buy rate, pounds at the sell rate)', () => {
    expect(ownSpending(500, 'USD', m)).toEqual({ kind: 'own', amount: 500, currency: 'USD', usd: 500, syp: 500 * 152.5 });
    expect(ownSpending(153_000, 'SYP', m)).toMatchObject({ usd: 1000, syp: 153_000 });
  });

  it('cannot compare an amount in pounds without a dollar rate', () => {
    expect(ownSpending(153_000, 'SYP', { sypBuy: null, sypSell: null })).toMatchObject({ usd: null, syp: 153_000 });
    expect(ownSpending(500, 'USD', { sypBuy: null, sypSell: null })).toMatchObject({ usd: 500, syp: null });
  });
});

describe('emergency fund', () => {
  const spending = [flow({ kind: 'expense', date: '2026-11-03', amount: 1000 })]; // $1,000 a month

  it('counts only cash, and says how much more reaches the goal', () => {
    const gold = asset({ type: 'gold', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 0.875 });
    const hs = [cash('USD', 4000), holding(gold, [tx(gold, { quantity: 100, price: 100 })])];
    const st = emergencyStatus(hs, spending, own(), m, today);
    expect(st.cashUsd).toBe(4000);
    expect(st.cashCount).toBe(1);
    expect(st.monthsCovered).toBeCloseTo(4, 9);
    expect(st.targetUsd).toBe(6000);
    expect(st.shortUsd).toBe(2000);
    expect(st.level).toBe('building');
  });

  it('adds pounds at the rate an exchange office would pay', () => {
    const st = emergencyStatus([cash('USD', 1000), cash('SYP', 306_000)], spending, own(), m, today);
    expect(st.cashUsd).toBeCloseTo(3000, 9); // 306,000 ÷ 153
    expect(st.level).toBe('building');
    expect(st.monthsCovered).toBeCloseTo(3, 9);
  });

  it('is thin under 3 months and reached at the goal', () => {
    expect(emergencyStatus([cash('USD', 2900)], spending, own(), m, today).level).toBe('thin');
    const done = emergencyStatus([cash('USD', 6000)], spending, own(), m, today);
    expect(done.level).toBe('reached');
    expect(done.shortUsd).toBe(0);
    expect(emergencyStatus([cash('USD', 3000)], spending, own({ emergencyMonths: 3 }), m, today).level).toBe('reached');
    expect(emergencyStatus([cash('USD', 11_000)], spending, own({ emergencyMonths: 12 }), m, today)).toMatchObject({ level: 'building', shortUsd: 1000 });
  });

  it('uses the own amount instead of the expenses when one is set', () => {
    const st = emergencyStatus([cash('USD', 3000)], spending, own({ emergencyMonthly: 500 }), m, today);
    expect(st.spending).toMatchObject({ kind: 'own', usd: 500 });
    expect(st.monthsCovered).toBeCloseTo(6, 9);
    expect(st.level).toBe('reached');
  });

  it('gives the same months for pounds against pounds, whatever the rate', () => {
    // 1,530,000 SYP of cash against 153,000 SYP a month is 10 months.
    const st = emergencyStatus([cash('SYP', 1_530_000)], [], own({ emergencyMonthly: 153_000, emergencyCurrency: 'SYP' }), m, today);
    expect(st.monthsCovered).toBeCloseTo(10, 9);
  });

  it('is unknown, not infinite, without spending or without a dollar rate', () => {
    const none = emergencyStatus([cash('USD', 3000)], [], own(), m, today);
    expect(none).toMatchObject({ spending: null, monthsCovered: null, targetUsd: null, shortUsd: null, level: 'unknown' });
    const noRate = emergencyStatus([cash('USD', 3000)], [], own({ emergencyMonthly: 100_000, emergencyCurrency: 'SYP' }), { sypBuy: null, sypSell: null }, today);
    expect(noRate.monthsCovered).toBeNull();
    expect(noRate.level).toBe('unknown');
  });

  it('shows zero months with no cash at all', () => {
    const st = emergencyStatus([], spending, own(), m, today);
    expect(st).toMatchObject({ cashUsd: 0, cashCount: 0, monthsCovered: 0, shortUsd: 6000, level: 'thin' });
  });

  it('reports cash with no rate as missing instead of counting it as zero', () => {
    const noEur = market({ fx: {}, sypPer: {} });
    const eur = asset({ type: 'cash', symbol: 'EUR' });
    const hs = [holding(eur, [tx(eur, { quantity: 1000, price: 1, currency: 'EUR', usdRate: 0.9 })], noEur), cash('USD', 2000)];
    const st = emergencyStatus(hs, spending, own(), noEur, today);
    expect(st.missing).toBe(1);
    expect(st.cashCount).toBe(2);
    expect(st.cashUsd).toBe(2000);
  });

  it('never counts cash sold beyond what was held', () => {
    const a = asset({ type: 'cash', symbol: 'USD' });
    const over = holding(a, [tx(a, { quantity: 100, price: 1 }), tx(a, { kind: 'sell', date: '2026-02-01', quantity: 300, price: 1 })]);
    const st = emergencyStatus([over], spending, own(), m, today);
    expect(st.cashUsd).toBe(0);
    expect(st.cashCount).toBe(0);
  });

  it('falls back to a 6-month goal when the stored one is not allowed', () => {
    const st = emergencyStatus([cash('USD', 1000)], spending, own({ emergencyMonths: 7 as never }), m, today);
    expect(st.target).toBe(6);
  });
});
