import { describe, expect, it } from 'vitest';
import { computeHolding } from './calc/portfolio';
import { asset, market, tx } from './test-fixtures';
import { computeZakat, defaultIncluded, NISAB_GOLD_GRAMS, NISAB_SILVER_GRAMS, ZAKAT_RATE } from './zakat';

const base = { basis: 'gold' as const, includeJewelry: true, overrides: {}, debts: 0, debtsCurrency: 'USD' };

function holdingsFor(...pairs: [ReturnType<typeof asset>, number][]) {
  const m = market();
  return pairs.map(([a, qty]) => computeHolding(a, [tx(a, { quantity: qty, price: 1 })], m));
}

describe('nisab', () => {
  it('uses 85 g of the Syrian 24K price for gold and 595 g of world silver', () => {
    const m = market();
    const z = computeZakat([], m, base);
    expect(z.nisab.gold.syp).toBeCloseTo(17950 * NISAB_GOLD_GRAMS, 6);
    expect(z.nisab.gold.usd).toBeCloseTo((17950 * NISAB_GOLD_GRAMS) / 153, 6);
    expect(z.nisab.silver.usd).toBeCloseTo((41.37 / 31.1034768) * NISAB_SILVER_GRAMS, 6);
    expect(z.nisabUsd).toBe(z.nisab.gold.usd);
  });

  it('uses the world gold price when world pricing is chosen', () => {
    const z = computeZakat([], market({ metalPricing: 'global' }), base);
    expect(z.nisab.gold.usd).toBeCloseTo((3575.1 / 31.1034768) * NISAB_GOLD_GRAMS, 6);
  });

  it('says "unknown" while there are no metal prices', () => {
    const z = computeZakat([], market({ xau: null, xag: null, localGold: {} }), base);
    expect(z.nisabUsd).toBeNull();
    expect(z.reachesNisab).toBeNull();
    expect(z.dueUsd).toBe(0);
  });
});

describe('zakat due', () => {
  it('is 2.5% of everything zakatable when it reaches the nisab', () => {
    const cash = asset({ type: 'cash', symbol: 'USD' });
    const z = computeZakat(holdingsFor([cash, 20_000]), market(), base);
    expect(z.reachesNisab).toBe(true);
    expect(z.totalUsd).toBe(20_000);
    expect(z.dueUsd).toBeCloseTo(20_000 * ZAKAT_RATE, 6);
    expect(z.dueSyp).toBeCloseTo(20_000 * 152.5 * ZAKAT_RATE, 6);
  });

  it('is zero below the nisab', () => {
    const cash = asset({ type: 'cash', symbol: 'USD' });
    const z = computeZakat(holdingsFor([cash, 1_000]), market(), base);
    expect(z.reachesNisab).toBe(false);
    expect(z.dueUsd).toBe(0);
    expect(z.dueSyp).toBe(0);
  });

  it('can reach the lower silver nisab when gold would not', () => {
    const cash = asset({ type: 'cash', symbol: 'USD' });
    const h = holdingsFor([cash, 2_000]);
    expect(computeZakat(h, market(), base).reachesNisab).toBe(false);
    expect(computeZakat(h, market(), { ...base, basis: 'silver' }).reachesNisab).toBe(true);
  });

  it('subtracts debts first, in any currency', () => {
    const cash = asset({ type: 'cash', symbol: 'USD' });
    const z = computeZakat(holdingsFor([cash, 20_000]), market(), { ...base, debts: 153_000, debtsCurrency: 'SYP' });
    expect(z.debtsUsd).toBeCloseTo(1000, 6);
    expect(z.netUsd).toBeCloseTo(19_000, 6);
    expect(z.dueUsd).toBeCloseTo(19_000 * ZAKAT_RATE, 6);
  });

  it('never goes negative when debts are bigger than wealth', () => {
    const cash = asset({ type: 'cash', symbol: 'USD' });
    const z = computeZakat(holdingsFor([cash, 500]), market(), { ...base, debts: 10_000 });
    expect(z.netUsd).toBe(0);
    expect(z.reachesNisab).toBe(false);
  });

  it('takes debts in pounds off the pound total as they are, without a trip through dollars', () => {
    const cash = asset({ type: 'cash', symbol: 'USD' });
    const z = computeZakat(holdingsFor([cash, 20_000]), market(), { ...base, debts: 153_000, debtsCurrency: 'SYP' });
    expect(z.totalSyp).toBeCloseTo(20_000 * 152.5, 6);
    // Not 153,000 ÷ 153 × 152.5 = 152,500, which would lose the buy/sell spread.
    expect(z.netSyp).toBeCloseTo(20_000 * 152.5 - 153_000, 6);
    expect(z.dueSyp).toBeCloseTo((20_000 * 152.5 - 153_000) * ZAKAT_RATE, 6);
  });

  it('leaves the result unknown while the debts’ currency has no rate, instead of ignoring the debts', () => {
    const m = market({ sypBuy: null, sypSell: null, sypPer: {} }); // the pound rate is not loaded yet
    const cash = asset({ type: 'cash', symbol: 'USD' });
    const h = [computeHolding(cash, [tx(cash, { quantity: 20_000, price: 1 })], m)];
    const z = computeZakat(h, m, { ...base, basis: 'silver', debts: 3_000_000, debtsCurrency: 'SYP' });
    expect(z.nisabUsd).not.toBeNull(); // only the debts are missing
    expect(z.debtsUsd).toBeNull();
    expect(z.netUsd).toBeNull();
    expect(z.netSyp).toBeNull();
    expect(z.reachesNisab).toBeNull();
    expect(z.dueUsd).toBe(0);
    expect(z.goldGramsDue + z.silverGramsDue).toBe(0);
  });

  it('does not count zakat on the whole wealth when debts bigger than it have no rate', () => {
    const cash = asset({ type: 'cash', symbol: 'USD' });
    const z = computeZakat(holdingsFor([cash, 20_000]), market(), { ...base, debts: 1_000_000_000, debtsCurrency: 'IQD' });
    expect(z.reachesNisab).toBeNull();
    expect(z.dueUsd).toBe(0);
  });

  it('is below the nisab whatever the debts when the wealth already is', () => {
    const cash = asset({ type: 'cash', symbol: 'USD' });
    const z = computeZakat(holdingsFor([cash, 1_000]), market(), { ...base, debts: 5_000, debtsCurrency: 'IQD' });
    expect(z.reachesNisab).toBe(false);
  });
});

describe('what counts', () => {
  const ring = asset({ type: 'gold', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 21 / 24, form: 'jewelry' });
  const bar = asset({ type: 'gold', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 1, form: 'bar' });
  const car = asset({ type: 'manual', name: 'Car', manualPrice: 8000, priceCurrency: 'USD' });

  it('counts money, gold, crypto and stocks, but not a car by default', () => {
    expect(defaultIncluded(bar, true)).toBe(true);
    expect(defaultIncluded(car, true)).toBe(false);
    const z = computeZakat(holdingsFor([bar, 100], [car, 1]), market(), base);
    const carRow = z.rows.find((r) => r.holding.asset.id === car.id)!;
    expect(carRow).toMatchObject({ included: false, reason: 'type' });
  });

  it('leaves out worn jewelry when the user chooses that', () => {
    const z = computeZakat(holdingsFor([ring, 100], [bar, 100]), market(), { ...base, includeJewelry: false });
    expect(z.rows.find((r) => r.holding.asset.id === ring.id)).toMatchObject({ included: false, reason: 'jewelry' });
    expect(z.totalSyp).toBeCloseTo(100 * 17950, 6);
  });

  it('lets the user switch any asset on or off', () => {
    const z = computeZakat(holdingsFor([bar, 100], [car, 1]), market(), {
      ...base,
      overrides: { [String(bar.id)]: false, [String(car.id)]: true },
    });
    expect(z.rows.find((r) => r.holding.asset.id === bar.id)).toMatchObject({ included: false, reason: 'override' });
    expect(z.rows.find((r) => r.holding.asset.id === car.id)).toMatchObject({ included: true, reason: 'override' });
    expect(z.totalUsd).toBeCloseTo(8000, 6);
  });

  it('gives zakat in kind: 2.5% of the pure gold grams', () => {
    const z = computeZakat(holdingsFor([ring, 100], [bar, 100]), market(), base);
    expect(z.reachesNisab).toBe(true);
    expect(z.goldGramsDue).toBeCloseTo((100 * 0.875 + 100) * ZAKAT_RATE, 6);
    expect(z.restInMoney).toBe(false); // only gold: all of it can be given as gold
  });

  it('says when part of the zakat is for other wealth and is paid in money', () => {
    const cash = asset({ type: 'cash', symbol: 'USD' });
    const z = computeZakat(holdingsFor([bar, 100], [cash, 500]), market(), base);
    expect(z.reachesNisab).toBe(true);
    expect(z.restInMoney).toBe(true);
    // The grams in kind cover the gold only: their value is less than the whole zakat.
    const goldUsdPerGram = z.rows.find((r) => r.holding.asset.id === bar.id)!.valueUsd! / 100;
    expect(z.goldGramsDue * goldUsdPerGram).toBeLessThan(z.dueUsd);
    expect(z.dueUsd - z.goldGramsDue * goldUsdPerGram).toBeCloseTo(500 * ZAKAT_RATE, 6);
  });

  it('lowers the part in kind by the same share when debts are subtracted', () => {
    const all = computeZakat(holdingsFor([bar, 200]), market(), base);
    const half = all.totalUsd / 2;
    const z = computeZakat(holdingsFor([bar, 200]), market(), { ...base, debts: half });
    expect(z.netUsd).toBeCloseTo(half, 6);
    expect(z.goldGramsDue).toBeCloseTo(all.goldGramsDue / 2, 6);
    expect(z.dueUsd).toBeCloseTo(all.dueUsd / 2, 6);
  });

  it('gives nothing in kind below the nisab', () => {
    const z = computeZakat(holdingsFor([bar, 10]), market(), base);
    expect(z.reachesNisab).toBe(false);
    expect([z.goldGramsDue, z.silverGramsDue, z.restInMoney]).toEqual([0, 0, false]);
  });

  it('skips assets that have no price yet instead of counting them as zero', () => {
    const coin = asset({ type: 'crypto', symbol: 'unknown-coin' });
    const z = computeZakat(holdingsFor([coin, 5]), market(), base);
    expect(z.rows[0]).toMatchObject({ included: false, reason: 'noPrice' });
  });
});
