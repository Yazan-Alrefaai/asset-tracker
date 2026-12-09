/** Repeating income & expenses: adds entries when their day comes, and rule actions. */
import { MESSAGES } from '../i18n';
import { buildMarket, unitsPerUsdNow } from '../lib/calc/market';
import { todayLocal } from '../lib/dates';
import { getDb, type Statement } from '../lib/db';
import * as repo from '../lib/db/repo';
import type { NewCashFlow } from '../lib/model';
import { dueDates, occurrenceBefore } from '../lib/recurring';
import { serial } from '../lib/serial';
import { checkBudget } from './budget';
import { toastUndo, useStore } from './store';
import { announceChange } from './sync';

async function reloadFlows(): Promise<void> {
  const db = await getDb();
  const flows = await db.select('SELECT * FROM cashflows ORDER BY date, id');
  const rules = await db.select('SELECT * FROM recurring ORDER BY id');
  useStore.setState({ cashflows: flows.map(repo.toCashFlow), recurring: rules.map(repo.toRecurring) });
  announceChange();
}

/**
 * Adds every entry that is due (one per month per rule, catching up missed months) in one transaction.
 * Uses the current market rate; waits for prices when a rule's currency has no rate yet.
 * The "N repeating entries added" message has an Undo that removes exactly those entries.
 */
export const runRecurring = serial(async (): Promise<number> => {
  const st = useStore.getState();
  const rules = st.recurring.filter((r) => r.active);
  if (!rules.length) return 0;
  const today = todayLocal();
  const m = buildMarket(st.quotes, st.settings);
  const statements: Statement[] = [];
  const addedNow = new Set<string>();
  let added = 0;
  let expenses = false;
  for (const r of rules) {
    const dates = dueDates(r, today);
    if (!dates.length) continue;
    const usdRate = r.currency === 'USD' ? 1 : unitsPerUsdNow(m, r.currency);
    if (!usdRate) continue;
    for (const date of dates) {
      addedNow.add(`${r.id}:${date}`);
      statements.push(
        repo.cashFlowInsert({
          portfolioId: r.portfolioId,
          kind: r.kind,
          date,
          amount: r.amount,
          currency: r.currency,
          category: r.category,
          usdRate,
          sypRate: m.sypSell,
          note: r.note,
          recurringId: r.id,
        }),
      );
    }
    statements.push(repo.recurringLastDate(r.id, dates[dates.length - 1]));
    added += dates.length;
    expenses ||= r.kind === 'expense';
  }
  if (!statements.length) return 0;
  const db = await getDb();
  const [{ maxId }] = await db.select<{ maxId: number }>('SELECT COALESCE(MAX(id), 0) AS maxId FROM cashflows');
  await db.batch(statements);
  await reloadFlows();
  // New rows get ids above the newest one now, so the id tells the rows this batch added from older entries with
  // the same rule and date: a stopped rule's entries keep its id (and SQLite gives that id to the next rule), and
  // an entry moved to another day keeps its rule. Undo must leave those alone.
  const rows = useStore.getState().cashflows.filter((f) => f.id > maxId && addedNow.has(`${f.recurringId}:${f.date}`));
  const t = MESSAGES[st.settings.language];
  toastUndo(
    t.recurring.added(added),
    t.common.undo,
    async () => {
      // The rules keep their new last date. Put back, it would make the next check (after every price update)
      // add the same entries again, so Undo skips those days and each rule carries on from the next one.
      await db.batch(rows.map(repo.cashFlowDeleteIfSame));
      await reloadFlows();
      if (expenses) void checkBudget();
    },
    t.common.undoFailed,
  );
  if (expenses) void checkBudget();
  return added;
});

/** Saves the entry and a rule that repeats it every month on the same day. */
export async function addRepeatingFlow(f: NewCashFlow): Promise<void> {
  const db = await getDb();
  const day = Number(f.date.slice(8, 10));
  const ruleId = await repo.insertRecurring(db, {
    portfolioId: f.portfolioId,
    kind: f.kind,
    amount: f.amount,
    currency: f.currency,
    category: f.category,
    note: f.note,
    day,
    startDate: f.date,
    lastDate: f.date,
    active: true,
  });
  await repo.insertCashFlow(db, { ...f, recurringId: ruleId });
  await reloadFlows();
  // A start date in an earlier month adds the months since then right away.
  await runRecurring();
  if (f.kind === 'expense') void checkBudget();
}

/**
 * Pauses or resumes a rule. Resuming skips the days that passed while it was paused (pausing is how a month
 * without the salary or the bill is left out); a day that falls on the day it is resumed is still added.
 */
export async function toggleRecurring(id: number, active: boolean): Promise<void> {
  const db = await getDb();
  const rule = useStore.getState().recurring.find((r) => r.id === id);
  if (active && rule && !rule.active) await repo.resumeRecurring(db, id, occurrenceBefore(rule.day, todayLocal()));
  else await repo.setRecurringActive(db, id, active);
  await reloadFlows();
  if (active) await runRecurring();
}

export async function removeRecurring(id: number): Promise<void> {
  await repo.deleteRecurring(await getDb(), id);
  await reloadFlows();
}
