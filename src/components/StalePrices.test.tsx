// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../lib/settings';
import { type GroupStatus, type PriceGroup, useStore } from '../state/store';

const engine = vi.hoisted(() => ({ refreshPrices: vi.fn() }));
vi.mock('../state/prices', () => ({ refreshPrices: engine.refreshPrices }));

const { StalePrices } = await import('./StalePrices');

const NOW = Date.parse('2026-12-03T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW - h * 3600_000).toISOString();
const quote = (key: string, h: number) => ({ key, price: 1, currency: 'USD', source: 'x', bid: null, ask: null, asOf: null, fetchedAt: hoursAgo(h), extra: null });
const good: GroupStatus = { running: false, lastAttempt: NOW - 60_000, lastOk: hoursAgo(5), lastError: null, failures: 0 };
// Failing since the saved prices were fetched: every good sp-today run saves the dollar rate, so its
// last good run cannot be newer than the 30-hour-old dollar below.
const bad: GroupStatus = { ...good, lastOk: hoursAgo(30), lastError: 'HTTP 503', failures: 2 };
const gold = { id: 1, portfolioId: 1, type: 'gold', name: 'Gold', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 0.875, form: '', priceCurrency: null, manualPrice: null, useManualPrice: false, location: '', notes: '', archived: false, createdAt: '' } as const;

function setup(status: Partial<Record<PriceGroup, GroupStatus>>, language: 'en' | 'ar' = 'en') {
  useStore.setState({
    ready: true,
    settings: { ...DEFAULT_SETTINGS, language },
    assets: [gold],
    quotes: { 'metal:XAU': quote('metal:XAU', 5), 'syp:USD': quote('syp:USD', 30), 'crypto:bitcoin': quote('crypto:bitcoin', 30) },
    status: { metals: good, syp: good, crypto: good, stocks: good, fx: good, ...status },
  });
  render(<StalePrices />);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(NOW);
  engine.refreshPrices.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('out-of-date prices banner', () => {
  it('says nothing while the sources answer', () => {
    setup({});
    expect(screen.queryByText('Prices may be out of date')).toBeNull();
  });

  it('names the failing sources the values use, with the oldest update, and retries only those', () => {
    setup({ metals: bad, syp: bad, crypto: bad });
    expect(screen.getByText('Prices may be out of date')).toBeTruthy();
    // Crypto is failing and old too, but no asset uses it.
    expect(screen.getByText(/^Syrian market and Gold & silver: the price sources are not answering, last update yesterday\./)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(engine.refreshPrices).toHaveBeenCalledWith(['syp', 'metals']);
  });

  it('turns the button into a spinner while it retries, and goes away once the source answers', () => {
    setup({ metals: bad });
    act(() => useStore.setState((s) => ({ status: { ...s.status, metals: { ...bad, running: true } } })));
    expect((screen.getByRole('button', { name: 'Try again' }) as HTMLButtonElement).disabled).toBe(true);
    act(() =>
      useStore.setState((s) => ({
        quotes: { ...s.quotes, 'metal:XAU': quote('metal:XAU', 0) },
        status: { ...s.status, metals: { ...good, lastOk: hoursAgo(0) } },
      })),
    );
    expect(screen.queryByText('Prices may be out of date')).toBeNull();
  });

  it('appears by itself once an outage has lasted long enough', () => {
    useStore.setState({ ready: true, settings: { ...DEFAULT_SETTINGS, language: 'en' }, assets: [gold] });
    useStore.setState({ quotes: { 'metal:XAU': quote('metal:XAU', 2.9) }, status: { metals: bad, syp: good, crypto: good, stocks: good, fx: good } });
    render(<StalePrices />);
    expect(screen.queryByText('Prices may be out of date')).toBeNull();
    act(() => vi.advanceTimersByTime(10 * 60_000));
    expect(screen.getByText('Prices may be out of date')).toBeTruthy();
  });

  it('says nothing about world prices while gold is valued at the Syrian market price', () => {
    useStore.setState({
      ready: true,
      settings: { ...DEFAULT_SETTINGS, language: 'en' }, // gold valued at the Syrian market price by default
      assets: [gold],
      quotes: { 'metal:XAU': quote('metal:XAU', 4), 'syp:USD': quote('syp:USD', 0.1), 'sygold:21K': quote('sygold:21K', 0.1) },
      status: { metals: bad, syp: good, crypto: good, stocks: good, fx: good },
    });
    render(<StalePrices />);
    expect(screen.queryByText('Prices may be out of date')).toBeNull();

    // Valued at the world price, the same outage is worth saying.
    act(() => useStore.setState((s) => ({ settings: { ...s.settings, metalPricing: 'global' } })));
    expect(screen.getByText(/^Gold & silver: the price sources are not answering, last update 4 hours ago\./)).toBeTruthy();
  });

  it('names a held stock that keeps failing, even while another stock answers', () => {
    const stock = (id: number, symbol: string) => ({ ...gold, id, type: 'stock', name: symbol, symbol, unit: 'share', unitGrams: null, purity: null }) as const;
    useStore.setState({
      ready: true,
      settings: { ...DEFAULT_SETTINGS, language: 'en' },
      assets: [stock(2, 'AAPL'), stock(3, 'XYZ')],
      quotes: { 'syp:USD': quote('syp:USD', 0.1), 'stock:SPY': quote('stock:SPY', 0), 'stock:AAPL': quote('stock:AAPL', 0), 'stock:XYZ': quote('stock:XYZ', 10) },
      status: { metals: good, syp: good, crypto: good, stocks: bad, fx: good },
    });
    render(<StalePrices />);
    expect(screen.getByText(/^Stocks & ETFs: the price sources are not answering, last update 10 hours ago\./)).toBeTruthy();
  });

  it('speaks Arabic', () => {
    setup({ syp: bad }, 'ar');
    expect(screen.getByText('قد تكون الأسعار قديمة')).toBeTruthy();
    expect(screen.getByText(/^السوق السورية: مصادر الأسعار لا تستجيب/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'إعادة المحاولة' })).toBeTruthy();
  });
});
