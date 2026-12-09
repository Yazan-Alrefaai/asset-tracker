import { useMemo } from 'react';
import { useT } from '../i18n';
import { breakEven, type BreakEvenPrice } from '../lib/calc/portfolio';
import { fmtPct } from '../lib/format';
import type { Asset, Tx } from '../lib/model';
import { useMarket } from '../state/derived';
import { useFmt } from './Money';
import { Card, cx } from './ui';

/** A smaller rise would print as "0.00%". */
const TINY_RISE = 0.00005;

interface Side {
  cur: 'USD' | 'SYP';
  p: BreakEvenPrice;
}

/**
 * The price per unit at which selling what you hold gets back what you paid (your average cost, fees and
 * making charge included), next to what buyers pay today: main currency first, the other one below it.
 */
export function BreakEvenCard({ asset, txs, unit }: { asset: Asset; txs: Tx[]; unit: string }) {
  const t = useT();
  const f = useFmt();
  const m = useMarket();
  const be = useMemo(() => breakEven(asset, txs, m), [asset, txs, m]);
  if (!be) return null;

  const sides: Side[] = [];
  if (be.usd) sides.push({ cur: 'USD', p: be.usd });
  if (be.syp) sides.push({ cur: 'SYP', p: be.syp });
  if (f.main === 'SYP') sides.reverse();
  const [main, other] = sides;
  const tb = t.asset.breakEven;
  // The market price is public; your break-even is your average cost, so "hide numbers" masks it.
  const line = (s: Side) => tb.line(f.price(s.p.market, s.cur), f.money(s.p.at, s.cur), unit);
  const mustRise = main.p.rise >= TINY_RISE;
  // Next to the public market price, the rise would give your break-even away, so it is masked too.
  const rise = f.privacy ? '•••' : fmtPct(main.p.rise, f.lang, false);
  const fees = f.money(main.p.fees, main.cur);
  const metal = asset.type === 'gold' || asset.type === 'silver' ? asset.type : null;

  return (
    <Card title={tb.title} className="mt-5">
      <p className="text-[15px] text-ink">{line(main)}</p>
      {other && <p className="mt-1 text-xs text-muted">{line(other)}</p>}
      <p className={cx('mt-3 text-sm font-medium', mustRise ? 'text-ink-2' : 'text-pos')}>{mustRise ? tb.rise(rise) : tb.reached}</p>
      {main.p.fees > 0 && (
        <p className="mt-2 text-xs text-muted">{metal ? tb.makingCharge(fees, unit, metal) : tb.fees(fees, unit)}</p>
      )}
    </Card>
  );
}
