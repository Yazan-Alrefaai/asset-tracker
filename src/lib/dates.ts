/** Today's date in the user's local time zone, as YYYY-MM-DD. */
export function todayLocal(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * The earliest date the forms take. Old family gold and zakat holding times go back decades, so no
 * recent floor; but a year below 1900 is a typing slip (a browser saves "26" as the year 0026).
 */
const MIN_YEAR = 1900;
export const MIN_DATE = `${MIN_YEAR}-01-01`;

/**
 * Why a date from a date box can't be saved, or null when it can. Future dates are refused too: a
 * buy counts in today's holdings, and a repeating entry would start on the wrong day.
 */
export function dateProblem(date: string, today: string = todayLocal()): 'missing' | 'tooEarly' | 'future' | null {
  const m = /^(\d{4,6})-\d{2}-\d{2}$/.exec(date);
  if (!m) return 'missing';
  const year = Number(m[1]);
  if (year < MIN_YEAR) return 'tooEarly';
  // Browsers allow years up to 275760; compare those by number, as text "10000-…" sorts before "2026-…".
  if (year > 9999 || date > today) return 'future';
  return null;
}

export function nowIso(): string {
  return new Date().toISOString();
}

/** Seconds since an ISO timestamp (Infinity when missing or invalid). */
export function ageSeconds(iso: string | null | undefined, now = Date.now()): number {
  if (!iso) return Infinity;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.max(0, (now - t) / 1000) : Infinity;
}
