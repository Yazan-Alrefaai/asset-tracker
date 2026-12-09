import { buildMarket } from '../lib/calc/market';
import { computeHolding, summarize, type Holding } from '../lib/calc/portfolio';
import { forgetDeletedIds } from '../lib/cleanup';
import { DAY_CHECK_MS, dailyOnce, startTicker } from '../lib/daily';
import { todayLocal } from '../lib/dates';
import { getDb } from '../lib/db';
import { MIGRATIONS, migrate, schemaVersion, upgradeBackupStamp } from '../lib/db/migrations';
import * as repo from '../lib/db/repo';
import type { NewAsset, NewCashFlow, NewTx, Portfolio, Snapshot } from '../lib/model';
import { isTauri } from '../lib/platform';
import { todaysPrices } from '../lib/priceHistory';
import { parseSettings, writeUiCache, type Settings } from '../lib/settings';
import { scheduleAlertCheck } from './alerts';
import { checkBudget } from './budget';
import { runRecurring } from './recurring';
import { groupTxs } from './derived';
import { initLock, startAutoLock } from './lock';
import { refreshPrices, startPriceEngine } from './prices';
import { initPrivacy } from './privacy';
import { errorText, type PriceGroup, toast, toastUndo, useStore } from './store';
import { RESTORED_KEY, restoreSafetyStamp } from './files';
import { MESSAGES } from '../i18n';
import { announceChange, onChange, onTrayRefresh } from './sync';
import { watchTray } from './tray';
import { forgetDeletedWidgets, reopenWidgets } from './widgets';

let booting: Promise<void> | null = null;

/** Main window: opens the database, runs migrations, loads everything and starts the engines (once). */
export function boot(): Promise<void> {
  booting ??= doBoot();
  return booting;
}

/** Widget windows: read-only view of the same database, reloaded when the main window announces changes. */
export function bootWidget(): Promise<void> {
  booting ??= doBootWidget();
  return booting;
}

async function loadEverything(): Promise<repo.AllData> {
  const all = await repo.loadAll(await getDb());
  useStore.setState({
    portfolios: all.portfolios,
    assets: all.assets,
    txs: all.txs,
    snapshots: all.snapshots,
    assetPrices: all.assetPrices,
    alerts: all.alerts,
    cashflows: all.cashflows,
    notices: all.notices,
    recurring: all.recurring,
    quotes: Object.fromEntries(all.quotes.map((q) => [q.key, q])),
  });
  return all;
}

/** Runs after every successful price update. */
function afterPrices(): void {
  void runRecurring();
  scheduleSnapshots();
  scheduleAlertCheck();
  announceChange();
}

/** Desktop app: copy the database before upgrading it to a newer version (best effort). */
async function backupBeforeUpgrade(): Promise<void> {
  if (!isTauri) return;
  const stamp = upgradeBackupStamp(await schemaVersion(await getDb()), MIGRATIONS.length, todayLocal());
  if (!stamp) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('db_backup', { stamp, keep: 14 });
  } catch {
    /* The upgrade is one all-or-nothing transaction, so it is still safe to run without the copy. */
  }
}

async function doBoot(): Promise<void> {
  try {
    await initPrivacy();
    await initLock(true);
    startAutoLock();
    await backupBeforeUpgrade();
    await migrate(await getDb());
    const all = await loadEverything();
    const settings = parseSettings(all.settingsRows);
    if (!all.settingsRows.some((r) => r.key === 'language')) {
      // first start: keep the language the UI already shows
      settings.language = useStore.getState().settings.language;
    }
    useStore.setState({ settings, ready: true });
    writeUiCache(settings);
    sayWhatWasRestored();
    // Older versions left settings pointing at deleted portfolios and assets (best effort, never blocks the start).
    void forgetDeletedInSettings().catch(() => {});
    startPriceEngine(afterPrices);
    scheduleAlertCheck(3000);
    void checkBudget();
    // Keeps working while the app stays open for days: a daily copy (desktop) and repeating entries,
    // checked every few minutes and not tied to price updates (so they also happen offline).
    startTicker(DAY_CHECK_MS, () => {
      void runRecurring();
      if (isTauri) void backupToday();
    });
    watchTray();
    void syncKeepInTray(settings.keepInTray);
    void onTrayRefresh(() => refreshPrices());
    void reopenWidgets(useStore.getState());
  } catch (e) {
    useStore.setState({ bootError: errorText(e) });
  }
}

/** After a restore the app reloads; this tells the user which backup is now in use. */
function sayWhatWasRestored(): void {
  try {
    const when = sessionStorage.getItem(RESTORED_KEY);
    if (!when) return;
    sessionStorage.removeItem(RESTORED_KEY);
    toast(MESSAGES[useStore.getState().settings.language].restore.done(when), 'ok', 10_000);
  } catch {
    /* storage may be unavailable */
  }
}

async function doBootWidget(): Promise<void> {
  try {
    // Before anything is drawn, so a widget never shows numbers that are hidden in the other windows.
    await initPrivacy();
    await initLock(false);
    const all = await loadEverything();
    useStore.setState({ settings: parseSettings(all.settingsRows), ready: true });
    await onChange(async () => {
      const again = await loadEverything();
      useStore.setState({ settings: parseSettings(again.settingsRows) });
    });
    // Browser demo: popups have their own copy of the data, so refresh it now and then.
    if (!isTauri) setInterval(() => window.location.reload(), 60_000);
  } catch (e) {
    useStore.setState({ bootError: errorText(e) });
  }
}

async function syncKeepInTray(value: boolean): Promise<void> {
  if (!isTauri) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('set_keep_in_tray', { value });
  } catch {
    /* older builds without the command */
  }
}

export async function reloadData(): Promise<void> {
  const all = await repo.loadAll(await getDb());
  useStore.setState({
    portfolios: all.portfolios,
    assets: all.assets,
    txs: all.txs,
    snapshots: all.snapshots,
    assetPrices: all.assetPrices,
    alerts: all.alerts,
    cashflows: all.cashflows,
    notices: all.notices,
    recurring: all.recurring,
  });
  scheduleSnapshots();
  scheduleAlertCheck();
  announceChange();
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  const db = await getDb();
  await db.batch(
    Object.entries(patch).map(([key, value]) => ({
      sql: 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      params: [key, JSON.stringify(value)],
    })),
  );
  useStore.setState((s) => ({ settings: { ...s.settings, ...patch } }));
  writeUiCache(useStore.getState().settings);
  announceChange();
  if ('keepInTray' in patch) void syncKeepInTray(!!patch.keepInTray);
  if ('sypCity' in patch) refreshPrices(['syp']);
  if ('budgetMonthly' in patch || 'budgetCurrency' in patch || 'budgetPortfolio' in patch || 'budgetAlerts' in patch) {
    void checkBudget();
  }
  if ('sypSource' in patch || 'sypManualBuy' in patch || 'metalPricing' in patch) {
    scheduleSnapshots();
    scheduleAlertCheck();
  }
}

// ---------- portfolios ----------

export async function addPortfolio(p: Omit<Portfolio, 'id' | 'sortOrder'>): Promise<number> {
  const sortOrder = Math.max(-1, ...useStore.getState().portfolios.map((x) => x.sortOrder)) + 1;
  const id = await repo.insertPortfolio(await getDb(), { ...p, sortOrder });
  await reloadData();
  // Zakat keeps a list of the portfolios it counts once one was left out. A new portfolio is counted too,
  // like every portfolio by default, instead of being silently left out.
  const zakat = useStore.getState().settings.zakatPortfolios;
  if (zakat && !zakat.includes(id)) await saveSettings({ zakatPortfolios: [...zakat, id] });
  return id;
}

export async function editPortfolio(p: Portfolio): Promise<void> {
  await repo.updatePortfolio(await getDb(), p);
  await reloadData();
}

/** Deletes the portfolio with everything in it: assets, buys and sells, income & expenses, repeating entries. */
export async function removePortfolio(id: number): Promise<void> {
  await repo.deletePortfolio(await getDb(), id);
  const st = useStore.getState();
  if (st.portfolioFilter === id) useStore.setState({ portfolioFilter: 'all' });
  await reloadData();
  await forgetDeleted();
}

/** Settings that point at a deleted portfolio or asset let go of it (see forgetDeletedIds). */
async function forgetDeletedInSettings(): Promise<void> {
  const st = useStore.getState();
  const patch = forgetDeletedIds(st.settings, st);
  if (patch) await saveSettings(patch);
}

/**
 * After a delete, or a JSON import that replaced the portfolios and assets: the budget, zakat choices and
 * pop-out widgets let go of what is gone. SQLite gives its id to the next new portfolio or asset, which
 * would otherwise silently inherit them.
 */
export async function forgetDeleted(): Promise<void> {
  await forgetDeletedInSettings();
  await forgetDeletedWidgets(useStore.getState());
}

// ---------- assets & transactions ----------

function refreshFor(type: NewAsset['type']): void {
  const map: Partial<Record<NewAsset['type'], PriceGroup>> = { crypto: 'crypto', stock: 'stocks' };
  const g = map[type];
  if (g) refreshPrices([g]);
}

export async function addAsset(a: NewAsset): Promise<number> {
  const id = await repo.insertAsset(await getDb(), a);
  await reloadData();
  refreshFor(a.type);
  return id;
}

export async function editAsset(id: number, a: NewAsset): Promise<void> {
  await repo.updateAsset(await getDb(), id, a);
  await reloadData();
  refreshFor(a.type);
}

export async function removeAsset(id: number): Promise<void> {
  await repo.deleteAsset(await getDb(), id);
  await reloadData();
  await forgetDeleted();
}

export async function addTx(t: NewTx): Promise<void> {
  await repo.insertTx(await getDb(), t);
  await reloadData();
}

export async function editTx(id: number, t: NewTx): Promise<void> {
  await repo.updateTx(await getDb(), id, t);
  await reloadData();
}

export async function removeTx(id: number): Promise<void> {
  const tx = useStore.getState().txs.find((x) => x.id === id);
  await repo.deleteTx(await getDb(), id);
  await reloadData();
  if (!tx) return;
  const t = MESSAGES[useStore.getState().settings.language];
  toastUndo(
    t.common.deletedTx,
    t.common.undo,
    async () => {
      await repo.reinsertTx(await getDb(), tx);
      await reloadData();
    },
    t.common.undoFailed,
  );
}

// ---------- income & expenses ----------

export async function addCashFlow(f: NewCashFlow): Promise<number> {
  const id = await repo.insertCashFlow(await getDb(), f);
  await reloadData();
  if (f.kind === 'expense') void checkBudget();
  return id;
}

/**
 * Adds imported entries in one transaction, with Undo that removes exactly those entries: an imported entry
 * deleted in the meantime may have passed its id to a new entry, which Undo leaves alone.
 */
export async function importCashFlows(add: NewCashFlow[]): Promise<number> {
  if (!add.length) return 0;
  const db = await getDb();
  const [{ maxId }] = await db.select<{ maxId: number }>('SELECT COALESCE(MAX(id), 0) AS maxId FROM cashflows');
  await db.batch(add.map(repo.cashFlowInsert));
  const rows = (await db.select('SELECT * FROM cashflows WHERE id > ? ORDER BY id LIMIT ?', [maxId, add.length])).map(repo.toCashFlow);
  await reloadData();
  if (add.some((f) => f.kind === 'expense')) void checkBudget();
  const t = MESSAGES[useStore.getState().settings.language];
  toastUndo(
    t.importFlows.added(rows.length),
    t.common.undo,
    async () => {
      await db.batch(rows.map(repo.cashFlowDeleteIfSame));
      await reloadData();
    },
    t.common.undoFailed,
  );
  return rows.length;
}

export async function editCashFlow(id: number, f: NewCashFlow): Promise<void> {
  await repo.updateCashFlow(await getDb(), id, f);
  await reloadData();
  void checkBudget();
}

export async function removeCashFlow(id: number): Promise<void> {
  const flow = useStore.getState().cashflows.find((x) => x.id === id);
  await repo.deleteCashFlow(await getDb(), id);
  await reloadData();
  if (!flow) return;
  const t = MESSAGES[useStore.getState().settings.language];
  toastUndo(
    t.common.deletedEntry,
    t.common.undo,
    async () => {
      await repo.reinsertCashFlow(await getDb(), flow);
      await reloadData();
    },
    t.common.undoFailed,
  );
}

// ---------- daily value history ----------

let snapTimer: ReturnType<typeof setTimeout> | undefined;

export function scheduleSnapshots(): void {
  clearTimeout(snapTimer);
  snapTimer = setTimeout(() => void recordSnapshots(), 4000);
}

/** Saves today's value per portfolio (id) and for everything together (id 0). Skipped while prices are missing. */
export async function recordSnapshots(): Promise<void> {
  const st = useStore.getState();
  const m = buildMarket(st.quotes, st.settings);
  const byAsset = groupTxs(st.txs);
  const date = todayLocal();
  const groups = new Map<number, Holding[]>([[0, []]]);
  for (const a of st.assets) {
    if (a.archived) continue;
    const h = computeHolding(a, byAsset.get(a.id) ?? [], m);
    groups.get(0)!.push(h);
    if (!groups.has(a.portfolioId)) groups.set(a.portfolioId, []);
    groups.get(a.portfolioId)!.push(h);
  }
  const snaps: Snapshot[] = [];
  for (const [portfolioId, hs] of groups) {
    const s = summarize(hs);
    if (s.openCount === 0 || s.missing > 0) continue;
    snaps.push({
      date,
      portfolioId,
      valueUsd: s.valueUsd,
      costUsd: s.costUsd,
      valueSyp: s.valueSyp,
      costSyp: s.costSyp,
      realizedUsd: s.realizedUsd,
      realizedSyp: s.realizedSyp,
    });
  }
  if (snaps.length) {
    try {
      await repo.upsertSnapshots(await getDb(), snaps);
      useStore.setState((s) => ({
        snapshots: [
          ...s.snapshots.filter((x) => !(x.date === date && snaps.some((n) => n.portfolioId === x.portfolioId))),
          ...snaps,
        ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
      }));
    } catch {
      /* history is best-effort */
    }
  }
  await recordPrices(date);
}

/** Saves today's price of each asset whose price was updated today (the last one of the day wins). */
async function recordPrices(date: string): Promise<void> {
  const st = useStore.getState();
  const prices = todaysPrices(st.assets, st.quotes, buildMarket(st.quotes, st.settings), date);
  if (!prices.length) return;
  try {
    await repo.upsertAssetPrices(await getDb(), prices);
    const saved = new Set(prices.map((p) => p.assetId));
    useStore.setState((s) => ({
      assetPrices: [...s.assetPrices.filter((x) => !(x.date === date && saved.has(x.assetId))), ...prices].sort((a, b) =>
        a.assetId !== b.assetId ? a.assetId - b.assetId : a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
      ),
    }));
  } catch {
    /* history is best-effort */
  }
}

// ---------- backups ----------

/**
 * Desktop app: one database copy per day in the data folder (last 14 kept). The day is recorded
 * only after the copy succeeds, so a failed copy is tried again at the next check.
 */
const backupToday = dailyOnce({
  today: todayLocal,
  lastDone: () => useStore.getState().settings.lastBackupDate,
  run: async () => {
    const day = todayLocal();
    await backupNow(day);
    await saveSettings({ lastBackupDate: day });
  },
});

/**
 * Desktop app: a database copy now. The name says why it was made: "Back up now" is a copy saved by hand,
 * the daily job passes the bare date. A name already used that day gets "-2", "-3" (never replaced).
 */
export async function backupNow(stamp = `${todayLocal()}-manual`): Promise<string> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('db_backup', { stamp, keep: 14 });
}

/** Desktop app: the safety copy made before importing a JSON backup over the current data. */
export function backupBeforeImport(): Promise<string> {
  return backupNow(restoreSafetyStamp());
}
