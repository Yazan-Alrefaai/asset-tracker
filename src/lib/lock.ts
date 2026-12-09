/**
 * App lock: rules shared by the lock screen, the Settings section and the browser demo's stand-in.
 * In the desktop app the PIN is checked and kept (as an Argon2id hash) by the Rust side; these
 * functions only shape what is typed and decide when to lock. Pure functions.
 */

export interface LockStatus {
  /** A PIN is set. */
  enabled: boolean;
  locked: boolean;
  /** Unlock with Touch ID is turned on. */
  biometric: boolean;
  /** This computer has Touch ID with a finger enrolled. */
  biometricAvailable: boolean;
  /** Seconds before another PIN may be tried (after too many wrong ones). */
  waitSeconds: number;
  triesLeft: number;
}

export type LockErrorCode =
  | 'bad-pin'
  | 'wrong-pin'
  | 'wait'
  | 'locked'
  | 'not-enabled'
  | 'already-enabled'
  | 'fallback'
  | 'cancel'
  | 'unavailable'
  | 'failed'
  | 'io';

export interface LockError {
  code: LockErrorCode;
  waitSeconds: number;
  triesLeft: number;
  detail?: string;
}

export const NO_LOCK: LockStatus = { enabled: false, locked: false, biometric: false, biometricAvailable: false, waitSeconds: 0, triesLeft: 5 };

export const PIN_MIN = 4;
export const PIN_MAX = 12;
/** Wrong PINs allowed before a wait (the desktop app counts them the same way). */
export const FREE_TRIES = 5;
/** The longest wait after wrong PINs, in seconds (the desktop app uses the same). */
export const MAX_WAIT_SECONDS = 300;

/** Minutes without use before the app locks itself; 0 = only when the window is closed. */
export const LOCK_AFTER = [1, 5, 15, 30, 60, 0] as const;
export type LockAfter = (typeof LOCK_AFTER)[number];
export const DEFAULT_LOCK_AFTER: LockAfter = 5;

export function isLockAfter(v: unknown): v is LockAfter {
  return (LOCK_AFTER as readonly unknown[]).includes(v);
}

/**
 * Arabic-Indic (٠–٩) and Persian (۰–۹) digits become 0–9 and spaces go, so a PIN typed on an Arabic
 * keyboard matches the same PIN typed on a Latin one.
 */
export function normalizePin(pin: string): string {
  return pin
    .replace(/\s+/g, '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

/** 4 to 12 digits (after normalizing). */
export function validPin(pin: string): boolean {
  const p = normalizePin(pin);
  return p.length >= PIN_MIN && p.length <= PIN_MAX && /^\d+$/.test(p);
}

/** Seconds to wait after `failures` wrong PINs in a row: none for the first 4, then 30 s doubling to 5 min. */
export function waitAfter(failures: number): number {
  if (failures < FREE_TRIES) return 0;
  return Math.min(30 * 2 ** Math.min(failures - FREE_TRIES, 10), MAX_WAIT_SECONDS);
}

/** True when the app has been left alone long enough to lock itself. */
export function idleTooLong(lastActivity: number, now: number, lockAfter: LockAfter): boolean {
  return lockAfter > 0 && now - lastActivity >= lockAfter * 60_000;
}

/** Reads an error from the desktop app or the stand-in; anything else counts as "failed". */
export function asLockError(e: unknown): LockError {
  if (e && typeof e === 'object' && 'code' in e && typeof (e as LockError).code === 'string') {
    const x = e as Partial<LockError>;
    return { code: x.code as LockErrorCode, waitSeconds: Number(x.waitSeconds) || 0, triesLeft: Number(x.triesLeft) || 0, detail: x.detail };
  }
  return { code: 'failed', waitSeconds: 0, triesLeft: 0, detail: e instanceof Error ? e.message : String(e ?? '') };
}
