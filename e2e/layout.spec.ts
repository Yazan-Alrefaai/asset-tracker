/**
 * Layout: amounts are never cut off. The tiles at the top of the dashboard and the asset page show the whole
 * profit or loss (sign, currency and percentage) at the smallest window (980x640, tauri.conf.json) and the
 * default one (1280x840), in English and Arabic, where an overflow runs under the neighbouring tile. In the
 * tables, a profit or loss that wraps stays at the end edge of its column, like the rows that fit.
 */
import type { Locator, Page } from '@playwright/test';
import { expect, openApp, showPage, test } from './fixtures';

/** Px of the tile's content the user cannot see: drawn past the tile's edges, or cut off inside a clipping box. */
function hiddenPx(tile: Locator): Promise<number> {
  return tile.evaluate(async (el) => {
    await document.fonts.ready;
    const box = el.getBoundingClientRect();
    let worst = 0;
    for (const e of [el, ...Array.from(el.querySelectorAll('*'))]) {
      const r = e.getBoundingClientRect();
      if (r.width) worst = Math.max(worst, box.left - r.left, r.right - box.right);
      if (e instanceof HTMLElement && getComputedStyle(e).overflowX !== 'visible') worst = Math.max(worst, e.scrollWidth - e.clientWidth);
    }
    return Math.round(worst);
  });
}

/** Checks every tile on the page (the cards in the top row): none hides any of its content. */
async function expectTilesFit(page: Page, where: string): Promise<void> {
  const tiles = page.locator('main div.rounded-xl');
  await expect(tiles.first()).toBeVisible();
  for (const tile of await tiles.all()) {
    const label = await tile.locator('p').first().innerText();
    expect(await hiddenPx(tile), `"${label}" tile, ${where}`).toBeLessThanOrEqual(1);
  }
}

const TEXT = {
  en: { add: 'Add asset', create: 'Add asset', gold: /^Gold/, amount: /^Amount/, price: /^Price per/, save: 'Save', buy: /Add buy/, pounds: 'SYP', pnl: 'Profit / loss' },
  ar: { add: 'إضافة أصل', create: 'إضافة الأصل', gold: /^الذهب/, amount: /^الكمية/, price: /^سعر الوحدة/, save: 'حفظ', buy: /إضافة شراء/, pounds: 'ليرة سورية', pnl: 'الربح / الخسارة' },
};

/** Opens the app in the language and main currency asked for, then buys gold (the price is in the main currency). */
async function buyGold(page: Page, lang: 'en' | 'ar', grams: string, price: string, main: 'USD' | 'SYP' = 'USD'): Promise<void> {
  const T = TEXT[lang];
  await openApp(page, '#/settings');
  if (lang === 'ar') {
    await page.getByRole('radio', { name: 'العربية' }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  }
  if (main === 'SYP') await page.getByRole('radio', { name: T.pounds }).click();
  await page.goto('/#/');
  await page.getByRole('button', { name: T.add }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: T.gold }).click();
  await dialog.getByRole('button', { name: T.create, exact: true }).click();
  const buy = page.getByRole('dialog', { name: T.buy });
  await buy.getByLabel(T.amount).fill(grams);
  await buy.getByLabel(T.price).fill(price);
  await buy.getByRole('button', { name: T.save }).click();
  await expect(buy).toBeHidden();
}

const pnlTile = (page: Page, lang: 'en' | 'ar') => page.locator('main div.rounded-xl', { has: page.getByText(TEXT[lang].pnl, { exact: true }) }).first();

const WINDOWS = [
  [980, 640], // the smallest the window can be
  [1280, 840], // the size it opens at
] as const;

for (const lang of ['en', 'ar'] as const) {
  test(`the profit or loss fits its tile at the smallest and the default window (${lang})`, async ({ page }) => {
    // 100 g bought at $80/g is worth $10,130.29 at the fixed prices: +$2,130.29 (+26.6%).
    await buyGold(page, lang, '100', '80');
    for (const [width, height] of WINDOWS) {
      await page.setViewportSize({ width, height });
      for (const hash of ['#/', '#/asset/1']) {
        await page.goto(`/${hash}`);
        await expect(pnlTile(page, lang)).toContainText('+$2,130.29');
        await expectTilesFit(page, `${hash} at ${width}x${height} (${lang})`);
      }
    }
  });
}

test('a large profit in Syrian pounds fits its tile too (ar)', async ({ page }) => {
  // Long amounts: 10,000 g bought at 12,000 ل.س/g, with pounds as the main currency, in Arabic: +35,500,000 ل.س (+29.6%).
  await buyGold(page, 'ar', '10000', '12000', 'SYP');
  for (const [width, height] of WINDOWS) {
    await page.setViewportSize({ width, height });
    for (const hash of ['#/', '#/asset/1']) {
      await page.goto(`/${hash}`);
      await expect(pnlTile(page, 'ar')).toContainText('+35,500,000');
      await expectTilesFit(page, `${hash} at ${width}x${height} (ar, pounds)`);
    }
  }
});

type PnlLine = { text: string; endGap: number };

/**
 * Each line of the profit or loss in a table cell (the arrow and amount, then the percentage when it wraps), with
 * how many px it ends short of the cell's content end edge: the right in English, the left in Arabic.
 */
function pnlLines(td: Locator): Promise<PnlLine[]> {
  return td.evaluate(async (el) => {
    await document.fonts.ready;
    const cs = getComputedStyle(el);
    const b = el.getBoundingClientRect();
    const left = b.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
    const right = b.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight);
    const row = el.firstElementChild!.firstElementChild!; // the Pnl's amount row
    const lines: { text: string; top: number; bottom: number; l: number; r: number }[] = [];
    for (const piece of Array.from(row.children)) {
      const box = piece.getBoundingClientRect();
      const text = (piece as HTMLElement).innerText.trim();
      const line = lines.find((x) => box.top < x.bottom - 1 && box.bottom > x.top + 1);
      if (line) {
        line.text += ` ${text}`;
        line.l = Math.min(line.l, box.left);
        line.r = Math.max(line.r, box.right);
      } else lines.push({ text, top: box.top, bottom: box.bottom, l: box.left, r: box.right });
    }
    return lines.map((x) => ({ text: x.text, endGap: Math.round(cs.direction === 'rtl' ? x.l - left : right - x.r) }));
  });
}

/** Checks the profit or loss of every row: each of its lines ends at the cell's end edge. Returns whether one wrapped. */
async function expectPnlAtEnd(cells: Locator[], where: string): Promise<boolean> {
  let wrapped = false;
  for (const td of cells) {
    const lines = await pnlLines(td);
    if (lines.length > 1) wrapped = true;
    for (const line of lines) expect(Math.abs(line.endGap), `"${line.text}" ends ${line.endGap}px short of the end edge, ${where}`).toBeLessThanOrEqual(1);
  }
  return wrapped;
}

/** Adds a gold asset from the dashboard with its first buy (prices in the main currency); ends on its page. */
async function addGold(page: Page, name: string, grams: string, price: string, note = ''): Promise<void> {
  await showPage(page, '#/');
  await page.getByRole('button', { name: 'Add asset' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Gold/ }).click();
  await dialog.getByLabel('Name', { exact: true }).fill(name);
  await dialog.getByRole('button', { name: 'Add asset', exact: true }).click();
  await addBuy(page, grams, price, note);
}

async function addBuy(page: Page, grams: string, price: string, note = ''): Promise<void> {
  const form = page.getByRole('dialog', { name: /Add buy/ });
  await form.getByLabel(/^Amount/).fill(grams);
  await form.getByLabel(/^Price per/).fill(price);
  if (note) await form.getByLabel(/^Notes/).fill(note);
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();
}

for (const lang of ['en', 'ar'] as const) {
  test(`a profit or loss that wraps in a table column stays at the end edge (${lang})`, async ({ page }) => {
    await openApp(page);
    // A long profit (10,000 g at $80/g, then 1 g at $101: about +$213,029.62, +26.6%) beside a short one (1 g at $101).
    await addGold(page, 'Gold bars', '10000', '80');
    await page.getByRole('button', { name: 'Add buy' }).first().click();
    await addBuy(page, '1', '101');
    await addGold(page, 'Ring', '1', '101');
    if (lang === 'ar') {
      await showPage(page, '#/settings');
      await page.getByRole('radio', { name: 'العربية' }).click();
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    }
    await page.setViewportSize({ width: 980, height: 640 });
    await showPage(page, '#/');
    const rows = page.locator('main table tbody tr');
    await expect(rows).toHaveCount(2);
    await expect(rows.first().locator('td').last()).toContainText('213,029');
    const cells = await Promise.all((await rows.all()).map((tr) => tr.locator('td').last()));
    expect(await expectPnlAtEnd(cells, `the holdings at 980x640 (${lang})`), 'the long profit wraps at this width').toBe(true);
  });
}

test('a profit or loss that wraps in the buys and sells table stays at the end edge', async ({ page }) => {
  // Pounds as the main currency, and a note on the buy, which widens the date column: at the default window
  // "+SYP 50.00 (+0.32%)" (1 g bought at 15,500, worth 15,550) has to wrap in its column.
  await openApp(page, '#/settings');
  await page.getByRole('radio', { name: 'SYP' }).click();
  await addGold(page, 'Gold 21K', '1', '15500', 'Ring from the jeweller in the old souk, paid in cash');
  await page.getByRole('button', { name: 'Add buy' }).first().click();
  await addBuy(page, '2', '15000');
  const rows = page.locator('main table tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.last().locator('td').nth(7)).toContainText('+SYP 50.00');
  const cells = await Promise.all((await rows.all()).map((tr) => tr.locator('td').nth(7)));
  expect(await expectPnlAtEnd(cells, 'the buys and sells at 1280x840'), 'the profit wraps at this width').toBe(true);
});

/** Px the centre of each control sits below the centre of the number box beside it (0 = level). */
async function drops(input: Locator, beside: Locator[]): Promise<number[]> {
  const mid = async (l: Locator) => {
    const b = await l.boundingBox();
    if (!b) throw new Error('not visible');
    return b.y + b.height / 2;
  };
  const y = await mid(input);
  const out: number[] = [];
  for (const l of beside) out.push(Math.round((await mid(l)) - y));
  return out;
}

// A number typed with Arabic digits or separators is read back under its box ("Read as 100"), and an error
// shows there too. The controls beside the box must stay level with it, not drop by that line's height.
test('the budget limit keeps the currency switch level with it while it reads back a number or shows an error', async ({ page }) => {
  await openApp(page, '#/cashflow');
  await page.getByRole('button', { name: 'Add expense' }).first().click();
  const expense = page.getByRole('dialog', { name: 'Add expense' });
  await expense.getByLabel('Amount', { exact: true }).fill('70');
  await expense.getByRole('button', { name: 'Save' }).click();
  await expect(expense).toBeHidden();
  await page.getByRole('button', { name: 'Set monthly budget' }).click();
  const dialog = page.getByRole('dialog', { name: 'Set monthly budget' });
  const limit = dialog.getByLabel('Spending limit per month');
  const currency = dialog.getByRole('radiogroup', { name: 'Currency' });

  await limit.fill('100');
  expect(await drops(limit, [currency])).toEqual([0]);
  await limit.fill('١٠٠');
  await expect(dialog.getByText('Read as 100', { exact: true })).toBeVisible();
  expect(await drops(limit, [currency]), 'after typing ١٠٠').toEqual([0]);
  await limit.fill('1,500');
  await expect(dialog.getByText('Read as 1500', { exact: true })).toBeVisible();
  expect(await drops(limit, [currency]), 'after typing 1,500').toEqual([0]);
  await limit.fill('');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText('Required', { exact: true })).toBeVisible();
  expect(await drops(limit, [currency]), 'with an error under the box').toEqual([0]);
});

for (const lang of ['en', 'ar'] as const) {
  test(`the emergency fund amount keeps the currency switch level with it while it reads back a number (${lang})`, async ({ page }) => {
    const L =
      lang === 'en'
        ? { title: 'Emergency fund', set: 'Set goal', own: 'My own amount', amount: 'Spending per month', currency: 'Currency', read: /^Read as 500$/ }
        : { title: 'صندوق الطوارئ', set: 'تحديد الهدف', own: 'مبلغ أحدده', amount: 'المصاريف في الشهر', currency: 'العملة', read: /^يُقرأ على أنه\W*500\W*$/ };
    await openApp(page, '#/settings');
    if (lang === 'ar') {
      await page.getByRole('radio', { name: 'العربية' }).click();
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    }
    await showPage(page, '#/cashflow');
    await page.locator('section', { has: page.getByRole('heading', { name: L.title }) }).getByRole('button', { name: L.set }).click();
    const dialog = page.getByRole('dialog', { name: L.title });
    await dialog.getByRole('radio', { name: L.own }).click();
    const amount = dialog.getByLabel(L.amount);
    const currency = dialog.getByRole('radiogroup', { name: L.currency });
    await amount.fill('500');
    expect(await drops(amount, [currency])).toEqual([0]);
    await amount.fill('٥٠٠');
    await expect(dialog.getByText(L.read)).toBeVisible();
    expect(await drops(amount, [currency]), 'after typing ٥٠٠').toEqual([0]);
  });
}

test('your own exchange rate: the sell box stays level with the buy box while it reads back a number or shows an error', async ({ page }) => {
  await openApp(page, '#/prices');
  await page.getByRole('checkbox', { name: 'Use my own rate' }).check();
  const buy = page.getByLabel('Buy rate (they pay you)');
  const sell = page.getByLabel('Sell rate (you pay)');
  await buy.fill('153');
  await sell.fill('153.5');
  expect(await drops(buy, [sell])).toEqual([0]);
  await buy.fill('١٥٣');
  await expect(page.getByText('Read as 153', { exact: true })).toBeVisible();
  expect(await drops(buy, [sell]), 'after typing ١٥٣').toEqual([0]);
  // A sell rate that cannot be read is refused with a message under its box, never saved as the buy rate.
  await sell.fill('153..5');
  await page.getByRole('button', { name: 'Save rate' }).click();
  await expect(page.getByText('Enter a number', { exact: true })).toBeVisible();
  await expect(sell).toBeFocused();
  await expect(page.getByText('Using your own rate')).toBeHidden();
  expect(await drops(buy, [sell]), 'with an error under the sell box').toEqual([0]);
});
