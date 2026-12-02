import { CircleAlert, CircleCheck, CopyCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import { MESSAGES, useT } from '../i18n';
import { NotAFlowFile, planFlowImport, type ImportPlan } from '../lib/flowImport';
import { importCashFlows } from '../state/actions';
import { portfolioName } from '../state/derived';
import { errorText, toast, useStore } from '../state/store';
import { categoryLabel } from './flowText';
import { useFmt } from './Money';
import { Button, Field, Modal, Select } from './ui';

const SHOWN_PROBLEMS = 8;
const SHOWN_ROWS = 5;

/** Preview of an income & expenses CSV before anything is saved. */
export function ImportFlowsDialog({ text, onClose }: { text: string; onClose: () => void }) {
  const t = useT();
  const f = useFmt();
  const existing = useStore((s) => s.cashflows);
  const portfolios = useStore((s) => s.portfolios);
  const filter = useStore((s) => s.portfolioFilter);
  const fallback = filter === 'all' ? (portfolios[0]?.id ?? 1) : filter;

  const result = useMemo((): { plan: ImportPlan } | { error: 'notOurs' } => {
    try {
      const plan = planFlowImport(text, {
        existing,
        portfolios: portfolios.map((p) => ({ id: p.id, names: [p.name, portfolioName(p, MESSAGES.en), portfolioName(p, MESSAGES.ar)] })),
        categoryLabels: (kind, key) => [categoryLabel(kind, key, MESSAGES.en), categoryLabel(kind, key, MESSAGES.ar)],
        fallbackPortfolioId: fallback,
      });
      return { plan };
    } catch (e) {
      if (e instanceof NotAFlowFile) return { error: 'notOurs' };
      throw e;
    }
    // Planned once per opened file, so the preview doesn't change under the user.
  }, [text]);

  const [target, setTarget] = useState(fallback);
  const [saving, setSaving] = useState(false);
  const plan = 'plan' in result ? result.plan : null;
  const count = plan?.add.length ?? 0;

  async function confirm() {
    if (!plan) return;
    setSaving(true);
    try {
      const add = plan.add.map((x, i) => (plan.unknownRows.includes(i) ? { ...x, portfolioId: target } : x));
      await importCashFlows(add);
      onClose();
    } catch (e) {
      toast(`${t.common.somethingWrong}: ${errorText(e)}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      wide
      title={t.importFlows.title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t.common.cancel}</Button>
          {plan && (
            <Button variant="primary" loading={saving} disabled={!count} onClick={confirm}>
              {t.importFlows.confirm(count)}
            </Button>
          )}
        </>
      }
    >
      {!plan ? (
        <p className="flex gap-2 text-sm text-ink-2">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-neg" aria-hidden />
          {t.importFlows.notOurs}
        </p>
      ) : (
        <div className="space-y-4 text-sm">
          <ul className="space-y-1.5">
            <li className="flex items-center gap-2 font-medium text-ink">
              <CircleCheck className="h-4 w-4 shrink-0 text-pos" aria-hidden />
              {count ? t.importFlows.toAdd(count) : t.importFlows.nothingNew}
            </li>
            {plan.duplicates > 0 && (
              <li className="flex items-center gap-2 text-ink-2">
                <CopyCheck className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                {t.importFlows.duplicates(plan.duplicates)}
              </li>
            )}
            {plan.problems.length > 0 && (
              <li className="text-ink-2">
                <span className="flex items-center gap-2 font-medium text-warn">
                  <CircleAlert className="h-4 w-4 shrink-0" aria-hidden />
                  {t.importFlows.problems(plan.problems.length)}
                </span>
                <ul className="mt-1 space-y-0.5 ps-6 text-xs">
                  {plan.problems.slice(0, SHOWN_PROBLEMS).map((p) => (
                    <li key={p.row}>
                      {t.importFlows.row(p.row)}: {t.importFlows.reasons[p.reason]}
                    </li>
                  ))}
                  {plan.problems.length > SHOWN_PROBLEMS && <li className="text-muted">{t.importFlows.more(plan.problems.length - SHOWN_PROBLEMS)}</li>}
                </ul>
              </li>
            )}
          </ul>

          {plan.unknownPortfolios.length > 0 && plan.unknownRows.length > 0 && portfolios.length > 0 && (
            <Field label={t.importFlows.unknownPortfolio(plan.unknownPortfolios.filter(Boolean).join('، '))}>
              {(id) => (
                <Select id={id} value={String(target)} onChange={(e) => setTarget(Number(e.target.value))} className="max-w-xs">
                  {portfolios.map((p) => (
                    <option key={p.id} value={p.id}>
                      {portfolioName(p, t)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}

          {count > 0 && (
            <div>
              <h3 className="mb-1.5 text-[13px] font-medium text-ink-2">{t.importFlows.preview}</h3>
              <table className="w-full text-sm">
                <tbody>
                  {plan.add.slice(0, SHOWN_ROWS).map((x, i) => (
                    <tr key={i} className="border-t border-line first:border-t-0">
                      <td className="tnum py-1.5 pe-3 text-ink-2">{f.date(x.date)}</td>
                      <td className="py-1.5 pe-3 text-ink">{categoryLabel(x.kind, x.category, t)}</td>
                      <td className="max-w-[200px] truncate py-1.5 pe-3 text-muted">{x.note}</td>
                      <td className={x.kind === 'income' ? 'tnum py-1.5 text-end text-pos' : 'tnum py-1.5 text-end text-ink'}>
                        {f.money(x.kind === 'income' ? x.amount : -x.amount, x.currency, { sign: true })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {count > SHOWN_ROWS && <p className="mt-1 text-xs text-muted">{t.importFlows.more(count - SHOWN_ROWS)}</p>}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
