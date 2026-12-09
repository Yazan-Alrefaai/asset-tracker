// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_LOCK, type LockError, type LockStatus } from '../lib/lock';
import { useStore } from '../state/store';

const api = vi.hoisted(() => ({ unlockWithPin: vi.fn(), unlockWithBiometric: vi.fn(), forgotPin: vi.fn() }));
vi.mock('../state/lock', () => api);

const { LockScreen } = await import('./LockScreen');

const locked = (more: Partial<LockStatus> = {}): LockStatus => ({ ...NO_LOCK, enabled: true, locked: true, ...more });
const fail = (code: LockError['code'], more: Partial<LockError> = {}): LockError => ({ code, waitSeconds: 0, triesLeft: 0, ...more });

function typePin(pin: string) {
  fireEvent.change(screen.getByLabelText('PIN'), { target: { value: pin } });
  fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
}

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  useStore.setState((s) => ({ lock: locked(), settings: { ...s.settings, language: 'en' } }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('lock screen', () => {
  it('unlocks with the PIN, Arabic digits too', async () => {
    api.unlockWithPin.mockResolvedValue(NO_LOCK);
    render(<LockScreen />);
    expect(screen.getByRole('heading', { name: 'Asset Tracker is locked' })).toBeTruthy();
    typePin('١٢٣٤');
    await vi.waitFor(() => expect(api.unlockWithPin).toHaveBeenCalledWith('1234'));
  });

  it('says how many tries are left, and refuses a short PIN without asking', async () => {
    api.unlockWithPin.mockRejectedValue(fail('wrong-pin', { triesLeft: 3 }));
    render(<LockScreen />);
    typePin('12');
    expect(screen.getByRole('alert').textContent).toBe('Enter 4 to 12 digits.');
    expect(api.unlockWithPin).not.toHaveBeenCalled();
    typePin('9999');
    await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Wrong PIN. 3 more tries before a short wait.'));
    expect((screen.getByLabelText('PIN') as HTMLInputElement).value).toBe('');
  });

  it('makes you wait after too many wrong tries, then lets you try again', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    api.unlockWithPin.mockRejectedValue(fail('wait', { waitSeconds: 30 }));
    render(<LockScreen />);
    typePin('9999');
    await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Too many wrong tries. Try again in 30 s.'));
    expect((screen.getByLabelText('PIN') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Unlock' }) as HTMLButtonElement).disabled).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(31_000));
    expect((screen.getByLabelText('PIN') as HTMLInputElement).disabled).toBe(false);
    expect(screen.getByRole('alert').textContent).toBe('');
  });

  it('never counts down more than 5 minutes when the clock is set back during a wait', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const now = Date.now();
    useStore.setState({ lock: locked({ waitSeconds: 30 }) });
    render(<LockScreen />);
    expect(screen.getByText('0:30')).toBeTruthy();
    vi.setSystemTime(now - 3600_000); // corrected one hour back
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(screen.getByText('5:00')).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(300_000));
    expect((screen.getByLabelText('PIN') as HTMLInputElement).disabled).toBe(false);
  });

  it('keeps a wait that was running before a restart', () => {
    useStore.setState({ lock: locked({ waitSeconds: 90 }) });
    render(<LockScreen />);
    expect(screen.getByRole('alert').textContent).toBe('Too many wrong tries. Try again in 1 min 30 s.');
    expect((screen.getByLabelText('PIN') as HTMLInputElement).disabled).toBe(true);
  });

  it('offers Touch ID only when it is on and works', async () => {
    render(<LockScreen />);
    expect(screen.queryByRole('button', { name: 'Use Touch ID' })).toBeNull();
    cleanup();
    useStore.setState({ lock: locked({ biometric: true, biometricAvailable: false }) });
    render(<LockScreen />);
    expect(screen.queryByRole('button', { name: 'Use Touch ID' })).toBeNull();
    cleanup();
    api.unlockWithBiometric.mockRejectedValue(fail('cancel'));
    useStore.setState({ lock: locked({ biometric: true, biometricAvailable: true }) });
    render(<LockScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Use Touch ID' }));
    await vi.waitFor(() => expect(api.unlockWithBiometric).toHaveBeenCalledWith('unlock Asset Tracker', 'Use PIN'));
    // A cancel is not an error.
    await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toBe(''));
  });

  it('says so when the finger is not recognised', async () => {
    api.unlockWithBiometric.mockRejectedValue(fail('failed'));
    useStore.setState({ lock: locked({ biometric: true, biometricAvailable: true }) });
    render(<LockScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Use Touch ID' }));
    await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Fingerprint not recognised. Use your PIN.'));
  });

  it('explains a forgotten PIN (browser demo)', () => {
    render(<LockScreen />);
    const toggle = screen.getByRole('button', { name: 'Forgot your PIN?' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/clearing this site’s data/)).toBeTruthy();
  });

  it('shows the screen in Arabic', () => {
    useStore.setState((s) => ({ settings: { ...s.settings, language: 'ar' } }));
    render(<LockScreen />);
    expect(screen.getByRole('heading', { name: 'متتبع الأصول مقفل' })).toBeTruthy();
    expect(screen.getByLabelText('الرمز السري')).toBeTruthy();
  });
});
