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
  await expect(page.locator('#library-new-action')).toBeVisible();
  await page.locator('#library-new-action').click();
  await expect(page.locator('#library-new-menu [data-library-new-action="folder"]')).toBeVisible();
});
test('library organization model stores folders and item metadata', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(() => {
    const folder = window.libraryOrg.createFolder('note', 'Job Search');
    window.libraryOrg.setItem('note', 'Applied jobs', { folder_id: folder.id, tags: ['applications'], is_favorite: true });
    return window.libraryOrg.getItem('note', 'Applied jobs');
  });
  expect(result.tags).toEqual(['applications']);
  expect(result.is_favorite).toBe(true);
  expect(result.folder_id).toBeTruthy();
});
test('folder tools and active title render', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#library-search')).toBeVisible();
  await expect(page.locator('#library-new-action')).toBeVisible();
  await page.locator('#library-new-action').click();
  await expect(page.locator('#library-new-menu [data-library-new-action="folder"]')).toBeVisible();
  await expect(page.locator('#active-item-title')).not.toHaveText('');
});
