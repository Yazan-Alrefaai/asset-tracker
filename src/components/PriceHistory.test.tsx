// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeHolding } from '../lib/calc/portfolio';
import type { AssetPrice, Tx } from '../lib/model';
import { DEFAULT_SETTINGS, type Settings } from '../lib/settings';
import { asset, market, tx } from '../lib/test-fixtures';
import { useStore } from '../state/store';
import { PriceHistoryCard } from './PriceHistory';

beforeAll(() => {
  // The chart measures its box; jsdom has no layout, so give it a do-nothing observer.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

const gold = asset({ id: 1, type: 'gold', symbol: 'XAU', name: 'Gold 21K', unit: 'g', unitGrams: 1, purity: 0.875 });
const dollars = asset({ id: 2, type: 'cash', symbol: 'USD', name: 'Dollars' });
const pounds = asset({ id: 3, type: 'cash', symbol: 'SYP', name: 'Pounds' });

const row = (assetId: number, date: string, usd: number | null, syp: number | null): AssetPrice => ({ assetId, date, usd, syp });

function setup({
  a = gold,
  prices = [row(1, '2026-11-20', 100, 15_000), row(1, '2026-12-05', 104, 15_600)],
  txs = [] as Tx[],
  settings = {} as Partial<Settings>,
} = {}) {
  useStore.setState({
    settings: { ...DEFAULT_SETTINGS, language: 'en', mainCurrency: 'USD', ...settings },
    assetPrices: prices,
    privacy: false,
  });
  return render(<PriceHistoryCard asset={a} holding={computeHolding(a, txs, market())} unit="gram" />);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 6, 12));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('price history card', () => {
  it('shows the change over the last month and how long prices have been saved', () => {
    setup();
    expect(screen.getByRole('heading', { name: 'Price history' })).toBeTruthy();
    expect(screen.getByText('Price per gram')).toBeTruthy();
    expect(screen.getByText(/^\+\$4\.00/)).toBeTruthy();
    expect(screen.getByText('(+4.00%)')).toBeTruthy();
    expect(screen.getByText(/^since Nov 20, 2026$/)).toBeTruthy();
    expect(screen.getByText(/Saved since Nov 20, 2026 · 2 days\./)).toBeTruthy();
    expect(screen.getByRole('radio', { name: '1M' })).toBeTruthy();
  });

  it('switches between dollars and pounds', () => {
    setup();
    fireEvent.click(screen.getByRole('radio', { name: 'SYP' }));
    expect(screen.getByText(/^\+SYP\s?600|^\+600/)).toBeTruthy();
  });

  it('starts in pounds when they are the main currency', () => {
    setup({ settings: { mainCurrency: 'SYP' } });
    expect(screen.getByRole('radio', { name: 'SYP' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(/600/)).toBeTruthy();
  });

  it('says how the history starts before there are two days', () => {
    setup({ prices: [] });
    expect(screen.getByText('A price is saved once a day while the app is open. The line starts on the second day.')).toBeTruthy();
    expect(screen.queryByRole('radio', { name: '1M' })).toBeNull();
    cleanup();
    setup({ prices: [row(1, '2026-12-06', 104, 15_600)] });
    expect(screen.getByText('First price saved on Dec 6, 2026. The line starts on the second day.')).toBeTruthy();
    expect(screen.getByText(/Saved since Dec 6, 2026 · 1 day\./)).toBeTruthy();
  });

  it('only counts the days in the range for the change', () => {
    setup({
      prices: [row(1, '2026-08-01', 80, 12_000), row(1, '2026-11-01', 102, 15_200), row(1, '2026-11-20', 100, 15_000), row(1, '2026-12-05', 104, 15_600)],
    });
    // 1M: from the last day saved on or before Nov 6 (a month ago).
    expect(screen.getByText(/^since Nov 1, 2026$/)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'All' }));
    expect(screen.getByText(/^since Aug 1, 2026$/)).toBeTruthy();
    expect(screen.getByText(/^since Aug 1, 2026$/).previousElementSibling!.textContent).toBe('+$24.00(+30.0%)');
  });

  it('draws the dollar rate for US dollars, with no currency switch', () => {
    setup({ a: dollars, prices: [row(2, '2026-11-20', 1, 150), row(2, '2026-12-05', 1, 152.5)] });
    expect(screen.getByRole('heading', { name: 'Dollar rate' })).toBeTruthy();
    expect(screen.getByText('Syrian pounds for 1 US dollar')).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'USD' })).toBeNull();
    expect(screen.getByText('(+1.67%)')).toBeTruthy();
  });

  it('has no card for Syrian pounds', () => {
    const { container } = setup({ a: pounds, prices: [row(3, '2026-11-20', 1 / 150, 1)] });
    expect(container.textContent).toBe('');
  });

  it('keeps showing market prices when numbers are hidden', () => {
    const buy = tx(gold, { quantity: 10, price: 90, date: '2026-11-01' });
    setup({ txs: [buy] });
    act(() => useStore.setState({ privacy: true }));
    expect(screen.getByText(/^\+\$4\.00/)).toBeTruthy();
  });

  it('reads in Arabic', () => {
    setup({ settings: { language: 'ar' } });
    expect(screen.getByRole('heading', { name: 'سجل السعر' })).toBeTruthy();
    expect(screen.getByText(/محفوظ منذ .* · يومان\./)).toBeTruthy();
  });
});

describe('Arabic day counts', () => {
  it('follow Arabic number agreement', async () => {
    const { ar } = await import('../i18n/ar');
    const n = (d: number) => ar.priceHistory.since('x', d).split(' · ')[1];
    expect([1, 2, 3, 10, 11, 99, 100, 101, 103, 111].map(n)).toEqual([
      'يوم واحد',
      'يومان',
      '3 أيام',
      '10 أيام',
      '11 يوماً',
      '99 يوماً',
      '100 يوم',
      '101 يوم',
      '103 أيام',
      '111 يوماً',
    ]);
  });
});
