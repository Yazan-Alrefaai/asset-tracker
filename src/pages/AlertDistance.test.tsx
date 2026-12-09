// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Alert, Quote } from '../lib/model';
import { DEFAULT_SETTINGS } from '../lib/settings';
import { alert, asset, tx } from '../lib/test-fixtures';
import { useStore } from '../state/store';

vi.mock('../state/alerts', () => ({ addAlert: vi.fn(), editAlert: vi.fn(), removeAlert: vi.fn(), toggleAlert: vi.fn() }));
vi.mock('../state/notices', () => ({ clearNoticeHistory: vi.fn(), markAllNoticesRead: vi.fn() }));
// Never answers, so the page does not update after the test is over.
vi.mock('../state/notify', () => ({ askNotificationPermission: vi.fn(), notificationsAllowed: () => new Promise(() => {}), sendSystemNotification: vi.fn() }));
vi.mock('../state/prices', () => ({ refreshPrices: vi.fn() }));
vi.mock('../state/lock', () => ({ lockNow: vi.fn() }));

const { AlertsPage } = await import('./AlertsPage');

afterEach(cleanup);

const quote = (key: string, price: number): Quote => ({ key, price, bid: null, ask: null, currency: 'USD', source: 'test', asOf: null, fetchedAt: '2026-12-06T09:00:00Z', extra: null });

/** The Alerts page with gold (world price) at $3,600 and $1,000 in cash as the total value. */
function setup(alerts: Alert[], opts: { privacy?: boolean; language?: 'en' | 'ar'; prices?: boolean } = {}) {
  const dollars = asset({ id: 1, type: 'cash', symbol: 'USD', name: 'Dollars' });
  useStore.setState({
    settings: { ...DEFAULT_SETTINGS, language: opts.language ?? 'en' },
    quotes: opts.prices === false ? {} : { 'metal:XAU': quote('metal:XAU', 3600) },
    assets: [dollars],
    txs: [tx(dollars, { quantity: 1000, price: 1 })],
    alerts,
    notices: [],
    privacy: opts.privacy ?? false,
  });
  render(<AlertsPage />);
}

describe('alerts page: how far each alert is from its line', () => {
  it('a waiting alert says how far the value still has to move, up or down', () => {
    setup([
      alert({ target: 'metal:XAU', condition: 'above', value: 3708 }),
      alert({ target: 'metal:XAU', condition: 'below', value: 3240 }),
      alert({ target: 'total:USD', condition: 'above', value: 1250 }),
    ]);
    expect(screen.getByText('3.00% away')).toBeTruthy();
    expect(screen.getByText('10.0% away')).toBeTruthy();
    expect(screen.getByText('25.0% away')).toBeTruthy();
  });

  it('an alert that went off, or whose line the value is already past, says the line was reached', () => {
    setup([
      alert({ target: 'metal:XAU', condition: 'above', value: 3500, state: 'fired', active: false, lastTriggeredAt: '2026-12-06T08:00:00Z' }),
      alert({ target: 'metal:XAU', condition: 'below', value: 3700, active: false }),
    ]);
    expect(screen.getAllByText('Line reached')).toHaveLength(2);
    expect(screen.queryByText(/away$/)).toBeNull();
  });

  it('says nothing about the distance while the price is not known yet', () => {
    setup([alert({ target: 'metal:XAU', condition: 'above', value: 3708 })], { prices: false });
    expect(screen.getByText('Gold (world price, per ounce)')).toBeTruthy();
    expect(screen.queryByText(/away$/)).toBeNull();
    expect(screen.queryByText('Line reached')).toBeNull();
  });

  it('with numbers hidden, the distance to a total-value line is masked, but prices stay visible', () => {
    setup(
      [
        alert({ target: 'total:USD', condition: 'above', value: 1250 }),
        alert({ target: 'metal:XAU', condition: 'above', value: 3708 }),
      ],
      { privacy: true },
    );
    expect(screen.getByText('••••• away')).toBeTruthy();
    expect(screen.queryByText('25.0% away')).toBeNull();
    expect(screen.getByText('3.00% away')).toBeTruthy();
  });

  it('speaks Arabic', () => {
    setup(
      [
        alert({ target: 'metal:XAU', condition: 'above', value: 3708 }),
        alert({ target: 'metal:XAU', condition: 'above', value: 3500, state: 'fired', active: false }),
      ],
      { language: 'ar' },
    );
    // The percentage keeps its invisible direction marks (an isolate around it, LRMs around the %).
    expect(screen.getByText(/^على بُعد \u2066?3\.00\u200e?%\u200e?\u2069?$/)).toBeTruthy();
    expect(screen.getByText('بلغ خط التنبيه')).toBeTruthy();
  });
});
