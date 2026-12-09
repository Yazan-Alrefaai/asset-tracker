import type { Page } from '@playwright/test';
import { expect, openApp, test } from './fixtures';

async function addExpense(page: Page, date: string, amount: string, repeat = false): Promise<void> {
  await page.getByRole('button', { name: 'Add expense' }).first().click();
  const form = page.getByRole('dialog', { name: 'Add expense' });
  await form.getByLabel('Date').fill(date);
  await form.getByLabel('Amount').fill(amount);
  if (repeat) await form.getByLabel('Repeat every month on this day').check();
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();
}

test('budget: rent still due this month is set aside from the daily amount and counted in the pace', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-09T10:00:00+03:00'));
  await openApp(page, '#/cashflow');
  // Rent from 25 October, repeating: November's is added now, December's comes on the 25th.
  await addExpense(page, '2026-10-25', '400', true);
  await expect(page.getByText('1 repeating entry added')).toBeVisible();
  await addExpense(page, '2026-12-02', '90');
  await addExpense(page, '2026-12-06', '45');

  await page.getByRole('button', { name: 'Set monthly budget' }).click();
  const budget = page.getByRole('dialog', { name: 'Set monthly budget' });
  await budget.getByLabel('Spending limit per month').fill('600');
  await budget.getByRole('button', { name: 'Save' }).click();
  await expect(budget).toBeHidden();

  const repeating = page.locator('section', { has: page.getByRole('heading', { name: 'Repeating every month' }) });
  await expect(repeating.getByText(/Next: Dec 25, 2026/)).toBeVisible();
  // Spent so far stays what was really spent; the warnings count only that.
  await expect(page.getByText('$135.00 of $600.00')).toBeVisible();
  await expect(page.getByText('$465.00 left')).toBeVisible();
  // ($465 left − $400 rent) ÷ 23 days, and $400 once + $135 ÷ 9 × 31 by the month's end.
  await expect(page.getByText('You can spend $2.83 a day until Dec 31')).toBeVisible();
  await expect(page.getByText('Repeating expenses due later this month: $400.00')).toBeVisible();
  const pace = page.getByText('At this pace: $865.00 of $600.00 by the end of the month');
  await expect(pace).toBeVisible();
  await expect(pace).toHaveClass(/text-warn/);

  // Paused, December's rent will not come, so it is no longer set aside.
  await repeating.getByRole('switch', { name: 'Repeating' }).click();
  await expect(repeating.getByRole('switch', { name: 'Paused' })).toBeVisible();
  await expect(page.getByText('You can spend $20.22 a day until Dec 31')).toBeVisible();
  await expect(page.getByText('At this pace: $465.00 of $600.00 by the end of the month')).toBeVisible();
  await expect(page.getByText(/^Repeating expenses due later this month/)).toBeHidden();
});
