/**
 * Zakat calculator (a calculator, not a fatwa).
 * - Nisab: 85 g of pure gold, or 595 g of silver (the user chooses).
 * - Rate: 2.5% of net zakatable wealth, when it reaches the nisab.
 * - By default: gold, silver, cash, crypto and stocks count; "other" assets (home, car…) do not.
 *   Worn jewelry is optional because scholars differ. Each asset can be switched on/off.
 */
import { TROY_OUNCE_GRAMS } from './catalog';
import { type Market, usdPerUnit, usdToSyp } from './calc/market';
import type { Holding } from './calc/portfolio';
import type { AssetType } from './model';

export const ZAKAT_RATE = 0.025;
export const NISAB_GOLD_GRAMS = 85;
export const NISAB_SILVER_GRAMS = 595;

const DEFAULT_TYPES: Record<AssetType, boolean> = {
  gold: true,
  silver: true,
  cash: true,
  crypto: true,
  stock: true,
  manual: false,
};

export type ZakatReason = 'type' | 'jewelry' | 'override' | 'noPrice' | 'empty';

export interface ZakatRow {
  holding: Holding;
  included: boolean;
  /** Why it is excluded (or 'override' when the user changed the default). */
  reason: ZakatReason | null;
  valueUsd: number | null;
  valueSyp: number | null;
  /** Grams of pure gold/silver, for "zakat in kind". */
  fineGrams: number | null;
}

export interface ZakatOptions {
  basis: 'gold' | 'silver';
  includeJewelry: boolean;
  overrides: Record<string, boolean>;
  debts: number;
  debtsCurrency: string;
}

export interface ZakatResult {
  rows: ZakatRow[];
  /** Value of the nisab, in USD and SYP, for both bases. */
  nisab: { gold: { usd: number | null; syp: number | null }; silver: { usd: number | null; syp: number | null } };
  nisabUsd: number | null;
  totalUsd: number;
  totalSyp: number | null;
  debtsUsd: number | null;
  /** null while the debts are in a currency with no rate yet, so they cannot be taken off. */
  netUsd: number | null;
  netSyp: number | null;
  /** null when unknown: no metal prices for the nisab yet, or debts that cannot be taken off yet. */
  reachesNisab: boolean | null;
  dueUsd: number;
  dueSyp: number | null;
  /**
   * The part of the zakat due for the counted gold/silver, in pure grams, if given in kind: 2.5% of the
   * grams, reduced in the same proportion as the wealth when debts are subtracted.
   */
  goldGramsDue: number;
  silverGramsDue: number;
  /** Some counted wealth is not gold or silver, so that part of the zakat is paid in money. */
  restInMoney: boolean;
}

/** Value of one gram of pure metal in USD (Syrian market 24K price when local pricing is on). */
function gramValue(m: Market, metal: 'gold' | 'silver'): { usd: number | null; syp: number | null } {
  if (metal === 'gold') {
    const local = m.metalPricing === 'local' ? m.localGold['24K']?.buy : undefined;
    if (local != null) return { syp: local, usd: m.sypSell ? local / m.sypSell : null };
    const usd = m.xau == null ? null : m.xau / TROY_OUNCE_GRAMS;
    return { usd, syp: usdToSyp(m, usd) };
  }
  const usd = m.xag == null ? null : m.xag / TROY_OUNCE_GRAMS;
  return { usd, syp: usdToSyp(m, usd) };
}

/** Whether an asset counts before any per-asset override. */
export function defaultIncluded(a: Pick<Holding['asset'], 'type' | 'form'>, includeJewelry: boolean): boolean {
  if (!DEFAULT_TYPES[a.type]) return false;
  return !((a.type === 'gold' || a.type === 'silver') && a.form === 'jewelry' && !includeJewelry);
}

export function computeZakat(holdings: Holding[], m: Market, o: ZakatOptions): ZakatResult {
  const rows: ZakatRow[] = holdings.map((h) => {
    const a = h.asset;
    const isMetal = a.type === 'gold' || a.type === 'silver';
    let included = defaultIncluded(a, o.includeJewelry);
    let reason: ZakatReason | null = included ? null : DEFAULT_TYPES[a.type] ? 'jewelry' : 'type';
    const override = o.overrides[String(a.id)];
    if (override !== undefined && override !== included) {
      included = override;
      reason = 'override';
    }
    if (h.quantity <= 0) {
      included = false;
      reason = 'empty';
    } else if (included && h.valueUsd == null) {
      included = false;
      reason = 'noPrice';
    }
    const fineGrams = isMetal ? h.quantity * (a.unitGrams ?? 1) * (a.purity ?? 1) : null;
    return { holding: h, included, reason, valueUsd: h.valueUsd, valueSyp: h.valueSyp, fineGrams };
  });

  const gold = gramValue(m, 'gold');
  const silver = gramValue(m, 'silver');
  const nisab = {
    gold: { usd: gold.usd == null ? null : gold.usd * NISAB_GOLD_GRAMS, syp: gold.syp == null ? null : gold.syp * NISAB_GOLD_GRAMS },
    silver: {
      usd: silver.usd == null ? null : silver.usd * NISAB_SILVER_GRAMS,
      syp: silver.syp == null ? null : silver.syp * NISAB_SILVER_GRAMS,
    },
  };
  const nisabUsd = o.basis === 'gold' ? nisab.gold.usd : nisab.silver.usd;

  let totalUsd = 0;
  let totalSyp: number | null = 0;
  let goldGrams = 0;
  let silverGrams = 0;
  let restInMoney = false;
  for (const r of rows) {
    if (!r.included) continue;
    totalUsd += r.valueUsd ?? 0;
    totalSyp = totalSyp == null || r.valueSyp == null ? null : totalSyp + r.valueSyp;
    if (r.holding.asset.type === 'gold') goldGrams += r.fineGrams ?? 0;
    else if (r.holding.asset.type === 'silver') silverGrams += r.fineGrams ?? 0;
    else if ((r.valueUsd ?? 0) > 0) restInMoney = true;
  }

  const rate = usdPerUnit(m, o.debtsCurrency);
  const debtsUsd = o.debts > 0 ? (rate == null ? null : o.debts * rate) : 0;
  // Debts in pounds come off the pound total as they are: a trip through dollars would lose the spread.
  const debtsSyp = o.debts > 0 ? (o.debtsCurrency === 'SYP' ? o.debts : usdToSyp(m, debtsUsd)) : 0;
  // Debts with no rate yet leave the net unknown, rather than zakat being worked out on the whole wealth.
  const netUsd = debtsUsd == null ? null : Math.max(0, totalUsd - debtsUsd);
  const netSyp = totalSyp == null || debtsSyp == null || netUsd == null ? null : Math.max(0, totalSyp - debtsSyp);
  let reachesNisab: boolean | null = null;
  if (nisabUsd != null) {
    if (netUsd != null) reachesNisab = netUsd >= nisabUsd && netUsd > 0;
    // Debts only lower the wealth: below the nisab before them is below it after them too.
    else if (totalUsd < nisabUsd || totalUsd <= 0) reachesNisab = false;
  }
  const due = reachesNisab === true;
  // Debts lower the zakat, so they lower the part given in kind by the same share.
  const share = due && totalUsd > 0 ? (netUsd ?? 0) / totalUsd : 0;

  return {
    rows,
    nisab,
    nisabUsd,
    totalUsd,
    totalSyp,
    debtsUsd,
    netUsd,
    netSyp,
    reachesNisab,
    dueUsd: due && netUsd != null ? netUsd * ZAKAT_RATE : 0,
    dueSyp: due && netSyp != null ? netSyp * ZAKAT_RATE : due ? null : 0,
    goldGramsDue: goldGrams * ZAKAT_RATE * share,
    silverGramsDue: silverGrams * ZAKAT_RATE * share,
    restInMoney: due && restInMoney,
  };
}
