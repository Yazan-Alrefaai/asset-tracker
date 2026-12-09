// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../state/store';
import { Field, Modal, NumberInput, Segmented, Toaster } from './ui';

afterEach(cleanup);

function Opener({ onClose }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  const [n, setN] = useState(0);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        open
      </button>
      <Modal
        open={open}
        title="Add buy"
        // A new function every render, like the real pages pass.
        onClose={() => {
          onClose?.();
          setOpen(false);
        }}
        footer={<button type="button">Save</button>}
      >
        <input aria-label="amount" />
        <button type="button" onClick={() => setN(n + 1)}>
          rerender {n}
        </button>
      </Modal>
    </>
  );
}

describe('dialog', () => {
  it('has an accessible name and focuses the first field', () => {
    render(<Opener />);
    fireEvent.click(screen.getByText('open'));
    expect(screen.getByRole('dialog', { name: 'Add buy' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('amount'));
  });

  it('keeps the cursor where it is when the page re-renders (the price-update bug)', () => {
    render(<Opener />);
    fireEvent.click(screen.getByText('open'));
    const save = screen.getByText('Save');
    save.focus();
    // Re-render the parent: before the fix this moved focus back to the first field.
    fireEvent.click(screen.getByText(/rerender/));
    save.focus();
    fireEvent.click(screen.getByText(/rerender 1/));
    expect(document.activeElement).toBe(save);
  });

  it('keeps Tab inside the dialog, both ways', () => {
    render(<Opener />);
    fireEvent.click(screen.getByText('open'));
    const dialog = screen.getByRole('dialog');
    const close = screen.getByRole('button', { name: /close/i });
    const save = screen.getByText('Save');
    save.focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(save);
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('closes on Escape and gives focus back to the button that opened it', () => {
    const onClose = vi.fn();
    render(<Opener onClose={onClose} />);
    const opener = screen.getByText('open');
    opener.focus();
    fireEvent.click(opener);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe('segmented choice', () => {
  it('reports a click on another option, but not on the one already selected', () => {
    const onChange = vi.fn();
    render(
      <Segmented
        value="unit"
        onChange={onChange}
        options={[
          { value: 'unit', label: 'Per g' },
          { value: 'total', label: 'Total' },
        ]}
      />,
    );
    // Handlers often convert something (the buy form rescales the price), so a second click must not run them again.
    fireEvent.click(screen.getByRole('radio', { name: 'Per g' }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: 'Total' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('total');
  });
});

describe('toasts', () => {
  it('announces messages, and errors as alerts', () => {
    render(<Toaster />);
    act(() => {
      useStore.setState({
        toasts: [
          { id: 1, text: 'Saved', kind: 'ok' },
          { id: 2, text: 'Could not save', kind: 'error' },
        ],
      });
    });
    expect(screen.getByRole('status').textContent).toContain('Saved');
    expect(screen.getByRole('alert').textContent).toContain('Could not save');
    act(() => useStore.setState({ toasts: [] }));
  });

  it('show the words without your amounts while numbers are hidden, for a toast that has them', () => {
    render(<Toaster />);
    act(() => {
      useStore.setState({
        privacy: false,
        toasts: [
          { id: 1, text: 'Spent $450.00 this month.', hidden: 'Spent ••••• this month.', kind: 'ok' },
          { id: 2, text: 'Entry deleted', kind: 'ok' },
        ],
      });
    });
    const shown = () => screen.getAllByRole('status').map((el) => el.textContent);
    expect(shown()).toEqual(['Spent $450.00 this month.', 'Entry deleted']);
    act(() => useStore.setState({ privacy: true }));
    expect(shown()).toEqual(['Spent ••••• this month.', 'Entry deleted']);
    act(() => useStore.setState({ privacy: false }));
    expect(shown()).toEqual(['Spent $450.00 this month.', 'Entry deleted']);
    act(() => useStore.setState({ toasts: [] }));
  });
});

describe('form fields', () => {
  /** The text a control's aria-describedby points at. */
  const description = (el: HTMLElement) =>
    (el.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent)
      .join(' | ');
  const amount = (props: { hint?: string; error?: string }) => (
    <Field label="Amount" {...props}>
      {(id) => <NumberInput id={id} />}
    </Field>
  );

  it('ties the hint, and then the error, to the control, and marks it invalid only with an error', () => {
    const { rerender } = render(amount({ hint: 'In dollars' }));
    const input = screen.getByLabelText('Amount');
    expect(description(input)).toBe('In dollars');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    rerender(amount({ hint: 'In dollars', error: 'Required' }));
    expect(description(input)).toBe('Required');
    expect(input.getAttribute('aria-invalid')).toBe('true');
  });

  it('points at nothing when there is neither a hint nor an error', () => {
    render(amount({}));
    expect(screen.getByLabelText('Amount').getAttribute('aria-describedby')).toBeNull();
  });

  it('names the option group inside it by its label, but not a switch placed beside the label', () => {
    const options = [
      { value: 'above', label: 'Above' },
      { value: 'below', label: 'Below' },
    ];
    render(
      <Field label="Notify me when it goes" aside={<Segmented size="sm" value="above" onChange={() => {}} options={options} />}>
        {() => <Segmented value="above" onChange={() => {}} options={options} />}
      </Field>,
    );
    expect(screen.getAllByRole('radiogroup')).toHaveLength(2);
    expect(screen.getAllByRole('radiogroup', { name: 'Notify me when it goes' })).toHaveLength(1);
  });

  it('lets an option group with no label above it carry its own name', () => {
    render(<Segmented aria-label="Entry type" value="income" onChange={() => {}} options={[{ value: 'income', label: 'Income' }]} />);
    expect(screen.getByRole('radiogroup', { name: 'Entry type' })).toBeTruthy();
  });
});

describe('a number box shows how it read what was typed', () => {
  /** A number box in a Field, typed into like the forms do (the box sits in a row with a button, as the USD rate does). */
  function Amount() {
    const [value, setValue] = useState('');
    return (
      <Field label="Amount" hint="In dollars">
        {(id) => (
          <div className="flex gap-2">
            <NumberInput id={id} value={value} onChange={(e) => setValue(e.target.value)} />
            <button type="button">Fetch</button>
          </div>
        )}
      </Field>
    );
  }
  const readLines = () => screen.queryAllByText(/^Read as /).map((p) => p.textContent);
  const description = (el: HTMLElement) =>
    (el.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent)
      .join(' | ');

  it('shows the number in plain digits under the box when it has separators or Arabic digits', () => {
    render(<Amount />);
    const input = screen.getByLabelText('Amount');
    fireEvent.change(input, { target: { value: '٢٫٥' } });
    expect(readLines()).toEqual(['Read as 2.5']);
    // Under the whole row, not squeezed in beside the button; and read out with the hint.
    expect(screen.getByText('Read as 2.5').parentElement).toBe(screen.getByText('In dollars').parentElement);
    expect(description(input)).toBe('Read as 2.5 | In dollars');
    fireEvent.change(input, { target: { value: '2,500' } });
    expect(readLines()).toEqual(['Read as 2500']);
    fireEvent.change(input, { target: { value: '2,5' } });
    expect(readLines()).toEqual(['Read as 2.5']);
  });

  it('shows nothing for a plain number, or for text that is not a number', () => {
    render(<Amount />);
    const input = screen.getByLabelText('Amount');
    for (const typed of ['2.5', '1,2,3', 'abc', '']) {
      fireEvent.change(input, { target: { value: typed } });
      expect(readLines(), typed).toEqual([]);
      expect(description(input), typed).toBe('In dollars');
    }
  });

  it('never repeats what a hidden box holds, such as a PIN typed in Arabic digits', () => {
    render(<Field label="PIN">{(id) => <NumberInput id={id} type="password" value="١٢٣٤" onChange={() => {}} />}</Field>);
    expect(readLines()).toEqual([]);
    expect(document.body.textContent).not.toContain('1234');
  });

  it('keeps the number left-to-right inside Arabic text, so a minus never jumps to its end', () => {
    act(() => useStore.setState((s) => ({ settings: { ...s.settings, language: 'ar' } })));
    try {
      render(<Amount />);
      fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '-٢٫٥' } });
      expect(screen.getByText(/^يُقرأ على أنه/).textContent).toBe('يُقرأ على أنه \u2066-2.5\u2069');
    } finally {
      act(() => useStore.setState((s) => ({ settings: { ...s.settings, language: 'en' } })));
    }
  });
});
