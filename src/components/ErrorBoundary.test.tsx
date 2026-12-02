// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../lib/settings';
import { useStore } from '../state/store';
import { crashDetails, ErrorBoundary } from './ErrorBoundary';

function Boom({ explode }: { explode: boolean }) {
  if (explode) throw new Error('price list missing');
  return <p>page is fine</p>;
}

beforeEach(() => {
  useStore.setState({ settings: { ...DEFAULT_SETTINGS, language: 'en' }, toasts: [] });
  vi.spyOn(console, 'error').mockImplementation(() => {}); // React logs caught errors
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('crash screen', () => {
  it('replaces a broken page with a calm message instead of a blank window', () => {
    render(
      <ErrorBoundary>
        <Boom explode />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'This page hit a problem' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
  });

  it('copies details for a bug report', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(
      <ErrorBoundary>
        <Boom explode />
      </ErrorBoundary>,
    );
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy details' })));
    const text = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(text).toMatch(/^Asset Tracker \d+\.\d+\.\d+/);
    expect(text).toContain('Error: price list missing');
    expect(useStore.getState().toasts.map((t) => t.text)).toContain('Copied');
  });

  it('starts fresh when the page changes (a new key)', () => {
    const { rerender } = render(
      <ErrorBoundary key="cashflow">
        <Boom explode />
      </ErrorBoundary>,
    );
    expect(screen.queryByText('page is fine')).toBeNull();
    rerender(
      <ErrorBoundary key="dashboard">
        <Boom explode={false} />
      </ErrorBoundary>,
    );
    expect(screen.getByText('page is fine')).toBeTruthy();
  });

  it('builds a short report without personal data', () => {
    const e = new Error('boom');
    const report = crashDetails(e, '\n    at Dashboard\n    at Layout');
    expect(report.split('\n')[1]).toBe('Error: boom');
    expect(report).toContain('at Dashboard');
  });
});
