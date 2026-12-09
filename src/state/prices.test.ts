// @vitest-environment jsdom
/**
 * The price engine with every source faked: which prices it asks for, which source it falls back to,
 * and when a run counts as failed (that decides the "Prices may be out of date" banner).
 */
import { cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/db', () => ({ getDb: async () => ({}) }));
vi.mock('../lib/db/repo', () => ({ upsertQuotes: vi.fn(async () => {}) }));
vi.mock('../lib/prices/sptoday', async (orig) => ({ ...(await orig<typeof import('../lib/prices/sptoday')>()), fetchSpToday: vi.fn() }));
vi.mock('../lib/prices/sources', async (orig) => ({
  ...(await orig<typeof import('../lib/prices/sources')>()),
  fetchGoldApi: vi.fn(),
  fetchSwissquote: vi.fn(),
  fetchCoinGecko: vi.fn(),
  fetchBinance: vi.fn(),
  fetchYahoo: vi.fn(),
  fetchErApi: vi.fn(),
  fetchFrankfurter: vi.fn(),
}));

import { StalePrices } from '../components/StalePrices';
import { alertValue, evaluateAlerts } from '../lib/alerts';
import { buildMarket } from '../lib/calc/market';
import type { Quote } from '../lib/model';
import * as sources from '../lib/prices/sources';
import * as sp from '../lib/prices/sptoday';
import { DEFAULT_SETTINGS } from '../lib/settings';
import { sourcesInUse, staleSources } from '../lib/stale';
import { alert, asset, tx } from '../lib/test-fixtures';
import { refreshPrices, startPriceEngine } from './prices';
import { type PriceGroup, useStore } from './store';

const { makeQuote } = sources;
const idle = () => ({ running: false, lastAttempt: 0, lastOk: null, lastError: null, failures: 0 });
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
/** A saved price, 10 hours old unless said otherwise. */
const saved = (key: string, price: number, more: Partial<Quote> = {}): Quote => ({ ...makeQuote(key, price, 'USD', 'saved'), fetchedAt: hoursAgo(10), ...more });
const offline = () => new TypeError('Failed to fetch');

/** sp-today's answer: the dollar (old pounds ÷ 100 already done) and any other prices. */
const spAnswer = (city: string, quotes: Quote[] = [makeQuote('syp:USD', 154, 'SYP', 'sp-today.com', { bid: 154, ask: 154.5 })]) => ({
  quotes: quotes.map((q) => ({ ...q, extra: { city } })),
  cities: [],
  city,
  divisor: 100,
});

async function refresh(...groups: PriceGroup[]) {
  refreshPrices(groups);
  await vi.waitFor(() => expect(Object.values(useStore.getState().status).some((s) => s.running)).toBe(false));
}

/** Whether the out-of-date banner would show (now, or at another time), judged like the banner does. */
function staleNow(at = Date.now()): string[] {
  const st = useStore.getState();
  return staleSources(st.status, st.quotes, at, sourcesInUse(st.assets, st.txs, buildMarket(st.quotes, st.settings))).map((s) => s.source);
}

beforeEach(() => {
  vi.clearAllMocks();
  // Every source is unreachable unless a test says otherwise.
  for (const f of [sources.fetchGoldApi, sources.fetchSwissquote, sources.fetchCoinGecko, sources.fetchBinance, sources.fetchYahoo, sources.fetchErApi, sources.fetchFrankfurter, sp.fetchSpToday]) {
    vi.mocked(f).mockRejectedValue(offline());
  }
  useStore.setState({
    ready: true,
    settings: { ...DEFAULT_SETTINGS, language: 'en' },
    assets: [],
    txs: [],
    alerts: [],
    quotes: {},
    status: { metals: idle(), syp: idle(), crypto: idle(), stocks: idle(), fx: idle() },
  });
});
afterEach(() => cleanup());

describe('price engine', () => {
  it('a crypto outage counts as a failure even when a stablecoin is held (offline)', async () => {
    useStore.setState({
      assets: [asset({ type: 'crypto', symbol: 'tether' }), asset({ type: 'crypto', symbol: 'bitcoin' })],
      quotes: { 'crypto:bitcoin': saved('crypto:bitcoin', 60_000), 'crypto:tether': saved('crypto:tether', 1) },
    });
    await refresh('crypto');
    await refresh('crypto');
    const st = useStore.getState();
    expect(st.status.crypto).toMatchObject({ failures: 2, lastOk: null, lastError: 'Failed to fetch' });
    // Tether is still worth its $1, but that does not hide the 10-hour-old bitcoin price.
    expect(st.quotes['crypto:tether']).toMatchObject({ price: 1, source: 'stablecoin (1 USD)' });
    expect(staleNow()).toEqual(['crypto']);
  });

  it('fetches the coins and stocks that active alerts watch, held or not (Ethereum is offered to everyone)', async () => {
    useStore.setState({
      assets: [asset({ type: 'stock', symbol: 'XYZ', archived: true })], // sold, kept for its history
      alerts: [
        alert({ target: 'crypto:ethereum', condition: 'above', value: 4000 }),
        alert({ target: 'stock:XYZ', condition: 'below', value: 40 }),
        alert({ target: 'crypto:solana', active: false }),
      ],
    });
    await refresh('crypto', 'stocks');
    expect(vi.mocked(sources.fetchCoinGecko).mock.calls[0][0]).toEqual(['bitcoin', 'ethereum']);
    expect(vi.mocked(sources.fetchYahoo).mock.calls.map((c) => c[0]).sort()).toEqual(['SPY', 'XYZ']);
  });

  it('an Ethereum alert gets the live price and fires, without holding Ethereum', async () => {
    const live: Record<string, number> = { bitcoin: 98_000, ethereum: 4_200 };
    vi.mocked(sources.fetchCoinGecko).mockImplementation(async (ids) => ids.filter((id) => live[id]).map((id) => makeQuote(`crypto:${id}`, live[id], 'USD', 'coingecko.com')));
    useStore.setState({ alerts: [alert({ target: 'crypto:ethereum', condition: 'above', value: 4_000 })] });
    await refresh('crypto');
    const st = useStore.getState();
    const m = buildMarket(st.quotes, st.settings);
    const valueOf = (target: string) => alertValue(target, m, { usd: null, syp: null });
    expect(valueOf('crypto:ethereum')).toBe(4_200);
    expect(evaluateAlerts(st.alerts, valueOf).fired).toHaveLength(1);
  });

  it('a held stock that keeps failing is reported, even while SPY answers', async () => {
    vi.mocked(sources.fetchYahoo).mockImplementation(async (t) => {
      if (t === 'SPY') return makeQuote('stock:SPY', 700, 'USD', 'finance.yahoo.com');
      throw new Error('HTTP 404 from query2.finance.yahoo.com');
    });
    useStore.setState({ assets: [asset({ type: 'stock', symbol: 'XYZ' })], quotes: { 'stock:XYZ': saved('stock:XYZ', 50) } });
    await refresh('stocks');
    expect(useStore.getState().status.stocks.failures).toBe(1);
    expect(staleNow()).toEqual([]); // one failure says nothing (the computer may have just woken up)
    await refresh('stocks');
    const st = useStore.getState();
    expect(st.status.stocks).toMatchObject({ failures: 2, lastError: 'XYZ: HTTP 404 from query2.finance.yahoo.com' });
    expect(st.quotes['stock:SPY'].price).toBe(700); // what did answer is still saved
    expect(staleNow()).toEqual(['stocks']);
  });

  it('held silver that keeps failing is reported, even while gold answers', async () => {
    vi.mocked(sources.fetchGoldApi).mockImplementation(async (s) => {
      if (s === 'XAU') return makeQuote('metal:XAU', 4200, 'USD', 'gold-api.com');
      throw new Error('HTTP 503 from api.gold-api.com');
    });
    vi.mocked(sources.fetchSwissquote).mockRejectedValue(new Error('swissquote: no prices'));
    useStore.setState({ assets: [asset({ type: 'silver', symbol: 'XAG', unit: 'g', unitGrams: 1, purity: 0.999 })], quotes: { 'metal:XAG': saved('metal:XAG', 50) } });
    await refresh('metals');
    await refresh('metals');
    expect(useStore.getState().status.metals).toMatchObject({ failures: 2, lastError: 'XAG: swissquote: no prices' });
    expect(staleNow()).toEqual(['metals']);
  });

  it('a price only an alert or the sidebar asks for may fail without marking the source as failing', async () => {
    vi.mocked(sources.fetchCoinGecko).mockImplementation(async () => [makeQuote('crypto:bitcoin', 98_000, 'USD', 'coingecko.com')]);
    vi.mocked(sources.fetchBinance).mockResolvedValue([]);
    vi.mocked(sources.fetchYahoo).mockImplementation(async (t) => {
      if (t === 'AAPL') return makeQuote('stock:AAPL', 230, 'USD', 'finance.yahoo.com');
      throw new Error('HTTP 404 from query2.finance.yahoo.com');
    });
    useStore.setState({
      assets: [asset({ type: 'stock', symbol: 'AAPL' })],
      alerts: [alert({ target: 'crypto:ethereum' }), alert({ target: 'stock:GONE' })],
    });
    await refresh('crypto', 'stocks');
    const { status } = useStore.getState();
    expect(status.crypto).toMatchObject({ failures: 0, lastError: null });
    expect(status.stocks).toMatchObject({ failures: 0, lastError: null }); // SPY and GONE failed, AAPL answered
  });

  it('a refresh asked for while the group is running is not dropped (city changed in Settings)', async () => {
    let release!: () => void;
    vi.mocked(sp.fetchSpToday)
      .mockImplementationOnce((city) => new Promise((res) => (release = () => res(spAnswer(city)))))
      .mockImplementation(async (city) => spAnswer(city));
    refreshPrices(['syp']);
    useStore.setState((s) => ({ settings: { ...s.settings, sypCity: 'alhasakah' } }));
    refreshPrices(['syp']); // what saveSettings({ sypCity }) does
    refreshPrices(['syp']); // asked twice during one run: still one more run
    release();
    await vi.waitFor(() => expect(useStore.getState().status.syp.running).toBe(false));
    expect(vi.mocked(sp.fetchSpToday).mock.calls).toEqual([['damascus'], ['alhasakah']]);
    expect(useStore.getState().quotes['syp:USD'].extra).toEqual({ city: 'alhasakah' });
  });

  it('counts failures in a row, and starts again from zero once the source answers', async () => {
    await refresh('syp');
    await refresh('syp');
    expect(useStore.getState().status.syp).toMatchObject({ failures: 2, lastOk: null, lastError: 'Failed to fetch' });
    vi.mocked(sp.fetchSpToday).mockImplementation(async (city) => spAnswer(city));
    await refresh('syp');
    const { syp } = useStore.getState().status;
    expect(syp).toMatchObject({ failures: 0, lastError: null });
    expect(Date.now() - Date.parse(syp.lastOk ?? '')).toBeLessThan(5000);
  });

  it('refuses a sudden 100× jump in Syrian-market prices: keeps the saved price and counts a failure', async () => {
    useStore.setState({
      quotes: {
        'syp:USD': saved('syp:USD', 152.5, { currency: 'SYP', bid: 152.5, ask: 153 }),
        'sygold:21K': saved('sygold:21K', 15_550, { currency: 'SYP', bid: 15_550, ask: 15_850 }),
      },
    });
    // Half the page switched to new pounds: the dollar is right, 21K gold is still in old pounds.
    vi.mocked(sp.fetchSpToday).mockImplementation(async (city) =>
      spAnswer(city, [
        makeQuote('syp:USD', 153, 'SYP', 'sp-today.com', { bid: 153, ask: 153.5 }),
        makeQuote('sygold:21K', 1_555_000, 'SYP', 'sp-today.com', { bid: 1_555_000, ask: 1_585_000 }),
      ]),
    );
    await refresh('syp');
    const st = useStore.getState();
    expect(st.quotes['syp:USD'].price).toBe(153);
    expect(st.quotes['sygold:21K']).toMatchObject({ price: 15_550, source: 'saved' });
    expect(st.status.syp.failures).toBe(1);
    expect(st.status.syp.lastError).toMatch(/sygold:21K/);
  });

  it('the Syrian-market banner leaves out a currency the chosen city has no rate for, but not the dollar it sent', async () => {
    const eur = asset({ type: 'cash', symbol: 'EUR', name: 'Euros' });
    useStore.setState({
      assets: [eur],
      txs: [tx(eur, { quantity: 500, price: 1, currency: 'EUR', usdRate: 0.92 })],
      quotes: { 'syp:EUR': saved('syp:EUR', 166, { currency: 'SYP', bid: 166, ask: 168, fetchedAt: hoursAgo(120) }) },
    });
    // The new city's page has the dollar and no euro, and takes a moment to come.
    vi.mocked(sp.fetchSpToday).mockImplementationOnce(async (city) => {
      const answer = spAnswer(city);
      await new Promise((r) => setTimeout(r, 5));
      return answer;
    });
    await refresh('syp');
    await refresh('syp'); // offline from here on
    await refresh('syp');
    expect(useStore.getState().status.syp.failures).toBe(2);
    expect(staleNow(), 'the 5-day-old euro rate says nothing about sp-today failing').toEqual([]);
    expect(staleNow(Date.now() + 25 * 3600_000), 'a day on, the dollar rate it sent is out of date').toEqual(['syp']);
  });

  it('a wrong Syrian-market price saved earlier is replaced as soon as the page is right again', async () => {
    // Saved minutes ago from a half-switched page: seen for the first time, or saved by an older version.
    useStore.setState({
      quotes: {
        'metal:XAU': saved('metal:XAU', 3600),
        'syp:USD': saved('syp:USD', 153, { currency: 'SYP', bid: 153, ask: 153.5, fetchedAt: hoursAgo(0.25) }),
        'sygold:21K': saved('sygold:21K', 1_555_000, { currency: 'SYP', bid: 1_555_000, ask: 1_585_000, fetchedAt: hoursAgo(0.25) }),
      },
    });
    vi.mocked(sp.fetchSpToday).mockImplementation(async (city) =>
      spAnswer(city, [
        makeQuote('syp:USD', 153, 'SYP', 'sp-today.com', { bid: 153, ask: 153.5 }),
        makeQuote('sygold:21K', 15_550, 'SYP', 'sp-today.com', { bid: 15_550, ask: 15_850 }),
      ]),
    );
    await refresh('syp');
    const st = useStore.getState();
    expect(st.quotes['sygold:21K']).toMatchObject({ price: 15_550, source: 'sp-today.com' });
    expect(st.status.syp).toMatchObject({ failures: 0, lastError: null });
  });
});

describe('falling back to the second source', () => {
  it('world metals: gold-api.com first, Swissquote for a metal it does not answer', async () => {
    vi.mocked(sources.fetchGoldApi).mockImplementation(async (s) => {
      if (s === 'XAU') return makeQuote('metal:XAU', 4200, 'USD', 'gold-api.com');
      throw new Error('HTTP 503 from api.gold-api.com');
    });
    vi.mocked(sources.fetchSwissquote).mockImplementation(async (s) => makeQuote(`metal:${s}`, 52, 'USD', 'swissquote.com'));
    await refresh('metals');
    const { quotes, status } = useStore.getState();
    expect(vi.mocked(sources.fetchSwissquote).mock.calls).toEqual([['XAG']]);
    expect([quotes['metal:XAU'].source, quotes['metal:XAG'].source]).toEqual(['gold-api.com', 'swissquote.com']);
    expect(status.metals.failures).toBe(0);
  });

  it('crypto: CoinGecko first, Binance for the coins it did not give, and $1 for a stablecoin neither gave', async () => {
    useStore.setState({ assets: ['ethereum', 'usd-coin', 'tether'].map((symbol) => asset({ type: 'crypto', symbol })) });
    vi.mocked(sources.fetchCoinGecko).mockResolvedValue([makeQuote('crypto:bitcoin', 98_000, 'USD', 'coingecko.com')]);
    vi.mocked(sources.fetchBinance).mockImplementation(async (pairs) => (pairs.ETHUSDT ? [makeQuote('crypto:ethereum', 4_200, 'USD', 'binance.com')] : []));
    await refresh('crypto');
    expect(vi.mocked(sources.fetchCoinGecko).mock.calls[0][0]).toEqual(['bitcoin', 'ethereum', 'usd-coin', 'tether']);
    // Tether has no Binance pair; USD Coin has one but Binance did not answer it.
    expect(vi.mocked(sources.fetchBinance).mock.calls[0][0]).toEqual({ ETHUSDT: 'ethereum', USDCUSDT: 'usd-coin' });
    const { quotes, status } = useStore.getState();
    expect(Object.values(quotes).map((q) => [q.key, q.source])).toEqual([
      ['crypto:bitcoin', 'coingecko.com'],
      ['crypto:ethereum', 'binance.com'],
      ['crypto:usd-coin', 'stablecoin (1 USD)'],
      ['crypto:tether', 'stablecoin (1 USD)'],
    ]);
    expect(status.crypto.failures).toBe(0);
  });

  it('world currencies: ExchangeRate-API first, Frankfurter when it fails', async () => {
    vi.mocked(sources.fetchFrankfurter).mockImplementation(async (codes) => codes.map((c) => makeQuote(`fx:${c}`, 2, c, 'frankfurter.dev')));
    await refresh('fx');
    expect(sources.fetchErApi).toHaveBeenCalledTimes(1);
    expect(useStore.getState().quotes['fx:EUR'].source).toBe('frankfurter.dev');
    expect(useStore.getState().status.fx.failures).toBe(0);
  });
});

describe('out-of-date banner with the real engine', () => {
  const cases = [
    {
      name: 'a held stock (XYZ, 404 on both Yahoo hosts) while SPY answers',
      group: 'stocks' as PriceGroup,
      held: asset({ type: 'stock', symbol: 'XYZ', name: 'XYZ' }),
      key: 'stock:XYZ',
      mock(othersAnswer: boolean) {
        vi.mocked(sources.fetchYahoo).mockImplementation(async (t) => {
          if (othersAnswer && t === 'SPY') return makeQuote('stock:SPY', 700, 'USD', 'finance.yahoo.com');
          throw new Error('HTTP 404 from query2.finance.yahoo.com');
        });
      },
    },
    {
      name: 'held silver (XAG fails on both sources) while gold answers',
      group: 'metals' as PriceGroup,
      held: asset({ type: 'silver', symbol: 'XAG', name: 'Silver', unit: 'g', unitGrams: 1, purity: 0.999 }),
      key: 'metal:XAG',
      mock(othersAnswer: boolean) {
        vi.mocked(sources.fetchGoldApi).mockImplementation(async (s) => {
          if (othersAnswer && s === 'XAU') return makeQuote('metal:XAU', 4200, 'USD', 'gold-api.com');
          throw new Error('HTTP 503 from api.gold-api.com');
        });
      },
    },
  ];

  /** One refresh of the group, then whether the banner shows. */
  async function refreshThenBanner(g: PriceGroup): Promise<boolean> {
    await refresh(g);
    render(createElement(StalePrices));
    const shown = screen.queryByText('Prices may be out of date') != null;
    cleanup();
    return shown;
  }

  it.each(cases)('shows when the whole source is down: $name', async (c) => {
    useStore.setState({ assets: [c.held], txs: [tx(c.held, { quantity: 10, price: 50 })], quotes: { [c.key]: saved(c.key, 50) } });
    c.mock(false);
    expect(await refreshThenBanner(c.group)).toBe(false);
    expect(await refreshThenBanner(c.group)).toBe(true);
  });

  it.each(cases)('shows when only the held price keeps failing: $name', async (c) => {
    useStore.setState({ assets: [c.held], txs: [tx(c.held, { quantity: 10, price: 50 })], quotes: { [c.key]: saved(c.key, 50) } });
    c.mock(true);
    expect(await refreshThenBanner(c.group), 'after one failure (the computer may have just woken up)').toBe(false);
    expect(await refreshThenBanner(c.group), `after 2 failed refreshes of ${c.key}, 10 h old`).toBe(true);
  });

  describe('a stock delisted after it was bought (TWTR, 404 on Yahoo) next to a held one that answers (AAPL)', () => {
    const twtr = asset({ type: 'stock', symbol: 'TWTR', name: 'Twitter' });
    const aapl = asset({ type: 'stock', symbol: 'AAPL', name: 'Apple' });
    const bought = tx(twtr, { quantity: 10, price: 40 });
    const sold = tx(twtr, { kind: 'sell', quantity: 10, price: 54.2, date: '2026-02-01' });

    beforeEach(() => {
      vi.mocked(sources.fetchYahoo).mockImplementation(async (t) => {
        if (t === 'TWTR') throw new Error('HTTP 404 from query2.finance.yahoo.com');
        return makeQuote(`stock:${t}`, t === 'SPY' ? 700 : 230, 'USD', 'finance.yahoo.com');
      });
    });

    it('says nothing once it is sold in full (no value uses its price)', async () => {
      useStore.setState({
        assets: [twtr, aapl],
        txs: [bought, sold, tx(aapl, { quantity: 5, price: 200 })],
        quotes: { 'stock:TWTR': saved('stock:TWTR', 54.2, { fetchedAt: hoursAgo(24 * 300) }), 'stock:AAPL': saved('stock:AAPL', 230) },
      });
      expect(await refreshThenBanner('stocks')).toBe(false);
      expect(await refreshThenBanner('stocks')).toBe(false);
      expect(useStore.getState().status.stocks).toMatchObject({ failures: 0, lastError: null });
    });

    it('still warns while some of it is held', async () => {
      useStore.setState({
        assets: [twtr, aapl],
        txs: [bought, { ...sold, quantity: 4 }, tx(aapl, { quantity: 5, price: 200 })],
        quotes: { 'stock:TWTR': saved('stock:TWTR', 54.2), 'stock:AAPL': saved('stock:AAPL', 230) },
      });
      expect(await refreshThenBanner('stocks')).toBe(false);
      expect(await refreshThenBanner('stocks')).toBe(true);
      expect(useStore.getState().status.stocks).toMatchObject({ failures: 2, lastError: 'TWTR: HTTP 404 from query2.finance.yahoo.com' });
    });
  });
});

// Last: the engine's timer keeps running once started.
describe('price engine schedule', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('tries a source that sent nothing again after 90 seconds; one that answered keeps its usual pace, even while it counts as failing', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse('2026-12-03T09:00:00Z'));
    // Prices every 5 minutes, and a held stock Yahoo no longer knows while SPY answers.
    const xyz = asset({ type: 'stock', symbol: 'XYZ', name: 'XYZ' });
    useStore.setState((s) => ({ settings: { ...s.settings, refreshSeconds: 300 }, assets: [xyz], txs: [tx(xyz, { quantity: 10, price: 50 })] }));
    vi.mocked(sources.fetchYahoo).mockImplementation(async (t) => {
      if (t === 'SPY') return makeQuote('stock:SPY', 700, 'USD', 'finance.yahoo.com');
      throw new Error('HTTP 404 from query2.finance.yahoo.com');
    });
    const askedXyz = () => vi.mocked(sources.fetchYahoo).mock.calls.filter((c) => c[0] === 'XYZ').length;
    const page = (gold21: number) => (city: string) =>
      Promise.resolve(spAnswer(city, [makeQuote('syp:USD', 154, 'SYP', 'sp-today.com'), makeQuote('sygold:21K', gold21, 'SYP', 'sp-today.com')]));
    const fetchSp = vi.mocked(sp.fetchSpToday);
    fetchSp
      .mockRejectedValueOnce(new Error('HTTP 503 from sp-today.com'))
      .mockImplementationOnce(page(15_550))
      .mockImplementation(page(1_555_000)); // then half the page in old pounds: refused as a 100× jump
    startPriceEngine(() => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchSp).toHaveBeenCalledTimes(1);
    expect(useStore.getState().status.syp.failures).toBe(1);
    expect(useStore.getState().status.stocks.failures).toBe(1);

    // sp-today sent nothing: asked again after 90 seconds.
    await vi.advanceTimersByTimeAsync(80_000);
    expect(fetchSp).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchSp).toHaveBeenCalledTimes(2);
    expect(useStore.getState().status.syp.failures).toBe(0);
    // Yahoo did answer, without the held stock: it counts as failing, but would answer the same now.
    expect(askedXyz()).toBe(1);

    // sp-today is asked only every 15 minutes while it answers, and the stocks every 5 as chosen.
    await vi.advanceTimersByTimeAsync(14 * 60_000);
    expect(fetchSp).toHaveBeenCalledTimes(2);
    expect(askedXyz()).toBe(4); // at 0, 5, 10 and 15 minutes
    expect(useStore.getState().status.stocks.failures).toBe(4);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchSp).toHaveBeenCalledTimes(3);
    expect(useStore.getState().status.syp.failures).toBe(1); // the refused jump

    // Also while what it sends cannot be right.
    await vi.advanceTimersByTimeAsync(90_000);
    expect(fetchSp).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(13.5 * 60_000);
    expect(fetchSp).toHaveBeenCalledTimes(4);
  });
});
