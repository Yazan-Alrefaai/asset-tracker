// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { useStore as Store } from './store';

let useStore: typeof Store;

/** A new start of a window: fresh modules (the store too), the same browser storage. */
async function fresh() {
  vi.resetModules();
  ({ useStore } = await import('./store'));
  return import('./privacy');
}

const otherTab = (value: string | null, key = 'asset-tracker:privacy') =>
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: value }));

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  vi.doUnmock('../lib/platform');
  vi.doUnmock('@tauri-apps/api/event');
});

describe('browser demo', () => {
  it('shows numbers at first, and keeps them hidden after a reload once hidden', async () => {
    let privacy = await fresh();
    await privacy.initPrivacy();
    expect(useStore.getState().privacy).toBe(false);
    privacy.setPrivacy(true);
    expect(useStore.getState().privacy).toBe(true);

    privacy = await fresh();
    await privacy.initPrivacy();
    expect(useStore.getState().privacy).toBe(true);
    privacy.setPrivacy(false);

    privacy = await fresh();
    await privacy.initPrivacy();
    expect(useStore.getState().privacy).toBe(false);
  });

  it('follows another tab (a pop-out or the main window) that hides or shows numbers', async () => {
    await (await fresh()).initPrivacy();
    otherTab('1');
    expect(useStore.getState().privacy).toBe(true);
    otherTab('{}', 'asset-tracker:ui'); // other saved things change too
    expect(useStore.getState().privacy).toBe(true);
    otherTab('0');
    expect(useStore.getState().privacy).toBe(false);
  });
});

describe('desktop app', () => {
  it('tells the other windows with an event, and follows theirs', async () => {
    const heard: ((e: { payload: boolean }) => void)[] = [];
    const emit = vi.fn(async (_event: string, _payload: boolean) => {});
    vi.doMock('../lib/platform', () => ({ isTauri: true, isMac: true }));
    vi.doMock('@tauri-apps/api/event', () => ({
      emit,
      listen: async (_event: string, cb: (e: { payload: boolean }) => void) => {
        heard.push(cb);
        return () => {};
      },
    }));
    const privacy = await fresh();
    await privacy.initPrivacy();
    expect(heard).toHaveLength(1);

    privacy.setPrivacy(true);
    await vi.waitFor(() => expect(emit).toHaveBeenCalledWith('privacy-changed', true));
    expect(localStorage.getItem('asset-tracker:privacy')).toBe('1'); // a widget opened later starts hidden

    heard[0]({ payload: false }); // another window shows numbers again
    expect(useStore.getState().privacy).toBe(false);
  });

  it('does not miss numbers hidden in another window while this one starts listening', async () => {
    vi.doMock('../lib/platform', () => ({ isTauri: true, isMac: true }));
    vi.doMock('@tauri-apps/api/event', () => ({
      emit: async () => {},
      listen: async () => {
        // The main window hides numbers now: its event went out before this window was listening.
        localStorage.setItem('asset-tracker:privacy', '1');
        return () => {};
      },
    }));
    await (await fresh()).initPrivacy();
    expect(useStore.getState().privacy).toBe(true);
  });
});
