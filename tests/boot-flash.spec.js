// @ts-check
const { test, expect } = require('@playwright/test');
test.use({ serviceWorkers: 'block' });

test('dismissed onboarding stays hidden and guest boot does not hold cloud loading', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    window.__hintFrames = [];
    const record = () => {
      const hint = document.getElementById('onboarding-hint');
      window.__hintFrames.push(!!hint && !hint.hidden && getComputedStyle(hint).display !== 'none');
      if (window.__hintFrames.length < 30) requestAnimationFrame(record);
    };
    requestAnimationFrame(record);
  });
  await page.goto('/#/decks');
  await expect(page.locator('#onboarding-hint')).toBeHidden();
  await expect(page.locator('html')).not.toHaveClass(/cloud-loading/);
  const frames = await page.evaluate(() => window.__hintFrames);
  expect(frames).not.toContain(true);
});
