/** Hosts the app may contact for prices. Keep in sync with src-tauri/capabilities/default.json (checked by a test). */
export const PRICE_HOSTS = [
  'api.gold-api.com',
  'forex-data-feed.swissquote.com',
  'api.coingecko.com',
  'api.binance.com',
  'query1.finance.yahoo.com',
  'query2.finance.yahoo.com',
  'open.er-api.com',
  'api.frankfurter.dev',
  'sp-today.com',
] as const;

/**
 * Honest identification for price requests (all sources accept it; Yahoo rejects requests without one).
 * The version must match APP_VERSION (checked by a test). Written out because vite.config.ts imports this file.
 */
export const APP_USER_AGENT = 'AssetTracker/0.4.0 (personal portfolio app)';

/** Most redirects one price request follows: as many as the desktop app's HTTP client follows. */
export const MAX_REDIRECTS = 10;

/** Answers that send the request on to their Location; any other answer is handed back as it is. */
const REDIRECT_STATUSES = [301, 302, 303, 307, 308];

/**
 * True for an https address on a price host, on https's own port: what the desktop app's allow-list
 * (`https://<host>/*` in capabilities/default.json) lets through.
 */
export function isPriceUrl(url: URL): boolean {
  return url.protocol === 'https:' && url.port === '' && (PRICE_HOSTS as readonly string[]).includes(url.hostname);
}

/**
 * GET a price URL for the browser demo's dev proxy (vite.config.ts) within the same limits as the desktop
 * app: every address is checked, each redirect too, and at most MAX_REDIRECTS redirects are followed.
 * Left to itself, fetch follows a redirect anywhere (this computer, the home network) without checking it.
 */
export async function fetchPriceUrl(url: URL, accept = '*/*'): Promise<Response> {
  for (let redirects = 0; ; redirects++) {
    if (!isPriceUrl(url)) throw new Error(`${url.protocol}//${url.host} is not allowed`);
    // 'manual' hands a redirect back to us instead of following it.
    const res = await fetch(url, { redirect: 'manual', headers: { 'user-agent': APP_USER_AGENT, accept } });
    const next = redirectTarget(res, url);
    if (!next) return res;
    await res.body?.cancel(); // never read: this lets the connection go
    // Counted before the next address is checked, in the same order as the desktop app.
    if (redirects === MAX_REDIRECTS) throw new Error('too many redirects');
    url = next;
  }
}

/** Where a redirect sends the request, read against the URL that was asked; null for any other answer. */
function redirectTarget(res: Response, asked: URL): URL | null {
  const location = REDIRECT_STATUSES.includes(res.status) ? res.headers.get('location') : null;
  if (location === null) return null;
  try {
    return new URL(location, asked);
  } catch {
    return null; // not an address: the answer is handed back as it is, as the desktop app's client does
  }
}
