/**
 * Price engine: refreshes each group of prices on its own schedule, falls back to a second
 * source when the first fails, and keeps the last good prices (in the database) for offline use.
 */
import { CURRENCIES, coinById } from '../lib/catalog';
import { buildMarket, splitKey } from '../lib/calc/market';
import { getDb } from '../lib/db';
import { upsertQuotes } from '../lib/db/repo';
import type { Quote } from '../lib/model';
import {
  fetchBinance,
  fetchCoinGecko,
  fetchErApi,
  fetchFrankfurter,
  fetchGoldApi,
  fetchSwissquote,
  fetchYahoo,
  makeQuote,
} from '../lib/prices/sources';
import { fetchSpToday, splitJumps } from '../lib/prices/sptoday';
import { sourcesInUse } from '../lib/stale';
import { errorText, PRICE_GROUPS, type GroupStatus, type PriceGroup, useStore } from './store';

const RETRY_SECONDS = 90;

function intervalSeconds(g: PriceGroup, refreshSeconds: number): number {
  if (g === 'fx') return 6 * 3600;
  if (g === 'syp') return 15 * 60; // be gentle with sp-today
  return Math.max(30, refreshSeconds);
}

let timer: ReturnType<typeof setInterval> | undefined;
let afterUpdate: (() => void) | undefined;
/** Groups asked for again while they were running (a new city, a new asset, the online event). */
const again = new Set<PriceGroup>();
/**
 * Groups whose last run got no answer at all (offline, the source down): tried again after 90 s, as
 * Wi-Fi may be back by then. A source that did answer keeps its usual pace even when the run counts
 * as failed (a held stock it no longer knows, a price that cannot be right): it would answer the same.
 */
const unanswered = new Set<PriceGroup>();

function setStatus(g: PriceGroup, patch: Partial<GroupStatus>): void {
  useStore.setState((s) => ({ status: { ...s.status, [g]: { ...s.status[g], ...patch } } }));
}

/** Slow-changing groups (FX, SYP) are not refetched on every app start if the saved prices are recent. */
function primeFromCache(): void {
  const { quotes } = useStore.getState();
  for (const [g, prefix] of [
    ['fx', 'fx:'],
    ['syp', 'syp:'],
  ] as const) {
    const newest = Math.max(
      0,
      ...Object.values(quotes)
        .filter((q) => q.key.startsWith(prefix))
        .map((q) => Date.parse(q.fetchedAt) || 0),
    );
    if (newest > 0) setStatus(g, { lastAttempt: newest, lastOk: new Date(newest).toISOString() });
  }
}

export function startPriceEngine(onUpdate: () => void): void {
  afterUpdate = onUpdate;
  if (timer) return;
  primeFromCache();
  void tick(false);
  timer = setInterval(() => void tick(false), 10_000);
  window.addEventListener('online', () => void tick(true));
}

/** Refresh now (all groups, or only the given ones). */
export function refreshPrices(only?: PriceGroup[]): void {
  void tick(true, only);
}

async function tick(force: boolean, only?: PriceGroup[]): Promise<void> {
  const st = useStore.getState();
  const now = Date.now();
  for (const g of only ?? PRICE_GROUPS) {
    const s = st.status[g];
    if (s.running) {
      // The run going on may have started with the old city or the old list of assets.
      if (force) again.add(g);
      continue;
    }
    const base = intervalSeconds(g, st.settings.refreshSeconds);
    const wait = (unanswered.has(g) ? Math.min(base, RETRY_SECONDS) : base) * 1000;
    if (force || now - s.lastAttempt >= wait) void runGroup(g);
  }
}

/** Runs a group, and once more right after when it was asked for again meanwhile (never dropped). */
async function runGroup(g: PriceGroup): Promise<void> {
  do {
    again.delete(g);
    // A good run is "last OK" from when it started, so every price it brought back was fetched at or
    // after that time (lib/stale.ts tells the prices sp-today stopped sending by it).
    const started = Date.now();
    setStatus(g, { running: true, lastAttempt: started });
    try {
      const got = await fetchGroup(g);
      if (got.real || got.wrong) unanswered.delete(g);
      else unanswered.add(g);
      // What did come back is saved even when the run counts as failed: it is still the newest price.
      if (got.quotes.length) await saveQuotes(got.quotes);
      const failure = failureOf(g, got);
      if (failure) setStatus(g, { lastError: failure, failures: useStore.getState().status[g].failures + 1 });
      else setStatus(g, { lastOk: new Date(started).toISOString(), lastError: null, failures: 0 });
      if (got.quotes.length && g !== 'fx') afterUpdate?.();
    } catch (e) {
      unanswered.add(g);
      setStatus(g, { lastError: errorText(e), failures: useStore.getState().status[g].failures + 1 });
    }
  } while (again.has(g));
  setStatus(g, { running: false });
}

async function saveQuotes(quotes: Quote[]): Promise<void> {
  useStore.setState((s) => ({ quotes: { ...s.quotes, ...Object.fromEntries(quotes.map((q) => [q.key, q])) } }));
  await upsertQuotes(await getDb(), quotes);
}

/** What one run of a group brought back. */
interface Fetched {
  quotes: Quote[];
  /** How many of them a source really sent: a stablecoin's fixed $1 is not an answer. */
  real: number;
  /** Prices asked for that did not come back, with why. */
  missing: Map<string, unknown>;
  /** Why the answer itself cannot be trusted, when it cannot. */
  wrong?: string;
}

/**
 * Why a run counts as failed, or null when it does not: no source really answered, the answer cannot
 * be right, or a price that a holding is valued with did not come back (a delisted stock while SPY
 * answers). A price only the sidebar or an alert asks for may fail alone, so that a dead alert cannot
 * keep a source in error. These are the prices the out-of-date banner watches (lib/stale.ts).
 */
function failureOf(g: PriceGroup, got: Fetched): string | null {
  const missing = [...got.missing];
  if (!got.real) return got.wrong ?? errorText(missing.length ? missing[0][1] : new Error('no prices returned'));
  if (got.wrong) return got.wrong;
  const used = pricesInUse(g);
  const lost = missing.find(([key]) => used.has(key));
  return lost ? `${splitKey(lost[0])[1]}: ${errorText(lost[1])}` : null;
}

/** The prices of a group that the values on screen are worked out with. */
function pricesInUse(g: PriceGroup): Set<string> {
  if (g === 'fx') return new Set();
  const st = useStore.getState();
  return new Set(sourcesInUse(st.assets, st.txs, buildMarket(st.quotes, st.settings)).get(g));
}

async function firstOk<T>(...attempts: (() => Promise<T>)[]): Promise<T> {
  let last: unknown = new Error('no source');
  for (const attempt of attempts) {
    try {
      return await attempt();
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

/** Answers to one request per price: what came back, and why the others did not. */
function settled(keys: string[], results: PromiseSettledResult<Quote>[]): Fetched {
  const quotes: Quote[] = [];
  const missing = new Map<string, unknown>();
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') quotes.push(r.value);
    else missing.set(keys[i], r.reason);
  });
  return { quotes, real: quotes.length, missing };
}

const unique = (xs: string[]) => [...new Set(xs.filter(Boolean))];

/** What active alerts watch of one kind, e.g. 'ethereum' for crypto:ethereum. */
function watched(kind: 'crypto' | 'stock'): string[] {
  return useStore
    .getState()
    .alerts.filter((a) => a.active && splitKey(a.target)[0] === kind)
    .map((a) => splitKey(a.target)[1]);
}

async function fetchGroup(g: PriceGroup): Promise<Fetched> {
  const st = useStore.getState();
  const assets = st.assets.filter((a) => !a.archived);
  switch (g) {
    case 'metals': {
      const symbols = ['XAU', 'XAG'] as const;
      const results = await Promise.allSettled(symbols.map((s) => firstOk(() => fetchGoldApi(s), () => fetchSwissquote(s))));
      return settled(symbols.map((s) => `metal:${s}`), results);
    }
    case 'syp': {
      const r = await fetchSpToday(st.settings.sypCity);
      useStore.setState({ spCities: r.cities });
      // A price 50 times off is kept out, so it never reaches totals, the price history or alerts.
      const { ok, refused } = splitJumps(r.quotes, useStore.getState().quotes, Date.now());
      const jumps = refused.map((q) => `${q.key} ${q.price}`).join(', ');
      const wrong = refused.length ? `sp-today: ${jumps} is too far from world prices or the saved price to be right; not saved` : undefined;
      return { quotes: ok, real: ok.length, missing: new Map(), wrong };
    }
    case 'crypto': {
      // Bitcoin for the sidebar, the coins held, and the coins an alert watches (held or not).
      const ids = unique(['bitcoin', ...assets.filter((a) => a.type === 'crypto').map((a) => a.symbol), ...watched('crypto')]);
      let quotes: Quote[] = [];
      let why: unknown = new Error('no price returned');
      try {
        quotes = await fetchCoinGecko(ids);
      } catch (e) {
        why = e; // try the backup below
      }
      const has = (id: string) => quotes.some((q) => q.key === `crypto:${id}`);
      const notYet = ids.filter((id) => !has(id));
      if (notYet.length) {
        const pairs: Record<string, string> = {};
        for (const id of notYet) {
          const coin = coinById(id);
          if (coin?.binance) pairs[coin.binance] = id;
        }
        try {
          quotes = quotes.concat(await fetchBinance(pairs));
        } catch (e) {
          why = e; // keep what we have
        }
      }
      const real = quotes.length;
      const missing = new Map<string, unknown>();
      for (const id of notYet) {
        if (has(id)) continue;
        // A stablecoin is worth $1 while both sources are down too, but that is no answer from them.
        if (coinById(id)?.stable) quotes.push(makeQuote(`crypto:${id}`, 1, 'USD', 'stablecoin (1 USD)'));
        else missing.set(`crypto:${id}`, why);
      }
      return { quotes, real, missing };
    }
    case 'stocks': {
      // SPY for the sidebar, the stocks held, and the stocks an alert watches (held or not).
      const tickers = unique(['SPY', ...assets.filter((a) => a.type === 'stock').map((a) => a.symbol), ...watched('stock')].map((t) => t.toUpperCase()));
      return settled(tickers.map((t) => `stock:${t}`), await Promise.allSettled(tickers.map((t) => fetchYahoo(t))));
    }
    case 'fx': {
      const codes = CURRENCIES.map((c) => c.code).filter((c) => c !== 'USD');
      const quotes = await firstOk(
        () => fetchErApi(codes),
        () => fetchFrankfurter(codes),
      );
      return { quotes, real: quotes.length, missing: new Map() };
    }
  }
}
