/**
 * Syrian market rates from sp-today.com (الليرة اليوم).
 *
 * We read only the public page (robots.txt allows it; it disallows /api/, which we never call),
 * at most every 15 minutes while it answers (a request that got no answer is tried again after 90 s),
 * and show the source in the app. The page embeds its data as
 * Next.js "flight" chunks: self.__next_f.push([1,"…json…"]). The numbers there are in OLD
 * Syrian pounds (e.g. 15225), so they are divided by 100 when needed.
 */
import { splitKey } from '../calc/market';
import { TROY_OUNCE_GRAMS } from '../catalog';
import { httpText } from '../http';
import type { Quote } from '../model';
import { makeQuote, toNum } from './sources';

export const SPTODAY_URL = 'https://sp-today.com/en';

export interface SpCity {
  slug: string;
  en: string;
  ar: string;
}

export interface SpTodayResult {
  quotes: Quote[];
  cities: SpCity[];
  city: string;
  divisor: number;
}

interface CityRow {
  buy?: unknown;
  sell?: unknown;
  change?: unknown;
}

interface RateItem {
  code?: string;
  cities?: Record<string, CityRow>;
  updated_at?: string;
}

interface KaratItem {
  karat?: string;
  cities?: Record<string, CityRow>;
  updated_at?: string;
}

/** Joins the text of all Next.js flight chunks in the page. */
export function extractNextPayload(html: string): string {
  const re = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\[\s\S])*")\]\)/g;
  let out = '';
  for (const m of html.matchAll(re)) {
    try {
      out += JSON.parse(m[1]) as string;
    } catch {
      /* skip broken chunk */
    }
  }
  return out;
}

/** Parses the JSON array/object that starts at index `start` (a '[' or '{'). */
export function readJsonAt(text: string, start: number): unknown {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') {
      depth--;
      if (depth === 0) return JSON.parse(text.slice(start, i + 1));
    }
  }
  throw new Error('unterminated JSON');
}

function findJson(text: string, pattern: RegExp): unknown {
  const m = pattern.exec(text);
  if (!m) return null;
  try {
    return readJsonAt(text, m.index + m[0].length - 1);
  } catch {
    return null;
  }
}

export function parseSpToday(html: string, wantedCity = 'damascus'): SpTodayResult {
  let text = extractNextPayload(html);
  if (!/"rates":\[\{"code":/.test(text)) text = html.replace(/\\"/g, '"');

  const rates = findJson(text, /"rates":\[(?=\{"code":)/) as RateItem[] | null;
  if (!Array.isArray(rates) || !rates.length) throw new Error('sp-today: rates not found');

  const usd = rates.find((r) => r.code === 'USD');
  const citySlugs = Object.keys(usd?.cities ?? {});
  const city = citySlugs.includes(wantedCity) ? wantedCity : citySlugs.includes('damascus') ? 'damascus' : citySlugs[0];
  const usdBuy = toNum(usd?.cities?.[city]?.buy);
  if (!city || usdBuy == null) throw new Error('sp-today: USD rate missing');
  // Old pounds: USD is ~15,000. New pounds: ~150.
  const divisor = usdBuy > 1000 ? 100 : 1;

  const fetchedAt = new Date().toISOString();
  const quotes: Quote[] = [];
  for (const r of rates) {
    const row = r.cities?.[city];
    const buy = toNum(row?.buy);
    const sell = toNum(row?.sell);
    if (!r.code || buy == null || sell == null) continue;
    quotes.push(
      makeQuote(`syp:${r.code}`, buy / divisor, 'SYP', 'sp-today.com', {
        bid: buy / divisor,
        ask: sell / divisor,
        asOf: r.updated_at ?? null,
        fetchedAt,
        extra: { city, change: typeof row?.change === 'number' ? row.change : null },
      }),
    );
  }

  const karats = findJson(text, /"karats":\[(?=\{"karat":)/) as KaratItem[] | null;
  if (Array.isArray(karats)) {
    for (const k of karats) {
      const row = k.cities?.[city];
      const buy = toNum(row?.buy);
      const sell = toNum(row?.sell);
      if (!k.karat || buy == null || sell == null) continue;
      quotes.push(
        makeQuote(`sygold:${k.karat}`, buy / divisor, 'SYP', 'sp-today.com', {
          bid: buy / divisor,
          ask: sell / divisor,
          asOf: k.updated_at ?? null,
          fetchedAt,
          extra: { city, change: typeof row?.change === 'number' ? row.change : null },
        }),
      );
    }
  }

  const named = findJson(text, /"cities":\[(?=\{"slug":)/) as { slug?: string; name_en?: string; name_ar?: string }[] | null;
  const cities: SpCity[] = citySlugs.map((slug) => {
    const n = Array.isArray(named) ? named.find((c) => c.slug === slug) : undefined;
    return { slug, en: n?.name_en ?? slug, ar: n?.name_ar ?? n?.name_en ?? slug };
  });

  return { quotes, cities, city, divisor };
}

/**
 * How far an sp-today price may be from what it should be. More than 50 times up or down is never the
 * market: it is a page that switched only partly between old and new pounds (the ÷100 is decided from
 * the dollar alone) or a page read wrongly.
 */
export const MAX_JUMP = 50;

/**
 * How long a saved sp-today price is trusted to judge the next one by. A refused price is not saved,
 * so after this the page is believed again, and a wrong price saved once (seen for the first time on
 * a half-switched page) cannot keep the right one out for good. Shorter than the day the out-of-date
 * banner gives sp-today, so a price refused only for being far from the saved one never brings the
 * banner up. Gold that world prices keep refusing for a whole day does: the gold price in use is that old.
 */
export const JUMP_MEMORY_MS = 12 * 3600_000;

type SavedQuotes = Record<string, Pick<Quote, 'price' | 'fetchedAt'> | undefined>;

const tooFar = (price: number, near: number | null): boolean =>
  near != null && near > 0 && (price > near * MAX_JUMP || price < near / MAX_JUMP);

/**
 * What an sp-today price should be near going by world prices, in new pounds, or null when that is not
 * known: gold from the world gold price, another currency from its world rate, both through the dollar
 * rate. No sp-today page can change these, so a wrong price saved from one cannot skew them.
 */
function worldPrice(key: string, dollar: number | null, saved: SavedQuotes): number | null {
  if (dollar == null) return null;
  const [kind, id] = splitKey(key);
  if (kind === 'syp' && id !== 'USD') {
    const perDollar = saved[`fx:${id}`]?.price;
    return perDollar ? dollar / perDollar : null;
  }
  const karat = kind === 'sygold' ? /^(\d+)K$/.exec(id) : null;
  const ounce = saved['metal:XAU']?.price;
  return karat && ounce ? (ounce / TROY_OUNCE_GRAMS) * (Number(karat[1]) / 24) * dollar : null;
}

/**
 * Splits fresh sp-today prices into those to save and those too far off to be right:
 * - Gold is judged by the world gold price once that is known (grams and karats leave no doubt about
 *   the unit): a 100× gold price is refused even the first time, and a right one replaces a wrong one.
 * - The dollar, the other currencies, and gold before a world price is known are judged by their saved
 *   price while it is recent, unless world rates say the new one is right. A currency is never refused
 *   on world rates alone: sp-today might quote a weak one (Lebanese pounds) per 100 units.
 * - A price with nothing to judge it by is kept.
 * World prices are turned into pounds with the dollar rate that will be kept: the new one unless refused.
 */
export function splitJumps(fresh: Quote[], saved: SavedQuotes, now: number): { ok: Quote[]; refused: Quote[] } {
  const recent = (key: string): number | null => {
    const q = saved[key];
    return q != null && now - Date.parse(q.fetchedAt) < JUMP_MEMORY_MS ? q.price : null;
  };
  const wrong = (q: Quote, dollar: number | null): boolean => {
    const world = worldPrice(q.key, dollar, saved);
    if (world != null && q.key.startsWith('sygold:')) return tooFar(q.price, world);
    return tooFar(q.price, recent(q.key)) && (world == null || tooFar(q.price, world));
  };
  const usd = fresh.find((q) => q.key === 'syp:USD');
  const dollar = usd != null && !wrong(usd, null) ? usd.price : (saved['syp:USD']?.price ?? null);
  const ok: Quote[] = [];
  const refused: Quote[] = [];
  for (const q of fresh) (wrong(q, dollar) ? refused : ok).push(q);
  return { ok, refused };
}

export async function fetchSpToday(city: string): Promise<SpTodayResult> {
  return parseSpToday(await httpText(SPTODAY_URL, 20_000), city);
}
