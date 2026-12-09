// @vitest-environment jsdom
/**
 * Importing a JSON backup from Settings: the real path (SettingsPage -> restoreBackup -> reloadData) on an
 * in-memory database; only the file picker is faked.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import initSqlJs from 'sql.js';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_FORMAT, makeBackup, type BackupFile } from '../lib/backup';
import { budgetStatus } from '../lib/budget';
import { monthOf } from '../lib/cashflow';
import { forgetDeletedIds } from '../lib/cleanup';
import { todayLocal } from '../lib/dates';
import { migrate } from '../lib/db/migrations';
import * as repo from '../lib/db/repo';
import { createSqlJsDb } from '../lib/db/sqljs';
import { NO_LOCK } from '../lib/lock';
import type { Asset, Portfolio } from '../lib/model';
import { DEFAULT_SETTINGS, parseSettings, readUiCache } from '../lib/settings';
import { alert, asset, flow, tx } from '../lib/test-fixtures';
import { useStore } from '../state/store';

const h = vi.hoisted(() => ({ db: null as unknown as import('../lib/db/types').Db, file: '' }));
vi.mock('../lib/db', async (orig) => ({ ...(await orig<typeof import('../lib/db')>()), getDb: async () => h.db }));
vi.mock('../state/files', async (orig) => ({ ...(await orig<typeof import('../state/files')>()), openTextFile: async () => h.file }));

const { addAsset, addCashFlow, addPortfolio, reloadData, saveSettings } = await import('../state/actions');
const { readWidgetConfigs, saveWidgetConfig, widgetTargetExists } = await import('../state/widgets');
const { SettingsPage } = await import('./SettingsPage');
const { Dashboard } = await import('./Dashboard');

const twoPortfolios: Portfolio[] = [
  { id: 1, name: '', kind: 'personal', sortOrder: 0 },
  { id: 2, name: '', kind: 'business', sortOrder: 1 },
];
const dollars = asset({ id: 1, type: 'cash', symbol: 'USD', name: 'Dollars', portfolioId: 1 });

/** An older backup: portfolios 1 and 2, one asset with one buy, two income & expense entries and one alert. */
function olderBackup(over: Partial<BackupFile> = {}): string {
  const b = makeBackup({
    portfolios: twoPortfolios,
    assets: [dollars],
    txs: [tx(dollars, { quantity: 500, price: 1 })],
    snapshots: [],
    alerts: [alert({ id: 1 })],
    cashflows: [flow({ id: 1, portfolioId: 1 }), flow({ id: 2, portfolioId: 2, note: 'rent' })],
    settings: { ...DEFAULT_SETTINGS, language: 'en' },
  });
  return JSON.stringify({ ...b, exportedAt: '2026-12-01T09:30:00.000Z', ...over });
}

/** A new in-memory database with the default portfolios: 1 Personal, 2 Business. */
async function freshDb(): Promise<void> {
  const SQL = await initSqlJs();
  const raw = new SQL.Database();
  raw.run('PRAGMA foreign_keys = ON');
  h.db = createSqlJsDb(raw);
  await migrate(h.db);
}

/** Current data: the two default portfolios plus "Gold box" (id 3) holding "Box cash"; the dashboard is filtered to Gold box. */
async function appWithGoldBox(language: 'en' | 'ar' = 'en'): Promise<number> {
  await freshDb();
  const goldBox = await repo.insertPortfolio(h.db, { name: 'Gold box', kind: 'other', sortOrder: 2 });
  await repo.insertAsset(h.db, { ...asset({ type: 'cash', symbol: 'USD', name: 'Box cash', portfolioId: goldBox }) });
  await reloadData();
  useStore.setState({ settings: { ...DEFAULT_SETTINGS, language }, portfolioFilter: goldBox, lock: { ...NO_LOCK }, privacy: false, quotes: {}, toasts: [] });
  return goldBox;
}

/** Settings -> Import backup (.json) -> pick the file. */
async function pickBackup(text: string) {
  h.file = text;
  render(createElement(SettingsPage));
  await act(async () => fireEvent.click(screen.getAllByRole('button', { name: /^(Import backup \(\.json\)|استيراد نسخة احتياطية \(\.json\))$/ })[0]));
}

const toasts = () => useStore.getState().toasts.map((t) => t.text);

/** The two numbers in a row of the preview: in the backup, and now in the app. */
function counts(dialog: HTMLElement, label: string): (string | null)[] {
  const header = within(dialog).getByRole('rowheader', { name: label });
  return within(header.closest('tr') as HTMLElement)
    .getAllByRole('cell')
    .map((c) => c.textContent);
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
beforeEach(() => {
  h.file = '';
});
afterEach(cleanup);

describe('importing a JSON backup', () => {
  it('after importing a backup, the dashboard shows the backup and new assets go to a portfolio that exists', async () => {
    await appWithGoldBox();
    await pickBackup(olderBackup());
    await act(async () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Replace all data' })));
    expect(toasts()).toEqual(['Backup imported']);
    expect(useStore.getState().portfolios.map((p) => p.id)).toEqual([1, 2]);
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();

    // Dashboard: the imported assets are listed (not "No assets yet" for a portfolio that is gone).
    render(createElement(Dashboard));
    expect(screen.queryByText('No assets yet'), 'dashboard is empty after the import').toBeNull();
    expect(screen.getByText('Dollars')).toBeTruthy();

    // "Add asset" saves into a portfolio that exists (not "FOREIGN KEY constraint failed").
    fireEvent.click(screen.getAllByRole('button', { name: 'Add asset' })[0]);
    fireEvent.click(screen.getByRole('button', { name: /Cash & currencies/ }));
    await act(async () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add asset' })));
    expect(useStore.getState().toasts.filter((t) => t.kind === 'error').map((t) => t.text)).toEqual([]);
    expect(useStore.getState().assets).toHaveLength(2);
  });

  it('keeps the portfolio the dashboard shows when the backup has it too', async () => {
    await appWithGoldBox();
    useStore.setState({ portfolioFilter: 2 });
    await pickBackup(olderBackup());
    await act(async () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Replace all data' })));
    expect(useStore.getState().portfolioFilter).toBe(2);
  });

  it('shows what the backup holds next to what the app has now, before anything is replaced', async () => {
    await appWithGoldBox();
    await pickBackup(olderBackup());
    const dialog = screen.getByRole('dialog', { name: 'Import backup (.json)' });
    expect(within(dialog).getByText(/^Dec 1, 2026, /)).toBeTruthy();
    expect(within(dialog).getByText('Backup format').nextElementSibling?.textContent).toBe(String(BACKUP_FORMAT));
    expect(counts(dialog, 'Portfolios')).toEqual(['2', '3']);
    expect(counts(dialog, 'Assets')).toEqual(['1', '1']);
    expect(counts(dialog, 'Buys and sells')).toEqual(['1', '0']);
    expect(counts(dialog, 'Income & expense entries')).toEqual(['2', '0']);
    expect(counts(dialog, 'Price alerts')).toEqual(['1', '0']);
    // The browser demo makes no safety copy, so it says how to keep the current data.
    expect(within(dialog).getByText(/export a backup first/)).toBeTruthy();
    // Enter cancels rather than replaces.
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
  });

  it('changes nothing when the preview is cancelled', async () => {
    const goldBox = await appWithGoldBox();
    await pickBackup(olderBackup());
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(toasts()).toEqual([]);
    expect(useStore.getState().portfolioFilter).toBe(goldBox);
    expect((await repo.loadAll(h.db)).assets.map((a) => a.name)).toEqual(['Box cash']);
  });

  it('says when the file has no date', async () => {
    await appWithGoldBox();
    await pickBackup(olderBackup({ exportedAt: undefined }));
    expect(within(screen.getByRole('dialog')).getByText('Date unknown')).toBeTruthy();
  });

  it('shows the preview in Arabic', async () => {
    await appWithGoldBox('ar');
    await pickBackup(olderBackup());
    const dialog = screen.getByRole('dialog', { name: 'استيراد نسخة احتياطية (.json)' });
    expect(counts(dialog, 'المحافظ')).toEqual(['2', '3']);
    expect(counts(dialog, 'قيود الدخل والمصاريف')).toEqual(['2', '0']);
    expect(within(dialog).getByRole('button', { name: 'استبدال كل البيانات' })).toBeTruthy();
  });

  it('refuses a backup made by a newer version of the app, and says so', async () => {
    await appWithGoldBox();
    await pickBackup(olderBackup({ format: BACKUP_FORMAT + 1 }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(toasts()).toEqual(['This backup is from a newer version of the app, so it can’t be imported here. Update Asset Tracker, then try again.']);
  });

  it('refuses a file that is not a backup', async () => {
    await appWithGoldBox();
    await pickBackup('{"hello":1}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(toasts()).toEqual(['This file is not an Asset Tracker backup.']);
  });

  it('refuses a hand-edited or damaged backup with an empty row, instead of showing the crash screen', async () => {
    await appWithGoldBox();
    await pickBackup(olderBackup({ portfolios: [null as unknown as Portfolio] }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(toasts()).toEqual(['This file is not an Asset Tracker backup.']);
  });

  it('the next start opens in the backup’s language and theme', async () => {
    await appWithGoldBox();
    localStorage.clear();
    await pickBackup(olderBackup({ settings: { ...DEFAULT_SETTINGS, language: 'ar', theme: 'dark' } }));
    await act(async () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Replace all data' })));
    expect(toasts()).toEqual(['Backup imported']);
    // What main.tsx reads before the database opens, so the first frame is already in Arabic and dark.
    expect(readUiCache()).toEqual({ language: 'ar', theme: 'dark' });
  });
});

describe('importing a backup without a portfolio or asset that settings and pop-outs point at', () => {
  const cash = asset({ id: 1, type: 'cash', symbol: 'USD', name: 'Dollars', portfolioId: 1 });
  const euroBox = asset({ id: 2, type: 'cash', symbol: 'EUR', name: 'Euro box', portfolioId: 3 });
  const goldBox: Portfolio = { id: 3, name: 'Gold box', kind: 'other', sortOrder: 2 };

  /** Settings as v0.2.0 wrote them into a backup: zakat choices, no budget (that came in v0.3). */
  const V02_SETTINGS = {
    language: 'en',
    theme: 'system',
    mainCurrency: 'USD',
    showOldSyp: true,
    refreshSeconds: 60,
    sypSource: 'sptoday',
    sypManualBuy: null,
    sypManualSell: null,
    sypCity: 'damascus',
    metalPricing: 'local',
    lastBackupDate: null,
    notifications: false,
    trayItems: ['usd', 'gold21', 'btc'],
    keepInTray: true,
    zakatBasis: 'gold',
    zakatIncludeJewelry: true,
    zakatDebts: 0,
    zakatDebtsCurrency: 'USD',
    zakatPortfolios: null,
    zakatOverrides: {},
  };

  /** A v0.2 backup (format 2): portfolios 1 and 2 and asset 1 unless told otherwise. */
  function v02Backup(portfolios: Portfolio[] = twoPortfolios, assets: Asset[] = [cash]): string {
    return JSON.stringify({
      app: 'asset-tracker',
      format: 2,
      exportedAt: '2026-03-01T09:30:00.000Z',
      portfolios,
      assets,
      transactions: [tx(cash, { quantity: 500, price: 1 })],
      snapshots: [],
      alerts: [],
      settings: V02_SETTINGS,
    });
  }

  /** A v0.1 backup (format 1): no zakat choices and no budget. */
  function v01Backup(): string {
    const v01 = Object.fromEntries(Object.entries(V02_SETTINGS).filter(([key]) => !key.startsWith('zakat')));
    return JSON.stringify({ ...JSON.parse(v02Backup()), format: 1, alerts: undefined, settings: v01 });
  }

  /** A backup made by this version (format 5) last week, before Gold box existed, with a budget on all portfolios. */
  function currentBackup(): string {
    return JSON.stringify(
      makeBackup({
        portfolios: twoPortfolios,
        assets: [cash],
        txs: [tx(cash, { quantity: 500, price: 1 })],
        snapshots: [],
        alerts: [],
        settings: { ...DEFAULT_SETTINGS, language: 'en', notifications: false, budgetMonthly: 500, budgetPortfolio: null },
      }),
    );
  }

  const KEPT_WIDGETS = ['widget-prices', 'widget-total-0', 'widget-total-1'];
  const ALL_WIDGETS = ['widget-asset-2', 'widget-prices', 'widget-total-0', 'widget-total-1', 'widget-total-3'];

  /**
   * Now: portfolios 1 Personal, 2 Business, 3 "Gold box"; asset 1 "Cash" in Personal, asset 2 "Euro box" in
   * Gold box. A 500 USD budget watches Gold box, Euro box is left out of zakat, and pop-outs are saved (as the
   * desktop app's openWidget saves them) for Gold box's total, Euro box, Personal's total, the grand total and
   * the prices.
   */
  async function appWatchingGoldBox(): Promise<void> {
    await freshDb();
    useStore.setState({
      settings: { ...DEFAULT_SETTINGS, language: 'en', notifications: false },
      portfolioFilter: 'all',
      lock: { ...NO_LOCK },
      privacy: false,
      quotes: {},
      toasts: [],
    });
    await reloadData();
    const box = await addPortfolio({ name: 'Gold box', kind: 'other' });
    await addAsset({ ...asset({ type: 'cash', symbol: 'USD', name: 'Cash', portfolioId: 1 }) });
    const euros = await addAsset({ ...asset({ type: 'cash', symbol: 'EUR', name: 'Euro box', portfolioId: box }) });
    expect([box, euros]).toEqual([3, 2]);
    await saveSettings({ budgetMonthly: 500, budgetCurrency: 'USD', budgetPortfolio: box, budgetAlerts: true, budgetNotified: '' });
    await saveSettings({ zakatOverrides: { [String(euros)]: false } });
    for (const w of [
      { label: `widget-total-${box}`, kind: 'total' as const, ref: box },
      { label: `widget-asset-${euros}`, kind: 'asset' as const, ref: euros },
      { label: 'widget-total-1', kind: 'total' as const, ref: 1 },
      { label: 'widget-total-0', kind: 'total' as const, ref: 0 },
      { label: 'widget-prices', kind: 'prices' as const, ref: 0 },
    ]) {
      await saveWidgetConfig({ ...w, open: true, onTop: true });
    }
    useStore.setState({ toasts: [] });
  }

  /** Settings -> Import backup (.json) -> pick the file -> Replace all data. */
  async function importBackup(text: string) {
    await pickBackup(text);
    await act(async () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Replace all data' })));
    cleanup();
    expect(toasts()).toEqual(['Backup imported']);
  }

  /** Settings as the app reads them at the next start. */
  const savedSettings = async () => parseSettings(await h.db.select<{ key: string; value: string }>('SELECT key, value FROM settings'));
  const widgetLabels = async () => (await readWidgetConfigs()).map((c) => c.label).sort();

  it('lets go of the budget and the pop-outs of the portfolio and asset that are gone (v0.2 backup, which has no budget)', async () => {
    await appWatchingGoldBox();
    await importBackup(v02Backup());
    expect(useStore.getState().portfolios.map((p) => p.id)).toEqual([1, 2]);
    expect({
      budgetPortfolio: useStore.getState().settings.budgetPortfolio,
      savedBudgetPortfolio: (await savedSettings()).budgetPortfolio,
      widgets: await widgetLabels(),
    }).toEqual({ budgetPortfolio: null, savedBudgetPortfolio: null, widgets: KEPT_WIDGETS });
  });

  it('a new portfolio and asset, which get the same ids, inherit neither the budget nor the pop-outs', async () => {
    await appWatchingGoldBox();
    await importBackup(v02Backup());
    const savings = await addPortfolio({ name: 'Savings', kind: 'personal' });
    const watch = await addAsset({ ...asset({ type: 'cash', symbol: 'USD', name: 'Watch money', portfolioId: 1 }) });
    expect([savings, watch]).toEqual([3, 2]); // SQLite reuses the ids the backup does not have
    // Spending this month in Personal: 600 USD against the 500 USD budget, which now counts all portfolios.
    await addCashFlow({ portfolioId: 1, kind: 'expense', date: todayLocal(), amount: 600, currency: 'USD', category: 'food', usdRate: 1, sypRate: null, note: 'groceries' });
    const st = useStore.getState();
    const saved = await savedSettings();
    const status = budgetStatus(st.cashflows, monthOf(todayLocal()), { limit: saved.budgetMonthly, currency: saved.budgetCurrency, portfolioId: saved.budgetPortfolio }, null);
    expect({
      budgetPortfolio: saved.budgetPortfolio,
      spent: status?.spent,
      level: status?.level,
      // Nothing is left for the clean-up at the next start, which could no longer tell anyway.
      atNextStart: forgetDeletedIds(saved, st),
      widgetsOfNothing: (await readWidgetConfigs()).filter((c) => !widgetTargetExists(c, st)).map((c) => c.label),
      widgets: await widgetLabels(),
    }).toEqual({ budgetPortfolio: null, spent: 600, level: 100, atNextStart: null, widgetsOfNothing: [], widgets: KEPT_WIDGETS });
  });

  it('forgets the pop-outs of the portfolio and asset that are gone with a backup from this version too', async () => {
    await appWatchingGoldBox();
    await importBackup(currentBackup());
    expect(useStore.getState().settings.budgetPortfolio).toBeNull(); // the backup brings its own budget
    expect(await widgetLabels()).toEqual(KEPT_WIDGETS);
  });

  it('drops the zakat choice of the asset that is gone (v0.1 backup, which has no zakat choices), so a new asset 2 does not inherit it', async () => {
    await appWatchingGoldBox();
    await importBackup(v01Backup());
    expect(await addAsset({ ...asset({ type: 'cash', symbol: 'USD', name: 'Watch money', portfolioId: 1 }) })).toBe(2);
    expect((await savedSettings()).zakatOverrides).toEqual({});
    expect(useStore.getState().settings.zakatOverrides).toEqual({});
  });

  it('keeps the budget and every pop-out when the backup has that portfolio and asset', async () => {
    await appWatchingGoldBox();
    await importBackup(v02Backup([...twoPortfolios, goldBox], [cash, euroBox]));
    expect({
      budgetPortfolio: useStore.getState().settings.budgetPortfolio,
      savedBudgetPortfolio: (await savedSettings()).budgetPortfolio,
      widgets: await widgetLabels(),
    }).toEqual({ budgetPortfolio: 3, savedBudgetPortfolio: 3, widgets: ALL_WIDGETS });
  });
});
