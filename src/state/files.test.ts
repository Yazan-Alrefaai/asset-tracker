import { describe, expect, it } from 'vitest';
import { restoreSafetyStamp } from './files';

describe('safety copy name before a restore', () => {
  it('has the date and time to the second, and passes the desktop backup-name check', () => {
    const stamp = restoreSafetyStamp(new Date(2026, 11, 3, 14, 15, 2));
    expect(stamp).toBe('2026-12-03-141502-before-restore');
    expect(stamp).toMatch(/^[A-Za-z0-9_-]+$/); // same rule as valid_backup_stamp in db.rs
  });
});
