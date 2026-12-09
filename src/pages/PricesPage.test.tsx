// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Quote } from '../lib/model';
import { DEFAULT_SETTINGS } from '../lib/settings';
import { useStore } from '../state/store';

vi.mock('../state/actions', () => ({ saveSettings: vi.fn() }));
vi.mock('../state/widgets', () => ({ openWidget: vi.fn() }));
vi.mock('../state/prices', () => ({ refreshPrices: vi.fn() }));
vi.mock('../state/lock', () => ({ lockNow: vi.fn() }));

const { PricesPage } = await import('./PricesPage');
const { saveSettings } = await import('../state/actions');

beforeEach(() => vi.mocked(saveSettings).mockClear());
afterEach(cleanup);

type Lang = 'en' | 'ar';
const L = {
  en: { own: 'Use my own rate', buy: 'Buy rate (they pay you)', sell: 'Sell rate (you pay)', save: 'Save rate' },
  ar: { own: 'استخدم سعري الخاص', buy: 'سعر الشراء (يدفعونه لك)', sell: 'سعر المبيع (تدفعه أنت)', save: 'حفظ السعر' },
};

const box = (which: 'buy' | 'sell', lang: Lang = 'en') => screen.getByLabelText(L[lang][which]) as HTMLInputElement;

/** The Prices page with "Use my own rate" ticked and the two rate boxes filled in. */
function setup(buy: string, sell: string, lang: Lang = 'en') {
  useStore.setState({ settings: { ...DEFAULT_SETTINGS, language: lang }, quotes: {}, privacy: false });
  render(<PricesPage />);
  fireEvent.click(screen.getByRole('checkbox', { name: L[lang].own }));
  fireEvent.change(box('buy', lang), { target: { value: buy } });
  fireEvent.change(box('sell', lang), { target: { value: sell } });
}

/** Save rate pressed the way a keyboard or screen-reader user does: the button has the focus, then it is activated. */
async function pressSave(lang: Lang = 'en') {
  const button = screen.getByRole('button', { name: L[lang].save });
  button.focus();
  await act(async () => fireEvent.click(button));
}

describe('prices page: your own exchange rate', () => {
  it('saves the buy and sell rates typed (a comma is the decimal point)', async () => {
    setup('150', '153,5');
    await pressSave();
    expect(saveSettings).toHaveBeenCalledWith({ sypSource: 'manual', sypManualBuy: 150, sypManualSell: 153.5 });
  });

  it('takes an empty sell box as the same rate both ways', async () => {
    setup('150', '');
    await pressSave();
    expect(saveSettings).toHaveBeenCalledWith({ sypSource: 'manual', sypManualBuy: 150, sypManualSell: 150 });
    expect(box('sell').getAttribute('aria-invalid')).toBeNull();
  });

  it('refuses a sell rate it cannot read instead of saving the buy rate as the sell rate', async () => {
    setup('150', '153..5');
    for (let i = 0; i < 2; i++) {
      await pressSave();
      // It used to save 150 as the sell rate too, with no message.
      expect(saveSettings).not.toHaveBeenCalled();
      expect(screen.getByText('Enter a number')).toBeTruthy();
      expect(box('sell').getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(box('sell'));
    }
    expect(box('sell').value).toBe('153..5');
    expect(box('buy').getAttribute('aria-invalid')).toBeNull();
  });

  it('says when the buy rate cannot be read instead of doing nothing', async () => {
    setup('abc', '153.5');
    await pressSave();
    expect(saveSettings).not.toHaveBeenCalled();
    expect(box('buy').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(box('buy'));
    // The message is read out with the box, not only shown under it.
    const described = (box('buy').getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent);
    expect(described).toContain('Enter a number');
  });

  it('says the buy rate is needed when its box is empty', async () => {
    setup('', '153.5');
    await pressSave();
    expect(saveSettings).not.toHaveBeenCalled();
    expect(screen.getByText('Required')).toBeTruthy();
    expect(document.activeElement).toBe(box('buy'));
  });

  it.each([
    ['buy', '0', '153.5'],
    ['buy', '-150', '153.5'],
    ['sell', '150', '0'],
    ['sell', '150', '-153.5'],
  ] as const)('refuses a %s rate that is not more than 0 (buy %s, sell %s)', async (which, buy, sell) => {
    setup(buy, sell);
    await pressSave();
    expect(saveSettings).not.toHaveBeenCalled();
    expect(screen.getByText('Must be more than 0')).toBeTruthy();
    expect(box(which).getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(box(which));
  });

  it('with both boxes wrong, says so under each and puts the cursor in the first', async () => {
    setup('abc', '0');
    await pressSave();
    expect(saveSettings).not.toHaveBeenCalled();
    expect(screen.getByText('Enter a number')).toBeTruthy();
    expect(screen.getByText('Must be more than 0')).toBeTruthy();
    expect(document.activeElement).toBe(box('buy'));
  });

  it('saves once the rate is fixed, and the message goes', async () => {
    setup('150', '153..5');
    await pressSave();
    expect(screen.getByText('Enter a number')).toBeTruthy();
    fireEvent.change(box('sell'), { target: { value: '153.5' } });
    await pressSave();
    expect(saveSettings).toHaveBeenCalledWith({ sypSource: 'manual', sypManualBuy: 150, sypManualSell: 153.5 });
    expect(screen.queryByText('Enter a number')).toBeNull();
    expect(box('sell').getAttribute('aria-invalid')).toBeNull();
  });

  it('drops the messages when you go back to sp-today’s rate', async () => {
    setup('abc', '');
    await pressSave();
    expect(screen.getByText('Enter a number')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Use my own rate' }));
    expect(saveSettings).toHaveBeenCalledWith({ sypSource: 'sptoday' });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Use my own rate' }));
    expect(box('buy').value).toBe('abc');
    expect(screen.queryByText('Enter a number')).toBeNull();
    expect(box('buy').getAttribute('aria-invalid')).toBeNull();
  });

  it('says it in Arabic too', async () => {
    // "١٥٣٫٥٫٠": two Arabic decimal points.
    setup('١٥٠', '١٥٣٫٥٫٠', 'ar');
    await pressSave('ar');
    expect(saveSettings).not.toHaveBeenCalled();
    expect(screen.getByText('أدخل رقماً')).toBeTruthy();
    expect(document.activeElement).toBe(box('sell', 'ar'));
    fireEvent.change(box('sell', 'ar'), { target: { value: '٠' } });
    await pressSave('ar');
    expect(screen.getByText('يجب أن يكون أكبر من صفر')).toBeTruthy();
    expect(saveSettings).not.toHaveBeenCalled();
  });
});

describe('prices page: markets card', () => {
  const quote = (key: string, price: number, extra: Record<string, unknown>): Quote => ({
    key,
    price,
    bid: null,
    ask: null,
    currency: 'USD',
    source: 'test',
    asOf: null,
    fetchedAt: '2026-12-09T08:00:00Z',
    extra,
  });

  function showMarkets(quotes: Quote[]) {
    useStore.setState({ settings: { ...DEFAULT_SETTINGS, language: 'en' }, quotes: Object.fromEntries(quotes.map((q) => [q.key, q])), privacy: false });
    render(<PricesPage />);
  }

  /** The 24-hour change shown on the row of `symbol` (BTC, SPY). */
  const changeOn = (symbol: string) => within(screen.getByText(symbol).closest('li') as HTMLElement).getByText(/%/);

  it('shows a change that rounds to 0.00% plain, neither green nor red', () => {
    showMarkets([
      quote('crypto:bitcoin', 60_000, { change24h: 0.004 }), // up 0.004% in a day
      quote('crypto:ethereum', 3_000, { change24h: -0.003 }),
      quote('stock:SPY', 700.02, { prevClose: 700 }), // up 0.0029% since yesterday's close
      quote('stock:QQQ', 699.98, { prevClose: 700 }),
    ]);
    for (const symbol of ['BTC', 'ETH', 'SPY', 'QQQ']) {
      expect(changeOn(symbol).textContent, symbol).toBe('0.00%');
      // It was green (or red) for a change it shows as none.
      expect(changeOn(symbol).className, symbol).not.toMatch(/text-pos|text-neg/);
      expect(changeOn(symbol).className, symbol).toContain('text-muted');
    }
  });

  it('still colours every change that reads as one, down to 0.01%', () => {
    showMarkets([
      quote('crypto:bitcoin', 60_000, { change24h: 0.006 }),
      quote('crypto:ethereum', 3_000, { change24h: -2.5 }),
      quote('stock:SPY', 716.7, { prevClose: 710 }),
      quote('stock:QQQ', 699.93, { prevClose: 700 }),
    ]);
    for (const [symbol, shown, colour] of [
      ['BTC', '+0.01%', 'text-pos'],
      ['ETH', '-2.50%', 'text-neg'],
      ['SPY', '+0.94%', 'text-pos'],
      ['QQQ', '-0.01%', 'text-neg'],
    ]) {
      expect(changeOn(symbol).textContent, symbol).toBe(shown);
      expect(changeOn(symbol).className, symbol).toContain(colour);
    }
  });
});
