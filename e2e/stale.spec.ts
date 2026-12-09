/** The "prices may be out of date" banner: only when sources keep failing AND the saved prices are old. */
import { expect, failPriceSources, openApp, openWithOldPrices, test } from './fixtures';

const banner = (page: import('@playwright/test').Page) => page.getByText('Prices may be out of date', { exact: true });

test('a short outage, or one of a source no asset uses, says nothing', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-03T09:00:00+03:00') });
  await openApp(page);
  await failPriceSources(page);
  // Four hours of failures: past the limit for gold, crypto and stocks (none held), not for the Syrian market.
  await page.clock.fastForward('04:00:00');
  await page.getByRole('link', { name: 'Live prices', exact: true }).click();
  await expect(page.getByText('Not reachable').first()).toBeVisible();
  await expect(banner(page)).toBeHidden();
});

test('warns once the Syrian market has failed for a day, and clears when it answers again', async ({ page }) => {
  const recover = await openWithOldPrices(page);
  await expect(page.getByText(/^Syrian market: the price sources are not answering, last update yesterday\./)).toBeVisible();
  // Values are still shown from the saved prices.
  await expect(page.locator('aside').getByText('153.00 / 153.50')).toBeVisible();

  // Still down: trying again keeps the warning.
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled();
  await expect(banner(page)).toBeVisible();

  await recover();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(banner(page)).toBeHidden();
});

test('a held silver asset makes a three-hour outage of world metal prices worth saying', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-03T09:00:00+03:00') });
  await openApp(page);
  await page.getByRole('button', { name: 'Add asset' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Silver/ }).click();
  await dialog.getByRole('button', { name: 'Add asset' }).click();
  await page.getByRole('dialog').getByLabel(/^Amount/).fill('100');
  await page.getByRole('dialog').getByLabel(/^Price per/).fill('1');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();

  await failPriceSources(page);
  await page.clock.fastForward('03:30:00');
  // World metal prices have failed once (the price sources list says so), and there is no banner yet.
  // Waiting for that also keeps the next jump from landing while the first try is still running.
  await page.getByRole('link', { name: 'Live prices', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Gold & silver' }).getByText(/^Not reachable/)).toBeVisible();
  await expect(banner(page)).toBeHidden();
  await page.clock.fastForward('00:02:00'); // the retry fails too
  await expect(page.getByText(/^Gold & silver: the price sources are not answering, last update [34] hours ago\./)).toBeVisible();
});

test('gold valued at the Syrian market price does not depend on world prices', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-03T09:00:00+03:00') });
  await openApp(page);
  await page.getByRole('button', { name: 'Add asset' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Gold/ }).click();
  await dialog.getByRole('button', { name: 'Add asset' }).click();
  const buy = page.getByRole('dialog', { name: /Add buy/ });
  await buy.getByLabel('Amount (g)').fill('10');
  await buy.getByLabel('Price per g').fill('95');
  await buy.getByRole('button', { name: 'Save' }).click();
  await expect(buy).toBeHidden();
  await page.getByRole('link', { name: 'Live prices', exact: true }).click();
  await page.getByRole('radio', { name: 'World price' }).click();
  await expect(page.getByRole('radio', { name: 'World price' })).toHaveAttribute('aria-checked', 'true');

  // World metal prices stop answering; the Syrian market still does.
  await page.route('**/__proxy?**', (route) =>
    new URL(route.request().url()).searchParams.get('url')?.includes('api.gold-api.com')
      ? route.fulfill({ status: 503, contentType: 'text/plain', body: 'down for the test' })
      : route.fallback(),
  );
  await page.clock.fastForward('03:30:00');
  await expect(page.getByRole('listitem').filter({ hasText: 'Gold & silver' }).getByText(/^Not reachable/)).toBeVisible();
  await page.clock.fastForward('00:02:00'); // the retry fails too
  // Valued at the world price, the gold uses a price that is 3½ hours old.
  await expect(page.getByText(/^Gold & silver: the price sources are not answering, last update [34] hours ago\./)).toBeVisible();

  // Valued at the Syrian market price, it uses prices that are minutes old.
  await page.getByRole('radio', { name: 'Syrian market price' }).click();
  await expect(banner(page)).toBeHidden();
});
