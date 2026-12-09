import { LockKeyhole } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import { useT } from '../i18n';
import { LOCK_AFTER, normalizePin, PIN_MAX, validPin, type LockError } from '../lib/lock';
import { isMac, isTauri } from '../lib/platform';
import { saveSettings } from '../state/actions';
import { changeLockPin, disableLock, enableLock, lockNow, setLockBiometric } from '../state/lock';
import { toast, useStore } from '../state/store';
import { Button, Card, Checkbox, Field, Modal, Segmented, TextInput, useFocusFirstError } from './ui';

type Mode = 'on' | 'change' | 'off';

function PinInput({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <TextInput
      id={id}
      type="password"
      inputMode="numeric"
      autoComplete="off"
      dir="ltr"
      maxLength={PIN_MAX + 4}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="tnum tracking-[0.3em]"
    />
  );
}

/** Turn the lock on, change the PIN, or turn it off. Every change after the first needs the current PIN. */
function PinDialog({ mode, onClose }: { mode: Mode; onClose: () => void }) {
  const t = useT();
  const lock = useStore((s) => s.lock);
  const [current, setCurrent] = useState('');
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [biometric, setBiometric] = useState(!!lock?.biometricAvailable);
  const [errors, setErrors] = useState<{ current?: string; pin?: string; again?: string }>({});
  const fieldsRef = useFocusFirstError<HTMLFormElement>(errors);
  const [busy, setBusy] = useState(false);
  const formId = useId();
  const needsCurrent = mode !== 'on';
  const needsNew = mode !== 'off';
  const title = mode === 'on' ? t.lock.turnOn : mode === 'change' ? t.lock.changePin : t.lock.turnOff;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next: typeof errors = {};
    if (needsCurrent && !validPin(normalizePin(current))) next.current = t.lock.badPin;
    if (needsNew && !validPin(normalizePin(pin))) next.pin = t.lock.badPin;
    else if (needsNew && normalizePin(pin) !== normalizePin(again)) next.again = t.lock.mismatch;
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      if (mode === 'on') {
        await enableLock(pin, biometric);
        toast(t.lock.turnedOn);
      } else if (mode === 'change') {
        await changeLockPin(current, pin);
        toast(t.lock.changed);
      } else {
        await disableLock(current);
        toast(t.lock.turnedOff);
      }
      onClose();
    } catch (err) {
      const x = err as LockError;
      if (x.code === 'wrong-pin') setErrors({ current: t.lock.wrongPin(x.triesLeft) });
      else if (x.code === 'wait') setErrors({ current: t.lock.wait(x.waitSeconds) });
      else if (x.code === 'bad-pin') setErrors(needsNew ? { pin: t.lock.badPin } : { current: t.lock.badPin });
      else toast(x.detail ? `${t.common.somethingWrong}: ${x.detail}` : t.common.somethingWrong, 'error');
      setCurrent('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t.common.cancel}</Button>
          {/* A real submit button (tied to the form by id), so Enter in any box sends it in every browser engine. */}
          <Button type="submit" form={formId} variant={mode === 'off' ? 'danger' : 'primary'} loading={busy}>
            {title}
          </Button>
        </>
      }
    >
      <form ref={fieldsRef} id={formId} onSubmit={(e) => void submit(e)} className="grid gap-4" noValidate>
        {needsCurrent && <Field label={t.lock.currentPin} error={errors.current}>{(id) => <PinInput id={id} value={current} onChange={setCurrent} />}</Field>}
        {needsNew && (
          <>
            <Field label={t.lock.newPin} error={errors.pin} hint={t.lock.pinHint}>
              {(id) => <PinInput id={id} value={pin} onChange={setPin} />}
            </Field>
            <Field label={t.lock.repeatPin} error={errors.again}>
              {(id) => <PinInput id={id} value={again} onChange={setAgain} />}
            </Field>
          </>
        )}
        {mode === 'on' && lock?.biometricAvailable && (
          <div>
            <Checkbox checked={biometric} onChange={setBiometric} label={t.lock.touchId} />
            <p className="mt-1 ps-6 text-xs text-muted">{t.lock.touchIdHint}</p>
          </div>
        )}
      </form>
    </Modal>
  );
}

export function AppLockCard() {
  const t = useT();
  const lock = useStore((s) => s.lock);
  const lockAfter = useStore((s) => s.settings.lockAfter);
  const [mode, setMode] = useState<Mode | null>(null);
  if (!lock) return null;
  const showTouchId = isTauri && isMac;

  return (
    <Card title={t.lock.section} subtitle={lock.enabled ? t.lock.onSummary(lockAfter === 0 ? t.lock.afterClosed : t.lock.afterIdle(lockAfter)) : t.lock.offSummary}>
      {lock.enabled ? (
        <>
          <div className="flex flex-wrap gap-2">
            <Button icon={<LockKeyhole className="h-4 w-4" />} onClick={() => void lockNow().catch(() => {})}>
              {t.lock.lockNow}
            </Button>
            <Button onClick={() => setMode('change')}>{t.lock.changePin}</Button>
            <Button variant="danger" onClick={() => setMode('off')}>
              {t.lock.turnOff}
            </Button>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
            <span className="text-sm text-ink">{t.lock.lockAfter}</span>
            <Segmented
              size="sm"
              aria-label={t.lock.lockAfter}
              value={lockAfter}
              onChange={(v) => void saveSettings({ lockAfter: v })}
              options={LOCK_AFTER.map((n) => ({ value: n, label: t.lock.lockAfterOption(n) }))}
            />
          </div>
          {showTouchId && (
            <div className="mt-3 border-t border-line pt-3">
              {lock.biometricAvailable || lock.biometric ? (
                <>
                  <Checkbox
                    checked={lock.biometric}
                    onChange={(on) =>
                      void setLockBiometric(on).catch((e: LockError) => toast(e.code === 'unavailable' ? t.lock.touchIdNone : t.common.somethingWrong, 'error'))
                    }
                    label={t.lock.touchId}
                  />
                  <p className="mt-1 ps-6 text-xs text-muted">{lock.biometricAvailable ? t.lock.touchIdHint : t.lock.touchIdNone}</p>
                </>
              ) : (
                <p className="text-xs text-muted">{t.lock.touchIdNone}</p>
              )}
            </div>
          )}
        </>
      ) : (
        <Button variant="primary" icon={<LockKeyhole className="h-4 w-4" />} onClick={() => setMode('on')}>
          {t.lock.turnOn}
        </Button>
      )}
      <p className="mt-4 text-xs leading-relaxed text-muted">{t.lock.honest}</p>
      {mode && <PinDialog mode={mode} onClose={() => setMode(null)} />}
    </Card>
  );
}
