import { describe, expect, it } from 'vitest';
import type { Asset } from './model';
import { type PriceSource, sourceOf, sourcesInUse, staleSources } from './stale';
import { asset, market, tx } from './test-fixtures';

const now = Date.parse('2026-12-03T12:00:00Z');
const hoursAgo = (h: number) => new Date(now - h * 3600_000).toISOString();
const ok = { failures: 0 };
const failing = { failures: 2 };
const status = (over: Partial<Record<'metals' | 'syp' | 'crypto' | 'stocks', { failures: number; lastOk?: string | null }>>) => ({
  metals: ok,
  syp: ok,
  crypto: ok,
  stocks: ok,
  ...over,
});
const q = (key: string, h: number) => ({ key, fetchedAt: hoursAgo(h) });
/** The prices the values use, by source (what `sourcesInUse` gives). */
const uses = (o: Partial<Record<PriceSource, string[]>>) => new Map(Object.entries(o)) as Map<PriceSource, string[]>;
const all = uses({ metals: ['metal:XAU', 'metal:XAG'], syp: ['syp:USD', 'sygold:21K'], crypto: ['crypto:bitcoin'], stocks: ['stock:SPY'] });

describe('out-of-date prices', () => {
  it('warns when a source keeps failing and its prices are older than its limit', () => {
    // Since the oldest price in use counts, "last update" is the silver price's.
    const quotes = { a: q('metal:XAU', 4), b: q('metal:XAG', 5) };
    expect(staleSources(status({ metals: failing }), quotes, now, all)).toEqual([{ source: 'metals', fetchedAt: hoursAgo(5) }]);
  });

  it('does not warn on one failed fetch, e.g. right after the computer wakes up, before Wi-Fi is back', () => {
    const quotes = { a: q('metal:XAU', 9) };
    expect(staleSources(status({ metals: { failures: 1 } }), quotes, now, all)).toEqual([]);
    expect(staleSources(status({ metals: { failures: 2 } }), quotes, now, all)).toHaveLength(1);
  });

  it('does not warn for a short outage', () => {
    expect(staleSources(status({ metals: failing }), { a: q('metal:XAU', 1) }, now, all)).toEqual([]);
  });

  it('does not warn when the source answers, however old its own date (sp-today on a Friday)', () => {
    expect(staleSources(status({}), { a: q('syp:USD', 40), b: q('metal:XAU', 40) }, now, all)).toEqual([]);
  });

  it('gives the Syrian market a day, and counts its gold prices too', () => {
    expect(staleSources(status({ syp: failing }), { a: q('syp:USD', 20) }, now, all)).toEqual([]);
    expect(staleSources(status({ syp: failing }), { a: q('syp:USD', 20), b: q('sygold:21K', 26) }, now, all)).toEqual([{ source: 'syp', fetchedAt: hoursAgo(26) }]);
  });

  it('says nothing when there are no saved prices at all (first start offline)', () => {
    expect(staleSources(status({ metals: failing, crypto: failing }), {}, now, all)).toEqual([]);
  });

  it('lists the oldest first', () => {
    const quotes = { a: q('metal:XAU', 4), b: q('crypto:bitcoin', 9) };
    expect(staleSources(status({ metals: failing, crypto: failing }), quotes, now, all).map((s) => s.source)).toEqual(['crypto', 'metals']);
  });

  it('judges each price in use on its own, so one that answers cannot hide one that stopped', () => {
    // A delisted stock while SPY and Apple answer; an old bitcoin price next to a stablecoin's fixed $1.
    const quotes = { a: q('stock:SPY', 0), b: q('stock:AAPL', 0), c: q('stock:XYZ', 10), d: q('crypto:tether', 0), e: q('crypto:bitcoin', 6) };
    const inUse = uses({ stocks: ['stock:AAPL', 'stock:XYZ'], crypto: ['crypto:tether', 'crypto:bitcoin'] });
    expect(staleSources(status({ stocks: failing, crypto: failing }), quotes, now, inUse)).toEqual([
      { source: 'stocks', fetchedAt: hoursAgo(10) },
      { source: 'crypto', fetchedAt: hoursAgo(6) },
    ]);
  });

  it('says nothing about saved prices no value uses (a stock sold long ago, a source nothing uses)', () => {
    const quotes = { a: q('stock:SOLD', 900), b: q('stock:AAPL', 1), c: q('crypto:bitcoin', 10) };
    expect(staleSources(status({ stocks: failing, crypto: failing }), quotes, now, uses({ stocks: ['stock:AAPL'] }))).toEqual([]);
  });

  it('leaves out a Syrian-market price the page stopped sending (a city with no euro rate), once sp-today answered without it', () => {
    // sp-today last answered 15 minutes ago, with the dollar and without the euro; then failed twice.
    const quotes = { a: q('syp:USD', 0.25), b: q('syp:EUR', 120) };
    const inUse = uses({ syp: ['syp:USD', 'syp:EUR'] });
    expect(staleSources(status({ syp: { failures: 2, lastOk: hoursAgo(0.25) } }), quotes, now, inUse)).toEqual([]);
    // Its age counts while sp-today has not answered since it was fetched.
    expect(staleSources(status({ syp: { failures: 2, lastOk: hoursAgo(120) } }), quotes, now, inUse)).toEqual([{ source: 'syp', fetchedAt: hoursAgo(120) }]);
  });

  it('still counts a price fetched before its source last answered when that source is asked for each price (a stock)', () => {
    // Every stock in use is asked for, and one that does not come back fails the run: XYZ failed while not in use.
    const quotes = { a: q('stock:AAPL', 0), b: q('stock:XYZ', 10) };
    const inUse = uses({ stocks: ['stock:AAPL', 'stock:XYZ'] });
    expect(staleSources(status({ stocks: { failures: 2, lastOk: hoursAgo(1) } }), quotes, now, inUse)).toEqual([{ source: 'stocks', fetchedAt: hoursAgo(10) }]);
  });
});

describe('which prices the values depend on', () => {
  const sources = (assets: Asset[], m = market()) => [...sourcesInUse(assets, [], m).keys()].sort();
  const gold21 = asset({ type: 'gold', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 0.875 });

  it('always the Syrian market, the others only for assets valued with their live price', () => {
    expect(sources([])).toEqual(['syp']);
    expect(sources([asset({ type: 'silver', symbol: 'XAG' }), asset({ type: 'stock', symbol: 'SPY' }), asset({ type: 'cash', symbol: 'USD' }), asset({ type: 'manual' })])).toEqual([
      'metals',
      'stocks',
      'syp',
    ]);
  });

  it('not for archived assets or ones with a price typed by hand', () => {
    expect(sources([asset({ type: 'crypto', symbol: 'bitcoin', archived: true }), asset({ ...gold21, useManualPrice: true, manualPrice: 100 })])).toEqual(['syp']);
  });

  it('not for assets sold in full, so a stock sold long ago may be delisted without a word', () => {
    const twtr = asset({ type: 'stock', symbol: 'TWTR' });
    const bought = tx(twtr, { quantity: 10, price: 40 });
    const sold = tx(twtr, { kind: 'sell', quantity: 10, price: 54.2, date: '2026-02-01' });
    expect(sourcesInUse([twtr], [bought, sold], market())).toEqual(new Map([['syp', ['syp:USD']]]));
    // While some of it is held, its price is in use.
    expect(sourcesInUse([twtr], [bought, { ...sold, quantity: 4 }], market()).get('stocks')).toEqual(['stock:TWTR']);
  });

  it('follows the valuation: gold at the Syrian market price depends on sp-today, not on world prices', () => {
    expect(sourcesInUse([gold21], [], market({ metalPricing: 'local' }))).toEqual(new Map([['syp', ['syp:USD', 'sygold:21K']]]));
    expect(sources([gold21], market({ metalPricing: 'global' }))).toEqual(['metals', 'syp']);
    // No Syrian gold prices saved yet: gold falls back to the world price.
    expect(sources([gold21], market({ metalPricing: 'local', localGold: {} }))).toEqual(['metals', 'syp']);
  });

  it('lists each price once, and knows which source each one comes from', () => {
    const coins = [asset({ type: 'crypto', symbol: 'bitcoin' }), asset({ type: 'crypto', symbol: 'bitcoin' }), asset({ type: 'cash', symbol: 'EUR' })];
    expect(sourcesInUse(coins, [], market())).toEqual(
      new Map([
        ['syp', ['syp:USD', 'syp:EUR']],
        ['crypto', ['crypto:bitcoin']],
      ]),
    );
    expect(['metal:XAG', 'sygold:18K', 'syp:EUR', 'crypto:tether', 'stock:SPY', 'fx:EUR'].map(sourceOf)).toEqual(['metals', 'syp', 'syp', 'crypto', 'stocks', null]);
  });
});
