// @vitest-environment jsdom
// What the asset form says under the weight of a coin or your own value when it cannot save them: the
// same words as the other forms ("Required", "Enter a number", "Must be more than 0").
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../lib/settings';
import { useStore } from '../state/store';

// The form calls these to save; record the calls instead of touching a database.
const saved = vi.hoisted(() => ({ addAsset: vi.fn(), editAsset: vi.fn() }));
vi.mock('../state/actions', () => ({ addAsset: saved.addAsset, editAsset: saved.editAsset }));

const { AssetForm } = await import('./AssetForm');

type Lang = 'en' | 'ar';
const L = {
  en: {
    gold: /^Gold/,
    other: /^Other assets/,
    unit: /^Unit/,
    name: /^Name/,
    grams: /^Weight of one piece/,
    value: /^Value of one unit/,
    ownPrice: 'Use my own price instead of the live price',
    create: 'Add asset',
  },
  ar: {
    gold: /^الذهب/,
    other: /^أصول أخرى/,
    unit: /^الوحدة/,
    name: /^الاسم/,
    grams: /^وزن القطعة الواحدة/,
    value: /^قيمة الوحدة الواحدة/,
    ownPrice: 'استخدم سعري الخاص بدلاً من السعر المباشر',
    create: 'إضافة الأصل',
  },
};

beforeEach(() => {
  saved.addAsset.mockReset().mockResolvedValue(7);
  saved.editAsset.mockReset();
});
afterEach(cleanup);

/** A new asset of this type, past the "What do you want to add?" step. */
function start(type: 'gold' | 'other', lang: Lang = 'en') {
  useStore.setState({
    settings: { ...DEFAULT_SETTINGS, language: lang, mainCurrency: 'USD' },
    portfolios: [{ id: 1, name: '', kind: 'personal', sortOrder: 0 }],
    toasts: [],
  });
  render(<AssetForm open onClose={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: L[lang][type] }));
}

/** Gold, as "Other coin or piece", whose weight is typed in its own box. */
function startCoin(lang: Lang = 'en') {
  start('gold', lang);
  fireEvent.change(box(L[lang].unit), { target: { value: 'custom-coin' } });
}

const box = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;

/** The text read out with a box (what its aria-describedby points at), as a screen reader says it. */
const said = (input: HTMLElement) =>
  (input.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent);

async function create(lang: Lang = 'en') {
  await act(async () => fireEvent.click(screen.getByRole('button', { name: L[lang].create })));
}

const CASES = [
  ['', 'Required'],
  ['   ', 'Required'],
  ['abc', 'Enter a number'],
  ['8..5', 'Enter a number'],
  ['0', 'Must be more than 0'],
  ['-8', 'Must be more than 0'],
] as const;

describe('asset form: a weight or a value it cannot save', () => {
  it.each(CASES)('the weight of one piece: "%s" says "%s"', async (typed, message) => {
    startCoin();
    fireEvent.change(box(L.en.grams), { target: { value: typed } });
    await create();
    expect(saved.addAsset).not.toHaveBeenCalled();
    // It said "Must be more than 0" for an empty box and for text it cannot read.
    expect(said(box(L.en.grams))).toEqual([message]);
    expect(box(L.en.grams).getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(box(L.en.grams));
  });

  it.each(CASES)('your own value of one unit: "%s" says "%s"', async (typed, message) => {
    start('other');
    fireEvent.change(box(L.en.name), { target: { value: 'House' } });
    fireEvent.change(box(L.en.value), { target: { value: typed } });
    await create();
    expect(saved.addAsset).not.toHaveBeenCalled();
    expect(said(box(L.en.value))).toEqual([message]);
    expect(box(L.en.value).getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(box(L.en.value));
  });

  it('saves the weight and your own value once both read as numbers more than 0', async () => {
    startCoin();
    fireEvent.change(box(L.en.grams), { target: { value: '7,5' } });
    fireEvent.click(screen.getByRole('checkbox', { name: L.en.ownPrice }));
    fireEvent.change(box(L.en.value), { target: { value: '104' } });
    await create();
    expect(saved.addAsset).toHaveBeenCalledTimes(1);
    expect(saved.addAsset.mock.calls[0][0]).toMatchObject({ unit: 'coin', unitGrams: 7.5, useManualPrice: true, manualPrice: 104 });
  });

  it('says it in Arabic too', async () => {
    startCoin('ar');
    // "٨٫٥٫٠": two Arabic decimal points.
    for (const [typed, message] of [
      ['', 'مطلوب'],
      ['٨٫٥٫٠', 'أدخل رقماً'],
      ['٠', 'يجب أن يكون أكبر من صفر'],
    ]) {
      fireEvent.change(box(L.ar.grams), { target: { value: typed } });
      await create('ar');
      expect(said(box(L.ar.grams)), typed).toContain(message);
    }
    expect(saved.addAsset).not.toHaveBeenCalled();
  });
});

describe('asset form: your own price and cash', () => {
  it('an own price ticked for gold does not follow you to Cash after Back (cash has no box to clear it)', async () => {
    start('gold');
    fireEvent.click(screen.getByRole('checkbox', { name: L.en.ownPrice }));
    fireEvent.change(box(L.en.value), { target: { value: '104' } });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: /^Cash & currencies/ }));
    // Cash offers no own price, so neither the tick box nor its value box is shown...
    expect(screen.queryByRole('checkbox', { name: L.en.ownPrice })).toBeNull();
    expect(screen.queryByLabelText(L.en.value)).toBeNull();
    await create();
    // ...and none is saved: the dollars are worth the exchange rate, not 104.
    expect(saved.addAsset).toHaveBeenCalledTimes(1);
    expect(saved.addAsset.mock.calls[0][0]).toMatchObject({ type: 'cash', useManualPrice: false, manualPrice: null });
  });

  it('going Back to gold brings the ticked own price back', async () => {
    start('gold');
    fireEvent.click(screen.getByRole('checkbox', { name: L.en.ownPrice }));
    fireEvent.change(box(L.en.value), { target: { value: '104' } });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: /^Cash & currencies/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: L.en.gold }));
    fireEvent.change(box(L.en.name), { target: { value: 'Ring' } });
    await create();
    expect(saved.addAsset.mock.calls[0][0]).toMatchObject({ type: 'gold', useManualPrice: true, manualPrice: 104 });
  });
});
