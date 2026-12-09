// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Asset, Quote, Tx } from '../lib/model';
import { DEFAULT_SETTINGS, type Settings } from '../lib/settings';
import { asset, tx } from '../lib/test-fixtures';
import { useStore } from '../state/store';
import { BreakEvenCard } from './BreakEven';

afterEach(cleanup);

const quote = (key: string, bid: number, ask: number): Quote => ({
  key,
  price: bid,
  bid,
  ask,
  currency: 'SYP',
  source: 'test',
  asOf: null,
  fetchedAt: '2026-12-06T09:00:00Z',
  extra: null,
});

// The Syrian market pays 153 SYP for 1 USD and sells it at 153.5; it buys 21K gold at 15,550 SYP/g.
const QUOTES = Object.fromEntries([quote('syp:USD', 153, 153.5), quote('sygold:21K', 15_550, 15_850)].map((q) => [q.key, q]));

const ring = asset({ id: 1, type: 'gold', name: 'Ring', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 21 / 24, form: 'jewelry' });

function show(a: Asset, txs: Tx[], settings: Partial<Settings> = {}, privacy = false) {
  useStore.setState({ settings: { ...DEFAULT_SETTINGS, language: 'en', ...settings }, quotes: QUOTES, privacy });
  return render(<BreakEvenCard asset={a} txs={txs} unit="g" />).container;
}

// 10 g at $100/g plus a $100 making charge, at 153.5 SYP per USD: $110 (SYP 16,885) a gram.
const withCharge = [tx(ring, { quantity: 10, price: 100, fees: 100, sypRate: 153.5 })];

describe('break-even card', () => {
  it('shows what the market pays next to the price that gets back what you paid, in both currencies', () => {
    const card = show(ring, withCharge);
    expect(screen.getByRole('heading', { name: 'Break-even price' })).toBeTruthy();
    expect(card.textContent).toContain('The market pays $101.30/g today; you break even at $110.00/g.');
    expect(card.textContent).toContain('The market pays SYP 15,550/g today; you break even at SYP 16,885/g.');
    expect(card.textContent).toContain('The price must rise 8.59% for a sale to get back what you paid.');
  });

  it('says plainly that the making charge is not paid back', () => {
    show(ring, withCharge);
    expect(
      screen.getByText(
        'Your break-even includes $10.00/g of making charge. Buyers pay for the gold only, so the making charge is not paid back when you sell.',
      ),
    ).toBeTruthy();
  });

  it('leads with pounds when SYP is the main currency', () => {
    const card = show(ring, withCharge, { mainCurrency: 'SYP' });
    const lines = [...card.querySelectorAll('p')].map((p) => p.textContent);
    expect(lines[0]).toBe('The market pays SYP 15,550/g today; you break even at SYP 16,885/g.');
    expect(lines[1]).toBe('The market pays $101.30/g today; you break even at $110.00/g.');
    expect(card.textContent).toContain('SYP 1,535/g of making charge');
  });

  it('says when selling at today’s price already gets back what you paid, and has no note without a making charge', () => {
    const card = show(ring, [tx(ring, { quantity: 10, price: 95, sypRate: 153.5 })]);
    expect(card.textContent).toContain('you break even at $95.00/g.');
    expect(card.textContent).toContain('Selling at today’s price gets back what you paid.');
    expect(card.textContent).not.toContain('making charge');
  });

  it('hides your break-even and the rise that gives it away when numbers are hidden, but not the market price', () => {
    const card = show(ring, withCharge, {}, true);
    expect(card.textContent).toContain('The market pays $101.30/g today; you break even at •••••/g.');
    expect(card.textContent).toContain('The price must rise ••• for a sale');
    expect(card.textContent).toContain('includes •••••/g of making charge');
    expect(card.textContent).not.toMatch(/110|16,885|8\.59|1,535/);
  });

  it('is not shown once everything is sold', () => {
    const card = show(ring, [...withCharge, tx(ring, { kind: 'sell', date: '2026-02-01', quantity: 10, price: 105, sypRate: 153.5 })]);
    expect(card.textContent).toBe('');
  });

  it('is not shown for a house you price yourself, so its value does not show while numbers are hidden', () => {
    const house = asset({ id: 2, type: 'manual', name: 'House', manualPrice: 120_000, priceCurrency: 'USD' });
    const card = show(house, [tx(house, { quantity: 1, price: 100_000, sypRate: 153.5 })], {}, true);
    expect(card.textContent).toBe('');
  });
});
