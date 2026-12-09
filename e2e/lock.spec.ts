/**
 * App lock in the browser demo (its stand-in keeps the PIN hash in this browser's storage; the
 * desktop app keeps it in Rust, with the same rules). Touch ID only exists in the desktop app.
 */
import type { Page } from '@playwright/test';
import { expect, openApp, test, waitForAppStart } from './fixtures';

const PIN = '2580';

async function turnOn(page: Page, pin = PIN): Promise<void> {
  await openApp(page, '#/settings');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'App lock' }) });
  await expect(card.getByText(/^Off:/)).toBeVisible();
  await card.getByRole('button', { name: 'Turn on app lock' }).click();
  const dialog = page.getByRole('dialog', { name: 'Turn on app lock' });
  await dialog.getByLabel('New PIN', { exact: true }).fill(pin);
  await dialog.getByLabel('Repeat the new PIN').fill(pin);
  await dialog.getByRole('button', { name: 'Turn on app lock' }).click();
  await expect(dialog).toBeHidden();
  await expect(card.getByText(/^On:/)).toBeVisible();
}

const lockScreen = (page: Page) => page.getByRole('heading', { name: 'Asset Tracker is locked' });

test('a PIN locks the app on start, wrong tries make you wait, Arabic digits open it', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-07T09:00:00+03:00') });
  await turnOn(page);

  // The two PINs must match, checked before anything is saved (tested on the change form).
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'App lock' }) });
  await card.getByRole('button', { name: 'Change PIN' }).click();
  const change = page.getByRole('dialog', { name: 'Change PIN' });
  await change.getByLabel('Current PIN').fill(PIN);
  await change.getByLabel('New PIN', { exact: true }).fill('1111');
  await change.getByLabel('Repeat the new PIN').fill('2222');
  await change.getByRole('button', { name: 'Change PIN' }).click();
  await expect(change.getByText('The two PINs are not the same.')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.reload();
  await expect(lockScreen(page)).toBeVisible();
  await expect(page.locator('aside')).toHaveCount(0); // nothing of the app behind it
  const pin = page.getByLabel('PIN', { exact: true });
  await expect(pin).toBeFocused();

  for (const left of [4, 3, 2, 1]) {
    await pin.fill('0000');
    await pin.press('Enter');
    await expect(page.getByRole('alert')).toHaveText(new RegExp(`${left} more tr`));
  }
  await pin.fill('0000');
  await pin.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('Too many wrong tries. Try again in 30 s.');
  await expect(pin).toBeDisabled();

  // The wait survives a reload.
  await page.reload();
  await expect(page.getByLabel('PIN', { exact: true })).toBeDisabled();
  await page.clock.fastForward('00:00:31');
  await expect(page.getByLabel('PIN', { exact: true })).toBeEnabled();

  await page.getByLabel('PIN', { exact: true }).fill('٢٥٨٠');
  await page.getByRole('button', { name: 'Unlock' }).click();
  // The start the reload above began went on behind the lock screen, and may not be over yet.
  await waitForAppStart(page);
  await expect(lockScreen(page)).toBeHidden();
});

test('locks by itself after 5 minutes without use, and from the sidebar button', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-07T09:00:00+03:00') });
  await turnOn(page);
  await page.goto('/#/');
  await page.clock.fastForward('00:04:00');
  await expect(lockScreen(page)).toBeHidden();
  await page.clock.fastForward('00:01:15');
  await expect(lockScreen(page)).toBeVisible();

  await page.getByLabel('PIN', { exact: true }).fill(PIN);
  await page.getByLabel('PIN', { exact: true }).press('Enter');
  await expect(lockScreen(page)).toBeHidden();
  await page.getByRole('button', { name: /^Lock \(/ }).click();
  await expect(lockScreen(page)).toBeVisible();
});

test('turning the lock off needs the current PIN', async ({ page }) => {
  await turnOn(page);
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'App lock' }) });
  await card.getByRole('button', { name: 'Turn off' }).click();
  const dialog = page.getByRole('dialog', { name: 'Turn off' });
  await dialog.getByLabel('Current PIN').fill('9999');
  await dialog.getByRole('button', { name: 'Turn off' }).click();
  await expect(dialog.getByText('Wrong PIN. 4 more tries before a short wait.')).toBeVisible();
  await dialog.getByLabel('Current PIN').fill(PIN);
  await dialog.getByRole('button', { name: 'Turn off' }).click();
  await expect(dialog).toBeHidden();
  await expect(card.getByText(/^Off:/)).toBeVisible();
  await page.reload();
  await waitForAppStart(page);
});
