// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../lib/settings';
import { asset, tx } from '../lib/test-fixtures';
import { useStore } from '../state/store';

vi.mock('../state/actions', () => ({ saveSettings: vi.fn(), addAsset: vi.fn(), editAsset: vi.fn() }));
vi.mock('../state/widgets', () => ({ openWidget: vi.fn() }));
vi.mock('../state/prices', () => ({ refreshPrices: vi.fn() }));
vi.mock('../state/lock', () => ({ lockNow: vi.fn() }));

const { Dashboard } = await import('./Dashboard');

beforeAll(() => {
  // The charts measure their box; jsdom has no layout, so give them a do-nothing observer.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

/** The dashboard with one holding, $100 in cash (asset 7); returns its row in the holdings table. */
function setup(): HTMLElement {
  window.location.hash = '#/';
  const dollars = asset({ id: 7, type: 'cash', symbol: 'USD', name: 'Dollars' });
  useStore.setState({
    settings: { ...DEFAULT_SETTINGS, language: 'en', mainCurrency: 'USD', sypSource: 'manual', sypManualBuy: 150, sypManualSell: 150 },
    portfolios: [{ id: 1, name: '', kind: 'personal', sortOrder: 0 }],
    portfolioFilter: 'all',
    assets: [dollars],
    txs: [tx(dollars, { quantity: 100, price: 1 })],
    snapshots: [],
    cashflows: [],
    quotes: {},
    privacy: false,
  });
  render(<Dashboard />);
  return screen.getByText('Dollars').closest('tr')!;
}

describe('dashboard holdings', () => {
  it('each asset name is a real link to its page, so the keyboard and screen readers can open it', () => {
    const row = setup();
    const link = within(row).getByRole('link', { name: 'Dollars' });
    // A real href (not only the row's click handler): Enter follows it, and it is listed with the page's links.
    expect(link.getAttribute('href')).toBe('#/asset/7');
    link.focus();
    expect(document.activeElement).toBe(link);
  });

  it('a click anywhere on the row still opens the asset', () => {
    const row = setup();
    fireEvent.click(within(row).getAllByRole('cell')[2]);
    expect(window.location.hash).toBe('#/asset/7');
  });
});
