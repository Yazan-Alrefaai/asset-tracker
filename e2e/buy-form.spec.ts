import type { Page } from '@playwright/test';
import { expect, openApp, test } from './fixtures';

/** Adds a 21K gold asset and returns the buy form that opens for it (grams, paid in US dollars). */
async function goldBuyForm(page: Page) {
  await openApp(page);
  await page.getByRole('button', { name: 'Add asset' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Gold/ }).click();
  await dialog.getByRole('button', { name: 'Add asset', exact: true }).click();
  return page.getByRole('dialog', { name: /Add buy/ });
}

test('buy form: clicking the price mode already selected leaves the price alone', async ({ page }) => {
  const buy = await goldBuyForm(page);
  await buy.getByLabel('Amount (g)').fill('10');
  await buy.getByLabel('Price per g').fill('95');
  await buy.getByRole('radio', { name: 'Per g' }).click(); // already selected: 95 stays 95, not 9.5
  await expect(buy.getByLabel('Price per g')).toHaveValue('95');
  await buy.getByRole('radio', { name: 'Total' }).dblclick(); // converts once: 950, not 9,500
  await expect(buy.getByLabel('Total paid')).toHaveValue('950');
  await expect(buy.getByText('$950.00')).toBeVisible();
  await buy.getByRole('button', { name: 'Save' }).click();
  await expect(buy).toBeHidden();

  // Saved at $95 a gram.
  const avgCost = page.locator('main div.rounded-xl', { has: page.getByText('Average cost', { exact: true }) });
  await expect(avgCost).toContainText('$95.00');
});

test('buy form: a back-dated buy is told it still uses today’s dollar rate', async ({ page }) => {
  const buy = await goldBuyForm(page);
  const today = await buy.getByLabel('Date').inputValue();
  const warning = buy.getByText(/^This uses today’s dollar rate/);
  await expect(warning).toBeHidden();

  await buy.getByLabel('Date').fill('2025-06-01');
  await expect(warning).toHaveText('This uses today’s dollar rate. For an honest profit in pounds, type the rate of Jun 1, 2025.');
  // Paid in pounds, the rate turns the price into dollars.
  await buy.getByLabel('Paid in').selectOption('SYP_OLD');
  await expect(warning).toHaveText('This uses today’s dollar rate. For an honest profit in dollars, type the rate of Jun 1, 2025.');

  await buy.getByLabel('Date').fill(today);
  await expect(warning).toBeHidden();
  await buy.getByLabel('Date').fill('2025-06-01');
  await expect(warning).toBeVisible();

  // The rate of that day, in old pounds (10,000 is read as 100 new).
  await buy.getByLabel(/^1 USD in Syrian pounds/).fill('10000');
  await expect(warning).toBeHidden();
});
