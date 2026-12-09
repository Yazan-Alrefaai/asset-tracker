import { ArrowDown, ArrowDownRight, ArrowUp, ArrowUpRight, ChevronRight, PictureInPicture2, Plus, TriangleAlert, Wallet } from 'lucide-react';
import { useMemo, useState } from 'react';
import { AllocationBar } from '../components/AllocationBar';
import { AssetForm } from '../components/AssetForm';
import { AssetIcon } from '../components/AssetIcon';
import { assetDetails, unitLabel } from '../components/assetText';
import { HistoryChart } from '../components/HistoryChart';
import { PageHeader, PrivacyToggle, useTicker } from '../components/Layout';
import { Dual, Pnl, useFmt } from '../components/Money';
import { Badge, Button, Card, EmptyState, IconButton, Segmented, Select, cx } from '../components/ui';
import { openWidget } from '../state/widgets';
import { useT } from '../i18n';
import { type Change, dayBefore, perfPoint, perfSeries, RANGES, type Range, rangeView, todayChange } from '../lib/calc/performance';
import { type HoldingSort, sortHoldings, summarize, type Holding } from '../lib/calc/portfolio';
import { filterFlows, monthOf, summarizeFlows } from '../lib/cashflow';
import { todayLocal } from '../lib/dates';
import { portfolioName, useHoldings } from '../state/derived';
import { go } from '../state/router';
import { useStore } from '../state/store';

export function PortfolioFilter() {
  const t = useT();
  const portfolios = useStore((s) => s.portfolios);
  const filter = useStore((s) => s.portfolioFilter);
  if (portfolios.length < 2) return null;
  return (
    <Select
      aria-label={t.nav.portfolios}
      value={String(filter)}
      onChange={(e) => useStore.setState({ portfolioFilter: e.target.value === 'all' ? 'all' : Number(e.target.value) })}
      className="w-auto min-w-[170px]"
    >
      <option value="all">{t.common.allPortfolios}</option>
      {portfolios.map((p) => (
        <option key={p.id} value={p.id}>
          {portfolioName(p, t)}
        </option>
      ))}
    </Select>
  );
}

/** One line with this month's income, expenses and net; hidden until something is recorded this month. */
function MonthStrip() {
  const t = useT();
  const f = useFmt();
  const flows = useStore((s) => s.cashflows);
  const filter = useStore((s) => s.portfolioFilter);
  const s = useMemo(
    () => summarizeFlows(filterFlows(flows, { portfolioId: filter, period: { kind: 'month', key: monthOf(todayLocal()) } })),
    [flows, filter],
  );
  if (s.incomeCount + s.expenseCount === 0) return null;
  const sypFirst = f.main === 'SYP' && s.netSyp != null;
  const show = (usd: number, syp: number | null, sign = false) => (sypFirst ? f.money(syp, 'SYP', { sign }) : f.money(usd, 'USD', { sign }));
  // Coloured by the net it shows, as it reads: the pound and dollar nets can differ in sign, and "$0.00" stays plain.
  const netSign = sypFirst ? f.sign(s.netSyp, 'SYP') : f.sign(s.netUsd, 'USD');
  return (
    <a
      href="#/cashflow"
      className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-line bg-surface px-5 py-3 text-sm shadow-card transition hover:bg-surface-2"
      title={t.cashflow.open}
    >
      <span className="font-semibold text-ink">{t.cashflow.thisMonthOnDashboard}</span>
      <span className="text-ink-2">
        {t.cashflow.incomeTotal} <span className="tnum font-medium text-ink">{show(s.incomeUsd, s.incomeSyp)}</span>
      </span>
      <span className="text-ink-2">
        {t.cashflow.expenseTotal} <span className="tnum font-medium text-ink">{show(s.expenseUsd, s.expenseSyp)}</span>
      </span>
      <span className="text-ink-2">
        {t.cashflow.net}{' '}
        <span className={cx('tnum font-medium', netSign > 0 ? 'text-pos' : netSign < 0 ? 'text-neg' : 'text-ink')}>{show(s.netUsd, s.netSyp, true)}</span>
      </span>
      <ChevronRight className="ms-auto h-4 w-4 text-muted rtl:rotate-180" aria-hidden />
    </a>
  );
}

/** A gain or loss: arrow, sign and colour (never colour alone), with an optional second currency. */
function GainLine({ main, mainCur, other, otherCur }: { main: Change; mainCur: string; other?: Change | null; otherCur?: string }) {
  const f = useFmt();
  // The colour and arrow follow the sign the amount reads with, so "$0.00" is never green or red.
  const sign = f.sign(main.amount, mainCur);
  const up = sign > 0;
  const down = sign < 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <span className={cx('tnum inline-flex items-center gap-1 font-semibold', up ? 'text-pos' : down ? 'text-neg' : 'text-ink-2')}>
        {(up || down) && <Icon className="h-4 w-4" aria-hidden />}
        {f.money(main.amount, mainCur, { sign: true })}
        {main.pct != null && <span className="text-xs font-medium">({f.pct(main.pct)})</span>}
      </span>
      {other && otherCur && <span className="tnum text-xs text-muted">{f.money(other.amount, otherCur, { sign: true })}</span>}
    </span>
  );
}

/** Column header that sorts the holdings table; announces its order to screen readers. */
function SortHeader({
  label,
  k,
  sort,
  onSort,
  className,
}: {
  label: string;
  k: HoldingSort;
  sort: { key: HoldingSort; dir: 'asc' | 'desc' };
  onSort: (k: HoldingSort) => void;
  className?: string;
}) {
  const t = useT();
  const active = sort.key === k;
  const Icon = sort.dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th className={cx('pb-2 font-medium', className)} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        onClick={() => onSort(k)}
        title={t.dashboard.sortBy(label)}
        className={cx('inline-flex items-center gap-1 rounded hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50', active && 'text-ink-2')}
      >
        {label}
        {active && <Icon className="h-3 w-3" aria-hidden />}
      </button>
    </th>
  );
}

function StatTile({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-5 shadow-card">
      <p className="text-[13px] text-ink-2">{label}</p>
      <div className="mt-2">{children}</div>
    </div>
  );
}

function HoldingRow({ h }: { h: Holding }) {
  const t = useT();
  const f = useFmt();
  const a = h.asset;
  const sypFirst = f.main === 'SYP';
  const perUnit = (usd: number | null, syp: number | null) =>
    sypFirst && syp != null ? f.money(syp, 'SYP') : usd != null ? f.money(usd, 'USD') : '—';
  // A price you set yourself is your own valuation (for one house, its whole value): hidden like amounts.
  const price = h.unit.basis === 'manual' ? f.money : f.price;
  const unitPrice =
    sypFirst && h.unit.syp != null ? price(h.unit.syp, 'SYP') : h.unit.usd != null ? price(h.unit.usd, 'USD') : '—';
  const sold = h.quantity === 0 && h.txCount > 0;
  // A click anywhere on the row opens the asset; the name is also a real link, so the keyboard
  // (Tab, then Enter) and screen readers can reach it.
  return (
    <tr className="cursor-pointer border-t border-line transition hover:bg-surface-2/60" onClick={() => go(`/asset/${a.id}`)}>
      <td className="py-3 pe-3 ps-5">
        <div className="flex items-center gap-3">
          <AssetIcon type={a.type} />
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-medium text-ink">
              <a href={`#/asset/${a.id}`} className="truncate rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50">
                {a.name}
              </a>
              {sold && <Badge>{t.dashboard.soldOut}</Badge>}
              {h.oversold && <TriangleAlert className="h-3.5 w-3.5 text-warn" aria-label={t.asset.oversold} />}
            </div>
            <div className="truncate text-xs text-muted">{assetDetails(a, t, f.lang)}</div>
          </div>
        </div>
      </td>
      <td className="tnum px-3 py-3 text-end text-sm text-ink">
        {f.qty(h.quantity, a.type)} <span className="text-xs text-muted">{unitLabel(a, t)}</span>
      </td>
      <td className="tnum px-3 py-3 text-end text-sm text-ink-2">{perUnit(h.avgCostUsd, h.avgCostSyp)}</td>
      <td className="tnum px-3 py-3 text-end text-sm text-ink-2">
        {unitPrice}
        {h.unit.basis === 'none' && <div className="text-xs text-warn">{t.basis.none}</div>}
      </td>
      <td className="px-3 py-3 text-end">
        {sold ? <span className="text-sm text-muted">—</span> : <Dual usd={h.valueUsd} syp={h.valueSyp} size="sm" />}
      </td>
      <td className="py-3 pe-5 ps-3 text-end">
        {sold ? (
          <Pnl usd={h.realizedUsd} syp={h.realizedSyp} pctUsd={null} pctSyp={null} size="sm" showSecondary={false} align="end" />
        ) : (
          <Pnl usd={h.pnlUsd} syp={h.pnlSyp} pctUsd={h.pnlPct} pctSyp={h.pnlPctSyp} size="sm" align="end" />
        )}
      </td>
    </tr>
  );
}

export function Dashboard() {
  const t = useT();
  const f = useFmt();
  useTicker(30_000);
  const filter = useStore((s) => s.portfolioFilter);
  const snapshots = useStore((s) => s.snapshots);
  const holdings = useHoldings(filter);
  const summary = useMemo(() => summarize(holdings), [holdings]);
  const [adding, setAdding] = useState(false);

  const [sort, setSort] = useState<{ key: HoldingSort; dir: 'asc' | 'desc' }>({ key: 'value', dir: 'desc' });
  const onSort = (key: HoldingSort) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'name' ? 'asc' : 'desc' }));
  const sorted = useMemo(() => sortHoldings(holdings, sort.key, sort.dir, f.lang), [holdings, sort, f.lang]);

  // Daily history (the app saves one point per day) and gains that leave out money added or taken out.
  const today = todayLocal();
  const pid = filter === 'all' ? 0 : filter;
  const [range, setRange] = useState<Range>('1M');
  const [chartCurrency, setChartCurrency] = useState<'USD' | 'SYP'>(f.main);
  const usdPoints = useMemo(() => perfSeries(snapshots, pid, 'USD'), [snapshots, pid]);
  const sypPoints = useMemo(() => perfSeries(snapshots, pid, 'SYP'), [snapshots, pid]);
  const hasSyp = sypPoints.length > 0;
  const cur = chartCurrency === 'SYP' && hasSyp ? 'SYP' : 'USD';
  const view = rangeView(cur === 'SYP' ? sypPoints : usdPoints, range, today);
  const points = view.shown.map((p) => ({ date: p.date, value: p.value }));

  const complete = summary.openCount > 0 && summary.missing === 0;
  // Today's live totals go through the same rules as the saved days (perfPoint), or unknown SYP figures
  // would be filled in differently on each side and show up as a gain or loss.
  const todayUsd = complete ? todayChange(usdPoints, perfPoint(today, summary, 'USD'), today) : null;
  const todaySyp = complete ? todayChange(sypPoints, perfPoint(today, summary, 'SYP'), today) : null;
  const todayMain = f.main === 'SYP' && todaySyp ? todaySyp : todayUsd;
  const todayLabel = todayMain && todayMain.from === dayBefore(today) ? t.dashboard.today : todayMain ? t.dashboard.sinceDay(f.date(todayMain.from)) : '';

  const header = (
    <PageHeader title={t.dashboard.title}>
      <PortfolioFilter />
      <PrivacyToggle />
      <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>
        {t.dashboard.addAsset}
      </Button>
    </PageHeader>
  );

  const form = adding && (
    <AssetForm
      open
      onClose={() => setAdding(false)}
      defaultPortfolioId={filter === 'all' ? undefined : filter}
      onCreated={(id) => go(`/asset/${id}/buy`)}
    />
  );

  if (!holdings.length) {
    return (
      <>
        {header}
        <Card>
          <EmptyState
            icon={<Wallet className="h-10 w-10" />}
            title={t.dashboard.emptyTitle}
            body={t.dashboard.emptyBody}
            action={
              <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>
                {t.dashboard.addAsset}
              </Button>
            }
          />
        </Card>
        <MonthStrip />
        {form}
      </>
    );
  }

  return (
    <>
      {header}
      {/* Four tiles in a row need the default window (1280 px). In a narrower one the total value gets a row
          of its own, so the profit and loss is not cut off. */}
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <div className="col-span-2 rounded-xl border border-line bg-surface p-5 shadow-card">
          <div className="flex items-start justify-between gap-2">
            <p className="text-[13px] text-ink-2">{t.dashboard.totalValue}</p>
            <IconButton label={t.widgets.popOut} className="-me-2 -mt-1.5" onClick={() => void openWidget('total', filter === 'all' ? 0 : filter)}>
              <PictureInPicture2 className="h-4 w-4" />
            </IconButton>
          </div>
          <Dual usd={summary.valueUsd} syp={summary.valueSyp} size="hero" className="mt-2" />
          {todayMain && (
            <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <span className="text-ink-2">{todayLabel}</span>
              <GainLine
                main={todayMain}
                mainCur={todayMain === todaySyp ? 'SYP' : 'USD'}
                other={todayMain === todaySyp ? todayUsd : todaySyp}
                otherCur={todayMain === todaySyp ? 'USD' : 'SYP'}
              />
            </div>
          )}
          {summary.missing > 0 && (
            <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-warn">
              <TriangleAlert className="h-3.5 w-3.5" />
              {t.dashboard.missing(summary.missing)}
            </p>
          )}
        </div>
        <StatTile label={t.dashboard.pnl}>
          <Pnl usd={summary.pnlUsd} syp={summary.pnlSyp} pctUsd={summary.pnlPct} pctSyp={summary.pnlPctSyp} size="lg" />
        </StatTile>
        <div className="grid gap-4">
          <StatTile label={t.dashboard.paid}>
            <Dual usd={summary.costUsd} syp={summary.costSyp} size="md" />
          </StatTile>
          {(summary.realizedUsd !== 0 || (summary.realizedSyp ?? 0) !== 0) && (
            <StatTile label={t.dashboard.realized}>
              <Pnl usd={summary.realizedUsd} syp={summary.realizedSyp} pctUsd={null} pctSyp={null} size="sm" />
            </StatTile>
          )}
        </div>
      </div>

      <MonthStrip />

      <div className="mt-4 grid grid-cols-5 gap-4">
        <Card title={t.dashboard.allocation} className="col-span-2">
          <AllocationBar slices={summary.slices} />
        </Card>
        <Card
          title={t.dashboard.performance}
          subtitle={
            view.change ? (
              <span className="inline-flex flex-wrap items-center gap-x-2">
                <GainLine main={view.change} mainCur={cur} />
                <span>{t.dashboard.sinceDay(f.date(view.change.from))}</span>
              </span>
            ) : undefined
          }
          actions={
            hasSyp ? (
              <Segmented
                size="sm"
                aria-label={t.dashboard.chartCurrency}
                value={cur}
                onChange={setChartCurrency}
                options={[
                  { value: 'USD', label: 'USD' },
                  { value: 'SYP', label: 'SYP' },
                ]}
              />
            ) : undefined
          }
          className="col-span-3"
        >
          <HistoryChart points={points} currency={cur} emptyText={usdPoints.length >= 2 ? t.dashboard.historyRangeEmpty : undefined} />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <Segmented size="sm" aria-label={t.dashboard.chartRange} value={range} onChange={setRange} options={RANGES.map((r) => ({ value: r, label: t.dashboard.ranges[r] }))} />
            <span className="text-xs text-muted">{t.dashboard.gainNote}</span>
          </div>
        </Card>
      </div>

      <Card title={t.dashboard.holdings} className="mt-4" bodyClassName="p-0 pt-3">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px]">
            <thead>
              <tr className="text-xs text-muted">
                <SortHeader label={t.dashboard.colAsset} k="name" sort={sort} onSort={onSort} className="pe-3 ps-5 text-start" />
                <th className="px-3 pb-2 text-end font-medium">{t.dashboard.colAmount}</th>
                <th className="px-3 pb-2 text-end font-medium">{t.dashboard.colAvgCost}</th>
                <th className="px-3 pb-2 text-end font-medium">{t.dashboard.colPrice}</th>
                <SortHeader label={t.dashboard.colValue} k="value" sort={sort} onSort={onSort} className="px-3 text-end" />
                <SortHeader label={t.dashboard.colPnl} k="pnl" sort={sort} onSort={onSort} className="pe-5 ps-3 text-end" />
              </tr>
            </thead>
            <tbody>
              {sorted.map((h) => (
                <HoldingRow key={h.asset.id} h={h} />
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {form}
    </>
  );
}
