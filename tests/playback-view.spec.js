// @ts-check
const { test, expect } = require('@playwright/test');

test('playback snapshots Insights and navigation does not replace it', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    localStorage.setItem('vault-recall:viewMode', JSON.stringify('analytics'));
    localStorage.setItem('vault-recall:notes', JSON.stringify({}));
    localStorage.setItem('vault-recall:aiFeedbackHistory', JSON.stringify([{
      title: 'Snapshot Deck', lang: 'en', tip: 'Insights snapshot tip.',
      explanations: [{ q: 'Term', note: 'Insights snapshot explanation.' }],
      judge: { score: 90, verdict: 'supported', rationale: 'Grounded.' }
    }]));
  });
  await page.goto('/');
  await page.evaluate(() => {
    window.cloudSync = { isAuthenticated: () => true, getTestResults: () => [] };
    window.dispatchEvent(new Event('cloud-hydrated'));
  });
  await expect(page.locator('#analytics-workspace')).toContainText('Insights snapshot tip.');

  const snapshot = await page.evaluate(() => {
    window.__speech__.synth = { speak() {}, cancel() {}, speaking: false, paused: false };
    window.__speech__.speakText();
    return window.__speech__.getActiveTextSnapshot();
  });
  expect(snapshot).toContain('Insights snapshot tip.');

  await page.locator('.desktop-study-nav .seg-btn[data-mode="lists"]').click();
  const afterNav = await page.evaluate(() => window.__speech__.getActiveTextSnapshot());
  expect(afterNav).toContain('Insights snapshot tip.');

  await page.evaluate(() => window.__speech__.handleStop());
  const afterStop = await page.evaluate(() => window.__speech__.getActiveTextSnapshot());
  expect(afterStop).toBe('');
});
