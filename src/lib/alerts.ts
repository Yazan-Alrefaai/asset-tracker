import type { Messages } from '../i18n/en';
import { coinById } from './catalog';
import { type Market, splitKey } from './calc/market';
import { fmtMoney, fmtNum, MASK } from './format';
import type { Alert, NoticeData } from './model';
import type { Language } from './settings';

/** Totals used by "total value" alerts. */
export interface Totals {
  usd: number | null;
  syp: number | null;
}

/** Current value of what an alert watches, or null when it is not known yet. */
export function alertValue(target: string, m: Market, totals: Totals): number | null {
  const [kind, id] = splitKey(target);
  switch (kind) {
    case 'metal':
      return id === 'XAU' ? m.xau : id === 'XAG' ? m.xag : null;
    case 'sygold':
      return m.localGold[id]?.buy ?? null;
    case 'syp':
      // Alerts watch the market rate even when the user values things with a manual rate.
      return m.sypPer[id]?.buy ?? (id === 'USD' ? m.sypBuy : null);
    case 'crypto':
      return m.crypto[id] ?? null;
    case 'stock':
      return m.stocks[id.toUpperCase()]?.price ?? null;
    case 'total':
      return id === 'SYP' ? totals.syp : totals.usd;
    default:
      return null;
  }
}

/** Currency the target's value is expressed in. */
export function alertCurrency(target: string, m: Market): string {
  const [kind, id] = splitKey(target);
  switch (kind) {
    case 'sygold':
    case 'syp':
      return 'SYP';
    case 'stock':
      return m.stocks[id.toUpperCase()]?.currency ?? 'USD';
    case 'total':
      return id === 'SYP' ? 'SYP' : 'USD';
    default:
      return 'USD';
  }
}

export function alertTargetLabel(target: string, t: Messages): string {
  const [kind, id] = splitKey(target);
  switch (kind) {
    case 'metal':
      return id === 'XAG' ? t.alerts.targets.silverOz : t.alerts.targets.goldOz;
    case 'sygold':
      return t.alerts.targets.goldKarat(id);
    case 'syp':
      return t.alerts.targets.currencySyp(id);
    case 'crypto': {
      const c = coinById(id);
      return c ? `${c.name} (${c.symbol})` : id;
    }
    case 'stock':
      return id.toUpperCase();
    case 'total':
      return id === 'SYP' ? t.alerts.targets.totalSyp : t.alerts.targets.totalUsd;
    default:
      return target;
  }
}

/** "My total value" is the user's own money; everything else an alert watches is a market price or rate. */
export function isPrivateTarget(target: string): boolean {
  return target.startsWith('total:');
}

/** `privacy`: numbers are hidden, so the user's own total is masked like every other amount (prices stay). */
export function fmtAlertValue(v: number | null, currency: string, target: string, lang: Language, privacy = false): string {
  if (privacy && isPrivateTarget(target)) return MASK;
  // Exchange rates read better as plain numbers with 2 decimals: "152.50".
  if (target.startsWith('syp:')) return fmtNum(v, lang, 2, 2);
  return fmtMoney(v, currency, lang);
}

/** A sensible starting line: 2% above (or below) today's value, rounded to a tidy step. */
export function suggestAlertValue(current: number | null, condition: 'above' | 'below'): number | null {
  if (current == null || !(current > 0) || !Number.isFinite(current)) return null;
  const v = current * (condition === 'above' ? 1.02 : 0.98);
  // Under 1 the step follows the price (3 significant digits), so SHIB at $0.00002 gets 0.0000204, not 0.
  const step = v >= 10_000 ? 50 : v >= 1_000 ? 10 : v >= 100 ? 0.5 : v >= 1 ? 0.01 : 10 ** (Math.floor(Math.log10(v)) - 2);
  let line = Math.round(v / step) * step;
  // Never on or past today's value, or the alert would fire the moment it is saved.
  if (condition === 'above' ? line <= current : line >= current) line += condition === 'above' ? step : -step;
  return Number(line.toPrecision(12));
}

/** Alert line set as a percentage away from today's value ("+3%" above, "-3%" below). */
export function valueFromPercent(current: number | null, percent: number | null, condition: 'above' | 'below'): number | null {
  if (current == null || !(current > 0) || percent == null || !Number.isFinite(percent) || percent <= 0) return null;
  const v = current * (condition === 'above' ? 1 + percent / 100 : 1 - percent / 100);
  return v > 0 ? v : null;
}

/**
 * How far today's value still has to move to reach the alert's line, as a share of today's value
 * (0.03: it must rise, or fall, 3%), measured like a line set as "% from now". 0 or less once the
 * value is at or past the line; null while the value is not known.
 */
export function distanceToLine(a: Pick<Alert, 'condition' | 'value'>, now: number | null): number | null {
  if (now == null || !Number.isFinite(now) || now <= 0) return null;
  return (a.condition === 'above' ? a.value - now : now - a.value) / now;
}

/** How far a price must move back before a repeating alert can fire again (stops spam around the line). */
export const REARM_MARGIN = 0.005;

export interface AlertCheck {
  fired: { alert: Alert; value: number }[];
  /** Alerts whose stored state must be saved. */
  changed: Alert[];
}

export function evaluateAlerts(
  alerts: Alert[],
  valueOf: (target: string) => number | null,
  now: string = new Date().toISOString(),
): AlertCheck {
  const fired: AlertCheck['fired'] = [];
  const changed: Alert[] = [];
  for (const a of alerts) {
    if (!a.active) continue;
    const v = valueOf(a.target);
    if (v == null || !Number.isFinite(v)) continue;
    const met = a.condition === 'above' ? v >= a.value : v <= a.value;
    if (a.state === 'armed' && met) {
      const next: Alert = { ...a, state: 'fired', lastTriggeredAt: now, lastValue: v, active: a.repeat };
      fired.push({ alert: next, value: v });
      changed.push(next);
    } else if (a.state === 'fired') {
      const backAcross = a.condition === 'above' ? v < a.value * (1 - REARM_MARGIN) : v > a.value * (1 + REARM_MARGIN);
      if (backAcross) changed.push({ ...a, state: 'armed' });
    }
  }
  return { fired, changed };
}

export function alertMessage(a: Alert, value: number, m: Market, t: Messages, lang: Language, privacy = false): { title: string; body: string } {
  const cur = alertCurrency(a.target, m);
  const what = alertTargetLabel(a.target, t);
  const line = fmtAlertValue(a.value, cur, a.target, lang, privacy);
  const now = fmtAlertValue(value, cur, a.target, lang, privacy);
  const title = a.condition === 'above' ? t.alerts.firedAbove(what, line) : t.alerts.firedBelow(what, line);
  const body = [t.alerts.nowAt(now), a.note].filter(Boolean).join(' · ');
  return { title, body };
}

/**
 * Text of a saved notification in the current language. Uses the facts saved with it when present;
 * older or unknown entries fall back to the text saved when they were sent. With `privacy` (numbers
 * hidden) the user's own amounts are masked: the total value, and what the budget spent and allows.
 */
export function noticeText(
  n: { title: string; body: string; data: NoticeData | null },
  m: Market,
  t: Messages,
  lang: Language,
  privacy = false,
): { title: string; body: string } {
  const d = n.data;
  if (d?.type === 'price') {
    const a = { target: d.target, condition: d.condition, value: d.line, note: d.note } as Alert;
    return alertMessage(a, d.value, m, t, lang, privacy);
  }
  if (d?.type === 'budget') {
    const spent = privacy ? MASK : fmtMoney(d.spent, d.currency, lang);
    const limit = privacy ? MASK : fmtMoney(d.limit, d.currency, lang);
    return { title: d.level === 100 ? t.budget.overTitle : t.budget.nearTitle, body: t.budget.body(spent, limit) };
  }
  return { title: n.title, body: n.body };
}

export interface TargetOption {
  target: string;
  label: string;
  group: 'metals' | 'syp' | 'crypto' | 'stocks' | 'total';
}

/** Everything an alert can watch, given the current prices and holdings. */
export function alertTargets(m: Market, held: { crypto: string[]; stocks: string[] }, t: Messages): TargetOption[] {
  const out: TargetOption[] = [
    { target: 'metal:XAU', label: alertTargetLabel('metal:XAU', t), group: 'metals' },
    { target: 'metal:XAG', label: alertTargetLabel('metal:XAG', t), group: 'metals' },
  ];
  for (const k of ['24K', '22K', '21K', '18K']) {
    if (m.localGold[k]) out.push({ target: `sygold:${k}`, label: alertTargetLabel(`sygold:${k}`, t), group: 'metals' });
  }
  for (const code of ['USD', 'EUR', 'TRY', 'SAR', 'AED']) {
    if (m.sypPer[code] || (code === 'USD' && m.sypBuy != null)) {
      out.push({ target: `syp:${code}`, label: alertTargetLabel(`syp:${code}`, t), group: 'syp' });
    }
  }
  for (const id of [...new Set(['bitcoin', 'ethereum', ...held.crypto])]) {
    out.push({ target: `crypto:${id}`, label: alertTargetLabel(`crypto:${id}`, t), group: 'crypto' });
  }
  for (const tk of [...new Set(['SPY', ...held.stocks.map((s) => s.toUpperCase())])]) {
    out.push({ target: `stock:${tk}`, label: alertTargetLabel(`stock:${tk}`, t), group: 'stocks' });
  }
  out.push({ target: 'total:USD', label: alertTargetLabel('total:USD', t), group: 'total' });
  out.push({ target: 'total:SYP', label: alertTargetLabel('total:SYP', t), group: 'total' });
  return out;
}
