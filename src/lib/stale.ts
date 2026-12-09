/**
 * When to warn that prices are out of date: only when a source keeps failing (twice in a row, so the
 * one failed fetch right after the computer wakes up, before Wi-Fi is back, says nothing) AND a saved
 * price that the values on screen use is older than that source's limit. Each of those prices counts
 * on its own, so one that still answers (SPY, a stablecoin's fixed $1) cannot hide one that stopped
 * (a delisted stock). A source that answers with an unchanged price (sp-today on a Friday, a stock
 * market at the weekend) is not stale.
 */
import type { Market } from './calc/market';
import { computeHolding } from './calc/portfolio';
import type { Asset, Quote, Tx } from './model';
import { priceQuoteKey } from './priceHistory';

export type PriceSource = 'metals' | 'syp' | 'crypto' | 'stocks';
export const WATCHED: PriceSource[] = ['metals', 'syp', 'crypto', 'stocks'];

const HOUR = 3600_000;

/**
 * Failed attempts in a row before a source counts as down. A source that sent nothing is tried again
 * after 90 s; one that answered but failed a price in use keeps its usual pace (15 minutes at most),
 * so two failures still come well within the limits below.
 */
export const FAILURES_BEFORE_WARNING = 2;

/** How old the last saved prices may get while their source keeps failing. */
export const STALE_AFTER_MS: Record<PriceSource, number> = {
  metals: 3 * HOUR,
  crypto: 3 * HOUR,
  stocks: 3 * HOUR,
  syp: 24 * HOUR, // fetched every 15 minutes; a whole day of failures is worth saying
};

const KEYS: Record<PriceSource, string[]> = {
  metals: ['metal:'],
  syp: ['syp:', 'sygold:'],
  crypto: ['crypto:'],
  stocks: ['stock:'],
};

/** The source a saved price comes from, or null when no warning watches it (world currencies). */
export function sourceOf(key: string): PriceSource | null {
  return WATCHED.find((s) => KEYS[s].some((p) => key.startsWith(p))) ?? null;
}

/**
 * Sources whose prices are out of date, oldest first, each with when the oldest of its prices in use
 * was last fetched. `inUse` comes from `sourcesInUse`: saved prices nothing uses any more (a stock
 * sold long ago) say nothing. `lastOk` is when the source's last good run started.
 */
export function staleSources(
  status: Record<PriceSource, { failures: number; lastOk?: string | null }>,
  quotes: Record<string, Pick<Quote, 'key' | 'fetchedAt'>>,
  now: number,
  inUse: Map<PriceSource, string[]>,
): { source: PriceSource; fetchedAt: string }[] {
  const out: { source: PriceSource; fetchedAt: string }[] = [];
  for (const source of WATCHED) {
    const keys = new Set(inUse.get(source));
    const st = status[source];
    if (!keys.size || (st?.failures ?? 0) < FAILURES_BEFORE_WARNING) continue;
    // sp-today sends whatever the chosen city's page lists, so a price it stopped sending (a currency
    // the city has no rate for) keeps its old age while sp-today answers: a price fetched before its
    // last good run says nothing about it failing. The other sources are asked for each price in use,
    // and one that does not come back fails the run, so all of their prices count.
    const since = source === 'syp' ? Date.parse(st?.lastOk ?? '') || 0 : 0;
    let oldest = Infinity;
    for (const q of Object.values(quotes)) {
      const at = Date.parse(q.fetchedAt);
      if (keys.has(q.key) && Number.isFinite(at) && at >= since) oldest = Math.min(oldest, at);
    }
    if (oldest !== Infinity && now - oldest > STALE_AFTER_MS[source]) out.push({ source, fetchedAt: new Date(oldest).toISOString() });
  }
  return out.sort((a, b) => (a.fetchedAt < b.fetchedAt ? -1 : 1));
}

/**
 * The saved prices the values on screen depend on, by source: the dollar rate always (every SYP
 * amount uses it), and the price behind each held asset valued with its live price. It follows the
 * valuation, so gold valued at the Syrian market price depends on sp-today, not on world prices.
 * An asset sold in full ("Sold" on the dashboard) is left out: no value uses its price, and a stock
 * delisted after it was sold must not keep warning about a price nothing needs.
 */
export function sourcesInUse(assets: Asset[], txs: Tx[], m: Market): Map<PriceSource, string[]> {
  const used = new Map<PriceSource, string[]>([['syp', ['syp:USD']]]);
  const trades = new Map<number, Tx[]>();
  for (const t of txs) {
    const list = trades.get(t.assetId);
    if (list) list.push(t);
    else trades.set(t.assetId, [t]);
  }
  for (const a of assets) {
    if (a.archived) continue;
    const h = computeHolding(a, trades.get(a.id) ?? [], m);
    if (h.quantity === 0 && h.txCount > 0) continue; // the dashboard's "Sold"
    const key = priceQuoteKey(a, m);
    const source = key == null ? null : sourceOf(key);
    if (key == null || source == null) continue;
    const keys = used.get(source) ?? [];
    if (!keys.includes(key)) keys.push(key);
    used.set(source, keys);
  }
  return used;
}
