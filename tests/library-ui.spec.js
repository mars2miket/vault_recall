// @ts-check
const { test, expect } = require('@playwright/test');
test('folder tools and active title render', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#library-folder-filter')).toBeVisible();
  await expect(page.locator('#library-new-folder')).toBeVisible();
  await expect(page.locator('#active-item-title')).not.toHaveText('');
});
