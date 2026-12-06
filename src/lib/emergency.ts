/**
 * Emergency fund: how many months of spending your cash would cover. Pure calculations
 * (no React, no database).
 *
 * The ratio is always worked out in US dollars: cash at today's value against spending at each
 * entry's own day rate (or the user's own monthly amount, converted at today's rate).
 */
import type { Market } from './calc/market';
import { summarize, type Holding } from './calc/portfolio';
import { monthOf, summarizeFlows } from './cashflow';
import type { CashFlow } from './model';

/** Goals the user can pick, in months of spending. */
export const EMERGENCY_TARGETS = [3, 6, 12] as const;
export type EmergencyTarget = (typeof EMERGENCY_TARGETS)[number];
export const DEFAULT_EMERGENCY_TARGET: EmergencyTarget = 6;

/** At most this many recent full months are averaged. */
export const AVERAGE_MONTHS = 6;
/** Fewer months than this is a thin cushion, whatever the goal. */
export const THIN_BELOW = 3;
/** When the very first entry is after this day of its month, that month was only partly recorded. */
export const PARTIAL_AFTER_DAY = 7;

export function isEmergencyTarget(v: unknown): v is EmergencyTarget {
  return (EMERGENCY_TARGETS as readonly unknown[]).includes(v);
}

export type Spending =
  | {
      kind: 'expenses';
      /** The months averaged ("YYYY-MM"), oldest first. */
      months: string[];
      usd: number;
      /** null when an entry has no SYP rate for its day */
      syp: number | null;
    }
  | {
      kind: 'own';
      amount: number;
      currency: 'USD' | 'SYP';
      /** null when there is no dollar rate to convert an SYP amount */
      usd: number | null;
      syp: number | null;
    };

/**
 * Average monthly spending from recorded expenses, or null when there is no full month yet.
 *
 * - The current month is left out (it is not over).
 * - Only months with at least one expense count: a month nobody recorded is not a month of
 *   spending nothing, and counting it would make the cash look like it lasts longer.
 * - The first month is left out when recording started after the 7th of it (it is only part of a
 *   month), unless it is the only full month there is.
 * - The last {@link AVERAGE_MONTHS} months that are left are averaged.
 */
export function averageSpending(flows: CashFlow[], today: string): Extract<Spending, { kind: 'expenses' }> | null {
  const thisMonth = monthOf(today);
  const byMonth = new Map<string, CashFlow[]>();
  let first: string | null = null;
  for (const f of flows) {
    if (first == null || f.date < first) first = f.date;
    if (f.kind !== 'expense') continue;
    const key = monthOf(f.date);
    if (key >= thisMonth) continue;
    const list = byMonth.get(key);
    if (list) list.push(f);
    else byMonth.set(key, [f]);
  }
  let months = [...byMonth.keys()].sort();
  if (first && months.length > 1 && months[0] === monthOf(first) && Number(first.slice(8, 10)) > PARTIAL_AFTER_DAY) {
    months = months.slice(1);
  }
  months = months.slice(-AVERAGE_MONTHS);
  if (!months.length) return null;

  let usd = 0;
  let syp: number | null = 0;
  for (const key of months) {
    const s = summarizeFlows(byMonth.get(key) ?? []);
    usd += s.expenseUsd;
    syp = syp == null || s.expenseSyp == null ? null : syp + s.expenseSyp;
  }
  return { kind: 'expenses', months, usd: usd / months.length, syp: syp == null ? null : syp / months.length };
}

/** The user's own monthly amount, in both currencies (dollars are valued as elsewhere in the app). */
export function ownSpending(amount: number, currency: 'USD' | 'SYP', m: Pick<Market, 'sypBuy' | 'sypSell'>): Extract<Spending, { kind: 'own' }> {
  if (currency === 'USD') return { kind: 'own', amount, currency, usd: amount, syp: m.sypBuy ? amount * m.sypBuy : null };
  return { kind: 'own', amount, currency, usd: m.sypSell ? amount / m.sypSell : null, syp: amount };
}

export type EmergencyLevel = 'unknown' | 'thin' | 'building' | 'reached';

export interface EmergencyStatus {
  /** Value of the cash & currencies holdings that have a price. */
  cashUsd: number;
  cashSyp: number | null;
  /** Cash holdings still held. */
  cashCount: number;
  /** Cash holdings with no rate yet: not counted, so the cushion may be larger than shown. */
  missing: number;
  /** null = not enough information about spending yet */
  spending: Spending | null;
  /** Cash ÷ monthly spending; null when spending is unknown. */
  monthsCovered: number | null;
  target: EmergencyTarget;
  /** target × monthly spending */
  targetUsd: number | null;
  /** How much more cash would reach the goal (0 once reached). */
  shortUsd: number | null;
  level: EmergencyLevel;
}

export interface EmergencySettings {
  emergencyMonths: EmergencyTarget;
  emergencyMonthly: number | null;
  emergencyCurrency: 'USD' | 'SYP';
}

/** Where the emergency fund stands. `holdings` and `flows` are already limited to the portfolio shown. */
export function emergencyStatus(
  holdings: Holding[],
  flows: CashFlow[],
  s: EmergencySettings,
  m: Pick<Market, 'sypBuy' | 'sypSell'>,
  today: string,
): EmergencyStatus {
  const cash = summarize(holdings.filter((h) => h.asset.type === 'cash'));
  const cashUsd = Math.max(0, cash.valueUsd);
  const cashSyp = cash.valueSyp == null ? null : Math.max(0, cash.valueSyp);
  const spending = s.emergencyMonthly != null && s.emergencyMonthly > 0 ? ownSpending(s.emergencyMonthly, s.emergencyCurrency, m) : averageSpending(flows, today);
  const perMonth = spending?.usd != null && spending.usd > 0 ? spending.usd : null;
  const target = isEmergencyTarget(s.emergencyMonths) ? s.emergencyMonths : DEFAULT_EMERGENCY_TARGET;
  const monthsCovered = perMonth == null ? null : cashUsd / perMonth;
  const targetUsd = perMonth == null ? null : perMonth * target;
  return {
    cashUsd,
    cashSyp,
    cashCount: cash.openCount,
    missing: cash.missing,
    spending,
    monthsCovered,
    target,
    targetUsd,
    shortUsd: targetUsd == null ? null : Math.max(0, targetUsd - cashUsd),
    level: monthsCovered == null ? 'unknown' : monthsCovered >= target ? 'reached' : monthsCovered < THIN_BELOW ? 'thin' : 'building',
  };
}
