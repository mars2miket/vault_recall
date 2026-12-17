// @ts-check
const { test, expect } = require('@playwright/test');
test('folder tools and active title render', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#library-search')).toBeVisible();
  await expect(page.locator('#library-add-folder-slot button')).toBeVisible();
  await expect(page.locator('#active-item-title')).not.toHaveText('');
});
