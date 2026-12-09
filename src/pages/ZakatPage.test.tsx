// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import initSqlJs from 'sql.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { migrate } from '../lib/db/migrations';
import { createSqlJsDb } from '../lib/db/sqljs';
import type { Db } from '../lib/db/types';
import type { NewAsset, Quote } from '../lib/model';
import { DEFAULT_SETTINGS } from '../lib/settings';

// A real (in-memory) database and the real actions, so a choice is checked the way the app saves it.
const h = vi.hoisted(() => ({ db: null as unknown as Db }));
vi.mock('../lib/db', () => ({ getDb: async () => h.db }));

const { useStore } = await import('../state/store');
const actions = await import('../state/actions');
const { ZakatPage } = await import('./ZakatPage');

const q = (key: string, price: number): Quote => ({ key, price, bid: null, ask: null, currency: 'USD', source: 'test', asOf: null, fetchedAt: '2026-12-06T09:00:00Z', extra: null });
const box = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement;
const pureGold = (portfolioId: number, name: string): NewAsset => ({
  portfolioId,
  type: 'gold',
  name,
  symbol: 'XAU',
  unit: 'g',
  unitGrams: 1,
  purity: 1,
  form: 'bar',
  priceCurrency: null,
  manualPrice: null,
  useManualPrice: false,
  location: '',
  notes: '',
  archived: false,
});
/** 200 g of pure gold: well above the 85 g nisab (about $9,770 at these prices). */
async function addSavingsGold(portfolioId: number, name: string): Promise<void> {
  const assetId = await actions.addAsset(pureGold(portfolioId, name));
  await actions.addTx({ assetId, kind: 'buy', date: '2026-01-10', quantity: 200, price: 90, currency: 'USD', fees: 0, usdRate: 1, sypRate: 150, notes: '' });
}
const headline = () => screen.queryByText(/^(No zakat due|Zakat due)$/)?.textContent;

beforeEach(async () => {
  const raw = new (await initSqlJs()).Database();
  raw.run('PRAGMA foreign_keys = ON');
  h.db = createSqlJsDb(raw);
  await migrate(h.db); // 1 Personal + 2 Business
  await actions.reloadData();
  useStore.setState({
    settings: { ...DEFAULT_SETTINGS, language: 'en', metalPricing: 'global', sypSource: 'manual', sypManualBuy: 150, sypManualSell: 150 },
    quotes: { 'metal:XAU': q('metal:XAU', 3575.1), 'metal:XAG': q('metal:XAG', 41.37) },
    privacy: false,
    toasts: [],
  });
});
afterEach(cleanup);

describe('zakat: which portfolios count', () => {
  it('counts a portfolio created after another one was left out', async () => {
    render(<ZakatPage />);
    fireEvent.click(box('Business')); // the user leaves Business out
    await waitFor(() => expect(box('Business').checked).toBe(false));

    // Later: a new "Savings" portfolio holding 200 g of pure gold.
    await act(async () => {
      const savings = await actions.addPortfolio({ name: 'Savings', kind: 'other' });
      await addSavingsGold(savings, 'Savings gold');
    });

    await waitFor(() => expect(box('Savings').checked).toBe(true));
    expect(headline()).toBe('Zakat due');
    expect(screen.getByText('Savings gold')).toBeTruthy();
    expect(box('Business').checked).toBe(false); // the choice for Business still holds
  });

  it('counts all portfolios again once all are ticked, even with an id left from a deleted portfolio', async () => {
    useStore.setState((s) => ({ settings: { ...s.settings, zakatPortfolios: [1, 9] } })); // 9 was deleted by an older version
    render(<ZakatPage />);
    expect(box('Business').checked).toBe(false);
    fireEvent.click(box('Business'));
    await waitFor(() => expect(useStore.getState().settings.zakatPortfolios).toBeNull());
  });

  it('always counts the only portfolio left (its box is not shown, so it cannot be ticked again)', async () => {
    await actions.saveSettings({ zakatPortfolios: [] }); // both boxes unticked...
    await actions.removePortfolio(2); // ...then Business deleted
    await addSavingsGold(1, 'Family gold');
    render(<ZakatPage />);
    expect(screen.queryByRole('checkbox', { name: 'Personal' })).toBeNull();
    expect(headline()).toBe('Zakat due');
    expect(screen.getByText('Family gold')).toBeTruthy();
  });
});
