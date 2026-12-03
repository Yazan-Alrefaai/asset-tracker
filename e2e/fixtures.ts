/**
 * Every test gets a fresh browser (empty storage, so no demo data) and fixed prices: the app's
 * price requests go through the dev proxy (/__proxy?url=…), which is answered here instead of the internet.
 */
import { test as base, expect, type Page, type Route } from '@playwright/test';

export const PRICES = {
  usdBuy: 153, // SYP the market pays for 1 USD
  usdSell: 153.5, // SYP you pay for 1 USD
  gold21Buy: 15_550,
  gold21Sell: 15_850,
  gold24Buy: 17_950,
  gold24Sell: 18_250,
  xau: 3600,
  xag: 43,
  btc: 60_000,
  pol: 0.07,
  spy: 700,
};

/** A page shaped like sp-today's (Next.js flight chunks, old-pound numbers). */
function spTodayPage(): string {
  const p = PRICES;
  const city = (buy: number, sell: number) => `{"damascus":{"buy":${buy * 100},"sell":${sell * 100},"change":0}}`;
  const payload =
    `2:{"cities":[{"slug":"damascus","name_en":"Syria - General","name_ar":"سوريا - عام"}],` +
    `"rates":[{"code":"USD","cities":${city(p.usdBuy, p.usdSell)},"updated_at":"2026-12-01T10:00:00+03:00"}],` +
    `"gold":{"karats":[{"karat":"24K","cities":${city(p.gold24Buy, p.gold24Sell)},"updated_at":"2026-12-01T10:00:00+03:00"},` +
    `{"karat":"21K","cities":${city(p.gold21Buy, p.gold21Sell)},"updated_at":"2026-12-01T10:00:00+03:00"}]}}`;
  return `<!doctype html><html><body><script>self.__next_f.push([1,${JSON.stringify(payload)}])</script></body></html>`;
}

function answer(target: URL): { status: number; contentType: string; body: string } {
  const json = (o: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
  const now = new Date().toISOString();
  switch (target.hostname) {
    case 'api.gold-api.com':
      return json({ price: target.pathname.endsWith('XAG') ? PRICES.xag : PRICES.xau, updatedAt: now });
    case 'api.coingecko.com': {
      // Answers the coins asked for, like the real API.
      const usd: Record<string, number> = { bitcoin: PRICES.btc, 'polygon-ecosystem-token': PRICES.pol };
      const ids = (target.searchParams.get('ids') ?? '').split(',').filter((id) => id in usd);
      return json(Object.fromEntries(ids.map((id) => [id, { usd: usd[id], usd_24h_change: 1.2 }])));
    }
    case 'query1.finance.yahoo.com':
      return json({ chart: { result: [{ meta: { currency: 'USD', regularMarketPrice: PRICES.spy, longName: 'SPDR S&P 500' } }] } });
    case 'open.er-api.com':
      return json({ result: 'success', time_last_update_unix: Math.floor(Date.now() / 1000), rates: { EUR: 0.92, TRY: 34.2, SAR: 3.75, AED: 3.6725, GBP: 0.79 } });
    case 'sp-today.com':
      return { status: 200, contentType: 'text/html', body: spTodayPage() };
    default:
      return { status: 503, contentType: 'text/plain', body: 'not used in tests' };
  }
}

export const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    await page.route('**/__proxy?**', (route) => {
      const target = new URL(new URL(route.request().url()).searchParams.get('url') ?? '');
      return route.fulfill(answer(target));
    });
    await use(page);
  },
});

export { expect };

/** Makes every price source answer HTTP 503 until the returned function is called. */
export async function failPriceSources(page: Page): Promise<() => Promise<void>> {
  const down = (route: Route) => route.fulfill({ status: 503, contentType: 'text/plain', body: 'down for the test' });
  await page.route('**/__proxy?**', down); // the newest route answers first
  return () => page.unroute('**/__proxy?**', down);
}

/**
 * Opens the app with the browser clock under the test's control, lets the first prices load, then
 * makes the sources fail and moves time on a day: the saved prices are now old. One failed fetch (as
 * when the computer wakes up before Wi-Fi is back) says nothing; the retry 90 s later fails too and
 * the banner shows.
 */
export async function openWithOldPrices(page: Page, hash = ''): Promise<() => Promise<void>> {
  await page.clock.install({ time: new Date('2026-12-03T09:00:00+03:00') });
  await openApp(page, hash);
  const recover = await failPriceSources(page);
  await page.clock.fastForward('25:00:00');
  // The Syrian market has failed once (the price sources list says so), and there is no banner yet.
  await page.getByRole('link', { name: 'Live prices', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Syrian market' }).getByText(/^Not reachable/)).toBeVisible();
  await expect(page.getByText('Prices may be out of date', { exact: true })).toBeHidden();
  await page.clock.fastForward('00:02:00');
  await expect(page.getByText('Prices may be out of date', { exact: true })).toBeVisible();
  return recover;
}

/** Opens the app and waits until it has loaded and the first prices are in. */
export async function openApp(page: Page, hash = ''): Promise<void> {
  await page.goto(`/${hash}`);
  // The sidebar ticker (the Settings page has a "USD → SYP" checkbox too).
  await expect(page.locator('aside').getByText('USD → SYP')).toBeVisible();
}

/** YYYY-MM-DD for today in the test time zone, moved by whole months (day clamped to the month). */
export function dateMonthsAgo(months: number, day?: number): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() - months, 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day ?? now.getDate(), last));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
