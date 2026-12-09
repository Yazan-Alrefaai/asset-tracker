/**
 * Most people run the app on an Arabic system. Its very first start opens in Arabic, right to left,
 * with nothing to set, and the main flows work with Arabic labels and the digits an Arabic keyboard
 * types (١٠ for 10).
 */
import { expect, openApp, PRICES, test } from './fixtures';

test.use({ locale: 'ar-SY' });

/** An amount as the Arabic screens show it: kept left to right inside the Arabic text. */
const ltr = (s: string) => `⁦${s}⁩`;
const usd = (n: number, sign = '') => ltr(`${sign}$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

test('first start on an Arabic system opens in Arabic, right to left, with nothing to set', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await expect(page.getByRole('heading', { name: 'لوحة التحكم' })).toBeVisible();
  await expect(page.getByText('لا توجد أصول بعد')).toBeVisible();
  await page.getByRole('link', { name: 'الإعدادات' }).click();
  await expect(page.getByRole('radio', { name: 'العربية' })).toBeChecked();
});

test('gold and a salary typed in Arabic digits give the right totals', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: 'إضافة أصل' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^الذهب/ }).click();
  await dialog.getByRole('button', { name: 'إضافة الأصل', exact: true }).click();
  // 10 g of 21K gold at $95 a gram.
  const buy = page.getByRole('dialog', { name: /إضافة شراء/ });
  await buy.getByLabel('الكمية (غ)').fill('١٠');
  await buy.getByLabel('سعر الوحدة (غ)').fill('٩٥');
  await buy.getByRole('button', { name: 'حفظ' }).click();
  await expect(buy).toBeHidden();
  await expect(page.getByText('10 غ').first()).toBeVisible();

  // A salary of $900 today.
  await page.getByRole('link', { name: 'الدخل والمصاريف' }).click();
  await page.getByRole('button', { name: 'إضافة دخل' }).first().click();
  const income = page.getByRole('dialog', { name: 'إضافة دخل' });
  await income.getByLabel('المبلغ').fill('٩٠٠');
  await income.getByRole('button', { name: 'حفظ' }).click();
  await expect(income).toBeHidden();
  await expect(page.getByText('قيد واحد')).toBeVisible();
  await expect(page.getByText(usd(900, '+')).first()).toBeVisible();

  // Worth today: 10 g × 15,550 ÷ 153.5 = $1,013.03; paid $950 → +$63.03 (+6.63%). This month: +$900 kept.
  await page.getByRole('link', { name: 'لوحة التحكم' }).click();
  const value = (10 * PRICES.gold21Buy) / PRICES.usdSell;
  await expect(page.getByText(usd(value)).first()).toBeVisible();
  await expect(page.getByText(usd(950)).first()).toBeVisible();
  await expect(page.getByText(usd(value - 950, '+')).first()).toBeVisible();
  // The direction marks around the sign and % come from the browser's number data: not pinned here.
  await expect(page.getByText(/\+6\.63\W*%/).first()).toBeVisible();
  await expect(page.getByText(`الدخل ${usd(900)}`)).toBeVisible();
  await expect(page.getByText(`الصافي (ما وفّرته) ${usd(900, '+')}`)).toBeVisible();
});
