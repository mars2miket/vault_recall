// @ts-check
const { test, expect } = require('@playwright/test');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    localStorage.setItem('vault-recall:viewMode', JSON.stringify('lists'));
    localStorage.setItem('vault-recall:activeList', JSON.stringify('Alpha Deck'));
    localStorage.setItem('vault-recall:lists', JSON.stringify({
      'Alpha Deck': 'Dropout\tRandomly zeroes units during training',
      'Beta Deck': 'SQL\tStructured Query Language'
    }));
    localStorage.setItem('vault-recall:rows', JSON.stringify([
      { a: 'Dropout', b: 'Randomly zeroes units during training' }
    ]));
  });
});

test('desktop nav groups study tools and sidebar searches content', async ({ page }) => {
  await page.goto('/');

  await expect(page.locator('.desktop-study-nav')).toContainText('Decks');
  await expect(page.locator('.desktop-study-nav')).toContainText('Insights');
  await expect(page.locator('.desktop-study-nav')).not.toContainText('AI Governance');
  await expect(page.locator('.governance-nav-btn')).toBeVisible();
  await expect(page.locator('#library-sidebar')).toBeVisible();
  await expect(page.locator('.vs-dd')).toBeHidden();

  await page.locator('#library-search').fill('zeroes units');
  await expect(page.locator('#library-list')).toContainText('Alpha Deck');
  await expect(page.locator('#library-list')).toContainText('Randomly zeroes units');
  await expect(page.locator('#library-list')).not.toContainText('Beta Deck');

  await page.locator('#library-search').fill('');
  await page.locator('#library-sort').selectOption('name');
  await expect(page.locator('.library-item-name').first()).toHaveText('Alpha Deck');
  await page.locator('#library-sort-dir').click();
  await expect(page.locator('.library-item-name').first()).toHaveText('Beta Deck');

  const playback = await page.locator('.mobile-playback-bar').boundingBox();
  const sidebar = await page.locator('#library-sidebar').boundingBox();
  expect(playback.x).toBeLessThanOrEqual(sidebar.x + 1);
  expect(playback.width).toBeLessThanOrEqual(sidebar.width + 1);
});
