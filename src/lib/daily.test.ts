import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { todayLocal } from './dates';
import { DAY_CHECK_MS, dailyOnce, startTicker } from './daily';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 2, 22, 0)); // 2 Dec 2026, 22:00 local
});
afterEach(() => vi.useRealTimers());

/** A daily job like the backup: records the day only when it succeeds. */
function backupJob(fail: () => boolean = () => false) {
  let last: string | null = null;
  const copies: string[] = [];
  const job = dailyOnce({
    today: () => todayLocal(),
    lastDone: () => last,
    run: async () => {
      if (fail()) throw new Error('disk full');
      copies.push(todayLocal());
      last = todayLocal();
    },
  });
  return { job, copies };
}

describe('daily jobs while the app stays open', () => {
  it('makes one copy a day, never two, and a new one after midnight', async () => {
    const { job, copies } = backupJob();
    const stop = startTicker(DAY_CHECK_MS, () => void job());
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(DAY_CHECK_MS * 6); // the rest of the evening
    expect(copies).toEqual(['2026-12-02']);
    await vi.advanceTimersByTimeAsync(3 * 60 * 60 * 1000); // past midnight
    expect(copies).toEqual(['2026-12-02', '2026-12-03']);
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000); // a whole day later
    expect(copies).toEqual(['2026-12-02', '2026-12-03', '2026-12-04']);
    stop();
  });

  it('tries again on the next check after a failure', async () => {
    let failing = true;
    const { job, copies } = backupJob(() => failing);
    expect(await job()).toBe(false);
    expect(copies).toEqual([]);
    failing = false;
    expect(await job()).toBe(true);
    expect(copies).toEqual(['2026-12-02']);
    expect(await job()).toBe(false); // already done today
  });

  it('never runs twice at once when checks overlap', async () => {
    let running = 0;
    let most = 0;
    let last: string | null = null;
    const job = dailyOnce({
      today: () => todayLocal(),
      lastDone: () => last,
      run: async () => {
        running++;
        most = Math.max(most, running);
        await new Promise((r) => setTimeout(r, 5000));
        last = todayLocal();
        running--;
      },
    });
    const calls = [job(), job(), job()];
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await Promise.all(calls)).toEqual([true, false, false]);
    expect(most).toBe(1);
  });

  it('stops checking when stopped', async () => {
    const tick = vi.fn();
    const stop = startTicker(1000, tick);
    expect(tick).toHaveBeenCalledTimes(1); // right away
    await vi.advanceTimersByTimeAsync(3000);
    expect(tick).toHaveBeenCalledTimes(4);
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(tick).toHaveBeenCalledTimes(4);
  });
});
