import { describe, expect, it } from 'vitest';
import type { Quote } from '../model';
import { DEFAULT_SETTINGS, type Settings } from '../settings';
import { market } from '../test-fixtures';
import { buildMarket, sypPerUnitNow, unitsPerUsdNow, usdPerUnit, usdToSyp } from './market';

const q = (key: string, price: number, over: Partial<Quote> = {}): Quote => ({
  key,
  price,
  bid: null,
  ask: null,
  currency: 'USD',
  source: 'test',
  asOf: null,
  fetchedAt: '2026-12-07T06:00:00Z',
  extra: null,
  ...over,
});
const quotes = (...list: Quote[]) => Object.fromEntries(list.map((x) => [x.key, x]));
const settings = (over: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, ...over });
const sypUsd = q('syp:USD', 153, { bid: 153, ask: 153.5, currency: 'SYP', asOf: '2026-12-07T08:00:00+03:00' });

describe('building the market from saved prices', () => {
  it('reads what the Syrian market pays and asks for dollars and for gold', () => {
    const m = buildMarket(quotes(sypUsd, q('sygold:21K', 15_550, { bid: 15_550, ask: 15_850, currency: 'SYP' })), settings());
    expect(m).toMatchObject({ sypBuy: 153, sypSell: 153.5, sypSource: 'sptoday', sypAsOf: '2026-12-07T08:00:00+03:00' });
    expect(m.sypPer.USD).toEqual({ buy: 153, sell: 153.5 });
    expect(m.localGold['21K']).toEqual({ buy: 15_550, sell: 15_850 });
  });

  it('uses one price for both sides when a quote has no buy/sell split, and the fetch time when it has no date', () => {
    const m = buildMarket(quotes(q('syp:USD', 153, { currency: 'SYP' }), q('syp:EUR', 166, { currency: 'SYP' })), settings());
    expect(m.sypPer.EUR).toEqual({ buy: 166, sell: 166 });
    expect(m).toMatchObject({ sypBuy: 153, sypSell: 153, sypAsOf: '2026-12-07T06:00:00Z' });
  });

  it('files world metals, currencies, coins and stocks under their own keys', () => {
    const m = buildMarket(
      quotes(q('metal:XAU', 3600), q('metal:XAG', 43), q('fx:EUR', 0.92), q('crypto:bitcoin', 60_000), q('stock:SPY', 700)),
      settings({ metalPricing: 'global' }),
    );
    expect(m).toMatchObject({
      xau: 3600,
      xag: 43,
      fx: { EUR: 0.92 },
      crypto: { bitcoin: 60_000 },
      stocks: { SPY: { price: 700, currency: 'USD' } },
      metalPricing: 'global',
    });
  });

  it('uses your own exchange rate when you chose one, the sell rate falling back to the buy rate', () => {
    const own = buildMarket(quotes(sypUsd), settings({ sypSource: 'manual', sypManualBuy: 150, sypManualSell: 151 }));
    expect(own).toMatchObject({ sypBuy: 150, sypSell: 151, sypSource: 'manual', sypAsOf: null });
    const buyOnly = buildMarket(quotes(sypUsd), settings({ sypSource: 'manual', sypManualBuy: 150, sypManualSell: null }));
    expect(buyOnly).toMatchObject({ sypBuy: 150, sypSell: 150 });
  });

  it('falls back to the Syrian market when your own rate is left empty', () => {
    const m = buildMarket(quotes(sypUsd), settings({ sypSource: 'manual', sypManualBuy: null }));
    expect(m).toMatchObject({ sypBuy: 153, sypSell: 153.5, sypSource: 'sptoday' });
  });

  it('has no pound rate before one has been saved', () => {
    expect(buildMarket({}, settings())).toMatchObject({ sypBuy: null, sypSell: null, sypSource: 'none', sypAsOf: null });
  });
});

describe('converting between currencies', () => {
  // Fixture market: the market pays 152.5 SYP for 1 USD and asks 153; 1 USD = 0.9125 EUR; a euro is 165.9 / 167.8 SYP.
  const m = market();

  it('turns pounds into dollars at the rate dollars cost, and dollars into pounds at the rate the market pays', () => {
    expect(usdPerUnit(m, 'USD')).toBe(1);
    expect(usdPerUnit(m, 'SYP')).toBeCloseTo(1 / 153, 15);
    expect(usdToSyp(m, 100)).toBe(15_250);
    expect(usdToSyp(m, null)).toBeNull();
    expect(usdToSyp(market({ sypBuy: null }), 100)).toBeNull();
    expect(usdPerUnit(market({ sypSell: null }), 'SYP')).toBeNull();
  });

  it('values other currencies by the world rate, else by the Syrian market', () => {
    expect(usdPerUnit(m, 'EUR')).toBeCloseTo(1 / 0.9125, 15);
    // Turkish lira only on the Syrian market: 4.5 SYP each, and a dollar costs 153 SYP.
    const syOnly = market({ sypPer: { ...m.sypPer, TRY: { buy: 4.5, sell: 4.6 } } });
    expect(usdPerUnit(syOnly, 'TRY')).toBeCloseTo(4.5 / 153, 15);
    expect(usdPerUnit(m, 'IQD')).toBeNull();
  });

  it('pre-fills forms with today’s rates', () => {
    expect(unitsPerUsdNow(m, 'USD')).toBe(1);
    expect(unitsPerUsdNow(m, 'SYP')).toBe(153);
    expect(unitsPerUsdNow(m, 'EUR')).toBeCloseTo(0.9125, 12);
    expect(unitsPerUsdNow(m, 'IQD')).toBeNull();
    expect(sypPerUnitNow(m, 'SYP')).toBe(1);
    expect(sypPerUnitNow(m, 'USD')).toBe(153);
    expect(sypPerUnitNow(m, 'EUR')).toBe(167.8); // what you pay for a euro
    // A pound sterling has a world rate only, so it goes through dollars.
    expect(sypPerUnitNow(market({ fx: { ...m.fx, GBP: 0.79 } }), 'GBP')).toBeCloseTo((1 / 0.79) * 153, 9);
    expect(sypPerUnitNow(m, 'IQD')).toBeNull();
  });
});
