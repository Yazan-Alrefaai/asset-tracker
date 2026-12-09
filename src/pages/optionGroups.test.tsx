// @vitest-environment jsdom
// Screen readers announce a switch of options by its name ("Chart currency, USD, radio button, 1 of 2"):
// without one only the options are read, and nothing says what they choose. Every switch on these
// screens has a name, in English and Arabic.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeHolding } from '../lib/calc/portfolio';
import { NO_LOCK } from '../lib/lock';
import type { Snapshot } from '../lib/model';
import { DEFAULT_SETTINGS } from '../lib/settings';
import { asset, flow, market, tx } from '../lib/test-fixtures';
import { useStore } from '../state/store';

vi.mock('../state/actions', () => ({
  saveSettings: vi.fn(),
  addAsset: vi.fn(),
  editAsset: vi.fn(),
  removeCashFlow: vi.fn(),
  backupNow: vi.fn(),
  backupBeforeImport: vi.fn(),
  reloadData: vi.fn(),
}));
vi.mock('../state/recurring', () => ({ removeRecurring: vi.fn(), toggleRecurring: vi.fn(), addRepeatingFlow: vi.fn() }));
vi.mock('../state/files', () => ({ getDbInfo: vi.fn(async () => null), openDataFolder: vi.fn(), openTextFile: vi.fn(), saveTextFile: vi.fn() }));
vi.mock('../state/widgets', () => ({ openWidget: vi.fn() }));
vi.mock('../state/prices', () => ({ refreshPrices: vi.fn() }));
vi.mock('../state/lock', () => ({ lockNow: vi.fn(), enableLock: vi.fn(), changeLockPin: vi.fn(), disableLock: vi.fn(), setLockBiometric: vi.fn() }));

const { Dashboard } = await import('./Dashboard');
const { CashflowPage } = await import('./CashflowPage');
const { PricesPage } = await import('./PricesPage');
const { SettingsPage } = await import('./SettingsPage');
const { PriceHistoryCard } = await import('../components/PriceHistory');

beforeAll(() => {
  // Charts measure their box; jsdom has no layout.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

const gold = asset({ id: 1, type: 'gold', symbol: 'XAU', name: 'Gold 21K', unit: 'g', unitGrams: 1, purity: 0.875 });
const day = (date: string, valueUsd: number): Snapshot => ({
  date,
  portfolioId: 0,
  valueUsd,
  costUsd: 1000,
  valueSyp: valueUsd * 150,
  costSyp: 150_000,
  realizedUsd: 0,
  realizedSyp: 0,
});

function seed(language: 'en' | 'ar') {
  useStore.setState({
    settings: { ...DEFAULT_SETTINGS, language, mainCurrency: 'USD', sypSource: 'manual', sypManualBuy: 150, sypManualSell: 150 },
    portfolios: [{ id: 1, name: '', kind: 'personal', sortOrder: 0 }],
    portfolioFilter: 'all',
    assets: [gold],
    txs: [tx(gold, { quantity: 10, price: 100 })],
    snapshots: [day('2026-12-01', 1000), day('2026-12-05', 1040)],
    assetPrices: [
      { assetId: 1, date: '2026-11-20', usd: 100, syp: 15_000 },
      { assetId: 1, date: '2026-12-05', usd: 104, syp: 15_600 },
    ],
    cashflows: [flow({ kind: 'expense', date: '2026-12-02', amount: 70 })],
    recurring: [],
    alerts: [],
    notices: [],
    quotes: {},
    privacy: false,
    lock: { ...NO_LOCK, enabled: true },
  });
}

/** The switches on screen that have no name, by their options ("USD/SYP"). */
const unnamed = () =>
  screen
    .queryAllByRole('radiogroup', { name: (name) => name === '' })
    .map((g) => [...g.querySelectorAll('[role=radio]')].map((r) => r.textContent).join('/'));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 6, 12));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe.each([
  ['en', { currency: 'Chart currency', range: 'Chart period', show: 'Show', gold: 'Value my gold with', lockAfter: 'Lock after', language: 'Language' }],
  ['ar', { currency: 'عملة الرسم', range: 'فترة الرسم', show: 'عرض', gold: 'تقييم الذهب حسب', lockAfter: 'القفل بعد', language: 'اللغة' }],
] as const)('every switch has a name (%s)', (language, names) => {
  beforeEach(() => seed(language));

  it('on the dashboard chart', () => {
    render(<Dashboard />);
    expect(screen.getByRole('radiogroup', { name: names.currency })).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: names.range })).toBeTruthy();
    expect(unnamed()).toEqual([]);
  });

  it('on an asset’s price history', () => {
    render(<PriceHistoryCard asset={gold} holding={computeHolding(gold, [], market())} unit="gram" />);
    expect(screen.getByRole('radiogroup', { name: names.currency })).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: names.range })).toBeTruthy();
    expect(unnamed()).toEqual([]);
  });

  it('on income & expenses', () => {
    render(<CashflowPage />);
    expect(screen.getByRole('radiogroup', { name: names.show })).toBeTruthy();
    expect(unnamed()).toEqual([]);
  });

  it('on live prices', () => {
    render(<PricesPage />);
    expect(screen.getByRole('radiogroup', { name: names.gold })).toBeTruthy();
    expect(unnamed()).toEqual([]);
  });

  it('in settings, the app lock included', async () => {
    render(<SettingsPage />);
    await act(async () => {});
    expect(screen.getByRole('radiogroup', { name: names.language })).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: names.gold })).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: names.lockAfter })).toBeTruthy();
    expect(screen.getAllByRole('radiogroup')).toHaveLength(6);
    expect(unnamed()).toEqual([]);
  });
});
