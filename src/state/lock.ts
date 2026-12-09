/**
 * App lock, as the screens use it. The desktop app keeps the lock in Rust (PIN hash, wrong tries,
 * locked or not, Touch ID) and tells every window when it changes. The browser demo has a stand-in
 * that behaves the same way, kept in this browser's storage, without Touch ID.
 */
import {
  asLockError,
  FREE_TRIES,
  idleTooLong,
  MAX_WAIT_SECONDS,
  NO_LOCK,
  normalizePin,
  validPin,
  waitAfter,
  type LockError,
  type LockStatus,
} from '../lib/lock';
import { isTauri } from '../lib/platform';
import { useStore } from './store';

interface Backend {
  status(): Promise<LockStatus>;
  enable(pin: string, biometric: boolean): Promise<LockStatus>;
  changePin(current: string, pin: string): Promise<LockStatus>;
  disable(current: string): Promise<LockStatus>;
  setBiometric(on: boolean): Promise<LockStatus>;
  lockNow(): Promise<LockStatus>;
  unlockPin(pin: string): Promise<LockStatus>;
  unlockBiometric(reason: string, fallback: string): Promise<LockStatus>;
  forgotPin(reason: string): Promise<LockStatus>;
  onChange(cb: (s: LockStatus) => void): Promise<() => void>;
}

// ---------- desktop app ----------

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const core = await import('@tauri-apps/api/core');
  return core.invoke<T>(cmd, args);
}

const desktop: Backend = {
  status: () => invoke('lock_status'),
  enable: (pin, biometric) => invoke('lock_enable', { pin, biometric }),
  changePin: (current, pin) => invoke('lock_change_pin', { current, pin }),
  disable: (current) => invoke('lock_disable', { current }),
  setBiometric: (on) => invoke('lock_set_biometric', { on }),
  lockNow: () => invoke('lock_now'),
  unlockPin: (pin) => invoke('lock_unlock_pin', { pin }),
  unlockBiometric: (reason, fallback) => invoke('lock_unlock_biometric', { reason, fallback }),
  forgotPin: (reason) => invoke('lock_forgot_pin', { reason }),
  onChange: async (cb) => {
    const { listen } = await import('@tauri-apps/api/event');
    return listen<LockStatus>('lock-changed', (e) => cb(e.payload));
  },
};

// ---------- browser demo stand-in ----------

const STORE_KEY = 'asset-tracker:lock';
/** "1" while the demo is locked, so pop-out widgets (other tabs) can follow. */
const LOCKED_KEY = 'asset-tracker:locked';
const ITERATIONS = 150_000;

interface Saved {
  salt: string;
  hash: string;
  failures: number;
  /** ms since 1970 */
  waitUntil: number;
}

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(pin: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: ITERATIONS }, key, 256);
  return b64(new Uint8Array(bits));
}

function readSaved(): Saved | null {
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as Saved | null;
    return v && typeof v.hash === 'string' && typeof v.salt === 'string' ? v : null;
  } catch {
    return null;
  }
}

function writeSaved(v: Saved | null): void {
  if (v) localStorage.setItem(STORE_KEY, JSON.stringify(v));
  else localStorage.removeItem(STORE_KEY);
}

const demoLocked = () => localStorage.getItem(LOCKED_KEY) === '1';
function setDemoLocked(on: boolean): void {
  localStorage.setItem(LOCKED_KEY, on ? '1' : '0');
}

/**
 * A wait is never longer than the longest one. One that ends further away means the clock was set back
 * during it: it then ends that long from now, and is saved like that so every later look agrees
 * (lock.rs does the same).
 */
function clampWait(s: Saved): Saved {
  const latest = Date.now() + MAX_WAIT_SECONDS * 1000;
  if (s.waitUntil <= latest) return s;
  const next = { ...s, waitUntil: latest };
  writeSaved(next);
  return next;
}

function demoStatus(): LockStatus {
  const saved = readSaved();
  if (!saved) return { ...NO_LOCK };
  const s = clampWait(saved);
  return {
    enabled: true,
    locked: demoLocked(),
    biometric: false,
    biometricAvailable: false,
    waitSeconds: Math.min(MAX_WAIT_SECONDS, Math.max(0, Math.ceil((s.waitUntil - Date.now()) / 1000))),
    triesLeft: s.failures >= FREE_TRIES ? 1 : FREE_TRIES - s.failures,
  };
}

const fail = (code: LockError['code'], more: Partial<LockError> = {}): LockError => ({ code, waitSeconds: 0, triesLeft: 0, ...more });

async function demoCheck(pin: string): Promise<void> {
  const saved = readSaved();
  if (!saved) throw fail('not-enabled');
  const s = clampWait(saved);
  const wait = Math.ceil((s.waitUntil - Date.now()) / 1000);
  if (wait > 0) throw fail('wait', { waitSeconds: Math.min(wait, MAX_WAIT_SECONDS) });
  const p = normalizePin(pin);
  if (validPin(p) && (await derive(p, unb64(s.salt))) === s.hash) {
    writeSaved({ ...s, failures: 0, waitUntil: 0 });
    return;
  }
  const failures = s.failures + 1;
  const w = waitAfter(failures);
  writeSaved({ ...s, failures, waitUntil: w ? Date.now() + w * 1000 : 0 });
  throw w ? fail('wait', { waitSeconds: w }) : fail('wrong-pin', { triesLeft: FREE_TRIES - failures });
}

const listeners = new Set<(s: LockStatus) => void>();
const tell = (): LockStatus => {
  const s = demoStatus();
  listeners.forEach((cb) => cb(s));
  return s;
};

const browser: Backend = {
  status: async () => demoStatus(),
  enable: async (pin) => {
    const p = normalizePin(pin);
    if (!validPin(p)) throw fail('bad-pin');
    if (readSaved()) throw fail('already-enabled');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    writeSaved({ salt: b64(salt), hash: await derive(p, salt), failures: 0, waitUntil: 0 });
    setDemoLocked(false);
    return tell();
  },
  changePin: async (current, pin) => {
    const p = normalizePin(pin);
    if (!validPin(p)) throw fail('bad-pin');
    if (demoLocked()) throw fail('locked');
    await demoCheck(current);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    writeSaved({ salt: b64(salt), hash: await derive(p, salt), failures: 0, waitUntil: 0 });
    return tell();
  },
  disable: async (current) => {
    if (demoLocked()) throw fail('locked');
    await demoCheck(current);
    writeSaved(null);
    setDemoLocked(false);
    return tell();
  },
  setBiometric: async () => {
    throw fail('unavailable');
  },
  lockNow: async () => {
    if (readSaved()) setDemoLocked(true);
    return tell();
  },
  unlockPin: async (pin) => {
    await demoCheck(pin);
    setDemoLocked(false);
    return tell();
  },
  unlockBiometric: async () => {
    throw fail('unavailable');
  },
  forgotPin: async () => {
    throw fail('unavailable');
  },
  onChange: async (cb) => {
    listeners.add(cb);
    // Pop-out widgets are other tabs: they follow through storage events.
    const onStorage = (e: StorageEvent) => {
      if (e.key === LOCKED_KEY || e.key === STORE_KEY) cb(demoStatus());
    };
    window.addEventListener('storage', onStorage);
    return () => {
      listeners.delete(cb);
      window.removeEventListener('storage', onStorage);
    };
  },
};

const backend: Backend = isTauri ? desktop : browser;

// ---------- what the screens call ----------

let lastActivity = Date.now();
const set = (s: LockStatus): LockStatus => {
  useStore.setState({ lock: s });
  return s;
};

/** Runs a lock action; errors come back as a LockError (with the newest status saved first). */
async function run(action: () => Promise<LockStatus>): Promise<LockStatus> {
  try {
    return set(await action());
  } catch (e) {
    try {
      set(await backend.status());
    } catch {
      /* keep the last known status */
    }
    throw asLockError(e);
  }
}

/**
 * Reads the lock at start-up and follows its changes. The main window of the browser demo starts
 * locked when a PIN is set, like the desktop app does. If the lock cannot be read at all (it always
 * can in a working app), the app opens rather than locking its owner out.
 */
export async function initLock(main: boolean): Promise<void> {
  try {
    if (main && !isTauri) setDemoLocked(readSaved() != null);
    set(await backend.status());
  } catch {
    set({ ...NO_LOCK });
    return;
  }
  try {
    await backend.onChange((s) => {
      if (s.locked === false && useStore.getState().lock?.locked) lastActivity = Date.now();
      set(s);
    });
  } catch {
    /* Keep the status already read: a missing listener must never open a locked app. */
  }
}

export const enableLock = (pin: string, biometric: boolean) => run(() => backend.enable(normalizePin(pin), biometric));
export const changeLockPin = (current: string, pin: string) => run(() => backend.changePin(normalizePin(current), normalizePin(pin)));
export const disableLock = (current: string) => run(() => backend.disable(normalizePin(current)));
export const setLockBiometric = (on: boolean) => run(() => backend.setBiometric(on));
export const lockNow = () => run(() => backend.lockNow());

export async function unlockWithPin(pin: string): Promise<LockStatus> {
  const s = await run(() => backend.unlockPin(normalizePin(pin)));
  lastActivity = Date.now();
  return s;
}

export async function unlockWithBiometric(reason: string, fallback: string): Promise<LockStatus> {
  const s = await run(() => backend.unlockBiometric(reason, fallback));
  lastActivity = Date.now();
  return s;
}

export async function forgotPin(reason: string): Promise<LockStatus> {
  const s = await run(() => backend.forgotPin(reason));
  lastActivity = Date.now();
  return s;
}

/**
 * The L of Cmd/Ctrl+L: the letter L on any Latin layout, wherever it sits, and the key in L's place on
 * layouts that type another script there (with the Arabic layout, Ctrl+L arrives as "م" on Windows).
 */
const isLockKey = (e: KeyboardEvent) => e.key.toLowerCase() === 'l' || (e.code === 'KeyL' && !/^[a-z]$/i.test(e.key));

/**
 * Main window: locks after the chosen minutes without use (checked against the clock, so it also
 * works after the computer slept), and on Cmd/Ctrl+L. Returns a function that stops watching.
 */
export function startAutoLock(): () => void {
  // WebKit (the Mac app) also sends a pointer move when the page changes under a pointer that has not
  // moved, for example on going to another page. Nobody is using the app then, and counting it would
  // lock the app later than chosen: only a move to another spot counts.
  let pointer = '';
  const touch = (e: Event) => {
    if (e.type === 'pointermove') {
      const { screenX, screenY } = e as MouseEvent;
      if (`${screenX},${screenY}` === pointer) return;
      pointer = `${screenX},${screenY}`;
    }
    lastActivity = Date.now();
  };
  const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
  for (const e of events) window.addEventListener(e, touch, { passive: true, capture: true });
  const onKey = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && isLockKey(e)) {
      const lock = useStore.getState().lock;
      if (lock?.enabled && !lock.locked) {
        e.preventDefault();
        void lockNow();
      }
    }
  };
  window.addEventListener('keydown', onKey);
  const id = setInterval(() => {
    const { lock, settings } = useStore.getState();
    if (lock?.enabled && !lock.locked && idleTooLong(lastActivity, Date.now(), settings.lockAfter)) void lockNow().catch(() => {});
  }, 10_000);
  return () => {
    for (const e of events) window.removeEventListener(e, touch, { capture: true });
    window.removeEventListener('keydown', onKey);
    clearInterval(id);
  };
}
