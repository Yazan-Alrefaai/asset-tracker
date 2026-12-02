/**
 * Importing income & expenses from a CSV file the app exported (possibly edited in a spreadsheet).
 * Pure: turns the file text into a plan (what to add, what is already there, what could not be read),
 * which the app shows as a preview before saving anything.
 */
import { builtInCategories, normalizeSearch } from './cashflow';
import { parseCsv } from './csv';
import { parseNum } from './format';
import type { CashFlow, FlowKind, NewCashFlow } from './model';

export type ImportProblem = 'date' | 'kind' | 'amount' | 'currency' | 'rate';

export interface ImportPlan {
  add: NewCashFlow[];
  /** Rows already in the app (same date, kind, amount, currency, category and note), skipped. */
  duplicates: number;
  /** Rows that could not be read, with their row number as a spreadsheet shows it (header = 1). */
  problems: { row: number; reason: ImportProblem }[];
  /** Portfolio names in the file that match no portfolio here. */
  unknownPortfolios: string[];
  /** Positions in `add` whose portfolio was unknown (they use the fallback until the user picks one). */
  unknownRows: number[];
}

export interface ImportContext {
  existing: Pick<CashFlow, 'date' | 'kind' | 'amount' | 'currency' | 'category' | 'note'>[];
  /** Every name a portfolio may have in a file: its own name and its display name in each language. */
  portfolios: { id: number; names: string[] }[];
  /** The labels of a built-in category in each language. */
  categoryLabels: (kind: FlowKind, key: string) => string[];
  fallbackPortfolioId: number;
}

/** The file is not an income & expenses export (missing columns). */
export class NotAFlowFile extends Error {
  constructor() {
    super('not an income & expenses file');
  }
}

const REQUIRED = ['date', 'kind', 'amount', 'currency'] as const;

/** Key used to spot an entry that is already in the app. */
export function flowKey(f: Pick<CashFlow, 'date' | 'kind' | 'amount' | 'currency' | 'category' | 'note'>): string {
  return [f.date, f.kind, Number(f.amount.toFixed(6)), f.currency, f.category, f.note.trim()].join('|');
}

function validDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
}

/** A number cell. In ";"-separated files a single comma is the decimal point (1,5 = 1.5). */
function numberCell(raw: string | undefined, delimiter: ',' | ';'): number | null {
  const s = (raw ?? '').trim();
  if (!s) return null;
  return parseNum(delimiter === ';' && /^-?\d+,\d+$/.test(s) ? s.replace(',', '.') : s);
}

const KIND_WORDS: Record<string, FlowKind> = { income: 'income', expense: 'expense', دخل: 'income', مصروف: 'expense' };

export function planFlowImport(text: string, ctx: ImportContext): ImportPlan {
  const { rows, delimiter } = parseCsv(text);
  const header = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
  if (REQUIRED.some((c) => !header.includes(c))) throw new NotAFlowFile();
  const col = (name: string) => header.indexOf(name);
  const cell = (r: string[], name: string) => (col(name) >= 0 ? (r[col(name)] ?? '').trim() : '');

  const remaining = new Map<string, number>();
  for (const f of ctx.existing) remaining.set(flowKey(f), (remaining.get(flowKey(f)) ?? 0) + 1);

  const portfolioByName = new Map<string, number>();
  for (const p of ctx.portfolios) for (const n of p.names) if (n.trim()) portfolioByName.set(normalizeSearch(n), p.id);

  const plan: ImportPlan = { add: [], duplicates: 0, problems: [], unknownPortfolios: [], unknownRows: [] };
  rows.slice(1).forEach((r, i) => {
    const row = i + 2;
    const problem = (reason: ImportProblem) => plan.problems.push({ row, reason });

    const date = cell(r, 'date');
    if (!validDate(date)) return problem('date');
    const kind = KIND_WORDS[normalizeSearch(cell(r, 'kind'))];
    if (!kind) return problem('kind');
    const amount = numberCell(cell(r, 'amount'), delimiter);
    if (amount == null || !(amount > 0)) return problem('amount');
    const currency = cell(r, 'currency').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) return problem('currency');
    const usdRate = currency === 'USD' ? 1 : numberCell(cell(r, 'usd_rate'), delimiter);
    if (usdRate == null || !(usdRate > 0)) return problem('rate');
    const sypRate = numberCell(cell(r, 'syp_rate'), delimiter);

    const rawCategory = cell(r, 'category');
    const wanted = normalizeSearch(rawCategory);
    const category = !rawCategory
      ? 'other'
      : (builtInCategories(kind).find((k) => k === rawCategory || ctx.categoryLabels(kind, k).some((l) => normalizeSearch(l) === wanted)) ??
        rawCategory);

    const portfolioName = cell(r, 'portfolio');
    let portfolioId = portfolioName ? portfolioByName.get(normalizeSearch(portfolioName)) : ctx.fallbackPortfolioId;
    const unknown = portfolioId == null;
    if (unknown && !plan.unknownPortfolios.includes(portfolioName)) plan.unknownPortfolios.push(portfolioName);
    portfolioId ??= ctx.fallbackPortfolioId;

    const flow: NewCashFlow = {
      portfolioId,
      kind,
      date,
      amount,
      currency,
      category,
      usdRate,
      sypRate: sypRate != null && sypRate > 0 ? sypRate : null,
      note: cell(r, 'note'),
    };
    const key = flowKey(flow);
    const left = remaining.get(key) ?? 0;
    if (left > 0) {
      remaining.set(key, left - 1);
      plan.duplicates++;
      return;
    }
    if (unknown) plan.unknownRows.push(plan.add.length);
    plan.add.push(flow);
  });
  return plan;
}
