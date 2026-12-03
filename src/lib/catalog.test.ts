import { describe, expect, it } from 'vitest';
import { COINS, coinById } from './catalog';

describe('crypto coins to pick from', () => {
  it('has Polygon under its current token, POL (not the frozen MATIC prices)', () => {
    expect(coinById('polygon-ecosystem-token')).toEqual({ id: 'polygon-ecosystem-token', symbol: 'POL', name: 'Polygon (ex-MATIC)', binance: 'POLUSDT' });
    expect(COINS.some((c) => c.id === 'matic-network' || c.binance === 'MATICUSDT')).toBe(false);
  });

  it('lists each coin once, with a backup Binance pair named after its symbol', () => {
    expect(new Set(COINS.map((c) => c.id)).size).toBe(COINS.length);
    expect(new Set(COINS.map((c) => c.symbol)).size).toBe(COINS.length);
    for (const c of COINS) {
      expect(c.id, c.symbol).toMatch(/^[a-z0-9-]+$/); // a CoinGecko id
      if (c.binance) expect(c.binance, c.symbol).toBe(`${c.symbol}USDT`);
      else expect(c.stable, `${c.symbol} needs a backup source`).toBe(true);
    }
  });
});
