// @ts-check
const { test, expect } = require('@playwright/test');
const { bootApp } = require('./helpers');
test.use({ serviceWorkers: 'block' });

async function boot(page) {
  // Seeds onboarding dismissal; on mobile also reveals the deck
  // workspace hidden behind the full-screen library.
  await bootApp(page);
}

test('CSV import keeps quoted commas in definitions', async ({ page }) => {
  await boot(page);
  await page.locator('#list-import-input').setInputFiles({
    name: 'terms.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Term,Definition\nAI Governance,"Rules, practices, and controls"\n'),
  });
  await expect(page.locator('.data-cell[data-row="2"][data-col="B"]')).toHaveText('Rules, practices, and controls');
});

test('block paste fills cells and keeps focus in grid', async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
  await boot(page);
  const cell = page.locator('.data-cell[data-row="1"][data-col="A"]');
  await expect(cell).toBeVisible();
  await cell.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  try {
    await cell.click({ timeout: 3000 });
  } catch (e) {
    // Mobile: grid footer/header intercept the tap point;
    // focus + DOM click still puts the caret in the cell.
    await cell.evaluate((el) => { el.focus(); el.click(); });
  }
  await expect(cell).toBeFocused();
  await cell.evaluate((el) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'One\tFirst\nTwo\tSecond');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(page.locator('.data-cell[data-row="2"][data-col="B"]')).toHaveText('Second');
  await expect(page.locator('.data-cell[data-row="2"][data-col="B"]')).toBeFocused();
});

test('theme cycle never enters cybersecurity', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('vault-recall:theme', JSON.stringify('cybersecurity')));
  await boot(page);
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'cybersecurity');
});
