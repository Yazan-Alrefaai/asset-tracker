import { describe, expect, it } from 'vitest';
import { ar } from '../i18n/ar';
import { en } from '../i18n/en';
import { cashflowsCsv } from './backup';
import { isBuiltInCategory } from './cashflow';
import { parseCsv } from './csv';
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

  it('reads only income or expense as the kind, not names of built-in object properties', () => {
    const plan = planFlowImport('date,kind,amount,currency\n2026-11-01,constructor,5,USD\n2026-11-01,__proto__,5,USD\n2026-11-01,toString,5,USD\n', ctx());
    expect(plan.problems).toEqual([
      { row: 2, reason: 'kind' },
      { row: 3, reason: 'kind' },
      { row: 4, reason: 'kind' },
    ]);
    expect(plan.add).toEqual([]);
  });
});

describe('the same entry in two portfolios', () => {
  // The same bill paid from both portfolios on the same day.
  const bill = { kind: 'expense', date: '2026-11-01', amount: 25, currency: 'USD', category: 'bills', note: 'Internet' } as const;
  const business = flow({ ...bill, id: 4, portfolioId: 2 });
  const personal = flow({ ...bill, id: 5, portfolioId: 1 });

  it('is matched only in its own portfolio, so a re-import brings back the one that was deleted', () => {
    // The business entry was deleted, then the earlier export is imported again.
    const plan = planFlowImport(exportIn(en, [business, personal]), ctx([personal]));
    expect(plan.duplicates).toBe(1);
    expect(plan.add.map((f) => f.portfolioId)).toEqual([2]);
  });

  it('is matched in any portfolio when the file does not name one the app has', () => {
    const noColumn = 'date,kind,category,amount,currency,note\n2026-11-01,expense,bills,25,USD,Internet\n';
    const oldName = 'date,portfolio,kind,category,amount,currency,note\n2026-11-01,Old shop,expense,bills,25,USD,Internet\n';
    for (const csv of [noColumn, oldName]) expect(planFlowImport(csv, ctx([business]))).toMatchObject({ add: [], duplicates: 1 });
  });

  it('is matched in any portfolio when two portfolios go by the name in the file', () => {
    // A third portfolio the user named "Personal", next to the unnamed personal one.
    const twoPersonal: ImportContext = { ...ctx([personal]), portfolios: [...ctx().portfolios, { id: 3, names: ['Personal', 'Personal', 'Personal'] }] };
    expect(planFlowImport(exportIn(en, [personal]), twoPersonal)).toMatchObject({ add: [], duplicates: 1 });
  });
});

describe('numbers saved by a spreadsheet in another language', () => {
  /** What a one-entry file would save: its amount and USD rate, or the problems the preview lists. */
  function outcome(csv: string) {
    const plan = planFlowImport(csv, ctx());
    return plan.problems.length ? plan.problems.map((p) => p.reason) : plan.add.map((f) => ({ amount: f.amount, usdRate: f.usdRate }))[0];
  }

  it.each([
    ['German or Turkish: dots group thousands, the comma is the decimal mark', 'date;kind;amount;currency;usd_rate\n2026-11-01;expense;1.234,56;TRY;34,2\n', 1234.56, 34.2],
    ['";" between cells: 25.000 next to a 34,2 rate is twenty-five thousand', 'date;kind;amount;currency;usd_rate\n2026-11-01;expense;25.000;TRY;34,2\n', 25000, 34.2],
    ['French: 1 500,50 grouped with a no-break space', 'date;kind;amount;currency;usd_rate\n2026-11-01;expense;1\u00a0500,50;EUR;0,92\n', 1500.5, 0.92],
    ['French: a narrow no-break space', 'date;kind;amount;currency;usd_rate\n2026-11-01;expense;1\u202f500,5;EUR;0,92\n', 1500.5, 0.92],
    ['a plain space between thousands', 'date;kind;amount;currency;usd_rate\n2026-11-01;expense;1 500,5;EUR;0,92\n', 1500.5, 0.92],
    ['"," between cells, with quoted decimal commas', 'date,kind,amount,currency,usd_rate\n2026-11-01,expense,"12,5",EUR,"0,92"\n', 12.5, 0.92],
    ['English: commas group thousands', 'date,kind,amount,currency,usd_rate\n2026-11-01,expense,"1,234.56",EUR,0.92\n', 1234.56, 0.92],
    ['Arabic regional settings: ";" between cells, yet 25,000 next to a 153.5 rate is twenty-five thousand', 'date;kind;amount;currency;usd_rate\n2026-11-01;expense;25,000;SYP;153.5\n', 25000, 153.5],
    ['Swiss: apostrophes group thousands', "date,kind,amount,currency,usd_rate\n2026-11-01,expense,1'234.50,CHF,0.88\n", 1234.5, 0.88],
    ['Arabic digits with the Arabic decimal and thousands marks', 'date,kind,amount,currency,usd_rate\n2026-11-01,expense,١٬٢٣٤٫٥,EUR,٠٫٩٢\n', 1234.5, 0.92],
    ['plain numbers', 'date,kind,amount,currency,usd_rate\n2026-11-01,expense,25000,SYP,153\n', 25000, 153],
  ])('%s', (_label, csv, amount, usdRate) => {
    expect(outcome(csv)).toEqual({ amount, usdRate });
  });

  it('decides the decimal mark once for the whole file, from any number that shows it', () => {
    // "0,92" can only be a decimal comma, so the dots in 25.000 and 1.500 group thousands.
    const plan = planFlowImport('date;kind;amount;currency;usd_rate\n2026-11-01;expense;25.000;EUR;0,92\n2026-11-02;expense;1.500;EUR;1\n', ctx());
    expect(plan.problems).toEqual([]);
    expect(plan.add.map((f) => f.amount)).toEqual([25000, 1500]);
  });

  it('lists a number that can be read two ways instead of guessing, when nothing in the file says which', () => {
    const plan = planFlowImport('date;kind;amount;currency\n2026-11-01;expense;25.000;USD\n2026-11-02;expense;1,500;USD\n2026-11-03;expense;7;USD\n', ctx());
    expect(plan.problems).toEqual([
      { row: 2, reason: 'unclear' },
      { row: 3, reason: 'unclear' },
    ]);
    expect(plan.add.map((f) => f.amount)).toEqual([7]);
  });

  it('reads such a number one way once it is written as the hint says', () => {
    expect(outcome('date;kind;amount;currency\n2026-11-01;expense;1500;USD\n')).toEqual({ amount: 1500, usdRate: 1 });
    expect(outcome('date;kind;amount;currency\n2026-11-01;expense;1.5000;USD\n')).toEqual({ amount: 1.5, usdRate: 1 });
    expect(outcome('date;kind;amount;currency\n2026-11-01;expense;1,5000;USD\n')).toEqual({ amount: 1.5, usdRate: 1 });
    expect(en.importFlows.reasons.unclear).toContain('1.5000');
    expect(ar.importFlows.reasons.unclear).toContain('1.5000');
  });

  it('lists an unclear SYP rate too, rather than saving a rate 1000 times off', () => {
    expect(outcome('date,kind,amount,currency,usd_rate,syp_rate\n2026-11-01,expense,5,USD,1,"15,300"\n')).toEqual(['unclear']);
  });

  it('reads its own export of a currency with three decimals (Jordanian dinar) exactly', () => {
    const falafel = flow({ id: 7, kind: 'expense', category: 'food', amount: 1.125, currency: 'JOD', usdRate: 0.709, sypRate: null, date: '2026-11-05', note: 'falafel' });
    const plan = planFlowImport(exportIn(en, [falafel]), ctx());
    expect(plan.problems).toEqual([]);
    expect(plan.add[0]).toMatchObject({ amount: 1.125, usdRate: 0.709 });
  });

  // No number in these files shows the decimal mark: 81.301 and 3.127 could group thousands, and the USD and
  // SYP values come out whole (26 and 4134; 10 and 1530).
  const dinars = [
    flow({ id: 8, kind: 'expense', category: 'other', amount: 81.301, currency: 'TND', usdRate: 3.127, sypRate: 159, date: '2026-11-01', note: '' }),
    flow({ id: 9, kind: 'expense', category: 'other', amount: 54.125, currency: 'LYD', usdRate: 5.412, sypRate: 153, date: '2026-11-02', note: '' }),
  ];

  it.each(dinars.map((f) => [f.currency, f]))('reads its own export of a three-decimal currency worth more than a dollar (%s) exactly', (_currency, f) => {
    const plan = planFlowImport(exportIn(en, [f]), ctx());
    expect(plan.problems).toEqual([]);
    expect(plan.add[0]).toMatchObject({ amount: f.amount, usdRate: f.usdRate, sypRate: f.sypRate });
  });

  it('still lists such a number when the file may come from a spreadsheet with decimal commas', () => {
    const [header, row] = exportIn(en, [dinars[0]]).replace(/^﻿/, '').split('\r\n');
    const files = {
      '";" between cells': `${header.replace(/,/g, ';')}\n${row.replace(/,/g, ';')}\n`,
      'columns of its own': 'date,kind,amount,currency,usd_rate\n2026-11-01,expense,81.301,TND,3.127\n',
      'a number written with a comma': `${header}\n${row.replace(/,4134,/, ',"4,134",')}\n`,
      'a number the app would write without its zeros': `${header}\n${row.replace(/,159,/, ',159.000,')}\n`,
    };
    for (const [label, csv] of Object.entries(files)) {
      expect(planFlowImport(csv, ctx()).problems, label).toEqual([{ row: 2, reason: 'unclear' }]);
    }
  });
});

describe('text a spreadsheet would run as a formula', () => {
  /** One column's cells as a spreadsheet reads them (quotes removed). */
  function column(csv: string, name: string): string[] {
    const [header, ...rows] = parseCsv(csv).rows;
    return rows.map((r) => r[header.indexOf(name)]);
  }

  it('is exported as text, and comes back exactly when the file is imported again', () => {
    const notes = ['+963 944 123 456', '-10% discount', '=HYPERLINK("http://x","Open")', '@SUM(1)', '\tindented', "'=already text", 'plain'];
    const entries = notes.map((note, i) => flow({ id: i + 1, date: `2026-11-0${i + 1}`, category: i === 0 ? '=1+1' : 'other', note }));
    const csv = exportIn(en, entries);

    for (const cell of [...column(csv, 'note'), ...column(csv, 'category')]) expect(cell).not.toMatch(/^[=+\-@\t\r]/);
    expect(column(csv, 'category')[0]).toBe("'=1+1");
    // Nothing is added a second time, and into an empty app the text comes back as it was.
    expect(planFlowImport(csv, ctx(entries))).toMatchObject({ add: [], duplicates: entries.length, problems: [] });
    expect(planFlowImport(csv, ctx()).add.map((f) => f.note)).toEqual(notes);
    expect(planFlowImport(csv, ctx()).add[0].category).toBe('=1+1');
  });

  it('in a portfolio name, still finds that portfolio on import', () => {
    const family: Portfolio = { id: 7, name: '+Family', kind: 'other', sortOrder: 0 };
    const csv = cashflowsCsv({ portfolios: [family], cashflows: [flow({ id: 1, portfolioId: 7 })] }, (p) => p.name);
    expect(column(csv, 'portfolio')).toEqual(["'+Family"]);
    const plan = planFlowImport(csv, { existing: [], portfolios: [{ id: 7, names: ['+Family'] }], categoryLabels: () => [], fallbackPortfolioId: 1 });
    expect(plan).toMatchObject({ unknownPortfolios: [], add: [{ portfolioId: 7 }] });
  });
});

function sortByDate(list: CashFlow[]): CashFlow[] {
  return [...list].sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1));
}
