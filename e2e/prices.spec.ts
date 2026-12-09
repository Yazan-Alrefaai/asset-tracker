/** What the price engine fetches: also the prices an alert watches, held or not. */
import { expect, openApp, PRICES, test } from './fixtures';

test('an alert on a coin you do not hold gets its price and fires (Ethereum is offered to everyone)', async ({ page }) => {
  const asked: string[] = [];
  // The shared CoinGecko answers only bitcoin and POL; this one also knows Ethereum, like the real API.
  await page.route('**/__proxy?**', (route) => {
    const target = new URL(new URL(route.request().url()).searchParams.get('url') ?? '');
    if (target.hostname !== 'api.coingecko.com') return route.fallback();
    asked.push(target.searchParams.get('ids') ?? '');
    const usd: Record<string, number> = { bitcoin: PRICES.btc, ethereum: 3000 };
    const ids = (target.searchParams.get('ids') ?? '').split(',').filter((id) => id in usd);
    const body = JSON.stringify(Object.fromEntries(ids.map((id) => [id, { usd: usd[id], usd_24h_change: 1 }])));
    return route.fulfill({ status: 200, contentType: 'application/json', body });
  });
  await openApp(page, '#/alerts');
  await page.getByRole('button', { name: 'New alert' }).first().click();
  const form = page.getByRole('dialog', { name: 'New alert' });
  await form.getByLabel('Watch').selectOption('crypto:ethereum');
  await form.getByLabel(/^Price/).fill('2000');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();

  await page.locator('aside button[title="Refresh prices"]').click();
  const history = page.locator('section', { has: page.getByRole('heading', { name: 'Recent notifications' }) });
  await expect(history.getByText('Ethereum (ETH) is above $2,000.00'), `CoinGecko was asked for: ${asked.join(' | ')}`).toBeVisible();
  await expect(page.getByText('Now: $3,000.00')).toBeVisible();
});
