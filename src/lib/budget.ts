/** Monthly spending budget for income & expenses: pure calculations (no React, no database). */
import { unitsPerUsdNow, type Market } from './calc/market';
import { filterFlows, flowSyp, flowUsd, monthOf } from './cashflow';
import type { CashFlow, Recurring } from './model';
import { dueDates, occurrenceIn } from './recurring';

export interface Budget {
  /** Spending limit per month (null or ≤ 0 = no budget). */
  limit: number | null;
  currency: 'USD' | 'SYP';
  /** Only this portfolio's expenses (null = all portfolios). */
  portfolioId: number | null;
}

export type BudgetLevel = 0 | 80 | 100;

export interface BudgetStatus {
  month: string;
  currency: 'USD' | 'SYP';
  limit: number;
  spent: number;
  /** The part of `spent` from repeating entries (rent, subscriptions): each comes once a month. */
  repeating: number;
  /** spent ÷ limit (1 = exactly at the limit) */
  ratio: number;
  /** limit − spent (negative when over budget) */
  remaining: number;
  /** 100 = at or over the limit, 80 = at least 80% used, 0 = below 80% */
  level: BudgetLevel;
}

/** Share of the budget that triggers the first warning. */
export const BUDGET_WARN_AT = 0.8;

type Priced = Pick<CashFlow, 'amount' | 'currency' | 'usdRate' | 'sypRate'>;

/** An expense in pounds at its own day's rate, or at today's rate (`sypBuy`) when its day has none. */
function inPounds(f: Priced, sypBuy: number | null): number | null {
  const syp = flowSyp(f);
  if (syp != null) return syp;
  return sypBuy != null && sypBuy > 0 ? flowUsd(f) * sypBuy : null;
}

/** An expense in the budget's currency, as the budget counts it (null when it has no rate). */
function inBudgetCurrency(f: Priced, currency: Budget['currency'], sypBuy: number | null): number | null {
  return currency === 'USD' ? flowUsd(f) : inPounds(f, sypBuy);
}

/**
 * How much of the month's budget is used. Expenses keep their own day's rate; in an SYP budget,
 * entries without an SYP rate for their day are converted at today's market rate (`sypBuy`).
 */
export function budgetStatus(flows: CashFlow[], month: string, b: Budget, sypBuy: number | null): BudgetStatus | null {
  if (b.limit == null || !(b.limit > 0)) return null;
  const expenses = filterFlows(flows, { portfolioId: b.portfolioId ?? 'all', period: { kind: 'month', key: month }, kind: 'expense' });
  let spent = 0;
  let repeating = 0;
  for (const f of expenses) {
    // Entry by entry, so one entry without a rate does not send every pound paid through dollars
    // and back at today's rate.
    const v = inBudgetCurrency(f, b.currency, sypBuy);
    if (v == null) return null;
    spent += v;
    if (f.recurringId != null) repeating += v;
  }
  const ratio = spent / b.limit;
  return {
    month,
    currency: b.currency,
    limit: b.limit,
    spent,
    repeating,
    ratio,
    remaining: b.limit - spent,
    level: ratio >= 1 ? 100 : ratio >= BUDGET_WARN_AT ? 80 : 0,
  };
}

/**
 * The warning to send now, or null. Each level is sent once per month: `lastSent` is the last
 * warning recorded, as "YYYY-MM:80" or "YYYY-MM:100".
 */
export function budgetWarning(status: Pick<BudgetStatus, 'month' | 'level'> | null, lastSent: string): 80 | 100 | null {
  if (!status || status.level === 0) return null;
  const [month, level] = lastSent.split(':');
  const already = month === status.month ? Number(level) || 0 : 0;
  return status.level > already ? status.level : null;
}

/** Days left in the month after `today` (both "YYYY-MM-DD"), counting today. */
export function daysLeftInMonth(today: string): number {
  const [y, m, d] = today.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return Math.max(0, last - d + 1);
}

/**
 * Day of the month from which the pace says where the month will land: before a full week has
 * passed, one shopping day or one bill would set the pace for the whole month.
 */
export const PACE_FROM_DAY = 7;

export interface BudgetPace {
  /**
   * What can still be spent each day until the month ends, today included, once the repeating
   * expenses still to come this month are set aside (0 once nothing is left).
   */
  perDay: number;
  /** Days left in the month, today included. */
  daysLeft: number;
  /** The month's last day, "YYYY-MM-DD". */
  lastDay: string;
  /**
   * Where the month's spending lands at the pace so far: repeating entries count once (they come once
   * a month), those still to come included; the rest is spread over the days gone by and stretched to
   * the whole month. null before {@link PACE_FROM_DAY}, and on the last day, when it is simply what was spent.
   */
  projected: number | null;
  /** Repeating expenses the app adds later this month ({@link upcomingRepeating}), in the budget's currency. */
  upcoming: number;
}

/**
 * Spending pace of the month that is running (`today` is "YYYY-MM-DD"); null for any other month.
 * `upcoming`: the month's repeating expenses not added yet ({@link upcomingRepeating}).
 */
export function budgetPace(status: BudgetStatus, today: string, upcoming = 0): BudgetPace | null {
  if (monthOf(today) !== status.month) return null;
  const [y, m, d] = today.split('-').map(Number);
  const days = new Date(y, m, 0).getDate();
  const daysLeft = daysLeftInMonth(today);
  const everyDay = status.spent - status.repeating;
  // The rent due on the 25th is already spoken for: what is left for each day is what remains after it.
  const free = status.remaining - upcoming;
  return {
    perDay: free > 0 ? free / daysLeft : 0,
    daysLeft,
    lastDay: `${status.month}-${String(days).padStart(2, '0')}`,
    projected: d >= PACE_FROM_DAY && d < days ? status.repeating + upcoming + (everyDay / d) * days : null,
    upcoming,
  };
}

/**
 * Active repeating expenses in the budget's portfolio that the app adds later this month (after
 * `today`), in the budget's currency. Only the pace counts them: what was spent, and so the 80% and
 * 100% warnings, stays on real entries. Days up to today are the app's to add (runRecurring), so they
 * are either in the month's entries already or waiting for a rate. Each bill is priced the way
 * runRecurring will store it (today's rate) and the budget will count it, so the pace does not move
 * when the entry is added; one without a rate yet is left out, as runRecurring waits for one too.
 */
export function upcomingRepeating(rules: Recurring[], today: string, b: Pick<Budget, 'currency' | 'portfolioId'>, m: Market): number {
  const lastDay = occurrenceIn(monthOf(today), 31);
  let total = 0;
  for (const r of rules) {
    if (r.kind !== 'expense' || (b.portfolioId != null && r.portfolioId !== b.portfolioId)) continue;
    // The dates runRecurring adds by the month's end (none for a paused rule; at most one this month).
    if (!dueDates(r, lastDay).some((date) => date > today)) continue;
    const usdRate = unitsPerUsdNow(m, r.currency);
    if (!usdRate) continue;
    const v = inBudgetCurrency({ amount: r.amount, currency: r.currency, usdRate, sypRate: m.sypSell }, b.currency, m.sypBuy);
    if (v != null) total += v;
  }
  return total;
}
