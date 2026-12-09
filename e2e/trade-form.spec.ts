/**
 * The buy / sell form in a real browser: a total the form worked out from today's price is filled
 * again when "Paid in" changes, old pounds included; dollars sold for pounds open at the rate an
 * exchange pays for them; and screen readers hear what each switch is for, and land on the field to
 * fix after a refused save.
 */
import type { Page } from '@playwright/test';
import { expect, openApp, PRICES, test } from './fixtures';

/** Adds a 21K gold asset and returns the buy form that opens for it (grams, paid in US dollars). */
async function goldBuyForm(page: Page, names = { add: 'Add asset', gold: /^Gold/, confirm: 'Add asset', buy: /Add buy/ }) {
  await openApp(page);
  await page.getByRole('button', { name: names.add }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: names.gold }).click();
  await dialog.getByRole('button', { name: names.confirm, exact: true }).click();
  return page.getByRole('dialog', { name: names.buy });
}

test('buy form: a total worked out from today’s price is filled again in old pounds, and saved right', async ({ page }) => {
  const buy = await goldBuyForm(page);
  // A gram of 21K at what sellers ask: 15,850 pounds ÷ 153.5 = $103.26.
  const perGram = (PRICES.gold21Sell / PRICES.usdSell).toFixed(2);
  await buy.getByRole('button', { name: `Use live price: $${perGram} / g` }).click();
  await buy.getByLabel('Amount (g)').fill('10');
  await buy.getByRole('radio', { name: 'Total' }).click();
  await expect(buy.getByLabel('Total paid')).toHaveValue('1032.6');
  await buy.getByLabel('Paid in').selectOption('SYP_OLD');
  // Today's price of the 10 g in old pounds; kept as 1032.6, it would be read as 10.33 new pounds.
  await expect(buy.getByLabel('Total paid')).toHaveValue(String(PRICES.gold21Sell * 100 * 10));
  await buy.getByRole('button', { name: 'Save' }).click();
  await expect(buy).toBeHidden();

  const avgCost = page.locator('main div.rounded-xl', { has: page.getByText('Average cost', { exact: true }) });
  await expect(avgCost).toContainText(`$${perGram}`);
});

test('sell form: dollars sold for pounds open at the rate an exchange pays for them, a buy at the rate it asks', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: 'Add asset' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Cash/ }).click();
  await dialog.getByRole('button', { name: 'Add asset', exact: true }).click();
  const buy = page.getByRole('dialog', { name: /Add buy/ });
  await expect(buy.getByLabel('Price per USD')).toHaveValue(String(PRICES.usdSell));
  await buy.getByLabel(/^Amount/).fill('1000');
  await buy.getByRole('button', { name: 'Save' }).click();
  await expect(buy).toBeHidden();

  await page.getByRole('button', { name: 'Add sell' }).click();
  // Named after the side picked: "Add sell", or "Add buy" once Buy is picked in it.
  const sell = page.getByRole('dialog', { name: /Add (sell|buy)/ });
  await expect(sell).toHaveAccessibleName(/^Add sell/);
  // At 153.5, the $1,000 would be saved as SYP 153,500: SYP 500 more than the exchange paid for them.
  await expect(sell.getByLabel('Price per USD')).toHaveValue(String(PRICES.usdBuy));
  // The rate the form filled in follows the side while it is still the form's own.
  await sell.getByRole('radio', { name: 'Buy' }).click();
  await expect(sell.getByLabel('Price per USD')).toHaveValue(String(PRICES.usdSell));
  await sell.getByRole('radio', { name: 'Sell' }).click();
  await expect(sell.getByLabel('Price per USD')).toHaveValue(String(PRICES.usdBuy));
  await sell.getByLabel(/^Amount/).fill('1000');
  await sell.getByRole('button', { name: 'Save' }).click();
  await expect(sell).toBeHidden();
});

test.describe('in Arabic', () => {
  test.use({ locale: 'ar-SY' });

  test('buy form: its switches are named, and a refused save puts the cursor on the field to fix', async ({ page }) => {
    const buy = await goldBuyForm(page, { add: 'إضافة أصل', gold: /^الذهب/, confirm: 'إضافة الأصل', buy: /إضافة شراء/ });
    await expect(buy.getByRole('radiogroup', { name: 'نوع العملية' })).toBeVisible();
    await expect(buy.getByRole('radiogroup', { name: 'طريقة إدخال السعر' })).toBeVisible();

    await buy.getByLabel('الكمية (غ)').fill('١٠');
    const price = buy.getByLabel('سعر الوحدة (غ)');
    await price.fill('-1,500');
    await buy.getByRole('button', { name: 'حفظ' }).click();
    await expect(buy.getByText('يجب أن يكون صفراً أو أكثر')).toBeVisible();
    await expect(price).toBeFocused();
  });
});
