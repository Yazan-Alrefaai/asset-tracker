/**
 * What a JSON backup holds, shown before it replaces all data: when it was made, its format, and how many
 * portfolios, assets, buys and sells, income & expense entries and price alerts it brings back, next to
 * what the app has now. So a wrong, empty or someone else's file is spotted before anything is lost.
 */
import { useMemo, useState } from 'react';
import { useT } from '../i18n';
import { summarizeBackup, type BackupCounts, type BackupFile } from '../lib/backup';
import { intlLocale } from '../lib/format';
import { isTauri } from '../lib/platform';
import type { Language } from '../lib/settings';
import { useStore } from '../state/store';
import { useFmt } from './Money';
import { Button, Modal, cx } from './ui';

const ROWS: (keyof BackupCounts)[] = ['portfolios', 'assets', 'transactions', 'cashflows', 'alerts'];

/** "Dec 7, 2026, 10:00 AM" in the user's time zone, or null when the file has no usable date. */
function madeOn(iso: string, lang: Language): string | null {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Intl.DateTimeFormat(intlLocale(lang), { dateStyle: 'medium', timeStyle: 'short' }).format(ms) : null;
}

export function ImportBackupDialog({ backup, onReplace, onClose }: { backup: BackupFile; onReplace: () => Promise<void>; onClose: () => void }) {
  const t = useT();
  const p = t.settings.importPreview;
  const f = useFmt();
  const summary = useMemo(() => summarizeBackup(backup), [backup]);
  const now: BackupCounts = {
    portfolios: useStore((s) => s.portfolios.length),
    assets: useStore((s) => s.assets.length),
    transactions: useStore((s) => s.txs.length),
    cashflows: useStore((s) => s.cashflows.length),
    alerts: useStore((s) => s.alerts.length),
  };
  const [saving, setSaving] = useState(false);
  const made = madeOn(summary.exportedAt, f.lang);

  async function replace() {
    setSaving(true);
    try {
      await onReplace();
    } finally {
      setSaving(false);
    }
    onClose();
  }

  return (
    <Modal
      open
      title={t.settings.importJson}
      onClose={onClose}
      footer={
        <>
          {/* Cancel has the focus, so Enter never replaces everything by accident. */}
          <Button data-autofocus onClick={onClose}>
            {t.common.cancel}
          </Button>
          <Button variant="danger" loading={saving} onClick={replace}>
            {p.replace}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted">{p.made}</dt>
          <dd className="text-ink">{made ? `${made} (${f.ago(summary.exportedAt)})` : p.dateUnknown}</dd>
          <dt className="text-muted">{p.format}</dt>
          <dd className="tnum text-ink">{summary.format}</dd>
        </dl>
        <table className="w-full">
          <thead>
            <tr className="text-xs text-muted">
              <td />
              <th scope="col" className="pb-1.5 text-end font-normal">
                {p.inBackup}
              </th>
              <th scope="col" className="pb-1.5 ps-4 text-end font-normal">
                {p.inApp}
              </th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((key) => (
              <tr key={key} className="border-t border-line">
                <th scope="row" className="py-1.5 text-start font-normal text-ink">
                  {p[key]}
                </th>
                {/* Fewer than the app has now stands out: the usual sign of an old or wrong file. */}
                <td className={cx('tnum py-1.5 text-end font-medium', summary.counts[key] < now[key] ? 'text-warn' : 'text-ink')}>
                  {f.num(summary.counts[key], 0)}
                </td>
                <td className="tnum py-1.5 ps-4 text-end text-ink-2">{f.num(now[key], 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="space-y-1">
          <p className="leading-relaxed text-ink-2">{t.settings.importConfirm}</p>
          <p className="text-xs leading-relaxed text-muted">{isTauri ? p.safetyCopy : p.noCopy}</p>
        </div>
      </div>
    </Modal>
  );
}
