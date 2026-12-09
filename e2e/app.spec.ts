import { dateMonthsAgo, expect, openApp, PRICES, test, waitForAppStart } from './fixtures';

const usd = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

test('first start: empty dashboard and live prices in the sidebar', async ({ page }) => {
  await openApp(page);
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(page.getByText('No assets yet')).toBeVisible();
  await expect(page.getByText('153.00 / 153.50')).toBeVisible();
  await expect(page.getByText('SYP 15,550')).toBeVisible();
});

test('gold: live price in the form, then profit at today’s price', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: 'Add asset' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Gold/ }).click();
  await dialog.getByRole('button', { name: 'Add asset' }).click();

  // The buy form opens for the new asset (21K, grams, paid in USD).
  const buy = page.getByRole('dialog', { name: /Add buy/ });
  await buy.getByLabel('Amount (g)').fill('10');
  await buy.getByRole('button', { name: /Use live price/ }).click();
  // A buy uses what sellers ask: 15,850 SYP ÷ 153.5 = $103.26 per gram.
  await expect(buy.getByLabel('Price per g')).toHaveValue(String(Number((PRICES.gold21Sell / PRICES.usdSell).toFixed(2))));
  await buy.getByLabel('Price per g').fill('95');
  await buy.getByRole('button', { name: 'Save' }).click();
  await expect(buy).toBeHidden();

  // Worth today: 10 g × 15,550 ÷ 153.5 = $1,013.03; paid $950 → +$63.03 (+6.63%).
  const value = (10 * PRICES.gold21Buy) / PRICES.usdSell;
  await expect(page.getByText(usd(value)).first()).toBeVisible();
  await expect(page.getByText(`+${usd(value - 950)}`).first()).toBeVisible();
  await expect(page.getByText('(+6.63%)').first()).toBeVisible();

  // Break-even: buyers pay 15,550 ÷ 153.5 = $101.30 a gram today, and you paid $95 a gram (95 × 153.5 = SYP 14,583).
  const breakEven = page.locator('section', { has: page.getByRole('heading', { name: 'Break-even price' }) });
  await expect(breakEven).toContainText(`The market pays ${usd(PRICES.gold21Buy / PRICES.usdSell)}/g today; you break even at $95.00/g.`);
  await expect(breakEven).toContainText('The market pays SYP 15,550/g today; you break even at SYP 14,583/g.');
  await expect(breakEven).toContainText('Selling at today’s price gets back what you paid.');
});

test('income & expenses: a repeating salary fills in the months since it started', async ({ page }) => {
  await openApp(page, '#/cashflow');
  await page.getByRole('button', { name: 'Add income' }).first().click();
  const form = page.getByRole('dialog', { name: 'Add income' });
  await form.getByLabel('Date').fill(dateMonthsAgo(2));
  await form.getByLabel('Amount').fill('900');
  await form.getByLabel('Repeat every month on this day').check();
  await form.getByRole('button', { name: 'Save' }).click();

  await expect(page.getByText('2 repeating entries added')).toBeVisible();
  const repeating = page.locator('section', { has: page.getByRole('heading', { name: 'Repeating every month' }) });
  await expect(repeating.getByText('Salary')).toBeVisible();
  await expect(repeating.getByText(/Next: /)).toBeVisible();

  await page.getByLabel('Period').selectOption('all');
  await expect(page.getByText('3 entries')).toBeVisible();
  await expect(page.getByText('$2,700.00').first()).toBeVisible();
});

test('income & expenses: “This year” averages over the months since recording started, like “All time”', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-07T10:00:00+03:00'));
  await openApp(page, '#/cashflow');
  await page.getByRole('button', { name: 'Add income' }).first().click();
  const form = page.getByRole('dialog', { name: 'Add income' });
  await form.getByLabel('Date').fill('2026-10-07');
  await form.getByLabel('Amount').fill('1000');
  await form.getByLabel('Repeat every month on this day').check();
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();

  // October, November and December: $3,000 over 3 months, whichever period is picked.
  const tiles = page.locator('main .grid.grid-cols-3').first();
  await page.getByLabel('Period').selectOption('all');
  await expect(tiles).toContainText('$3,000.00');
  await expect(tiles).toContainText('≈ $1,000.00 a month');
  await page.getByLabel('Period').selectOption('y:2026');
  await expect(tiles).toContainText('$3,000.00');
  await expect(tiles).toContainText('≈ $1,000.00 a month');
});

test('income & expenses: each month is compared with the same days of the month before', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-07T10:00:00+03:00'));
  await openApp(page, '#/cashflow');
  for (const [date, amount] of [
    ['2026-11-03', '50'],
    ['2026-11-20', '500'],
    ['2026-12-02', '70'],
  ]) {
    await page.getByRole('button', { name: 'Add expense' }).first().click();
    const form = page.getByRole('dialog', { name: 'Add expense' });
    await form.getByLabel('Date').fill(date);
    await form.getByLabel('Amount').fill(amount);
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toBeHidden();
  }

  // This month so far ($70) against 1–7 November ($50), not against the whole of November.
  const tiles = page.locator('main .grid.grid-cols-3').first();
  await expect(tiles.getByText('+40.0% vs the same days of November 2026')).toBeVisible();
  await expect(tiles.getByText('-$20.00 vs the same days of November 2026')).toBeVisible();

  // November: recording started on the 3rd, after October, so there is nothing to compare it with.
  await page.getByLabel('Period').selectOption('m:2026-11');
  await expect(tiles).toContainText('$550.00');
  await expect(tiles.getByText(/ vs /)).toHaveCount(0);
});

test('dates: a two-digit year or a day after today is refused, and the cursor goes to the date', async ({ page }) => {
  await openApp(page, '#/cashflow');
  await page.getByRole('button', { name: 'Add expense' }).first().click();
  const form = page.getByRole('dialog', { name: 'Add expense' });
  const date = form.getByLabel('Date');
  // The date typed by hand with a two-digit year ("26"), slashes and all: the browser keeps the year as 0026.
  // Chromium (WebView2) moves to the next part of the box by itself after two digits and skips the "/".
  // WebKit (the Mac app's WKWebView) moves on only at the "/": without it, all six digits land in the month.
  // Day and month come in a different order per engine and system, so only the year is checked.
  await date.click();
  await page.keyboard.press('Home');
  await page.keyboard.type('12/07/26');
  await expect(date).toHaveValue(/^0026-/);
  await form.getByLabel('Amount').fill('70');
  await form.getByLabel('Repeat every month on this day').check();
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByText('Enter the full year (1900 or later)')).toBeVisible();
  await expect(date).toBeFocused();

  await date.fill('2099-01-01');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByText('The date cannot be in the future')).toBeVisible();
  // Nothing was saved: no catch-up of a century of months.
  await expect(page.getByText(/repeating entr/)).toBeHidden();

  await date.fill(dateMonthsAgo(1));
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('1 repeating entry added')).toBeVisible();
});

test('numbers: a decimal comma is read as the decimal point, not as thousands, and the form says so before saving', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: 'Add asset' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Gold/ }).click();
  await dialog.getByRole('button', { name: 'Add asset' }).click();
  const buy = page.getByRole('dialog', { name: /Add buy/ });
  await buy.getByLabel('Amount (g)').fill('2,5');
  // The box says how it read the number before anything is saved.
  await expect(buy.getByText('Read as 2.5')).toBeVisible();
  await buy.getByLabel('Price per g').fill('95');
  await buy.getByRole('button', { name: 'Save' }).click();
  await expect(buy).toBeHidden();
  // 2.5 g for $237.50, not 25 g for $2,375.
  const held = page.locator('main div.rounded-xl', { has: page.getByText('You hold', { exact: true }) }).first();
  await expect(held).toHaveText(/You hold\s*2\.5\s*g/);
  await expect(page.getByText('$237.50').first()).toBeVisible();
});

test('budget: going over sends a warning that stays in the notification history', async ({ page }) => {
  await openApp(page, '#/cashflow');
  await page.getByRole('button', { name: 'Add expense' }).first().click();
  const form = page.getByRole('dialog', { name: 'Add expense' });
  await form.getByLabel('Amount').fill('70');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();

  await page.getByRole('button', { name: 'Set monthly budget' }).click();
  const budget = page.getByRole('dialog', { name: 'Set monthly budget' });
  await budget.getByLabel('Spending limit per month').fill('60');
  await budget.getByRole('button', { name: 'Save' }).click();

  await expect(page.getByText('You are over your monthly budget').first()).toBeVisible();
  await expect(page.getByText('116.7% used')).toBeVisible();
  // Unread badge on Alerts, then the history keeps it.
  await expect(page.getByRole('link', { name: /Alerts\s*1/ })).toBeVisible();
  await page.getByRole('link', { name: /Alerts/ }).click();
  const history = page.locator('section', { has: page.getByRole('heading', { name: 'Recent notifications' }) });
  await expect(history.getByText('You are over your monthly budget')).toBeVisible();
  await expect(history.getByText('Spent $70.00 of $60.00 this month.')).toBeVisible();
});

test('budget: the card says what is left to spend each day, and where this pace ends the month', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-07T10:00:00+03:00'));
  await openApp(page, '#/cashflow');
  await page.getByRole('button', { name: 'Add expense' }).first().click();
  const form = page.getByRole('dialog', { name: 'Add expense' });
  await form.getByLabel('Date').fill('2026-12-02');
  await form.getByLabel('Amount').fill('70');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();

  await page.getByRole('button', { name: 'Set monthly budget' }).click();
  const budget = page.getByRole('dialog', { name: 'Set monthly budget' });
  await budget.getByLabel('Spending limit per month').fill('600');
  await budget.getByRole('button', { name: 'Save' }).click();
  await expect(budget).toBeHidden();

  // $530 left for the 25 days to 31 December; $70 in the first 7 days is $310 over the whole month.
  await expect(page.getByText('You can spend $21.20 a day until Dec 31')).toBeVisible();
  await expect(page.getByText('At this pace: $310.00 of $600.00 by the end of the month')).toBeVisible();
  await page.getByRole('button', { name: 'Hide numbers' }).click();
  await expect(page.getByText('You can spend ••••• a day until Dec 31')).toBeVisible();
  await expect(page.getByText('At this pace: ••••• of ••••• by the end of the month')).toBeVisible();
});

test('price alert: fires right away when already true, and is kept', async ({ page }) => {
  await openApp(page, '#/alerts');
  await page.getByRole('button', { name: 'New alert' }).first().click();
  const form = page.getByRole('dialog', { name: 'New alert' });
  await form.getByLabel('Watch').selectOption('syp:USD');
  await form.getByLabel(/^Price/).fill('100');
  await expect(form.getByText('This is already true')).toBeVisible();
  await form.getByRole('button', { name: 'Save' }).click();

  const history = page.locator('section', { has: page.getByRole('heading', { name: 'Recent notifications' }) });
  await expect(history.getByText('USD in Syrian pounds (buy) is above 100.00')).toBeVisible();
  await expect(page.getByText('Triggered')).toBeVisible();
});

test('price alerts say how far the price still has to move to reach the line', async ({ page }) => {
  await openApp(page, '#/alerts');
  // Gold is $3,600 an ounce here: a line 3% above it, set as "% from now", and one at $3,708 typed in.
  for (const how of ['percent', 'price'] as const) {
    await page.getByRole('button', { name: 'New alert' }).first().click();
    const form = page.getByRole('dialog', { name: 'New alert' });
    await form.getByLabel('Watch').selectOption('metal:XAU');
    if (how === 'percent') {
      await form.getByRole('radio', { name: '% from now' }).click();
      await form.getByLabel('Percent').fill('3');
    } else {
      await form.getByLabel(/^Price/).fill('3708');
    }
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toBeHidden();
  }
  const gold = page.getByRole('listitem').filter({ hasText: 'Gold (world price, per ounce)' });
  await expect(gold).toHaveCount(2);
  for (const row of await gold.all()) {
    await expect(row).toContainText('Now: $3,600.00');
    await expect(row.getByText('3.00% away', { exact: true })).toBeVisible();
  }
});

test('undo brings back a deleted entry', async ({ page }) => {
  await openApp(page, '#/cashflow');
  await page.getByRole('button', { name: 'Add expense' }).first().click();
  const form = page.getByRole('dialog', { name: 'Add expense' });
  await form.getByLabel('Amount').fill('12.5');
  await form.getByLabel('Note').fill('Bread');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('cell', { name: 'Bread' })).toBeVisible();

  await page.getByRole('row', { name: /Bread/ }).getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('cell', { name: 'Bread' })).toBeHidden();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('cell', { name: 'Bread' })).toBeVisible();
});

test('Arabic: the whole app turns right-to-left, and stays after a reload', async ({ page }) => {
  await openApp(page, '#/settings');
  await page.getByRole('radio', { name: 'العربية' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('link', { name: 'لوحة التحكم' })).toBeVisible();
  await page.reload();
  await waitForAppStart(page);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { name: 'الإعدادات' })).toBeVisible();
});

test('search finds an entry however the Arabic is typed', async ({ page }) => {
  await openApp(page, '#/cashflow');
  for (const [amount, note] of [
    ['25000', 'مُولِّدة الحارة'],
    ['3', 'Bread'],
  ]) {
    await page.getByRole('button', { name: 'Add expense' }).first().click();
    const form = page.getByRole('dialog', { name: 'Add expense' });
    await form.getByLabel('Amount').fill(amount);
    await form.getByLabel('Note').fill(note);
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toBeHidden();
  }
  const search = page.getByRole('searchbox', { name: 'Search entries' });
  await search.fill('مولده'); // ة typed as ه, no diacritics
  await expect(page.getByRole('cell', { name: 'مُولِّدة الحارة' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Bread' })).toBeHidden();
  await search.fill('nothing like this');
  await expect(page.getByText('No entries match your search.')).toBeVisible();
  await search.fill('');
  await expect(page.getByRole('cell', { name: 'Bread' })).toBeVisible();
});

test('holdings can be sorted by clicking the column headers', async ({ page }) => {
  await openApp(page);
  for (const [name, grams] of [
    ['Small ring', '1'],
    ['Big bar', '10'],
  ]) {
    await page.goto('/#/');
    await page.getByRole('button', { name: 'Add asset' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /^Gold/ }).click();
    await dialog.getByLabel('Name').fill(name);
    await dialog.getByRole('button', { name: 'Add asset' }).click();
    const buy = page.getByRole('dialog', { name: /Add buy/ });
    await buy.getByLabel('Amount (g)').fill(grams);
    await buy.getByLabel('Price per g').fill('100');
    await buy.getByRole('button', { name: 'Save' }).click();
    await expect(buy).toBeHidden();
  }
  await page.goto('/#/');
  const names = () => page.locator('tbody tr td:first-child .font-medium').allInnerTexts();
  await expect.poll(names).toEqual(['Big bar', 'Small ring']); // biggest value first
  await page.getByRole('button', { name: 'Value', exact: true }).click();
  await expect.poll(names).toEqual(['Small ring', 'Big bar']);
  await expect(page.getByRole('columnheader', { name: 'Value' })).toHaveAttribute('aria-sort', 'ascending');
  await page.getByRole('button', { name: 'Asset', exact: true }).click();
  await expect.poll(names).toEqual(['Big bar', 'Small ring']); // A → Z
});

test('import: export, delete, import back — with a preview, and nothing doubled', async ({ page }) => {
  await openApp(page, '#/cashflow');
  for (const [amount, note] of [
    ['900', 'راتب, "تشرين"'],
    ['12.5', 'Bread'],
  ]) {
    await page.getByRole('button', { name: amount === '900' ? 'Add income' : 'Add expense' }).first().click();
    const form = page.getByRole('dialog');
    await form.getByLabel('Amount').fill(amount);
    await form.getByLabel('Note').fill(note);
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toBeHidden();
  }

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export (.csv)' }).click();
  const file = await (await downloading).path();

  // Delete both, then bring them back from the file.
  for (const note of ['Bread', 'راتب, "تشرين"']) {
    await page.getByRole('row', { name: new RegExp(note.split(',')[0]) }).getByRole('button', { name: 'Delete' }).click();
  }
  await expect(page.getByText('No income or expenses yet')).toBeVisible();

  const choosing = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import (.csv)' }).click();
  await (await choosing).setFiles(file);
  const preview = page.getByRole('dialog', { name: 'Import income & expenses' });
  await expect(preview.getByText('2 entries will be added')).toBeVisible();
  await preview.getByRole('button', { name: 'Add 2 entries' }).click();
  await expect(page.getByText('2 entries imported')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'راتب, "تشرين"' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Bread' })).toBeVisible();

  // The same file again: everything is already there.
  const again = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import (.csv)' }).click();
  await (await again).setFiles(file);
  await expect(preview.getByText('Nothing new to add')).toBeVisible();
  await expect(preview.getByText('2 entries are already in the app and will be skipped')).toBeVisible();
  await expect(preview.getByRole('button', { name: /^Add/ })).toBeDisabled();
});

test('import: a file saved in another encoding is refused with a clear message', async ({ page }) => {
  await openApp(page, '#/cashflow');
  const choosing = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import (.csv)' }).click();
  // "راتب" in Windows-1256 (what Excel's plain "CSV" save writes for Arabic), not UTF-8.
  const bytes = Buffer.concat([Buffer.from('date,kind,category,amount,currency\n2026-11-01,income,'), Buffer.from([0xd1, 0xc7, 0xca, 0xc8]), Buffer.from(',900,USD\n')]);
  await (await choosing).setFiles({ name: 'excel.csv', mimeType: 'text/csv', buffer: bytes });
  await expect(page.getByText('This file is not saved as UTF-8')).toBeVisible();
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('crypto: Polygon (POL) from the list is valued at its live price', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: 'Add asset' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Crypto/ }).click();
  await dialog.getByLabel('Coin').selectOption({ label: 'POL · Polygon (ex-MATIC)' });
  await dialog.getByRole('button', { name: 'Add asset' }).click();

  const buy = page.getByRole('dialog', { name: /Add buy/ });
  await buy.getByLabel(/^Amount/).fill('1000');
  await buy.getByLabel(/^Price per/).fill('0.1');
  await buy.getByRole('button', { name: 'Save' }).click();
  await expect(buy).toBeHidden();

  // The asset page opens. Worth 1,000 × $0.07 = $70.00 at the live price; paid $100 → -$30.00.
  await expect(page.getByRole('heading', { name: 'Polygon (ex-MATIC)', level: 1 })).toBeVisible();
  await expect(page.getByText('$70.00', { exact: true })).toBeVisible();
  await expect(page.getByText('-$30.00', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Live price', { exact: true }).first()).toBeVisible();
});

test('zakat: the part for gold can be given in kind', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: 'Add asset' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Gold/ }).click();
  await dialog.getByRole('button', { name: 'Add asset' }).click();
  const buy = page.getByRole('dialog', { name: /Add buy/ });
  // 160 g of 21K = 140 g of pure gold: above the gold nisab (85 g).
  await buy.getByLabel('Amount (g)').fill('160');
  await buy.getByLabel('Price per g').fill('95');
  await buy.getByRole('button', { name: 'Save' }).click();
  await expect(buy).toBeHidden();

  await page.getByRole('link', { name: 'Zakat', exact: true }).click();
  await expect(page.getByText('Zakat due')).toBeVisible();
  // 2.5% of 140 g; only gold is counted, so no "rest in money".
  await expect(page.getByText('The part for your gold can be given in kind: 3.5 g of pure gold.', { exact: true })).toBeVisible();
  await expect(page.getByText(/^Or in kind/)).toHaveCount(0);
});

test('emergency fund: how many months of spending the cash covers, against a goal', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-06T10:00:00+03:00'));
  await openApp(page, '#/cashflow');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Emergency fund' }) });
  // Before anything is recorded.
  await expect(card.getByText('Needs one full month of expenses, or your own monthly amount.')).toBeVisible();

  // A full month of spending: $1,000 in November.
  await page.getByRole('button', { name: 'Add expense' }).first().click();
  const form = page.getByRole('dialog', { name: 'Add expense' });
  await form.getByLabel('Date').fill('2026-11-03');
  await form.getByLabel('Amount').fill('1000');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();
  await expect(card.getByText('0.0 months')).toBeVisible();
  await expect(card.getByText(/^No cash recorded yet/)).toBeVisible();

  // $4,000 in cash.
  await page.getByRole('link', { name: 'Dashboard' }).click();
  await page.getByRole('button', { name: 'Add asset' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Cash/ }).click();
  await dialog.getByRole('button', { name: 'Add asset' }).click();
  const buy = page.getByRole('dialog', { name: /Add buy/ });
  await buy.getByLabel(/^Amount/).fill('4000');
  await buy.getByRole('button', { name: 'Save' }).click();
  await expect(buy).toBeHidden();

  await page.getByRole('link', { name: 'Income & expenses' }).click();
  await expect(card.getByText('4.0 months')).toBeVisible();
  await expect(card.getByRole('progressbar', { name: 'Emergency fund' })).toHaveAttribute('aria-valuetext', '4.0 of 6 months');
  await expect(card.getByText('$2,000.00 more to reach 6 months.')).toBeVisible();
  await expect(card.getByText(/^Spending: \$1,000\.00 a month/)).toBeVisible();

  // Own amount: $500 a month with a 3-month goal.
  await card.getByRole('button', { name: 'Set goal' }).click();
  const goal = page.getByRole('dialog', { name: 'Emergency fund' });
  await goal.getByRole('radio', { name: '3 months' }).click();
  await goal.getByRole('radio', { name: 'My own amount' }).click();
  await goal.getByLabel('Spending per month').fill('500');
  await goal.getByRole('button', { name: 'Save' }).click();
  await expect(goal).toBeHidden();
  await expect(card.getByText('8.0 months')).toBeVisible();
  await expect(card.getByText('You have reached your 3-month goal.')).toBeVisible();

  // Saved: still there after a reload. The browser demo writes its database to localStorage shortly
  // after a change, so wait until the saved copy has the new setting in it.
  await expect
    .poll(() => page.evaluate(() => atob(localStorage.getItem('asset-tracker:browser-db') ?? '').includes('emergencyMonthly')))
    .toBe(true);
  await page.reload();
  await waitForAppStart(page);
  await expect(card.getByText('8.0 months')).toBeVisible();
  await expect(card.getByText('· your own amount')).toBeVisible();
});

test('price history: one price a day, with the average cost', async ({ page }) => {
  const gold21 = { buy: PRICES.gold21Buy, sell: PRICES.gold21Sell };
  try {
    await page.clock.install({ time: new Date('2026-12-05T09:00:00+03:00') });
    await openApp(page);
    await page.getByRole('button', { name: 'Add asset' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /^Gold/ }).click();
    await dialog.getByRole('button', { name: 'Add asset' }).click();
    const buy = page.getByRole('dialog', { name: /Add buy/ });
    await buy.getByLabel('Amount (g)').fill('10');
    await buy.getByLabel('Price per g').fill('95');
    await buy.getByRole('button', { name: 'Save' }).click();
    await expect(buy).toBeHidden();

    const card = page.locator('section', { has: page.getByRole('heading', { name: 'Price history' }) });
    await expect(card.getByText('Price per g', { exact: true })).toBeVisible();
    // The price is saved a few seconds after a change.
    await page.clock.fastForward('00:00:05');
    await expect(card.getByText('First price saved on Dec 5, 2026. The line starts on the second day.')).toBeVisible();
    await expect(card.locator('svg.recharts-surface')).toHaveCount(0);

    // The next day gold is 3% dearer. The prices update, and the second day is saved.
    PRICES.gold21Buy = gold21.buy * 1.03;
    PRICES.gold21Sell = gold21.sell * 1.03;
    await page.clock.fastForward('24:00:00');
    await expect(async () => {
      await page.clock.fastForward('00:00:05');
      await expect(card.getByText(/Saved since Dec 5, 2026 · 2 days\./)).toBeVisible({ timeout: 500 });
    }).toPass();
    await expect(card.locator('svg.recharts-surface')).toBeVisible();
    await expect(card.getByText('(+3.00%)')).toBeVisible();
    await expect(card.getByText('since Dec 5, 2026', { exact: true })).toBeVisible();
    // Paid $95 a gram: the dashed line is labelled.
    await expect(card.getByText('Your average cost')).toBeVisible();

    // In pounds the move is the same 3%.
    await card.getByRole('radio', { name: 'SYP' }).click();
    await expect(card.getByRole('radio', { name: 'SYP' })).toHaveAttribute('aria-checked', 'true');
    await expect(card.getByText('(+3.00%)')).toBeVisible();

    // Hiding numbers hides what you paid, not the market price.
    await page.getByRole('button', { name: 'Hide numbers' }).click();
    await expect(card.getByText('Your average cost')).toBeHidden();
    await expect(card.getByText('(+3.00%)')).toBeVisible();
  } finally {
    PRICES.gold21Buy = gold21.buy;
    PRICES.gold21Sell = gold21.sell;
  }
});

test('performance chart: a narrow range still gives every tick its own label', async ({ page }) => {
  const btc = PRICES.btc;
  try {
    await page.clock.install({ time: new Date('2026-12-01T09:00:00+03:00') });
    await openApp(page);
    await page.getByRole('button', { name: 'Add asset' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /^Crypto/ }).click();
    await dialog.getByRole('button', { name: 'Add asset', exact: true }).click();
    const buy = page.getByRole('dialog', { name: /Add buy/ });
    await buy.getByLabel(/^Amount/).fill('2');
    await buy.getByLabel(/^Price per/).fill('50000');
    await buy.getByRole('button', { name: 'Save' }).click();
    await expect(buy).toBeHidden();
    await page.clock.fastForward('00:00:05'); // the first day's value is saved
    await page.clock.fastForward('00:00:01');
    // Three more days with 2 BTC worth $120,600, $120,300 and $120,900: a +0.75% range.
    for (const p of [60_300, 60_150, 60_450]) {
      PRICES.btc = p;
      await page.clock.fastForward('24:00:00');
      for (let k = 0; k < 3; k++) await page.clock.fastForward('00:00:05');
    }
    await page.goto('/#/');
    const perf = page.locator('section', { has: page.getByRole('heading', { name: 'Performance' }) });
    await expect(perf.locator('svg.recharts-surface')).toBeVisible();
    const ticks = await perf.locator('.recharts-yAxis-tick-labels text').allTextContents();
    expect(ticks.length).toBeGreaterThan(1);
    // It used to read "120K, 120K, 121K, 121K, 121K".
    expect(new Set(ticks).size, `Y axis: ${ticks.join(' | ')}`).toBe(ticks.length);
  } finally {
    PRICES.btc = btc;
  }
});

test('price history: a day a price could not update is left out, not copied from the day before', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-05T09:00:00+03:00') });
  await openApp(page);
  await page.getByRole('button', { name: 'Add asset' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Gold/ }).click();
  await dialog.getByRole('button', { name: 'Add asset' }).click();
  const buy = page.getByRole('dialog', { name: /Add buy/ });
  await buy.getByLabel('Amount (g)').fill('10');
  await buy.getByLabel('Price per g').fill('95');
  await buy.getByRole('button', { name: 'Save' }).click();
  await expect(buy).toBeHidden();
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Price history' }) });
  await page.clock.fastForward('00:00:05');
  await expect(card.getByText(/^First price saved on Dec 5, 2026/)).toBeVisible();
  await page.clock.fastForward('00:00:01'); // the browser demo writes its data 300 ms after a change

  // Next morning the app starts again. World prices update, but the Syrian market (where this gold's
  // price comes from) is down: the other updates must not save yesterday's gold price as today's.
  await page.route('**/__proxy?**', (route) =>
    new URL(route.request().url()).searchParams.get('url')?.includes('sp-today.com')
      ? route.fulfill({ status: 503, contentType: 'text/plain', body: 'down for the test' })
      : route.fallback(),
  );
  await page.clock.fastForward('24:00:00');
  await page.reload();
  await waitForAppStart(page);
  await expect(card.getByText(/^First price saved on Dec 5, 2026/)).toBeVisible();
  await expect(page.locator('aside').getByText('$3,600.00')).toBeVisible(); // world gold price came in
  for (let i = 0; i < 3; i++) await page.clock.fastForward('00:00:05');
  await expect(page.evaluate(() => new Date().getDate())).resolves.toBe(6);
  await expect(card.getByText(/Saved since Dec 5, 2026 · 1 day\./)).toBeVisible();
  await expect(card.locator('svg.recharts-surface')).toHaveCount(0);
});
