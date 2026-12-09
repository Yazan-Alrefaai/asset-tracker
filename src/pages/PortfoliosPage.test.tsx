// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import initSqlJs from 'sql.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ar } from '../i18n/ar';
import { en } from '../i18n/en';
import { migrate } from '../lib/db/migrations';
import { createSqlJsDb } from '../lib/db/sqljs';
import type { Db } from '../lib/db/types';
import type { NewCashFlow } from '../lib/model';
import { DEFAULT_SETTINGS } from '../lib/settings';

// A real (in-memory) database and the real actions.
const h = vi.hoisted(() => ({ db: null as unknown as Db }));
vi.mock('../lib/db', () => ({ getDb: async () => h.db }));

const { useStore } = await import('../state/store');
const actions = await import('../state/actions');
const { addRepeatingFlow } = await import('../state/recurring');
const { PortfoliosPage } = await import('./PortfoliosPage');

const entry = (over: Partial<NewCashFlow>): NewCashFlow => ({
  portfolioId: 2,
  kind: 'expense',
  date: '2026-12-01',
  amount: 300,
  currency: 'USD',
  category: 'food',
  usdRate: 1,
  sypRate: 150,
  note: '',
  ...over,
});
const card = (name: string) => screen.getByRole('button', { name }).closest('section')!;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 7, 12));
  const raw = new (await initSqlJs()).Database();
  raw.run('PRAGMA foreign_keys = ON');
  h.db = createSqlJsDb(raw);
  await migrate(h.db); // 1 Personal + 2 Business, both unnamed
  useStore.setState({
    settings: { ...DEFAULT_SETTINGS, language: 'en', sypSource: 'manual', sypManualBuy: 150, sypManualSell: 150, budgetAlerts: false },
    portfolioFilter: 'all',
    quotes: {},
    privacy: false,
    toasts: [],
  });
  await actions.reloadData();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('deleting a portfolio', () => {
  it('says what goes with it, income & expenses and repeating entries too', async () => {
    const cash = await actions.addAsset({
      portfolioId: 2, type: 'cash', name: 'Till', symbol: 'USD', unit: 'unit', unitGrams: null, purity: null, form: '',
      priceCurrency: null, manualPrice: null, useManualPrice: false, location: '', notes: '', archived: false,
    });
    for (const quantity of [500, 200]) {
      await actions.addTx({ assetId: cash, kind: 'buy', date: '2026-12-01', quantity, price: 1, currency: 'USD', fees: 0, usdRate: 1, sypRate: 150, notes: '' });
    }
    await actions.addCashFlow(entry({ kind: 'income', amount: 2000, category: 'business' }));
    await actions.addCashFlow(entry({ amount: 300 }));
    await addRepeatingFlow(entry({ amount: 100, category: 'housing', note: 'Shop rent' })); // its first entry is the third
    await actions.addCashFlow(entry({ portfolioId: 1, amount: 40 })); // in Personal: stays

    render(<PortfoliosPage />);
    fireEvent.click(within(card('Business')).getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete' });
    expect(dialog.querySelector('p')?.textContent).toBe(
      'Delete portfolio “Business” with everything in it: 1 asset, 2 buys and sells, 3 income & expense entries and 1 repeating entry? This cannot be undone.',
    );

    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' })));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const st = useStore.getState();
    expect(st.portfolios.map((p) => p.id)).toEqual([1]);
    expect(st.cashflows.map((f) => f.amount)).toEqual([40]);
    expect(st.recurring).toEqual([]);
  });

  it('keeps the short question for an empty portfolio', async () => {
    render(<PortfoliosPage />);
    fireEvent.click(within(card('Business')).getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete' });
    expect(dialog.querySelector('p')?.textContent).toBe('Delete portfolio “Business”? This cannot be undone.');
  });

  it('counts in natural English and Arabic', () => {
    const none = { assets: 0, txs: 0, entries: 0, rules: 0 };
    expect(en.portfolios.confirmDelete('Shop', { ...none, entries: 1 })).toBe(
      'Delete portfolio “Shop” with everything in it: 1 income or expense entry? This cannot be undone.',
    );
    expect(en.portfolios.confirmDelete('Shop', { assets: 3, txs: 1, entries: 0, rules: 2 })).toBe(
      'Delete portfolio “Shop” with everything in it: 3 assets, 1 buy or sell and 2 repeating entries? This cannot be undone.',
    );
    expect(ar.portfolios.confirmDelete('المتجر', { assets: 1, txs: 2, entries: 3, rules: 11 })).toBe(
      'هل تريد حذف المحفظة «المتجر» مع كل ما فيها: أصل واحد، وعمليتا شراء وبيع، و3 قيود في الدخل والمصاريف، و11 قيداً متكرراً؟ لا يمكن التراجع عن ذلك.',
    );
    expect(ar.portfolios.confirmDelete('المتجر', none)).toBe('هل تريد حذف المحفظة «المتجر»؟ لا يمكن التراجع عن ذلك.');
    // 1, 2, 3–10 and 11–99 take different forms; 100, 101 and 102 take the singular (103 counts like 3).
    const entries = (n: number) => ar.portfolios.confirmDelete('م', { ...none, entries: n }).split(': ')[1].split('؟')[0];
    expect([1, 2, 5, 10, 11, 99, 100, 101, 102, 103, 111].map(entries)).toEqual([
      'قيد واحد في الدخل والمصاريف',
      'قيدان في الدخل والمصاريف',
      '5 قيود في الدخل والمصاريف',
      '10 قيود في الدخل والمصاريف',
      '11 قيداً في الدخل والمصاريف',
      '99 قيداً في الدخل والمصاريف',
      '100 قيد في الدخل والمصاريف',
      '101 قيد في الدخل والمصاريف',
      '102 قيد في الدخل والمصاريف',
      '103 قيود في الدخل والمصاريف',
      '111 قيداً في الدخل والمصاريف',
    ]);
    const assets = (n: number) => ar.portfolios.confirmDelete('م', { ...none, assets: n }).split(': ')[1].split('؟')[0];
    expect([2, 4, 12, 200].map(assets)).toEqual(['أصلان', '4 أصول', '12 أصلاً', '200 أصل']);
    const txs = (n: number) => ar.portfolios.confirmDelete('م', { ...none, txs: n }).split(': ')[1].split('؟')[0];
    expect([1, 7, 25].map(txs)).toEqual(['عملية شراء أو بيع واحدة', '7 عمليات شراء وبيع', '25 عملية شراء وبيع']);
    const rules = (n: number) => ar.portfolios.confirmDelete('م', { ...none, rules: n }).split(': ')[1].split('؟')[0];
    expect([1, 2, 3].map(rules)).toEqual(['قيد متكرر واحد', 'قيدان متكرران', '3 قيود متكررة']);
  });
});

describe('editing a portfolio', () => {
  it('keeps a portfolio without a name unnamed, so its name still follows the language', async () => {
    render(<PortfoliosPage />);
    fireEvent.click(within(card('Personal')).getByRole('button', { name: 'Edit' }));
    const name = screen.getByLabelText('Name') as HTMLInputElement;
    expect(name.value).toBe('');
    expect(name.placeholder).toBe('Personal');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const [{ name: saved }] = await h.db.select<{ name: string }>('SELECT name FROM portfolios WHERE id = 1');
    expect(saved).toBe('');
    act(() => useStore.setState((s) => ({ settings: { ...s.settings, language: 'ar' } })));
    expect(screen.getByRole('button', { name: 'المحفظة الشخصية' })).toBeTruthy();
  });

  it('saves a name that was typed', async () => {
    render(<PortfoliosPage />);
    fireEvent.click(within(card('Business')).getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '  Shop ' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Shop' })).toBeTruthy());
  });
});
