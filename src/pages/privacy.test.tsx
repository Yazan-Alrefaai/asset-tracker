// @vitest-environment jsdom
// "Hide numbers" on the screens that show your own amounts next to public prices: the alerts and
// their form, zakat, an asset you value yourself and its buy / sell form, and the pop-out widgets.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_LOCK } from '../lib/lock';
import type { Notice, Quote } from '../lib/model';
import { DEFAULT_SETTINGS } from '../lib/settings';
import { alert, asset, tx } from '../lib/test-fixtures';
import { type AppState, useStore } from '../state/store';

// The pages save through these; nothing is saved here.
vi.mock('../state/actions', () => ({
  saveSettings: vi.fn(),
  removeAsset: vi.fn(),
  removeTx: vi.fn(),
  addAsset: vi.fn(),
  editAsset: vi.fn(),
  addTx: vi.fn(),
  editTx: vi.fn(),
}));
vi.mock('../state/alerts', () => ({ addAlert: vi.fn(), editAlert: vi.fn(), removeAlert: vi.fn(), toggleAlert: vi.fn() }));
vi.mock('../state/notices', () => ({ clearNoticeHistory: vi.fn(), markAllNoticesRead: vi.fn() }));
vi.mock('../state/notify', () => ({
  askNotificationPermission: vi.fn(async () => true),
  notificationsAllowed: vi.fn(async () => true),
  sendSystemNotification: vi.fn(),
}));
vi.mock('../state/widgets', () => ({ openWidget: vi.fn(), readWidgetConfig: vi.fn(), saveWidgetConfig: vi.fn(), widgetLabel: vi.fn() }));

const { AlertsPage } = await import('./AlertsPage');
const { AlertForm } = await import('../components/AlertForm');
const { TxForm } = await import('../components/TxForm');
const { addTx } = await import('../state/actions');
const { ZakatPage } = await import('./ZakatPage');
const { AssetPage } = await import('./AssetPage');
const { Dashboard } = await import('./Dashboard');
const { WidgetView } = await import('./WidgetView');

beforeAll(() => {
  // Charts measure their box; jsdom has no layout, so give them a do-nothing observer.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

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

const cash = asset({ id: 1, type: 'cash', symbol: 'USD', name: 'Dollars' });
const house = asset({ id: 2, type: 'manual', symbol: '', name: 'House', priceCurrency: 'USD', manualPrice: 120_000 });
const gold = asset({ id: 3, type: 'gold', symbol: 'XAU', name: 'Gold 21K', unit: 'g', unitGrams: 1, purity: 0.875 });

function seed(over: Partial<AppState> = {}) {
  useStore.setState({
    settings: { ...DEFAULT_SETTINGS, language: 'en', mainCurrency: 'USD', metalPricing: 'global', sypSource: 'manual', sypManualBuy: 150, sypManualSell: 150 },
    portfolios: [{ id: 1, name: '', kind: 'personal', sortOrder: 0 }],
    portfolioFilter: 'all',
    assets: [cash],
    txs: [tx(cash, { quantity: 123_456.78, price: 1 })],
    assetPrices: [],
    alerts: [],
    notices: [],
    cashflows: [],
    quotes: { 'metal:XAU': quote('metal:XAU', 3575.1), 'metal:XAG': quote('metal:XAG', 41.37) },
    privacy: true,
    lock: { ...NO_LOCK },
    ...over,
  });
}

const text = () => document.body.textContent ?? '';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 6, 12));
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('alerts', () => {
  it('hide your total value and the line next to it, in the list and in the history', async () => {
    const fired: Notice = {
      id: 1,
      kind: 'price',
      title: '',
      body: '',
      refId: 9,
      read: true,
      createdAt: '2026-12-06T08:00:00Z',
      data: { type: 'price', target: 'total:USD', condition: 'above', line: 100_000, value: 123_456.78, note: '' },
    };
    const budget: Notice = {
      id: 2,
      kind: 'budget',
      title: '',
      body: '',
      refId: null,
      read: true,
      createdAt: '2026-12-06T07:00:00Z',
      data: { type: 'budget', level: 100, spent: 70, limit: 60, currency: 'USD' },
    };
    seed({ alerts: [alert({ id: 9, target: 'total:USD', condition: 'above', value: 100_000 })], notices: [fired, budget] });
    render(<AlertsPage />);
    await act(async () => {});
    for (const amount of ['100,000', '123,456', '$70.00', '$60.00']) expect(text()).not.toContain(amount);
    expect(screen.getByText('Now: •••••')).toBeTruthy();
    expect(screen.getByText('My total value (USD) is above •••••')).toBeTruthy();
    expect(screen.getByText('Spent ••••• of ••••• this month.')).toBeTruthy();
  });

  it('have their own Hide numbers button, as the page shows your total value', async () => {
    seed({ privacy: false, alerts: [alert({ id: 9, target: 'total:USD', condition: 'above', value: 100_000 })] });
    render(<AlertsPage />);
    await act(async () => {});
    expect(screen.getByText('Now: $123,456.78')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hide numbers' }));
    expect(screen.getByText('Now: •••••')).toBeTruthy();
    for (const amount of ['100,000', '123,456']) expect(text()).not.toContain(amount);
    fireEvent.click(screen.getByRole('button', { name: 'Show numbers' }));
    expect(screen.getByText('Now: $123,456.78')).toBeTruthy();
  });

  it('keep showing the price of gold or the dollar: it is the market, not your money', async () => {
    seed({ alerts: [alert({ id: 10, target: 'metal:XAU', condition: 'above', value: 3600 })] });
    render(<AlertsPage />);
    await act(async () => {});
    expect(screen.getByText('$3,600.00')).toBeTruthy();
    expect(screen.getByText('Now: $3,575.10')).toBeTruthy();
  });

  it('the form neither shows nor suggests a line next to your total value', () => {
    seed({ txs: [tx(cash, { quantity: 48_250, price: 1 })] });
    render(<AlertForm onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText(/^Watch/), { target: { value: 'total:USD' } });
    expect(screen.getByText('Now: •••••')).toBeTruthy();
    // A line 2% above the total would give the total away.
    expect((screen.getByLabelText(/^Price \(USD\)/) as HTMLInputElement).value).toBe('');
    fireEvent.click(screen.getByRole('radio', { name: 'Below' }));
    expect((screen.getByLabelText(/^Price \(USD\)/) as HTMLInputElement).value).toBe('');
    fireEvent.click(screen.getByRole('radio', { name: '% from now' }));
    expect(screen.getByText('Alert line: •••••')).toBeTruthy();
    expect(text()).not.toMatch(/48,|49,|47,/);
  });

  it('the form still shows and suggests market prices', () => {
    seed();
    render(<AlertForm onClose={() => {}} defaultTarget="metal:XAU" />);
    expect(screen.getByText('Now: $3,575.10')).toBeTruthy();
    expect((screen.getByLabelText(/^Price \(USD\)/) as HTMLInputElement).value).toBe('3650');
  });
});

describe('zakat', () => {
  it('hides the grams that can be given in kind, which tell how much gold you hold', () => {
    seed({ assets: [gold], txs: [tx(gold, { quantity: 160, price: 95 })] });
    render(<ZakatPage />);
    expect(screen.getByText('Zakat due')).toBeTruthy();
    expect(screen.getByText('The part for your gold can be given in kind: ••••• g of pure gold.')).toBeTruthy();
    act(() => useStore.setState({ privacy: false }));
    expect(screen.getByText('The part for your gold can be given in kind: 3.5 g of pure gold.')).toBeTruthy();
  });
});

describe('the dashboard', () => {
  it('hides the price you set yourself in the list of assets, and keeps market prices', () => {
    seed({ assets: [house, gold], txs: [tx(house, { quantity: 1, price: 90_000 }), tx(gold, { quantity: 160, price: 95 })] });
    render(<Dashboard />);
    expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeTruthy();
    expect(text()).not.toMatch(/120,000|90,000/);
    expect(text()).toContain('$100.57'); // a gram of 21K gold at the world price
  });
});

describe('an asset page', () => {
  it('hides the price you set yourself, which for one house is its whole value', () => {
    seed({ assets: [house], txs: [tx(house, { quantity: 1, price: 90_000 })] });
    render(<AssetPage id={2} />);
    expect(screen.getByRole('heading', { name: 'House' })).toBeTruthy();
    expect(text()).not.toMatch(/120,000|90,000|30,000/);
    act(() => useStore.setState({ privacy: false }));
    expect(text()).toContain('$120,000.00');
  });

  it('keeps showing a market price', () => {
    seed({ assets: [gold], txs: [tx(gold, { quantity: 160, price: 95 })] });
    render(<AssetPage id={3} />);
    // 21K at the world price: 3,575.10 ÷ 31.1035 × 0.875 = $100.57 a gram.
    expect(text()).toContain('Price: $100.57 / g');
    expect(text()).not.toContain('160');
  });
});

describe('the buy / sell form', () => {
  const liveButton = () => screen.getByRole('button', { name: /Use live price/ });
  const paidIn = (code: string) => fireEvent.change(screen.getByLabelText(/^Paid in/), { target: { value: code } });
  // Gold valued at your own price per gram, and a flat priced in euros before any euro rate is known.
  const ring = { ...gold, id: 4, name: 'Ring', useManualPrice: true, manualPrice: 104 };
  const flat = { ...house, id: 5, name: 'Flat', priceCurrency: 'EUR' };

  it.each(['Add buy', 'Add sell'])('%s hides the price you set yourself on “Use live price”, as the page above it does', (button) => {
    seed({ assets: [house], txs: [tx(house, { quantity: 1, price: 90_000 })] });
    render(<AssetPage id={2} />);
    fireEvent.click(screen.getByRole('button', { name: button }));
    const dialog = screen.getByRole('dialog', { name: new RegExp(`^${button}`) });
    expect(within(dialog).getByRole('button', { name: /Use live price/ }).textContent).toBe('Use live price: ••••• / unit');
    expect(text()).not.toMatch(/120,000|90,000/);
  });

  it('hides it for gold at your own price, in old pounds, for a price with no rate yet, and when hidden while open', () => {
    seed({ assets: [house, ring, flat] });
    render(<TxForm open asset={ring} onClose={() => {}} />);
    expect(liveButton().textContent).toBe('Use live price: ••••• / g');
    cleanup();
    render(<TxForm open asset={house} onClose={() => {}} />);
    paidIn('SYP_OLD'); // 120,000 × 150 × 100
    expect(liveButton().textContent).not.toMatch(/\d/);
    cleanup();
    render(<TxForm open asset={flat} onClose={() => {}} />);
    expect((screen.getByLabelText(/^Paid in/) as HTMLSelectElement).value).toBe('EUR');
    expect(liveButton().textContent).not.toMatch(/\d/);
    cleanup();
    seed({ assets: [house], privacy: false });
    render(<TxForm open asset={house} onClose={() => {}} />);
    expect(liveButton().textContent).toBe('Use live price: $120,000.00 / unit');
    act(() => useStore.setState({ privacy: true }));
    expect(liveButton().textContent).toBe('Use live price: ••••• / unit');
  });

  it('still fills in and saves the real price when the button is pressed', async () => {
    seed({ assets: [house] });
    render(<TxForm open asset={house} onClose={() => {}} />);
    fireEvent.click(liveButton());
    expect((screen.getByLabelText(/^Price per unit/) as HTMLInputElement).value).toBe('120000');
    fireEvent.change(screen.getByLabelText(/^Amount/), { target: { value: '1' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    expect(vi.mocked(addTx).mock.calls[0][0]).toMatchObject({ quantity: 1, price: 120_000, currency: 'USD' });
  });

  it('never opens with a price you set yourself in the box, even for cash', () => {
    // Dollars valued at your own rate: the asset form keeps a price set before Back was pressed and Cash picked.
    const ownRate = { ...cash, id: 6, name: 'Dollars at my rate', useManualPrice: true, manualPrice: 149.25, priceCurrency: 'SYP' };
    seed({ assets: [ownRate] });
    render(<TxForm open asset={ownRate} onClose={() => {}} />);
    expect((screen.getByLabelText(/^Paid in/) as HTMLSelectElement).value).toBe('SYP');
    expect((screen.getByLabelText(/^Price per USD/) as HTMLInputElement).value).toBe('');
    cleanup();
    // Other cash still opens with the market's rate.
    render(<TxForm open asset={cash} onClose={() => {}} />);
    expect((screen.getByLabelText(/^Price per USD/) as HTMLInputElement).value).toBe('150');
  });

  it('keeps showing a market price', () => {
    seed({ assets: [gold], txs: [tx(gold, { quantity: 160, price: 95 })] });
    render(<AssetPage id={3} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add buy' }));
    expect(liveButton().textContent).toBe('Use live price: $100.57 / g');
  });
});

describe('pop-out widgets', () => {
  it('follow Hide numbers from the main window', async () => {
    const { initPrivacy } = await import('../state/privacy');
    seed({ privacy: false });
    await initPrivacy(); // as every window does when it starts
    render(<WidgetView kind="total" refId={0} />);
    expect(screen.getAllByText('$123,456.78').length).toBeGreaterThan(0);
    // The main window hides numbers. In the browser demo a pop-out is another tab, which sees the change in storage.
    act(() => {
      localStorage.setItem('asset-tracker:privacy', '1');
      window.dispatchEvent(new StorageEvent('storage', { key: 'asset-tracker:privacy', newValue: '1' }));
    });
    expect(text()).not.toContain('123,456');
    expect(screen.getAllByText('•••••').length).toBeGreaterThan(0);
    act(() => {
      localStorage.setItem('asset-tracker:privacy', '0');
      window.dispatchEvent(new StorageEvent('storage', { key: 'asset-tracker:privacy', newValue: '0' }));
    });
    expect(screen.getAllByText('$123,456.78').length).toBeGreaterThan(0);
  });

  it('hide numbers for every window from their own button, and keep them hidden after a reload', async () => {
    const { initPrivacy } = await import('../state/privacy');
    seed({ privacy: false });
    await initPrivacy();
    const { unmount } = render(<WidgetView kind="total" refId={0} />);
    fireEvent.click(screen.getByRole('button', { name: 'Hide numbers' }));
    expect(text()).not.toContain('123,456');
    unmount();
    // The browser demo reloads a pop-out every minute: a fresh start of the window.
    useStore.setState({ privacy: false });
    await initPrivacy();
    render(<WidgetView kind="total" refId={0} />);
    expect(text()).not.toContain('123,456');
    expect(screen.getByRole('button', { name: 'Show numbers' })).toBeTruthy();
  });
});
