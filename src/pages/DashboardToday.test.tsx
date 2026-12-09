// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildMarket } from '../lib/calc/market';
import { computeHolding, summarize } from '../lib/calc/portfolio';
import type { Asset, CashFlow, Quote, Snapshot, Tx } from '../lib/model';
import { DEFAULT_SETTINGS, type Settings } from '../lib/settings';
import { asset, flow, tx } from '../lib/test-fixtures';
import { useStore } from '../state/store';

vi.mock('../state/actions', () => ({ saveSettings: vi.fn(), addAsset: vi.fn(), editAsset: vi.fn() }));
vi.mock('../state/widgets', () => ({ openWidget: vi.fn() }));
vi.mock('../state/prices', () => ({ refreshPrices: vi.fn() }));
vi.mock('../state/lock', () => ({ lockNow: vi.fn() }));

const { Dashboard } = await import('./Dashboard');

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 6, 12)); // today = 2026-12-06
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// 1 USD = 150 SYP both ways, so the numbers stay round.
const RATE: Partial<Settings> = { sypSource: 'manual', sypManualBuy: 150, sypManualSell: 150 };

function setup(assets: Asset[], txs: Tx[], snapshots: Snapshot[], main: 'USD' | 'SYP', over: Partial<Settings> = RATE, quotes: Record<string, Quote> = {}) {
  useStore.setState({
    settings: { ...DEFAULT_SETTINGS, language: 'en', mainCurrency: main, ...over },
    portfolios: [{ id: 1, name: '', kind: 'personal', sortOrder: 0 }],
    portfolioFilter: 'all',
    assets,
    txs,
    snapshots,
    cashflows: [],
    quotes,
    privacy: false,
  });
  render(<Dashboard />);
  return screen.getByText('Today').parentElement!;
}

describe('dashboard: today’s change', () => {
  // A custom asset worth $2. Bought 10 at $1 (rate 150); sold 5 at $2 with the optional SYP rate left empty.
  const watch = asset({ id: 1, type: 'manual', name: 'Watch', manualPrice: 2, priceCurrency: 'USD' });
  const txs = [
    tx(watch, { kind: 'buy', date: '2026-01-10', quantity: 10, price: 1, sypRate: 150 }),
    tx(watch, { kind: 'sell', date: '2026-06-01', quantity: 5, price: 2, sypRate: null }),
  ];
  // Yesterday's snapshot as recordSnapshots saved it, with today's prices (nothing moved since).
  const yesterday: Snapshot = {
    date: '2026-12-05',
    portfolioId: 0,
    valueUsd: 10,
    costUsd: 5,
    valueSyp: 1500,
    costSyp: 750,
    realizedUsd: 5,
    realizedSyp: null,
  };

  it('shows no change in SYP when prices did not move, even if a sell has no SYP rate', () => {
    const line = setup([watch], txs, [yesterday], 'SYP');
    // Every amount and percent on the line is zero, and nothing is coloured as a gain or a loss.
    expect(line.textContent).toContain('SYP 0');
    expect(line.textContent).not.toMatch(/[1-9]/);
    expect(line.querySelector('.text-neg, .text-pos')).toBeNull();
  });

  it('shows no change in USD either', () => {
    const line = setup([watch], txs, [yesterday], 'USD');
    expect(line.textContent).toContain('$0.00');
    expect(line.textContent).not.toMatch(/[1-9]/);
  });
});

describe('dashboard: today’s change on the day a held buy has no SYP rate', () => {
  // A custom asset worth $2: 10 bought at $1 when the dollar was 100 pounds (SYP cost 1,000).
  const watch = asset({ id: 1, type: 'manual', name: 'Watch', manualPrice: 2, priceCurrency: 'USD' });
  // Today: a $5 custom asset bought at $5 with the optional SYP rate left empty.
  const ring = asset({ id: 2, type: 'manual', name: 'Ring', manualPrice: 5, priceCurrency: 'USD' });
  const txs = [
    tx(watch, { kind: 'buy', date: '2026-01-10', quantity: 10, price: 1, sypRate: 100 }),
    tx(ring, { kind: 'buy', date: '2026-12-06', quantity: 1, price: 5, sypRate: null }),
  ];
  // Yesterday's snapshot as recordSnapshots saved it (only the watch then), same prices as today.
  const yesterday: Snapshot = { date: '2026-12-05', portfolioId: 0, valueUsd: 20, costUsd: 10, valueSyp: 3000, costSyp: 1000, realizedUsd: 0, realizedSyp: 0 };

  it('starts from a real SYP cost yesterday and none today', () => {
    const m = buildMarket({}, { ...DEFAULT_SETTINGS, ...RATE });
    const before = summarize([computeHolding(watch, txs.slice(0, 1), m)]);
    expect([before.valueUsd, before.costUsd, before.valueSyp, before.costSyp]).toEqual([20, 10, 3000, 1000]);
    const now = summarize([computeHolding(watch, txs, m), computeHolding(ring, txs, m)]);
    expect([now.valueUsd, now.costUsd, now.valueSyp, now.costSyp]).toEqual([25, 15, 3750, null]);
  });

  it('shows the dollar change instead of a made-up SYP gain or loss (pounds main)', () => {
    const line = setup([watch, ring], txs, [yesterday], 'SYP');
    expect(line.textContent).toBe('Today$0.00(0.00%)'); // was "Today-SYP 500.00(-16.7%)$0.00", in red
    expect(line.querySelector('.text-neg, .text-pos')).toBeNull();
  });

  it('shows no SYP figure next to the dollar change (dollars main)', () => {
    const line = setup([watch, ring], txs, [yesterday], 'USD');
    expect(line.textContent).toBe('Today$0.00(0.00%)'); // was "Today$0.00(0.00%)-SYP 500.00"
  });

  it('nor the other way round, the day after the rate was filled in', () => {
    // Yesterday's snapshot was saved while the ring had no SYP rate; now it has one (SYP cost 1,000 + 750).
    const filled = [txs[0], { ...txs[1], date: '2026-12-05', sypRate: 150 }];
    const before: Snapshot = { ...yesterday, valueUsd: 25, costUsd: 15, valueSyp: 3750, costSyp: null };
    const line = setup([watch, ring], filled, [before], 'SYP');
    expect(line.textContent).not.toMatch(/[1-9]/); // was "+SYP 500.00 (+13.3%)"
    expect(line.querySelector('.text-neg, .text-pos')).toBeNull();
  });

  it('nor on the day a sale is saved without an SYP rate', () => {
    const sold = [txs[0], tx(watch, { kind: 'sell', date: '2026-12-06', quantity: 5, price: 2, sypRate: null })];
    const line = setup([watch], sold, [yesterday], 'SYP');
    expect(line.textContent).not.toMatch(/[1-9]/); // was "-SYP 250.00 (-8.33%)"
    expect(line.querySelector('.text-neg, .text-pos')).toBeNull();
  });

  it('at real prices: 21K gold bought in pounds, then bitcoin without an SYP rate today', () => {
    const q = (key: string, price: number, bid: number | null = null, ask: number | null = null, currency = 'USD'): Quote => ({
      key,
      price,
      bid,
      ask,
      currency,
      source: 'test',
      asOf: null,
      fetchedAt: '2026-12-06T09:00:00Z',
      extra: null,
    });
    const quotes: Record<string, Quote> = {
      'syp:USD': q('syp:USD', 153, 153, 153.5, 'SYP'),
      'sygold:21K': q('sygold:21K', 15_550, 15_550, 15_850, 'SYP'),
      'crypto:bitcoin': q('crypto:bitcoin', 60_000),
    };
    const gold = asset({ id: 11, type: 'gold', name: 'Gold 21K', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 0.875 });
    const btc = asset({ id: 12, type: 'crypto', name: 'Bitcoin', symbol: 'bitcoin' });
    const list = [
      // 100 g for SYP 1,300,000 when the dollar was 100.
      tx(gold, { date: '2026-01-10', quantity: 100, price: 13_000, currency: 'SYP', usdRate: 100, sypRate: 100 }),
      // $60 of bitcoin today, the SYP rate left empty.
      tx(btc, { date: '2026-12-06', quantity: 0.001, price: 60_000, sypRate: null }),
    ];
    const g = summarize([computeHolding(gold, list.slice(0, 1), buildMarket(quotes, { ...DEFAULT_SETTINGS }))]);
    expect(g.costSyp).toBe(1_300_000);
    const saved: Snapshot = {
      date: '2026-12-05',
      portfolioId: 0,
      valueUsd: g.valueUsd,
      costUsd: g.costUsd,
      valueSyp: g.valueSyp,
      costSyp: g.costSyp,
      realizedUsd: g.realizedUsd,
      realizedSyp: g.realizedSyp,
    };
    const line = setup([gold, btc], list, [saved], 'SYP', {}, quotes);
    expect(line.textContent).not.toMatch(/[1-9]/); // was "-SYP 695,492 (-44.7%)"
    expect(line.querySelector('.text-neg, .text-pos')).toBeNull();
  });
});

describe('dashboard: a gain or loss is green or red only when its digits say so', () => {
  /** The "everything" snapshot exactly as recordSnapshots saves it (computeHolding + summarize). */
  function snap(date: string, assets: Asset[], list: Tx[]): Snapshot {
    const m = buildMarket({}, { ...DEFAULT_SETTINGS, ...RATE });
    const s = summarize(assets.map((a) => computeHolding(a, list, m)));
    return { date, portfolioId: 0, valueUsd: s.valueUsd, costUsd: s.costUsd, valueSyp: s.valueSyp, costSyp: s.costSyp, realizedUsd: s.realizedUsd, realizedSyp: s.realizedSyp };
  }
  /** The coloured amount (its own text, without the percentage) and whether it is drawn as a gain or a loss. */
  const shown = (el: Element) => ({
    text: Array.from(el.childNodes)
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent)
      .join(''),
    green: el.className.includes('text-pos'),
    red: el.className.includes('text-neg'),
    arrow: el.querySelector('svg') != null,
  });
  const plain = (text: string) => ({ text, green: false, red: false, arrow: false });
  function withFlows(flows: CashFlow[], main: 'USD' | 'SYP' = 'USD') {
    useStore.setState({
      settings: { ...DEFAULT_SETTINGS, language: 'en', mainCurrency: main, ...RATE },
      portfolios: [{ id: 1, name: '', kind: 'personal', sortOrder: 0 }],
      portfolioFilter: 'all',
      assets: [],
      txs: [],
      snapshots: [],
      cashflows: flows,
      quotes: {},
      privacy: false,
    });
    render(<Dashboard />);
    return shown(screen.getByText('Net (kept)').querySelector('span')!);
  }

  // A watch held since January ($900.20 paid, now $1,000.10), and a ring bought for $50.30 at its own price:
  // nothing gained, but the sums leave about 1e-13 dollars of float noise.
  const watch = asset({ id: 1, type: 'manual', name: 'Watch', manualPrice: 1000.1, priceCurrency: 'USD' });
  const ring = asset({ id: 2, type: 'manual', name: 'Ring', manualPrice: 50.3, priceCurrency: 'USD' });
  const watchBuy = tx(watch, { kind: 'buy', date: '2026-01-10', quantity: 1, price: 900.2 });

  it('"Today": buying something at its own price reads $0.00, with no colour or arrow', () => {
    const ringBuy = tx(ring, { kind: 'buy', date: '2026-12-06', quantity: 1, price: 50.3 });
    const line = setup([watch, ring], [watchBuy, ringBuy], [snap('2026-12-05', [watch], [watchBuy])], 'USD');
    expect(shown(line.querySelector('.font-semibold')!)).toEqual(plain('$0.00')); // was green with an up arrow
  });

  it('the performance card: the month in which it was bought reads $0.00, with no colour or arrow', () => {
    const ringBuy = tx(ring, { kind: 'buy', date: '2026-12-05', quantity: 1, price: 50.3 });
    const snapshots = [snap('2026-11-05', [watch], [watchBuy]), snap('2026-12-05', [watch, ring], [watchBuy, ringBuy])];
    setup([watch, ring], [watchBuy, ringBuy], snapshots, 'USD');
    const sub = screen.getByText('since Nov 5, 2026').parentElement!;
    expect(shown(sub.querySelector('.font-semibold')!)).toEqual(plain('$0.00')); // was green with an up arrow
  });

  it('keeps the colour and arrow of a real change', () => {
    const snapshots = [snap('2026-12-05', [watch], [{ ...watchBuy, price: 990 }])];
    const line = setup([watch], [watchBuy], snapshots, 'USD');
    // Bought for $900.20 instead of $990 (put in $89.80 less): the same $1,000.10 is $89.80 more gain.
    expect(shown(line.querySelector('.font-semibold')!)).toEqual({ text: '+$89.80', green: true, red: false, arrow: true });
  });

  it('the month strip: a net that reads $0.00 is plain, as on the Income & expenses page', () => {
    // 1.10 + 2.20 − 3.30 is 4.4e-16, not 0.
    const flows = [
      flow({ kind: 'income', date: '2026-12-01', amount: 1.1 }),
      flow({ kind: 'income', date: '2026-12-02', amount: 2.2 }),
      flow({ kind: 'expense', date: '2026-12-03', amount: 3.3 }),
    ];
    expect(withFlows(flows)).toEqual(plain('$0.00')); // was green
  });

  it('the month strip in pounds takes its colour from the pound net it shows, not the dollar one', () => {
    const flows = [
      flow({ kind: 'income', date: '2026-12-01', amount: 15_000, currency: 'SYP', usdRate: 150, sypRate: 150 }), // $100
      flow({ kind: 'expense', date: '2026-12-04', amount: 99, currency: 'USD', usdRate: 1, sypRate: 155 }), // SYP 15,345
    ];
    expect(withFlows(flows, 'SYP')).toEqual({ text: '-SYP 345.00', green: false, red: true, arrow: false }); // was green
    cleanup();
    expect(withFlows(flows, 'USD')).toEqual({ text: '+$1.00', green: true, red: false, arrow: false });
  });
});
