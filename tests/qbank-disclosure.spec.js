// @ts-check
const { test, expect } = require('@playwright/test');

// Q Bank content is draft/unverified until an expert review is approved.
// The disclosure must be visible before a user imports any Q Bank deck.
test.use({ serviceWorkers: 'block' });

async function dismissOnboarding(page) {
  const dismiss = page.locator('#onboarding-dismiss');
  if (await dismiss.isVisible().catch(() => false)) {
    await dismiss.click();
    await expect(page.locator('#onboarding-hint')).toBeHidden();
  }
}

test('Q Bank shows a persistent not-verified disclosure and stamps', async ({ page }) => {
  await page.route('**/banks/*.csv', (route) => route.fulfill({
    status: 200,
    contentType: 'text/csv',
    body: 'category,question,answer,wrong1,wrong2,wrong3\nTesting,Sample term,Sample definition,Wrong one,Wrong two,Wrong three\n',
  }));

  await page.goto('/');
  await dismissOnboarding(page);
  await page.locator('#qbank-open-btn').click();

  const disclosure = page.locator('.qbank-disclosure');
  await expect(disclosure).toBeVisible();
  await expect(disclosure).toContainText('Not verified');
  await expect(disclosure).toContainText('have not been expert-verified');

  const fileRows = page.locator('.qbank-file');
  await expect(fileRows.first()).toBeVisible();
  await expect(page.locator('.qbank-file .qbank-verification-stamp').first())
    .toHaveText('Not verified');

  await fileRows.first().click();
  await expect(disclosure).toBeVisible();
  await expect(page.locator('.qbank-item .qbank-verification-stamp').first())
    .toHaveText('Not verified');
});
