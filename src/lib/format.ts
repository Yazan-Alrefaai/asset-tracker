import type { AssetType } from './model';
import type { Language } from './settings';

/** Arabic uses Western digits (1,234.5) so financial numbers stay easy to compare. */
export function intlLocale(lang: Language): string {
  return lang === 'ar' ? 'ar-SY-u-nu-latn' : 'en-US';
}

const nfCache = new Map<string, Intl.NumberFormat>();
function nf(lang: Language, opts: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = lang + JSON.stringify(opts);
  let f = nfCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat(intlLocale(lang), opts);
    nfCache.set(key, f);
  }
  return f;
}

export const DASH = '—';
/** Shown instead of the user's own amounts while numbers are hidden. */
export const MASK = '•••••';

/** True when a formatted number has no digit but 0 ("0.00", "-0", "0.00%"), whatever sign it carries. */
const readsZero = (s: string) => !/[1-9]/.test(s);

/**
 * Decimals for an amount: SYP none from 1,000 up and 2 below; other currencies 2 from 1 up, 4 from
 * 0.01 and 6 below. Under 1 there are always at least 3 significant digits, so a sub-cent price never
 * reads as zero (Shiba Inu at $0.0000125 is 0.00191 pounds).
 */
export function moneyDecimals(v: number, currency: string): number {
  const a = Math.abs(v);
  // Closer to zero than this is float noise (250 × 131.3 ÷ 131.3 − 250), not money, so it reads like 0.
  // Pound amounts are about 150 times bigger than dollar ones, and so is their noise.
  if (!(a >= (currency === 'SYP' ? 1e-7 : 1e-9))) return currency === 'SYP' ? 0 : 2;
  // Chosen for the amount as it will read, so 999.996 pounds show as "1,000" like 1,000 does.
  return decimalsFor(Number(a.toFixed(decimalsFor(a, currency))), currency);
}

function decimalsFor(a: number, currency: string): number {
  const usual = currency === 'SYP' ? (a >= 1000 ? 0 : 2) : a >= 1 ? 2 : a >= 0.01 ? 4 : 6;
  return a < 1 ? Math.max(usual, 2 - Math.floor(Math.log10(a))) : usual;
}

/**
 * 0 for a result under a billionth of the amounts it was worked out from (the profit taken on millions
 * of pounds of sales, income minus expenses): that is float noise, not money. It has to go where it is
 * worked out, because noise from big enough sums (1.2e-7 pounds on 480 million) gets past the floors above.
 */
export function zeroIfNoise(v: number, scale: number): number {
  return Math.abs(v) < Math.abs(scale) * 1e-9 ? 0 : v;
}

export interface MoneyOpts {
  decimals?: number;
  compact?: boolean;
  sign?: boolean;
}

const SYMBOLS: Record<string, string> = { USD: '$', EUR: '€', GBP: '£' };

/** Keeps a signed number together left-to-right inside Arabic text (so "-45" never shows as "45-"). */
const LRI = '⁦';
const PDI = '⁩';
export const isolate = (s: string, lang: Language) => (lang === 'ar' ? `${LRI}${s}${PDI}` : s);

/**
 * Money: "$1,234.50", "SYP 152,250" in English; "$1,234.50", "152,250 ل.س" in Arabic.
 * Digits are always Western so amounts are easy to compare.
 */
export function fmtMoney(v: number | null | undefined, currency: string, lang: Language, o: MoneyOpts = {}): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  const digits = moneyDigits(v, currency, lang, o);
  // The sign follows the digits: an amount that rounds to zero reads "$0.00", never "+$0.00" or "-$0.00".
  const sign = readsZero(digits) ? '' : v < 0 ? '-' : o.sign && v > 0 ? '+' : '';
  const sym = SYMBOLS[currency];
  if (lang === 'ar') {
    if (sym) return isolate(`${sign}${sym}${digits}`, lang);
    return `${isolate(`${sign}${digits}`, lang)} ${currency === 'SYP' ? 'ل.س' : currency}`;
  }
  return sym ? `${sign}${sym}${digits}` : `${sign}${currency} ${digits}`;
}

/** The digits fmtMoney shows for `v`, without sign or currency. */
function moneyDigits(v: number, currency: string, lang: Language, o: MoneyOpts): string {
  const d = o.decimals ?? (o.compact ? 1 : moneyDecimals(v, currency));
  return nf(lang, {
    minimumFractionDigits: o.compact ? 0 : d,
    maximumFractionDigits: d,
    notation: o.compact ? 'compact' : 'standard',
  }).format(Math.abs(v));
}

/**
 * The sign an amount reads with in fmtMoney: 1, -1, or 0 when it rounds to zero (float noise such as
 * 250 × 131.3 ÷ 131.3 − 250). A colour or arrow chosen from it always agrees with the digits.
 */
export function moneySign(v: number | null | undefined, currency: string, o: MoneyOpts = {}): -1 | 0 | 1 {
  if (v == null || !Number.isFinite(v) || readsZero(moneyDigits(v, currency, 'en', o))) return 0;
  return v > 0 ? 1 : -1;
}

/**
 * Y axis for prices between `lo` and `hi`: about 5 evenly spaced round ticks (101, 101.5, 102 or
 * 15,500, 15,750, 16,000), and labels with exactly the decimals the step needs, so neighbouring
 * ticks never read the same. From 100,000 up the labels are shortened (9.25M).
 */
export function priceAxis(lo: number, hi: number, lang: Language): { ticks: number[]; format: (v: number) => string } {
  // A missing or infinite end takes the other one's value, so the axis never reads "NaN".
  if (!Number.isFinite(lo)) lo = Number.isFinite(hi) ? hi : 0;
  if (!Number.isFinite(hi)) hi = lo;
  // A range thinner than float noise (a billionth of the value) is a flat line, not 17-decimal ticks.
  const span = hi - lo > Math.abs(hi) * 1e-9 ? hi - lo : Math.abs(hi) * 0.02 || 1;
  const raw = span / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const first = Math.floor(lo / step + 1e-9) * step;
  const last = Math.ceil(hi / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let i = 0; first + i * step <= last + step / 2 && i < 50; i++) ticks.push(Number((first + i * step).toPrecision(12)));
  if (ticks.length < 2) ticks.push(Number((first + step).toPrecision(12)));
  const top = Math.max(Math.abs(ticks[0]), Math.abs(ticks[ticks.length - 1]));
  const big = top >= 100_000;
  const scale = big ? 10 ** (3 * Math.floor(Math.log10(top) / 3)) : 1;
  // Decimals of the step itself (0.25 → 2, 2.5 → 1, 50 → 0, 5e-7 → 7), in the shortened unit when there
  // is one. They are read from the exponent because String(5e-7) is "5e-7"; Intl allows at most 20.
  const [mantissa, exponent] = Number((step / scale).toPrecision(6)).toExponential().split('e');
  const decimals = Math.min(20, Math.max(0, (mantissa.split('.')[1] ?? '').length - Number(exponent)));
  const f = nf(lang, { notation: big ? 'compact' : 'standard', minimumFractionDigits: 0, maximumFractionDigits: decimals });
  return { ticks, format: (v) => f.format(v) };
}

export function fmtNum(v: number | null | undefined, lang: Language, maxDecimals = 2, minDecimals = 0): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  const f = nf(lang, { minimumFractionDigits: minDecimals, maximumFractionDigits: maxDecimals });
  const s = f.format(v);
  // A value that rounds to zero (-0.001, or -0 itself) reads "0", never "-0".
  if (readsZero(s)) return f.format(0);
  return v < 0 ? isolate(s, lang) : s;
}

export function qtyDecimals(type: AssetType): number {
  switch (type) {
    case 'crypto':
      return 8;
    case 'gold':
    case 'silver':
      return 3;
    case 'cash':
      return 2;
    default:
      return 4;
  }
}

/** The formatter fmtPct uses for `v`: 2 decimals under 10%, 1 from there. */
function pctFormat(v: number, lang: Language, sign: boolean): Intl.NumberFormat {
  return nf(lang, {
    style: 'percent',
    minimumFractionDigits: Math.abs(v) < 0.1 ? 2 : 1,
    maximumFractionDigits: Math.abs(v) < 0.1 ? 2 : 1,
    signDisplay: sign ? 'exceptZero' : 'auto',
  });
}

export function fmtPct(v: number | null | undefined, lang: Language, sign = true): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  const f = pctFormat(v, lang, sign);
  const s = f.format(v);
  // A share that rounds to zero reads "0.00%", never "-0.00%".
  return isolate(readsZero(s) ? f.format(0) : s, lang);
}

/**
 * The sign a share reads with in fmtPct: 1, -1, or 0 when it rounds to "0.00%" (a price that moved
 * 0.004% in a day). A colour or arrow chosen from it always agrees with the digits, as with moneySign.
 */
export function pctSign(v: number | null | undefined): -1 | 0 | 1 {
  if (v == null || !Number.isFinite(v) || readsZero(pctFormat(v, 'en', false).format(v))) return 0;
  return v > 0 ? 1 : -1;
}

export function fmtDate(isoDate: string, lang: Language): string {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return new Intl.DateTimeFormat(intlLocale(lang), { year: 'numeric', month: 'short', day: 'numeric' }).format(
    new Date(y, m - 1, d),
  );
}

export function fmtShortDate(isoDate: string, lang: Language): string {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return new Intl.DateTimeFormat(intlLocale(lang), { month: 'short', day: 'numeric' }).format(new Date(y, m - 1, d));
}

/** "2026-11" → "Nov 2026" (short) or "November 2026" (long). */
export function fmtMonth(key: string, lang: Language, style: 'short' | 'long' = 'long'): string {
  const [y, m] = key.split('-').map(Number);
  if (!y || !m) return key;
  return new Intl.DateTimeFormat(intlLocale(lang), {
    month: style === 'long' ? 'long' : 'short',
    year: style === 'long' ? 'numeric' : '2-digit',
  }).format(new Date(y, m - 1, 1));
}

export function fmtAgo(iso: string | null | undefined, lang: Language, now = Date.now()): string {
  if (!iso) return DASH;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return DASH;
  const s = Math.round((t - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat(intlLocale(lang), { numeric: 'auto' });
  const a = Math.abs(s);
  if (a < 45) return rtf.format(Math.min(0, s), 'second');
  if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  return rtf.format(Math.round(s / 86400), 'day');
}

const DIGIT_MAP: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

/**
 * A number typed by the user as plain ASCII ("2500", "2.5", ".5"), or null when it is not one. Accepts
 * Arabic and Persian digits, "٫" as decimal point, and thousands separators. A comma (",", the Arabic
 * "،" or "٬") groups thousands only where it really does ("2,500", "12,345.6"); a single comma anywhere
 * else is the decimal point, as many people write it by hand ("2,5" is 2.5, never 25). Mixed or broken
 * grouping ("1.234,56") is refused, not guessed.
 */
function plainNumber(input: string | null | undefined): string | null {
  if (input == null) return null;
  let s = String(input)
    .trim()
    .replace(/[٠-٩۰-۹]/g, (c) => DIGIT_MAP[c] ?? c)
    .replace(/٫/g, '.')
    .replace(/[،٬]/g, ',')
    .replace(/[\s']/g, '');
  if (s.includes(',')) {
    // A first group of 1-3 digits (never "0,"), then groups of exactly 3.
    if (/^-?[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(s)) s = s.replace(/,/g, '');
    else if (/^-?\d*,\d*$/.test(s)) s = s.replace(',', '.');
    else return null;
  }
  return s && /^-?\d*\.?\d+$|^-?\d+\.$/.test(s) && Number.isFinite(Number(s)) ? s : null;
}

/** Reads a number typed by the user (see plainNumber for what it accepts). */
export function parseNum(input: string | null | undefined): number | null {
  const s = plainNumber(input);
  return s == null ? null : Number(s);
}

/**
 * How a typed number is read, in plain digits ("2,500" → "2500", "٢٫٥" → "2.5"), for a form to show
 * under the box: separators and Arabic digits are where a misreading hides. Null for a plain number
 * like "2.5", which already says what it is, and for text that is not a number (the form says so).
 */
export function numberAsRead(input: string | null | undefined): string | null {
  if (input == null || /^-?[\d.]*$/.test(input.trim())) return null;
  const s = plainNumber(input);
  const m = s == null ? null : /^(-?)(\d*)\.?(\d*)$/.exec(s);
  if (!m) return null;
  // Built from the digits, not from the number, so 0.00000001 never shows as "1e-8". Zeros that change
  // nothing go: "0,500" is read as 0.5 and "٠٠٧" as 7.
  const whole = m[2].replace(/^0+(?=\d)/, '') || '0';
  const fraction = m[3].replace(/0+$/, '');
  return m[1] + (fraction ? `${whole}.${fraction}` : whole);
}

/** Plain string for an input field (no grouping), trimmed of float noise. */
export function toInput(v: number | null | undefined, maxDecimals = 8): string {
  if (v == null || !Number.isFinite(v)) return '';
  return String(Number(v.toFixed(maxDecimals)));
}
