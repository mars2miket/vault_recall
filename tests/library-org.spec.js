// @ts-check
const { test, expect } = require('@playwright/test');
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
