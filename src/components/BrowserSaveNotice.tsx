/**
 * Browser demo only: a banner above every page while this browser refuses to save (its storage is full or
 * turned off). What the user changed is still on screen but a reload would lose it, so the banner says so
 * and points to Settings, where a backup can be exported. It goes away by itself once a save works again.
 */
import { TriangleAlert } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { useT } from '../i18n';
import { browserSaveFailed, onBrowserSaveFailedChange } from '../lib/db';

export function BrowserSaveNotice() {
  const t = useT();
  const failed = useSyncExternalStore(onBrowserSaveFailedChange, browserSaveFailed);

  // The live region stays in the page, so a screen reader hears the warning when it appears. It is never
  // hidden while empty: a region that only just became visible is usually not announced. Empty, it takes
  // no room (the warning has the spacing).
  return (
    <div aria-live="polite" className="mx-auto max-w-6xl px-8">
      {failed && (
        <div className="animate-page-in mt-5 flex items-start gap-3 rounded-xl border border-warn/30 bg-warn/10 px-4 py-3">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-medium text-ink">{t.common.notSavedTitle}</p>
            <p className="mt-0.5 text-ink-2">{t.common.notSavedBody}</p>
          </div>
          <a
            href="#/settings"
            className="shrink-0 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-2"
          >
            {t.common.notSavedAction}
          </a>
        </div>
      )}
    </div>
  );
}
