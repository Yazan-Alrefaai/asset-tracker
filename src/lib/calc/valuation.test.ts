import { describe, expect, it } from 'vitest';
import { asset, market } from '../test-fixtures';
import { hasOwnPrice, liveTradePrice, unitValue } from './valuation';

// Fixture market: the market pays 152.5 SYP for 1 USD and asks 153; 1 USD = 0.9125 EUR; a euro is 165.9 / 167.8 SYP.
const m = market();
const cash = (symbol: string) => asset({ type: 'cash', symbol });

describe('value of one unit of cash', () => {
  it('values a dollar at what the market pays for it, and a pound at what a dollar costs', () => {
    expect(unitValue(cash('USD'), m)).toEqual({ usd: 1, syp: 152.5, basis: 'live' });
    expect(unitValue(cash('SYP'), m)).toEqual({ usd: 1 / 153, syp: 1, basis: 'live' });
  });

  it('values other currencies by the world rate in dollars and by the Syrian market in pounds', () => {
    const eur = unitValue(cash('EUR'), m);
    expect(eur.usd).toBeCloseTo(1 / 0.9125, 15);
    expect(eur.syp).toBe(165.9);
  });

  it('goes through dollars when only one side has a rate', () => {
    // The pound sterling has a world rate only; the Turkish lira a Syrian one only.
    const some = market({ fx: { ...m.fx, GBP: 0.79 }, sypPer: { ...m.sypPer, TRY: { buy: 4.5, sell: 4.6 } } });
    const gbp = unitValue(cash('GBP'), some);
    expect(gbp.usd).toBeCloseTo(1 / 0.79, 15);
    expect(gbp.syp).toBeCloseTo((1 / 0.79) * 152.5, 9);
    const lira = unitValue(cash('TRY'), some);
    expect(lira.usd).toBeCloseTo(4.5 / 153, 15);
    expect(lira.syp).toBe(4.5);
  });

  it('has no value for a currency without any rate', () => {
    expect(unitValue(cash('IQD'), m)).toEqual({ usd: null, syp: null, basis: 'none' });
  });
});

describe('live price of cash for the buy/sell form', () => {
  it('uses the Syrian market’s sell price for a buy and its buy price for a sell', () => {
    const eur = cash('EUR');
    expect(liveTradePrice(eur, m, 'buy', 'SYP')).toBe(167.8);
    expect(liveTradePrice(eur, m, 'sell', 'SYP')).toBe(165.9);
  });

  it('is 1 in its own currency, and goes through the world rate for dollars', () => {
    const eur = cash('EUR');
    expect(liveTradePrice(eur, m, 'buy', 'EUR')).toBe(1);
    expect(liveTradePrice(eur, m, 'sell', 'USD')).toBeCloseTo(1 / 0.9125, 15);
    // Selling pounds for dollars: each pound brings back 1/153 of a dollar.
    expect(liveTradePrice(cash('SYP'), m, 'sell', 'USD')).toBeCloseTo(1 / 153, 15);
  });

  it('prices pounds bought with dollars at what the market pays for a dollar (the other side of selling dollars)', () => {
    const pound = cash('SYP');
    // The market pays 152.5 pounds for a dollar, so each pound bought costs $1/152.5; a sale gets $1/153.
    expect(liveTradePrice(pound, m, 'buy', 'USD')).toBeCloseTo(1 / 152.5, 15);
    expect(liveTradePrice(pound, m, 'buy', 'USD')!).toBeGreaterThan(liveTradePrice(pound, m, 'sell', 'USD')!);
    // One exchange seen from both sides: a dollar sold at the live price buys back exactly a dollar's worth of pounds.
    expect(liveTradePrice(pound, m, 'buy', 'USD')! * liveTradePrice(cash('USD'), m, 'sell', 'SYP')!).toBeCloseTo(1, 12);
    // Paid in another currency, through the dollar.
    expect(liveTradePrice(pound, m, 'buy', 'EUR')).toBeCloseTo((1 / 152.5) * 0.9125, 15);
    expect(liveTradePrice(pound, m, 'sell', 'EUR')).toBeCloseTo((1 / 153) * 0.9125, 15);
    expect(liveTradePrice(pound, market({ sypBuy: null, sypSell: null, sypPer: {} }), 'buy', 'USD')).toBeNull();
  });
});

describe('a price you set yourself', () => {
  it('is what both the value and the live price of the buy/sell form use', () => {
    const house = asset({ type: 'manual', manualPrice: 120_000, priceCurrency: 'USD' });
    const ring = asset({ type: 'gold', unitGrams: 1, purity: 0.875, useManualPrice: true, manualPrice: 104, priceCurrency: 'USD' });
    for (const a of [house, ring]) {
      expect(hasOwnPrice(a)).toBe(true);
      expect(unitValue(a, m).basis).toBe('manual');
      expect(liveTradePrice(a, m, 'buy', 'USD')).toBe(a.manualPrice);
    }
    // A market price, or "my own price" switched on before a price was typed.
    expect(hasOwnPrice(asset({ type: 'gold', unitGrams: 1, purity: 0.875 }))).toBe(false);
    expect(hasOwnPrice(asset({ type: 'gold', useManualPrice: true, manualPrice: null }))).toBe(false);
  });
});
