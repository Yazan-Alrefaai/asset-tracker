import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const core = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => core);

const { backupBeforeImport, backupNow } = await import('./actions');

describe('a backup name says why the copy was made', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 3, 14, 5, 9));
    core.invoke.mockReset().mockResolvedValue('ok');
  });
  afterEach(() => vi.useRealTimers());

  it('"Back up now" is a copy saved by hand, not today\'s daily copy', async () => {
    await backupNow();
    expect(core.invoke).toHaveBeenCalledWith('db_backup', { stamp: '2026-12-03-manual', keep: 14 });
  });

  it('importing a JSON backup first saves a "before a restore" copy', async () => {
    await backupBeforeImport();
    expect(core.invoke).toHaveBeenCalledWith('db_backup', { stamp: '2026-12-03-140509-before-restore', keep: 14 });
  });
});
