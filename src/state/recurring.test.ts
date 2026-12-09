import initSqlJs from 'sql.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { budgetStatus, upcomingRepeating, type Budget } from '../lib/budget';
import { buildMarket } from '../lib/calc/market';
import { migrate } from '../lib/db/migrations';
import { createSqlJsDb } from '../lib/db/sqljs';
import type { Db } from '../lib/db/types';
import type { NewCashFlow } from '../lib/model';
import { makeQuote } from '../lib/prices/sources';
import { nextDate } from '../lib/recurring';
import { DEFAULT_SETTINGS } from '../lib/settings';

// A real (in-memory) database instead of the app's file.
const h = vi.hoisted(() => ({ db: null as unknown as Db }));
vi.mock('../lib/db', () => ({ getDb: async () => h.db }));

const { useStore } = await import('./store');
const { addRepeatingFlow, removeRecurring, runRecurring, toggleRecurring } = await import('./recurring');
const { addCashFlow, editCashFlow, removeCashFlow } = await import('./actions');

const at = (day: string) => vi.setSystemTime(new Date(`${day}T10:00:00+03:00`));
const dates = () => useStore.getState().cashflows.map((f) => f.date);
const flow = (date: string, over: Partial<NewCashFlow> = {}): NewCashFlow => ({
  portfolioId: 1,
  kind: 'income',
  date,
  amount: 1000,
  currency: 'USD',
  category: 'salary',
  usdRate: 1,
  sypRate: null,
  note: '',
  ...over,
});
const setAll = async (active: boolean) => {
  for (const r of useStore.getState().recurring) await toggleRecurring(r.id, active);
};
/** The newest message with this text (toasts are added at the end). */
const toastWith = (text: string) => useStore.getState().toasts.filter((t) => t.text === text).pop();

beforeEach(async () => {
  const raw = new (await initSqlJs()).Database();
  raw.run('PRAGMA foreign_keys = ON');
  h.db = createSqlJsDb(raw);
  await migrate(h.db);
  useStore.setState({ settings: { ...DEFAULT_SETTINGS, language: 'en', budgetAlerts: false }, quotes: {}, recurring: [], cashflows: [], toasts: [] });
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => vi.useRealTimers());

describe('pausing a repeating entry', () => {
  it('adds nothing for the months it was paused when it is turned back on, and the next payday still comes', async () => {
    at('2026-03-20');
    await addRepeatingFlow(flow('2026-03-01')); // paid on the 1st
    await addRepeatingFlow(flow('2026-03-20')); // paid on the 20th
    await setAll(false); // lost the job in March

    at('2026-12-07');
    await setAll(true); // a new job in December: nothing was received from April to 1 December
    expect(dates()).toEqual(['2026-03-01', '2026-03-20']);
    expect(useStore.getState().toasts.map((t) => t.text)).not.toContain('9 repeating entries added');

    at('2026-12-20');
    await runRecurring(); // the first payday after resuming is still added
    expect(dates()).toEqual(['2026-03-01', '2026-03-20', '2026-12-20']);
  });

  it('still adds the day it is turned back on, and remembers the skip after a restart', async () => {
    at('2026-10-07');
    await addRepeatingFlow(flow('2026-10-07'));
    await setAll(false);

    at('2026-12-07');
    await setAll(true);
    expect(dates()).toEqual(['2026-10-07', '2026-12-07']);
    const [{ last_date, active }] = await h.db.select<{ last_date: string; active: number }>('SELECT last_date, active FROM recurring');
    expect({ last_date, active }).toEqual({ last_date: '2026-12-07', active: 1 });
  });

  it('pausing and resuming within the same month changes nothing', async () => {
    at('2026-12-02');
    await addRepeatingFlow(flow('2026-11-20'));
    expect(dates()).toEqual(['2026-11-20']);
    await setAll(false);
    at('2026-12-05');
    await setAll(true);
    at('2026-12-20');
    await runRecurring();
    expect(dates()).toEqual(['2026-11-20', '2026-12-20']);
  });
});

describe('undo after repeating entries were added', () => {
  it('removes exactly the entries just added, and they do not come back', async () => {
    at('2026-12-07');
    await addRepeatingFlow(flow('2026-09-01', { note: 'salary' })); // started in September: Oct, Nov and Dec are added now
    expect(dates()).toEqual(['2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01']);
    const undo = toastWith('3 repeating entries added')?.action;
    expect(undo?.label).toBe('Undo');

    await undo!.run();
    expect(dates()).toEqual(['2026-09-01']);
    // The rule carries on next month; the next check (after every price update) adds nothing back.
    expect(nextDate(useStore.getState().recurring[0])).toBe('2027-01-01');
    expect(await runRecurring()).toBe(0);
    expect(dates()).toEqual(['2026-09-01']);
    expect(useStore.getState().toasts.some((t) => t.kind === 'error')).toBe(false);
  });

  it('keeps entries added since, even one that got the id of an added entry deleted in between', async () => {
    at('2026-12-07');
    await addRepeatingFlow(flow('2026-10-01', { note: 'salary' }));
    const undo = toastWith('2 repeating entries added')!.action!;
    // The 1 December salary is the newest entry: once deleted, SQLite gives its id to the next one.
    const december = useStore.getState().cashflows.find((f) => f.date === '2026-12-01')!;
    await removeCashFlow(december.id);
    const rentId = await addCashFlow(flow('2026-12-04', { kind: 'expense', category: 'housing', amount: 300, note: 'rent' }));
    expect(rentId).toBe(december.id);
    await addCashFlow(flow('2026-12-03', { kind: 'expense', category: 'food', amount: 20, note: 'bread' }));

    await undo.run();
    expect(useStore.getState().cashflows.map((f) => `${f.date} ${f.note}`)).toEqual(['2026-10-01 salary', '2026-12-03 bread', '2026-12-04 rent']);
  });

  it('runs on the toast that says how many were added after a resume', async () => {
    at('2026-10-07');
    await addRepeatingFlow(flow('2026-10-07'));
    await setAll(false);
    at('2026-12-07');
    await setAll(true);
    await toastWith('1 repeating entry added')!.action!.run();
    expect(dates()).toEqual(['2026-10-07']);
    expect(await runRecurring()).toBe(0);
  });

  it('keeps the entries of a stopped rule, even when the rule added again gets the same id', async () => {
    at('2026-12-07');
    await addRepeatingFlow(flow('2026-10-01', { amount: 900, note: 'salary' })); // the wrong amount; November and December are added
    const [stopped] = useStore.getState().recurring;
    await removeRecurring(stopped.id); // "Stop repeating": its entries stay
    await addRepeatingFlow(flow('2026-10-01', { amount: 1000, note: 'salary' })); // added again with the right amount
    expect(useStore.getState().recurring.map((r) => r.id)).toEqual([stopped.id]); // SQLite gave it the stopped rule's id

    await toastWith('2 repeating entries added')!.action!.run(); // removes the November and December now there twice
    expect(useStore.getState().cashflows.map((f) => `${f.date} ${f.amount}`)).toEqual([
      '2026-10-01 900',
      '2026-10-01 1000',
      '2026-11-01 900',
      '2026-12-01 900',
    ]);
  });

  it('keeps an entry of the rule that was moved to a day the rule adds later', async () => {
    at('2026-11-07');
    await addRepeatingFlow(flow('2026-10-01', { note: 'salary' })); // 1 November is added
    const november = useStore.getState().cashflows.find((f) => f.date === '2026-11-01')!;

    at('2026-12-01');
    // The November salary came a month late: moved to today (it keeps its rule) before the check adds December's.
    await editCashFlow(november.id, flow('2026-12-01', { note: 'paid late' }));
    expect(await runRecurring()).toBe(1);
    await toastWith('1 repeating entry added')!.action!.run();
    expect(useStore.getState().cashflows.map((f) => `${f.date} ${f.note}`)).toEqual(['2026-10-01 salary', '2026-12-01 paid late']);
  });
});

describe('the rate a repeating entry is added at', () => {
  it('is today’s sell rate, the one the budget pace set the bill aside at, so the pace does not jump on its day', async () => {
    // sp-today: an exchange pays 150 pounds for a dollar and sells one for 155.
    useStore.setState({ quotes: { 'syp:USD': makeQuote('syp:USD', 150, 'SYP', 'sp-today.com', { bid: 150, ask: 155 }) } });
    at('2026-11-25'); // rent in dollars and internet in pounds, both "Repeat every month on this day"
    await addRepeatingFlow(flow('2026-11-25', { kind: 'expense', category: 'housing', amount: 300, note: 'rent' }));
    await addRepeatingFlow(flow('2026-11-25', { kind: 'expense', category: 'bills', amount: 46_500, currency: 'SYP', usdRate: 155, note: 'internet' }));
    const pounds: Budget = { limit: 1_000_000, currency: 'SYP', portfolioId: null };
    const dollars: Budget = { limit: 1000, currency: 'USD', portfolioId: null };

    // On 7 December the budget pace sets both bills aside, as the budget card computes it.
    at('2026-12-07');
    const st = useStore.getState();
    const m = buildMarket(st.quotes, st.settings);
    expect(upcomingRepeating(st.recurring, '2026-12-07', pounds, m)).toBeCloseTo(93_000, 6); // $300 × 155 + 46,500
    expect(upcomingRepeating(st.recurring, '2026-12-07', dollars, m)).toBeCloseTo(600, 9); // $300 + 46,500 ÷ 155

    // On the 25th the app adds them at that day's sell rate (pounds per dollar), not the buy rate.
    at('2026-12-25');
    expect(await runRecurring()).toBe(2);
    const flows = useStore.getState().cashflows;
    expect(flows.filter((f) => f.date === '2026-12-25').map((f) => [f.note, f.currency, f.usdRate, f.sypRate])).toEqual([
      ['rent', 'USD', 1, 155],
      ['internet', 'SYP', 155, 155],
    ]);
    // So the budget counts each bill at just what was set aside for it.
    expect(budgetStatus(flows, '2026-12', pounds, m.sypBuy)!.spent).toBeCloseTo(93_000, 6);
    expect(budgetStatus(flows, '2026-12', dollars, m.sypBuy)!.spent).toBeCloseTo(600, 9);
  });
});
