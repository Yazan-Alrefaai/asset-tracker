// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LockError } from '../lib/lock';
import type { useStore as Store } from './store';

let useStore: typeof Store;

/** A new start of the app: fresh modules (the store too), the same browser storage. */
async function fresh() {
  vi.resetModules();
  ({ useStore } = await import('./store'));
  return import('./lock');
}

const err = async (p: Promise<unknown>): Promise<LockError> => {
  try {
    await p;
  } catch (e) {
    return e as LockError;
  }
  throw new Error('expected an error');
};

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => vi.useRealTimers());

describe('browser stand-in', () => {
  it('starts open with no PIN, and keeps only a hash of the PIN', async () => {
    const lock = await fresh();
    await lock.initLock(true);
    expect(useStore.getState().lock).toMatchObject({ enabled: false, locked: false });
    await lock.enableLock('١٢٣٤', false);
    expect(useStore.getState().lock).toMatchObject({ enabled: true, locked: false });
    const saved = localStorage.getItem('asset-tracker:lock') ?? '';
    expect(saved).not.toContain('1234');
    expect(JSON.parse(saved)).toMatchObject({ failures: 0 });
  });

  it('starts locked after a reload when a PIN is set, and opens with the same PIN in Latin digits', async () => {
    await (await fresh()).enableLock('٤٣٢١', false);
    const lock = await fresh();
    await lock.initLock(true);
    expect(useStore.getState().lock?.locked).toBe(true);
    await lock.unlockWithPin('4321');
    expect(useStore.getState().lock?.locked).toBe(false);
  });

  it('counts wrong PINs, then makes you wait', async () => {
    const lock = await fresh();
    await lock.enableLock('2468', false);
    await lock.lockNow();
    for (let left = 4; left >= 1; left--) expect(await err(lock.unlockWithPin('0000'))).toMatchObject({ code: 'wrong-pin', triesLeft: left });
    expect(await err(lock.unlockWithPin('0000'))).toMatchObject({ code: 'wait', waitSeconds: 30 });
    // Even the right PIN waits.
    expect(await err(lock.unlockWithPin('2468'))).toMatchObject({ code: 'wait' });
    expect(useStore.getState().lock).toMatchObject({ locked: true });
    expect(useStore.getState().lock?.waitSeconds).toBeGreaterThan(0);
  });

  it('needs the current PIN to change or remove it', async () => {
    const lock = await fresh();
    await lock.enableLock('1111', false);
    expect(await err(lock.changeLockPin('9999', '2222'))).toMatchObject({ code: 'wrong-pin' });
    await lock.changeLockPin('1111', '2222');
    expect(await err(lock.disableLock('1111'))).toMatchObject({ code: 'wrong-pin' });
    await lock.disableLock('2222');
    expect(useStore.getState().lock).toMatchObject({ enabled: false, locked: false });
    expect(localStorage.getItem('asset-tracker:lock')).toBeNull();
  });

  it('ends a wait after at most 5 minutes when the clock is set back during it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const T = Date.parse('2026-12-07T10:00:00Z');
    vi.setSystemTime(T);
    const lock = await fresh();
    await lock.enableLock('2468', false);
    await lock.lockNow();
    for (let i = 0; i < 4; i++) await err(lock.unlockWithPin('0000'));
    expect(await err(lock.unlockWithPin('0000'))).toMatchObject({ code: 'wait', waitSeconds: 30 });
    // The clock is corrected one hour back (NTP or by hand): the lock screen says 5 minutes...
    vi.setSystemTime(T - 3600_000);
    await lock.initLock(true);
    expect(useStore.getState().lock?.waitSeconds).toBe(300);
    const saved = JSON.parse(localStorage.getItem('asset-tracker:lock') ?? '{}');
    expect(saved.waitUntil).toBeLessThanOrEqual(T - 3600_000 + 300_000);
    // ...and after those 5 minutes the right PIN opens.
    vi.setSystemTime(T - 3600_000 + 301_000);
    await lock.unlockWithPin('2468');
    expect(useStore.getState().lock?.locked).toBe(false);
  });

  it('refuses short PINs and has no Touch ID', async () => {
    const lock = await fresh();
    expect(await err(lock.enableLock('12', false))).toMatchObject({ code: 'bad-pin' });
    await lock.enableLock('1234', false);
    await lock.lockNow();
    expect(await err(lock.unlockWithBiometric('r', 'f'))).toMatchObject({ code: 'unavailable' });
    expect(await err(lock.forgotPin('r'))).toMatchObject({ code: 'unavailable' });
  });

  it('locks by itself after the chosen minutes without use, and with Ctrl+L', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const lock = await fresh();
    await lock.enableLock('1234', false);
    useStore.setState((s) => ({ settings: { ...s.settings, lockAfter: 5 } }));
    const stop = lock.startAutoLock();
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    window.dispatchEvent(new Event('pointerdown')); // still in use
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(useStore.getState().lock?.locked).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000 + 10_000);
    expect(useStore.getState().lock?.locked).toBe(true);
    await lock.unlockWithPin('1234');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', ctrlKey: true }));
    await vi.waitFor(() => expect(useStore.getState().lock?.locked).toBe(true));
    stop();
  });

  it('does not count a pointer move that stays in place, as WebKit sends when the page changes under it', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const lock = await fresh();
    await lock.enableLock('1234', false);
    useStore.setState((s) => ({ settings: { ...s.settings, lockAfter: 5 } }));
    const stop = lock.startAutoLock();
    const pointerAt = (x: number, y: number) => window.dispatchEvent(new MouseEvent('pointermove', { screenX: x, screenY: y }));
    pointerAt(100, 200);
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    pointerAt(150, 200); // moved: still in use
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(useStore.getState().lock?.locked).toBe(false);
    pointerAt(150, 200); // the page changed under a pointer nobody touched
    await vi.advanceTimersByTimeAsync(60_000 + 10_000);
    expect(useStore.getState().lock?.locked).toBe(true);
    stop();
  });
});

describe('lock shortcut', () => {
  it('locks with Ctrl+L on an Arabic keyboard layout too', async () => {
    const lock = await fresh();
    await lock.enableLock('1234', false);
    const stop = lock.startAutoLock();
    // With the Arabic layout the L key types "م", even with Ctrl held (Windows).
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'م', code: 'KeyL', ctrlKey: true }));
    await vi.waitFor(() => expect(useStore.getState().lock?.locked).toBe(true));
    await lock.unlockWithPin('1234');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'م', code: 'KeyL', metaKey: true }));
    await vi.waitFor(() => expect(useStore.getState().lock?.locked).toBe(true));
    stop();
  });

  it('follows the letter L, not its place, on Latin layouts', async () => {
    const lock = await fresh();
    await lock.enableLock('1234', false);
    const stop = lock.startAutoLock();
    // Dvorak: the key where QWERTY has L types "n", and L sits where QWERTY has P.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', code: 'KeyL', ctrlKey: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'م', code: 'KeyL', ctrlKey: true, altKey: true }));
    await new Promise((r) => setTimeout(r, 20));
    expect(useStore.getState().lock?.locked).toBe(false);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', code: 'KeyP', ctrlKey: true }));
    await vi.waitFor(() => expect(useStore.getState().lock?.locked).toBe(true));
    stop();
  });
});

describe('start-up', () => {
  it('stays locked when following changes fails', async () => {
    await (await fresh()).enableLock('1234', false);
    const lock = await fresh();
    const add = vi.spyOn(window, 'addEventListener').mockImplementationOnce(() => {
      throw new Error('no events');
    });
    await lock.initLock(true);
    add.mockRestore();
    expect(useStore.getState().lock).toMatchObject({ enabled: true, locked: true });
  });
});
