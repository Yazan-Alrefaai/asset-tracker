import { DatabaseBackup, History } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useT } from '../i18n';
import { type BackupEntry, listBackups, RESTORED_KEY, restoreFromBackup } from '../state/files';
import { errorText, toast } from '../state/store';
import { announceChange } from '../state/sync';
import { MIGRATIONS } from '../lib/db/migrations';
import { useFmt } from './Money';
import { Badge, Button, Card, ConfirmModal } from './ui';

const ERROR_CODES = ['newer-version', 'unknown-backup', 'not-a-backup', 'safety-copy-failed'] as const;

function kb(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Desktop Settings: the automatic copies, and restoring one (after a safety copy of the current data). */
export function RestoreBackups({ onRestored = () => window.location.reload() }: { onRestored?: () => void }) {
  const t = useT();
  const f = useFmt();
  const [list, setList] = useState<BackupEntry[] | null>(null);
  const [chosen, setChosen] = useState<BackupEntry | null>(null);

  useEffect(() => {
    listBackups().then(setList, () => setList([]));
  }, []);

  const when = (b: BackupEntry) => (b.date ? f.date(b.date) : b.name);

  async function restore(b: BackupEntry) {
    try {
      await restoreFromBackup(b.name);
      try {
        sessionStorage.setItem(RESTORED_KEY, when(b));
      } catch {
        /* the message after reload is optional */
      }
      announceChange();
      onRestored();
    } catch (e) {
      const text = errorText(e);
      const code = ERROR_CODES.find((c) => text.startsWith(c));
      toast(code ? t.restore.errors[code] : `${t.common.somethingWrong}: ${text}`, 'error', 10_000);
    }
  }

  if (list == null) return null;
  return (
    <Card title={t.restore.title} subtitle={t.restore.hint}>
      {list.length === 0 ? (
        <p className="text-sm text-muted">{t.restore.none}</p>
      ) : (
        <ul className="-my-2">
          {list.map((b) => {
            const newer = b.version != null && b.version > MIGRATIONS.length;
            return (
              <li key={b.name} className="flex flex-wrap items-center gap-3 border-t border-line py-2.5 first:border-t-0">
                <span className="text-muted" aria-hidden>
                  {b.kind === 'daily' ? <DatabaseBackup className="h-4 w-4" /> : <History className="h-4 w-4" />}
                </span>
                <div className="min-w-[220px] flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm text-ink">
                    <span className="font-medium">{when(b)}</span>
                    <Badge>{t.restore.kinds[b.kind]}</Badge>
                    <span className="text-xs text-muted">{kb(b.sizeBytes)}</span>
                  </div>
                  <div className="mt-0.5 text-xs text-muted">
                    {newer ? t.restore.newer : t.restore.contents(b.assets ?? 0, b.transactions ?? 0, b.entries ?? 0)}
                  </div>
                </div>
                <Button size="sm" disabled={newer} onClick={() => setChosen(b)} aria-label={`${t.restore.confirmTitle}: ${when(b)}, ${t.restore.kinds[b.kind]}`}>
                  {t.restore.button}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmModal
        open={!!chosen}
        // Several copies can share a date, so the message names which one.
        message={chosen ? t.restore.confirm(`${when(chosen)} (${t.restore.kinds[chosen.kind]})`) : ''}
        confirmLabel={t.restore.confirmTitle}
        onClose={() => setChosen(null)}
        onConfirm={async () => {
          if (chosen) await restore(chosen);
        }}
      />
    </Card>
  );
}
