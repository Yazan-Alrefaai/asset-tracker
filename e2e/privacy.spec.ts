/**
 * "Hide numbers" everywhere: with something in every area (holdings, income and expenses, a budget,
 * an alert on the total value), hiding numbers leaves none of your own amounts on any page, in a
 * notification or in a pop-out widget, and it stays on after a reload. Market prices stay visible.
 */
import type { Page } from '@playwright/test';
import { expect, openApp, popOutWidget, test, waitForAppStart, waitForWidgetStart } from './fixtures';

/**
 * Your own amounts from the data below, as the app writes them (with the fixed test prices):
 * 160 g of 21K gold bought at $95/g ($15,200), worth 160 × 15,550 ÷ 153.5 = $16,208.47 (SYP 2,488,000);
 * $4,000 in cash (SYP 612,000); a house bought for $90,000 and valued at $120,000 (+$30,000); in total
 * $140,208.47. Income $900 and an expense of $70 against a $60 budget; an alert at $100,000 on the
 * total; zakat in kind on 140 g of pure gold is 3.5 g.
 */
const PRIVATE = [
  '160 g',
  '15,200',
  '16,208',
  '1,008',
  '2,488,000',
  '4,000',
  '612,000',
  '90,000',
  '120,000',
  '30,000',
  '140,208',
  '$900.00',
  '$70.00',
  '$60.00',
  '100,000',
  '3.5 g',
];

/** All a person or a screen reader can get from the page: its text, and titles and labels. */
function everythingShown(page: Page): Promise<string> {
  return page.evaluate(() => {
    const parts = [document.body.textContent ?? ''];
    for (const el of document.querySelectorAll('[title],[aria-label],[aria-valuetext]')) {
      for (const name of ['title', 'aria-label', 'aria-valuetext']) parts.push(el.getAttribute(name) ?? '');
    }
    return parts.join('\n');
  });
}

async function expectNoAmounts(page: Page, where: string): Promise<void> {
  // Charts are drawn a moment after the page.
  await page.waitForTimeout(400);
  const shown = await everythingShown(page);
  for (const amount of PRIVATE) expect(shown, `${amount} is shown on ${where}`).not.toContain(amount);
}

const go = (page: Page, hash: string) => page.evaluate((h) => (window.location.hash = h), hash);

async function addHolding(page: Page, type: RegExp, details: (dialog: ReturnType<Page['getByRole']>) => Promise<void>, amount: string, price?: string) {
  await go(page, '#/');
  await page.getByRole('button', { name: 'Add asset' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: type }).click();
  await details(dialog);
  await dialog.getByRole('button', { name: 'Add asset' }).click();
  const buy = page.getByRole('dialog', { name: /Add buy/ });
  await buy.getByLabel(/^Amount/).fill(amount);
  if (price) await buy.getByLabel(/^Price per/).fill(price);
  await buy.getByRole('button', { name: 'Save' }).click();
  await expect(buy).toBeHidden();
}

async function addFlow(page: Page, kind: 'income' | 'expense', amount: string) {
  const name = kind === 'income' ? 'Add income' : 'Add expense';
  await page.getByRole('button', { name }).first().click();
  const form = page.getByRole('dialog', { name });
  await form.getByLabel('Amount').fill(amount);
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();
}

const hideButton = (page: Page) => page.getByRole('button', { name: 'Hide numbers' });
const showButton = (page: Page) => page.getByRole('button', { name: 'Show numbers' });

test('hide numbers: no page, notification or form shows your own amounts, and it stays on after a reload', async ({ page }) => {
  test.setTimeout(120_000);
  await openApp(page);
  await addHolding(page, /^Gold/, async () => {}, '160', '95');
  await addHolding(page, /^Cash/, async () => {}, '4000');
  await addHolding(
    page,
    /^Other assets/,
    async (dialog) => {
      await dialog.getByLabel('Name', { exact: true }).fill('House');
      await dialog.getByLabel('Value of one unit now').fill('120000');
    },
    '1',
    '90000',
  );
  await go(page, '#/cashflow');
  await addFlow(page, 'income', '900');
  await addFlow(page, 'expense', '70');

  // Numbers are shown until hidden.
  await go(page, '#/');
  await expect(page.getByText('$140,208.47').first()).toBeVisible();
  await hideButton(page).click();
  await expect(showButton(page)).toHaveAttribute('aria-pressed', 'true');

  // A budget warning and a total-value alert sent while numbers are hidden say what happened, without amounts.
  await go(page, '#/cashflow');
  await page.getByRole('button', { name: 'Set monthly budget' }).click();
  const budget = page.getByRole('dialog', { name: 'Set monthly budget' });
  await budget.getByLabel('Spending limit per month').fill('60');
  await budget.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'You are over your monthly budget' })).toHaveText(
    'You are over your monthly budget — Spent ••••• of ••••• this month.',
  );

  await go(page, '#/alerts');
  await page.getByRole('button', { name: 'New alert' }).first().click();
  const form = page.getByRole('dialog', { name: 'New alert' });
  await form.getByLabel('Watch').selectOption('total:USD');
  await expect(form.getByText('Now: •••••')).toBeVisible();
  await expect(form.getByLabel(/^Price/)).toHaveValue(''); // no line suggested next to the hidden total
  await expectNoAmounts(page, 'the alert form');
  await form.getByLabel(/^Price/).fill('100000');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'My total value (USD)' })).toHaveText('My total value (USD) is above ••••• — Now •••••');
  const history = page.locator('section', { has: page.getByRole('heading', { name: 'Recent notifications' }) });
  await expect(history.getByText('Spent ••••• of ••••• this month.')).toBeVisible();

  // Every page.
  const pages: [string, string, string][] = [
    ['#/', 'Dashboard', 'the dashboard'],
    ['#/asset/1', 'Gold 21K', 'the gold page'],
    ['#/asset/2', 'US Dollar', 'the cash page'],
    ['#/asset/3', 'House', 'the house page'],
    ['#/cashflow', 'Income & expenses', 'income & expenses'],
    ['#/prices', 'Live prices', 'live prices'],
    ['#/alerts', 'Alerts', 'alerts'],
    ['#/zakat', 'Zakat', 'zakat'],
    ['#/portfolios', 'Portfolios', 'portfolios'],
    ['#/settings', 'Settings', 'settings'],
  ];
  for (const [hash, heading, where] of pages) {
    await go(page, hash);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expectNoAmounts(page, where);
  }
  // The house's buy and sell forms: "Use live price" offers the value you set yourself.
  await go(page, '#/asset/3');
  for (const [button, where] of [
    ['Add buy', 'the buy form on the house'],
    ['Add sell', 'the sell form on the house'],
  ]) {
    await page.getByRole('button', { name: button }).click();
    const tradeForm = page.getByRole('dialog', { name: new RegExp(`^${button}`) });
    await expect(tradeForm.getByRole('button', { name: /^Use live price/ })).toHaveText('Use live price: ••••• / unit');
    await expectNoAmounts(page, where);
    await tradeForm.getByRole('button', { name: 'Cancel' }).click();
    await expect(tradeForm).toBeHidden();
  }
  // Zakat still says what can be given in kind, and market prices stay visible.
  await go(page, '#/zakat');
  await expect(page.getByText('The part for your gold can be given in kind: ••••• g of pure gold. The rest is paid in money.')).toBeVisible();
  await expect(page.locator('aside').getByText('153.00 / 153.50')).toBeVisible();
  await expect(page.locator('aside').getByText('SYP 15,550')).toBeVisible();

  // Still hidden after a reload.
  await page.reload();
  await waitForAppStart(page);
  await go(page, '#/');
  await expect(showButton(page)).toHaveAttribute('aria-pressed', 'true');
  await expectNoAmounts(page, 'the dashboard after a reload');

  // Shown again with one click.
  await showButton(page).click();
  await expect(page.getByText('$140,208.47').first()).toBeVisible();
});

test('hide numbers: the Alerts page, which shows your total value, has its own button', async ({ page }) => {
  await openApp(page);
  await addHolding(page, /^Gold/, async () => {}, '160', '95');
  await go(page, '#/alerts');
  await page.getByRole('button', { name: 'New alert' }).first().click();
  const form = page.getByRole('dialog', { name: 'New alert' });
  await form.getByLabel('Watch').selectOption('total:USD');
  await form.getByLabel(/^Price/).fill('100000');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();
  await expect(page.getByText('Now: $16,208.47')).toBeVisible();

  // Someone walks up: hidden from right here, without going to another page.
  await hideButton(page).click();
  await expect(showButton(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Now: •••••')).toBeVisible();
  await expectNoAmounts(page, 'the alerts page');

  await showButton(page).click();
  await expect(page.getByText('Now: $16,208.47')).toBeVisible();
});

test('hide numbers: a budget warning already on screen hides its amounts at once', async ({ page }) => {
  await openApp(page);
  await go(page, '#/cashflow');
  await addFlow(page, 'expense', '70');
  await page.getByRole('button', { name: 'Set monthly budget' }).click();
  const budget = page.getByRole('dialog', { name: 'Set monthly budget' });
  await budget.getByLabel('Spending limit per month').fill('60');
  await budget.getByRole('button', { name: 'Save' }).click();
  const warning = page.getByRole('status').filter({ hasText: 'You are over your monthly budget' });
  await expect(warning).toHaveText('You are over your monthly budget — Spent $70.00 of $60.00 this month.');

  // Someone walks in while the warning is still up (it stays 12 seconds).
  await hideButton(page).click();
  await expect(warning).toHaveText('You are over your monthly budget — Spent ••••• of ••••• this month.');
  await showButton(page).click();
  await expect(warning).toHaveText('You are over your monthly budget — Spent $70.00 of $60.00 this month.');
});

test('hide numbers: a pop-out widget follows the main window both ways, and stays hidden when it reloads', async ({ page }) => {
  await openApp(page);
  await addHolding(page, /^Cash/, async () => {}, '4000');
  await go(page, '#/');
  await expect(page.getByText('$4,000.00').first()).toBeVisible();

  const widget = await popOutWidget(page);
  await expect(widget.getByText('$4,000.00')).toBeVisible();

  // Hidden in the main window: hidden in the widget.
  await hideButton(page).click();
  await expect(widget.getByRole('button', { name: 'Show numbers' })).toBeVisible();
  await expect(widget.getByText('$4,000.00')).toBeHidden();
  expect(await everythingShown(widget)).not.toContain('4,000');

  // The browser demo reloads a widget every minute: it must not show the numbers again.
  await widget.reload();
  await waitForWidgetStart(widget);
  await expect(widget.getByRole('button', { name: 'Show numbers' })).toBeVisible();
  await expect(widget.getByText('Total value')).toBeVisible();
  expect(await everythingShown(widget)).not.toContain('4,000');

  // Shown from the widget: shown in the main window too.
  await widget.getByRole('button', { name: 'Show numbers' }).click();
  await expect(widget.getByText('$4,000.00')).toBeVisible();
  await expect(hideButton(page)).toBeVisible();
  await expect(page.getByText('$4,000.00').first()).toBeVisible();
});
