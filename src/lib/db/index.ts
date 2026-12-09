import type { SqlJsStatic } from 'sql.js';
import { isTauri } from '../platform';
import type { Db } from './types';

export type { Db, SqlValue, Statement } from './types';

let dbPromise: Promise<Db> | null = null;

/** The app database: SQLite file via Rust in the desktop app, sql.js + localStorage in a browser tab. */
export function getDb(): Promise<Db> {
  dbPromise ??= isTauri ? openTauriDb() : openBrowserDb();
  return dbPromise;
}

async function openTauriDb(): Promise<Db> {
  const { invoke } = await import('@tauri-apps/api/core');
  return {
    execute: (sql, params = []) => invoke('db_execute', { sql, params }),
    select: (sql, params = []) => invoke('db_select', { sql, params }),
    batch: (statements) =>
      invoke('db_batch', { statements: statements.map((s) => ({ sql: s.sql, params: s.params ?? [] })) }),
  };
}

const BROWSER_KEY = 'asset-tracker:browser-db';

async function openBrowserDb(): Promise<Db> {
  const [{ default: initSqlJs }, { default: wasmUrl }] = await Promise.all([
    import('sql.js'),
    import('sql.js/dist/sql-wasm.wasm?url'),
  ]);
  return openStoredDb(await initSqlJs({ locateFile: () => wasmUrl }));
}

/**
 * Browser demo: the database kept in this browser's localStorage. Changes are written a moment after the
 * last one, and at once when the page is hidden or left: a reload or a closed tab never runs the timer.
 */
export async function openStoredDb(SQL: SqlJsStatic): Promise<Db> {
  const { createSqlJsDb } = await import('./sqljs');
  const saved = loadBytes();
  const raw = saved ? new SQL.Database(saved) : new SQL.Database();
  raw.run('PRAGMA foreign_keys = ON');
  const saver = saveLater(() => {
    const saved = saveBytes(raw.export());
    raw.run('PRAGMA foreign_keys = ON'); // export() resets pragmas
    return saved;
  });
  saveStoredNow = saver.flush;
  window.addEventListener('pagehide', saver.flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saver.flush();
  });
  return createSqlJsDb(raw, saver.changed);
}

let saveStoredNow: (() => void) | undefined;

/**
 * Browser demo: writes what is still waiting to be saved now. A pop-out widget opens with the copy saved in
 * localStorage, so the main window calls this first: otherwise a widget opened within 300 ms of a change (or
 * of the first start) would miss it, or find no tables at all. Does nothing in the desktop app.
 */
export function saveBrowserDbNow(): void {
  saveStoredNow?.();
}

/**
 * Calls `save` once a burst of changes is over (`delayMs` after the last one), or at once on `flush`.
 * A save that returns false did not work (storage full): the next flush tries again, even with no new
 * change, so freeing space and then leaving the page still keeps the last change.
 */
export function saveLater(save: () => boolean | void, delayMs = 300): { changed: () => void; flush: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unsaved = false;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!unsaved) return; // nothing changed since the last save that worked
    unsaved = save() === false;
  };
  return {
    changed: () => {
      unsaved = true;
      clearTimeout(timer);
      timer = setTimeout(flush, delayMs);
    },
    flush,
  };
}

let saveFailed = false;
const saveListeners = new Set<() => void>();

/** Browser demo: true while changes cannot be saved in this browser (its storage is full or turned off). */
export function browserSaveFailed(): boolean {
  return saveFailed;
}

/** Calls `listener` whenever browserSaveFailed() changes. Returns the function that stops it. */
export function onBrowserSaveFailedChange(listener: () => void): () => void {
  saveListeners.add(listener);
  return () => {
    saveListeners.delete(listener);
  };
}

function loadBytes(): Uint8Array | null {
  try {
    const b64 = localStorage.getItem(BROWSER_KEY);
    if (!b64) return null;
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** Writes the database to localStorage; false when this browser refused (see browserSaveFailed). */
function saveBytes(bytes: Uint8Array): boolean {
  let saved = true;
  try {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    localStorage.setItem(BROWSER_KEY, btoa(bin));
  } catch {
    // Storage full or turned off. The changes stay on screen but would be gone after a reload, so the
    // app says so (instead of failing silently) until a later save works.
    saved = false;
  }
  if (saveFailed === saved) {
    saveFailed = !saved;
    for (const listener of saveListeners) listener();
  }
  return saved;
}
