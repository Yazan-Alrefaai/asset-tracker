import { describe, expect, it } from 'vitest';
import { asset, market, tx } from '../lib/test-fixtures';
import { totalsOf } from './derived';

describe('total value for alerts and the menu bar', () => {
  // Fixture market: the market pays 152.5 SYP for 1 USD; bitcoin is $60,889.
  const m = market();
  const dollars = asset({ type: 'cash', symbol: 'USD' });
  const btc = asset({ type: 'crypto', symbol: 'bitcoin' });
  const unlisted = asset({ type: 'crypto', symbol: 'not-listed' });

  it('adds up everything held, in USD and SYP', () => {
    const t = totalsOf({ assets: [dollars, btc], txs: [tx(dollars, { quantity: 1000 }), tx(btc, { quantity: 0.5, price: 50_000 })] }, m);
    expect(t.usd).toBeCloseTo(1000 + 0.5 * 60_889, 9);
    expect(t.syp).toBeCloseTo((1000 + 0.5 * 60_889) * 152.5, 6);
  });

  it('has no total while anything held has no price, so alerts never fire on half a total', () => {
    const t = totalsOf({ assets: [dollars, unlisted], txs: [tx(dollars, { quantity: 1000 }), tx(unlisted, { quantity: 1, price: 5 })] }, m);
    expect(t).toEqual({ usd: null, syp: null });
  });

  it('leaves out archived assets, even one without a price', () => {
    const oldCoin = { ...unlisted, archived: true };
    const oldBtc = { ...btc, archived: true };
    const t = totalsOf(
      { assets: [dollars, oldCoin, oldBtc], txs: [tx(dollars, { quantity: 1000 }), tx(oldCoin, { quantity: 1, price: 5 }), tx(oldBtc, { quantity: 1 })] },
      m,
    );
    expect(t).toEqual({ usd: 1000, syp: 152_500 });
  });

  it('has no total when nothing is held', () => {
    const soldOut = [tx(dollars, { quantity: 1000 }), tx(dollars, { kind: 'sell', quantity: 1000, date: '2026-02-01' })];
    expect(totalsOf({ assets: [dollars], txs: soldOut }, m)).toEqual({ usd: null, syp: null });
    expect(totalsOf({ assets: [], txs: [] }, m)).toEqual({ usd: null, syp: null });
  });
});
