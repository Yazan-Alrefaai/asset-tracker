/**
 * Jobs that must keep happening while the app stays open for days (it lives in the menu bar):
 * a daily database copy, and repeating income & expenses. Not tied to price updates, so they still
 * run when the computer is offline or a price source is down.
 */
import { serial } from './serial';

/** How often the app checks whether a new day has started. */
export const DAY_CHECK_MS = 10 * 60 * 1000;

/** Calls `tick` now and then every `everyMs`. Returns a function that stops it. */
export function startTicker(everyMs: number, tick: () => void): () => void {
  tick();
  const id = setInterval(tick, everyMs);
  return () => clearInterval(id);
}

/**
 * A job that runs at most once per calendar day. `lastDone()` is the last day it finished
 * (the job records it when it succeeds); a failure is swallowed and simply retried on the next call.
 * Calls that overlap a running job wait for it instead of starting a second copy.
 * Resolves to true when the job ran and succeeded on this call.
 */
export function dailyOnce(opts: { today: () => string; lastDone: () => string | null; run: () => Promise<void> }): () => Promise<boolean> {
  return serial(async () => {
    if (opts.lastDone() === opts.today()) return false;
    try {
      await opts.run();
      return true;
    } catch {
      return false;
    }
  });
}
