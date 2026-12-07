import { describe, expect, it } from 'vitest';
import { asLockError, DEFAULT_LOCK_AFTER, idleTooLong, isLockAfter, normalizePin, validPin, waitAfter } from './lock';
import { parseSettings } from './settings';

describe('PIN', () => {
  it('reads Arabic and Persian digits as the same PIN', () => {
    expect(normalizePin('١٢٣٤')).toBe('1234');
    expect(normalizePin('۵۶۷۸')).toBe('5678');
    expect(normalizePin(' 12 ٣٤ ')).toBe('1234');
  });

  it('is 4 to 12 digits', () => {
    expect(validPin('123')).toBe(false);
    expect(validPin('1234')).toBe(true);
    expect(validPin('٠١٢٣٤٥٦٧٨٩٠١')).toBe(true);
    expect(validPin('1234567890123')).toBe(false);
    expect(validPin('12a4')).toBe(false);
    expect(validPin('')).toBe(false);
  });
});

describe('wrong tries', () => {
  it('are free four times, then wait 30 s, doubling up to 5 minutes', () => {
    expect([1, 2, 3, 4].map(waitAfter)).toEqual([0, 0, 0, 0]);
    expect([5, 6, 7, 8, 9, 20, 200].map(waitAfter)).toEqual([30, 60, 120, 240, 300, 300, 300]);
  });
});

describe('locking by itself', () => {
  const min = 60_000;
  it('locks after the chosen minutes without use', () => {
    expect(idleTooLong(0, 5 * min - 1, 5)).toBe(false);
    expect(idleTooLong(0, 5 * min, 5)).toBe(true);
    expect(idleTooLong(0, 61 * min, 60)).toBe(true);
  });

  it('never locks by time when set to "only when closed"', () => {
    expect(idleTooLong(0, 10_000 * min, 0)).toBe(false);
  });

  it('keeps a sane setting', () => {
    expect(isLockAfter(15)).toBe(true);
    expect(isLockAfter(7)).toBe(false);
    expect(isLockAfter('5')).toBe(false);
    expect(parseSettings([]).lockAfter).toBe(DEFAULT_LOCK_AFTER);
    expect(parseSettings([{ key: 'lockAfter', value: '30' }]).lockAfter).toBe(30);
    expect(parseSettings([{ key: 'lockAfter', value: '7' }]).lockAfter).toBe(DEFAULT_LOCK_AFTER);
    expect(parseSettings([{ key: 'lockAfter', value: '"x"' }]).lockAfter).toBe(DEFAULT_LOCK_AFTER);
  });
});

describe('errors', () => {
  it('reads errors from the desktop app', () => {
    expect(asLockError({ code: 'wait', waitSeconds: 30, triesLeft: 0 })).toEqual({ code: 'wait', waitSeconds: 30, triesLeft: 0, detail: undefined });
    expect(asLockError({ code: 'wrong-pin', triesLeft: 2 })).toMatchObject({ code: 'wrong-pin', triesLeft: 2, waitSeconds: 0 });
  });

  it('treats anything else as failed, keeping its text', () => {
    expect(asLockError(new Error('boom'))).toMatchObject({ code: 'failed', detail: 'boom' });
    expect(asLockError('command lock_status not found')).toMatchObject({ code: 'failed', detail: 'command lock_status not found' });
  });
});
