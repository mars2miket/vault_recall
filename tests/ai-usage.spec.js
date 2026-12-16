// @ts-check
const { test, expect } = require('@playwright/test');

test('Insights shows Gemini and Groq token usage', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    localStorage.setItem('vault-recall:viewMode', JSON.stringify('analytics'));
    localStorage.setItem('vault-recall:notes', JSON.stringify({}));
    localStorage.setItem('vault-recall:aiFeedbackHistory', JSON.stringify([{
      title: 'Usage Deck', lang: 'en', tip: 'Tip.', explanations: [],
      usage: {
        gemini: { totalTokens: 321, latencyMs: 900 },
        groq: { totalTokens: 210, latencyMs: 450 }
      }
    }]));
  });
  await page.goto('/');
  await page.evaluate(() => {
    window.cloudSync = { isAuthenticated: () => true, getTestResults: () => [] };
    window.dispatchEvent(new Event('cloud-hydrated'));
  });
  await expect(page.locator('#analytics-workspace')).toContainText('Gemini usage');
  await expect(page.locator('#analytics-workspace')).toContainText('Groq usage');
  await expect(page.locator('#analytics-workspace')).toContainText('321 tokens');
  await expect(page.locator('#analytics-workspace')).toContainText('210 tokens');
});


test('signed-out Insights hides leftover local AI feedback', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    localStorage.setItem('vault-recall:viewMode', JSON.stringify('analytics'));
    localStorage.setItem('vault-recall:notes', JSON.stringify({}));
    localStorage.setItem('vault-recall:aiFeedbackHistory', JSON.stringify([{
      title: 'Private Deck', lang: 'en', tip: 'Private feedback.', explanations: []
    }]));
  });
  await page.goto('/');
  await expect(page.locator('#analytics-workspace')).not.toContainText('Private feedback.');
});
