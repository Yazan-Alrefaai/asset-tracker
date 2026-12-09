// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Quote } from '../lib/model';
import { DEFAULT_SETTINGS, type Settings } from '../lib/settings';
import { asset, tx } from '../lib/test-fixtures';
import { useStore } from '../state/store';

vi.mock('../state/actions', () => ({ saveSettings: vi.fn() }));
vi.mock('../state/widgets', () => ({ openWidget: vi.fn() }));
vi.mock('../state/prices', () => ({ refreshPrices: vi.fn() }));
vi.mock('../state/lock', () => ({ lockNow: vi.fn() }));

const { ZakatPage } = await import('./ZakatPage');
const { saveSettings } = await import('../state/actions');

beforeEach(() => vi.mocked(saveSettings).mockClear());
afterEach(cleanup);

const quote = (key: string, price: number): Quote => ({
  key,
  price,
  bid: null,
  ask: null,
  currency: 'USD',
  source: 'test',
  asOf: null,
  fetchedAt: '2026-12-06T09:00:00Z',
  extra: null,
});

/** $20,000 in cash, with the given debts, and world metal prices (so the nisab is known) unless others are given. */
function setup(settings: Partial<Settings>, metals = [quote('metal:XAU', 3600), quote('metal:XAG', 43)]) {
  const dollars = asset({ id: 1, type: 'cash', symbol: 'USD', name: 'Dollars', portfolioId: 1 });
  useStore.setState({
    settings: { ...DEFAULT_SETTINGS, language: 'en', zakatBasis: 'silver', ...settings },
    portfolios: [{ id: 1, name: '', kind: 'personal', sortOrder: 0 }],
    assets: [dollars],
    txs: [tx(dollars, { quantity: 20_000, price: 1 })],
    quotes: Object.fromEntries(metals.map((q) => [q.key, q])),
    privacy: false,
  });
  render(<ZakatPage />);
}

describe('zakat page: debts', () => {
  it('says it is waiting for the debts’ exchange rate instead of counting zakat on the whole wealth', () => {
    // The pound rate has not been loaded yet, so 3,000,000 SYP of debts cannot be put in dollars.
    setup({ zakatDebts: 3_000_000, zakatDebtsCurrency: 'SYP' });
    expect(screen.getByText('Waiting for the SYP exchange rate to subtract your debts.')).toBeTruthy();
    expect(screen.queryByText('Zakat due')).toBeNull();
    // Not known is not "none": $20,000 may well owe zakat once the debts are taken off.
    expect(screen.getByText('Zakat not worked out yet')).toBeTruthy();
    expect(screen.queryByText('No zakat due')).toBeNull();
  });

  it('counts zakat after the debts once the rate is in', () => {
    // 300,000 SYP at 150 = $2,000 of debts: $18,000 is left, above the silver nisab.
    setup({ zakatDebts: 300_000, zakatDebtsCurrency: 'SYP', sypSource: 'manual', sypManualBuy: 150, sypManualSell: 150 });
    expect(screen.getByText('Zakat due')).toBeTruthy();
    expect(screen.getByText('$450.00')).toBeTruthy(); // 2.5% of $18,000
    expect(screen.queryByText('Waiting for the SYP exchange rate to subtract your debts.')).toBeNull();
  });

  it('does not say no zakat is due while the gold and silver prices are still loading', () => {
    setup({}, []);
    expect(screen.getByText('Waiting for gold and silver prices to calculate the nisab.')).toBeTruthy();
    expect(screen.getByText('Zakat not worked out yet')).toBeTruthy();
    expect(screen.queryByText('No zakat due')).toBeNull();
  });

  it('still says no zakat is due when the wealth is below the nisab', () => {
    // $20,000 of debts leave nothing to count.
    setup({ zakatDebts: 20_000, zakatDebtsCurrency: 'USD' });
    expect(screen.getByText('No zakat due')).toBeTruthy();
    expect(screen.getByText('Your zakatable wealth is below the nisab.')).toBeTruthy();
  });
});

describe('zakat page: typing the debts', () => {
  const box = () => screen.getByLabelText('Debts you must pay now') as HTMLInputElement;
  /** Types into the debts box and leaves it (it saves when you leave it). */
  const type = (text: string) => {
    fireEvent.change(box(), { target: { value: text } });
    fireEvent.blur(box());
  };

  it('saves a number it can read', () => {
    setup({});
    type('1,234,567');
    expect(saveSettings).toHaveBeenCalledWith({ zakatDebts: 1_234_567 });
    expect(screen.queryByText('Enter a number')).toBeNull();
  });

  it('saves no debts for an empty box', () => {
    setup({ zakatDebts: 30_000, zakatDebtsCurrency: 'USD' });
    type('');
    expect(saveSettings).toHaveBeenCalledWith({ zakatDebts: 0 });
  });

  it.each(['12,34,567', '1.234,56', '1,234,5', '1.500.000', 'abc'])('says %j is not a number and keeps the debts saved before', (text) => {
    setup({ zakatDebts: 30_000, zakatDebtsCurrency: 'USD' });
    expect(screen.getByText('No zakat due')).toBeTruthy();
    type(text);
    // It used to save 0 debts with no message, and zakat on the whole $20,000 became due.
    expect(saveSettings).not.toHaveBeenCalled();
    expect(screen.getByText('Enter a number')).toBeTruthy();
    expect(box().value).toBe(text);
    expect(box().getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('No zakat due')).toBeTruthy();
  });

  it('refuses debts below 0 instead of saving them as 0', () => {
    setup({ zakatDebts: 30_000, zakatDebtsCurrency: 'USD' });
    type('-5000');
    expect(saveSettings).not.toHaveBeenCalled();
    expect(screen.getByText('Must be 0 or more')).toBeTruthy();
  });

  it('clears the message as soon as the box is changed', () => {
    setup({});
    type('12,34,567');
    expect(screen.getByText('Enter a number')).toBeTruthy();
    fireEvent.change(box(), { target: { value: '1,234,567' } });
    expect(screen.queryByText('Enter a number')).toBeNull();
    expect(box().getAttribute('aria-invalid')).not.toBe('true');
  });

  it('says it in Arabic too', () => {
    setup({ language: 'ar' });
    fireEvent.change(screen.getByLabelText('ديون مستحقة عليك الآن'), { target: { value: '12,34,567' } });
    fireEvent.blur(screen.getByLabelText('ديون مستحقة عليك الآن'));
    expect(screen.getByText('أدخل رقماً')).toBeTruthy();
  });
});
