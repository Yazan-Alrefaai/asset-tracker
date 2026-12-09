/**
 * Importing income & expenses from a CSV file the app exported (possibly edited in a spreadsheet).
 * Pure: turns the file text into a plan (what to add, what is already there, what could not be read),
 * which the app shows as a preview before saving anything.
 */
import { FLOW_CSV_HEADER } from './backup';
import { builtInCategories, normalizeSearch } from './cashflow';
import { cellText, parseCsv } from './csv';
import type { CashFlow, FlowKind, NewCashFlow } from './model';

/** Why a row could not be read; 'unclear' is a number that reads two ways (is 1.500 one and a half or 1500?). */
export type ImportProblem = 'date' | 'kind' | 'amount' | 'currency' | 'rate' | 'unclear';

export interface ImportPlan {
  add: NewCashFlow[];
  /**
   * Rows already in the app (same date, kind, amount, currency, category and note, in the portfolio the
   * row names), skipped.
   */
  duplicates: number;
  /** Rows that could not be read, with their row number as a spreadsheet shows it (header = 1). */
  problems: { row: number; reason: ImportProblem }[];
  /** Portfolio names in the file that match no portfolio here. */
  unknownPortfolios: string[];
  /** Positions in `add` whose portfolio was unknown (they use the fallback until the user picks one). */
  unknownRows: number[];
}

export interface ImportContext {
  existing: Pick<CashFlow, 'portfolioId' | 'date' | 'kind' | 'amount' | 'currency' | 'category' | 'note'>[];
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

/** Key used to spot an entry that is already in the app (the portfolio is compared separately). */
export function flowKey(f: Pick<CashFlow, 'date' | 'kind' | 'amount' | 'currency' | 'category' | 'note'>): string {
  return [f.date, f.kind, Number(f.amount.toFixed(6)), f.currency, f.category, f.note.trim()].join('|');
}

function validDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
}

type DecimalMark = '.' | ',';

/** The number columns of the export. They come from one spreadsheet, so they all use one decimal mark. */
const NUMBER_COLUMNS = ['amount', 'usd_rate', 'syp_rate', 'amount_usd', 'amount_syp'];

/**
 * A number written with that decimal mark. The other mark, a space (also a no-break one) or an apostrophe
 * may group thousands, but only in groups of three after a first group that does not start with 0.
 */
const NUMBER: Record<DecimalMark, RegExp> = {
  '.': /^(-?)([1-9]\d{0,2}(?:[,\s'’]\d{3})+|\d*)(?:\.(\d*))?$/,
  ',': /^(-?)([1-9]\d{0,2}(?:[.\s'’]\d{3})+|\d*)(?:,(\d*))?$/,
};

/** Arabic-Indic and Persian digits as 0-9. */
function latinDigits(s: string): string {
  return s.replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) - (d >= '۰' ? 0x06f0 : 0x0660)));
}

/** A number cell read with `mark` as the decimal mark, or null when it cannot be read that way. */
function readWith(cell: string, mark: DecimalMark): number | null {
  // ٫ and ٬ are the Arabic decimal and thousands marks, the same in every file.
  const s = latinDigits(cell).replace(/٫/g, mark).replace(/٬/g, mark === '.' ? ',' : '.');
  const m = NUMBER[mark].exec(s);
  if (!m || !/\d/.test(s)) return null;
  const [, sign, whole, fraction] = m;
  return Number(`${sign}${whole.replace(/\D/g, '') || '0'}.${fraction || '0'}`);
}

function readings(cell: string): Record<DecimalMark, number | null> {
  return { '.': readWith(cell, '.'), ',': readWith(cell, ',') };
}

/**
 * The decimal mark of the whole file, from the cells that can be read only one way ("0,92", "1,234.56",
 * "12.5"), or null when none shows it or they disagree. Spreadsheets save numbers the way the computer
 * writes them: "." in English or Arabic, "," in German, Turkish or French. The separator between cells
 * says little: Arabic Excel puts ";" between cells but writes 1,500.5.
 */
function decimalMark(cells: string[]): DecimalMark | null {
  const shown = new Set<DecimalMark>();
  for (const cell of cells) {
    const r = readings(cell);
    if (r['.'] != null && r[','] == null) shown.add('.');
    if (r[','] != null && r['.'] == null) shown.add(',');
  }
  return shown.size === 1 ? (shown.has('.') ? '.' : ',') : null;
}

/** A number as the export writes it (JavaScript's own way): no thousands separators, no 0 at the end of decimals. */
const EXPORTED_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d*[1-9])?$/;

/**
 * "." for a file in the app's own export layout: its columns in order, "," between cells, and every number
 * written as the export writes numbers. The export always uses "." as the decimal mark, so such a file
 * decides it even when no number shows it (81.301 dinars at a 3.127 rate). A spreadsheet that uses "," as
 * the decimal mark puts ";" between cells or "," inside a number with decimals, and grouped thousands such
 * as 25.000 are not written the export's way. Null for any other file.
 */
function exportMark(header: string[], delimiter: ',' | ';', numbers: string[]): DecimalMark | null {
  const own = delimiter === ',' && header.join(',') === FLOW_CSV_HEADER.join(',') && numbers.every((n) => n === '' || EXPORTED_NUMBER.test(n));
  return own ? '.' : null;
}

/**
 * A number cell: null when empty or not a number, 'unclear' when it reads as two different numbers
 * (25.000 is 25 or 25000) and nothing in the file says which: guessing would save money 1000 times off.
 */
function numberCell(cell: string, mark: DecimalMark | null): number | null | 'unclear' {
  const r = readings(cell);
  if (r['.'] == null || r[','] == null || r['.'] === r[',']) return r['.'] ?? r[','];
  return mark ? r[mark] : 'unclear';
}

/** A Map, so a kind such as "constructor" finds nothing (a plain object would answer with its own methods). */
const KIND_WORDS = new Map<string, FlowKind>([
  ['income', 'income'],
  ['expense', 'expense'],
  ['دخل', 'income'],
  ['مصروف', 'expense'],
]);

export function planFlowImport(text: string, ctx: ImportContext): ImportPlan {
  const { rows, delimiter } = parseCsv(text);
  const header = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
  if (REQUIRED.some((c) => !header.includes(c))) throw new NotAFlowFile();
  const col = (name: string) => header.indexOf(name);
  // cellText takes off the "'" the export puts before text a spreadsheet would run as a formula.
  const cell = (r: string[], name: string) => (col(name) >= 0 ? cellText((r[col(name)] ?? '').trim()) : '');
  const numbers = rows.slice(1).flatMap((r) => NUMBER_COLUMNS.map((name) => cell(r, name)));
  const mark = decimalMark(numbers) ?? exportMark(header, delimiter, numbers);

  const portfolioByName = new Map<string, number>();
  /** Names that more than one portfolio goes by: entries under such a name may be in any of them. */
  const sharedNames = new Set<string>();
  for (const p of ctx.portfolios) {
    for (const n of p.names) {
      if (!n.trim()) continue;
      const name = normalizeSearch(n);
      const before = portfolioByName.get(name);
      if (before != null && before !== p.id) sharedNames.add(name);
      portfolioByName.set(name, p.id);
    }
  }

  const plan: ImportPlan = { add: [], duplicates: 0, problems: [], unknownPortfolios: [], unknownRows: [] };
  /** Rows that can be saved, in file order. `own`: the file names the portfolio, and it is one of ours. */
  const read: { flow: NewCashFlow; unknown: boolean; own: boolean }[] = [];
  rows.slice(1).forEach((r, i) => {
    const row = i + 2;
    const problem = (reason: ImportProblem) => plan.problems.push({ row, reason });

    const date = cell(r, 'date');
    if (!validDate(date)) return problem('date');
    const kind = KIND_WORDS.get(normalizeSearch(cell(r, 'kind')));
    if (!kind) return problem('kind');
    const amount = numberCell(cell(r, 'amount'), mark);
    if (amount === 'unclear') return problem('unclear');
    if (amount == null || !(amount > 0)) return problem('amount');
    const currency = cell(r, 'currency').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) return problem('currency');
    const usdRate = currency === 'USD' ? 1 : numberCell(cell(r, 'usd_rate'), mark);
    if (usdRate === 'unclear') return problem('unclear');
    if (usdRate == null || !(usdRate > 0)) return problem('rate');
    const sypRate = numberCell(cell(r, 'syp_rate'), mark);
    if (sypRate === 'unclear') return problem('unclear');

    const rawCategory = cell(r, 'category');
    const wanted = normalizeSearch(rawCategory);
    const category = !rawCategory
      ? 'other'
      : (builtInCategories(kind).find((k) => k === rawCategory || ctx.categoryLabels(kind, k).some((l) => normalizeSearch(l) === wanted)) ??
        rawCategory);

    const portfolioName = cell(r, 'portfolio');
    const name = normalizeSearch(portfolioName);
    let portfolioId = portfolioName ? portfolioByName.get(name) : ctx.fallbackPortfolioId;
    const unknown = portfolioId == null;
    if (unknown && !plan.unknownPortfolios.includes(portfolioName)) plan.unknownPortfolios.push(portfolioName);
    portfolioId ??= ctx.fallbackPortfolioId;

    read.push({
      flow: {
        portfolioId,
        kind,
        date,
        amount,
        currency,
        category,
        usdRate,
        sypRate: sypRate != null && sypRate > 0 ? sypRate : null,
        note: cell(r, 'note'),
      },
      unknown,
      own: !!portfolioName && !unknown && !sharedNames.has(name),
    });
  });

  // Entries already in the app, by everything but the portfolio, with the portfolio of each one.
  const existing = new Map<string, number[]>();
  for (const f of ctx.existing) {
    const list = existing.get(flowKey(f));
    if (list) list.push(f.portfolioId);
    else existing.set(flowKey(f), [f.portfolioId]);
  }
  /** Uses up an entry already in the app like this one: in its own portfolio, or (`anywhere`) in any. */
  const takeExisting = (f: NewCashFlow, anywhere: boolean): boolean => {
    const list = existing.get(flowKey(f)) ?? [];
    const i = anywhere ? list.length - 1 : list.indexOf(f.portfolioId);
    if (i < 0) return false;
    list.splice(i, 1);
    return true;
  };
  // The same bill can be paid from two portfolios, so a row is matched in the portfolio it names. Those rows
  // go first, so a row that may be in any portfolio cannot use up their match.
  const already = read.map((x) => x.own && takeExisting(x.flow, false));
  read.forEach((x, i) => {
    if (!x.own) already[i] = takeExisting(x.flow, true);
  });
  read.forEach((x, i) => {
    if (already[i]) {
      plan.duplicates++;
    } else {
      if (x.unknown) plan.unknownRows.push(plan.add.length);
      plan.add.push(x.flow);
    }
  });
  return plan;
}
