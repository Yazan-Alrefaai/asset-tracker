/**
 * Your data in the browser demo: a JSON backup goes out and comes back after a preview, and what is saved
 * stays saved through a reload, or the app says it is not.
 */
import { expect, openApp, saveNow, test, waitForAppStart } from './fixtures';

async function addFlow(page: import('@playwright/test').Page, kind: 'income' | 'expense', amount: string, note: string) {
  await page.getByRole('button', { name: kind === 'income' ? 'Add income' : 'Add expense' }).first().click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Amount').fill(amount);
  await form.getByLabel('Note').fill(note);
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();
}

/**
 * Saves at once what the app wrote while opening. The demo saves 300 ms after the last change, so right
 * after openApp the first prices are often still waiting to be saved. This waits until every group of
 * prices is in (the sidebar no longer says "Updating prices…"), then saves the way a hidden page does.
 */
async function saveStartNow(page: import('@playwright/test').Page) {
  await expect(page.getByTitle('Refresh prices')).toContainText('Updated');
  await saveNow(page);
}

test('backup: export, change the data, then import it with a preview and everything is back', async ({ page }) => {
  await openApp(page, '#/cashflow');
  await addFlow(page, 'expense', '12.5', 'Bread');

  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export backup (.json)' }).click();
  const file = await (await downloading).path();

  // Change the data: Bread is deleted, two other entries are added.
  await page.getByRole('link', { name: 'Income & expenses', exact: true }).click();
  await page.getByRole('row', { name: /Bread/ }).getByRole('button', { name: 'Delete' }).click();
  await addFlow(page, 'income', '900', 'Salary');
  await addFlow(page, 'expense', '3', 'Tea');

  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  const choosing = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import backup (.json)' }).click();
  await (await choosing).setFiles(file);

  // The preview: the file's date and format, and what it holds next to what the app has now.
  const preview = page.getByRole('dialog', { name: 'Import backup (.json)' });
  const today = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'Asia/Damascus' }).format(new Date());
  // Then the time: Chromium (like Node) joins it with ", ", WebKit on the Mac with " at ".
  await expect(preview.getByText(new RegExp(`^${today}(,| at) \\d`))).toBeVisible();
  await expect(preview.getByText('Backup format')).toBeVisible();
  const counts = (label: string) => preview.getByRole('rowheader', { name: label }).locator('xpath=..').getByRole('cell');
  await expect(counts('Income & expense entries')).toHaveText(['1', '2']);
  await expect(counts('Portfolios')).toHaveText(['2', '2']);
  await expect(preview.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await preview.getByRole('button', { name: 'Replace all data' }).click();
  await expect(preview).toBeHidden();
  await expect(page.getByText('Backup imported')).toBeVisible();

  await page.getByRole('link', { name: 'Income & expenses', exact: true }).click();
  await expect(page.getByRole('cell', { name: 'Bread' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Salary' })).toBeHidden();
  await expect(page.getByRole('cell', { name: 'Tea' })).toBeHidden();

  // Saved in the browser too, not only on screen.
  await page.reload();
  await waitForAppStart(page);
  await expect(page.getByRole('cell', { name: 'Bread' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Tea' })).toBeHidden();
});

test('backup: a file from a newer version of the app is refused with a clear message', async ({ page }) => {
  await openApp(page, '#/settings');
  const choosing = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import backup (.json)' }).click();
  const newer = JSON.stringify({ app: 'asset-tracker', format: 99, exportedAt: '2027-03-01T10:00:00Z', data: {} });
  await (await choosing).setFiles({ name: 'asset-tracker-backup.json', mimeType: 'application/json', buffer: Buffer.from(newer) });
  await expect(page.getByText('This backup is from a newer version of the app, so it can’t be imported here. Update Asset Tracker, then try again.')).toBeVisible();
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('browser demo: an expense saved right before a reload is still there', async ({ page }) => {
  await openApp(page, '#/cashflow');
  await addFlow(page, 'expense', '70', 'خبز');
  await page.reload(); // at once, well within the moment the app waits before saving
  await waitForAppStart(page);
  await expect(page.getByRole('cell', { name: 'خبز' })).toBeVisible();
});

test('browser demo: says when this browser cannot save, and stops once it can', async ({ page }) => {
  await openApp(page, '#/cashflow');
  await expect(page.getByText('Your changes are not being saved')).toBeHidden();
  await saveStartNow(page);

  // The browser's storage is full.
  const failedAtOnce = await page.evaluate(() => {
    const real = Storage.prototype.setItem;
    (window as unknown as { storageBack: () => void }).storageBack = () => {
      Storage.prototype.setItem = real;
    };
    let failed = 0;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === 'asset-tracker:browser-db') {
        failed++;
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      }
      real.call(this, key, value);
    };
    // A save still waiting from the start would be tried now, and fail.
    window.dispatchEvent(new Event('pagehide'));
    return failed;
  });
  // So the first save to fail is Coffee's. A leftover one would put the banner up at any moment, pushing
  // the page down under the test's next click.
  expect(failedAtOnce, 'nothing from the start was still waiting to be saved').toBe(0);
  await addFlow(page, 'expense', '5', 'Coffee');
  const notice = page.getByText('Your changes are not being saved');
  await expect(notice).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open Settings' })).toHaveAttribute('href', '#/settings');
  // Still there on other pages, until a save works.
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
  await expect(notice).toBeVisible();

  await page.evaluate(() => (window as unknown as { storageBack: () => void }).storageBack());
  await page.getByRole('link', { name: 'Income & expenses', exact: true }).click();
  await addFlow(page, 'expense', '2', 'Water');
  await expect(notice).toBeHidden();
  await page.reload();
  await waitForAppStart(page);
  await expect(page.getByRole('cell', { name: 'Coffee' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Water' })).toBeVisible();
});
