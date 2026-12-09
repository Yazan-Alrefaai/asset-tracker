// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_LOCK, type LockError } from '../lib/lock';
import { useStore } from '../state/store';

// The desktop app (LockScreen.test.tsx covers the browser demo). A Mac unless a test says otherwise.
const platform = vi.hoisted(() => ({ isTauri: true, isMac: true }));
vi.mock('../lib/platform', () => platform);
const api = vi.hoisted(() => ({ unlockWithPin: vi.fn(), unlockWithBiometric: vi.fn(), forgotPin: vi.fn() }));
vi.mock('../state/lock', () => api);
const files = vi.hoisted(() => ({ openDataFolder: vi.fn() }));
vi.mock('../state/files', () => files);

const { LockScreen } = await import('./LockScreen');

const fail = (code: LockError['code'], more: Partial<LockError> = {}): LockError => ({ code, waitSeconds: 0, triesLeft: 0, ...more });

function useMacPassword() {
  fireEvent.click(screen.getByRole('button', { name: 'Forgot your PIN?' }));
  fireEvent.click(screen.getByRole('button', { name: 'Use my Mac password' }));
}

beforeEach(() => {
  platform.isMac = true;
  Object.values(api).forEach((f) => f.mockReset());
  files.openDataFolder.mockReset();
  useStore.setState((s) => ({ lock: { ...NO_LOCK, enabled: true, locked: true }, toasts: [], settings: { ...s.settings, language: 'en' } }));
  window.location.hash = '';
});
afterEach(() => cleanup());

describe('forgotten PIN in the desktop app', () => {
  it('turns the lock off with the Mac password and opens Settings', async () => {
    api.forgotPin.mockResolvedValue(NO_LOCK);
    render(<LockScreen />);
    useMacPassword();
    await vi.waitFor(() => expect(window.location.hash).toBe('#/settings'));
    expect(api.forgotPin).toHaveBeenCalledWith('turn off the app lock of Asset Tracker');
    expect(useStore.getState().toasts.map((x) => x.text)).toContain('App lock turned off. Turn it on again in Settings with a new PIN.');
    expect(screen.queryByText(/lock\.json/)).toBeNull();
  });

  it.each(['unavailable', 'failed'] as const)('shows the lock.json way back in when the Mac password cannot be used (%s)', async (code) => {
    api.forgotPin.mockRejectedValue(fail(code));
    render(<LockScreen />);
    expect(screen.queryByText(/lock\.json/)).toBeNull();
    useMacPassword();
    await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toBe('The app lock could not be turned off with your Mac password.'));
    expect(screen.getByText('Quit Asset Tracker, then delete the file “lock.json” in its data folder. Your data is not touched.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show in folder' }));
    expect(files.openDataFolder).toHaveBeenCalledTimes(1);
  });

  it('says nothing after a cancel, but still shows the other way back in', async () => {
    api.forgotPin.mockRejectedValue(fail('cancel'));
    render(<LockScreen />);
    useMacPassword();
    await vi.waitFor(() => expect(screen.getByText(/delete the file “lock\.json”/)).toBeTruthy());
    expect(screen.getByRole('alert').textContent).toBe('');
  });

  it('keeps the details of any other error', async () => {
    api.forgotPin.mockRejectedValue(fail('io', { detail: 'disk full' }));
    render(<LockScreen />);
    useMacPassword();
    await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Something went wrong: disk full'));
    expect(screen.getByText(/delete the file “lock\.json”/)).toBeTruthy();
  });

  it('explains it in Arabic', async () => {
    useStore.setState((s) => ({ settings: { ...s.settings, language: 'ar' } }));
    api.forgotPin.mockRejectedValue(fail('unavailable'));
    render(<LockScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'نسيت الرمز؟' }));
    fireEvent.click(screen.getByRole('button', { name: 'استخدام كلمة سر الماك' }));
    await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toBe('تعذّر إلغاء قفل التطبيق بكلمة سر الماك.'));
    expect(screen.getByText(/احذف الملف «lock\.json»/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'إظهار في المجلد' })).toBeTruthy();
  });

  it('explains lock.json right away on Windows, with a way to its folder', () => {
    platform.isMac = false;
    render(<LockScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Forgot your PIN?' }));
    expect(screen.queryByRole('button', { name: 'Use my Mac password' })).toBeNull();
    expect(screen.getByText(/delete the file “lock\.json”/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show in folder' }));
    expect(files.openDataFolder).toHaveBeenCalledTimes(1);
  });
});
