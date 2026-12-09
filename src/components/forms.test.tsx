// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { todayLocal } from '../lib/dates';
import { NO_LOCK } from '../lib/lock';
import { DEFAULT_SETTINGS } from '../lib/settings';
import { asset, tx } from '../lib/test-fixtures';
import { useStore } from '../state/store';

// Forms call these to save; record the calls instead of touching a database.
const saved = vi.hoisted(() => ({
  addCashFlow: vi.fn(),
  editCashFlow: vi.fn(),
  addTx: vi.fn(),
  editTx: vi.fn(),
  addAsset: vi.fn(),
  editAsset: vi.fn(),
  saveSettings: vi.fn(),
  addRepeatingFlow: vi.fn(),
  addAlert: vi.fn(),
  enableLock: vi.fn(),
  fetchHistoricalUsdRate: vi.fn(),
}));
vi.mock('../state/actions', () => ({
  addCashFlow: saved.addCashFlow,
  editCashFlow: saved.editCashFlow,
  addTx: saved.addTx,
  editTx: saved.editTx,
  addAsset: saved.addAsset,
  editAsset: saved.editAsset,
  saveSettings: saved.saveSettings,
}));
vi.mock('../state/recurring', () => ({ addRepeatingFlow: saved.addRepeatingFlow }));
vi.mock('../state/alerts', () => ({ addAlert: saved.addAlert, editAlert: vi.fn() }));
vi.mock('../state/lock', () => ({ enableLock: saved.enableLock, changeLockPin: vi.fn(), disableLock: vi.fn(), lockNow: vi.fn(), setLockBiometric: vi.fn() }));
// "Get rate for this date" asks a rates site: answered here instead, with no network.
vi.mock('../lib/prices/sources', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/prices/sources')>()),
  fetchHistoricalUsdRate: saved.fetchHistoricalUsdRate,
}));

const { FlowForm } = await import('./FlowForm');
const { TxForm } = await import('./TxForm');
const { AssetForm } = await import('./AssetForm');
const { AlertForm } = await import('./AlertForm');
const { BudgetForm } = await import('./BudgetForm');
const { EmergencyForm } = await import('./EmergencyFund');
const { AppLockCard } = await import('./AppLockCard');
const { Toaster } = await import('./ui');
const { toastUndo } = await import('../state/store');

const quote = (key: string, price: number, bid?: number, ask?: number) => ({
  key,
  price,
  bid: bid ?? null,
  ask: ask ?? null,
  currency: key.startsWith('syp') || key.startsWith('sygold') ? 'SYP' : 'USD',
  source: 'test',
  asOf: null,
  fetchedAt: '2026-11-30T10:00:00Z',
  extra: null,
});

beforeEach(() => {
  for (const f of Object.values(saved)) f.mockReset();
  useStore.setState({
    settings: { ...DEFAULT_SETTINGS, language: 'en', mainCurrency: 'USD' },
    portfolios: [{ id: 1, name: '', kind: 'personal', sortOrder: 0 }],
    cashflows: [],
    toasts: [],
    quotes: {
      'syp:USD': quote('syp:USD', 153, 153, 153.5),
      'sygold:21K': quote('sygold:21K', 15_550, 15_550, 15_850),
    },
  });
});
afterEach(cleanup);

const field = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;

describe('income & expense form', () => {
  it('asks for an amount before saving', async () => {
    render(<FlowForm kind="expense" onClose={() => {}} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    expect(screen.getByText('Required')).toBeTruthy();
    expect(saved.addCashFlow).not.toHaveBeenCalled();
  });

  it('saves old Syrian pounds as new ones (÷100), and an old-pound rate too', async () => {
    const onClose = vi.fn();
    render(<FlowForm kind="expense" onClose={onClose} />);
    fireEvent.change(field(/^Amount/), { target: { value: '2,500,000' } });
    fireEvent.change(screen.getByLabelText(/^Currency/), { target: { value: 'SYP_OLD' } });
    fireEvent.change(field(/1 USD in Syrian pounds/), { target: { value: '15350' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    expect(saved.addCashFlow).toHaveBeenCalledTimes(1);
    expect(saved.addCashFlow.mock.calls[0][0]).toMatchObject({ kind: 'expense', amount: 25_000, currency: 'SYP', sypRate: 153.5, usdRate: 153.5 });
    expect(onClose).toHaveBeenCalled();
  });

  it('can repeat every month: saves through the repeating path', async () => {
    render(<FlowForm kind="income" onClose={() => {}} />);
    fireEvent.change(field(/^Amount/), { target: { value: '900' } });
    fireEvent.click(screen.getByLabelText('Repeat every month on this day'));
    expect(screen.getByText(/Added automatically on day/)).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    expect(saved.addRepeatingFlow).toHaveBeenCalledTimes(1);
    expect(saved.addRepeatingFlow.mock.calls[0][0]).toMatchObject({ kind: 'income', amount: 900, category: 'salary' });
    expect(saved.addCashFlow).not.toHaveBeenCalled();
  });

  it('does not offer repeating when editing an entry', () => {
    const entry = { id: 5, portfolioId: 1, kind: 'income' as const, date: '2026-11-01', amount: 900, currency: 'USD', category: 'salary', usdRate: 1, sypRate: 153, note: '', recurringId: null, createdAt: '' };
    render(<FlowForm flow={entry} onClose={() => {}} />);
    expect(screen.queryByLabelText('Repeat every month on this day')).toBeNull();
  });
});

describe('buy / sell form', () => {
  const gold21 = asset({ id: 7, type: 'gold', name: 'Ring', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 0.875 });

  it('fills today’s price: what sellers ask for a buy', () => {
    render(<TxForm open asset={gold21} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText(/^Paid in/), { target: { value: 'SYP' } });
    fireEvent.click(screen.getByRole('button', { name: /Use live price/ }));
    expect((screen.getByLabelText(/^Price per g/) as HTMLInputElement).value).toBe('15850');
  });

  it('and what buyers pay for a sell, in dollars', () => {
    render(<TxForm open asset={gold21} kind="sell" holdingQty={10} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Use live price/ }));
    expect((screen.getByLabelText(/^Price per g/) as HTMLInputElement).value).toBe(String(Number((15_550 / 153.5).toFixed(2))));
  });

  const shib = asset({ id: 8, type: 'crypto', name: 'Shiba Inu', symbol: 'shiba-inu', unit: 'coin' });
  const btc = asset({ id: 9, type: 'crypto', name: 'Bitcoin', symbol: 'bitcoin', unit: 'coin' });
  const dollars = asset({ id: 10, type: 'cash', name: 'Dollars', symbol: 'USD', unit: 'USD' });
  const save = () => act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
  const paidIn = (code: string) => fireEvent.change(screen.getByLabelText(/^Paid in/), { target: { value: code } });
  const addQuotes = (more: Record<string, ReturnType<typeof quote>>) => useStore.setState((s) => ({ quotes: { ...s.quotes, ...more } }));

  it('leaves the price alone when the price mode already selected is clicked again', async () => {
    render(<TxForm open asset={gold21} onClose={() => {}} />);
    fireEvent.change(field(/^Amount/), { target: { value: '10' } });
    fireEvent.change(field(/^Price per g/), { target: { value: '95' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Per g' })); // already selected: 95 must not become 9.5
    expect(field(/^Price per g/).value).toBe('95');
    const total = screen.getByRole('radio', { name: 'Total' });
    fireEvent.click(total);
    fireEvent.click(total); // the second click of a double-click: 950 must not become 9,500
    expect(field(/^Total paid/).value).toBe('950');
    fireEvent.click(screen.getByRole('radio', { name: 'Per g' }));
    expect(field(/^Price per g/).value).toBe('95');
    await save();
    expect(saved.addTx.mock.calls[0][0]).toMatchObject({ quantity: 10, price: 95, currency: 'USD' });
  });

  it('fills the live price of a Syrian pound in dollars with all its digits, at what the exchange charges for it', async () => {
    render(<TxForm open asset={asset({ type: 'cash', name: 'Pounds', symbol: 'SYP', unit: 'SYP' })} onClose={() => {}} />);
    expect((screen.getByLabelText(/^Paid in/) as HTMLSelectElement).value).toBe('USD');
    fireEvent.change(field(/^Amount/), { target: { value: '1,000,000' } });
    // Buying pounds is selling dollars at the market's buy rate: 1 ÷ 153 = 0.0065359…; rounded to $0.0065,
    // a million pounds would cost $6,500 instead of $6,535.95.
    fireEvent.click(screen.getByRole('button', { name: 'Use live price: $0.00653595 / SYP' }));
    expect(field(/^Price per SYP/).value).toBe('0.00653595');
    await save();
    const { quantity, price } = saved.addTx.mock.calls[0][0];
    expect(quantity * price).toBeCloseTo(1_000_000 / 153, 2);
  });

  it('records pounds bought with dollars at what those dollars sold for, so no spread drops out between the two', async () => {
    const pounds = asset({ id: 12, type: 'cash', name: 'Pounds', symbol: 'SYP', unit: 'SYP' });
    // $1,000 sold for pounds at the live price bring SYP 153,000…
    render(<TxForm open asset={dollars} kind="sell" holdingQty={1000} onClose={() => {}} />);
    fireEvent.change(field(/^Amount/), { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('button', { name: /Use live price/ }));
    await save();
    expect(saved.addTx.mock.calls[0][0]).toMatchObject({ kind: 'sell', quantity: 1000, price: 153, currency: 'SYP' });
    cleanup();
    // …and those pounds, recorded as bought with dollars at the live price, cost the same $1,000.
    render(<TxForm open asset={pounds} onClose={() => {}} />);
    fireEvent.change(field(/^Amount/), { target: { value: '153,000' } });
    fireEvent.click(screen.getByRole('button', { name: /Use live price/ }));
    await save();
    const bought = saved.addTx.mock.calls[1][0];
    expect(bought.currency).toBe('USD');
    expect(bought.quantity * bought.price).toBeCloseTo(1000, 1);
    // Selling pounds still gets what the market pays: 1 ÷ 153.5.
    cleanup();
    render(<TxForm open asset={pounds} kind="sell" holdingQty={153_000} onClose={() => {}} />);
    expect(screen.getByRole('button', { name: 'Use live price: $0.00651466 / SYP' })).toBeTruthy();
  });

  describe('today’s price is the one for the side of the trade', () => {
    const side = (name: 'Buy' | 'Sell') => fireEvent.click(screen.getByRole('radio', { name }));

    it('a sale of dollars for pounds opens at what an exchange pays for them (153), a buy at what it asks (153.5)', async () => {
      render(<TxForm open asset={dollars} kind="sell" holdingQty={1000} onClose={() => {}} />);
      expect((screen.getByLabelText(/^Received in/) as HTMLSelectElement).value).toBe('SYP');
      // At 153.5, $1,000 sold would be saved as SYP 153,500: SYP 500 more than the exchange paid.
      expect(field(/^Price per USD/).value).toBe('153');
      fireEvent.change(field(/^Amount/), { target: { value: '1000' } });
      await save();
      expect(saved.addTx.mock.calls[0][0]).toMatchObject({ kind: 'sell', quantity: 1000, price: 153, currency: 'SYP' });
      cleanup();

      render(<TxForm open asset={dollars} onClose={() => {}} />);
      expect(field(/^Price per USD/).value).toBe('153.5');
    });

    it('other cash too, at the Syrian market’s own rates for it', () => {
      addQuotes({ 'syp:EUR': quote('syp:EUR', 166, 166, 167.8) });
      const euros = asset({ id: 13, type: 'cash', name: 'Euros', symbol: 'EUR', unit: 'EUR' });
      render(<TxForm open asset={euros} kind="sell" holdingQty={500} onClose={() => {}} />);
      expect(field(/^Price per EUR/).value).toBe('166');
      cleanup();
      render(<TxForm open asset={euros} onClose={() => {}} />);
      expect(field(/^Price per EUR/).value).toBe('167.8');
    });

    it('is filled again when Buy / Sell changes, while the box still holds the form’s own figure', async () => {
      render(<TxForm open asset={dollars} holdingQty={1000} onClose={() => {}} />);
      side('Sell');
      expect(field(/^Price per USD/).value).toBe('153');
      side('Buy');
      expect(field(/^Price per USD/).value).toBe('153.5');
      // A total worked out from it follows the side as well.
      fireEvent.change(field(/^Amount/), { target: { value: '1000' } });
      fireEvent.click(screen.getByRole('radio', { name: 'Total' }));
      expect(field(/^Total paid/).value).toBe('153500');
      side('Sell');
      expect(field(/^Total received/).value).toBe('153000');
      await save();
      expect(saved.addTx.mock.calls[0][0]).toMatchObject({ kind: 'sell', quantity: 1000, price: 153, currency: 'SYP' });
    });

    it('but a price you typed, or the one saved with an entry, stays as it is', async () => {
      render(<TxForm open asset={dollars} holdingQty={1000} onClose={() => {}} />);
      fireEvent.change(field(/^Price per USD/), { target: { value: '152' } });
      side('Sell');
      expect(field(/^Price per USD/).value).toBe('152');
      cleanup();

      const sold = tx(dollars, { kind: 'sell', quantity: 1000, price: 152.75, currency: 'SYP', usdRate: 152.75, sypRate: 153 });
      render(<TxForm open asset={dollars} tx={sold} onClose={() => {}} />);
      side('Buy');
      expect(field(/^Price per USD/).value).toBe('152.75');
      await save();
      expect(saved.editTx.mock.calls[0][1]).toMatchObject({ kind: 'buy', quantity: 1000, price: 152.75, currency: 'SYP' });
    });

    const spy = asset({ id: 14, type: 'stock', name: 'SPDR S&P 500', symbol: 'SPY', unit: 'share' });
    it.each([
      // Pounds for a gram of 21K: what sellers ask, and what buyers pay.
      ['gold by karat', gold21, /^Price per g/, '15850', '15550'],
      // $700 a share in pounds: at the rate an exchange asks for those dollars, and at the one it pays.
      ['a stock', spy, /^Price per share/, '107450', '107100'],
    ])('%s paid in pounds: “Use live price” gives the price for the side, and so does the switch', (_, a, box, buy, sell) => {
      addQuotes({ 'stock:SPY': quote('stock:SPY', 700) });
      render(<TxForm open asset={a} holdingQty={10} onClose={() => {}} />);
      paidIn('SYP');
      const useLive = () => fireEvent.click(screen.getByRole('button', { name: /Use live price/ }));
      useLive();
      expect(field(box).value).toBe(buy);
      side('Sell');
      expect(field(box).value).toBe(sell);
      useLive(); // the button gives the same figure
      expect(field(box).value).toBe(sell);
      side('Buy');
      expect(field(box).value).toBe(buy);
    });
  });

  it.each([
    ['dollars', 'USD', '$0.0000125', 0.0000125],
    ['pounds', 'SYP', 'SYP 0.00191875', 0.0000125 * 153.5],
  ])('never fills a tiny live price as 0: SHIB paid in %s', async (_, code, shown, live) => {
    addQuotes({ 'crypto:shiba-inu': quote('crypto:shiba-inu', 0.0000125) });
    render(<TxForm open asset={shib} onClose={() => {}} />);
    paidIn(code);
    fireEvent.change(field(/^Amount/), { target: { value: '10000000' } });
    fireEvent.click(screen.getByRole('button', { name: `Use live price: ${shown} / SHIB` }));
    await save();
    expect(saved.addTx.mock.calls[0][0].price).toBeCloseTo(live, 12);
  });

  it('keeps a tiny price precise when a total is switched back to the price per coin', async () => {
    render(<TxForm open asset={shib} onClose={() => {}} />);
    fireEvent.change(field(/^Amount/), { target: { value: '10000000' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Total' }));
    fireEvent.change(field(/^Total paid/), { target: { value: '125' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Per SHIB' }));
    // $125 for 10,000,000 SHIB is $0.0000125 each; 6 decimals would make it $0.000013, 4% more.
    expect(field(/^Price per SHIB/).value).toBe('0.0000125');
    await save();
    expect(saved.addTx.mock.calls[0][0].price).toBe(0.0000125);
  });

  it('edits a 1-satoshi buy: the amount reads 0.00000001 (not 1e-8, which is not a number to type) and saves', async () => {
    const sat = tx(btc, { quantity: 0.00000001, price: 60_000, sypRate: 153.5 });
    render(<TxForm open asset={btc} tx={sat} onClose={() => {}} />);
    expect(field(/^Amount/).value).toBe('0.00000001');
    fireEvent.change(field(/^Notes/), { target: { value: 'one satoshi' } });
    await save();
    expect(screen.queryByText('Enter a number')).toBeNull();
    expect(saved.editTx).toHaveBeenCalledWith(sat.id, expect.objectContaining({ quantity: 0.00000001, price: 60_000, notes: 'one satoshi' }));
  });

  it('shows a tiny saved price in plain digits when editing', () => {
    render(<TxForm open asset={shib} tx={tx(shib, { quantity: 1_000_000_000, price: 0.000000012345 })} onClose={() => {}} />);
    expect(field(/^Price per SHIB/).value).toBe('0.000000012345');
  });

  it('shows big saved amounts as they were saved when editing, without float noise, and saves them back unchanged', async () => {
    const big = tx(shib, { quantity: 150_000_000.33, price: 0.0000125 });
    render(<TxForm open asset={shib} tx={big} onClose={() => {}} />);
    expect(field(/^Amount/).value).toBe('150000000.33'); // not 150000000.33000001
    await save();
    expect(saved.editTx).toHaveBeenCalledWith(big.id, expect.objectContaining({ quantity: 150_000_000.33, price: 0.0000125 }));
    cleanup();

    const land = asset({ id: 11, type: 'manual', name: 'Land', symbol: 'LAND', unit: 'unit', priceCurrency: 'SYP' });
    render(<TxForm open asset={land} tx={tx(land, { price: 120_000_000.07, fees: 99_999_999.99, currency: 'SYP', usdRate: 153, sypRate: 153 })} onClose={() => {}} />);
    expect(field(/^Price per/).value).toBe('120000000.07');
    expect(field(/^Fees/).value).toBe('99999999.99');
  });

  it('switches a big price to a total without float noise', () => {
    render(<TxForm open asset={btc} onClose={() => {}} />);
    fireEvent.change(field(/^Amount/), { target: { value: '100' } });
    fireEvent.change(field(/^Price per/), { target: { value: '95604308.043' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Total' }));
    expect(field(/^Total paid/).value).toBe('9560430804.3'); // not 9560430804.299999
  });

  it('refills today’s rate in old pounds when “Paid in” changes to old pounds', async () => {
    render(<TxForm open asset={dollars} onClose={() => {}} />);
    expect(field(/^Price per USD/).value).toBe('153.5');
    fireEvent.change(field(/^Amount/), { target: { value: '100' } });
    paidIn('SYP_OLD');
    // Kept as 153.5, the price would now be read as old pounds: 1.535 new pounds a dollar, a 9,900% "profit".
    expect(field(/^Price per USD/).value).toBe('15350');
    paidIn('SYP');
    expect(field(/^Price per USD/).value).toBe('153.5');
    paidIn('SYP_OLD');
    await save();
    expect(saved.addTx.mock.calls[0][0]).toMatchObject({ quantity: 100, price: 153.5, currency: 'SYP' });
  });

  it('refills a live price in the new currency when “Paid in” changes', () => {
    render(<TxForm open asset={gold21} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Use live price/ }));
    expect(field(/^Price per g/).value).toBe('103.26');
    paidIn('SYP');
    expect(field(/^Price per g/).value).toBe('15850');
  });

  it('keeps a price you typed when “Paid in” changes', () => {
    render(<TxForm open asset={dollars} onClose={() => {}} />);
    fireEvent.change(field(/^Price per USD/), { target: { value: '15,000' } });
    paidIn('SYP_OLD');
    expect(field(/^Price per USD/).value).toBe('15,000');
  });

  it('refills a total it worked out itself when “Paid in” changes, as it does a price per unit', async () => {
    render(<TxForm open asset={gold21} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use live price: $103.26 / g' }));
    fireEvent.change(field(/^Amount/), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Total' }));
    expect(field(/^Total paid/).value).toBe('1032.6');
    paidIn('SYP');
    // Kept as 1032.6, the 10 g would be saved as bought for SYP 1,032.60 (about $6.73).
    expect(field(/^Total paid/).value).toBe('158500');
    fireEvent.click(screen.getByRole('radio', { name: 'Per g' }));
    expect(field(/^Price per g/).value).toBe('15850');
    paidIn('USD');
    expect(field(/^Price per g/).value).toBe('103.26');
    fireEvent.click(screen.getByRole('radio', { name: 'Total' }));
    paidIn('SYP');
    await save();
    expect(saved.addTx.mock.calls[0][0]).toMatchObject({ quantity: 10, price: 15_850, currency: 'SYP' });
  });

  it('refills a worked-out total between new and old pounds, both ways', async () => {
    render(<TxForm open asset={dollars} onClose={() => {}} />);
    fireEvent.change(field(/^Amount/), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Total' }));
    expect(field(/^Total paid/).value).toBe('15350');
    paidIn('SYP_OLD');
    // Kept as 15350, $100 would be saved as bought for 153.50 new pounds.
    expect(field(/^Total paid/).value).toBe('1535000');
    paidIn('SYP');
    expect(field(/^Total paid/).value).toBe('15350');
    paidIn('SYP_OLD');
    await save();
    expect(saved.addTx.mock.calls[0][0]).toMatchObject({ quantity: 100, price: 153.5, currency: 'SYP' });
  });

  it('keeps a total you typed when “Paid in” changes', async () => {
    render(<TxForm open asset={dollars} onClose={() => {}} />);
    fireEvent.change(field(/^Amount/), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Total' }));
    fireEvent.change(field(/^Total paid/), { target: { value: '1,535,000' } });
    paidIn('SYP_OLD');
    expect(field(/^Total paid/).value).toBe('1,535,000');
    await save();
    expect(saved.addTx.mock.calls[0][0]).toMatchObject({ quantity: 100, price: 153.5, currency: 'SYP' });
  });

  describe('a price the form filled in, with no amount to turn it into a total', () => {
    /** "Use live price" ($103.26 a gram), 10 g, Total (1032.6), then the amount box emptied. */
    const totalThenNoAmount = () => {
      render(<TxForm open asset={gold21} onClose={() => {}} />);
      fireEvent.click(screen.getByRole('button', { name: 'Use live price: $103.26 / g' }));
      fireEvent.change(field(/^Amount/), { target: { value: '10' } });
      fireEvent.click(screen.getByRole('radio', { name: 'Total' }));
      expect(field(/^Total paid/).value).toBe('1032.6');
      fireEvent.change(field(/^Amount/), { target: { value: '' } });
    };

    it('comes back as a price per g when “Paid in” changes', async () => {
      totalThenNoAmount();
      paidIn('SYP');
      fireEvent.change(field(/^Amount/), { target: { value: '10' } });
      await save();
      // Left under "Total paid", today's 15,850 a gram would be read as the total for the 10 g: SYP 1,585 a gram.
      expect(saved.addTx.mock.calls[0][0]).toMatchObject({ quantity: 10, price: 15_850, currency: 'SYP' });
      expect(screen.getByRole('radio', { name: 'Per g' }).getAttribute('aria-checked')).toBe('true');
      expect(field(/^Price per g/).value).toBe('15850');
    });

    it('comes back as today’s price per g when Per g is picked again', async () => {
      totalThenNoAmount();
      fireEvent.click(screen.getByRole('radio', { name: 'Per g' }));
      // Kept as 1032.6, the total of the 10 g would be the price of one gram: 10 times too much.
      expect(field(/^Price per g/).value).toBe('103.26');
      // Still the form's own: filled again for the new currency.
      paidIn('SYP');
      expect(field(/^Price per g/).value).toBe('15850');
      fireEvent.change(field(/^Amount/), { target: { value: '10' } });
      await save();
      expect(saved.addTx.mock.calls[0][0]).toMatchObject({ quantity: 10, price: 15_850, currency: 'SYP' });
    });

    it('is not taken as the total when Total is picked before the amount', async () => {
      render(<TxForm open asset={gold21} onClose={() => {}} />);
      fireEvent.click(screen.getByRole('button', { name: 'Use live price: $103.26 / g' }));
      fireEvent.click(screen.getByRole('radio', { name: 'Total' }));
      // Kept, 103.26 would be the total paid: 10 g typed next would be saved at $10.33 a gram.
      expect(field(/^Total paid/).value).toBe('');
      fireEvent.change(field(/^Amount/), { target: { value: '10' } });
      await save();
      expect(saved.addTx).not.toHaveBeenCalled();
      expect(screen.getByText('Required')).toBeTruthy();
      fireEvent.change(field(/^Total paid/), { target: { value: '1050' } });
      await save();
      expect(saved.addTx.mock.calls[0][0]).toMatchObject({ quantity: 10, price: 105, currency: 'USD' });
      cleanup();

      // The same for today's rate, filled in for dollars bought with pounds.
      render(<TxForm open asset={dollars} onClose={() => {}} />);
      expect(field(/^Price per USD/).value).toBe('153.5');
      fireEvent.click(screen.getByRole('radio', { name: 'Total' }));
      expect(field(/^Total paid/).value).toBe('');
    });

    it('but what you typed is yours: the switch only renames it, and “Paid in” leaves it alone', async () => {
      // A total typed in the price box by mistake, then Total picked to say so.
      render(<TxForm open asset={gold21} onClose={() => {}} />);
      fireEvent.change(field(/^Price per g/), { target: { value: '1050' } });
      fireEvent.click(screen.getByRole('radio', { name: 'Total' }));
      expect(field(/^Total paid/).value).toBe('1050');
      fireEvent.change(field(/^Amount/), { target: { value: '10' } });
      await save();
      expect(saved.addTx.mock.calls[0][0]).toMatchObject({ quantity: 10, price: 105, currency: 'USD' });
      cleanup();

      render(<TxForm open asset={dollars} onClose={() => {}} />);
      fireEvent.change(field(/^Amount/), { target: { value: '100' } });
      fireEvent.click(screen.getByRole('radio', { name: 'Total' }));
      fireEvent.change(field(/^Total paid/), { target: { value: '1,535,000' } });
      fireEvent.change(field(/^Amount/), { target: { value: '' } });
      paidIn('SYP_OLD');
      expect(field(/^Total paid/).value).toBe('1,535,000');
    });

    it('comes back when Per unit is picked again, for the currency and side picked meanwhile', () => {
      render(<TxForm open asset={dollars} holdingQty={1000} onClose={() => {}} />);
      const total = () => fireEvent.click(screen.getByRole('radio', { name: 'Total' }));
      const perUsd = () => fireEvent.click(screen.getByRole('radio', { name: 'Per USD' }));
      total();
      expect(field(/^Total paid/).value).toBe('');
      perUsd();
      expect(field(/^Price per USD/).value).toBe('153.5');

      total();
      paidIn('SYP_OLD');
      expect(field(/^Total paid/).value).toBe('');
      perUsd();
      // Not the 153.5 taken out of the box: in old pounds that is a hundredth of the rate.
      expect(field(/^Price per USD/).value).toBe('15350');

      total();
      fireEvent.click(screen.getByRole('radio', { name: 'Sell' }));
      perUsd();
      expect(field(/^Price per USD/).value).toBe('15300');
      // Still the form's own: filled again for the next currency.
      fireEvent.change(screen.getByLabelText(/^Received in/), { target: { value: 'SYP' } });
      expect(field(/^Price per USD/).value).toBe('153');
    });

    it('but a box the form never filled, or a total you typed in it, stays as it is', () => {
      render(<TxForm open asset={gold21} onClose={() => {}} />);
      fireEvent.click(screen.getByRole('radio', { name: 'Total' }));
      fireEvent.click(screen.getByRole('radio', { name: 'Per g' }));
      expect(field(/^Price per g/).value).toBe('');
      cleanup();

      render(<TxForm open asset={dollars} onClose={() => {}} />);
      fireEvent.click(screen.getByRole('radio', { name: 'Total' }));
      fireEvent.change(field(/^Total paid/), { target: { value: '15350' } });
      fireEvent.click(screen.getByRole('radio', { name: 'Per USD' }));
      expect(field(/^Price per USD/).value).toBe('15350');
    });

    it('keeps Total when the new “Paid in” has no price today: the box is empty either way', () => {
      totalThenNoAmount();
      paidIn('EUR'); // no euro rate yet
      expect(screen.getByRole('radio', { name: 'Total' }).getAttribute('aria-checked')).toBe('true');
      expect(field(/^Total paid/).value).toBe('');
      paidIn('USD');
      expect(field(/^Total paid/).value).toBe('');
      fireEvent.click(screen.getByRole('radio', { name: 'Per g' }));
      expect(field(/^Price per g/).value).toBe('103.26');
    });
  });

  describe('the price saved with an entry you edit, with no amount to turn it into a total', () => {
    const boughtAt100 = () => tx(gold21, { quantity: 10, price: 100 });

    it('is not taken as the total when Total is picked, and comes back with Per g', async () => {
      const entry = boughtAt100();
      render(<TxForm open asset={gold21} tx={entry} onClose={() => {}} />);
      fireEvent.change(field(/^Amount/), { target: { value: '' } });
      fireEvent.click(screen.getByRole('radio', { name: 'Total' }));
      // Kept, 100 would be the total paid: the 10 g typed again would be saved at $10 a gram.
      expect(field(/^Total paid/).value).toBe('');
      fireEvent.change(field(/^Amount/), { target: { value: '10' } });
      await save();
      expect(saved.editTx).not.toHaveBeenCalled();
      expect(screen.getByText('Required')).toBeTruthy();
      fireEvent.click(screen.getByRole('radio', { name: 'Per g' }));
      expect(field(/^Price per g/).value).toBe('100');
      await save();
      expect(saved.editTx).toHaveBeenCalledWith(entry.id, expect.objectContaining({ quantity: 10, price: 100 }));
    });

    it('comes back as the price of one gram after a total was worked out from it and the amount emptied', async () => {
      const entry = boughtAt100();
      render(<TxForm open asset={gold21} tx={entry} onClose={() => {}} />);
      fireEvent.click(screen.getByRole('radio', { name: 'Total' }));
      expect(field(/^Total paid/).value).toBe('1000');
      fireEvent.change(field(/^Amount/), { target: { value: '' } });
      fireEvent.click(screen.getByRole('radio', { name: 'Per g' }));
      // Kept, the total of the 10 g would be the price of one gram: 10 times too much.
      expect(field(/^Price per g/).value).toBe('100');
      fireEvent.change(field(/^Amount/), { target: { value: '10' } });
      await save();
      expect(saved.editTx).toHaveBeenCalledWith(entry.id, expect.objectContaining({ quantity: 10, price: 100 }));
    });

    it('but a price you typed while editing is yours: the switch only renames it', async () => {
      const entry = boughtAt100();
      render(<TxForm open asset={gold21} tx={entry} onClose={() => {}} />);
      fireEvent.change(field(/^Price per g/), { target: { value: '1050' } });
      fireEvent.change(field(/^Amount/), { target: { value: '' } });
      fireEvent.click(screen.getByRole('radio', { name: 'Total' }));
      expect(field(/^Total paid/).value).toBe('1050');
      fireEvent.change(field(/^Amount/), { target: { value: '10' } });
      await save();
      expect(saved.editTx).toHaveBeenCalledWith(entry.id, expect.objectContaining({ quantity: 10, price: 105 }));
    });
  });

  it('fills today’s rate for the new currency when an edited buy changes currency', async () => {
    addQuotes({ 'fx:EUR': quote('fx:EUR', 0.92) });
    const bought = tx(btc, { quantity: 1, price: 50_000, currency: 'USD', usdRate: 1, sypRate: 153 });
    render(<TxForm open asset={btc} tx={bought} onClose={() => {}} />);
    paidIn('EUR');
    // Not 1, the rate of the dollars it was saved in: that would count €50,000 as $50,000.
    expect(field(/^1 USD in EUR/).value).toBe('0.92');
    await save();
    expect(saved.editTx.mock.calls[0][1]).toMatchObject({ currency: 'EUR', price: 50_000, usdRate: 0.92 });
  });

  it('brings back the saved rate when an edited buy goes back to its own currency', () => {
    addQuotes({ 'fx:EUR': quote('fx:EUR', 0.92), 'fx:TRY': quote('fx:TRY', 34.2) });
    render(<TxForm open asset={btc} tx={tx(btc, { price: 46_000, currency: 'EUR', usdRate: 0.95 })} onClose={() => {}} />);
    expect(field(/^1 USD in EUR/).value).toBe('0.95');
    paidIn('TRY');
    expect(field(/^1 USD in TRY/).value).toBe('34.2');
    paidIn('EUR');
    expect(field(/^1 USD in EUR/).value).toBe('0.95');
  });

  it('starts a new currency from today’s rate, even after a rate was typed for the previous one', () => {
    addQuotes({ 'fx:EUR': quote('fx:EUR', 0.92), 'fx:TRY': quote('fx:TRY', 34.2) });
    render(<TxForm open asset={btc} onClose={() => {}} />);
    paidIn('EUR');
    fireEvent.change(field(/^1 USD in EUR/), { target: { value: '0.95' } });
    paidIn('TRY');
    expect(field(/^1 USD in TRY/).value).toBe('34.2');
  });

  describe('a dollar rate you typed or fetched comes back with its currency', () => {
    const buyFor46k = async () => {
      fireEvent.change(field(/^Amount/), { target: { value: '1' } });
      fireEvent.change(field(/^Price per/), { target: { value: '46000' } });
      await save();
    };
    beforeEach(() => addQuotes({ 'fx:EUR': quote('fx:EUR', 0.92), 'fx:TRY': quote('fx:TRY', 34.2) }));

    it('typed, after a look at another currency', async () => {
      render(<TxForm open asset={btc} onClose={() => {}} />);
      paidIn('EUR');
      expect(field(/^1 USD in EUR/).value).toBe('0.92');
      fireEvent.change(field(/^1 USD in EUR/), { target: { value: '0.95' } });
      paidIn('TRY');
      expect(field(/^1 USD in TRY/).value).toBe('34.2');
      paidIn('EUR');
      expect(field(/^1 USD in EUR/).value).toBe('0.95');
      await buyFor46k();
      expect(saved.addTx.mock.calls[0][0]).toMatchObject({ currency: 'EUR', usdRate: 0.95 });
    });

    it('typed, after a slip to dollars', () => {
      render(<TxForm open asset={btc} onClose={() => {}} />);
      paidIn('EUR');
      fireEvent.change(field(/^1 USD in EUR/), { target: { value: '0.95' } });
      paidIn('USD');
      paidIn('EUR');
      expect(field(/^1 USD in EUR/).value).toBe('0.95');
    });

    it('fetched for a back-dated buy', async () => {
      saved.fetchHistoricalUsdRate.mockResolvedValue(0.905);
      render(<TxForm open asset={btc} onClose={() => {}} />);
      fireEvent.change(field(/^Date/), { target: { value: '2026-11-03' } });
      paidIn('EUR');
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Get rate for this date' })));
      expect(saved.fetchHistoricalUsdRate).toHaveBeenCalledWith('2026-11-03', 'EUR');
      expect(field(/^1 USD in EUR/).value).toBe('0.905');
      paidIn('TRY');
      expect(field(/^1 USD in TRY/).value).toBe('34.2');
      paidIn('EUR');
      // Not today's 0.92: the cost in dollars would be that of today, not of 3 November.
      expect(field(/^1 USD in EUR/).value).toBe('0.905');
      await buyFor46k();
      expect(saved.addTx.mock.calls[0][0]).toMatchObject({ date: '2026-11-03', currency: 'EUR', usdRate: 0.905 });
    });

    it('corrected while editing, not the rate saved before', async () => {
      const bought = tx(btc, { date: '2026-11-03', quantity: 1, price: 46_000, currency: 'EUR', usdRate: 0.95, sypRate: 150 });
      render(<TxForm open asset={btc} tx={bought} onClose={() => {}} />);
      fireEvent.change(field(/^1 USD in EUR/), { target: { value: '0.96' } });
      paidIn('TRY');
      expect(field(/^1 USD in TRY/).value).toBe('34.2');
      paidIn('EUR');
      expect(field(/^1 USD in EUR/).value).toBe('0.96');
      await save();
      expect(saved.editTx.mock.calls[0][1]).toMatchObject({ currency: 'EUR', usdRate: 0.96 });
    });

    it('emptied, it starts again from today’s rate', () => {
      render(<TxForm open asset={btc} onClose={() => {}} />);
      paidIn('EUR');
      fireEvent.change(field(/^1 USD in EUR/), { target: { value: '' } });
      paidIn('TRY');
      paidIn('EUR');
      expect(field(/^1 USD in EUR/).value).toBe('0.92');
    });

    /** "Get rate for this date" pressed for euros on 3 November; returns what answers it, later. */
    const askEuroRateOfNov3 = () => {
      let answer: (rate: number) => void = () => {};
      saved.fetchHistoricalUsdRate.mockReturnValue(new Promise<number>((resolve) => (answer = resolve)));
      render(<TxForm open asset={btc} onClose={() => {}} />);
      fireEvent.change(field(/^Date/), { target: { value: '2026-11-03' } });
      paidIn('EUR');
      fireEvent.click(screen.getByRole('button', { name: 'Get rate for this date' }));
      expect(saved.fetchHistoricalUsdRate).toHaveBeenCalledWith('2026-11-03', 'EUR');
      return (rate: number) => act(async () => answer(rate));
    };

    it('fetched, with “Paid in” changed before the answer came: kept for the currency it is for', async () => {
      const answer = askEuroRateOfNov3();
      paidIn('TRY');
      await answer(0.905);
      // Taken as 0.905 lira a dollar, the euro rate would make the cost in dollars 38 times too high.
      expect(field(/^1 USD in TRY/).value).toBe('34.2');
      paidIn('EUR');
      expect(field(/^1 USD in EUR/).value).toBe('0.905');
      await buyFor46k();
      expect(saved.addTx.mock.calls[0][0]).toMatchObject({ date: '2026-11-03', currency: 'EUR', usdRate: 0.905 });
    });

    it('fetched, and its currency picked again before the answer came: filled in', async () => {
      const answer = askEuroRateOfNov3();
      paidIn('TRY');
      paidIn('EUR');
      await answer(0.905);
      expect(field(/^1 USD in EUR/).value).toBe('0.905');
    });

    it('fetched, with the date changed before the answer came: dropped, it is the rate of another day', async () => {
      const answer = askEuroRateOfNov3();
      fireEvent.change(field(/^Date/), { target: { value: '2026-11-05' } });
      await answer(0.905);
      expect(field(/^1 USD in EUR/).value).toBe('0.92');
      paidIn('TRY');
      paidIn('EUR');
      expect(field(/^1 USD in EUR/).value).toBe('0.92');
    });

    it('fetched, with a rate typed before the answer came: the typed one stays', async () => {
      const answer = askEuroRateOfNov3();
      fireEvent.change(field(/^1 USD in EUR/), { target: { value: '0.91' } });
      await answer(0.905);
      expect(field(/^1 USD in EUR/).value).toBe('0.91');
      cleanup();

      // A rate typed for another currency meanwhile does not stop the euro one from coming back with euros.
      const answerToo = askEuroRateOfNov3();
      paidIn('TRY');
      fireEvent.change(field(/^1 USD in TRY/), { target: { value: '34.5' } });
      await answerToo(0.905);
      expect(field(/^1 USD in TRY/).value).toBe('34.5');
      paidIn('EUR');
      expect(field(/^1 USD in EUR/).value).toBe('0.905');
      paidIn('TRY');
      expect(field(/^1 USD in TRY/).value).toBe('34.5');
    });
  });

  it('refuses negative fees and a dollar rate of 0, and says why', async () => {
    render(<TxForm open asset={gold21} onClose={() => {}} />);
    fireEvent.change(field(/^Amount/), { target: { value: '10' } });
    fireEvent.change(field(/^Price per g/), { target: { value: '95' } });
    fireEvent.change(field(/^Making charge/), { target: { value: '-500' } });
    fireEvent.change(field(/^1 USD in Syrian pounds/), { target: { value: '0' } });
    await save();
    expect(saved.addTx).not.toHaveBeenCalled();
    expect(screen.getByText('Must be 0 or more')).toBeTruthy();
    expect(screen.getByText('Must be more than 0')).toBeTruthy();

    // No fees at all is fine.
    fireEvent.change(field(/^Making charge/), { target: { value: '0' } });
    fireEvent.change(field(/^1 USD in Syrian pounds/), { target: { value: '150' } });
    await save();
    expect(saved.addTx.mock.calls[0][0]).toMatchObject({ quantity: 10, price: 95, fees: 0, sypRate: 150 });
  });

  it('refuses a negative price, and a rate of 0 when paying in pounds, and says why', async () => {
    render(<TxForm open asset={gold21} onClose={() => {}} />);
    paidIn('SYP');
    fireEvent.change(field(/^Amount/), { target: { value: '10' } });
    fireEvent.change(field(/^Price per g/), { target: { value: '-15850' } });
    fireEvent.change(field(/^1 USD in Syrian pounds/), { target: { value: '0' } });
    await save();
    expect(saved.addTx).not.toHaveBeenCalled();
    expect(screen.getByText('Must be 0 or more')).toBeTruthy();
    expect(screen.getByText('Must be more than 0')).toBeTruthy();
  });

  describe('a back-dated entry that keeps today’s dollar rate', () => {
    const warning = /^This uses today’s dollar rate/;

    it('is pointed out until the rate of that day is typed', () => {
      render(<TxForm open asset={gold21} onClose={() => {}} />);
      expect(screen.queryByText(warning)).toBeNull();
      fireEvent.change(field(/^Date/), { target: { value: '2026-11-03' } });
      expect(screen.getByText('This uses today’s dollar rate. For an honest profit in pounds, type the rate of Nov 3, 2026.')).toBeTruthy();
      fireEvent.change(field(/^1 USD in Syrian pounds/), { target: { value: '150' } });
      expect(screen.queryByText(warning)).toBeNull();
    });

    it('is not pointed out for today', () => {
      render(<TxForm open asset={gold21} onClose={() => {}} />);
      fireEvent.change(field(/^Date/), { target: { value: '2026-11-03' } });
      expect(screen.getByText(warning)).toBeTruthy();
      fireEvent.change(field(/^Date/), { target: { value: todayLocal() } });
      expect(screen.queryByText(warning)).toBeNull();
    });

    it('says the rate sets the cost in dollars when paid in pounds', () => {
      render(<TxForm open asset={gold21} onClose={() => {}} />);
      paidIn('SYP_OLD');
      fireEvent.change(field(/^Date/), { target: { value: '2025-06-01' } });
      expect(screen.getByText('This uses today’s dollar rate. For an honest profit in dollars, type the rate of Jun 1, 2025.')).toBeTruthy();
    });

    it('is said in Arabic too', () => {
      useStore.setState((s) => ({ settings: { ...s.settings, language: 'ar' } }));
      render(<TxForm open asset={gold21} onClose={() => {}} />);
      fireEvent.change(screen.getByLabelText(/^التاريخ/), { target: { value: '2026-11-03' } });
      expect(screen.getByText('هذا سعر الدولار اليوم. ليكون ربحك بالليرة صحيحاً، اكتب سعره في 3 تشرين الثاني 2026.')).toBeTruthy();
      fireEvent.change(screen.getByLabelText(/^عملة الدفع/), { target: { value: 'SYP' } });
      expect(screen.getByText('هذا سعر الدولار اليوم. ليكون ربحك بالدولار صحيحاً، اكتب سعره في 3 تشرين الثاني 2026.')).toBeTruthy();
    });

    it('is not pointed out when editing: the saved rate is that day’s', () => {
      render(<TxForm open asset={gold21} tx={tx(gold21, { date: '2026-11-03', quantity: 10, price: 95, sypRate: 150 })} onClose={() => {}} />);
      expect(field(/^1 USD in Syrian pounds/).value).toBe('150');
      expect(screen.queryByText(warning)).toBeNull();
    });
  });
});

describe('dates', () => {
  const gold21 = asset({ id: 7, type: 'gold', name: 'Ring', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 0.875 });
  const save = () => act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 7, 12));
  });
  afterEach(() => vi.useRealTimers());

  it('refuses a two-digit year (the browser saves 26 as 0026), so Repeat cannot add a century of months', async () => {
    render(<FlowForm kind="expense" onClose={() => {}} />);
    fireEvent.change(field(/^Date/), { target: { value: '0026-07-12' } });
    fireEvent.change(field(/^Amount/), { target: { value: '70' } });
    fireEvent.click(screen.getByLabelText('Repeat every month on this day'));
    await save();
    expect(screen.getByText('Enter the full year (1900 or later)')).toBeTruthy();
    expect(saved.addRepeatingFlow).not.toHaveBeenCalled();
    expect(saved.addCashFlow).not.toHaveBeenCalled();
  });

  it('refuses an income or expense dated after today', async () => {
    render(<FlowForm kind="expense" onClose={() => {}} />);
    fireEvent.change(field(/^Date/), { target: { value: '2026-12-25' } });
    fireEvent.change(field(/^Amount/), { target: { value: '25' } });
    await save();
    expect(screen.getByText('The date cannot be in the future')).toBeTruthy();
    expect(saved.addCashFlow).not.toHaveBeenCalled();
  });

  it('refuses a buy dated after today or before 1900', async () => {
    render(<TxForm open asset={gold21} onClose={() => {}} />);
    fireEvent.change(field(/^Amount/), { target: { value: '10' } });
    fireEvent.change(field(/^Price per g/), { target: { value: '95' } });
    fireEvent.change(field(/^Date/), { target: { value: '2099-01-01' } });
    await save();
    expect(screen.getByText('The date cannot be in the future')).toBeTruthy();
    fireEvent.change(field(/^Date/), { target: { value: '0026-01-01' } });
    await save();
    expect(screen.getByText('Enter the full year (1900 or later)')).toBeTruthy();
    expect(saved.addTx).not.toHaveBeenCalled();
  });

  it('accepts old dates and today, and the date boxes say which years they take', async () => {
    render(<TxForm open asset={gold21} onClose={() => {}} />);
    expect(field(/^Date/).min).toBe('1900-01-01');
    expect(field(/^Date/).max).toBe('2026-12-07');
    fireEvent.change(field(/^Date/), { target: { value: '1965-03-15' } });
    fireEvent.change(field(/^Amount/), { target: { value: '10' } });
    fireEvent.change(field(/^Price per g/), { target: { value: '2' } });
    await save();
    expect(saved.addTx.mock.calls[0][0]).toMatchObject({ date: '1965-03-15', quantity: 10, price: 2 });
    cleanup();

    render(<FlowForm kind="income" onClose={() => {}} />);
    expect(field(/^Date/).min).toBe('1900-01-01');
    expect(field(/^Date/).value).toBe('2026-12-07');
    fireEvent.change(field(/^Amount/), { target: { value: '900' } });
    await save();
    expect(saved.addCashFlow.mock.calls[0][0]).toMatchObject({ date: '2026-12-07', amount: 900 });
  });
});

describe('editing an entry and changing its currency', () => {
  const entry = (currency: string, usdRate: number) => ({
    id: 5,
    portfolioId: 1,
    kind: 'expense' as const,
    date: '2026-11-01',
    amount: 3400,
    currency,
    category: 'food',
    usdRate,
    sypRate: 153,
    note: '',
    recurringId: null,
    createdAt: '',
  });
  const rateField = (cur: string) => field(new RegExp(`^1 USD in ${cur}`));

  beforeEach(() => {
    useStore.setState((s) => ({ quotes: { ...s.quotes, 'fx:TRY': quote('fx:TRY', 34.2), 'fx:EUR': quote('fx:EUR', 0.92) } }));
  });

  it('fills today’s rate for the new currency instead of keeping the old one (1 USD = 1 TRY)', async () => {
    render(<FlowForm flow={entry('USD', 1)} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText(/^Currency/), { target: { value: 'TRY' } });
    expect(rateField('TRY').value).toBe('34.2');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    expect(saved.editCashFlow.mock.calls[0][1]).toMatchObject({ currency: 'TRY', amount: 3400, usdRate: 34.2 });
  });

  it('does not reuse a Syrian pound rate as the rate of another currency', async () => {
    render(<FlowForm flow={{ ...entry('SYP', 150), amount: 100 }} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText(/^Currency/), { target: { value: 'EUR' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    expect(saved.editCashFlow.mock.calls[0][1]).toMatchObject({ currency: 'EUR', usdRate: 0.92 });
  });

  it('shows the saved rate again when the entry goes back to its own currency', () => {
    render(<FlowForm flow={entry('EUR', 0.9)} onClose={() => {}} />);
    expect(rateField('EUR').value).toBe('0.9');
    fireEvent.change(screen.getByLabelText(/^Currency/), { target: { value: 'TRY' } });
    expect(rateField('TRY').value).toBe('34.2');
    fireEvent.change(screen.getByLabelText(/^Currency/), { target: { value: 'EUR' } });
    expect(rateField('EUR').value).toBe('0.9');
  });

  it('brings back a rate typed for a currency after a look at another, new or edited', async () => {
    const pick = (code: string) => fireEvent.change(screen.getByLabelText(/^Currency/), { target: { value: code } });
    render(<FlowForm kind="expense" onClose={() => {}} />);
    pick('EUR');
    expect(rateField('EUR').value).toBe('0.92');
    fireEvent.change(rateField('EUR'), { target: { value: '0.95' } });
    pick('TRY');
    expect(rateField('TRY').value).toBe('34.2');
    pick('EUR');
    // Not today's 0.92 again: the rate typed for this expense.
    expect(rateField('EUR').value).toBe('0.95');
    fireEvent.change(field(/^Amount/), { target: { value: '25' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    expect(saved.addCashFlow.mock.calls[0][0]).toMatchObject({ currency: 'EUR', amount: 25, usdRate: 0.95 });
    cleanup();

    render(<FlowForm flow={entry('EUR', 0.9)} onClose={() => {}} />);
    fireEvent.change(rateField('EUR'), { target: { value: '0.91' } });
    pick('USD');
    pick('EUR');
    expect(rateField('EUR').value).toBe('0.91');
  });
});

describe('asset form', () => {
  it('keeps a gold lira worn as jewelry as jewelry when only its notes are edited', async () => {
    const lira = asset({ id: 11, type: 'gold', name: 'Pendant', symbol: 'XAU', unit: 'coin', unitGrams: 7.216, purity: 22 / 24, form: 'jewelry' });
    render(<AssetForm open asset={lira} onClose={() => {}} />);
    expect((screen.getByLabelText(/^Kind/) as HTMLSelectElement).value).toBe('jewelry');
    fireEvent.change(screen.getByLabelText(/^Notes/), { target: { value: 'from my mother' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' })));
    expect(saved.editAsset.mock.calls[0][1]).toMatchObject({ form: 'jewelry', unit: 'coin', unitGrams: 7.216, notes: 'from my mother' });
  });

  it('still makes a lira a 22K coin when the user picks it as the unit', () => {
    render(<AssetForm open onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /^Gold/ }));
    expect((screen.getByLabelText(/^Kind/) as HTMLSelectElement).value).toBe('jewelry');
    fireEvent.change(screen.getByLabelText(/^Unit/), { target: { value: 'ottoman' } });
    expect((screen.getByLabelText(/^Kind/) as HTMLSelectElement).value).toBe('coin');
    expect((screen.getByLabelText(/^Karat/) as HTMLSelectElement).value).toBe('22');
  });
});

describe('form errors for screen readers', () => {
  it('a refused save marks the field, ties the error to it, and puts the cursor there', async () => {
    render(<FlowForm kind="expense" onClose={() => {}} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    const amount = field(/^Amount/);
    expect(amount.getAttribute('aria-invalid')).toBe('true');
    const described = (amount.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent);
    expect(described).toContain('Required');
    expect(document.activeElement).toBe(amount);
    // Fields without a problem are not marked.
    expect(field(/^Date/).getAttribute('aria-invalid')).toBeNull();
  });

  it('names the income / expense switch', () => {
    render(<FlowForm kind="expense" onClose={() => {}} />);
    expect(screen.getByRole('radiogroup', { name: 'Entry type' })).toBeTruthy();
  });

  const gold21 = asset({ id: 7, type: 'gold', name: 'Ring', symbol: 'XAU', unit: 'g', unitGrams: 1, purity: 0.875 });
  const setLanguage = (language: 'en' | 'ar') => useStore.setState((s) => ({ settings: { ...s.settings, language } }));
  /** Save pressed the way a keyboard or screen-reader user does: the button has the focus, then it is activated. */
  const pressSave = async (name = 'Save') => {
    const button = screen.getByRole('button', { name });
    button.focus();
    await act(async () => fireEvent.click(button));
  };

  it.each([
    ['en', 'Transaction type', 'Price entered as'],
    ['ar', 'نوع العملية', 'طريقة إدخال السعر'],
  ] as const)('names the buy / sell form’s switches (%s)', (language, kind, mode) => {
    setLanguage(language);
    render(<TxForm open asset={gold21} onClose={() => {}} />);
    expect(screen.getByRole('radiogroup', { name: kind })).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: mode })).toBeTruthy();
    // The price box keeps its own label: the switch beside it does not take it over.
    expect(screen.getByRole('textbox', { name: language === 'en' ? 'Price per g' : 'سعر الوحدة (غ)' })).toBeTruthy();
  });

  it('a refused buy puts the cursor on the field to fix, and again on a second try', async () => {
    setLanguage('ar');
    render(<TxForm open asset={gold21} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText(/^الكمية/), { target: { value: '10' } });
    const price = screen.getByLabelText(/^سعر الوحدة/) as HTMLInputElement;
    fireEvent.change(price, { target: { value: '-1,500' } });
    for (let i = 0; i < 2; i++) {
      await pressSave('حفظ');
      expect(screen.getByText('يجب أن يكون صفراً أو أكثر')).toBeTruthy();
      expect(document.activeElement).toBe(price);
    }
    expect(saved.addTx).not.toHaveBeenCalled();
    // An empty form: the first field to fix.
    cleanup();
    setLanguage('en');
    render(<TxForm open asset={gold21} onClose={() => {}} />);
    await pressSave();
    expect(document.activeElement).toBe(field(/^Amount/));
  });

  it('the alert, budget and emergency fund forms put the cursor on the field to fix too, every time', async () => {
    const twice = async (box: () => HTMLElement) => {
      for (let i = 0; i < 2; i++) {
        await pressSave();
        expect(box().getAttribute('aria-invalid')).toBe('true');
        expect(document.activeElement).toBe(box());
      }
    };
    render(<AlertForm onClose={() => {}} defaultTarget="syp:USD" />);
    fireEvent.change(field(/^Price \(SYP\)/), { target: { value: '' } });
    await twice(() => field(/^Price \(SYP\)/));
    expect(saved.addAlert).not.toHaveBeenCalled();
    cleanup();

    render(<BudgetForm onClose={() => {}} />);
    await twice(() => field(/^Spending limit per month/));
    expect(saved.saveSettings).not.toHaveBeenCalled();
    cleanup();

    render(<EmergencyForm onClose={() => {}} />);
    fireEvent.click(screen.getByRole('radio', { name: 'My own amount' }));
    await twice(() => field(/^Spending per month/));
    expect(saved.saveSettings).not.toHaveBeenCalled();
  });

  it('the PIN form puts the cursor on the PIN to fix', async () => {
    useStore.setState({ lock: { ...NO_LOCK } });
    render(<AppLockCard />);
    fireEvent.click(screen.getByRole('button', { name: 'Turn on app lock' }));
    fireEvent.change(field(/^New PIN/), { target: { value: '1234' } });
    fireEvent.change(field(/^Repeat the new PIN/), { target: { value: '1235' } });
    const dialog = screen.getByRole('dialog', { name: 'Turn on app lock' });
    const turnOn = within(dialog).getByRole('button', { name: 'Turn on app lock' });
    turnOn.focus();
    await act(async () => fireEvent.click(turnOn));
    expect(screen.getByText('The two PINs are not the same.')).toBeTruthy();
    expect(document.activeElement).toBe(field(/^Repeat the new PIN/));
    expect(saved.enableLock).not.toHaveBeenCalled();
  });
});

describe('undo', () => {
  it('shows an Undo button that runs once and closes the message', async () => {
    const undo = vi.fn(async () => {});
    render(<Toaster />);
    act(() => toastUndo('Entry deleted', 'Undo', undo));
    expect(screen.getByText('Entry deleted')).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Undo' })));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Entry deleted')).toBeNull();
  });
});
