// Telling the user something: a toast, the history and a system notification. With numbers hidden
// (or the app locked) none of what can be seen over a shoulder or kept by the system shows your money.
import initSqlJs from 'sql.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { migrate } from '../lib/db/migrations';
import { createSqlJsDb } from '../lib/db/sqljs';
import type { Db } from '../lib/db/types';
import { NO_LOCK } from '../lib/lock';
import type { NewNotice, Quote } from '../lib/model';
import { DEFAULT_SETTINGS } from '../lib/settings';
import { alert, asset, tx } from '../lib/test-fixtures';

const h = vi.hoisted(() => ({ db: null as unknown as Db, sent: [] as [string, string][] }));
vi.mock('../lib/db', () => ({ getDb: async () => h.db }));
vi.mock('./notify', () => ({ sendSystemNotification: async (title: string, body: string) => (h.sent.push([title, body]), true) }));

const { useStore } = await import('./store');
const { notifyUser } = await import('./notices');
const { checkAlerts } = await import('./alerts');

const budget: NewNotice = {
  kind: 'budget',
  title: 'You have used 80% of your monthly budget',
  body: 'Spent $450.00 of $500.00 this month.',
  refId: null,
  data: { type: 'budget', level: 80, spent: 450, limit: 500, currency: 'USD' },
};

const toastText = () => useStore.getState().toasts.map((t) => t.text).join(' | ');

beforeEach(async () => {
  const SQL = await initSqlJs();
  h.db = createSqlJsDb(new SQL.Database());
  await migrate(h.db);
  h.sent = [];
  useStore.setState({
    settings: { ...DEFAULT_SETTINGS, language: 'en', mainCurrency: 'USD', notifications: true },
    privacy: true,
    lock: { ...NO_LOCK },
    toasts: [],
    notices: [],
    alerts: [],
    assets: [],
    txs: [],
    quotes: {},
  });
});

describe('with numbers hidden', () => {
  it('keeps your budget amounts out of the toast and the system notification', async () => {
    await notifyUser(budget);
    expect(toastText()).toBe('You have used 80% of your monthly budget — Spent ••••• of ••••• this month.');
    expect(h.sent).toEqual([['You have used 80% of your monthly budget', 'Spent ••••• of ••••• this month.']]);
  });

  it('still keeps the facts in the history, which masks them only while numbers are hidden', async () => {
    await notifyUser(budget);
    expect(useStore.getState().notices).toHaveLength(1);
    expect(useStore.getState().notices[0]).toMatchObject({ body: 'Spent $450.00 of $500.00 this month.', data: budget.data });
  });

  it('says that your total value crossed its line, without the total', async () => {
    const dollars = asset({ id: 1, type: 'cash', symbol: 'USD', name: 'Dollars' });
    useStore.setState({
      assets: [dollars],
      txs: [tx(dollars, { quantity: 101_234.56, price: 1 })],
      alerts: [alert({ id: 7, target: 'total:USD', condition: 'above', value: 100_000 })],
    });
    expect(await checkAlerts()).toBe(1);
    expect(toastText()).toBe('My total value (USD) is above ••••• — Now •••••');
    expect(h.sent).toEqual([['My total value (USD) is above •••••', 'Now •••••']]);
    expect(`${toastText()} ${h.sent[0].join(' ')}`).not.toMatch(/\d/);
  });

  it('keeps the price in a price alert: it is the market, not your money', async () => {
    const gold: Quote = { key: 'metal:XAU', price: 3612.5, bid: null, ask: null, currency: 'USD', source: 'test', asOf: null, fetchedAt: '2026-12-06T09:00:00Z', extra: null };
    useStore.setState({ quotes: { 'metal:XAU': gold }, alerts: [alert({ id: 8, target: 'metal:XAU', condition: 'above', value: 3600 })] });
    expect(await checkAlerts()).toBe(1);
    expect(h.sent).toEqual([['Gold (world price, per ounce) is above $3,600.00', 'Now $3,612.50']]);
  });
});

describe('with numbers shown', () => {
  it('shows the amounts in the toast and the system notification', async () => {
    useStore.setState({ privacy: false });
    await notifyUser(budget);
    expect(toastText()).toBe('You have used 80% of your monthly budget — Spent $450.00 of $500.00 this month.');
    expect(h.sent).toEqual([['You have used 80% of your monthly budget', 'Spent $450.00 of $500.00 this month.']]);
  });

  it('only says that something happened while the app is locked', async () => {
    useStore.setState({ privacy: false, lock: { ...NO_LOCK, enabled: true, locked: true } });
    await notifyUser(budget);
    expect(h.sent).toEqual([['Asset Tracker', 'Something new. Unlock the app to see it.']]);
  });
});
