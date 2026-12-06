import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useT } from '../i18n';
import { fmtShortDate, intlLocale, priceAxis } from '../lib/format';
import { useFmt } from './Money';

export interface HistoryPoint {
  date: string;
  value: number;
}

interface TipProps {
  active?: boolean;
  payload?: { payload: HistoryPoint }[];
  currency: string;
  open: boolean;
}

function Tip({ active, payload, currency, open }: TipProps) {
  const f = useFmt();
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-pop">
      <div className="text-muted">{f.date(p.date)}</div>
      <div className="tnum mt-0.5 text-sm font-semibold text-ink">{open ? f.price(p.value, currency) : f.money(p.value, currency)}</div>
    </div>
  );
}

/** The reference line's own label, with a halo so the line under it never cuts through the words. */
function RefLabel({ viewBox, text, above }: { viewBox?: { x?: number; y?: number }; text: string; above: boolean }) {
  if (viewBox?.x == null || viewBox.y == null) return null;
  return (
    <text
      x={viewBox.x + 6}
      y={viewBox.y + (above ? -6 : 14)}
      fill="var(--chart-axis)"
      fontSize={11}
      stroke="rgb(var(--surface))"
      strokeWidth={3}
      paintOrder="stroke"
      textAnchor="start"
    >
      {text}
    </text>
  );
}

/**
 * Single series → no legend box; the card title names it. 2px line, 10% area wash, hairline grid.
 * `open`: the values are market prices, shown even when numbers are hidden (amounts you own are not).
 * `reference`: a dashed line with its own label (e.g. your average cost), left out when numbers are hidden.
 */
export function HistoryChart({
  points,
  currency,
  emptyText,
  open = false,
  reference,
}: {
  points: HistoryPoint[];
  currency: string;
  emptyText?: string;
  open?: boolean;
  reference?: { value: number; label: string } | null;
}) {
  const t = useT();
  const f = useFmt();
  if (points.length < 2) return <p className="py-10 text-center text-sm text-muted">{emptyText ?? t.dashboard.historyEmpty}</p>;
  // 3 significant digits keep neighbouring ticks apart on a narrow range (1.13K, 1.15K… not 1.1K, 1.2K, 1.2K).
  // Prices can move less than that (gold at $101.30, then $101.80), so their decimals follow the range.
  const values = points.map((p) => p.value).concat(reference && !f.privacy ? [reference.value] : []);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const axis = open ? priceAxis(lo, hi, f.lang) : null;
  const tick = axis ? axis.format : new Intl.NumberFormat(intlLocale(f.lang), { notation: 'compact', maximumSignificantDigits: 3 }).format;
  // The label goes on the side of its line that has more room.
  const labelAbove = reference != null && reference.value < (lo + hi) / 2;
  return (
    <div dir="ltr" className="h-60">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeWidth={1} />
          <XAxis
            dataKey="date"
            tickFormatter={(d: string) => fmtShortDate(d, f.lang)}
            tick={{ fontSize: 11, fill: 'var(--chart-axis)' }}
            tickLine={false}
            axisLine={{ stroke: 'var(--chart-grid)' }}
            minTickGap={28}
          />
          <YAxis
            tickFormatter={(v: number) => (f.privacy && !open ? '•••' : tick(v))}
            tick={{ fontSize: 11, fill: 'var(--chart-axis)' }}
            tickLine={false}
            axisLine={false}
            width={56}
            domain={axis ? [axis.ticks[0], axis.ticks[axis.ticks.length - 1]] : ['auto', 'auto']}
            ticks={axis?.ticks}
          />
          <Tooltip content={<Tip currency={currency} open={open} />} cursor={{ stroke: 'var(--chart-axis)', strokeWidth: 1 }} />
          {reference && !f.privacy && (
            <ReferenceLine
              y={reference.value}
              stroke="var(--chart-axis)"
              strokeDasharray="4 4"
              strokeWidth={1}
              ifOverflow="extendDomain"
              label={<RefLabel text={reference.label} above={labelAbove} />}
            />
          )}
          <Area
            type="monotone"
            dataKey="value"
            stroke="var(--s1)"
            strokeWidth={2}
            fill="var(--s1)"
            fillOpacity={0.1}
            dot={false}
            activeDot={{ r: 5, strokeWidth: 2, stroke: 'rgb(var(--surface))', fill: 'var(--s1)' }}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
