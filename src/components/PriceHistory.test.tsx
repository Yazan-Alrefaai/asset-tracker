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

  it('hides a price you set yourself when numbers are hidden: for one house it is the whole value', () => {
    const house = asset({ id: 4, type: 'manual', symbol: '', name: 'House', priceCurrency: 'USD', manualPrice: 120_000 });
    const buy = tx(house, { quantity: 1, price: 90_000, date: '2026-01-01' });
    setup({ a: house, prices: [row(4, '2026-11-20', 100_000, 15_000_000), row(4, '2026-12-05', 120_000, 18_000_000)], txs: [buy] });
    expect(screen.getByText(/^\+\$20,000\.00/)).toBeTruthy();
    act(() => useStore.setState({ privacy: true }));
    expect(document.body.textContent).not.toMatch(/20,000|120,000|100,000/);
    expect(screen.getByText('•••••')).toBeTruthy();
    expect(screen.getByText('(+20.0%)')).toBeTruthy(); // a change in percent is not an amount
    // The same for gold valued at your own price instead of the market's.
    cleanup();
    const ownGold = { ...gold, useManualPrice: true, manualPrice: 104 };
    setup({ a: ownGold, txs: [tx(ownGold, { quantity: 10, price: 90, date: '2026-11-01' })] });
    act(() => useStore.setState({ privacy: true }));
    expect(screen.queryByText(/^\+\$4\.00/)).toBeNull();
  });

  it('keeps a price you set yourself off the chart axis and the tooltip when numbers are hidden', async () => {
    // jsdom has no layout: give the chart a 600x240 box so it draws its axis and its tooltip.
    const box = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const chart = this.classList.contains('recharts-responsive-container') || this.classList.contains('recharts-wrapper');
      const [width, height] = chart ? [600, 240] : [0, 0];
      return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRect;
    });
    try {
      const house = asset({ id: 4, type: 'manual', symbol: '', name: 'House', priceCurrency: 'USD', manualPrice: 120_000 });
      const { container } = setup({ a: house, prices: [row(4, '2026-11-20', 100_000, 15_000_000), row(4, '2026-12-05', 120_000, 18_000_000)] });
      const ticks = () => [...container.querySelectorAll('.recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value')].map((e) => e.textContent ?? '');
      expect(ticks().some((s) => /\d/.test(s))).toBe(true);
      act(() => useStore.setState({ privacy: true }));
      expect(ticks().length).toBeGreaterThan(0);
      expect(ticks().filter((s) => /\d/.test(s))).toEqual([]);
      fireEvent.mouseMove(container.querySelector('.recharts-wrapper')!, { clientX: 550, clientY: 100 }); // the last day
      await act(() => new Promise((r) => setTimeout(r, 40))); // the hover is drawn on the next frame
      const tip = container.querySelector('.recharts-tooltip-wrapper')?.textContent ?? '';
      expect(tip).toContain('Dec 5, 2026');
      expect(tip).not.toContain('120,000');
    } finally {
      box.mockRestore();
    }
  });

  it('reads in Arabic', () => {
    setup({ settings: { language: 'ar' } });
    expect(screen.getByRole('heading', { name: 'سجل السعر' })).toBeTruthy();
    expect(screen.getByText(/محفوظ منذ .* · يومان\./)).toBeTruthy();
  });

  describe('the change is green or red only when its digits say so', () => {
    /** The change as shown: its own text, and whether it is drawn as a rise or a fall. */
    const shown = (el: HTMLElement) => ({
      text: Array.from(el.childNodes)
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent)
        .join(''),
      green: el.className.includes('text-pos'),
      red: el.className.includes('text-neg'),
      arrow: el.querySelector('svg') != null,
    });
    // Up 0.004 dollars (0.4 pounds) a gram: less than the last digit the price is shown with.
    const tiny = [row(1, '2026-11-20', 100, 15_000), row(1, '2026-12-05', 100.004, 15_000.4)];

    it('in dollars: a rise that reads $0.00 is plain', () => {
      setup({ prices: tiny });
      expect(shown(screen.getByText('$0.00'))).toEqual({ text: '$0.00', green: false, red: false, arrow: false }); // was green, up arrow
    });

    it('in pounds: a rise that reads SYP 0 is plain', () => {
      setup({ prices: tiny });
      fireEvent.click(screen.getByRole('radio', { name: 'SYP' }));
      expect(shown(screen.getByText('SYP 0'))).toEqual({ text: 'SYP 0', green: false, red: false, arrow: false }); // was green, up arrow
    });

    it('keeps the colour and arrow of a change that shows', () => {
      setup();
      expect(shown(screen.getByText(/^\+\$4\.00/))).toEqual({ text: '+$4.00', green: true, red: false, arrow: true });
      cleanup();
      setup({ prices: [row(1, '2026-11-20', 100, 15_000), row(1, '2026-12-05', 99.99, 14_998.5)] });
      expect(shown(screen.getByText(/^-\$0\.01/))).toEqual({ text: '-$0.01', green: false, red: true, arrow: true });
    });
  });
});

describe('on a Mac whose WebKit has no Array.prototype.at (Safari 15.0–15.3)', () => {
  it('still shows the change in price', () => {
    const at = Object.getOwnPropertyDescriptor(Array.prototype, 'at')!;
    Reflect.deleteProperty(Array.prototype, 'at');
    try {
      setup();
    } finally {
      // Back before any expect(): the test runner itself needs it.
      Object.defineProperty(Array.prototype, 'at', at);
    }
    expect(screen.getByText(/^\+\$4\.00/)).toBeTruthy();
    expect(screen.getByText(/^since Nov 20, 2026$/)).toBeTruthy();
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
