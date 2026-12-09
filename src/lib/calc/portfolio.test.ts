import { describe, expect, it } from 'vitest';
import type { Asset, Tx } from '../model';
import type { Market } from './market';
import { breakEven, computeHolding, sortHoldings, sortTxs, summarize, txOutcomes, vsAverageCost } from './portfolio';
import { unitValue } from './valuation';

function market(over: Partial<Market> = {}): Market {
  return {
    sypBuy: 152.25,
    sypSell: 152.75,
    sypSource: 'sptoday',
    sypAsOf: null,
    fx: { EUR: 0.9 },
    sypPer: { USD: { buy: 152.25, sell: 152.75 }, EUR: { buy: 165.6, sell: 167.5 } },
    xau: 3561.85,
    xag: 41.1,
    localGold: { '24K': { buy: 17950, sell: 18250 }, '21K': { buy: 15550, sell: 15850 } },
    crypto: { bitcoin: 60000 },
    stocks: { SPY: { price: 700, currency: 'USD' } },
    metalPricing: 'local',
    ...over,
  };
}

let nextId = 1;
function asset(over: Partial<Asset>): Asset {
  return {
    id: nextId++,
    portfolioId: 1,
    type: 'cash',
    name: 'x',
    symbol: 'USD',
    unit: 'unit',
    unitGrams: null,
    purity: null,
    form: '',
    priceCurrency: null,
    manualPrice: null,
    useManualPrice: false,
    location: '',
    notes: '',
    archived: false,
    createdAt: '',
    ...over,
  };
}

function tx(a: Asset, over: Partial<Tx>): Tx {
  return {
    id: nextId++,
    assetId: a.id,
    kind: 'buy',
    date: '2026-01-10',
    quantity: 1,
    price: 1,
    currency: 'USD',
    fees: 0,
    usdRate: 1,
    sypRate: null,
    notes: '',
    createdAt: '',
    ...over,
  };
}

describe('dollars bought with Syrian pounds', () => {
  const usd = asset({ type: 'cash', symbol: 'USD' });
  const txs = [tx(usd, { quantity: 1000, price: 152.75, currency: 'SYP', usdRate: 152.75, sypRate: 152.75 })];
  const h = computeHolding(usd, txs, market());

  it('keeps the cost in both currencies', () => {
    expect(h.quantity).toBe(1000);
    expect(h.costUsd).toBeCloseTo(1000, 6);
    expect(h.costSyp).toBeCloseTo(152_750, 6);
  });

  it('values dollars at the exchange buy rate, so the spread shows as a small SYP loss', () => {
    expect(h.valueUsd).toBe(1000);
    expect(h.valueSyp).toBeCloseTo(152_250, 6);
    expect(h.pnlUsd).toBeCloseTo(0, 6);
    expect(h.pnlSyp).toBeCloseTo(-500, 6);
  });
});

describe('gold 21K jewelry', () => {
  const gold = asset({ type: 'gold', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 21 / 24, form: 'jewelry' });
  // 10 g at 15,000 SYP/g plus 50,000 SYP making charge, when 1 USD = 150 SYP
  const txs = [tx(gold, { quantity: 10, price: 15_000, fees: 50_000, currency: 'SYP', usdRate: 150, sypRate: 150 })];

  it('counts the making charge in the cost', () => {
    const h = computeHolding(gold, txs, market());
    expect(h.costSyp).toBeCloseTo(200_000, 6);
    expect(h.costUsd).toBeCloseTo(200_000 / 150, 6);
  });

  it('uses the Syrian market price per karat when local pricing is on', () => {
    const h = computeHolding(gold, txs, market());
    expect(h.unit.basis).toBe('local');
    expect(h.valueSyp).toBeCloseTo(155_500, 6);
    expect(h.valueUsd).toBeCloseTo(155_500 / 152.75, 6);
  });

  it('uses the world price with purity when global pricing is on', () => {
    const h = computeHolding(gold, txs, market({ metalPricing: 'global' }));
    const expectedUsd = ((10 * 0.875) / 31.1034768) * 3561.85;
    expect(h.unit.basis).toBe('world');
    expect(h.valueUsd).toBeCloseTo(expectedUsd, 6);
    expect(h.valueSyp).toBeCloseTo(expectedUsd * 152.25, 4);
  });

  it('falls back to 24K × purity for karats the market does not list', () => {
    const g18 = asset({ type: 'gold', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 18 / 24 });
    expect(unitValue(g18, market()).syp).toBeCloseTo(17_950 * 0.75, 6);
  });

  it('values coins by their weight', () => {
    const coin = asset({ type: 'gold', symbol: 'XAU', unit: 'coin', unitGrams: 8, purity: 21 / 24 });
    expect(unitValue(coin, market()).syp).toBeCloseTo(8 * 15_550, 6);
  });
});

describe('average cost and sales', () => {
  const btc = asset({ type: 'crypto', symbol: 'bitcoin' });
  const txs = [
    tx(btc, { date: '2026-01-01', quantity: 1, price: 50_000 }),
    tx(btc, { date: '2026-02-01', quantity: 1, price: 70_000 }),
    tx(btc, { date: '2026-03-01', kind: 'sell', quantity: 1, price: 65_000, fees: 100 }),
  ];

  it('uses the average cost for the part that was sold', () => {
    const h = computeHolding(btc, txs, market());
    expect(h.quantity).toBe(1);
    expect(h.costUsd).toBeCloseTo(60_000, 6);
    expect(h.realizedUsd).toBeCloseTo(64_900 - 60_000, 6);
    expect(h.avgCostUsd).toBeCloseTo(60_000, 6);
    expect(h.pnlUsd).toBeCloseTo(0, 6);
    expect(h.oversold).toBe(false);
  });

  it('flags a sale bigger than the holding', () => {
    const h = computeHolding(btc, [tx(btc, { quantity: 1, price: 1 }), tx(btc, { kind: 'sell', quantity: 2, price: 1, date: '2026-01-11' })], market());
    expect(h.oversold).toBe(true);
    expect(h.quantity).toBe(0);
  });

  it('leaves SYP figures empty when the SYP rate of a purchase is unknown', () => {
    const h = computeHolding(btc, txs, market());
    expect(h.costSyp).toBeNull();
    expect(h.pnlSyp).toBeNull();
  });
});

describe('profit taken on big amounts', () => {
  const usd = asset({ type: 'cash', symbol: 'USD' });
  const at = (rate: number) => ({ price: rate, currency: 'SYP', usdRate: rate, sypRate: rate });
  /** 3,000,000 dollars bought with pounds at 160.2, then sold back in 10 lots of 300,000 (the last one at `lastRate`). */
  const roundTrip = (lastRate = 160.2) => [
    tx(usd, { quantity: 3_000_000, date: '2026-01-10', ...at(160.2) }),
    ...Array.from({ length: 10 }, (_, i) => tx(usd, { kind: 'sell', quantity: 300_000, date: `2026-02-${10 + i}`, ...at(i === 9 ? lastRate : 160.2) })),
  ];

  it('is exactly zero after selling at the price paid, not the float noise of millions of pounds', () => {
    const h = computeHolding(usd, roundTrip(), market());
    expect(h.quantity).toBe(0);
    // Each lot leaves up to 2.2e-8 pounds of rounding; the ten added up to 1.2e-7 (2^-23), past the
    // smallest amount a pound figure prints, so the tile read "+SYP 0.000000119" in green.
    expect(h.realizedSyp).toBe(0);
    expect(h.realizedUsd).toBe(0);
    expect(summarize([h])).toMatchObject({ realizedUsd: 0, realizedSyp: 0 });
  });

  it('keeps a real profit, however small next to the amounts', () => {
    // The last lot sold at 160.21: 300,000 × 0.01 = 3,000 pounds more, and still no dollars.
    const h = computeHolding(usd, roundTrip(160.21), market());
    expect(h.realizedSyp).toBeCloseTo(3000, 4);
    expect(h.realizedUsd).toBe(0);
    // A cent on a 50,000-dollar bitcoin.
    const btc = asset({ type: 'crypto', symbol: 'bitcoin' });
    const sold = computeHolding(btc, [tx(btc, { quantity: 1, price: 50_000 }), tx(btc, { kind: 'sell', quantity: 1, price: 50_000.01, date: '2026-01-11' })], market());
    expect(sold.realizedUsd).toBeCloseTo(0.01, 9);
  });

  it('is zero while part is still held, too', () => {
    const h = computeHolding(usd, roundTrip().slice(0, 10), market()); // the last lot not sold yet
    expect(h.quantity).toBeCloseTo(300_000, 6);
    expect(h.realizedSyp).toBe(0);
    expect(h.realizedUsd).toBe(0);
  });
});

describe('selling everything, or more than you hold', () => {
  const m = market({ stocks: { SPY: { price: 100, currency: 'USD' } } });

  it('does not let a later buy fill the gap left by selling more than you held', () => {
    const spy = asset({ type: 'stock', symbol: 'SPY' });
    // A sale of shares whose purchase was never recorded, then a real buy.
    const h = computeHolding(
      spy,
      [tx(spy, { date: '2026-01-01', kind: 'sell', quantity: 10, price: 150 }), tx(spy, { date: '2026-03-01', quantity: 10, price: 100 })],
      m,
    );
    expect(h.oversold).toBe(true);
    expect(h.quantity).toBe(10);
    expect(h.costUsd).toBeCloseTo(1000, 9);
    expect(h.valueUsd).toBeCloseTo(1000, 9);
  });

  it('starts the average cost again from the buys after such a sale', () => {
    const spy = asset({ type: 'stock', symbol: 'SPY' });
    const h = computeHolding(
      spy,
      [
        tx(spy, { date: '2026-01-01', quantity: 1, price: 100 }),
        tx(spy, { date: '2026-02-01', kind: 'sell', quantity: 2, price: 150 }),
        tx(spy, { date: '2026-03-01', quantity: 2, price: 100 }),
      ],
      m,
    );
    expect(h.quantity).toBe(2);
    expect(h.avgCostUsd).toBeCloseTo(100, 9);
    expect(h.pnlUsd).toBeCloseTo(0, 9);
  });

  it('knows the SYP cost again after selling out, even if an earlier buy had no SYP rate', () => {
    const spy = asset({ type: 'stock', symbol: 'SPY' });
    const h = computeHolding(
      spy,
      [
        tx(spy, { date: '2025-01-01', quantity: 1, price: 50, sypRate: null }),
        tx(spy, { date: '2025-06-01', kind: 'sell', quantity: 1, price: 80, sypRate: 130 }),
        tx(spy, { date: '2026-03-01', quantity: 1, price: 100, sypRate: 150 }),
      ],
      m,
    );
    expect(h.costSyp).toBeCloseTo(15_000, 6);
    expect(h.avgCostSyp).toBeCloseTo(15_000, 6);
    expect(h.pnlSyp).toBeCloseTo(100 * 152.25 - 15_000, 6);
    // The first sale's profit stays unknown in pounds: what that share cost in pounds was never known.
    expect(h.realizedSyp).toBeNull();
  });
});

describe('buys and sells on the same day', () => {
  const m = market({ stocks: { SPY: { price: 100, currency: 'USD' } } });

  it('counts that day’s buy first when a sale typed before it is more than you held', () => {
    const spy = asset({ type: 'stock', symbol: 'SPY' });
    const sell = tx(spy, { date: '2026-03-01', kind: 'sell', quantity: 1, price: 120 });
    const buy = tx(spy, { date: '2026-03-01', quantity: 1, price: 100 });
    const h = computeHolding(spy, [sell, buy], m);
    expect(h.oversold).toBe(false);
    expect(h.realizedUsd).toBeCloseTo(20, 9);
    expect(h.quantity).toBe(0);
  });

  it('keeps the order you typed when you held enough to sell first, as when trading old gold for new at the jeweler', () => {
    const ring = asset({ type: 'gold', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 21 / 24, form: 'jewelry' });
    const pounds = { currency: 'SYP', usdRate: 150, sypRate: 150 };
    const list = [
      tx(ring, { date: '2025-01-10', quantity: 10, price: 5_000, ...pounds }),
      // One visit: the old 10 g sold first, then a new 10 g ring bought with a 50,000 making charge.
      tx(ring, { date: '2026-03-01', kind: 'sell', quantity: 10, price: 15_550, ...pounds }),
      tx(ring, { date: '2026-03-01', quantity: 10, price: 15_850, fees: 50_000, ...pounds }),
    ];
    const h = computeHolding(ring, list, market());
    expect(h.oversold).toBe(false);
    expect(h.quantity).toBe(10);
    expect(h.realizedSyp).toBeCloseTo(155_500 - 50_000, 6);
    // The new ring alone: 158,500 for the gold and 50,000 for the making charge.
    expect(h.avgCostSyp).toBeCloseTo(20_850, 6);
    const be = breakEven(ring, list, market())!;
    expect(be.syp!.fees).toBeCloseTo(5_000, 6);
    // The price must still rise about 34%: not "selling at today's price gets back what you paid".
    expect(be.syp!.rise).toBeGreaterThan(0);
    expect(be.syp!.rise).toBeCloseTo((20_850 - 15_550) / 15_550, 12);
  });

  it('brings forward only as many of that day’s buys as the sale needs, in the order you typed them', () => {
    const spy = asset({ type: 'stock', symbol: 'SPY' });
    const h = computeHolding(
      spy,
      [
        tx(spy, { date: '2026-03-01', kind: 'sell', quantity: 1, price: 120 }),
        tx(spy, { date: '2026-03-01', quantity: 1, price: 100 }),
        tx(spy, { date: '2026-03-01', quantity: 1, price: 200 }),
      ],
      m,
    );
    expect(h.oversold).toBe(false);
    expect(h.realizedUsd).toBeCloseTo(20, 9);
    expect(h.quantity).toBe(1);
    expect(h.avgCostUsd).toBeCloseTo(200, 9);
  });

  it('counts each of that day’s buys once when several sales were typed before them', () => {
    const spy = asset({ type: 'stock', symbol: 'SPY' });
    const h = computeHolding(
      spy,
      [
        tx(spy, { date: '2026-03-01', kind: 'sell', quantity: 1, price: 120 }),
        tx(spy, { date: '2026-03-01', kind: 'sell', quantity: 1, price: 130 }),
        tx(spy, { date: '2026-03-01', quantity: 1, price: 100 }),
        tx(spy, { date: '2026-03-01', quantity: 1, price: 110 }),
      ],
      m,
    );
    expect(h.oversold).toBe(false);
    expect(h.quantity).toBe(0);
    expect(h.realizedUsd).toBeCloseTo(20 + 20, 9);
  });

  it('still flags a sale bigger than what you held plus all of that day’s buys', () => {
    const spy = asset({ type: 'stock', symbol: 'SPY' });
    const h = computeHolding(
      spy,
      [tx(spy, { date: '2026-03-01', kind: 'sell', quantity: 3, price: 120 }), tx(spy, { date: '2026-03-01', quantity: 1, price: 100 })],
      m,
    );
    expect(h.oversold).toBe(true);
    expect(h.quantity).toBe(0);
  });

  it('lists a day’s transactions in the order you typed them', () => {
    const spy = asset({ type: 'stock', symbol: 'SPY' });
    const earlier = tx(spy, { date: '2026-02-01', quantity: 1, price: 90 });
    const sell = tx(spy, { date: '2026-03-01', kind: 'sell', quantity: 1, price: 120 });
    const buy = tx(spy, { date: '2026-03-01', quantity: 1, price: 100 });
    expect(sortTxs([buy, sell, earlier]).map((x) => x.id)).toEqual([earlier.id, sell.id, buy.id]);
  });
});

describe('summary', () => {
  it('adds holdings, splits by type in palette order and counts missing prices', () => {
    const m = market();
    const cash = asset({ type: 'cash', symbol: 'USD' });
    const spy = asset({ type: 'stock', symbol: 'SPY' });
    const unknown = asset({ type: 'stock', symbol: 'NOPE' });
    const hs = [
      computeHolding(cash, [tx(cash, { quantity: 300, price: 1, sypRate: 150 })], m),
      computeHolding(spy, [tx(spy, { quantity: 1, price: 600, sypRate: 150 })], m),
      computeHolding(unknown, [tx(unknown, { quantity: 1, price: 10, sypRate: 150 })], m),
    ];
    const s = summarize(hs);
    expect(s.valueUsd).toBeCloseTo(1000, 6);
    expect(s.missing).toBe(1);
    expect(s.slices.map((x) => x.type)).toEqual(['stock', 'cash']);
    expect(s.slices[0].share).toBeCloseTo(0.7, 6);
    expect(s.pnlUsd).toBeCloseTo(100, 6);
    expect(s.pnlPct).toBeCloseTo(100 / 900, 6);
  });

  it('gives each type its own SYP value, so the parts add up to the SYP total', () => {
    const m = market();
    const gold = asset({ type: 'gold', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 21 / 24 });
    const shop = asset({ type: 'manual', name: 'Shop share', manualPrice: 1_000_000, priceCurrency: 'SYP' });
    const cash = asset({ type: 'cash', symbol: 'USD' });
    const s = summarize([
      computeHolding(gold, [tx(gold, { quantity: 10, price: 95, sypRate: 153 })], m),
      computeHolding(shop, [tx(shop, { quantity: 1, price: 900_000, currency: 'SYP', usdRate: 150, sypRate: 150 })], m),
      computeHolding(cash, [tx(cash, { quantity: 100, price: 1, sypRate: 150 })], m),
    ]);
    const syp = Object.fromEntries(s.slices.map((x) => [x.type, x.valueSyp]));
    // Pounds stay pounds: not turned into dollars at the sell rate and back at the buy rate.
    expect(syp.gold).toBeCloseTo(155_500, 6);
    expect(syp.manual).toBeCloseTo(1_000_000, 6);
    expect(syp.cash).toBeCloseTo(100 * 152.25, 6);
    expect(s.slices.reduce((sum, x) => sum + (x.valueSyp ?? 0), 0)).toBeCloseTo(s.valueSyp!, 6);
  });

  it('has no SYP value for a type when one of its holdings has none', () => {
    // Without the rate the market pays for dollars, dollar-priced assets have no SYP value; Syrian gold still has one.
    const m = market({ sypBuy: null });
    const gold = asset({ type: 'gold', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 21 / 24 });
    const btc = asset({ type: 'crypto', symbol: 'bitcoin' });
    const s = summarize([
      computeHolding(gold, [tx(gold, { quantity: 10, price: 95 })], m),
      computeHolding(btc, [tx(btc, { quantity: 0.1, price: 50_000 })], m),
    ]);
    expect(s.slices.find((x) => x.type === 'crypto')!.valueSyp).toBeNull();
    expect(s.slices.find((x) => x.type === 'gold')!.valueSyp).toBeCloseTo(155_500, 6);
  });
});

describe('profit or loss of each transaction', () => {
  it('shows a buy against today’s price (the 31 g gold bar example)', () => {
    // 24K bar, 31 g, paid $4,350 when 1 USD = 153.50 SYP. Today the market pays 17,950 SYP/g and sells USD at 153.50.
    const m = market({ sypBuy: 153, sypSell: 153.5 });
    const bar = asset({ type: 'gold', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 1, form: 'bar' });
    const buy = tx(bar, { quantity: 31, price: 4350 / 31, currency: 'USD', usdRate: 1, sypRate: 153.5, date: '2026-09-24' });
    const o = txOutcomes(bar, [buy], m).get(buy.id)!;
    expect(o.pnlUsd).toBeCloseTo((31 * 17950) / 153.5 - 4350, 6); // ≈ -724.92
    expect(o.pnlUsd!).toBeCloseTo(-724.92, 2);
    expect(o.pctUsd!).toBeCloseTo(-0.1666, 4);
    expect(o.pnlSyp).toBeCloseTo(31 * 17950 - 4350 * 153.5, 6); // -111,275
    expect(o.pnlSyp).toBe(-111_275);

    // Same numbers per gram: price now vs what you paid per gram.
    const per = vsAverageCost(computeHolding(bar, [buy], m));
    expect(per.pnlUsd!).toBeCloseTo(17950 / 153.5 - 4350 / 31, 9); // ≈ -23.38
    expect(per.pnlUsd!).toBeCloseTo(-23.38, 2);
    expect(per.pctUsd!).toBeCloseTo(o.pctUsd!, 12);
    expect(per.pnlSyp!).toBeCloseTo(17950 - (4350 * 153.5) / 31, 9);
  });

  it('gives each buy its own result and counts fees as cost', () => {
    const m = market();
    const spy = asset({ type: 'stock', symbol: 'SPY', unit: 'unit' });
    const cheap = tx(spy, { quantity: 2, price: 500, fees: 10, date: '2026-01-01' });
    const dear = tx(spy, { quantity: 1, price: 800, date: '2026-02-01' });
    const out = txOutcomes(spy, [dear, cheap], m);
    expect(out.get(cheap.id)).toMatchObject({ pnlUsd: 2 * 700 - 1010 });
    expect(out.get(cheap.id)!.pctUsd).toBeCloseTo(390 / 1010, 12);
    expect(out.get(dear.id)).toMatchObject({ pnlUsd: -100, pctUsd: -0.125 });
    // No SYP rate on those days → no SYP result, but USD still works.
    expect(out.get(dear.id)!.pnlSyp).toBeNull();
  });

  it('gives each sell the profit it took, matching the asset total', () => {
    const m = market();
    const spy = asset({ type: 'stock', symbol: 'SPY', unit: 'unit' });
    const list = [
      tx(spy, { quantity: 10, price: 100, date: '2026-01-01', sypRate: 150 }),
      tx(spy, { quantity: 10, price: 200, date: '2026-02-01', sypRate: 150 }),
      tx(spy, { kind: 'sell', quantity: 5, price: 180, fees: 0, date: '2026-03-01', sypRate: 160 }),
      tx(spy, { kind: 'sell', quantity: 5, price: 120, fees: 0, date: '2026-04-01', sypRate: 160 }),
    ];
    const out = txOutcomes(spy, list, m);
    const [, , sell1, sell2] = list;
    // average cost 150 → +30 and −30 per share
    expect(out.get(sell1.id)).toMatchObject({ pnlUsd: 150, pctUsd: 0.2 });
    expect(out.get(sell2.id)).toMatchObject({ pnlUsd: -150, pctUsd: -0.2 });
    // SYP uses each day's rate: proceeds at 160, cost at 150
    expect(out.get(sell1.id)!.pnlSyp).toBeCloseTo(5 * 180 * 160 - 750 * 150, 6);
    const h = computeHolding(spy, list, m);
    expect(out.get(sell1.id)!.pnlUsd! + out.get(sell2.id)!.pnlUsd!).toBeCloseTo(h.realizedUsd, 9);
  });

  it('has no result for a buy without a price today', () => {
    const coin = asset({ type: 'crypto', symbol: 'not-listed' });
    const buy = tx(coin, { quantity: 1, price: 5 });
    expect(txOutcomes(coin, [buy], market()).get(buy.id)).toEqual({ pnlUsd: null, pnlSyp: null, pctUsd: null, pctSyp: null });
    expect(vsAverageCost(computeHolding(coin, [buy], market())).pnlUsd).toBeNull();
  });

  it('has no average-cost comparison once everything is sold', () => {
    const spy = asset({ type: 'stock', symbol: 'SPY', unit: 'unit' });
    const list = [tx(spy, { quantity: 1, price: 100 }), tx(spy, { kind: 'sell', quantity: 1, price: 120, date: '2026-02-01' })];
    expect(vsAverageCost(computeHolding(spy, list, market()))).toEqual({ pnlUsd: null, pnlSyp: null, pctUsd: null, pctSyp: null });
  });
});

describe('break-even price', () => {
  const m = market();
  const ring = asset({ type: 'gold', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 21 / 24, form: 'jewelry' });
  // 10 g at 15,000 SYP/g plus 50,000 SYP making charge, when 1 USD = 150 SYP.
  const bought = tx(ring, { date: '2026-01-10', quantity: 10, price: 15_000, fees: 50_000, currency: 'SYP', usdRate: 150, sypRate: 150 });

  it('is your average cost per gram, making charge included, next to what buyers pay today', () => {
    const be = breakEven(ring, [bought], m)!;
    expect(be.syp!.at).toBeCloseTo(20_000, 9);
    expect(be.syp!.fees).toBeCloseTo(5_000, 9);
    expect(be.syp!.market).toBe(15_550); // the Syrian market's buy price for 21K, not what jewelers ask
    expect(be.syp!.rise).toBeCloseTo((20_000 - 15_550) / 15_550, 12);
    expect(be.usd!.at).toBeCloseTo(200_000 / 150 / 10, 9);
    expect(be.usd!.fees).toBeCloseTo(50_000 / 150 / 10, 9);
    expect(be.usd!.market).toBeCloseTo(15_550 / 152.75, 9);
    expect(be.usd!.rise).toBeCloseTo((200_000 / 150 / 10) / (15_550 / 152.75) - 1, 12);
  });

  it('keeps the same price per gram after selling part of it', () => {
    const sold = tx(ring, { date: '2026-02-01', kind: 'sell', quantity: 4, price: 16_000, currency: 'SYP', usdRate: 152, sypRate: 152 });
    const be = breakEven(ring, [bought, sold], m)!;
    expect(be.syp!.at).toBeCloseTo(20_000, 9);
    expect(be.syp!.fees).toBeCloseTo(5_000, 9);
  });

  it('is below the market price when selling today would be a profit', () => {
    const cheap = tx(ring, { quantity: 1, price: 14_000, currency: 'SYP', usdRate: 150, sypRate: 150 });
    expect(breakEven(ring, [cheap], m)!.syp!.rise).toBeCloseTo(14_000 / 15_550 - 1, 12);
  });

  it('starts again after everything was sold: an old making charge no longer counts', () => {
    const list = [
      bought,
      tx(ring, { date: '2026-02-01', kind: 'sell', quantity: 10, price: 16_000, currency: 'SYP', usdRate: 152, sypRate: 152 }),
      tx(ring, { date: '2026-03-01', quantity: 2, price: 15_800, currency: 'SYP', usdRate: 152, sypRate: 152 }),
    ];
    const be = breakEven(ring, list, m)!;
    expect(be.syp!.at).toBeCloseTo(15_800, 9);
    expect(be.syp!.fees).toBe(0);
  });

  it('has no SYP figures when a buy has no SYP rate', () => {
    const usdBuy = tx(ring, { quantity: 10, price: 95, sypRate: null });
    const be = breakEven(ring, [usdBuy], m)!;
    expect(be.syp).toBeNull();
    expect(be.usd!.at).toBeCloseTo(95, 9);
  });

  it('shows dollars bought with pounds as the exchange rate you need, in pounds only', () => {
    const dollars = asset({ type: 'cash', symbol: 'USD' });
    const be = breakEven(dollars, [tx(dollars, { quantity: 1000, price: 153.5, currency: 'SYP', usdRate: 153.5, sypRate: 153.5 })], m)!;
    expect(be.usd).toBeNull(); // a dollar is always worth a dollar
    expect(be.syp!.at).toBeCloseTo(153.5, 9);
    expect(be.syp!.market).toBe(152.25);
  });

  it('is not shown when nothing is held, when there is no price, or for Syrian pounds', () => {
    const soldOut = [bought, tx(ring, { date: '2026-02-01', kind: 'sell', quantity: 10, price: 16_000, currency: 'SYP', usdRate: 152, sypRate: 152 })];
    expect(breakEven(ring, soldOut, m)).toBeNull();
    const coin = asset({ type: 'crypto', symbol: 'not-listed' });
    expect(breakEven(coin, [tx(coin, { quantity: 1, price: 5, sypRate: 150 })], m)).toBeNull();
    const pounds = asset({ type: 'cash', symbol: 'SYP' });
    expect(breakEven(pounds, [tx(pounds, { quantity: 100_000, price: 1, currency: 'SYP', usdRate: 150, sypRate: 150 })], m)).toBeNull();
  });

  it('is not shown for a price you set yourself: that is your own valuation, not what buyers pay', () => {
    const house = asset({ type: 'manual', name: 'House', manualPrice: 120_000, priceCurrency: 'USD' });
    expect(breakEven(house, [tx(house, { quantity: 1, price: 100_000, sypRate: 150 })], m)).toBeNull();
    const ownPrice = { ...ring, useManualPrice: true, manualPrice: 16_000, priceCurrency: 'SYP' };
    expect(breakEven(ownPrice, [bought], m)).toBeNull();
    // Switched on but left without a price, the market price is used, so the break-even shows.
    const noPriceYet = { ...ring, useManualPrice: true, manualPrice: null };
    expect(breakEven(noPriceYet, [bought], m)!.syp!.market).toBe(15_550);
  });
});

describe('sorting holdings', () => {
  const m = market();
  const mk = (name: string, qty: number, price: number, cost: number) => {
    const a = asset({ name, type: 'stock', symbol: 'SPY', unit: 'unit' });
    const list = [tx(a, { quantity: qty, price: cost })];
    if (qty === 0) list.push(tx(a, { kind: 'sell', quantity: 1, price: cost, date: '2026-02-01' }));
    return computeHolding(a, qty === 0 ? [tx(a, { quantity: 1, price: cost }), list[1]] : list, { ...m, stocks: { SPY: { price, currency: 'USD' } } });
  };
  const big = mk('Big', 10, 700, 600); // value 7000, P/L +1000 (16.7%)
  const small = mk('Small', 1, 700, 800); // value 700, P/L −100
  const sold = mk('Sold', 0, 700, 100);
  const coin = asset({ name: 'Coin', type: 'crypto', symbol: 'nope' });
  const noPrice = computeHolding(coin, [tx(coin, { quantity: 1, price: 5 })], m); // held, but no price today

  it('sorts by value, profit, percent or name, and flips direction', () => {
    expect(sortHoldings([small, big], 'value', 'desc').map((h) => h.asset.name)).toEqual(['Big', 'Small']);
    expect(sortHoldings([big, small], 'value', 'asc').map((h) => h.asset.name)).toEqual(['Small', 'Big']);
    expect(sortHoldings([big, small], 'pnl', 'asc').map((h) => h.asset.name)).toEqual(['Small', 'Big']);
    expect(sortHoldings([small, big], 'pnlPct', 'desc').map((h) => h.asset.name)).toEqual(['Big', 'Small']);
    expect(sortHoldings([small, big], 'name', 'asc').map((h) => h.asset.name)).toEqual(['Big', 'Small']);
  });

  it('keeps sold-out assets last and missing prices after real numbers, either way', () => {
    for (const dir of ['asc', 'desc'] as const) {
      const names = sortHoldings([sold, noPrice, small, big], 'value', dir).map((h) => h.asset.name);
      expect(names.slice(-1)).toEqual(['Sold']);
      expect(names[2]).toBe('Coin');
    }
  });
});
