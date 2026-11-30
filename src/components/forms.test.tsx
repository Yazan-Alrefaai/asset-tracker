// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../lib/settings';
import { asset } from '../lib/test-fixtures';
import { useStore } from '../state/store';

// Forms call these to save; record the calls instead of touching a database.
const saved = vi.hoisted(() => ({ addCashFlow: vi.fn(), editCashFlow: vi.fn(), addTx: vi.fn(), editTx: vi.fn(), addRepeatingFlow: vi.fn() }));
vi.mock('../state/actions', () => ({
  addCashFlow: saved.addCashFlow,
  editCashFlow: saved.editCashFlow,
  addTx: saved.addTx,
  editTx: saved.editTx,
}));
vi.mock('../state/recurring', () => ({ addRepeatingFlow: saved.addRepeatingFlow }));

const { FlowForm } = await import('./FlowForm');
const { TxForm } = await import('./TxForm');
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
