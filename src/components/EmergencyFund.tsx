import { CircleCheck, Info, LifeBuoy, Pencil, TriangleAlert } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { useT } from '../i18n';
import { filterFlows } from '../lib/cashflow';
import { todayLocal } from '../lib/dates';
import { DEFAULT_EMERGENCY_TARGET, EMERGENCY_TARGETS, emergencyStatus, type EmergencyTarget } from '../lib/emergency';
import { fmtMonth, parseNum, toInput } from '../lib/format';
import { saveSettings } from '../state/actions';
import { portfolioName, useHoldings, useMarket } from '../state/derived';
import { errorText, toast, useStore } from '../state/store';
import { useFmt } from './Money';
import { Button, Field, Modal, NumberInput, Segmented, cx, useFormError } from './ui';

/** How many months of spending the cash in the portfolio shown would cover, against a goal. */
export function EmergencyCard() {
  const t = useT();
  const f = useFmt();
  const m = useMarket();
  const filter = useStore((s) => s.portfolioFilter);
  const portfolios = useStore((s) => s.portfolios);
  const flows = useStore((s) => s.cashflows);
  const settings = useStore((s) => s.settings);
  const holdings = useHoldings(filter);
  const [editing, setEditing] = useState(false);
  const titleId = useId();
  const today = todayLocal();
  const st = useMemo(
    () => emergencyStatus(holdings, filterFlows(flows, { portfolioId: filter, period: { kind: 'all' } }), settings, m, today),
    [holdings, flows, filter, settings, m, today],
  );

  const sp = st.spending;
  const covered = st.monthsCovered;
  const coveredText = covered == null ? null : f.privacy ? '•••' : f.num(covered, 1, 1);
  const ratio = covered == null ? 0 : Math.min(1, covered / st.target);
  const syp = (usd: number | null) => (usd != null && m.sypBuy ? usd * m.sypBuy : null);
  /** An amount in the main currency (SYP when chosen and known). */
  const money = (usd: number | null, sypValue: number | null = syp(usd)) =>
    f.main === 'SYP' && sypValue != null ? f.money(sypValue, 'SYP') : f.money(usd, 'USD');
  const spendingSyp = sp ? (sp.syp ?? syp(sp.usd)) : null;
  const basis =
    sp == null
      ? null
      : sp.kind === 'own'
        ? t.emergency.basisOwn
        : t.emergency.basisExpenses(fmtMonth(sp.months[0], f.lang, 'short'), fmtMonth(sp.months[sp.months.length - 1], f.lang, 'short'), sp.months.length);
  const tone = st.level === 'reached' ? 'bg-pos' : st.level === 'thin' ? 'bg-warn' : 'bg-accent';
  const scope = filter === 'all' ? t.common.allPortfolios : portfolioName(portfolios.find((p) => p.id === filter), t);

  return (
    <section aria-labelledby={titleId} className="mt-4 rounded-xl border border-line bg-surface p-5 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={titleId} className="flex items-center gap-2 text-[13px] font-normal text-ink-2">
            <LifeBuoy className="h-4 w-4 text-muted" aria-hidden />
            {t.emergency.title}
            {portfolios.length > 1 && <span className="text-muted">· {scope}</span>}
          </h2>
          {covered != null && coveredText != null ? (
            <p className="mt-1.5 flex flex-wrap items-baseline gap-x-2">
              <span className="tnum text-lg font-semibold text-ink">{t.emergency.months(Number(covered.toFixed(1)), coveredText)}</span>
              <span className="text-sm text-ink-2">{t.emergency.coveredBy}</span>
            </p>
          ) : (
            <p className="mt-1.5 text-sm text-ink-2">{sp && sp.usd == null ? t.emergency.noRate : t.emergency.noSpending}</p>
          )}
        </div>
        <Button size="sm" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEditing(true)}>
          {settings.emergencyMonthly != null || settings.emergencyMonths !== DEFAULT_EMERGENCY_TARGET ? t.emergency.edit : t.emergency.set}
        </Button>
      </div>

      {covered != null && (
        <>
          <div
            className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-surface-2"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(ratio * 100)}
            aria-valuetext={f.privacy ? undefined : t.emergency.progress(coveredText ?? '', st.target)}
            aria-label={t.emergency.title}
          >
            <div className={cx('h-full rounded-full transition-[width] duration-700 ease-out', tone)} style={{ width: `${ratio * 100}%` }} />
          </div>
          <p
            className={cx(
              'mt-2 flex items-start gap-1.5 text-xs font-medium',
              st.level === 'reached' ? 'text-pos' : st.level === 'thin' ? 'text-warn' : 'text-ink-2',
            )}
          >
            {st.level === 'reached' ? (
              <CircleCheck className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
            ) : st.level === 'thin' ? (
              <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
            ) : null}
            <span>
              {st.level === 'reached'
                ? t.emergency.reached(st.target)
                : `${t.emergency.short(money(st.shortUsd), st.target)}${st.level === 'thin' ? ` ${t.emergency.thin}` : ''}`}
            </span>
          </p>
        </>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-2">
        <span className="tnum">{t.emergency.cash(money(st.cashUsd, st.cashSyp))}</span>
        {sp && sp.usd != null && (
          <span className="tnum">
            {t.emergency.perMonth(money(sp.usd, spendingSyp))} <span className="text-muted">· {basis}</span>
          </span>
        )}
      </div>
      {st.cashCount === 0 && <p className="mt-2 text-xs text-ink-2">{t.emergency.noCash}</p>}
      {st.missing > 0 && (
        <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-warn">
          <TriangleAlert className="h-3.5 w-3.5" aria-hidden />
          {t.emergency.missing(st.missing)}
        </p>
      )}
      <p className="mt-2 flex items-start gap-1.5 text-xs text-muted">
        <Info className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
        {t.emergency.hint}
      </p>
      {editing && <EmergencyForm onClose={() => setEditing(false)} />}
    </section>
  );
}

export function EmergencyForm({ onClose }: { onClose: () => void }) {
  const t = useT();
  const s = useStore((st) => st.settings);
  const [target, setTarget] = useState<EmergencyTarget>(s.emergencyMonths);
  const [source, setSource] = useState<'expenses' | 'own'>(s.emergencyMonthly != null ? 'own' : 'expenses');
  const [amountStr, setAmountStr] = useState(toInput(s.emergencyMonthly));
  const [currency, setCurrency] = useState<'USD' | 'SYP'>(s.emergencyCurrency);
  const [error, setError, fieldsRef] = useFormError();
  const [saving, setSaving] = useState(false);

  async function save(monthly: number | null) {
    setSaving(true);
    try {
      await saveSettings({ emergencyMonths: target, emergencyMonthly: monthly, emergencyCurrency: currency });
      onClose();
    } catch (e) {
      toast(`${t.common.somethingWrong}: ${errorText(e)}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  function submit() {
    if (source === 'expenses') return void save(null);
    const v = parseNum(amountStr);
    if (v == null) return setError(amountStr.trim() ? t.common.enterNumber : t.common.required);
    if (v <= 0) return setError(t.common.mustBePositive);
    void save(v);
  }

  return (
    <Modal
      open
      title={t.emergency.title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t.common.cancel}</Button>
          <Button variant="primary" loading={saving} onClick={submit}>
            {t.common.save}
          </Button>
        </>
      }
    >
      <div ref={fieldsRef} className="space-y-4">
        <Field label={t.emergency.target}>
          {() => (
            <Segmented
              value={target}
              onChange={setTarget}
              options={EMERGENCY_TARGETS.map((n) => ({ value: n, label: t.emergency.targetMonths(n) }))}
            />
          )}
        </Field>
        <Field label={t.emergency.spendingFrom}>
          {() => (
            <Segmented
              value={source}
              onChange={(v) => {
                setSource(v);
                setError(null);
              }}
              options={[
                { value: 'expenses', label: t.emergency.fromExpenses },
                { value: 'own', label: t.emergency.ownAmount },
              ]}
            />
          )}
        </Field>
        {source === 'own' && (
          <div className="flex flex-wrap items-start gap-4">
            {/* Lined up by their tops: a "Read as" or error line under the amount must not push the currency switch down. */}
            <Field label={t.emergency.amount} error={error} className="min-w-[200px] flex-1">
              {(id) => (
                <NumberInput
                  id={id}
                  value={amountStr}
                  placeholder="0"
                  onChange={(e) => {
                    setAmountStr(e.target.value);
                    setError(null);
                  }}
                />
              )}
            </Field>
            <Field label={t.emergency.currency}>
              {() => (
                <Segmented
                  value={currency}
                  onChange={setCurrency}
                  options={[
                    { value: 'USD', label: 'USD $' },
                    { value: 'SYP', label: 'SYP' },
                  ]}
                />
              )}
            </Field>
          </div>
        )}
        <p className="text-xs text-muted">{t.emergency.formHint}</p>
      </div>
    </Modal>
  );
}
