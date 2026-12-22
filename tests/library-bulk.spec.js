// @ts-check
const { test, expect } = require('@playwright/test');
// Item 75: the welcome hint swallows the first outside click, so
// seed its dismissal key (same as helpers.bootApp) before load.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try { localStorage.setItem('vault-recall:hintDismissed', 'true'); } catch (e) { /* ignore */ }
  });
});
test('bulk select tools appear', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.libraryOrg && document.querySelector('#library-select-mode'));
  await page.evaluate(() => document.querySelector('#library-select-mode').click());
  await expect(page.locator('#library-bulk-tools')).toBeVisible();
  await expect(page.locator('#library-bulk-move')).toBeVisible();
});
test('folder accordion controls are present', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#library-search')).toBeVisible();
  await expect(page.locator('#library-add-folder-slot button')).toBeVisible();
});
