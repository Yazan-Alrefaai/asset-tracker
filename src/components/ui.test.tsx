// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../state/store';
import { Modal, Toaster } from './ui';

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
});
