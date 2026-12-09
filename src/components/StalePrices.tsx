/**
 * A quiet banner above every page when the prices behind the values on screen are old because
 * their sources keep failing (see lib/stale.ts for when). It goes away by itself once they answer.
 */
import { RefreshCw, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useT } from '../i18n';
import { intlLocale } from '../lib/format';
import { sourcesInUse, staleSources } from '../lib/stale';
import { useMarket } from '../state/derived';
import { refreshPrices } from '../state/prices';
import { useStore } from '../state/store';
import { useFmt } from './Money';
import { cx } from './ui';

/** The current time, updated every `ms`, so the banner can appear while nothing else changes. */
function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

export function StalePrices() {
  const t = useT();
  const f = useFmt();
  const ready = useStore((s) => s.ready);
  const status = useStore((s) => s.status);
  const quotes = useStore((s) => s.quotes);
  const assets = useStore((s) => s.assets);
  const txs = useStore((s) => s.txs);
  const m = useMarket();
  const now = Math.max(useNow(30_000), ...Object.values(status).map((s) => s.lastAttempt));
  const inUse = useMemo(() => sourcesInUse(assets, txs, m), [assets, txs, m]);
  const stale = ready ? staleSources(status, quotes, now, inUse) : [];
  const running = stale.some((s) => status[s.source].running);
  const names = new Intl.ListFormat(intlLocale(f.lang), { type: 'conjunction' }).format(stale.map((s) => t.prices.groups[s.source]));

  // The live region stays in the page, so a screen reader hears the warning when it appears. It is never
  // hidden while empty: a region that only just became visible is usually not announced. Empty, it takes
  // no room (the warning has the spacing).
  return (
    <div aria-live="polite" className="mx-auto max-w-6xl px-8">
      {stale.length > 0 && (
        <div className="animate-page-in mt-5 flex items-start gap-3 rounded-xl border border-warn/30 bg-warn/10 px-4 py-3">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-medium text-ink">{t.stale.title}</p>
            <p className="mt-0.5 text-ink-2">{t.stale.body(names, f.ago(stale[0].fetchedAt))}</p>
          </div>
          <button
            type="button"
            onClick={() => refreshPrices(stale.map((s) => s.source))}
            disabled={running}
            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-2 disabled:opacity-60"
          >
            <RefreshCw className={cx('h-3.5 w-3.5', running && 'animate-spin')} aria-hidden />
            {t.stale.retry}
          </button>
        </div>
      )}
    </div>
  );
}
