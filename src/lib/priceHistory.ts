/**
 * Price history of each asset: the app saves the price of one unit once a day (the last price of the
 * day wins), and the asset page draws it. Pure functions, no React or database.
 *
 * Only prices that were really updated that day are saved. When the app starts with prices saved on
 * an earlier day and cannot reach the sources (offline, power cut), saving them under today's date
 * would draw a flat line that never happened; that day is left out instead.
 */
import { karatLabel } from './catalog';
import type { Market } from './calc/market';
import type { PerfPoint } from './calc/performance';
import { unitValue } from './calc/valuation';
import { todayLocal } from './dates';
import type { Asset, AssetPrice, Quote } from './model';

/**
 * The saved quote an asset's live price comes from, or null when the price is the user's own
 * (an own price, or the dollar rate typed in Settings). Follows the same choices as `unitValue`.
 */
export function priceQuoteKey(a: Asset, m: Market): string | null {
  if ((a.type === 'manual' || a.useManualPrice) && a.manualPrice != null) return null;
  switch (a.type) {
    case 'crypto':
      return `crypto:${a.symbol}`;
    case 'stock':
      return `stock:${a.symbol.toUpperCase()}`;
    case 'gold': {
      if (m.metalPricing === 'local') {
        const label = karatLabel(a.purity ?? 1);
        if (label && m.localGold[label]) return `sygold:${label}`;
        if (m.localGold['24K']) return 'sygold:24K';
      }
      return 'metal:XAU';
    }
    case 'silver':
      return 'metal:XAG';
    case 'cash':
      if (a.symbol === 'USD' || a.symbol === 'SYP') return m.sypSource === 'manual' ? null : 'syp:USD';
      return m.sypPer[a.symbol] ? `syp:${a.symbol}` : `fx:${a.symbol}`;
    default:
      return null;
  }
}

/** The local day a quote was fetched on, or null when the time is not readable. */
export function fetchedOn(q: Pick<Quote, 'fetchedAt'>): string | null {
  const t = Date.parse(q.fetchedAt);
  return Number.isFinite(t) ? todayLocal(new Date(t)) : null;
}

const finite = (v: number | null): number | null => (v != null && Number.isFinite(v) ? v : null);

/**
 * Today's price of each asset, to save in the price history. Left out: archived assets, assets with
 * no price, and assets whose live price was not updated today.
 */
export function todaysPrices(assets: Asset[], quotes: Record<string, Quote>, m: Market, today: string): AssetPrice[] {
  const out: AssetPrice[] = [];
  for (const a of assets) {
    if (a.archived) continue;
    const key = priceQuoteKey(a, m);
    if (key != null) {
      const q = quotes[key];
      if (!q || fetchedOn(q) !== today) continue;
    }
    const u = unitValue(a, m);
    const usd = finite(u.usd);
    const syp = finite(u.syp);
    if (usd == null && syp == null) continue;
    out.push({ assetId: a.id, date: today, usd, syp });
  }
  return out;
}

export interface PriceSeries {
  /** What the line shows: the price of one unit, or for US dollars the dollar rate in pounds. */
  kind: 'price' | 'dollarRate';
  currency: 'USD' | 'SYP';
  points: PerfPoint[];
  /** Both currencies have prices, so the reader may switch. */
  canSwitch: boolean;
  /** First and last day saved, and how many days (in the currency shown). */
  first: string | null;
  last: string | null;
  days: number;
}

/**
 * What to draw for an asset, in the currency asked for when it has prices in it.
 * Null for Syrian pounds: one pound is always one pound, and the dollar rate is on the dollars page.
 * US dollars are always drawn in pounds (a dollar is always a dollar): that line is the dollar rate.
 */
export function priceSeries(a: Pick<Asset, 'type' | 'symbol'>, rows: AssetPrice[], want: 'USD' | 'SYP'): PriceSeries | null {
  if (a.type === 'cash' && a.symbol === 'SYP') return null;
  const sorted = [...rows].sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
  const pts = (cur: 'USD' | 'SYP'): PerfPoint[] =>
    sorted.flatMap((r) => {
      const v = cur === 'USD' ? r.usd : r.syp;
      return v == null ? [] : [{ date: r.date, value: v, invested: null }];
    });
  const usd = pts('USD');
  const syp = pts('SYP');
  const dollarRate = a.type === 'cash' && a.symbol === 'USD';
  const currency: 'USD' | 'SYP' = dollarRate
    ? 'SYP'
    : (want === 'SYP' && syp.length) || (want === 'USD' && !usd.length && syp.length)
      ? 'SYP'
      : 'USD';
  const points = currency === 'SYP' ? syp : usd;
  return {
    kind: dollarRate ? 'dollarRate' : 'price',
    currency,
    points,
    canSwitch: !dollarRate && usd.length > 0 && syp.length > 0,
    first: points[0]?.date ?? null,
    last: points[points.length - 1]?.date ?? null,
    days: points.length,
  };
}
