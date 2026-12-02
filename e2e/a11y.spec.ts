/**
 * Accessibility: axe (WCAG 2.1 A/AA rules) on every page and the main forms, in English and Arabic,
 * light and dark. A failure lists each problem with the elements it was found on.
 */
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, openApp, test } from './fixtures';

async function expectNoViolations(page: Page, where: string): Promise<void> {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const report = result.violations.map(
    (v) => `${v.id} (${v.impact}): ${v.help}\n${v.nodes.map((n) => `    ${n.target.join(' ')} — ${n.failureSummary?.split('\n')[1]?.trim() ?? ''}`).join('\n')}`,
  );
  expect(report, `${where}\n${report.join('\n')}`).toEqual([]);
}

async function setLanguage(page: Page, lang: 'en' | 'ar'): Promise<void> {
  if (lang === 'en') return;
  await openApp(page, '#/settings');
  await page.getByRole('radio', { name: 'العربية' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
}

/** One gold asset with a buy, so the dashboard, asset page and charts have content. */
async function addGold(page: Page, lang: 'en' | 'ar'): Promise<void> {
  const L =
    lang === 'en'
      ? { add: 'Add asset', create: 'Add asset', gold: /^Gold/, amount: 'Amount (g)', price: 'Price per g', save: 'Save' }
      : { add: 'إضافة أصل', create: 'إضافة الأصل', gold: /^الذهب/, amount: 'الكمية (غ)', price: 'سعر الوحدة (غ)', save: 'حفظ' };
  await page.goto('/#/');
  await page.getByRole('button', { name: L.add }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: L.gold }).click();
  await dialog.getByRole('button', { name: L.create, exact: true }).click();
  const buy = page.getByRole('dialog');
  await buy.getByLabel(L.amount).fill('10');
  await buy.getByLabel(L.price).fill('95');
  await buy.getByRole('button', { name: L.save }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
}

const PAGES = ['#/', '#/cashflow', '#/prices', '#/alerts', '#/zakat', '#/portfolios', '#/settings', '#/asset/1'];

for (const lang of ['en', 'ar'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`every page passes accessibility checks (${lang}, ${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await openApp(page);
      await setLanguage(page, lang);
      await addGold(page, lang);
      for (const hash of PAGES) {
        await page.goto(`/${hash}`);
        await expect(page.locator('main h1').first()).toBeVisible();
        await expectNoViolations(page, `${hash} (${lang}, ${scheme})`);
      }
    });
  }
}

test('the main forms pass accessibility checks when open', async ({ page }) => {
  await openApp(page);
  await addGold(page, 'en');
  const forms: [string, string, string][] = [
    ['#/asset/1', 'Add buy', 'buy / sell form'],
    ['#/cashflow', 'Add income', 'income form'],
    ['#/alerts', 'New alert', 'alert form'],
    ['#/', 'Add asset', 'asset form'],
  ];
  for (const [hash, button, name] of forms) {
    await page.goto(`/${hash}`);
    await page.getByRole('button', { name: button }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectNoViolations(page, name);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
  }
  // The budget button appears once there is at least one entry.
  await page.goto('/#/cashflow');
  await page.getByRole('button', { name: 'Add expense' }).first().click();
  await page.getByRole('dialog').getByLabel('Amount').fill('10');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.getByRole('button', { name: 'Set monthly budget' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expectNoViolations(page, 'budget form');
});
