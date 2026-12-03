// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MIGRATIONS } from '../lib/db/migrations';
import { DEFAULT_SETTINGS } from '../lib/settings';
import { useStore } from '../state/store';

const desktop = vi.hoisted(() => ({ listBackups: vi.fn(), restoreFromBackup: vi.fn(), announceChange: vi.fn() }));
vi.mock('../state/files', () => ({ listBackups: desktop.listBackups, restoreFromBackup: desktop.restoreFromBackup, RESTORED_KEY: 'asset-tracker:restored' }));
vi.mock('../state/sync', () => ({ announceChange: desktop.announceChange }));

const { RestoreBackups } = await import('./RestoreBackups');

const daily = { name: 'asset-tracker-2026-12-02.db', kind: 'daily', date: '2026-12-02', sizeBytes: 86_016, version: MIGRATIONS.length, assets: 9, transactions: 9, entries: 4 };
const before = { name: 'asset-tracker-2026-12-03-before-v6.db', kind: 'before-upgrade', date: '2026-12-03', sizeBytes: 53_248, version: 4, assets: 9, transactions: 9, entries: 0 };
const newer = { name: 'asset-tracker-2027-01-01.db', kind: 'daily', date: '2027-01-01', sizeBytes: 90_000, version: MIGRATIONS.length + 1, assets: 1, transactions: 0, entries: 0 };

beforeEach(() => {
  for (const f of Object.values(desktop)) f.mockReset();
  useStore.setState({ settings: { ...DEFAULT_SETTINGS, language: 'en' }, toasts: [] });
  sessionStorage.clear();
});
afterEach(cleanup);

async function show(list: unknown[], onRestored = vi.fn()) {
  desktop.listBackups.mockResolvedValue(list);
  await act(async () => {
    render(<RestoreBackups onRestored={onRestored} />);
  });
  return onRestored;
}

describe('restore from a backup', () => {
  it('lists each copy with its kind and what it holds', async () => {
    await show([newer, before, daily]);
    expect(screen.getByText('Before an update')).toBeTruthy();
    expect(screen.getAllByText('Daily copy')).toHaveLength(2);
    expect(screen.getAllByText('9 assets · 9 buys and sells · 0 income/expense entries')).toHaveLength(1);
    expect(screen.getByText('9 assets · 9 buys and sells · 4 income/expense entries')).toBeTruthy();
    expect(screen.getByText('84 KB')).toBeTruthy();
  });

  it('does not offer a copy from a newer version of the app', async () => {
    await show([newer]);
    expect(screen.getByText('From a newer version of the app')).toBeTruthy();
    expect((screen.getByRole('button', { name: /Restore: Jan 1, 2027/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('asks first, then restores that copy and reloads with a message for after the reload', async () => {
    desktop.restoreFromBackup.mockResolvedValue('asset-tracker-2026-12-03-141502-before-restore.db');
    const onRestored = await show([daily]);
    fireEvent.click(screen.getByRole('button', { name: /Restore: Dec 2, 2026, Daily copy/ }));
    const dialog = screen.getByRole('dialog', { name: 'Restore' });
    expect(within(dialog).getByText(/Replace all your current data with the backup from Dec 2, 2026 \(Daily copy\)\?/)).toBeTruthy();
    expect(desktop.restoreFromBackup).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Restore' })));
    expect(desktop.restoreFromBackup).toHaveBeenCalledWith('asset-tracker-2026-12-02.db');
    expect(desktop.announceChange).toHaveBeenCalled();
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem('asset-tracker:restored')).toBe('Dec 2, 2026');
  });

  it('says why when the restore is refused, and does not reload', async () => {
    desktop.restoreFromBackup.mockRejectedValue('safety-copy-failed: disk full');
    const onRestored = await show([daily]);
    fireEvent.click(screen.getByRole('button', { name: /Restore: Dec 2, 2026/ }));
    await act(async () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restore' })));
    expect(onRestored).not.toHaveBeenCalled();
    expect(useStore.getState().toasts.map((t) => t.text)).toContain('Could not save a copy of your current data first, so nothing was restored.');
  });

  it('says when there are no copies yet', async () => {
    await show([]);
    expect(screen.getByText('No backups yet. One is made automatically every day.')).toBeTruthy();
  });
});
