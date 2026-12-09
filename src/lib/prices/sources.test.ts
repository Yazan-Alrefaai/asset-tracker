import { beforeEach, describe, expect, it, vi } from 'vitest';

const http = vi.hoisted(() => ({ httpJson: vi.fn() }));
vi.mock('../http', () => ({ httpJson: http.httpJson }));

import {
  fetchBinance,
  fetchCoinGecko,
  fetchHistoricalUsdRate,
  fetchYahoo,
  parseBinance,
  parseCoinGecko,
  parseErApi,
  parseFrankfurter,
  parseGoldApi,
  parseSwissquote,
  parseYahoo,
} from './sources';

describe('price source parsers', () => {
  it('gold-api.com', () => {
    const q = parseGoldApi({ name: 'Gold', price: 3561.850098, symbol: 'XAU', updatedAt: '2026-11-26T08:33:17Z' }, 'XAU');
    expect(q).toMatchObject({ key: 'metal:XAU', price: 3561.850098, currency: 'USD', asOf: '2026-11-26T08:33:17Z' });
    expect(() => parseGoldApi({ error: 'x' }, 'XAU')).toThrow();
  });

  it('Swissquote uses the mid of the prime spread', () => {
    const q = parseSwissquote(
      [
        {
          ts: 1795640000000,
          spreadProfilePrices: [
            { spreadProfile: 'premium', bid: 3566.0, ask: 3567.0 },
            { spreadProfile: 'prime', bid: 3566.034, ask: 3566.696 },
          ],
        },
      ],
      'XAU',
    );
    expect(q.price).toBeCloseTo((3566.034 + 3566.696) / 2, 6);
    expect(q.bid).toBe(3566.034);
  });

  it('CoinGecko skips coins without a price', () => {
    const qs = parseCoinGecko({ bitcoin: { usd: 60598, usd_24h_change: -1.5 }, ethereum: {} }, ['bitcoin', 'ethereum']);
    expect(qs).toHaveLength(1);
    expect(qs[0]).toMatchObject({ key: 'crypto:bitcoin', price: 60598, extra: { change24h: -1.5 } });
  });

  it('Binance maps pairs back to CoinGecko ids', () => {
    const qs = parseBinance([{ symbol: 'BTCUSDT', price: '60618.36' }], { BTCUSDT: 'bitcoin' });
    expect(qs[0]).toMatchObject({ key: 'crypto:bitcoin', price: 60618.36 });
  });

  it('Yahoo reads the price, currency and name, and converts pence to pounds', () => {
    const spy = parseYahoo(
      { chart: { result: [{ meta: { currency: 'USD', regularMarketPrice: 716.7, longName: 'SPDR S&P 500', chartPreviousClose: 710, regularMarketTime: 1795640400 } }] } },
      'spy',
    );
    expect(spy).toMatchObject({ key: 'stock:SPY', price: 716.7, currency: 'USD', extra: { name: 'SPDR S&P 500', prevClose: 710 } });
    const lse = parseYahoo({ chart: { result: [{ meta: { currency: 'GBp', regularMarketPrice: 1234 } }] } }, 'VUSA.L');
    expect(lse.currency).toBe('GBP');
    expect(lse.price).toBeCloseTo(12.34, 6);
    expect(() => parseYahoo({ chart: { result: null, error: { description: 'No data found' } } }, 'X')).toThrow(/No data/);
  });

  it('ExchangeRate-API returns units per USD', () => {
    const qs = parseErApi({ result: 'success', time_last_update_unix: 1795564951, rates: { USD: 1, EUR: 0.914, SYP: 121.53 } }, ['EUR', 'SYP', 'XXX']);
    expect(qs.map((q) => q.key)).toEqual(['fx:EUR', 'fx:SYP']);
    expect(() => parseErApi({ result: 'error' }, ['EUR'])).toThrow();
  });
});

/** Answers a source can give instead of prices: nothing, an HTML error page, a rate limit, an error object. */
const NOT_ANSWERS: unknown[] = [
  null,
  undefined,
  [],
  {},
  '<html>Too Many Requests</html>',
  { status: { error_code: 429, error_message: 'You have exceeded the Rate Limit' } },
  { code: -1121, msg: 'Invalid symbol.' },
];
/** Prices that are not prices. */
const NOT_PRICES: unknown[] = ['0', 0, '-5', -5, 'abc', '1,234', '', null, Infinity, 'Infinity', true, {}];

describe('price source parsers, given odd answers', () => {
  it('gold-api.com and Swissquote fail clearly instead of returning a price', () => {
    for (const json of NOT_ANSWERS) {
      expect(() => parseGoldApi(json, 'XAU')).toThrow(/gold-api/);
      expect(() => parseSwissquote(json, 'XAU')).toThrow(/swissquote/);
    }
    for (const p of NOT_PRICES) {
      expect(() => parseGoldApi({ price: p }, 'XAU')).toThrow(/gold-api/);
      expect(() => parseSwissquote([{ spreadProfilePrices: [{ spreadProfile: 'prime', bid: p, ask: p }] }], 'XAU')).toThrow(/swissquote/);
    }
  });

  it('CoinGecko and Binance return no price for what they did not answer', () => {
    for (const json of NOT_ANSWERS) {
      expect(parseCoinGecko(json, ['bitcoin'])).toEqual([]);
      expect(parseBinance(json, { BTCUSDT: 'bitcoin' })).toEqual([]);
    }
    for (const p of NOT_PRICES) {
      expect(parseCoinGecko({ bitcoin: { usd: p } }, ['bitcoin'])).toEqual([]);
      expect(parseBinance([{ symbol: 'BTCUSDT', price: p }], { BTCUSDT: 'bitcoin' })).toEqual([]);
    }
    // A pair that was not asked for, even one named like a built-in property, is not a coin.
    const pairs = [
      { symbol: 'ETHUSDT', price: '4200' },
      { symbol: '__proto__', price: '1' },
      { symbol: 'toString', price: '1' },
    ];
    expect(parseBinance(pairs, { BTCUSDT: 'bitcoin' })).toEqual([]);
  });

  it('Yahoo fails clearly instead of returning a price', () => {
    for (const json of NOT_ANSWERS) expect(() => parseYahoo(json, 'SPY')).toThrow(/yahoo/);
    for (const p of NOT_PRICES) expect(() => parseYahoo({ chart: { result: [{ meta: { regularMarketPrice: p } }] } }, 'SPY')).toThrow(/yahoo/);
  });

  it('ExchangeRate-API and Frankfurter fail when they give no usable rate, so the backup is asked', () => {
    for (const json of NOT_ANSWERS) {
      expect(() => parseErApi(json, ['EUR'])).toThrow(/exchangerate-api/);
      expect(() => parseFrankfurter(json, ['EUR'])).toThrow(/frankfurter/);
    }
    for (const p of NOT_PRICES) {
      expect(() => parseErApi({ result: 'success', rates: { EUR: p } }, ['EUR'])).toThrow(/exchangerate-api/);
      expect(() => parseFrankfurter({ date: '2026-12-02', rates: { EUR: p } }, ['EUR'])).toThrow(/frankfurter/);
    }
  });
});

describe('price source details', () => {
  it('Yahoo converts the previous close too, for South African cents and Israeli agorot', () => {
    const jse = parseYahoo({ chart: { result: [{ meta: { currency: 'ZAc', regularMarketPrice: 5000, chartPreviousClose: 4900 } }] } }, 'npn.jo');
    expect(jse).toMatchObject({ key: 'stock:NPN.JO', price: 50, currency: 'ZAR', extra: { prevClose: 49 } });
    const tase = parseYahoo({ chart: { result: [{ meta: { currency: 'ILA', regularMarketPrice: 2500, previousClose: 2400 } }] } }, 'TEVA.TA');
    expect(tase).toMatchObject({ price: 25, currency: 'ILS', extra: { prevClose: 24 } });
  });

  it('Swissquote skips an entry without both a bid and an ask', () => {
    const q = parseSwissquote(
      [
        { ts: 1795640000000, spreadProfilePrices: [{ spreadProfile: 'prime', bid: 3566, ask: null }] },
        { ts: 1795640001000, spreadProfilePrices: [{ spreadProfile: 'prime', bid: 3566, ask: 3567 }] },
      ],
      'XAU',
    );
    expect(q).toMatchObject({ price: 3566.5, asOf: new Date(1795640001000).toISOString() });
  });

  it('Frankfurter dates its rates, and keeps only the currencies asked for', () => {
    const qs = parseFrankfurter({ base: 'USD', date: '2026-12-02', rates: { EUR: 0.95, JPY: 150 } }, ['EUR', 'SYP']);
    expect(qs).toEqual([expect.objectContaining({ key: 'fx:EUR', price: 0.95, currency: 'EUR', asOf: '2026-12-02T00:00:00Z', source: 'frankfurter.dev' })]);
  });
});

describe('price source requests', () => {
  beforeEach(() => {
    http.httpJson.mockReset();
  });

  it('Yahoo: asks the second host when the first one fails', async () => {
    http.httpJson.mockImplementation(async (url: string) => {
      if (url.startsWith('https://query1.')) throw new Error('HTTP 429 from query1.finance.yahoo.com');
      return { chart: { result: [{ meta: { currency: 'USD', regularMarketPrice: 700 } }] } };
    });
    expect((await fetchYahoo('spy')).price).toBe(700);
    expect(http.httpJson.mock.calls.map((c) => new URL(String(c[0])).host)).toEqual(['query1.finance.yahoo.com', 'query2.finance.yahoo.com']);

    http.httpJson.mockRejectedValue(new Error('HTTP 404 from query2.finance.yahoo.com'));
    await expect(fetchYahoo('GONE')).rejects.toThrow('HTTP 404 from query2.finance.yahoo.com');
  });

  it('CoinGecko and Binance send no request when there is nothing to ask', async () => {
    expect(await fetchCoinGecko([])).toEqual([]);
    expect(await fetchBinance({})).toEqual([]);
    expect(http.httpJson).not.toHaveBeenCalled();
  });

  it('a past dollar rate (for trades entered later) asks for that day, and is null when unknown', async () => {
    http.httpJson.mockResolvedValueOnce({ base: 'USD', date: '2026-03-02', rates: { EUR: 0.92 } });
    expect(await fetchHistoricalUsdRate('2026-03-02', 'EUR')).toBe(0.92);
    expect(http.httpJson).toHaveBeenCalledWith('https://api.frankfurter.dev/v1/2026-03-02?base=USD&symbols=EUR');
    http.httpJson.mockResolvedValueOnce({ message: 'not found' });
    expect(await fetchHistoricalUsdRate('2026-03-02', 'SYP')).toBeNull();
  });
});
