import { describe, expect, it } from 'vitest';
import type { AssetPrice, Quote } from './model';
import { fetchedOn, priceQuoteKey, priceSeries, todaysPrices } from './priceHistory';
import { asset, market } from './test-fixtures';

const today = '2026-12-06';
const m = market(); // 1 USD = 152.5 SYP (buy) / 153 SYP (sell); local 21K gold 15,550 SYP a gram (buy)
/** Local times, so the tests mean the same thing in every time zone. */
const thisMorning = new Date(2026, 11, 6, 9, 30).toISOString();
const lateLastNight = new Date(2026, 11, 5, 23, 50).toISOString();

function quotes(at: string, keys = ['syp:USD', 'syp:EUR', 'fx:EUR', 'sygold:21K', 'sygold:24K', 'metal:XAU', 'metal:XAG', 'crypto:bitcoin', 'stock:SPY']) {
  return Object.fromEntries(
    keys.map((key): [string, Quote] => [key, { key, price: 1, bid: null, ask: null, currency: 'USD', source: 'test', asOf: null, fetchedAt: at, extra: null }]),
  );
}

const gold21 = asset({ type: 'gold', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 0.875 });
const btc = asset({ type: 'crypto', symbol: 'bitcoin' });
const dollars = asset({ type: 'cash', symbol: 'USD' });
const pounds = asset({ type: 'cash', symbol: 'SYP' });
const euros = asset({ type: 'cash', symbol: 'EUR' });
const flat = asset({ type: 'manual', name: 'Flat', manualPrice: 50_000, priceCurrency: 'USD' });

describe('which saved price an asset follows', () => {
  it('matches how the asset is valued', () => {
    expect(priceQuoteKey(gold21, m)).toBe('sygold:21K');
    expect(priceQuoteKey(asset({ type: 'gold', purity: 0.9 }), m)).toBe('sygold:24K'); // no local 21.6K price: from 24K
    expect(priceQuoteKey(gold21, market({ metalPricing: 'global' }))).toBe('metal:XAU');
    expect(priceQuoteKey(gold21, market({ localGold: {} }))).toBe('metal:XAU');
    expect(priceQuoteKey(asset({ type: 'silver', symbol: 'XAG' }), m)).toBe('metal:XAG');
    expect(priceQuoteKey(btc, m)).toBe('crypto:bitcoin');
    expect(priceQuoteKey(asset({ type: 'stock', symbol: 'spy' }), m)).toBe('stock:SPY');
    expect(priceQuoteKey(dollars, m)).toBe('syp:USD');
    expect(priceQuoteKey(pounds, m)).toBe('syp:USD');
    expect(priceQuoteKey(euros, m)).toBe('syp:EUR');
    expect(priceQuoteKey(asset({ type: 'cash', symbol: 'GBP' }), m)).toBe('fx:GBP');
  });

  it('has none when the price is your own', () => {
    expect(priceQuoteKey(flat, m)).toBeNull();
    expect(priceQuoteKey(asset({ type: 'gold', purity: 0.875, useManualPrice: true, manualPrice: 16_000, priceCurrency: 'SYP' }), m)).toBeNull();
    expect(priceQuoteKey(dollars, market({ sypSource: 'manual' }))).toBeNull(); // dollar rate typed in Settings
  });

  it('reads the local day a price was fetched on', () => {
    expect(fetchedOn({ fetchedAt: thisMorning })).toBe(today);
    expect(fetchedOn({ fetchedAt: lateLastNight })).toBe('2026-12-05');
    expect(fetchedOn({ fetchedAt: 'not a time' })).toBeNull();
  });
});

describe("today's prices to save", () => {
  it('saves the price of one unit in dollars and pounds', () => {
    const rows = todaysPrices([gold21, btc, dollars, euros], quotes(thisMorning), m, today);
    expect(rows).toEqual([
      { assetId: gold21.id, date: today, usd: 15_550 / 153, syp: 15_550 },
      { assetId: btc.id, date: today, usd: 60_889, syp: 60_889 * 152.5 },
      { assetId: dollars.id, date: today, usd: 1, syp: 152.5 },
      { assetId: euros.id, date: today, usd: 1 / 0.9125, syp: 165.9 },
    ]);
  });

  it('skips prices that were not updated today (offline start with yesterday’s prices)', () => {
    expect(todaysPrices([gold21, btc, dollars], quotes(lateLastNight), m, today)).toEqual([]);
    // Only the gold price came in today: only gold is saved.
    const mixed = { ...quotes(lateLastNight), ...quotes(thisMorning, ['sygold:21K']) };
    expect(todaysPrices([gold21, btc], mixed, m, today).map((r) => r.assetId)).toEqual([gold21.id]);
  });

  it('skips assets with no price at all', () => {
    expect(todaysPrices([btc], {}, m, today)).toEqual([]);
    const none = market({ crypto: {} });
    expect(todaysPrices([btc], quotes(thisMorning), none, today)).toEqual([]);
  });

  it('always saves your own price, and never archived assets', () => {
    expect(todaysPrices([flat], {}, m, today)).toEqual([{ assetId: flat.id, date: today, usd: 50_000, syp: 50_000 * 152.5 }]);
    expect(todaysPrices([{ ...btc, archived: true }], quotes(thisMorning), m, today)).toEqual([]);
  });

  it('keeps the dollar price when there is no pound rate', () => {
    const noSyp = market({ sypBuy: null, sypSell: null, sypPer: {}, sypSource: 'none' });
    expect(todaysPrices([btc], quotes(thisMorning), noSyp, today)).toEqual([{ assetId: btc.id, date: today, usd: 60_889, syp: null }]);
  });
});

describe('what the chart draws', () => {
  const row = (date: string, usd: number | null, syp: number | null, assetId = 1): AssetPrice => ({ assetId, date, usd, syp });
  const rows = [row('2026-12-03', 102, 15_600), row('2026-12-01', 100, 15_000), row('2026-12-02', null, 15_300)];

  it('draws the currency asked for, oldest first', () => {
    const usd = priceSeries(gold21, rows, 'USD')!;
    expect(usd).toMatchObject({ kind: 'price', currency: 'USD', canSwitch: true, first: '2026-12-01', last: '2026-12-03', days: 2 });
    expect(usd.points.map((p) => p.value)).toEqual([100, 102]);
    const syp = priceSeries(gold21, rows, 'SYP')!;
    expect(syp.points.map((p) => p.value)).toEqual([15_000, 15_300, 15_600]);
    expect(syp.days).toBe(3);
  });

  it('uses the other currency when the one asked for has no prices', () => {
    expect(priceSeries(btc, [row('2026-12-01', 60_000, null)], 'SYP')).toMatchObject({ currency: 'USD', canSwitch: false, days: 1 });
    expect(priceSeries(gold21, [row('2026-12-01', null, 15_000)], 'USD')).toMatchObject({ currency: 'SYP', canSwitch: false });
  });

  it('draws the dollar rate for US dollars, and nothing for Syrian pounds', () => {
    const rate = priceSeries(dollars, [row('2026-12-01', 1, 150), row('2026-12-02', 1, 152.5)], 'USD')!;
    expect(rate).toMatchObject({ kind: 'dollarRate', currency: 'SYP', canSwitch: false });
    expect(rate.points.map((p) => p.value)).toEqual([150, 152.5]);
    expect(priceSeries(pounds, rows, 'SYP')).toBeNull();
  });

  it('is empty before the first day is saved', () => {
    expect(priceSeries(btc, [], 'USD')).toMatchObject({ points: [], first: null, last: null, days: 0, canSwitch: false });
  });
});
