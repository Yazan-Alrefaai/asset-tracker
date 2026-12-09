import initSqlJs from 'sql.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { budgetStatus } from '../lib/budget';
import { migrate } from '../lib/db/migrations';
import * as repo from '../lib/db/repo';
import { createSqlJsDb } from '../lib/db/sqljs';
import type { Db } from '../lib/db/types';
import type { NewAsset, NewCashFlow, NewTx } from '../lib/model';
import { DEFAULT_SETTINGS, parseSettings, type Settings } from '../lib/settings';
import { market } from '../lib/test-fixtures';
import { computeZakat } from '../lib/zakat';

// A real (in-memory) database instead of the app's file.
const h = vi.hoisted(() => ({ db: null as unknown as Db }));
vi.mock('../lib/db', () => ({ getDb: async () => h.db }));

const { useStore } = await import('./store');
const actions = await import('./actions');
const { checkBudget } = await import('./budget');
const { holdingsOf } = await import('./derived');
const { readWidgetConfigs, saveWidgetConfig } = await import('./widgets');

const gold = (name: string, over: Partial<NewAsset> = {}): NewAsset => ({
  portfolioId: 1,
  type: 'gold',
  name,
  symbol: 'XAU',
  unit: 'g',
  unitGrams: 1,
  purity: 0.875,
  form: 'jewelry',
  priceCurrency: null,
  manualPrice: null,
  useManualPrice: false,
  location: '',
  notes: '',
  archived: false,
  ...over,
});
const buy = (assetId: number, quantity: number, price: number): NewTx => ({
  assetId,
  kind: 'buy',
  date: '2026-12-07',
  quantity,
  price,
  currency: 'USD',
  fees: 0,
  usdRate: 1,
  sypRate: 153,
  notes: '',
});
const expense = (amount: number, note: string, over: Partial<NewCashFlow> = {}): NewCashFlow => ({
  portfolioId: 1,
  kind: 'expense',
  date: '2026-12-05',
  amount,
  currency: 'USD',
  category: 'food',
  usdRate: 1,
  sypRate: null,
  note,
  ...over,
});
/** Settings as the app reads them back at the next start. */
const savedSettings = async () => parseSettings(await h.db.select<{ key: string; value: string }>('SELECT key, value FROM settings'));
const widget = (kind: 'total' | 'asset', ref: number) => ({ label: `widget-${kind}-${ref}`, kind, ref, open: true, onTop: true });
const widgetLabels = async () => (await readWidgetConfigs()).map((c) => c.label).sort();
const undoOf = (text: string) => useStore.getState().toasts.find((t) => t.text === text)!.action!;

/** The Zakat page's row for one asset (same inputs as ZakatPage.tsx). */
function zakatRow(assetId: number, s: Settings) {
  const m = market();
  const z = computeZakat(holdingsOf(useStore.getState(), m), m, {
    basis: s.zakatBasis,
    includeJewelry: s.zakatIncludeJewelry,
    overrides: s.zakatOverrides,
    debts: s.zakatDebts,
    debtsCurrency: s.zakatDebtsCurrency,
  });
  const r = z.rows.find((x) => x.holding.asset.id === assetId)!;
  return { included: r.included, reason: r.reason };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 7, 12)); // 7 Dec 2026, so the budget month is 2026-12
  const raw = new (await initSqlJs()).Database();
  raw.run('PRAGMA foreign_keys = ON');
  h.db = createSqlJsDb(raw);
  await migrate(h.db); // default portfolios: 1 Personal, 2 Business
  useStore.setState({
    settings: { ...DEFAULT_SETTINGS, language: 'en', notifications: false },
    portfolioFilter: 'all',
    quotes: {},
    toasts: [],
  });
  await actions.reloadData();
});
afterEach(() => vi.useRealTimers());

describe('deleting the portfolio the budget watches', () => {
  it('moves the budget to all portfolios, so the remaining spending counts and warns', async () => {
    await actions.saveSettings({ budgetMonthly: 500, budgetCurrency: 'USD', budgetPortfolio: 2, budgetAlerts: true, budgetNotified: '' });
    await actions.removePortfolio(2); // delete Business
    await actions.addCashFlow(expense(450, 'groceries'));
    await checkBudget();

    const st = useStore.getState();
    const s = st.settings;
    // The budget card: "$450.00 of $500.00 spent", and 450 of 500 is 90%, so the 80% warning goes out.
    const card = budgetStatus(st.cashflows, '2026-12', { limit: s.budgetMonthly, currency: s.budgetCurrency, portfolioId: s.budgetPortfolio }, null);
    expect(card?.spent).toBe(450);
    expect(s.budgetNotified).toBe('2026-12:80');
    // "All portfolios", in memory and on disk.
    expect(s.budgetPortfolio).toBeNull();
    expect((await savedSettings()).budgetPortfolio).toBeNull();
  });

  it('does not hand the budget to a new portfolio that gets the deleted id', async () => {
    await actions.saveSettings({ budgetMonthly: 500, budgetPortfolio: 2 });
    await actions.removePortfolio(2);
    const kids = await actions.addPortfolio({ name: 'Kids', kind: 'other' });
    expect(kids).toBe(2); // SQLite hands out the deleted id again
    expect(useStore.getState().settings.budgetPortfolio).toBeNull();
  });

  it('keeps a budget on another portfolio as it was', async () => {
    await actions.saveSettings({ budgetMonthly: 500, budgetPortfolio: 1, budgetNotified: '2026-12:80' });
    await actions.removePortfolio(2);
    expect(useStore.getState().settings).toMatchObject({ budgetPortfolio: 1, budgetNotified: '2026-12:80' });
  });
});

describe('zakat and portfolios', () => {
  it('counts a portfolio created after another one was left out', async () => {
    await actions.saveSettings({ zakatPortfolios: [1] }); // the user unticked Business
    const savings = await actions.addPortfolio({ name: 'Savings', kind: 'other' });
    expect(useStore.getState().settings.zakatPortfolios).toEqual([1, savings]);
    expect((await savedSettings()).zakatPortfolios).toEqual([1, savings]);
  });

  it('forgets a deleted portfolio, and counts all portfolios again when the rest are all ticked', async () => {
    const savings = await actions.addPortfolio({ name: 'Savings', kind: 'other' });
    await actions.saveSettings({ zakatPortfolios: [1, savings] }); // Business left out
    await actions.removePortfolio(savings);
    expect(useStore.getState().settings.zakatPortfolios).toEqual([1]);
    await actions.removePortfolio(2);
    expect(useStore.getState().settings.zakatPortfolios).toBeNull();
    expect((await savedSettings()).zakatPortfolios).toBeNull();
  });

  it('counts the portfolio that is left when the only one ticked is deleted', async () => {
    await actions.saveSettings({ zakatPortfolios: [1] }); // Business left out
    await actions.removePortfolio(1); // then Personal is deleted
    expect(useStore.getState().settings.zakatPortfolios).toBeNull();
  });
});

describe('deleting an asset', () => {
  it('does not pass its zakat choice to a new asset that gets the same id', async () => {
    await actions.addAsset(gold('Ring'));
    const bracelet = await actions.addAsset(gold('Worn bracelet')); // the newest asset
    await actions.saveSettings({ zakatOverrides: { [String(bracelet)]: false } }); // unticked on the Zakat page
    await actions.removeAsset(bracelet); // sold and deleted

    const bars = await actions.addAsset(gold('Gold bars', { form: 'bar' }));
    expect(bars).toBe(bracelet); // SQLite hands out the deleted id again
    await actions.addTx({ ...buy(bars, 100, 100), date: '2026-12-01' });
    // The bars count for zakat by default, also after the app is reopened.
    expect(zakatRow(bars, useStore.getState().settings)).toEqual({ included: true, reason: null });
    expect(zakatRow(bars, await savedSettings())).toEqual({ included: true, reason: null });
  });

  it('keeps the zakat choices of other assets, archived ones too', async () => {
    const ring = await actions.addAsset(gold('Ring'));
    const old = await actions.addAsset(gold('Old chain', { archived: true }));
    const coin = await actions.addAsset(gold('Coin', { form: 'coin' }));
    await actions.saveSettings({ zakatOverrides: { [String(ring)]: false, [String(old)]: false, [String(coin)]: false } });
    await actions.removeAsset(coin);
    expect(useStore.getState().settings.zakatOverrides).toEqual({ [String(ring)]: false, [String(old)]: false });
  });

  it('forgets its pop-out widget, so it is not reopened at the next start', async () => {
    const ring = await actions.addAsset(gold('Ring'));
    const chain = await actions.addAsset(gold('Chain'));
    await saveWidgetConfig(widget('asset', ring));
    await saveWidgetConfig(widget('asset', chain));
    await actions.removeAsset(ring);
    expect(await widgetLabels()).toEqual([`widget-asset-${chain}`]);
  });
});

describe('deleting a portfolio', () => {
  it('forgets the zakat choices and widgets of everything in it', async () => {
    const ring = await actions.addAsset(gold('Ring'));
    const shop = await actions.addAsset(gold('Shop gold', { portfolioId: 2 }));
    await actions.saveSettings({ zakatOverrides: { [String(ring)]: false, [String(shop)]: false } });
    for (const w of [widget('total', 0), widget('total', 1), widget('total', 2), widget('asset', ring), widget('asset', shop)]) await saveWidgetConfig(w);
    await saveWidgetConfig({ label: 'widget-prices', kind: 'prices', ref: 0, open: true, onTop: true });

    await actions.removePortfolio(2);
    expect(useStore.getState().settings.zakatOverrides).toEqual({ [String(ring)]: false });
    expect((await savedSettings()).zakatOverrides).toEqual({ [String(ring)]: false });
    expect(await widgetLabels()).toEqual([`widget-asset-${ring}`, 'widget-prices', 'widget-total-0', 'widget-total-1']);
  });
});

describe('undo', () => {
  it('brings back a deleted buy even after another buy was added', async () => {
    const id = await actions.addAsset(gold('Gold'));
    await actions.addTx(buy(id, 10, 95));
    await actions.addTx(buy(id, 5, 100));
    await actions.removeTx(useStore.getState().txs.find((t) => t.quantity === 5)!.id); // "Transaction deleted · Undo"
    const undo = undoOf('Transaction deleted');
    await actions.addTx(buy(id, 1, 200)); // within the 8 s, it gets the deleted buy's id

    await undo.run();
    expect(useStore.getState().txs.map((t) => `${t.quantity} g @ $${t.price}`).sort()).toEqual(['1 g @ $200', '10 g @ $95', '5 g @ $100']);
    expect(useStore.getState().toasts.some((t) => t.kind === 'error')).toBe(false);
  });

  it('brings back a deleted entry even after another entry was added', async () => {
    await actions.addCashFlow(expense(10, 'a'));
    const b = await actions.addCashFlow(expense(20, 'b'));
    await actions.removeCashFlow(b);
    const undo = undoOf('Entry deleted');
    expect(await actions.addCashFlow(expense(30, 'c'))).toBe(b); // takes b's id

    await undo.run();
    expect(useStore.getState().cashflows.map((f) => f.note).sort()).toEqual(['a', 'b', 'c']);
  });

  it('import Undo removes only the imported entries, not one added since with a freed id', async () => {
    await actions.addCashFlow(expense(10, 'own-1'));
    await actions.importCashFlows([expense(1, 'imp-1'), expense(2, 'imp-2')]);
    const undo = undoOf('2 entries imported');
    const imported = useStore.getState().cashflows.filter((f) => f.note.startsWith('imp'));
    await actions.removeCashFlow(imported[1].id); // delete the last imported entry
    expect(await actions.addCashFlow(expense(99, 'own-2'))).toBe(imported[1].id); // my own entry gets its id

    await undo.run();
    expect(useStore.getState().cashflows.map((f) => f.note).sort()).toEqual(['own-1', 'own-2']);
  });

  it('says so when it cannot put a buy back, instead of failing silently', async () => {
    const id = await actions.addAsset(gold('Gold'));
    await actions.addTx(buy(id, 10, 95));
    await actions.removeTx(useStore.getState().txs[0].id);
    const undo = undoOf('Transaction deleted');
    await actions.removeAsset(id); // the buy has nothing to go back to now

    await expect(undo.run()).resolves.toBeUndefined();
    const errors = useStore.getState().toasts.filter((t) => t.kind === 'error').map((t) => t.text);
    expect(errors).toEqual([expect.stringMatching(/^Could not undo: .*FOREIGN KEY/)]);
    expect(useStore.getState().txs).toEqual([]);
  });

  it('keeps the old id when it is still free', async () => {
    await actions.addCashFlow(expense(10, 'a'));
    const b = await actions.addCashFlow(expense(20, 'b'));
    await actions.addCashFlow(expense(30, 'c'));
    await actions.removeCashFlow(b);
    await undoOf('Entry deleted').run();
    expect(useStore.getState().cashflows.find((f) => f.note === 'b')?.id).toBe(b);
    expect((await repo.loadAll(h.db)).cashflows).toHaveLength(3);
  });
});
