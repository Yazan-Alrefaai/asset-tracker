/**
 * Accessibility: axe (WCAG 2.1 A/AA rules) on every page and the main forms, in English and Arabic,
 * light and dark. A failure lists each problem with the elements it was found on.
 */
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, openApp, openWithOldPrices, popOutWidget, showPage, test, waitForAppStart } from './fixtures';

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

/** Each page and its heading: a page that crashed shows the crash screen's heading instead. */
const PAGES: [string, Record<'en' | 'ar', string>][] = [
  ['#/', { en: 'Dashboard', ar: 'لوحة التحكم' }],
  ['#/cashflow', { en: 'Income & expenses', ar: 'الدخل والمصاريف' }],
  ['#/prices', { en: 'Live prices', ar: 'الأسعار المباشرة' }],
  ['#/alerts', { en: 'Alerts', ar: 'التنبيهات' }],
  ['#/zakat', { en: 'Zakat', ar: 'الزكاة' }],
  ['#/portfolios', { en: 'Portfolios', ar: 'المحافظ' }],
  ['#/settings', { en: 'Settings', ar: 'الإعدادات' }],
  ['#/asset/1', { en: 'Gold 21K', ar: 'ذهب عيار 21' }],
];

for (const lang of ['en', 'ar'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`every page passes accessibility checks (${lang}, ${scheme})`, async ({ page }) => {
      // An axe scan takes a few seconds on a busy machine, and this test makes eight: it gets triple the default 30 s.
      test.slow();
      await page.emulateMedia({ colorScheme: scheme });
      await openApp(page);
      await setLanguage(page, lang);
      await addGold(page, lang);
      for (const [hash, heading] of PAGES) {
        await showPage(page, hash);
        await expect(page.locator('main h1').first()).toHaveText(heading[lang]);
        await expectNoViolations(page, `${hash} (${lang}, ${scheme})`);
      }
    });
  }
}

test('a page that crashed cannot pass: the error behind its crash screen fails the test', async ({ page, pageErrors }) => {
  // Serve a Portfolios page that throws while drawing, as a broken change would.
  await page.route('**/src/pages/PortfoliosPage.tsx*', async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(/export function PortfoliosPage\(\)\s*\{/, '$& throw new Error("boom");');
    await route.fulfill({ response: res, body });
  });
  await openApp(page);
  await page.goto('/#/portfolios');
  // The crash screen has a heading inside <main> and no axe problems, so neither check alone would notice.
  await expect(page.locator('main h1').first()).toHaveText('This page hit a problem');
  await expectNoViolations(page, 'crash screen');
  // The test fixture saw the error: taken out here, it would have failed this test.
  expect(pageErrors.splice(0).join('\n')).toContain('boom');
});

test('an error in a pop-out widget window fails the test too', async ({ page, pageErrors }) => {
  await openApp(page, '#/prices');
  const widget = await popOutWidget(page);
  await expect(widget.getByText('USD → SYP')).toBeVisible();
  // The widget logs an error and throws one, as a broken change to it would.
  await widget.evaluate(() => {
    console.error('widget broke');
    setTimeout(() => {
      throw new Error('widget threw');
    });
  });
  // The test fixture saw both: taken out here, they would have failed this test.
  await expect.poll(() => [...pageErrors].sort()).toEqual(['Error: widget threw', 'widget broke']);
  pageErrors.splice(0);
});

test('a pop-out widget shows what the main window has, even before the browser demo has saved it', async ({ page }) => {
  // The demo saves its database 300 ms after the last change, and a widget opens with the saved copy. With the
  // clock stopped that moment never comes, as on a busy machine: the app must save before it opens the widget.
  await page.clock.install({ time: new Date('2026-12-07T09:00:00+03:00') });
  await page.clock.pauseAt(new Date('2026-12-07T09:00:01+03:00'));
  await openApp(page, '#/prices');
  const widget = await popOutWidget(page);
  await expect(widget.getByText('USD → SYP')).toBeVisible();
});

test('a slow first start does not fail a test: here the first prices come 6 s after the page has loaded', async ({ page }) => {
  // openApp waits for the sidebar's USD → SYP line, so only the Syrian market is held back.
  const answer = new Promise<void>((resolve) => page.once('load', () => setTimeout(resolve, 6000)));
  await page.route('**/__proxy?**', async (route) => {
    const target = new URL(new URL(route.request().url()).searchParams.get('url') ?? '');
    if (target.hostname === 'sp-today.com') await answer;
    await route.fallback();
  });
  await openApp(page);
});

test('a slow start after a reload does not fail a test either: here the database opens 6 s after the page is back', async ({ page }) => {
  test.slow(); // two starts of the app, the second one 6 s slower than usual
  await openApp(page);
  // A reload starts the app again: the database engine (sql.js) comes 6 s after the page's HTML. Not after its load
  // event, which WebKit holds back until the engine is in, so there page.reload() itself would do the waiting.
  const answer = new Promise<void>((resolve) => page.once('domcontentloaded', () => setTimeout(resolve, 6000)));
  await page.route(
    (url) => url.pathname.endsWith('/sql-wasm.wasm'),
    async (route) => {
      await answer;
      await route.fallback();
    },
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitForAppStart(page);
});

for (const lang of ['en', 'ar'] as const) {
  test(`a holding opens from the keyboard: Tab to its name, then Enter (${lang})`, async ({ page, browserName }) => {
    await openApp(page);
    await setLanguage(page, lang);
    await addGold(page, lang);
    const name = lang === 'en' ? 'Gold 21K' : 'ذهب عيار 21';
    await page.goto('/#/');
    const link = page.getByRole('table').getByRole('link', { name });
    await expect(link).toBeVisible();
    // From the top of the page (the first link in the sidebar), Tab like a keyboard user until the holding's name has focus.
    // WebKit on the Mac (Safari, and the Mac app's WKWebView) leaves links and buttons out of plain Tab; Option+Tab
    // reaches them, as docs/AUDIT.md says for the app.
    const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
    await page.locator('aside a').first().focus();
    for (let i = 0; i < 60 && !(await link.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press(tab);
    await expect(link).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(page).toHaveURL(/#\/asset\/1$/);
  });
}

/** Adds a price alert from the Alerts page (in English). */
async function addAlert(page: Page, target: string, line: string): Promise<void> {
  // Not page.goto(): for the second alert the Alerts page is already open, and WebKit would load the app again.
  await showPage(page, '#/alerts');
  await page.getByRole('button', { name: 'New alert' }).first().click();
  const form = page.getByRole('dialog', { name: 'New alert' });
  await form.getByLabel('Watch').selectOption(target);
  await form.getByLabel(/^Price/).fill(line);
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();
}

for (const lang of ['en', 'ar'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`the alerts list, with how far each alert is from its line, passes accessibility checks (${lang}, ${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await openApp(page);
      await addAlert(page, 'metal:XAU', '3708'); // waiting: gold is $3,600, 3% under the line
      await addAlert(page, 'syp:USD', '100'); // already true, so it goes off right away
      await setLanguage(page, lang);
      await showPage(page, '#/alerts');
      await expect(page.getByText(lang === 'en' ? '3.00% away' : /^على بُعد .*3\.00/)).toBeVisible();
      await expect(page.getByText(lang === 'en' ? 'Line reached' : 'بلغ خط التنبيه')).toBeVisible();
      await expectNoViolations(page, `alerts list (${lang}, ${scheme})`);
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
  en: { buy: 'Add buy', income: 'Add income', expense: 'Add expense', alert: 'New alert', asset: 'Add asset', budget: 'Set monthly budget', amount: 'Amount', save: 'Save', read10: /^Read as 10$/ },
  ar: { buy: 'إضافة شراء', income: 'إضافة دخل', expense: 'إضافة مصروف', alert: 'تنبيه جديد', asset: 'إضافة أصل', budget: 'تحديد ميزانية شهرية', amount: 'المبلغ', save: 'حفظ', read10: /^يُقرأ على أنه \u2066?10\u2069?$/ },
};

for (const lang of ['en', 'ar'] as const) {
  test(`the main forms pass accessibility checks when open (${lang})`, async ({ page }) => {
    test.slow(); // seven axe scans: see "every page" above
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
    // Adding the gold left the app on its page, the first one here.
    for (const [hash, button, name] of forms) {
      await showPage(page, hash);
      await page.getByRole('button', { name: button }).first().click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expectNoViolations(page, `${name} (${lang})`);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();
    }
    // The budget button appears once there is at least one entry. Its amount is typed in Arabic digits,
    // so the line under the box that says how the number was read is checked too.
    await page.goto('/#/cashflow');
    await page.getByRole('button', { name: T.expense }).first().click();
    await page.getByRole('dialog').getByLabel(T.amount, { exact: true }).fill('١٠');
    await expect(page.getByRole('dialog').getByText(T.read10)).toBeVisible();
    await expectNoViolations(page, `expense form with a number read back (${lang})`);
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
      test.slow(); // three axe scans: see "every page" above
      const T = EMERGENCY_TEXT[lang];
      await page.clock.setFixedTime(new Date('2026-12-06T10:00:00+03:00'));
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
      test.slow(); // three axe scans and a reload: see "every page" above
      const T = LOCK_TEXT[lang];
      await page.emulateMedia({ colorScheme: scheme });
      await openApp(page);
      await setLanguage(page, lang);
      await showPage(page, '#/settings');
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

test('the warnings above every page are announced: their live regions are in the page before one appears', async ({ page }) => {
  await openApp(page);
  // "Prices may be out of date" and "Your changes are not being saved". A live region hidden (display: none)
  // while it is empty is not in the accessibility tree, and a screen reader then usually stays silent when the
  // warning appears in it.
  const regions = page.locator('#main-scroll > [aria-live="polite"]');
  await expect(regions).toHaveCount(2);
  for (const region of await regions.all()) {
    await expect(region).toBeEmpty();
    await expect(region).toHaveCSS('display', 'block');
  }
});
