// @ts-check
const { test, expect } = require('@playwright/test');

test('Insights shows signed-in cloud feedback on a device with no local history', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    localStorage.setItem('vault-recall:viewMode', JSON.stringify('analytics'));
    localStorage.setItem('vault-recall:notes', JSON.stringify({}));
    localStorage.setItem('vault-recall:aiFeedbackHistory', JSON.stringify([]));
  });
  await page.goto('/');
  await page.evaluate(() => {
    window.cloudSync = {
      isAuthenticated: () => true,
      getTestResults: () => [{
        test_title: 'Cloud Deck',
        ai_feedback_lang: 'en',
        taken_at: '2026-12-15T00:00:00Z',
        ai_feedback: {
          tip: 'Cloud feedback tip.',
          explanations: [{ q: 'Term', note: 'Cloud explanation.' }],
          judge: { score: 88, verdict: 'supported', rationale: 'Grounded.' }
        }
      }]
    };
    window.dispatchEvent(new Event('cloud-hydrated'));
  });
  await expect(page.locator('#analytics-workspace')).toContainText('Cloud feedback tip.');
  await expect(page.locator('#analytics-workspace')).toContainText('88/100');
});
