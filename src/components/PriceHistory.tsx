import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useT } from '../i18n';
import type { Holding } from '../lib/calc/portfolio';
import { RANGES, rangeView, type Range } from '../lib/calc/performance';
import { todayLocal } from '../lib/dates';
import { moneyDecimals } from '../lib/format';
import type { Asset } from '../lib/model';
import { priceSeries } from '../lib/priceHistory';
import { useStore } from '../state/store';
import { HistoryChart } from './HistoryChart';
import { useFmt } from './Money';
import { Card, Segmented, cx } from './ui';

/**
 * The price of one unit of an asset over time (for US dollars: the dollar rate in pounds), from the
 * price the app saves each day, with your average cost as a dashed line.
 */
export function PriceHistoryCard({ asset, holding, unit }: { asset: Asset; holding: Holding; unit: string }) {
  const t = useT();
  const f = useFmt();
  const all = useStore((s) => s.assetPrices);
  const rows = useMemo(() => all.filter((p) => p.assetId === asset.id), [all, asset.id]);
  const [want, setWant] = useState<'USD' | 'SYP'>(f.main);
  const [range, setRange] = useState<Range>('1M');
  const series = useMemo(() => priceSeries(asset, rows, want), [asset, rows, want]);
  if (!series) return null;

  const cur = series.currency;
  const view = rangeView(series.points, range, todayLocal());
  const rate = series.kind === 'dollarRate';
  const avg = holding.quantity > 0 ? (cur === 'SYP' ? holding.avgCostSyp : holding.avgCostUsd) : null;
  const reference = avg != null && avg > 0 ? { value: avg, label: rate ? t.priceHistory.avgRate : t.priceHistory.avgCost } : null;
  const change = view.change;
  // Shown with the decimals of the latest price (a change needs two saved days, so there is one), and
  // coloured by the sign it reads with: a rise smaller than the last digit reads "$0.00" and stays plain.
  const decimals = change ? moneyDecimals(series.points[series.points.length - 1].value, cur) : undefined;
  const sign = change ? f.sign(change.amount, cur, { decimals }) : 0;
  const up = sign > 0;
  const down = sign < 0;
  const Arrow = up ? ArrowUpRight : ArrowDownRight;
  // A price you set yourself is your own valuation (for one house, its whole value), so it is hidden
  // with the other amounts. Market prices stay visible, and with numbers shown both draw the same.
  const open = !(f.privacy && (asset.type === 'manual' || asset.useManualPrice));
  const fmtChange = open ? f.price : f.money;

  return (
    <Card
      title={rate ? t.priceHistory.dollarRate : t.priceHistory.title}
      subtitle={
        <span className="inline-flex flex-wrap items-center gap-x-2">
          <span>{rate ? t.priceHistory.dollarRateSub : t.asset.unitPrice(unit)}</span>
          {change && (
            <>
              <span className={cx('tnum inline-flex items-center gap-1 font-semibold', up ? 'text-pos' : down ? 'text-neg' : 'text-ink-2')}>
                {(up || down) && <Arrow className="h-4 w-4" aria-hidden />}
                {fmtChange(change.amount, cur, { sign: true, decimals })}
                {change.pct != null && <span className="text-xs font-medium">({f.pct(change.pct)})</span>}
              </span>
              <span>{t.dashboard.sinceDay(f.date(change.from))}</span>
            </>
          )}
        </span>
      }
      actions={
        series.canSwitch ? (
          <Segmented
            size="sm"
            aria-label={t.dashboard.chartCurrency}
            value={cur}
            onChange={setWant}
            options={[
              { value: 'USD', label: 'USD' },
              { value: 'SYP', label: 'SYP' },
            ]}
          />
        ) : undefined
      }
      className="mt-5"
    >
      {series.days >= 2 ? (
        <HistoryChart
          points={view.shown.map((p) => ({ date: p.date, value: p.value }))}
          currency={cur}
          open={open}
          reference={reference}
          emptyText={t.dashboard.historyRangeEmpty}
        />
      ) : (
        <p className="py-10 text-center text-sm text-muted">{series.first ? t.priceHistory.first(f.date(series.first)) : t.priceHistory.empty}</p>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        {series.days >= 2 ? (
          <Segmented size="sm" aria-label={t.dashboard.chartRange} value={range} onChange={setRange} options={RANGES.map((r) => ({ value: r, label: t.dashboard.ranges[r] }))} />
        ) : (
          <span />
        )}
        <span className="text-xs text-muted">
          {series.first ? `${t.priceHistory.since(f.date(series.first), series.days)}. ` : ''}
          {t.priceHistory.note}
        </span>
      </div>
    </Card>
  );
}
