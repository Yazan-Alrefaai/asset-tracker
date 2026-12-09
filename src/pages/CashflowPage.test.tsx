// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CashFlow, Portfolio, Recurring } from '../lib/model';
import { DEFAULT_SETTINGS, type Settings } from '../lib/settings';
import { flow } from '../lib/test-fixtures';
import { useStore } from '../state/store';

vi.mock('../state/actions', () => ({ saveSettings: vi.fn(), removeCashFlow: vi.fn(), addAsset: vi.fn(), editAsset: vi.fn() }));
vi.mock('../state/recurring', () => ({ removeRecurring: vi.fn(), toggleRecurring: vi.fn(), addRepeatingFlow: vi.fn() }));
vi.mock('../state/files', () => ({ openTextFile: vi.fn(), saveTextFile: vi.fn() }));
vi.mock('../state/widgets', () => ({ openWidget: vi.fn() }));
vi.mock('../state/prices', () => ({ refreshPrices: vi.fn() }));
vi.mock('../state/lock', () => ({ lockNow: vi.fn() }));

const { CashflowPage } = await import('./CashflowPage');

beforeAll(() => {
  // The monthly chart sizes itself with a ResizeObserver, which jsdom does not have.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

// 1 USD = 150 SYP both ways, so the numbers stay round.
const RATE: Partial<Settings> = { sypSource: 'manual', sypManualBuy: 150, sypManualSell: 150 };
const PERSONAL: Portfolio = { id: 1, name: '', kind: 'personal', sortOrder: 0 };

function setup(flows: CashFlow[], settings: Partial<Settings> = {}, rules: Recurring[] = [], portfolios: Portfolio[] = [PERSONAL]) {
  useStore.setState({
    settings: { ...DEFAULT_SETTINGS, language: 'en', mainCurrency: 'USD', ...RATE, ...settings },
    portfolios,
    portfolioFilter: 'all',
    assets: [],
    txs: [],
    cashflows: flows,
    recurring: rules,
    quotes: {},
    privacy: false,
  });
  return render(<CashflowPage />);
}

const period = (value: string, label = 'Period') => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const budget600: Partial<Settings> = { budgetMonthly: 600, budgetCurrency: 'USD' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 7, 12)); // 7 December 2026
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('budget pace', () => {
  const groceries = flow({ kind: 'expense', date: '2026-12-02', amount: 70 });

  it('says what can still be spent each day, and where this pace ends the month', () => {
    setup([groceries], budget600);
    expect(screen.getByText('$70.00 of $600.00')).toBeTruthy();
    // $530 left over 25 days; $70 in 7 days is $310 over the 31 days of December.
    expect(screen.getByText('You can spend $21.20 a day until Dec 31')).toBeTruthy();
    const pace = screen.getByText('At this pace: $310.00 of $600.00 by the end of the month');
    expect(pace.getAttribute('title')).toBe(
      'Repeating entries count once, including those due later this month; everything else is projected from your spending so far.',
    );
    expect(pace.className).not.toContain('text-warn');
    // No repeating expense is due later this month, so nothing is set aside.
    expect(screen.queryByText(/^Repeating expenses due later this month/)).toBeNull();
  });

  it('shows a pace that would go over the budget in the warning colour', () => {
    setup([flow({ kind: 'expense', date: '2026-12-02', amount: 140 })], budget600);
    const pace = screen.getByText('At this pace: $620.00 of $600.00 by the end of the month');
    expect(pace.className).toContain('text-warn');
  });

  it('hides the amounts with the numbers', () => {
    setup([groceries], budget600);
    act(() => useStore.setState({ privacy: true }));
    expect(screen.getByText('You can spend ••••• a day until Dec 31')).toBeTruthy();
    expect(screen.getByText('At this pace: ••••• of ••••• by the end of the month')).toBeTruthy();
    expect(screen.queryByText(/21\.20|310\.00/)).toBeNull();
  });

  it('works in the budget’s currency, in Arabic', () => {
    setup([flow({ kind: 'expense', date: '2026-12-02', amount: 10_500, currency: 'SYP', usdRate: 150, sypRate: 150 })], {
      language: 'ar',
      budgetMonthly: 90_000,
      budgetCurrency: 'SYP',
    });
    // 79,500 left over 25 days; 10,500 in 7 days is 46,500 over the month.
    expect(screen.getByText(/^يمكنك صرف .*3,180.* ل\.س يومياً حتى 31 كانون الأول$/)).toBeTruthy();
    expect(screen.getByText(/^بهذه الوتيرة: .*46,500.* ل\.س من .*90,000.* ل\.س بنهاية الشهر$/)).toBeTruthy();
  });

  it('is not shown once the budget is used up, or for a month that is over', () => {
    setup([flow({ kind: 'expense', date: '2026-12-02', amount: 700 }), flow({ kind: 'expense', date: '2026-11-02', amount: 10 })], budget600);
    expect(screen.getByText('$100.00 over budget')).toBeTruthy();
    expect(screen.queryByText(/^You can spend/)).toBeNull();
    expect(screen.queryByText(/^At this pace/)).toBeNull();
    period('m:2026-11');
    expect(screen.getByText('$10.00 of $600.00')).toBeTruthy();
    expect(screen.queryByText(/^You can spend/)).toBeNull();
  });
});

describe('budget pace with repeating expenses due later this month', () => {
  /** What "Repeat every month on this day" saves for rent entered on 25 November. */
  const rentRule: Recurring = {
    id: 4,
    portfolioId: 1,
    kind: 'expense',
    amount: 300,
    currency: 'USD',
    category: 'housing',
    note: 'Rent',
    day: 25,
    startDate: '2026-11-25',
    lastDate: '2026-11-25',
    active: true,
    createdAt: '',
  };
  const rent = (date: string, amount = 300) => flow({ kind: 'expense', category: 'housing', note: 'Rent', date, amount, recurringId: 4 });
  const groceries = flow({ kind: 'expense', date: '2026-12-02', amount: 70 });
  /** Renders the page on `day` December 2026. */
  const on = (day: number, flows: CashFlow[], rules: Recurring[], settings: Partial<Settings> = budget600) => {
    cleanup();
    vi.setSystemTime(new Date(2026, 11, day, 12));
    setup(flows, settings, rules);
  };

  it('sets aside the rent the rule adds on the 25th, and says so', () => {
    on(7, [rent('2026-11-25'), groceries], [rentRule]);
    expect(screen.getByText(/Next: Dec 25, 2026/)).toBeTruthy();
    // What was spent, and so the 80% and 100% warnings, stays on real entries.
    expect(screen.getByText('$70.00 of $600.00')).toBeTruthy();
    expect(screen.getByText('$530.00 left')).toBeTruthy();
    // ($530 left − $300 rent still to come) ÷ 25 days; the projection is $300 once + $70 ÷ 7 × 31.
    expect(screen.getByText('You can spend $9.20 a day until Dec 31')).toBeTruthy();
    expect(screen.getByText('Repeating expenses due later this month: $300.00')).toBeTruthy();
    const pace = screen.getByText('At this pace: $610.00 of $600.00 by the end of the month');
    expect(pace.className).toContain('text-warn');
    expect(pace.getAttribute('title')).toBe(
      'Repeating entries count once, including those due later this month; everything else is projected from your spending so far.',
    );
  });

  it('is far less on the 9th with $400 of rent still to come', () => {
    // Rent entered for 25 October with "Repeat every month", so November's was added; $135 spent since.
    const rule = { ...rentRule, amount: 400, startDate: '2026-10-25' };
    const spent = [flow({ kind: 'expense', date: '2026-12-02', amount: 90 }), flow({ kind: 'expense', date: '2026-12-06', amount: 45 })];
    on(9, [rent('2026-10-25', 400), rent('2026-11-25', 400), ...spent], [rule]);
    // (600 − 135 − 400) ÷ 23 days; 400 + 135 ÷ 9 × 31.
    expect(screen.getByText('You can spend $2.83 a day until Dec 31')).toBeTruthy();
    expect(screen.getByText('At this pace: $865.00 of $600.00 by the end of the month').className).toContain('text-warn');
  });

  it('does not jump on the 25th, when the rule adds the rent', () => {
    on(24, [rent('2026-11-25'), flow({ kind: 'expense', date: '2026-12-02', amount: 240 })], [rentRule]);
    expect(screen.getByText('At this pace: $610.00 of $600.00 by the end of the month')).toBeTruthy();
    on(25, [rent('2026-11-25'), flow({ kind: 'expense', date: '2026-12-02', amount: 250 }), rent('2026-12-25')], [{ ...rentRule, lastDate: '2026-12-25' }]);
    expect(screen.getByText('At this pace: $610.00 of $600.00 by the end of the month')).toBeTruthy();
    // Added now, so nothing is set aside for it any more.
    expect(screen.queryByText(/^Repeating expenses due later this month/)).toBeNull();
  });

  it('keeps the month within the budget when its advice is followed', () => {
    on(7, [rent('2026-11-25'), groceries], [rentRule]);
    expect(screen.getByText('You can spend $9.20 a day until Dec 31')).toBeTruthy();
    // $9.20 on each day from the 7th to the 24th, then the rule adds the rent on the 25th.
    const daily = Array.from({ length: 18 }, (_, i) => flow({ kind: 'expense', date: `2026-12-${String(7 + i).padStart(2, '0')}`, amount: 9.2 }));
    on(25, [rent('2026-11-25'), groceries, ...daily, rent('2026-12-25')], [{ ...rentRule, lastDate: '2026-12-25' }]);
    expect(screen.getByText('$64.40 left')).toBeTruthy();
  });

  it('hides the amount set aside with the numbers', () => {
    on(7, [rent('2026-11-25'), groceries], [rentRule]);
    act(() => useStore.setState({ privacy: true }));
    expect(screen.getByText('Repeating expenses due later this month: •••••')).toBeTruthy();
    expect(screen.queryByText(/300\.00|9\.20|610\.00/)).toBeNull();
  });

  it('prices a dollar rule in a budget in pounds, in Arabic', () => {
    on(7, [flow({ kind: 'expense', date: '2026-12-02', amount: 10_500, currency: 'SYP', usdRate: 150, sypRate: 150 })], [rentRule], {
      language: 'ar',
      budgetMonthly: 90_000,
      budgetCurrency: 'SYP',
    });
    // $300 at 150 is 45,000 still to come: (79,500 − 45,000) ÷ 25 a day, and 45,000 + 46,500 by the month's end.
    expect(screen.getByText(/^مصاريف متكررة مستحقة لاحقاً هذا الشهر: .*45,000.* ل\.س$/)).toBeTruthy();
    expect(screen.getByText(/^يمكنك صرف .*1,380.* ل\.س يومياً حتى 31 كانون الأول$/)).toBeTruthy();
    const pace = screen.getByText(/^بهذه الوتيرة: .*91,500.* ل\.س من .*90,000.* ل\.س بنهاية الشهر$/);
    expect(pace.className).toContain('text-warn');
    expect(pace.getAttribute('title')).toBe('تُحتسب القيود المتكررة مرة واحدة، ومنها المستحقة لاحقاً هذا الشهر، ويُقدَّر الباقي حسب وتيرة صرفك حتى الآن.');
  });

  it('counts only the budget’s portfolio: another portfolio’s expenses and bills are left out', () => {
    // A budget on the personal portfolio. The business paid $500 this month, and its $1,000 office rent is due on the 20th.
    const office: Recurring = { ...rentRule, id: 5, portfolioId: 2, amount: 1000, note: 'Office', day: 20, startDate: '2026-11-20', lastDate: '2026-11-20' };
    const businessCosts = flow({ kind: 'expense', portfolioId: 2, date: '2026-12-03', amount: 500 });
    setup([rent('2026-11-25'), groceries, businessCosts], { ...budget600, budgetPortfolio: 1 }, [rentRule, office], [
      PERSONAL,
      { id: 2, name: '', kind: 'business', sortOrder: 1 },
    ]);
    expect(screen.getByText('· Personal')).toBeTruthy();
    expect(screen.getByText('$70.00 of $600.00')).toBeTruthy();
    // Only the personal rent is set aside: ($530 left − $300) ÷ 25 days.
    expect(screen.getByText('Repeating expenses due later this month: $300.00')).toBeTruthy();
    expect(screen.getByText('You can spend $9.20 a day until Dec 31')).toBeTruthy();
  });
});

describe('compared with the period before', () => {
  const flows = [
    flow({ kind: 'expense', date: '2026-10-02', amount: 40 }),
    flow({ kind: 'income', date: '2026-11-05', amount: 1000 }),
    flow({ kind: 'expense', date: '2026-11-03', amount: 50 }),
    flow({ kind: 'expense', date: '2026-11-20', amount: 500 }), // after the 7th: not in "the same days"
    flow({ kind: 'income', date: '2026-12-05', amount: 1100 }),
    flow({ kind: 'expense', date: '2026-12-02', amount: 70 }),
  ];

  it('compares this month with the same days of the month before', () => {
    setup(flows);
    expect(screen.getByText('+10.0% vs the same days of November 2026')).toBeTruthy();
    expect(screen.getByText('+40.0% vs the same days of November 2026')).toBeTruthy();
    // Kept $1,030 against $950.
    expect(screen.getByText('+$80.00 vs the same days of November 2026')).toBeTruthy();
  });

  it('compares a month that is over with the whole month before', () => {
    setup(flows);
    period('m:2026-11');
    // $550 spent against $40; October had no income, so there is nothing to compare income with.
    expect(screen.getByText('+1,275.0% vs October 2026')).toBeTruthy();
    expect(screen.getByText('+$490.00 vs October 2026')).toBeTruthy();
    expect(screen.getAllByText(/vs October 2026$/)).toHaveLength(2);
  });

  it('says nothing when the period before has no entries', () => {
    setup(flows);
    period('m:2026-10');
    expect(screen.queryByText(/ vs /)).toBeNull();
    period('all');
    expect(screen.queryByText(/ vs /)).toBeNull();
  });

  it('compares a year with the same days of the year before', () => {
    setup([flow({ kind: 'expense', date: '2025-01-03', amount: 100 }), flow({ kind: 'expense', date: '2025-12-20', amount: 900 }), ...flows]);
    period('y:2026');
    // $660 spent so far this year against $100 by 7 December 2025.
    expect(screen.getByText('+560.0% vs the same days of 2025')).toBeTruthy();
    period('y:2025');
    expect(screen.queryByText(/ vs /)).toBeNull(); // nothing recorded in 2024
  });

  it('masks the change with the numbers', () => {
    setup(flows);
    act(() => useStore.setState({ privacy: true }));
    expect(screen.getAllByText('••• vs the same days of November 2026')).toHaveLength(2);
    expect(screen.getByText('••••• vs the same days of November 2026')).toBeTruthy();
  });

  it('reads in Arabic, with the Syrian month names', () => {
    setup(flows, { language: 'ar' });
    expect(screen.getAllByText(/مقارنةً بالفترة نفسها من تشرين الثاني 2026$/)).toHaveLength(3);
    period('m:2026-11', 'الفترة');
    expect(screen.getAllByText(/مقارنةً بتشرين الأول 2026$/)).toHaveLength(2);
  });
});

describe('a month on average', () => {
  it('counts this year from the month recording started, like all time', () => {
    // A $1,000 salary on the 7th since October: three months, so $1,000 a month either way.
    const salary = ['2026-10-07', '2026-11-07', '2026-12-07'].map((date) => flow({ kind: 'income', category: 'salary', date, amount: 1000 }));
    setup(salary);
    period('all');
    expect(screen.getByText('≈ $1,000.00 a month')).toBeTruthy();
    period('y:2026');
    expect(screen.getByText('≈ $1,000.00 a month')).toBeTruthy();
  });
});
