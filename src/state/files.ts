/** Saving and opening files: native dialogs in the desktop app, download/upload in a browser tab. */
import { todayLocal } from '../lib/dates';
import { MIGRATIONS } from '../lib/db/migrations';
import { isTauri } from '../lib/platform';

export async function saveTextFile(defaultName: string, text: string, ext: 'json' | 'csv'): Promise<boolean> {
  if (isTauri) {
    const [{ save }, { writeTextFile }] = await Promise.all([
      import('@tauri-apps/plugin-dialog'),
      import('@tauri-apps/plugin-fs'),
    ]);
    const path = await save({
      defaultPath: defaultName,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (!path) return false;
    await writeTextFile(path, text);
    return true;
  }
  const blob = new Blob([text], { type: ext === 'json' ? 'application/json' : 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = defaultName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

export async function openTextFile(ext: 'json' | 'csv'): Promise<string | null> {
  if (isTauri) {
    const [{ open }, { readTextFile }] = await Promise.all([
      import('@tauri-apps/plugin-dialog'),
      import('@tauri-apps/plugin-fs'),
    ]);
    const path = await open({ multiple: false, directory: false, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (!path || Array.isArray(path)) return null;
    return readTextFile(path);
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = ext === 'csv' ? '.csv,text/csv' : '.json,application/json';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      file.text().then(resolve, () => resolve(null));
    };
    input.click();
  });
}

export type BackupKind = 'daily' | 'before-upgrade' | 'before-restore' | 'manual' | 'other';

export interface BackupEntry {
  name: string;
  kind: BackupKind;
  /** YYYY-MM-DD ('' when the name has no date) */
  date: string;
  sizeBytes: number;
  version: number | null;
  assets: number | null;
  transactions: number | null;
  entries: number | null;
}

/** Tells the next start-up which backup was restored, so it can say so. */
export const RESTORED_KEY = 'asset-tracker:restored';

/** Desktop app: the backups folder, newest first. */
export async function listBackups(): Promise<BackupEntry[]> {
  if (!isTauri) return [];
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<BackupEntry[]>('db_backups');
}

/** Name for the safety copy made before a restore, e.g. 2026-12-03-141502-before-restore. */
export function restoreSafetyStamp(now = new Date()): string {
  const hms = [now.getHours(), now.getMinutes(), now.getSeconds()].map((n) => String(n).padStart(2, '0')).join('');
  return `${todayLocal(now)}-${hms}-before-restore`;
}

/** Desktop app: replaces all data with a backup (a safety copy is saved first). Returns the safety copy's name. */
export async function restoreFromBackup(name: string): Promise<string> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('db_restore', { name, stamp: restoreSafetyStamp(), latest: MIGRATIONS.length, keep: 14 });
}

export interface DbInfo {
  path: string;
  sizeBytes: number;
  backupsDir: string;
  backups: string[];
}

export async function getDbInfo(): Promise<DbInfo | null> {
  if (!isTauri) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<DbInfo>('db_info');
}

export async function openDataFolder(): Promise<void> {
  if (!isTauri) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('open_data_folder');
}

export async function openUrl(url: string): Promise<void> {
  if (isTauri) {
    const { openUrl: open } = await import('@tauri-apps/plugin-opener');
    await open(url);
  } else {
    window.open(url, '_blank', 'noopener');
  }
}
