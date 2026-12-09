/**
 * Amounts in Syrian pounds stay in pounds. Turning them into dollars at the sell rate and back at the buy
 * rate would lose the spread (153 / 153.5), and the numbers on screen would no longer add up.
 */
import type { Locator, Page } from '@playwright/test';
import { expect, openApp, PRICES, test } from './fixtures';

/** Adds an asset of the given type and returns its buy form. */
async function startAsset(page: Page, type: RegExp, setup?: (dialog: Locator) => Promise<void>): Promise<Locator> {
  await page.goto('/#/');
  await page.getByRole('button', { name: 'Add asset' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: type }).click();
  if (setup) await setup(dialog);
  await dialog.getByRole('button', { name: 'Add asset', exact: true }).click();
  const buy = page.getByRole('dialog', { name: /Add buy/ });
  await expect(buy).toBeVisible();
  return buy;
}

async function save(buy: Locator): Promise<void> {
  await buy.getByRole('button', { name: 'Save' }).click();
  await expect(buy).toBeHidden();
}

test('SYP as main currency: the allocation shows each type’s own pound value, and the parts add up', async ({ page }) => {
  await openApp(page);
  let buy = await startAsset(page, /^Gold/);
  await buy.getByLabel('Amount (g)').fill('10');
  await buy.getByLabel('Price per g').fill('95');
  await save(buy);
  buy = await startAsset(page, /^Other assets/, async (d) => {
    await d.getByLabel('Name').fill('Shop share');
    await d.getByLabel('Value of one unit now').fill('1000000');
    await d.getByLabel('Currency of this value').selectOption('SYP');
  });
  await buy.getByLabel(/^Amount/).fill('1');
  await buy.getByLabel(/^Price per/).fill('900000');
  await save(buy);
  await page.goto('/#/settings');
  await page.getByRole('radio', { name: 'SYP' }).first().click();
  await page.goto('/#/');

  const total = 10 * PRICES.gold21Buy + 1_000_000; // SYP 1,155,500
  await expect(page.getByText(`SYP ${total.toLocaleString('en-US')}`).first()).toBeVisible();
  const allocation = page.locator('section', { has: page.getByRole('heading', { name: 'Where your money is' }) });
  await expect(allocation).toContainText('SYP 1,000,000'); // not SYP 996,743
  await expect(allocation).toContainText('SYP 155,500'); // not SYP 154,993
  const amounts = [...(await allocation.innerText()).matchAll(/SYP ([\d,]+)/g)].map((m) => Number(m[1].replace(/,/g, '')));
  expect(amounts.reduce((sum, n) => sum + n, 0)).toBe(total);
});

test('zakat: debts typed in pounds are taken off in pounds', async ({ page }) => {
  await openApp(page);
  let buy = await startAsset(page, /^Gold/);
  await buy.getByLabel('Amount (g)').fill('160');
  await buy.getByLabel('Price per g').fill('95');
  await save(buy);
  buy = await startAsset(page, /^Cash/);
  await buy.getByLabel(/^Amount/).fill('1000');
  await save(buy);
  await page.getByRole('link', { name: 'Zakat', exact: true }).click();

  const figure = (label: string) => page.locator('dl > div', { has: page.getByText(label, { exact: true }) });
  await expect(figure('Zakatable wealth')).toContainText('SYP 2,641,000'); // 160 g × 15,550 + $1,000 × 153
  await page.getByLabel('Currency', { exact: true }).selectOption('SYP');
  const debts = page.getByLabel('Debts you must pay now');
  await debts.fill('300000');
  await debts.blur();
  await expect(figure('After debts')).toContainText('SYP 2,341,000'); // not SYP 2,341,977
});
