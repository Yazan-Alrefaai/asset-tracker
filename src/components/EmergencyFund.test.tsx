// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Asset, CashFlow, Tx } from '../lib/model';
import { DEFAULT_SETTINGS, type Settings } from '../lib/settings';
import { asset, flow, tx } from '../lib/test-fixtures';
import { useStore } from '../state/store';

const actions = vi.hoisted(() => ({ saveSettings: vi.fn() }));
vi.mock('../state/actions', () => ({ saveSettings: actions.saveSettings }));

const { EmergencyCard } = await import('./EmergencyFund');

// 1 USD = 150 SYP both ways, so the numbers stay round.
const RATE: Partial<Settings> = { sypSource: 'manual', sypManualBuy: 150, sypManualSell: 150 };

function setup({
  cash = 4000,
  flows = [flow({ kind: 'expense', date: '2026-11-03', amount: 1000 })],
  settings = {},
  extraAssets = [],
  extraTxs = [],
  filter = 'all',
}: {
  cash?: number;
  flows?: CashFlow[];
  settings?: Partial<Settings>;
  extraAssets?: Asset[];
  extraTxs?: Tx[];
  filter?: number | 'all';
} = {}) {
  const dollars = asset({ id: 1, type: 'cash', symbol: 'USD', name: 'Dollars', portfolioId: 1 });
  useStore.setState({
    settings: { ...DEFAULT_SETTINGS, language: 'en', mainCurrency: 'USD', ...RATE, ...settings },
    portfolios: [{ id: 1, name: '', kind: 'personal', sortOrder: 0 }],
    portfolioFilter: filter,
    assets: [dollars, ...extraAssets],
    txs: cash > 0 ? [tx(dollars, { quantity: cash, price: 1 }), ...extraTxs] : extraTxs,
    cashflows: flows,
    quotes: {},
    privacy: false,
  });
  return render(<EmergencyCard />);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 6, 12));
  actions.saveSettings.mockReset().mockImplementation(async (patch: Partial<Settings>) =>
    useStore.setState((s) => ({ settings: { ...s.settings, ...patch } })),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const bar = () => screen.getByRole('progressbar', { name: 'Emergency fund' });

describe('emergency fund card', () => {
  it('says how many months the cash covers, against a 6-month goal', () => {
    setup();
    expect(screen.getByRole('heading', { name: 'Emergency fund' })).toBeTruthy();
    expect(screen.getByText('4.0 months')).toBeTruthy();
    expect(screen.getByText('of spending, covered by your cash')).toBeTruthy();
    expect(bar().getAttribute('aria-valuenow')).toBe('67');
    expect(bar().getAttribute('aria-valuetext')).toBe('4.0 of 6 months');
    expect(screen.getByText(/^\$2,000(\.00)? more to reach 6 months\.$/)).toBeTruthy();
    expect(screen.getByText(/Spending: \$1,000(\.00)? a month/)).toBeTruthy();
    expect(screen.getByText(/^· from Nov 26$/)).toBeTruthy();
    expect(screen.getByText(/not financial advice/)).toBeTruthy();
  });

  it('warns below 3 months, with an icon and words, not colour alone', () => {
    setup({ cash: 2500 });
    const line = screen.getByText(/Less than 3 months: build this up/);
    expect(line.textContent).toMatch(/^\$3,500(\.00)? more to reach 6 months\. Less than 3 months/);
    expect(line.parentElement!.querySelector('svg')).toBeTruthy();
  });

  it('says when the goal is reached', () => {
    setup({ cash: 7000 });
    expect(screen.getByText('7.0 months')).toBeTruthy();
    expect(screen.getByText('You have reached your 6-month goal.')).toBeTruthy();
    expect(bar().getAttribute('aria-valuenow')).toBe('100');
  });

  it('waits for a full month of expenses and asks to add cash', () => {
    setup({ cash: 0, flows: [flow({ kind: 'expense', date: '2026-12-02', amount: 50 })] });
    expect(screen.getByText('Needs one full month of expenses, or your own monthly amount.')).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByText(/No cash recorded yet/)).toBeTruthy();
  });

  it('hides the months in privacy mode', () => {
    setup();
    act(() => useStore.setState({ privacy: true }));
    expect(screen.getByText('••• months')).toBeTruthy();
    expect(bar().getAttribute('aria-valuetext')).toBeNull();
  });

  it('counts only the cash of the portfolio shown', () => {
    const business = asset({ id: 2, type: 'cash', symbol: 'USD', portfolioId: 2 });
    setup({
      filter: 1,
      extraAssets: [business],
      extraTxs: [tx(business, { quantity: 50_000, price: 1 })],
      flows: [flow({ kind: 'expense', date: '2026-11-03', amount: 1000, portfolioId: 1 }), flow({ kind: 'expense', date: '2026-11-03', amount: 9000, portfolioId: 2 })],
    });
    expect(screen.getByText('4.0 months')).toBeTruthy();
  });

  it('shows amounts in Syrian pounds when they are the main currency', () => {
    setup({ settings: { mainCurrency: 'SYP' } });
    expect(screen.getByText(/^Cash: .*600,000/)).toBeTruthy();
    expect(screen.getByText(/300,000.* more to reach 6 months\.$/)).toBeTruthy();
  });

  it('reads in Arabic', () => {
    setup({ settings: { language: 'ar' } });
    expect(screen.getByRole('heading', { name: 'صندوق الطوارئ' })).toBeTruthy();
    expect(screen.getByText('4.0 أشهر')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'صندوق الطوارئ' }).getAttribute('aria-valuetext')).toBe('4.0 من 6 أشهر');
  });
});

describe('emergency fund goal form', () => {
  it('saves a 12-month goal with an own monthly amount', async () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Set goal' }));
    fireEvent.click(screen.getByRole('radio', { name: '12 months' }));
    fireEvent.click(screen.getByRole('radio', { name: 'My own amount' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    expect(screen.getByText('Required')).toBeTruthy();
    expect(actions.saveSettings).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Spending per month'), { target: { value: '500' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    expect(actions.saveSettings).toHaveBeenCalledWith({ emergencyMonths: 12, emergencyMonthly: 500, emergencyCurrency: 'USD' });
    // $4,000 against $500 a month is 8 of 12 months.
    expect(screen.getByText('8.0 months')).toBeTruthy();
    expect(screen.getByText('· your own amount')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit goal' })).toBeTruthy();
  });

  it('goes back to the average of the expenses', async () => {
    setup({ settings: { emergencyMonthly: 500 } });
    fireEvent.click(screen.getByRole('button', { name: 'Edit goal' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Average of my expenses' }));
    expect(screen.queryByLabelText('Spending per month')).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    expect(actions.saveSettings).toHaveBeenCalledWith({ emergencyMonths: 6, emergencyMonthly: null, emergencyCurrency: 'USD' });
    expect(screen.getByText('4.0 months')).toBeTruthy();
  });

  it('refuses zero', async () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Set goal' }));
    fireEvent.click(screen.getByRole('radio', { name: 'My own amount' }));
    fireEvent.change(screen.getByLabelText('Spending per month'), { target: { value: '0' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    expect(actions.saveSettings).not.toHaveBeenCalled();
  });
});
