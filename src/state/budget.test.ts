// The 80% and 100% budget warnings count what the budget card counts: the spending of the budget's own portfolio.
import initSqlJs from 'sql.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { migrate } from '../lib/db/migrations';
import { createSqlJsDb } from '../lib/db/sqljs';
import type { Db } from '../lib/db/types';
import { DEFAULT_SETTINGS } from '../lib/settings';
import { flow } from '../lib/test-fixtures';

// A real (in-memory) database instead of the app's file.
const h = vi.hoisted(() => ({ db: null as unknown as Db }));
vi.mock('../lib/db', () => ({ getDb: async () => h.db }));

const { useStore } = await import('./store');
const { checkBudget } = await import('./budget');

const toastTexts = () => useStore.getState().toasts.map((t) => t.text);
const spend = (portfolioId: number, amount: number, note: string) =>
  useStore.setState((st) => ({ cashflows: [...st.cashflows, flow({ kind: 'expense', portfolioId, date: '2026-12-05', amount, note })] }));

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 7, 12)); // 7 Dec 2026, so the budget month is 2026-12
  const raw = new (await initSqlJs()).Database();
  raw.run('PRAGMA foreign_keys = ON');
  h.db = createSqlJsDb(raw);
  await migrate(h.db); // default portfolios: 1 Personal, 2 Business
  useStore.setState({
    // $500 a month for Personal only, with the warnings on
    settings: {
      ...DEFAULT_SETTINGS,
      language: 'en',
      notifications: false,
      budgetMonthly: 500,
      budgetCurrency: 'USD',
      budgetPortfolio: 1,
      budgetAlerts: true,
      budgetNotified: '',
    },
    privacy: false,
    quotes: {},
    cashflows: [],
    toasts: [],
    notices: [],
  });
});
afterEach(() => vi.useRealTimers());

describe('budget warnings for one portfolio', () => {
  it('leave out what another portfolio spends, and warn about the budget’s own portfolio', async () => {
    spend(2, 1000, 'stock for the shop'); // Business spends twice the Personal budget
    await checkBudget();
    expect(useStore.getState().settings.budgetNotified).toBe('');
    expect(toastTexts()).toEqual([]);
    expect(useStore.getState().notices).toEqual([]);

    spend(1, 450, 'groceries'); // 90% of the Personal budget: the 80% warning, not "over budget"
    await checkBudget();
    expect(useStore.getState().settings.budgetNotified).toBe('2026-12:80');
    expect(toastTexts()).toEqual(['You have used 80% of your monthly budget — Spent $450.00 of $500.00 this month.']);
    expect(useStore.getState().notices).toHaveLength(1);
  });
});
