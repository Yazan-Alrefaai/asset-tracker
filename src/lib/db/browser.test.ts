// @vitest-environment jsdom
/**
 * Browser demo (sql.js): the database lives in localStorage, written a moment after each change. A reload or
 * a closed tab must not lose what was just saved, and a full storage must not fail silently.
 */
import initSqlJs from 'sql.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewCashFlow } from '../model';

const KEY = 'asset-tracker:browser-db';

const bread: NewCashFlow = { portfolioId: 1, kind: 'expense', date: '2026-12-07', amount: 70, currency: 'USD', category: 'food', usdRate: 1, sypRate: null, note: 'خبز' };

/**
 * The app as a fresh page would open it: new modules, the database read back from localStorage. (sql.js is
 * loaded the Node way; the app's own loader asks Vite for the wasm file's web address.)
 */
async function openApp() {
  vi.resetModules();
  const db = await import('./index');
  const repo = await import('./repo');
  const conn = await db.openStoredDb(await initSqlJs());
  await (await import('./migrations')).migrate(conn);
  return { db, repo, conn };
}

/** What the browser does to the old page when the user reloads or closes the tab. */
function leavePage(): void {
  window.dispatchEvent(new Event('pagehide'));
}

function hidePage(): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
  delete (document as { visibilityState?: unknown }).visibilityState;
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('saving the browser demo', () => {
  it('an expense saved right before a reload is still there after reopening the app', async () => {
    const { repo, conn } = await openApp();
    await vi.waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull()); // earlier changes are saved
    // From here on the old page's timers never run: it is reloaded before they fire.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await repo.insertCashFlow(conn, bread);
    leavePage();
    vi.useRealTimers();

    const again = await openApp();
    expect((await again.repo.loadAll(again.conn)).cashflows).toContainEqual(expect.objectContaining({ amount: 70, note: 'خبز' }));
  });

  it('saves at once when the page is hidden (another app in front, or a phone locking)', async () => {
    const { repo, conn } = await openApp();
    await vi.waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull());
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await repo.insertCashFlow(conn, bread);
    hidePage();
    vi.useRealTimers();

    const again = await openApp();
    expect((await again.repo.loadAll(again.conn)).cashflows).toHaveLength(1);
  });

  it('says when this browser cannot save (storage full), and stops saying it once saving works again', async () => {
    const { db, repo, conn } = await openApp();
    const told = vi.fn();
    db.onBrowserSaveFailedChange(told);
    await vi.waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull());
    expect(db.browserSaveFailed()).toBe(false);

    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    });
    await repo.insertCashFlow(conn, bread);
    leavePage();
    expect(db.browserSaveFailed()).toBe(true);
    expect(told).toHaveBeenCalledTimes(1);
    // The change is still on screen, just not saved.
    expect((await repo.loadAll(conn)).cashflows).toHaveLength(1);

    full.mockRestore();
    await repo.insertCashFlow(conn, { ...bread, note: 'tea' });
    leavePage();
    expect(db.browserSaveFailed()).toBe(false);
    expect(told).toHaveBeenCalledTimes(2);
  });

  it('a change that could not be saved is saved when the page is hidden or left once there is room again, with no new change', async () => {
    const { db, repo, conn } = await openApp();
    await vi.waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull());
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    });
    await repo.insertCashFlow(conn, bread);
    leavePage();
    expect(db.browserSaveFailed()).toBe(true);

    full.mockRestore(); // room again, e.g. another tab cleared some
    hidePage();
    expect(db.browserSaveFailed()).toBe(false);
    const again = await openApp();
    expect((await again.repo.loadAll(again.conn)).cashflows).toContainEqual(expect.objectContaining({ amount: 70, note: 'خبز' }));
  });
});

describe('popping out a widget in the browser demo', () => {
  it('saves a change made just before, so the widget, which opens with the saved copy, has it', async () => {
    const { db, repo, conn } = await openApp();
    await vi.waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull());
    // The 300 ms save never comes before the widget opens (as on a busy machine).
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await repo.insertCashFlow(conn, bread);
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const { openWidget } = await import('../../state/widgets');
    await openWidget('prices');
    expect(open).toHaveBeenCalledTimes(1);
    vi.useRealTimers();

    // What the widget reads: a fresh page on the saved copy (the old page is still open, nothing was left).
    const widget = await openApp();
    expect((await widget.repo.loadAll(widget.conn)).cashflows).toContainEqual(expect.objectContaining({ note: 'خبز' }));
    expect(db.browserSaveFailed()).toBe(false);
  });

  it('a widget popped out at the very first start finds the tables, before the first save would have come', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await openApp();
    expect(localStorage.getItem(KEY)).toBeNull(); // nothing saved yet
    vi.spyOn(window, 'open').mockImplementation(() => null);
    const { openWidget } = await import('../../state/widgets');
    await openWidget('total', 0);
    vi.useRealTimers();
    expect(localStorage.getItem(KEY)).not.toBeNull();
    const widget = await openApp();
    await expect(widget.repo.loadAll(widget.conn)).resolves.toBeTruthy();
  });
});

describe('saving a moment after the last change', () => {
  it('writes once for a burst of changes, 300 ms after the last one', async () => {
    vi.useFakeTimers();
    const { saveLater } = await import('./index');
    const save = vi.fn();
    const saver = saveLater(save);
    saver.changed();
    vi.advanceTimersByTime(200);
    saver.changed();
    vi.advanceTimersByTime(299);
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('writes at once when flushed, and only when something changed', async () => {
    vi.useFakeTimers();
    const { saveLater } = await import('./index');
    const save = vi.fn();
    const saver = saveLater(save);
    saver.flush();
    expect(save).not.toHaveBeenCalled();
    saver.changed();
    saver.flush();
    expect(save).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000); // the timer that was waiting does not write it again
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('tries a save that failed again at the next flush, until one works', async () => {
    vi.useFakeTimers();
    const { saveLater } = await import('./index');
    const works = [false, false, true];
    const save = vi.fn(() => works.shift() ?? true);
    const saver = saveLater(save);
    saver.changed();
    vi.advanceTimersByTime(300);
    expect(save).toHaveBeenCalledTimes(1); // failed
    saver.flush();
    expect(save).toHaveBeenCalledTimes(2); // failed again
    saver.flush();
    expect(save).toHaveBeenCalledTimes(3); // worked
    saver.flush();
    expect(save).toHaveBeenCalledTimes(3); // nothing left to save
  });
});
