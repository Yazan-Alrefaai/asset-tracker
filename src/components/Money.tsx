import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '../i18n';
import { fmtAgo, fmtDate, fmtMoney, fmtNum, fmtPct, MASK, moneySign, qtyDecimals, type MoneyOpts } from '../lib/format';
import type { AssetType } from '../lib/model';
import { useStore } from '../state/store';
import { cx } from './ui';

/** Formatting helpers bound to the current language and the "hide numbers" switch. */
export function useFmt() {
  const lang = useStore((s) => s.settings.language);
  const privacy = useStore((s) => s.privacy);
  const showOld = useStore((s) => s.settings.showOldSyp);
  const main = useStore((s) => s.settings.mainCurrency);
  return useMemo(
    () => ({
      lang,
      privacy,
      showOld,
      main,
      /** Private amounts (hidden by the privacy switch). */
      money: (v: number | null | undefined, cur: string, o?: MoneyOpts) => (privacy ? MASK : fmtMoney(v, cur, lang, o)),
      qty: (v: number | null | undefined, type: AssetType) => (privacy ? MASK : fmtNum(v, lang, qtyDecimals(type))),
      /** Public prices and rates (never hidden). */
      price: (v: number | null | undefined, cur: string, o?: MoneyOpts) => fmtMoney(v, cur, lang, o),
      /** 1, -1 or 0: the sign an amount reads with, for its colour and arrow ("$0.00" stays plain). */
      sign: (v: number | null | undefined, cur: string, o?: MoneyOpts) => moneySign(v, cur, o),
      num: (v: number | null | undefined, max = 2, min = 0) => fmtNum(v, lang, max, min),
      pct: (v: number | null | undefined) => fmtPct(v, lang),
      ago: (iso: string | null | undefined) => fmtAgo(iso, lang),
      date: (d: string) => fmtDate(d, lang),
    }),
    [lang, privacy, showOld, main],
  );
}

/** A value shown in the main currency (big) and the other currency (small). */
export function Dual({
  usd,
  syp,
  size = 'md',
  className,
}: {
  usd: number | null;
  syp: number | null;
  size?: 'hero' | 'lg' | 'md' | 'sm';
  className?: string;
}) {
  const f = useFmt();
  const t = useT();
  const sypFirst = (f.main === 'SYP' && syp != null) || usd == null;
  const big = sypFirst ? f.money(syp, 'SYP') : f.money(usd, 'USD');
  const small = sypFirst ? (usd != null ? f.money(usd, 'USD') : null) : syp != null ? f.money(syp, 'SYP') : null;
  const old = f.showOld && syp != null && !f.privacy ? t.common.old(f.num(syp * 100, 0)) : null;
  const bigCls = {
    hero: 'text-[44px] leading-[1.05] font-semibold tracking-tight',
    lg: 'text-2xl font-semibold',
    md: 'text-[15px] font-medium',
    sm: 'text-sm',
  }[size];
  const smallCls = size === 'hero' || size === 'lg' ? 'text-sm' : 'text-xs';
  return (
    <div className={className}>
      <div className={cx(bigCls, 'text-ink', size !== 'hero' && size !== 'lg' && 'tnum')}>{big}</div>
      {(small || old) && (
        <div className={cx(smallCls, 'tnum mt-0.5 text-muted')}>
          {small}
          {small && old && ' · '}
          {old}
        </div>
      )}
    </div>
  );
}

/**
 * A gain under a billionth of what was paid is float noise (q × rate ÷ rate), not a gain, however big
 * the amounts: 2e-6 pounds on a cost of 9 billion pounds would otherwise read "+SYP 0.00000190".
 */
const dropNoise = (v: number | null, pct: number | null) => (v != null && pct != null && Math.abs(pct) < 1e-9 ? 0 : v);

/** Profit/loss with sign, arrow and colour (never colour alone). */
export function Pnl({
  usd,
  syp,
  pctUsd,
  pctSyp,
  size = 'md',
  showSecondary = true,
  align = 'start',
}: {
  usd: number | null;
  syp: number | null;
  pctUsd: number | null;
  pctSyp: number | null;
  size?: 'lg' | 'md' | 'sm';
  showSecondary?: boolean;
  /** "end" in an end-aligned table column, so a wrapped percentage keeps each line at the column's end edge. */
  align?: 'start' | 'end';
}) {
  const f = useFmt();
  const sypFirst = (f.main === 'SYP' && syp != null) || usd == null;
  const v = dropNoise(sypFirst ? syp : usd, sypFirst ? pctSyp : pctUsd);
  const pct = sypFirst ? pctSyp : pctUsd;
  const other = dropNoise(sypFirst ? usd : syp, sypFirst ? pctUsd : pctSyp);
  const otherPct = sypFirst ? pctUsd : pctSyp;
  if (v == null) return <span className="text-muted">—</span>;
  // The colour and arrow follow the sign the amount reads with, so "$0.00" is never green or red.
  const sign = f.sign(v, sypFirst ? 'SYP' : 'USD');
  const up = sign > 0;
  const down = sign < 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <div>
      <div
        className={cx(
          'tnum inline-flex flex-wrap items-center gap-x-1',
          // A row that wraps fills its cell, so the cell's text-end no longer places it: its lines must end there themselves.
          align === 'end' && 'justify-end',
          size === 'lg' ? 'text-2xl font-semibold' : size === 'md' ? 'text-[15px] font-medium' : 'text-sm font-medium',
          up ? 'text-pos' : down ? 'text-neg' : 'text-ink-2',
        )}
      >
        {/* In a narrow tile the percentage moves to the next line instead of running out of it; the arrow stays with the amount. */}
        <span className="inline-flex items-center gap-1">
          {(up || down) && <Icon className={size === 'lg' ? 'h-5 w-5' : 'h-4 w-4'} aria-hidden />}
          <span>{f.money(v, sypFirst ? 'SYP' : 'USD', { sign: true })}</span>
        </span>
        {pct != null && <span className={size === 'lg' ? 'text-base font-medium' : 'text-xs'}>({f.pct(pct)})</span>}
      </div>
      {showSecondary && other != null && (
        <div className="tnum mt-0.5 text-xs text-muted">
          {f.money(other, sypFirst ? 'USD' : 'SYP', { sign: true })}
          {otherPct != null && ` (${f.pct(otherPct)})`}
        </div>
      )}
    </div>
  );
}

/** Briefly tints a live value green or red when it goes up or down (the arrow-free "tick"). */
export function Flash({ value, children, className }: { value: number | null | undefined; children: ReactNode; className?: string }) {
  const prev = useRef(value);
  const [tick, setTick] = useState<{ n: number; dir: 'up' | 'down' } | null>(null);
  useEffect(() => {
    const before = prev.current;
    prev.current = value;
    if (before != null && value != null && value !== before) {
      setTick((x) => ({ n: (x?.n ?? 0) + 1, dir: value > before ? 'up' : 'down' }));
    }
  }, [value]);
  return (
    <span
      key={tick?.n ?? 0}
      className={cx('-mx-1 rounded px-1', tick?.dir === 'up' && 'animate-flash-up', tick?.dir === 'down' && 'animate-flash-down', className)}
    >
      {children}
    </span>
  );
}

export function useAgo() {
  const lang = useStore((s) => s.settings.language);
  return (iso: string | null | undefined) => fmtAgo(iso, lang);
}
