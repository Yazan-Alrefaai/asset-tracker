// @vitest-environment jsdom
// A budget warning or a total-value alert stays on screen for 12 seconds. If it went up while numbers
// were shown, turning on "Hide numbers" (here or in another window) must hide its amounts at once.
import { act, cleanup, render, screen } from '@testing-library/react';
import initSqlJs from 'sql.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { migrate } from '../lib/db/migrations';
import { createSqlJsDb } from '../lib/db/sqljs';
import type { Db } from '../lib/db/types';
import { NO_LOCK } from '../lib/lock';
import type { NewNotice } from '../lib/model';
import { DEFAULT_SETTINGS } from '../lib/settings';
import { alert, asset, tx } from '../lib/test-fixtures';

const h = vi.hoisted(() => ({ db: null as unknown as Db, sent: [] as [string, string][] }));
vi.mock('../lib/db', () => ({ getDb: async () => h.db }));
vi.mock('./notify', () => ({ sendSystemNotification: async (title: string, body: string) => (h.sent.push([title, body]), true) }));

const { useStore } = await import('./store');
const { notifyUser } = await import('./notices');
const { checkAlerts } = await import('./alerts');
const { setPrivacy, initPrivacy } = await import('./privacy');
const { Toaster } = await import('../components/ui');

const budget: NewNotice = {
  kind: 'budget',
  title: 'You have used 80% of your monthly budget',
  body: 'Spent $450.00 of $500.00 this month.',
  refId: null,
  data: { type: 'budget', level: 80, spent: 450, limit: 500, currency: 'USD' },
};

/** What the toasts on screen say right now. */
const onScreen = () =>
  screen
    .queryAllByRole('status')
    .map((el) => el.textContent)
    .join(' | ');

beforeEach(async () => {
  localStorage.clear();
  const SQL = await initSqlJs();
  h.db = createSqlJsDb(new SQL.Database());
  await migrate(h.db);
  h.sent = [];
  useStore.setState({
    settings: { ...DEFAULT_SETTINGS, language: 'en', mainCurrency: 'USD', notifications: true },
    privacy: false,
    lock: { ...NO_LOCK },
    toasts: [],
    notices: [],
    alerts: [],
    assets: [],
    txs: [],
    quotes: {},
  });
});
afterEach(() => {
  cleanup();
  useStore.setState({ toasts: [] });
});

describe('a toast that went up while numbers were shown', () => {
  it('hides the budget amounts as soon as numbers are hidden, and shows them again after', async () => {
    render(<Toaster />);
    await act(async () => notifyUser(budget));
    expect(onScreen()).toBe('You have used 80% of your monthly budget — Spent $450.00 of $500.00 this month.');

    act(() => setPrivacy(true)); // the Hide numbers button
    expect(onScreen()).toBe('You have used 80% of your monthly budget — Spent ••••• of ••••• this month.');

    act(() => setPrivacy(false));
    expect(onScreen()).toBe('You have used 80% of your monthly budget — Spent $450.00 of $500.00 this month.');
  });

  it('hides your total value as soon as numbers are hidden', async () => {
    const dollars = asset({ id: 1, type: 'cash', symbol: 'USD', name: 'Dollars' });
    useStore.setState({
      assets: [dollars],
      txs: [tx(dollars, { quantity: 101_234.56, price: 1 })],
      alerts: [alert({ id: 7, target: 'total:USD', condition: 'above', value: 100_000 })],
    });
    render(<Toaster />);
    await act(async () => {
      expect(await checkAlerts()).toBe(1);
    });
    expect(onScreen()).toBe('My total value (USD) is above $100,000.00 — Now $101,234.56');

    act(() => setPrivacy(true));
    expect(onScreen()).toBe('My total value (USD) is above ••••• — Now •••••');
  });

  it('also hides them when numbers are hidden from another window, such as a pop-out widget', async () => {
    await initPrivacy(); // the browser demo follows the switch through the storage event
    render(<Toaster />);
    await act(async () => notifyUser(budget));
    expect(onScreen()).toContain('$450.00');

    // The widget's tab hides numbers; this tab only sees the change in storage.
    act(() => {
      localStorage.setItem('asset-tracker:privacy', '1');
      window.dispatchEvent(new StorageEvent('storage', { key: 'asset-tracker:privacy', newValue: '1' }));
    });
    expect(useStore.getState().privacy).toBe(true);
    expect(onScreen()).not.toMatch(/\$450\.00|\$500\.00/);
    expect(onScreen()).toContain('Spent ••••• of •••••');
  });
});

describe('a toast that went up while numbers were hidden', () => {
  it('has no amounts, as before', async () => {
    useStore.setState({ privacy: true });
    render(<Toaster />);
    await act(async () => notifyUser(budget));
    expect(onScreen()).toBe('You have used 80% of your monthly budget — Spent ••••• of ••••• this month.');
  });
});
