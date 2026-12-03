/**
 * When to warn that prices are out of date: only when a source keeps failing (twice in a row, so the
 * one failed fetch right after the computer wakes up, before Wi-Fi is back, says nothing) AND its last
 * saved prices are older than that source's limit. A source that answers with an unchanged price
 * (sp-today on a Friday, a stock market at the weekend) is not stale.
 */
import type { Asset, Quote } from './model';

export type PriceSource = 'metals' | 'syp' | 'crypto' | 'stocks';
export const WATCHED: PriceSource[] = ['metals', 'syp', 'crypto', 'stocks'];

const HOUR = 3600_000;

/** Failed attempts in a row before a source counts as down. A retry follows 90 s after a failure. */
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

/** Sources whose prices are out of date, with when they were last fetched, oldest first. */
export function staleSources(
  status: Record<PriceSource, { failures: number }>,
  quotes: Record<string, Pick<Quote, 'key' | 'fetchedAt'>>,
  now: number,
): { source: PriceSource; fetchedAt: string }[] {
  const out: { source: PriceSource; fetchedAt: string }[] = [];
  for (const source of WATCHED) {
    if ((status[source]?.failures ?? 0) < FAILURES_BEFORE_WARNING) continue;
    let newest = 0;
    for (const q of Object.values(quotes)) {
      if (KEYS[source].some((p) => q.key.startsWith(p))) newest = Math.max(newest, Date.parse(q.fetchedAt) || 0);
    }
    if (newest > 0 && now - newest > STALE_AFTER_MS[source]) out.push({ source, fetchedAt: new Date(newest).toISOString() });
  }
  return out.sort((a, b) => (a.fetchedAt < b.fetchedAt ? -1 : 1));
}

/**
 * The sources the values on screen depend on: Syrian market prices always (every SYP amount uses
 * them), the others only while a held asset is valued with their live price.
 */
export function sourcesInUse(assets: Pick<Asset, 'type' | 'archived' | 'useManualPrice'>[]): Set<PriceSource> {
  const used = new Set<PriceSource>(['syp']);
  for (const a of assets) {
    if (a.archived || a.useManualPrice) continue;
    if (a.type === 'gold' || a.type === 'silver') used.add('metals');
    else if (a.type === 'crypto') used.add('crypto');
    else if (a.type === 'stock') used.add('stocks');
  }
  return used;
}
