/** Repeating income & expenses: adds entries when their day comes, and rule actions. */
import { MESSAGES } from '../i18n';
import { buildMarket, unitsPerUsdNow } from '../lib/calc/market';
import { todayLocal } from '../lib/dates';
import { getDb, type Statement } from '../lib/db';
import * as repo from '../lib/db/repo';
import type { NewCashFlow } from '../lib/model';
import { dueDates } from '../lib/recurring';
import { serial } from '../lib/serial';
import { checkBudget } from './budget';
import { toast, useStore } from './store';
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
 */
export const runRecurring = serial(async (): Promise<number> => {
  const st = useStore.getState();
  const rules = st.recurring.filter((r) => r.active);
  if (!rules.length) return 0;
  const today = todayLocal();
  const m = buildMarket(st.quotes, st.settings);
  const statements: Statement[] = [];
  let added = 0;
  let expenses = false;
  for (const r of rules) {
    const dates = dueDates(r, today);
    if (!dates.length) continue;
    const usdRate = r.currency === 'USD' ? 1 : unitsPerUsdNow(m, r.currency);
    if (!usdRate) continue;
    for (const date of dates) {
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
  await (await getDb()).batch(statements);
  await reloadFlows();
  toast(MESSAGES[st.settings.language].recurring.added(added));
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

export async function toggleRecurring(id: number, active: boolean): Promise<void> {
  await repo.setRecurringActive(await getDb(), id, active);
  await reloadFlows();
  if (active) await runRecurring();
}

export async function removeRecurring(id: number): Promise<void> {
  await repo.deleteRecurring(await getDb(), id);
  await reloadFlows();
}
