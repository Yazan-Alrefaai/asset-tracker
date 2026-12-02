import { describe, expect, it } from 'vitest';
import { ar } from '../i18n/ar';
import { en } from '../i18n/en';
import { cashflowsCsv } from './backup';
import { isBuiltInCategory } from './cashflow';
import { NotAFlowFile, planFlowImport, type ImportContext } from './flowImport';
import type { CashFlow, FlowKind, Portfolio } from './model';
import { flow } from './test-fixtures';

const portfolios: Portfolio[] = [
  { id: 1, name: '', kind: 'personal', sortOrder: 0 },
  { id: 2, name: 'Shop', kind: 'business', sortOrder: 1 },
];
const display = (p: Portfolio, t: typeof en) => p.name || t.defaultPortfolioNames[p.kind];
const label = (kind: FlowKind, key: string, t: typeof en) =>
  !isBuiltInCategory(kind, key) ? key : kind === 'income' ? t.cashflow.incomeCategories[key as 'salary'] : t.cashflow.expenseCategories[key as 'food'];

function ctx(existing: CashFlow[] = []): ImportContext {
  return {
    existing,
    portfolios: portfolios.map((p) => ({ id: p.id, names: [p.name, display(p, en), display(p, ar)] })),
    categoryLabels: (kind, key) => [label(kind, key, en), label(kind, key, ar)],
    fallbackPortfolioId: 1,
  };
}

const entries: CashFlow[] = [
  flow({ id: 1, kind: 'income', category: 'salary', amount: 900, currency: 'USD', usdRate: 1, sypRate: 153, date: '2026-11-25', note: 'November' }),
  flow({ id: 2, kind: 'expense', category: 'أمبيرات', amount: 25_000, currency: 'SYP', usdRate: 153.5, sypRate: 153.5, date: '2026-11-03', note: 'مولدة, "تشرين"\nالحارة', portfolioId: 2 }),
  flow({ id: 3, kind: 'expense', category: 'food', amount: 12.5, currency: 'EUR', usdRate: 0.92, sypRate: null, date: '2026-11-04', note: '' }),
];

function exportIn(t: typeof en, list = entries): string {
  return cashflowsCsv({ portfolios, cashflows: list }, (p) => display(p, t), (f) => label(f.kind, f.category, t));
}

const strip = (list: { [k: string]: unknown }[]) => list.map(({ id: _i, createdAt: _c, recurringId: _r, ...rest }) => rest);

describe('importing an income & expenses export', () => {
  it('gives back the same entries (English export)', () => {
    const plan = planFlowImport(exportIn(en), ctx());
    expect(plan.problems).toEqual([]);
    expect(plan.duplicates).toBe(0);
    expect(plan.unknownPortfolios).toEqual([]);
    expect(strip(plan.add as never)).toEqual(strip(sortByDate(entries) as never));
  });

  it('gives back the same entries from an Arabic export', () => {
    const plan = planFlowImport(exportIn(ar), ctx());
    expect(plan.problems).toEqual([]);
    expect(strip(plan.add as never)).toEqual(strip(sortByDate(entries) as never));
  });

  it('skips what is already in the app, counting copies', () => {
    expect(planFlowImport(exportIn(en), ctx(entries))).toMatchObject({ add: [], duplicates: 3 });
    // Two identical lunches in the file, one already in the app: one is added.
    const lunch = flow({ id: 9, kind: 'expense', category: 'food', amount: 5, date: '2026-11-10', note: 'lunch' });
    const plan = planFlowImport(exportIn(en, [lunch, { ...lunch, id: 10 }]), ctx([lunch]));
    expect(plan.duplicates).toBe(1);
    expect(plan.add).toHaveLength(1);
  });

  it('lists rows it cannot read, by spreadsheet row number', () => {
    const csv = [
      'date,kind,category,amount,currency,usd_rate,note',
      '03/04/2026,expense,food,5,USD,1,ambiguous date',
      '2026-02-30,expense,food,5,USD,1,no such day',
      '2026-11-01,gift,food,5,USD,1,',
      '2026-11-01,expense,food,abc,USD,1,',
      '2026-11-01,expense,food,-5,USD,1,',
      '2026-11-01,expense,food,5,dollars,1,',
      '2026-11-01,expense,food,5,EUR,,',
      '2026-11-01,مصروف,طعام ومصروف البيت,5,USD,,ok in Arabic',
    ].join('\n');
    const plan = planFlowImport(csv, ctx());
    expect(plan.problems).toEqual([
      { row: 2, reason: 'date' },
      { row: 3, reason: 'date' },
      { row: 4, reason: 'kind' },
      { row: 5, reason: 'amount' },
      { row: 6, reason: 'amount' },
      { row: 7, reason: 'currency' },
      { row: 8, reason: 'rate' },
    ]);
    expect(plan.add).toMatchObject([{ kind: 'expense', category: 'food', amount: 5, usdRate: 1, note: 'ok in Arabic' }]);
  });

  it('reads ";"-separated files with decimal commas', () => {
    const plan = planFlowImport('date;kind;category;amount;currency;usd_rate\n2026-11-01;expense;food;12,5;EUR;0,92\n', ctx());
    expect(plan.add[0]).toMatchObject({ amount: 12.5, usdRate: 0.92 });
  });

  it('puts entries from unknown portfolios in one place the user picks', () => {
    const plan = planFlowImport('date,portfolio,kind,amount,currency\n2026-11-01,Old shop,expense,5,USD\n2026-11-02,Shop,expense,6,USD\n2026-11-03,Old shop,expense,7,USD\n', ctx());
    expect(plan.unknownPortfolios).toEqual(['Old shop']);
    expect(plan.unknownRows).toEqual([0, 2]);
    expect(plan.add.map((f) => f.portfolioId)).toEqual([1, 2, 1]);
  });

  it('keeps an unknown category as the user’s own, and an empty one as "other"', () => {
    const plan = planFlowImport('date,kind,category,amount,currency\n2026-11-01,expense,Generator,5,USD\n2026-11-01,income,,5,USD\n', ctx());
    expect(plan.add.map((f) => f.category)).toEqual(['Generator', 'other']);
  });

  it('refuses files that are not an income & expenses export', () => {
    expect(() => planFlowImport('date,portfolio,asset,quantity\n2026-11-01,x,y,1\n', ctx())).toThrow(NotAFlowFile);
    expect(() => planFlowImport('', ctx())).toThrow(NotAFlowFile);
  });
});

function sortByDate(list: CashFlow[]): CashFlow[] {
  return [...list].sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1));
}
