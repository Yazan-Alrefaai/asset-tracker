import { ChevronDown, Fingerprint, FolderOpen } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useT } from '../i18n';
import { MAX_WAIT_SECONDS, normalizePin, PIN_MAX, validPin, type LockError } from '../lib/lock';
import { isMac, isTauri } from '../lib/platform';
import { openDataFolder } from '../state/files';
import { forgotPin, unlockWithBiometric, unlockWithPin } from '../state/lock';
import { toast, useStore } from '../state/store';
import { Button, cx } from './ui';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/**
 * Seconds left of a wait after wrong PINs. Starts from the saved status (a wait survives a restart)
 * and from each "wait" answer; ticks down by the clock, so a sleeping computer does not stretch it.
 */
function useWait(initialSeconds: number) {
  const [until, setUntil] = useState(() => (initialSeconds > 0 ? Date.now() + initialSeconds * 1000 : 0));
  const [now, setNow] = useState(() => Date.now());
  const left = Math.max(0, Math.ceil((until - now) / 1000));
  useEffect(() => {
    if (until <= Date.now()) return;
    const id = setInterval(() => {
      const t = Date.now();
      // A clock set back during the wait must not stretch it (and keep the PIN box off) by as much.
      if (until - t > MAX_WAIT_SECONDS * 1000) setUntil(t + MAX_WAIT_SECONDS * 1000);
      setNow(t);
    }, 250);
    return () => clearInterval(id);
  }, [until]);
  const start = useCallback((seconds: number) => {
    setNow(Date.now());
    setUntil(Date.now() + seconds * 1000);
  }, []);
  return { left, start };
}

/** Full-window lock: PIN, Touch ID when it is turned on, and a way back in for a forgotten PIN. */
export function LockScreen() {
  const t = useT();
  const lock = useStore((s) => s.lock);
  const pinId = useId();
  const forgotId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState<string | null>(() => (lock && lock.waitSeconds > 0 ? t.lock.wait(lock.waitSeconds) : null));
  const [busy, setBusy] = useState(false);
  const [touchBusy, setTouchBusy] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  /** The Mac password did not turn the lock off: show the other way back in as well. */
  const [macResetFailed, setMacResetFailed] = useState(false);
  const { left, start } = useWait(lock?.waitSeconds ?? 0);
  const waiting = left > 0;
  const canTouch = !!lock?.biometric && !!lock.biometricAvailable;

  const focusPin = () => requestAnimationFrame(() => input.current?.focus());

  // When a wait ends, the PIN box comes back: clear the old message and put the cursor in it.
  const wasWaiting = useRef(waiting);
  useEffect(() => {
    if (wasWaiting.current && !waiting) {
      setMsg(null);
      focusPin();
    }
    wasWaiting.current = waiting;
  }, [waiting]);

  const show = useCallback(
    (e: LockError) => {
      switch (e.code) {
        case 'wrong-pin':
          setMsg(t.lock.wrongPin(e.triesLeft));
          break;
        case 'wait':
          start(e.waitSeconds);
          setMsg(t.lock.wait(e.waitSeconds));
          break;
        case 'bad-pin':
          setMsg(t.lock.badPin);
          break;
        case 'unavailable':
          setMsg(t.lock.touchIdOff);
          break;
        case 'failed':
          setMsg(t.lock.touchIdFailed);
          break;
        case 'fallback':
        case 'cancel':
        case 'not-enabled': // turned off meanwhile: the app opens by itself
          setMsg(null);
          break;
        default:
          setMsg(e.detail ? `${t.common.somethingWrong}: ${e.detail}` : t.common.somethingWrong);
      }
      focusPin();
    },
    [t, start],
  );

  const touch = useCallback(async () => {
    if (touchBusy) return;
    setTouchBusy(true);
    setMsg(null);
    try {
      await unlockWithBiometric(t.lock.touchIdReason, t.lock.usePin);
    } catch (e) {
      show(e as LockError);
    } finally {
      setTouchBusy(false);
    }
  }, [t, show, touchBusy]);

  // Touch ID asks by itself once each time the locked window is shown and in front, never in a loop:
  // after a cancel it waits for the button, or for the window to be hidden and shown again.
  const armed = useRef(true);
  const touchRef = useRef(touch);
  touchRef.current = touch;
  useEffect(() => {
    if (!canTouch) return;
    const tryNow = () => {
      if (armed.current && document.visibilityState === 'visible' && document.hasFocus()) {
        armed.current = false;
        void touchRef.current();
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') armed.current = true;
      else tryNow();
    };
    tryNow();
    window.addEventListener('focus', tryNow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', tryNow);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [canTouch]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (waiting || busy) return;
    const p = normalizePin(pin);
    if (!validPin(p)) {
      setMsg(t.lock.badPin);
      focusPin();
      return;
    }
    setBusy(true);
    try {
      await unlockWithPin(p);
    } catch (err) {
      setPin('');
      show(err as LockError);
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    setResetBusy(true);
    try {
      await forgotPin(t.lock.forgotReason);
      toast(t.lock.resetDone, 'ok', 10_000);
      window.location.hash = '#/settings';
    } catch (e) {
      const err = e as LockError;
      // "unavailable": this Mac has no login password to ask for; "failed": it was not accepted. After
      // a cancel the owner may not know that password either, so the other way back in shows in all cases.
      setMacResetFailed(true);
      if (err.code === 'unavailable' || err.code === 'failed') setMsg(t.lock.forgotMacFailed);
      else if (err.code !== 'cancel' && err.code !== 'fallback') setMsg(err.detail ? `${t.common.somethingWrong}: ${err.detail}` : t.common.somethingWrong);
    } finally {
      setResetBusy(false);
    }
  }

  const macReset = isTauri && isMac;
  // Desktop app: quit, then delete lock.json next to the data. The button opens that folder.
  const deleteLockFile = (
    <>
      <p>{t.lock.forgotOther}</p>
      <Button size="sm" className="mt-2" icon={<FolderOpen className="h-3.5 w-3.5" />} onClick={() => void openDataFolder()}>
        {t.settings.openFolder}
      </Button>
    </>
  );

  return (
    <main className="flex h-full items-center justify-center overflow-y-auto p-6">
      <div className="animate-modal-in w-full max-w-sm rounded-2xl border border-line bg-surface px-8 py-8 shadow-card">
        <img src="/app-icon.svg" alt="" className="mx-auto h-14 w-14" />
        <h1 className="mt-4 text-center text-lg font-semibold text-ink">{t.lock.title}</h1>

        <form onSubmit={(e) => void submit(e)} className="mt-6" noValidate>
          <label htmlFor={pinId} className="mb-1.5 block text-[13px] font-medium text-ink-2">
            {t.lock.pin}
          </label>
          <input
            ref={input}
            id={pinId}
            type="password"
            inputMode="numeric"
            autoComplete="off"
            autoFocus
            dir="ltr"
            maxLength={PIN_MAX + 4}
            value={pin}
            disabled={waiting}
            onChange={(e) => setPin(e.target.value)}
            className={cx(
              'tnum h-11 w-full rounded-lg border border-line bg-surface px-3 text-center text-lg tracking-[0.35em] text-ink',
              'focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30 disabled:opacity-60',
            )}
          />
          <p role="alert" className="mt-2 min-h-[1.25rem] text-[13px] leading-snug text-neg">
            {msg}
          </p>
          {waiting && (
            <p className="tnum mt-1 text-center text-xs text-muted" aria-hidden>
              {clock(left)}
            </p>
          )}
          <Button type="submit" variant="primary" className="mt-3 w-full" loading={busy} disabled={waiting}>
            {t.lock.unlock}
          </Button>
        </form>

        {canTouch && (
          <Button className="mt-2 w-full" icon={<Fingerprint className="h-4 w-4" />} loading={touchBusy} onClick={() => void touch()}>
            {t.lock.useTouchId}
          </Button>
        )}

        <div className="mt-6 text-center">
          <button
            type="button"
            aria-expanded={forgotOpen}
            aria-controls={forgotId}
            onClick={() => setForgotOpen((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[13px] text-ink-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            {t.lock.forgot}
            <ChevronDown className={cx('h-3.5 w-3.5 transition', forgotOpen && 'rotate-180')} aria-hidden />
          </button>
          <div id={forgotId} hidden={!forgotOpen} className="mt-2 rounded-lg bg-surface-2 px-3 py-2.5 text-start text-xs leading-relaxed text-ink-2">
            {macReset ? (
              <>
                <p>{t.lock.forgotMac}</p>
                <Button size="sm" className="mt-2" loading={resetBusy} onClick={() => void reset()}>
                  {t.lock.forgotGo}
                </Button>
                {macResetFailed && <div className="mt-3 border-t border-line pt-2.5">{deleteLockFile}</div>}
              </>
            ) : isTauri ? (
              deleteLockFile
            ) : (
              <p>{t.lock.forgotDemo}</p>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
