// @vitest-environment jsdom
// How tiny prices and float noise show on screen: profit/loss colours (also on the asset page), chart ticks
// and the suggested alert line.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Settings } from '../lib/settings';
import { asset, tx } from '../lib/test-fixtures';
import { AssetPage } from '../pages/AssetPage';
import { useStore } from '../state/store';
import { AlertForm } from './AlertForm';
import { HistoryChart } from './HistoryChart';
import { Pnl } from './Money';

beforeAll(() => {
  // The chart measures its box; jsdom has no layout, so give it a do-nothing observer and a 600×240 box.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  const measure = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (!this.classList.contains('recharts-responsive-container')) return measure.call(this);
    return { x: 0, y: 0, top: 0, left: 0, right: 600, bottom: 240, width: 600, height: 240, toJSON: () => ({}) } as DOMRect;
  });
});

function setup(settings: Partial<Settings> = {}, privacy = false) {
  useStore.setState({ settings: { ...DEFAULT_SETTINGS, language: 'en', mainCurrency: 'USD', ...settings }, privacy });
}

afterEach(cleanup);

describe('profit and loss', () => {
  /** The first line of a Pnl: arrow, signed amount and percentage. */
  const mainLine = (c: HTMLElement) => c.firstElementChild!.firstElementChild as HTMLElement;

  it('shows float noise as a plain zero, with no sign, arrow or colour', () => {
    setup();
    // 250 dollars bought at 131.30 pounds: the cost comes back as 250 give or take 3e-14.
    const { container } = render(<Pnl usd={2.8e-14} syp={0} pctUsd={1.1e-16} pctSyp={0} />);
    expect(mainLine(container).textContent).toBe('$0.00(0.00%)');
    expect(mainLine(container).className).toContain('text-ink-2');
    expect(container.querySelector('svg')).toBeNull();
  });

  it('treats a gain under a billionth of the cost as noise, however big the amounts', () => {
    setup({ mainCurrency: 'SYP' });
    // 1,000 BTC bought at the live price: about 2e-6 pounds of rounding on a cost of 9 billion pounds.
    const { container } = render(<Pnl usd={0} syp={1.9e-6} pctUsd={0} pctSyp={2.1e-16} />);
    expect(mainLine(container).textContent).toBe('SYP 0(0.00%)');
    expect(mainLine(container).className).toContain('text-ink-2');
    expect(container.querySelector('svg')).toBeNull();
  });

  it('colours real gains and losses, down to a fraction of a cent', () => {
    setup();
    const { container, rerender } = render(<Pnl usd={0.0000625} syp={null} pctUsd={0.05} pctSyp={null} />);
    expect(mainLine(container).textContent).toBe('+$0.0000625(+5.00%)');
    expect(mainLine(container).className).toContain('text-pos');
    expect(container.querySelector('svg')).not.toBeNull();
    rerender(<Pnl usd={-12.4} syp={null} pctUsd={-0.031} pctSyp={null} />);
    expect(mainLine(container).textContent).toBe('-$12.40(-3.10%)');
    expect(mainLine(container).className).toContain('text-neg');
  });

  it('keeps a wrapped percentage at the end edge of an end-aligned table column', () => {
    setup();
    const { container, rerender } = render(<Pnl usd={213_029.62} syp={null} pctUsd={0.266} pctSyp={null} size="sm" align="end" />);
    expect(mainLine(container).className).toContain('justify-end');
    rerender(<Pnl usd={213_029.62} syp={null} pctUsd={0.266} pctSyp={null} size="sm" />);
    expect(mainLine(container).className).not.toContain('justify-end'); // tiles and cards start at the start edge
  });
});

describe('asset page', () => {
  /** 250 dollars bought at 131.30 pounds each, valued at `rate` pounds today. */
  function dollarsAt(rate: number, settings: Partial<Settings> = {}) {
    const usd = asset({ id: 7, type: 'cash', symbol: 'USD', name: 'Dollars' });
    useStore.setState({
      portfolios: [{ id: 1, name: '', kind: 'personal', sortOrder: 0 }],
      assets: [usd],
      txs: [tx(usd, { quantity: 250, price: 131.3, currency: 'SYP', usdRate: 131.3, sypRate: 131.3 })],
      quotes: {},
      assetPrices: [],
    });
    setup({ sypSource: 'manual', sypManualBuy: rate, sypManualSell: rate, ...settings });
    render(<AssetPage id={7} />);
    return screen.getByText(/vs your average cost/).querySelector('.tnum') as HTMLElement;
  }

  it('shows no gain against the average cost when the price has not moved', () => {
    const amount = dollarsAt(131.3);
    expect(amount.textContent).toBe('$0.00');
    expect(amount.className).toContain('text-ink-2');
  });

  it('colours the line by the amount it shows, here a loss in pounds', () => {
    const amount = dollarsAt(125, { mainCurrency: 'SYP' });
    expect(amount.textContent).toBe('-SYP 6.30');
    expect(amount.className).toContain('text-neg');
  });

  /** 3,000,000 dollars bought with pounds at 160.2 and sold back in 10 lots at the same rate: the "Profit from sales" tile. */
  function profitFromSales(settings: Partial<Settings>) {
    const usd = asset({ id: 7, type: 'cash', symbol: 'USD', name: 'Dollars' });
    const same = { price: 160.2, currency: 'SYP', usdRate: 160.2, sypRate: 160.2 };
    const txs = [tx(usd, { quantity: 3_000_000, date: '2026-01-10', ...same })];
    for (let i = 0; i < 10; i++) txs.push(tx(usd, { kind: 'sell', quantity: 300_000, date: `2026-02-${10 + i}`, ...same }));
    useStore.setState({ portfolios: [{ id: 1, name: '', kind: 'personal', sortOrder: 0 }], assets: [usd], txs, quotes: {}, assetPrices: [] });
    setup({ sypSource: 'manual', sypManualBuy: 160.2, sypManualSell: 160.2, ...settings });
    render(<AssetPage id={7} />);
    const label = screen.getAllByText('Profit from sales').find((n) => n.tagName === 'P')!;
    const pnl = label.parentElement!.querySelector('.tnum')!.parentElement!;
    return { main: pnl.firstElementChild as HTMLElement, second: pnl.children[1] as HTMLElement | undefined };
  }

  it('shows no profit after selling millions back at the price paid, in pounds', () => {
    const { main } = profitFromSales({ mainCurrency: 'SYP' });
    expect(main.textContent).toBe('SYP 0'); // was "+SYP 0.000000119"
    expect(main.className).toContain('text-ink-2'); // was green
    expect(main.querySelector('svg')).toBeNull(); // was an up arrow
  });

  it('shows no profit in the pound line under dollars either', () => {
    const { main, second } = profitFromSales({ mainCurrency: 'USD' });
    expect(main.textContent).toBe('$0.00');
    expect(second?.textContent ?? '').not.toMatch(/[1-9]/); // was "+SYP 0.000000119"
  });
});

// Drawing a whole recharts chart in jsdom takes a second or more on a busy machine (the first one most).
describe('history chart axis', { timeout: 20_000 }, () => {
  const series = (values: number[]) => values.map((value, i) => ({ date: `2026-12-0${i + 1}`, value }));
  const yLabels = (c: HTMLElement) => [...c.querySelectorAll('.recharts-yAxis-tick-labels text')].map((n) => n.textContent);

  it('gives every tick of the performance chart its own label on a narrow range', () => {
    setup();
    // 2 BTC over four days: $120,000 → $120,600 → $120,300 → $120,900 (+0.75%).
    const { container } = render(<HistoryChart points={series([120_000, 120_600, 120_300, 120_900])} currency="USD" />);
    expect(yLabels(container)).toEqual(['120K', '120.25K', '120.5K', '120.75K', '121K']);
  });

  it('hides the labels of your own amounts when numbers are hidden, but not market prices', () => {
    setup({}, true);
    const own = render(<HistoryChart points={series([1013, 1043])} currency="USD" />);
    const labels = yLabels(own.container);
    expect(labels.length).toBeGreaterThan(1);
    expect(labels.every((s) => s === '•••')).toBe(true);
    own.unmount();
    const prices = render(<HistoryChart points={series([101.3, 102.1])} currency="USD" open />);
    expect(yLabels(prices.container)).toEqual(['101.2', '101.4', '101.6', '101.8', '102', '102.2']);
  });

  it('labels sub-cent prices with their digits instead of zeros', () => {
    setup();
    const { container } = render(<HistoryChart points={series([0.0000115, 0.0000128, 0.000013])} currency="USD" open />);
    expect(yLabels(container)).toEqual(['0.0000115', '0.000012', '0.0000125', '0.000013']);
  });

  it('leaves room for the longest label, so its first digits are never cut off', () => {
    // A label ends at its x, so x must be at least the label's width. Measured in the app font at 11px:
    // "0.0000125" is 55.8px wide and "120.25 ألف" 54.6px; the axis used to end its labels at 52px.
    const tickX = (c: HTMLElement) => [...c.querySelectorAll('.recharts-yAxis-tick-labels text')].map((n) => Number(n.getAttribute('x')));
    setup();
    const shib = render(<HistoryChart points={series([0.0000115, 0.0000128, 0.000013])} currency="USD" open />);
    for (const x of tickX(shib.container)) expect(x).toBeGreaterThanOrEqual(55.8);
    shib.unmount();
    setup({ language: 'ar' });
    const perf = render(<HistoryChart points={series([120_000, 120_600, 120_300, 120_900])} currency="USD" />);
    expect(yLabels(perf.container)).toContain('120.25 ألف');
    for (const x of tickX(perf.container)) expect(x).toBeGreaterThanOrEqual(54.6);
  });
});

describe('suggested alert line', () => {
  it('starts a SHIB alert just above today’s price, not at 0 or at the price itself', () => {
    setup();
    const shib = asset({ type: 'crypto', symbol: 'shiba-inu', name: 'Shiba Inu' });
    useStore.setState({
      assets: [shib],
      txs: [],
      quotes: {
        'crypto:shiba-inu': { key: 'crypto:shiba-inu', price: 0.00002, bid: null, ask: null, currency: 'USD', source: 'test', asOf: null, fetchedAt: '2026-12-07T10:00:00Z', extra: null },
      },
    });
    render(<AlertForm onClose={() => {}} defaultTarget="crypto:shiba-inu" />);
    expect(screen.getByText('Now: $0.0000200')).toBeTruthy();
    expect((screen.getByLabelText(/^Price/) as HTMLInputElement).value).toBe('0.0000204');
    expect(screen.queryByText(/already true/)).toBeNull();
  });

  it('writes a line under a millionth out in full, so the field can read it back', () => {
    setup();
    // Any coin can be added by its CoinGecko id, so a price can be far below SHIB's.
    const tiny = asset({ type: 'crypto', symbol: 'tiny-coin', name: 'Tiny coin' });
    useStore.setState({
      assets: [tiny],
      txs: [],
      quotes: {
        'crypto:tiny-coin': { key: 'crypto:tiny-coin', price: 2e-7, bid: null, ask: null, currency: 'USD', source: 'test', asOf: null, fetchedAt: '2026-12-07T10:00:00Z', extra: null },
      },
    });
    const form = render(<AlertForm onClose={() => {}} defaultTarget="crypto:tiny-coin" />);
    const field = () => (screen.getByLabelText(/^Price/) as HTMLInputElement).value;
    // Not "2.04e-7", which the field cannot read back.
    expect(field()).toBe('0.000000204');
    fireEvent.click(screen.getByRole('radio', { name: 'Below' }));
    expect(field()).toBe('0.000000196');
    expect(screen.queryByText(/already true/)).toBeNull();
    form.unmount();
    // An alert saved at an even smaller line keeps its digits when it is edited.
    const saved = { id: 1, target: 'crypto:tiny-coin', condition: 'below', value: 1.53e-9, repeat: false, active: true, state: 'armed', note: '', lastTriggeredAt: null, lastValue: null, createdAt: '2026-12-07T10:00:00Z' } as const;
    render(<AlertForm onClose={() => {}} alert={saved} />);
    expect(field()).toBe('0.00000000153');
  });
});
