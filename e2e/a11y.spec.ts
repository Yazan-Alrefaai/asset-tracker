/**
 * Accessibility: axe (WCAG 2.1 A/AA rules) on every page and the main forms, in English and Arabic,
 * light and dark. A failure lists each problem with the elements it was found on.
 */
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, openApp, openWithOldPrices, test } from './fixtures';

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

for (const lang of ['en', 'ar'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`the out-of-date prices banner passes accessibility checks (${lang}, ${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await openWithOldPrices(page);
      await setLanguage(page, lang);
      await page.goto('/#/');
      await expect(page.getByRole('button', { name: lang === 'en' ? 'Try again' : 'إعادة المحاولة' })).toBeVisible();
      await expectNoViolations(page, `out-of-date banner (${lang}, ${scheme})`);
    });
  }
}

const FORM_TEXT = {
  en: { buy: 'Add buy', income: 'Add income', expense: 'Add expense', alert: 'New alert', asset: 'Add asset', budget: 'Set monthly budget', amount: 'Amount', save: 'Save' },
  ar: { buy: 'إضافة شراء', income: 'إضافة دخل', expense: 'إضافة مصروف', alert: 'تنبيه جديد', asset: 'إضافة أصل', budget: 'تحديد ميزانية شهرية', amount: 'المبلغ', save: 'حفظ' },
};

for (const lang of ['en', 'ar'] as const) {
  test(`the main forms pass accessibility checks when open (${lang})`, async ({ page }) => {
    const T = FORM_TEXT[lang];
    await openApp(page);
    await setLanguage(page, lang);
    await addGold(page, lang);
    const forms: [string, string, string][] = [
      ['#/asset/1', T.buy, 'buy / sell form'],
      ['#/cashflow', T.income, 'income form'],
      ['#/alerts', T.alert, 'alert form'],
      ['#/', T.asset, 'asset form'],
    ];
    for (const [hash, button, name] of forms) {
      await page.goto(`/${hash}`);
      await page.getByRole('button', { name: button }).first().click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expectNoViolations(page, `${name} (${lang})`);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();
    }
    // The budget button appears once there is at least one entry.
    await page.goto('/#/cashflow');
    await page.getByRole('button', { name: T.expense }).first().click();
    await page.getByRole('dialog').getByLabel(T.amount, { exact: true }).fill('10');
    await page.getByRole('dialog').getByRole('button', { name: T.save }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await page.getByRole('button', { name: T.budget }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectNoViolations(page, `budget form (${lang})`);
    await page.keyboard.press('Escape');

    // Import preview, with a broken row so every part of it shows.
    const choosing = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: lang === 'en' ? 'Import (.csv)' : 'استيراد (.csv)' }).first().click();
    await (await choosing).setFiles({
      name: 'flows.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('date,portfolio,kind,category,amount,currency\n2026-11-01,Old,expense,food,5,USD\n03/04/2026,,expense,food,5,USD\n'),
    });
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectNoViolations(page, `import preview (${lang})`);
  });
}

/** A month of spending ($1,000 in November) and $2,000 in cash: under 3 months, so the warning shows. */
async function addEmergencyData(page: Page): Promise<void> {
  await openApp(page, '#/cashflow');
  await page.getByRole('button', { name: 'Add expense' }).first().click();
  const form = page.getByRole('dialog', { name: 'Add expense' });
  await form.getByLabel('Date').fill('2026-11-03');
  await form.getByLabel('Amount').fill('1000');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();
  await page.goto('/#/');
  await page.getByRole('button', { name: 'Add asset' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Cash/ }).click();
  await dialog.getByRole('button', { name: 'Add asset' }).click();
  const buy = page.getByRole('dialog', { name: /Add buy/ });
  await buy.getByLabel(/^Amount/).fill('2000');
  await buy.getByRole('button', { name: 'Save' }).click();
  await expect(buy).toBeHidden();
}

const EMERGENCY_TEXT = {
  en: { title: 'Emergency fund', set: 'Set goal', own: 'My own amount', amount: 'Spending per month', save: 'Save', reached: /reached your 6-month goal/ },
  ar: { title: 'صندوق الطوارئ', set: 'تحديد الهدف', own: 'مبلغ أحدده', amount: 'المصاريف في الشهر', save: 'حفظ', reached: /وصلت إلى هدفك/ },
};

for (const lang of ['en', 'ar'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`the emergency fund card and its form pass accessibility checks (${lang}, ${scheme})`, async ({ page }) => {
      const T = EMERGENCY_TEXT[lang];
      await page.clock.setFixedTime(new Date('2026-12-06T10:00:00'));
      await page.emulateMedia({ colorScheme: scheme });
      await addEmergencyData(page);
      await setLanguage(page, lang);
      await page.goto('/#/cashflow');
      const card = page.locator('section', { has: page.getByRole('heading', { name: T.title }) });
      await expect(card.getByRole('progressbar')).toBeVisible();
      await expectNoViolations(page, `emergency fund, under 3 months (${lang}, ${scheme})`);

      await card.getByRole('button', { name: T.set }).click();
      const goal = page.getByRole('dialog');
      await goal.getByRole('radio', { name: T.own }).click();
      await expect(goal.getByLabel(T.amount)).toBeVisible();
      await expectNoViolations(page, `emergency fund form (${lang}, ${scheme})`);

      // $2,000 against $100 a month: the goal is reached.
      await goal.getByLabel(T.amount).fill('100');
      await goal.getByRole('button', { name: T.save }).click();
      await expect(goal).toBeHidden();
      await expect(card.getByText(T.reached)).toBeVisible();
      await expectNoViolations(page, `emergency fund, goal reached (${lang}, ${scheme})`);
    });
  }
}

for (const lang of ['en', 'ar'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`the price history chart passes accessibility checks (${lang}, ${scheme})`, async ({ page }) => {
      await page.clock.install({ time: new Date('2026-12-05T09:00:00+03:00') });
      await page.emulateMedia({ colorScheme: scheme });
      await openApp(page);
      await setLanguage(page, lang);
      await addGold(page, lang);
      const card = page.locator('section', { has: page.getByRole('heading', { name: lang === 'en' ? 'Price history' : 'سجل السعر' }) });
      await expect(card).toBeVisible();
      await page.clock.fastForward('00:00:05'); // first day saved
      await page.clock.fastForward('24:00:00'); // next day: prices update, then the second day is saved
      await expect(async () => {
        await page.clock.fastForward('00:00:05');
        await expect(card.locator('svg.recharts-surface')).toBeVisible({ timeout: 500 });
      }).toPass();
      await expectNoViolations(page, `price history chart (${lang}, ${scheme})`);
    });
  }
}

const LOCK_TEXT = {
  en: { section: 'App lock', turnOn: 'Turn on app lock', pin: 'PIN', locked: 'Asset Tracker is locked', forgot: 'Forgot your PIN?' },
  ar: { section: 'قفل التطبيق', turnOn: 'تفعيل قفل التطبيق', pin: 'الرمز السري', locked: 'متتبع الأصول مقفل', forgot: 'نسيت الرمز؟' },
};

for (const lang of ['en', 'ar'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`the app lock passes accessibility checks (${lang}, ${scheme})`, async ({ page }) => {
      const T = LOCK_TEXT[lang];
      await page.emulateMedia({ colorScheme: scheme });
      await openApp(page);
      await setLanguage(page, lang);
      await page.goto('/#/settings');
      const card = page.locator('section', { has: page.getByRole('heading', { name: T.section }) });
      await card.getByRole('button', { name: T.turnOn }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await expectNoViolations(page, `turn on app lock form (${lang}, ${scheme})`);
      const boxes = dialog.locator('input[type=password]');
      await boxes.nth(0).fill('2580');
      await boxes.nth(1).fill('2580');
      await boxes.nth(1).press('Enter');
      await expect(dialog).toBeHidden();
      await expectNoViolations(page, `app lock settings, on (${lang}, ${scheme})`);

      await page.reload();
      await expect(page.getByRole('heading', { name: T.locked })).toBeVisible();
      await page.getByRole('button', { name: T.forgot }).click();
      await page.getByLabel(T.pin, { exact: true }).fill('1');
      await page.getByLabel(T.pin, { exact: true }).press('Enter');
      await expect(page.getByRole('alert')).not.toBeEmpty();
      await expectNoViolations(page, `lock screen (${lang}, ${scheme})`);
    });
  }
}
