// @ts-check
const { test, expect } = require('@playwright/test');
test.use({ serviceWorkers: 'block' });

async function boot(page) {
  await page.goto('/');
  const dismiss = page.locator('#onboarding-dismiss');
  if (await dismiss.isVisible().catch(() => false)) await dismiss.click();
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
  await cell.click();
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
