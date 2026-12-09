import { LoaderCircle, X } from 'lucide-react';
import {
  type ButtonHTMLAttributes,
  createContext,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useLang, useT } from '../i18n';
import { isolate, numberAsRead } from '../lib/format';
import { dismissToast, useStore } from '../state/store';

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

// ---------- buttons ----------

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-accent text-on-accent hover:brightness-[0.96] active:brightness-90 font-semibold',
  secondary: 'bg-surface text-ink border border-line hover:bg-surface-2',
  ghost: 'text-ink-2 hover:bg-surface-2 hover:text-ink',
  danger: 'text-neg border border-neg/30 hover:bg-neg/10',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  loading,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: 'sm' | 'md';
  icon?: ReactNode;
  loading?: boolean;
}) {
  return (
    <button
      type="button"
      {...rest}
      disabled={rest.disabled || loading}
      className={cx(
        'inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-lg transition',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'h-8 px-2.5 text-[13px]' : 'h-9 px-3.5 text-sm',
        VARIANTS[variant],
        className,
      )}
    >
      {loading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      className={cx(
        'inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-2 transition hover:bg-surface-2 hover:text-ink',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:opacity-40',
        className,
      )}
    >
      {children}
    </button>
  );
}

// ---------- layout ----------

export function Card({
  title,
  subtitle,
  actions,
  className,
  bodyClassName,
  children,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}) {
  return (
    <section className={cx('rounded-xl border border-line bg-surface shadow-card', className)}>
      {(title || actions) && (
        <header className="flex items-start justify-between gap-3 px-5 pt-4">
          <div className="min-w-0">
            {title && <h2 className="text-[15px] font-semibold text-ink">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-[13px] text-muted">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx('p-5', bodyClassName)}>{children}</div>
    </section>
  );
}

export function EmptyState({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      {icon && <div className="mb-3 text-muted">{icon}</div>}
      <p className="text-base font-semibold text-ink">{title}</p>
      {body && <p className="mt-1.5 max-w-md text-sm leading-relaxed text-ink-2">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'pos' | 'neg' | 'warn' | 'accent' }) {
  const tones = {
    neutral: 'bg-surface-2 text-ink-2',
    pos: 'bg-pos/10 text-pos',
    neg: 'bg-neg/10 text-neg',
    warn: 'bg-warn/15 text-warn',
    accent: 'bg-accent/15 text-accent-ink',
  } as const;
  return <span className={cx('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium', tones[tone])}>{children}</span>;
}

/** Grey placeholder block with a soft moving shine, shown while something loads. */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cx(
        'relative overflow-hidden rounded-md bg-surface-2',
        'before:absolute before:inset-0 before:-translate-x-full before:animate-shimmer',
        'before:bg-gradient-to-r before:from-transparent before:via-white/10 before:to-transparent dark:before:via-white/5',
        className,
      )}
    />
  );
}

export function Spinner({ className }: { className?: string }) {
  return <LoaderCircle className={cx('h-4 w-4 animate-spin', className)} />;
}

// ---------- form controls ----------

const CONTROL =
  'rounded-lg border border-line bg-surface px-3 text-sm text-ink placeholder:text-muted ' +
  'focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30 disabled:opacity-60';

/** Full width unless the caller sets its own width (w-40, w-auto…). */
const width = (className?: string) => (/(^|\s)w-/.test(className ?? '') ? '' : 'w-full');

/**
 * What a Field tells the control inside it, so screen readers get what sighted users see: which
 * label names it, the hint or error under it, and whether it is in error.
 */
interface FieldInfo {
  /** The id the label points at; only the control with this id is described by the Field. */
  id: string;
  labelId: string;
  describedBy: string | undefined;
  invalid: boolean;
  /** The number box tells the Field how it read what was typed (null: nothing worth showing). */
  setReadAs: (text: string | null) => void;
}

const FieldContext = createContext<FieldInfo | null>(null);

/** aria-invalid and aria-describedby for the control the surrounding Field's label points at. */
function useFieldAria(id: string | undefined): { 'aria-invalid'?: true; 'aria-describedby'?: string } {
  const field = useContext(FieldContext);
  if (!field || !id || id !== field.id) return {};
  return { 'aria-invalid': field.invalid || undefined, 'aria-describedby': field.describedBy };
}

/**
 * For forms: after a refused save, puts the cursor in the first field that shows an error, so a
 * screen reader reads the error out and the keyboard is where the fix goes. Give the returned ref
 * to the element around the fields; `errors` must be a new object on every save.
 */
export function useFocusFirstError<T extends HTMLElement = HTMLDivElement>(errors: object) {
  const root = useRef<T>(null);
  useEffect(() => {
    if (Object.keys(errors).length) root.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);
  return root;
}

/**
 * useFocusFirstError for a form with one error message, used like useState: `[error, setError, ref]`.
 * Each message is kept in a new object, so the same one twice (Save pressed again unchanged) still
 * puts the cursor back in the field.
 */
export function useFormError() {
  const [errors, setErrors] = useState<{ message?: string }>({});
  const root = useFocusFirstError(errors);
  const setError = useCallback((message: string | null) => setErrors(message == null ? {} : { message }), []);
  return [errors.message ?? null, setError, root] as const;
}

export function Field({
  label,
  aside,
  hint,
  error,
  optional,
  children,
  className,
}: {
  label: ReactNode;
  /** Controls shown next to the label (outside it, so the label names only the field). */
  aside?: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  optional?: boolean;
  children: (id: string) => ReactNode;
  className?: string;
}) {
  const id = useId();
  const t = useT();
  const lang = useLang();
  const [readAs, setReadAs] = useState<string | null>(null);
  const labelId = `${id}-label`;
  const readAsId = `${id}-read`;
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  // Only point at the text that is actually shown under the box: how a number was read, then the
  // error, which replaces the hint.
  const describedBy = [readAs != null ? readAsId : '', error ? errorId : hint ? hintId : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div className={className}>
      <div className={cx('mb-1.5', aside != null && 'flex items-center justify-between gap-2')}>
        <label id={labelId} htmlFor={id} className="block text-[13px] font-medium text-ink-2">
          {label}
          {optional && <span className="ms-1 font-normal text-muted">({t.common.optional})</span>}
        </label>
        {aside}
      </div>
      {/* The aside stays outside: a switch beside the label is not the field the label names. */}
      <FieldContext.Provider value={{ id, labelId, describedBy, invalid: !!error, setReadAs }}>{children(id)}</FieldContext.Provider>
      {/* Here, under the whole row, as the box may sit beside a button or a currency menu. */}
      {readAs != null && (
        <p id={readAsId} className="mt-1 text-xs text-muted">
          {t.common.readAs(isolate(readAs, lang))}
        </p>
      )}
      {error ? (
        <p id={errorId} className="mt-1 text-xs text-neg">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="mt-1 text-xs leading-relaxed text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function TextInput({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  const aria = useFieldAria(rest.id);
  return <input {...aria} {...rest} className={cx(CONTROL, 'h-9', width(className), className)} />;
}

/**
 * Text box for numbers; accepts Arabic digits. In a Field, a number typed with separators or Arabic
 * digits is shown under it as read ("2,5" → "Read as 2.5"), so a misreading is caught before saving.
 */
export function NumberInput({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  const aria = useFieldAria(rest.id);
  const field = useContext(FieldContext);
  const report = field && rest.id === field.id ? field.setReadAs : null;
  // Never for a hidden box (a PIN): the line would show what the box hides.
  const readAs = typeof rest.value === 'string' && rest.type !== 'password' ? numberAsRead(rest.value) : null;
  // Before paint, so the line never lags a keystroke behind the box.
  useLayoutEffect(() => {
    if (!report) return;
    report(readAs);
    return () => report(null);
  }, [report, readAs]);
  return (
    <input
      inputMode="decimal"
      autoComplete="off"
      dir="ltr"
      {...aria}
      {...rest}
      className={cx(CONTROL, 'tnum h-9 text-start', width(className), className)}
    />
  );
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  const aria = useFieldAria(rest.id);
  return (
    <select {...aria} {...rest} className={cx(CONTROL, 'h-9 cursor-pointer pe-8', width(className), className)}>
      {children}
    </select>
  );
}

export function TextArea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const aria = useFieldAria(rest.id);
  return <textarea rows={2} {...aria} {...rest} className={cx(CONTROL, 'py-2', width(className), className)} />;
}

/** `name` labels the box for screen readers when its visible text sits elsewhere (e.g. a settings row). */
export function Checkbox({ checked, onChange, label, name }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; name?: string }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-ink">
      <input
        type="checkbox"
        aria-label={name}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 cursor-pointer rounded border-line accent-[rgb(var(--accent))]"
      />
      {label}
    </label>
  );
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  size = 'md',
  className,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
}: {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (v: T) => void;
  size?: 'sm' | 'md';
  className?: string;
  /** Names the group for screen readers when no Field label sits above it. */
  'aria-label'?: string;
  'aria-labelledby'?: string;
}) {
  // Inside a Field the group is named by the Field's label: a <label> alone cannot name a group.
  const field = useContext(FieldContext);
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy ?? (ariaLabel ? undefined : field?.labelId)}
      aria-describedby={field?.describedBy}
      aria-invalid={field?.invalid || undefined}
      className={cx('inline-flex rounded-lg bg-surface-2 p-0.5', className)}
    >
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          // The option already selected changes nothing: handlers that convert something (the buy
          // form's per unit / total switch rescales the price) must not run again on a second click.
          onClick={() => {
            if (o.value !== value) onChange(o.value);
          }}
          className={cx(
            'rounded-md transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
            size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-8 px-3 text-sm',
            o.value === value ? 'bg-surface font-medium text-ink shadow-card' : 'text-ink-2 hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** On/off switch with a text label for screen readers. */
export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={label}
      onClick={() => onChange(!on)}
      className={cx(
        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
        on ? 'bg-accent' : 'bg-line',
      )}
    >
      <span className={cx('inline-block h-4 w-4 rounded-full bg-white shadow transition', on ? 'translate-x-[18px] rtl:-translate-x-[18px]' : 'translate-x-0.5 rtl:-translate-x-0.5')} />
    </button>
  );
}

// ---------- modal ----------

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const t = useT();
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // Parents pass a new onClose on every render; keep the latest in a ref so the effect below runs
  // only when the dialog opens. (Re-running it moved the cursor to the first field on every price update.)
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Only the top-most dialog closes.
        const dialogs = document.querySelectorAll('[role=dialog]');
        if (dialogs[dialogs.length - 1] === panel.current) closeRef.current();
        return;
      }
      if (e.key !== 'Tab' || !panel.current) return;
      // Keep keyboard focus inside the dialog.
      const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest('[hidden], [aria-hidden="true"], [inert]'));
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !panel.current.contains(document.activeElement))) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    const first = panel.current?.querySelector<HTMLElement>('input:not([type=hidden]), select, textarea, button[data-autofocus]');
    first?.focus();
    return () => {
      window.removeEventListener('keydown', onKey);
      // Give focus back to whatever opened the dialog.
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div
      className="animate-fade-in fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/45 px-4 py-[7vh] backdrop-blur-[2px]"
      onMouseDown={() => closeRef.current()}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onMouseDown={(e) => e.stopPropagation()}
        className={cx('animate-modal-in w-full rounded-2xl border border-line bg-surface shadow-pop', wide ? 'max-w-2xl' : 'max-w-lg')}
      >
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <h2 id={titleId} className="text-base font-semibold text-ink">
            {title}
          </h2>
          <IconButton label={t.common.close} onClick={onClose}>
            <X className="h-4 w-4" />
          </IconButton>
        </div>
        <div className="px-5 py-4">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmModal({
  open,
  message,
  confirmLabel,
  onConfirm,
  onClose,
  danger = true,
}: {
  open: boolean;
  message: ReactNode;
  confirmLabel: string;
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
  danger?: boolean;
}) {
  const t = useT();
  return (
    <Modal
      open={open}
      title={confirmLabel}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t.common.cancel}</Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            data-autofocus
            onClick={async () => {
              await onConfirm();
              onClose();
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-sm leading-relaxed text-ink-2">{message}</p>
    </Modal>
  );
}

// ---------- toasts ----------

export function Toaster() {
  const toasts = useStore((s) => s.toasts);
  const privacy = useStore((s) => s.privacy);
  return (
    <div className="pointer-events-none fixed bottom-4 end-4 z-[60] flex flex-col gap-2" aria-live="polite">
      {toasts.map((x) => (
        <div
          key={x.id}
          role={x.kind === 'error' ? 'alert' : 'status'}
          className={cx(
            'animate-toast-in pointer-events-auto max-w-sm rounded-lg border px-4 py-2.5 text-sm shadow-pop',
            x.kind === 'error' ? 'border-neg/40 bg-surface text-neg' : 'border-line bg-surface text-ink',
            x.action && 'flex items-center gap-3',
          )}
        >
          {/* Follows "Hide numbers" while the toast is up, from this window or another one. */}
          <span className="min-w-0 flex-1">{privacy && x.hidden != null ? x.hidden : x.text}</span>
          {x.action && (
            <button
              type="button"
              className="shrink-0 rounded-md px-2 py-1 text-sm font-semibold text-accent-ink hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
              onClick={() => {
                dismissToast(x.id);
                void x.action?.run();
              }}
            >
              {x.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
