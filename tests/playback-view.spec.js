// @ts-check
const { test, expect } = require('@playwright/test');

test('playback snapshots Insights and navigation does not replace it', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    localStorage.setItem('vault-recall:viewMode', JSON.stringify('analytics'));
    localStorage.setItem('vault-recall:notes', JSON.stringify({}));
    // Headless WebKit has no SpeechSynthesisUtterance; stub the
    // constructor (only where missing) so speakText can run.
    if (typeof window.SpeechSynthesisUtterance === 'undefined') {
      window.SpeechSynthesisUtterance = class {
        constructor(text) { this.text = text; this.voice = null; this.rate = 1; }
      };
    }
    localStorage.setItem('vault-recall:aiFeedbackHistory', JSON.stringify([{
      title: 'Snapshot Deck', lang: 'en', tip: 'Insights snapshot tip.',
      explanations: [{ q: 'Term', note: 'Insights snapshot explanation.' }],
      judge: { score: 90, verdict: 'supported', rationale: 'Grounded.' }
    }]));
  });
  await page.goto('/#/insights');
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

  // Navigate to Decks the way each layout allows: desktop seg-toggle
  // is hidden on mobile, where the section menu does the same switch.
  const mobileBtn = page.locator('#mobile-nav-btn');
  if (await mobileBtn.isVisible().catch(() => false)) {
    await mobileBtn.click();
    await page.locator('.mobile-nav-item[data-mode="lists"]').click();
  } else {
    await page.locator('.desktop-study-nav .seg-btn[data-mode="lists"]').click();
  }
  const afterNav = await page.evaluate(() => window.__speech__.getActiveTextSnapshot());
  expect(afterNav).toContain('Insights snapshot tip.');

  await page.evaluate(() => window.__speech__.handleStop());
  const afterStop = await page.evaluate(() => window.__speech__.getActiveTextSnapshot());
  expect(afterStop).toBe('');
});
