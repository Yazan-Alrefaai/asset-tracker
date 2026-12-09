// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { computeHolding, summarize } from '../lib/calc/portfolio';
import { DEFAULT_SETTINGS } from '../lib/settings';
import { asset, market, tx } from '../lib/test-fixtures';
import { useStore } from '../state/store';
import { AllocationBar } from './AllocationBar';

afterEach(cleanup);

// Fixture market: the market pays 152.5 SYP for 1 USD and sells it at 153; 21K gold is bought at 15,550 SYP/g.
const m = market();
const gold = asset({ type: 'gold', name: 'Ring', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 21 / 24 });
const shop = asset({ type: 'manual', name: 'Shop share', manualPrice: 1_000_000, priceCurrency: 'SYP' });
const holdings = [
  computeHolding(gold, [tx(gold, { quantity: 10, price: 95 })], m),
  computeHolding(shop, [tx(shop, { quantity: 1, price: 900_000, currency: 'SYP', usdRate: 150, sypRate: 150 })], m),
];

function show(main: 'USD' | 'SYP', slices = summarize(holdings).slices) {
  useStore.setState({ settings: { ...DEFAULT_SETTINGS, language: 'en', mainCurrency: main }, privacy: false });
  render(<AllocationBar slices={slices} />);
  return screen.getAllByRole('listitem').map((li) => li.textContent);
}

describe('allocation', () => {
  it('shows each type’s own pound value in SYP, so the parts add up to the total', () => {
    // Not SYP 154,993 and SYP 996,732: pounds are not turned into dollars and back.
    expect(show('SYP')).toEqual(['GoldSYP 155,50013.5%', 'Other assetsSYP 1,000,00086.5%']);
  });

  it('shows dollars in USD', () => {
    expect(show('USD')).toEqual(['Gold$1,016.3413.5%', 'Other assets$6,535.9586.5%']);
  });

  it('falls back to dollars for every type when one has no SYP value', () => {
    const slices = summarize(holdings).slices.map((s) => (s.type === 'gold' ? { ...s, valueSyp: null } : s));
    expect(show('SYP', slices)).toEqual(['Gold$1,016.3413.5%', 'Other assets$6,535.9586.5%']);
  });
});
