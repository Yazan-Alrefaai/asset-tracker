/** Deleting things and taking it back: what a delete takes with it, and Undo that always works or says why. */
import type { Page, Route } from '@playwright/test';
import { dateMonthsAgo, expect, openApp, test } from './fixtures';

async function addBuy(page: Page, grams: string, price: string) {
  await page.getByRole('button', { name: 'Add buy' }).first().click();
  const buy = page.getByRole('dialog', { name: /Add buy/ });
  await buy.getByLabel('Amount (g)').fill(grams);
  await buy.getByLabel('Price per g').fill(price);
  await buy.getByRole('button', { name: 'Save' }).click();
  await expect(buy).toBeHidden();
}

test('Undo brings back a deleted buy even after another buy was added', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openApp(page);
  await page.getByRole('button', { name: 'Add asset' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Gold/ }).click();
  await dialog.getByRole('button', { name: 'Add asset', exact: true }).click();
  const first = page.getByRole('dialog', { name: /Add buy/ });
  await first.getByLabel('Amount (g)').fill('10');
  await first.getByLabel('Price per g').fill('95');
  await first.getByRole('button', { name: 'Save' }).click();
  await expect(first).toBeHidden();
  await addBuy(page, '5', '100');

  // Delete the newest buy, then add another one while the Undo is still offered: it gets the deleted buy's id.
  const rows = page.locator('main table tbody tr');
  await rows.filter({ hasText: '$100.00' }).getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Transaction deleted')).toBeVisible();
  await addBuy(page, '1', '200');
  await page.getByRole('button', { name: 'Undo' }).click();

  await expect(rows.filter({ hasText: '$100.00' }), 'the deleted 5 g buy is back').toHaveCount(1);
  await expect(rows).toHaveCount(3);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('deleting a portfolio says that its income & expenses go with it', async ({ page }) => {
  await openApp(page, '#/cashflow');
  for (const [button, amount] of [
    ['Add income', '2000'],
    ['Add expense', '300'],
  ]) {
    await page.getByRole('button', { name: button }).first().click();
    const form = page.getByRole('dialog');
    await form.getByLabel('Amount').fill(amount);
    await form.getByLabel('Portfolio').selectOption({ label: 'Business' });
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toBeHidden();
  }
  await expect(page.getByText('2 entries')).toBeVisible();

  await page.getByRole('link', { name: 'Portfolios' }).click();
  const card = page.locator('main section').filter({ has: page.getByRole('button', { name: 'Business' }) });
  await expect(card.getByText('Business · 0 assets')).toBeVisible(); // looks empty...
  await card.getByRole('button', { name: 'Delete' }).click();
  const confirm = page.getByRole('dialog', { name: 'Delete' });
  // ...so the question says what else goes.
  await expect(confirm.getByText('Delete portfolio “Business” with everything in it: 2 income & expense entries? This cannot be undone.')).toBeVisible();
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await expect(confirm).toBeHidden();
  await expect(card).toHaveCount(0);

  await page.getByRole('link', { name: 'Income & expenses' }).click();
  await expect(page.getByText('No income or expenses yet')).toBeVisible();
});

test('Undo after repeating entries were added removes them, and they do not come back', async ({ page }) => {
  await openApp(page, '#/cashflow');
  const start = dateMonthsAgo(2);
  await page.getByRole('button', { name: 'Add income' }).first().click();
  const form = page.getByRole('dialog', { name: 'Add income' });
  await form.getByLabel('Date').fill(start);
  await form.getByLabel('Amount').fill('900');
  await form.getByLabel('Repeat every month on this day').check();
  await form.getByRole('button', { name: 'Save' }).click();

  await page.getByRole('status').filter({ hasText: '2 repeating entries added' }).getByRole('button', { name: 'Undo' }).click();
  await page.getByLabel('Period').selectOption('all');
  await expect(page.getByText('1 entry', { exact: true })).toBeVisible();

  // The salary carries on next month (the months just removed are skipped, not due again).
  const [y, m, d] = dateMonthsAgo(-1, Number(start.slice(8))).split('-').map(Number);
  const next = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(y, m - 1, d));
  const repeating = page.locator('section', { has: page.getByRole('heading', { name: 'Repeating every month' }) });
  await expect(repeating.getByText(`Next: ${next}`)).toBeVisible();

  // A price update checks for due entries: nothing is added back. The prices are held until the button
  // says they are updating, so "Updated" below is this update and not the one from the start.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const hold = async (route: Route) => {
    await held;
    await route.fallback();
  };
  await page.route('**/__proxy?**', hold);
  const refresh = page.getByTitle('Refresh prices');
  await refresh.click();
  await expect(refresh).toContainText('Updating prices');
  release();
  await expect(refresh).toContainText('Updated');
  await page.unroute('**/__proxy?**', hold);
  await page.getByRole('button', { name: 'Add expense' }).first().click();
  const expense = page.getByRole('dialog', { name: 'Add expense' });
  await expense.getByLabel('Amount').fill('12');
  await expense.getByRole('button', { name: 'Save' }).click();
  await expect(expense).toBeHidden();
  await expect(page.getByText('2 entries', { exact: true })).toBeVisible();
});
