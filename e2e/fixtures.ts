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

/**
 * Every test also fails when the app reports an error, thrown or logged, in any of its windows (a
 * pop-out widget is a window of its own). Logged ones matter as much: React logs the errors its crash
 * screen catches instead of throwing them, and that screen has a heading too, so a crashed page could
 * otherwise pass. A test that expects an error takes it out of `pageErrors`.
 */
export const test = base.extend<{ page: Page; pageErrors: string[] }>({
  pageErrors: async ({}, use) => {
    await use([]);
  },
  page: async ({ page, pageErrors }, use) => {
    const watch = (p: Page) => {
      p.on('pageerror', (e) => pageErrors.push(`${e.name}: ${e.message}`));
      p.on('console', (m) => {
        // The browser logs each price source that answers with an error, and tests make them fail on purpose.
        const sourceDown = m.text().startsWith('Failed to load resource') && m.location().url.includes('/__proxy?');
        if (m.type() === 'error' && !sourceDown) pageErrors.push(m.text());
      });
    };
    watch(page);
    page.context().on('page', watch);
    await page.route('**/__proxy?**', (route) => {
      const target = new URL(new URL(route.request().url()).searchParams.get('url') ?? '');
      return route.fulfill(answer(target));
    });
    await use(page);
    expect(pageErrors, 'The app reported errors during the test').toEqual([]);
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

/**
 * How long the app may take to start, in the main window or a pop-out widget. After the page has loaded, it
 * still opens its database (and the main window gets the first prices): on a busy machine that takes more
 * than Playwright's default 5 s.
 */
const START_TIMEOUT = 20_000;

/** Opens the app and waits until it has started (see waitForAppStart). */
export async function openApp(page: Page, hash = ''): Promise<void> {
  await page.goto(`/${hash}`);
  await waitForAppStart(page);
}

/**
 * Waits until the app has started: its data is loaded and the sidebar shows a dollar rate. On a first start that
 * rate comes from the first prices; after a reload it can be the saved one while new prices are still being
 * fetched. A page.reload() starts the app again, so the first check after one waits here too, not with the
 * default 5 s.
 */
export async function waitForAppStart(page: Page): Promise<void> {
  // The sidebar ticker, in either language (the Settings page has a "USD → SYP" checkbox too).
  await expect(page.locator('aside').getByText('USD → SYP')).toBeVisible({ timeout: START_TIMEOUT });
}

/**
 * Browser demo: writes the app's database to this browser's storage now, as the app does when its page is
 * hidden or left. Otherwise it saves 300 ms after the last change, and each change moves that on, so right
 * after a change (or the first prices) the saved copy can be behind, or not there at all yet.
 */
export async function saveNow(page: Page): Promise<void> {
  const saved = await page.evaluate(() => {
    window.dispatchEvent(new Event('pagehide'));
    return localStorage.getItem('asset-tracker:browser-db') != null;
  });
  expect(saved, 'The browser demo saved its database').toBe(true);
}

/**
 * Pops out the widget of the page that is open (in English) and waits until it has started. In the browser
 * demo a widget opens with the database the main window has saved; the app saves what is pending before it
 * opens one (openWidget), so this does not save first: a test that pops out right after a change checks that.
 */
export async function popOutWidget(page: Page): Promise<Page> {
  const [widget] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'Pop out as widget' }).click()]);
  await waitForWidgetStart(widget);
  return widget;
}

/** Waits until a pop-out widget has started: when it opens, and after a reload (each time it starts the app). */
export async function waitForWidgetStart(widget: Page): Promise<void> {
  // A widget that has started has this button. One that could not start says why instead, and that goes in the
  // failure message rather than a wait for the button until the time is up.
  const crashed = widget.getByText('Something went wrong');
  await expect(widget.getByRole('button', { name: 'Close widget' }).or(crashed)).toBeVisible({ timeout: START_TIMEOUT });
  expect(await widget.locator('body').innerText(), 'The widget could not start').not.toContain('Something went wrong');
}

/**
 * Shows another page of the open app, the way its own links do. page.goto() to the address that is
 * already open loads the app again in WebKit (not in Chromium), and the browser demo saves a change
 * only 300 ms after it, so what the test had just added could be gone.
 */
export async function showPage(page: Page, hash: string): Promise<void> {
  await page.evaluate((h) => {
    window.location.hash = h;
  }, hash);
}

/**
 * The browser's time zone (`timezoneId` in playwright.config.ts). Dates a test types must be days in
 * this zone: the machine running the tests may be in another one (UTC on GitHub), and near midnight
 * its date is not the browser's.
 */
export const BROWSER_TIME_ZONE = 'Asia/Damascus';

/** YYYY-MM-DD for today in the browser's time zone, moved by whole months (day clamped to the month). */
export function dateMonthsAgo(months: number, day?: number): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: BROWSER_TIME_ZONE, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date());
  const today = (type: 'year' | 'month' | 'day') => Number(parts.find((p) => p.type === type)?.value);
  // Calendar sums in UTC, which has no clock changes, so the runner's own zone plays no part.
  const d = new Date(Date.UTC(today('year'), today('month') - 1 - months, 1));
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day ?? today('day'), last));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}
