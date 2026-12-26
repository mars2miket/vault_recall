// @ts-check
const { test, expect } = require('@playwright/test');

test('account indicator shows Guest, then profile initials', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
  });
  await page.goto('/#/decks');
  await expect(page.locator('#account-indicator')).toHaveText('Guest');

  await page.evaluate(() => {
    window.cloudSync = {
      isAuthenticated: () => true,
      getUser: () => ({ email: 'mike@example.com' }),
      getProfile: () => ({ first_name: 'Michael', last_name: 'Tran' }),
      updateStorageBadges: () => {}
    };
    window.dispatchEvent(new Event('cloud-hydrated'));
  });
  await expect(page.locator('#account-indicator')).toHaveText('MT');
});
