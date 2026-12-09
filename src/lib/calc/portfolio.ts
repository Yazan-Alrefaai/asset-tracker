import { zeroIfNoise } from '../format';
import { ASSET_TYPES, type Asset, type AssetType, type Tx } from '../model';
import type { Market } from './market';
import { type UnitValue, liveTradePrice, unitValue } from './valuation';

const EPS = 1e-9;

export interface Holding {
  asset: Asset;
  quantity: number;
  /** Cost of what you still hold (average-cost method), in USD and in SYP. */
  costUsd: number;
  costSyp: number | null;
  /** Profit already taken by selling. */
  realizedUsd: number;
  realizedSyp: number | null;
  unit: UnitValue;
  valueUsd: number | null;
  valueSyp: number | null;
  pnlUsd: number | null;
  pnlSyp: number | null;
  pnlPct: number | null;
  pnlPctSyp: number | null;
  avgCostUsd: number | null;
  avgCostSyp: number | null;
  /** A sell was larger than the amount held at that time. */
  oversold: boolean;
  txCount: number;
}

const addN = (a: number | null, b: number | null): number | null => (a == null || b == null ? null : a + b);

/** Amount of a transaction expressed in SYP (new), or null when the SYP rate of that day is unknown. */
function sypAmount(amountInCurrency: number, t: Tx): number | null {
  if (t.currency === 'SYP') return amountInCurrency;
  if (t.sypRate == null || !(t.sypRate > 0)) return null;
  return (amountInCurrency / (t.usdRate > 0 ? t.usdRate : 1)) * t.sypRate;
}

export function sortTxs(txs: Tx[]): Tx[] {
  return [...txs].sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1));
}

interface SellResult {
  usd: number;
  syp: number | null;
  costUsd: number;
  costSyp: number | null;
}

interface Ledger {
  qty: number;
  costUsd: number;
  costSyp: number | null;
  /** The part of that cost which went on fees (for gold, the making charge). */
  feesUsd: number;
  feesSyp: number | null;
  realizedUsd: number;
  realizedSyp: number | null;
  oversold: boolean;
  /** Profit taken by each sell (average-cost method), by transaction id. */
  sells: Map<number, SellResult>;
}

/**
 * Walks the transactions (in sortTxs order) with the average-cost method. Only the day of each one is known,
 * not the time, so the order you typed them in stands, except for a sale bigger than what you held: it must
 * have come after some of that day's buys typed later, so just enough of those count first, in the order you
 * typed them. A sale you could cover keeps its place: selling an old ring and then buying a new one on one
 * visit to the jeweler must not blend the two into one average cost.
 */
function runLedger(list: Tx[]): Ledger {
  let qty = 0;
  let costUsd = 0;
  let costSyp: number | null = 0;
  let feesUsd = 0;
  let feesSyp: number | null = 0;
  let realizedUsd = 0;
  let realizedSyp: number | null = 0;
  // What the sales were worked out from (for each, the larger of what it brought in and what the part sold
  // had cost), to tell a real profit from float noise.
  let soldUsd = 0;
  let soldSyp = 0;
  let oversold = false;
  const sells = new Map<number, SellResult>();

  const apply = (t: Tx): void => {
    const usdRate = t.usdRate > 0 ? t.usdRate : 1;
    const gross = t.quantity * t.price;
    if (t.kind === 'buy') {
      const total = gross + t.fees;
      costUsd += total / usdRate;
      costSyp = addN(costSyp, sypAmount(total, t));
      feesUsd += t.fees / usdRate;
      feesSyp = addN(feesSyp, sypAmount(t.fees, t));
      qty += t.quantity;
    } else {
      const proceeds = gross - t.fees;
      if (t.quantity > qty + EPS) oversold = true;
      const frac = qty > EPS ? Math.min(1, t.quantity / qty) : 0;
      const partUsd: number = costUsd * frac;
      const partSyp: number | null = costSyp == null ? null : costSyp * frac;
      const gainUsd = proceeds / usdRate - partUsd;
      const proceedsSyp = sypAmount(proceeds, t);
      const gainSyp = proceedsSyp == null || partSyp == null ? null : proceedsSyp - partSyp;
      sells.set(t.id, { usd: gainUsd, syp: gainSyp, costUsd: partUsd, costSyp: partSyp });
      realizedUsd += gainUsd;
      realizedSyp = realizedSyp == null || gainSyp == null ? null : realizedSyp + gainSyp;
      soldUsd += Math.max(Math.abs(proceeds / usdRate), Math.abs(partUsd));
      soldSyp += Math.max(Math.abs(proceedsSyp ?? 0), Math.abs(partSyp ?? 0));
      costUsd -= partUsd;
      costSyp = costSyp == null || partSyp == null ? null : costSyp - partSyp;
      feesUsd -= feesUsd * frac;
      feesSyp = feesSyp == null ? null : feesSyp - feesSyp * frac;
      // Never below zero: selling more than you had must not swallow the next buys.
      qty = Math.max(0, qty - t.quantity);
      if (qty <= EPS) {
        // Sold out: what is left cost nothing, in either currency, so the next buy starts clean even if
        // an earlier buy had no SYP rate.
        qty = 0;
        costUsd = 0;
        costSyp = 0;
        feesUsd = 0;
        feesSyp = 0;
      }
    }
  };

  // Positions of the buys already counted ahead of a sale typed before them.
  const early = new Set<number>();
  for (let i = 0; i < list.length; i++) {
    if (early.has(i)) continue;
    const t = list[i];
    if (t.kind === 'sell') {
      for (let j = i + 1; j < list.length && list[j].date === t.date && t.quantity > qty + EPS; j++) {
        if (list[j].kind === 'buy' && !early.has(j)) {
          apply(list[j]);
          early.add(j);
        }
      }
    }
    apply(t);
  }
  // Selling at the price paid leaves rounding that adds up over sales of millions: 3,000,000 dollars sold
  // back at the rate paid, in ten lots, left 1.2e-7 pounds. That is no profit, so it is exactly 0.
  realizedUsd = zeroIfNoise(realizedUsd, soldUsd);
  if (realizedSyp != null) realizedSyp = zeroIfNoise(realizedSyp, soldSyp);
  return { qty, costUsd, costSyp, feesUsd, feesSyp, realizedUsd, realizedSyp, oversold, sells };
}

export function computeHolding(asset: Asset, txs: Tx[], m: Market): Holding {
  const list = sortTxs(txs.filter((t) => t.assetId === asset.id));
  const ledger = runLedger(list);
  let { qty, costUsd, costSyp } = ledger;
  const { realizedUsd, realizedSyp, oversold } = ledger;

  if (qty < EPS) {
    qty = Math.max(0, qty);
    if (qty < EPS) {
      qty = 0;
      costUsd = 0;
      if (costSyp != null) costSyp = 0;
    }
  }

  const unit = unitValue(asset, m);
  const hasQty = qty > EPS;
  const valueUsd = unit.usd == null ? null : qty * unit.usd;
  const valueSyp = unit.syp == null ? null : qty * unit.syp;
  const pnlUsd = hasQty && valueUsd != null ? valueUsd - costUsd : null;
  const pnlSyp = hasQty && valueSyp != null && costSyp != null ? valueSyp - costSyp : null;

  return {
    asset,
    quantity: qty,
    costUsd,
    costSyp,
    realizedUsd,
    realizedSyp,
    unit,
    valueUsd,
    valueSyp,
    pnlUsd,
    pnlSyp,
    pnlPct: pnlUsd != null && costUsd > EPS ? pnlUsd / costUsd : null,
    pnlPctSyp: pnlSyp != null && costSyp != null && costSyp > EPS ? pnlSyp / costSyp : null,
    avgCostUsd: hasQty ? costUsd / qty : null,
    avgCostSyp: hasQty && costSyp != null ? costSyp / qty : null,
    oversold,
    txCount: list.length,
  };
}

/** Profit or loss of one transaction. */
export interface TxOutcome {
  pnlUsd: number | null;
  pnlSyp: number | null;
  pctUsd: number | null;
  pctSyp: number | null;
}

const pct = (gain: number | null, cost: number | null): number | null =>
  gain == null || cost == null || cost <= EPS ? null : gain / cost;

/**
 * Profit or loss of each transaction, by id:
 * - a buy: what that amount is worth at today's price minus what it cost (fees included);
 * - a sell: the profit taken by that sale (average-cost method, same as the asset's total).
 */
export function txOutcomes(asset: Asset, txs: Tx[], m: Market): Map<number, TxOutcome> {
  const list = sortTxs(txs.filter((t) => t.assetId === asset.id));
  const { sells } = runLedger(list);
  const unit = unitValue(asset, m);
  const out = new Map<number, TxOutcome>();
  for (const t of list) {
    if (t.kind === 'sell') {
      const s = sells.get(t.id);
      if (s) out.set(t.id, { pnlUsd: s.usd, pnlSyp: s.syp, pctUsd: pct(s.usd, s.costUsd), pctSyp: pct(s.syp, s.costSyp) });
      continue;
    }
    const total = t.quantity * t.price + t.fees;
    const costUsd = total / (t.usdRate > 0 ? t.usdRate : 1);
    const costSyp = sypAmount(total, t);
    const pnlUsd = unit.usd == null ? null : t.quantity * unit.usd - costUsd;
    const pnlSyp = unit.syp == null || costSyp == null ? null : t.quantity * unit.syp - costSyp;
    out.set(t.id, { pnlUsd, pnlSyp, pctUsd: pct(pnlUsd, costUsd), pctSyp: pct(pnlSyp, costSyp) });
  }
  return out;
}

/** Today's price of one unit compared with your average cost per unit (fees included). */
export function vsAverageCost(h: Holding): TxOutcome {
  const pnlUsd = h.unit.usd != null && h.avgCostUsd != null ? h.unit.usd - h.avgCostUsd : null;
  const pnlSyp = h.unit.syp != null && h.avgCostSyp != null ? h.unit.syp - h.avgCostSyp : null;
  return { pnlUsd, pnlSyp, pctUsd: pct(pnlUsd, h.avgCostUsd), pctSyp: pct(pnlSyp, h.avgCostSyp) };
}

/** Break-even in one currency, per unit. */
export interface BreakEvenPrice {
  /** Selling at this price gets back what you paid: your average cost, fees and making charge included. */
  at: number;
  /** The part of `at` that went on fees (for gold, the making charge), which a buyer does not pay back. */
  fees: number;
  /** What buyers pay today (the market's buy price). */
  market: number;
  /** How much the market price must still rise to reach `at` (0 or less: it already has). */
  rise: number;
}

export interface BreakEven {
  usd: BreakEvenPrice | null;
  syp: BreakEvenPrice | null;
}

/**
 * The price per unit at which selling what you hold gets back what you paid, next to what buyers pay
 * today, in USD and in SYP. A currency is left out when one of its figures is unknown, or when the asset
 * is that currency itself (a dollar always sells for a dollar). Null when nothing is held or nothing is known,
 * and for a price you set yourself.
 */
export function breakEven(asset: Asset, txs: Tx[], m: Market): BreakEven | null {
  // Pounds are the home currency: their price in dollars is a tiny reciprocal nobody sells by.
  if (asset.type === 'cash' && asset.symbol === 'SYP') return null;
  // A price you set yourself is your own valuation, not what buyers pay, and "hide numbers" keeps it private.
  if (unitValue(asset, m).basis === 'manual') return null;
  const l = runLedger(sortTxs(txs.filter((t) => t.assetId === asset.id)));
  if (l.qty <= EPS) return null;
  const side = (currency: 'USD' | 'SYP', cost: number | null, fees: number | null): BreakEvenPrice | null => {
    if (cost == null || fees == null || (asset.type === 'cash' && asset.symbol === currency)) return null;
    const market = liveTradePrice(asset, m, 'sell', currency);
    if (market == null || !(market > 0)) return null;
    const at = cost / l.qty;
    return { at, fees: fees / l.qty, market, rise: (at - market) / market };
  };
  const usd = side('USD', l.costUsd, l.feesUsd);
  const syp = side('SYP', l.costSyp, l.feesSyp);
  return usd || syp ? { usd, syp } : null;
}

export type HoldingSort = 'name' | 'value' | 'pnl' | 'pnlPct';

/**
 * Holdings in table order. Sold-out assets always go last; missing numbers sort after real ones
 * in either direction, and ties keep a stable order by name.
 */
export function sortHoldings(hs: Holding[], key: HoldingSort, dir: 'asc' | 'desc', locale = 'en'): Holding[] {
  const val = (h: Holding): number | string | null =>
    key === 'name' ? h.asset.name : key === 'value' ? h.valueUsd : key === 'pnl' ? h.pnlUsd : h.pnlPct;
  const sign = dir === 'asc' ? 1 : -1;
  return [...hs].sort((a, b) => {
    const soldA = a.quantity === 0;
    const soldB = b.quantity === 0;
    if (soldA !== soldB) return soldA ? 1 : -1;
    const va = val(a);
    const vb = val(b);
    if (va == null || vb == null) {
      if (va != null) return -1;
      if (vb != null) return 1;
    } else if (va !== vb) {
      return sign * (typeof va === 'string' ? va.localeCompare(vb as string, locale) : (va as number) - (vb as number));
    }
    return a.asset.name.localeCompare(b.asset.name, locale);
  });
}

export interface TypeSlice {
  type: AssetType;
  valueUsd: number;
  /** Sum of the holdings' own SYP values (null when one has none), so pounds never go through dollars. */
  valueSyp: number | null;
  share: number;
}

export interface Summary {
  valueUsd: number;
  valueSyp: number | null;
  costUsd: number;
  costSyp: number | null;
  /** Unrealized profit/loss of the priced holdings. */
  pnlUsd: number;
  pnlSyp: number | null;
  pnlPct: number | null;
  pnlPctSyp: number | null;
  realizedUsd: number;
  realizedSyp: number | null;
  /** Holdings with an amount but no price yet. */
  missing: number;
  openCount: number;
  slices: TypeSlice[];
}

export function summarize(holdings: Holding[]): Summary {
  let valueUsd = 0;
  let valueSyp: number | null = 0;
  let costUsd = 0;
  let costSyp: number | null = 0;
  let pnlUsd = 0;
  let pnlSyp: number | null = 0;
  let pricedCostUsd = 0;
  let pricedCostSyp: number | null = 0;
  let realizedUsd = 0;
  let realizedSyp: number | null = 0;
  let missing = 0;
  let openCount = 0;
  const byType = new Map<AssetType, number>();
  const sypByType = new Map<AssetType, number | null>();

  for (const h of holdings) {
    realizedUsd += h.realizedUsd;
    realizedSyp = addN(realizedSyp, h.realizedSyp);
    if (h.quantity <= EPS) continue;
    openCount++;
    costUsd += h.costUsd;
    costSyp = addN(costSyp, h.costSyp);
    if (h.valueUsd == null) {
      missing++;
      continue;
    }
    valueUsd += h.valueUsd;
    valueSyp = addN(valueSyp, h.valueSyp);
    pnlUsd += h.valueUsd - h.costUsd;
    pnlSyp = addN(pnlSyp, h.pnlSyp);
    pricedCostUsd += h.costUsd;
    pricedCostSyp = addN(pricedCostSyp, h.costSyp);
    byType.set(h.asset.type, (byType.get(h.asset.type) ?? 0) + h.valueUsd);
    const typeSyp = sypByType.get(h.asset.type);
    sypByType.set(h.asset.type, addN(typeSyp === undefined ? 0 : typeSyp, h.valueSyp));
  }

  const slices = ASSET_TYPES.filter((t) => (byType.get(t) ?? 0) > 0).map((type) => ({
    type,
    valueUsd: byType.get(type) ?? 0,
    valueSyp: sypByType.get(type) ?? null,
    share: valueUsd > 0 ? (byType.get(type) ?? 0) / valueUsd : 0,
  }));

  return {
    valueUsd,
    valueSyp,
    costUsd,
    costSyp,
    pnlUsd,
    pnlSyp,
    pnlPct: pricedCostUsd > EPS ? pnlUsd / pricedCostUsd : null,
    pnlPctSyp: pnlSyp != null && pricedCostSyp != null && pricedCostSyp > EPS ? pnlSyp / pricedCostSyp : null,
    realizedUsd,
    realizedSyp,
    missing,
    openCount,
    slices,
  };
}
