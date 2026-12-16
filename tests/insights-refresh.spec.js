// @ts-check
const { test, expect } = require('@playwright/test');

test('Insights renders after refresh and shows the Groq judge', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    localStorage.setItem('vault-recall:viewMode', JSON.stringify('analytics'));
    localStorage.setItem('vault-recall:notes', JSON.stringify({}));
    localStorage.setItem('vault-recall:aiFeedbackHistory', JSON.stringify([{
      title: 'Deep Learning #2 (5)',
      lang: 'en',
      tip: 'Match definitions carefully.',
      explanations: [{ q: 'Dropout', note: 'Dropout randomly zeroes units.' }],
      judge: {
        provider: 'Groq',
        model: 'openai/gpt-oss-20b',
        score: 90,
        verdict: 'supported',
        rationale: 'The feedback is grounded in the missed cards.',
        flags: []
      }
    }]));
  });

  await page.goto('/');
  await page.evaluate(() => {
    window.cloudSync = { isAuthenticated: () => true, getTestResults: () => [] };
    window.dispatchEvent(new Event('cloud-hydrated'));
  });

  await expect(page.locator('#analytics-workspace')).toContainText('Insights');
  await expect(page.locator('#analytics-workspace')).toContainText('No quiz results yet.');
  await expect(page.locator('#analytics-workspace')).toContainText('Groq judge: 90/100 (supported)');
  await expect(page.locator('#analytics-workspace')).not.toContainText('complete term/definition row');
});
