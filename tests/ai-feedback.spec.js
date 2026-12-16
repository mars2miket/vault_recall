// @ts-check
const { test, expect } = require('@playwright/test');

test.describe('Vault Recall — Core Quiz & AI Feedback Readiness', () => {

  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    // Dismiss first-visit onboarding if present; it overlays the app.
    const dismissOnboarding = page.locator('#onboarding-dismiss');
    if (await dismissOnboarding.isVisible().catch(() => false)) {
      await dismissOnboarding.click();
      await expect(page.locator('#onboarding-hint')).toBeHidden();
    }
  });

  test('Test 1: Pre-loaded sample deck loads, completes quiz offline, and renders score card', async ({ page, context }) => {
    // 1. Verify Start Test button is enabled from pre-loaded sample deck
    const startBtn = page.locator('#start-test-btn');
    await expect(startBtn).toBeEnabled();

    // 2. Switch browser offline to verify PWA local-first quiz flow
    await context.setOffline(true);

    // 3. Start the exam
    await startBtn.click();
    const viewer = page.locator('#recall-viewer');
    await expect(viewer).toHaveClass(/exam-active/);

    // 4. Step through all questions in the sample deck
    const completeCard = page.locator('.exam-complete-card');
    let safetyCounter = 0;

    while (!(await completeCard.isVisible()) && safetyCounter < 50) {
      safetyCounter++;
      // Pick the first available multiple-choice option
      const firstOption = page.locator('.exam-body .answer-btn').first();
      await expect(firstOption).toBeVisible();
      await firstOption.click();

      // Click Next
      const nextBtn = page.locator('#exam-next-btn');
      await expect(nextBtn).toBeEnabled();
      await nextBtn.click();
    }

    // 5. Verify completion card and score summary render cleanly
    await expect(completeCard).toBeVisible();
    await expect(page.locator('.ring-sub')).toContainText('/');

    // 6. Verify test results were persisted to localStorage
    const savedNote = await page.evaluate(() => {
      const raw = localStorage.getItem('vault-recall:notes');
      return raw ? JSON.parse(raw)['__TEST_RESULTS__'] : '';
    });
    expect(savedNote).toContain('---');

    await context.setOffline(false);
  });

  test('Test 2 (Contract): Mocked AI Edge Function returns structured review without console errors', async ({ page }) => {
    const consoleErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    // Intercept Supabase Edge Function call
    await page.route('**/functions/v1/analyze-test', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          available: true,
          tip: 'Focus on distinguishing core model architectures from training techniques.',
          explanations: [
            { q: 'Sample Term', note: 'You selected the deployment method instead of the underlying algorithm.' }
          ],
          judge: {
            provider: 'Groq',
            model: 'openai/gpt-oss-20b',
            score: 88,
            verdict: 'supported',
            rationale: 'Feedback matches the correct answer.',
            flags: []
          }
        })
      });
    });

    // Complete a quick quiz using Skip so missedItems is non-empty
    await page.locator('#start-test-btn').click();
    const completeCard = page.locator('.exam-complete-card');
    let safetyCounter = 0;

    while (!(await completeCard.isVisible()) && safetyCounter < 50) {
      safetyCounter++;
      const skipBtn = page.locator('#exam-skip-btn');
      if (await skipBtn.isVisible() && await skipBtn.isEnabled()) {
        await skipBtn.click();
      } else {
        break;
      }
    }

    await expect(completeCard).toBeVisible();
    expect(consoleErrors).toEqual([]);
  });

  test('Test 3 (Resilience): HTTP 429 rate-limit from Edge Function degrades gracefully', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // Simulate Gemini / Edge Function 429 Too Many Requests
    await page.route('**/functions/v1/analyze-test', async (route) => {
      await route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'rate_limited' })
      });
    });

    await page.locator('#start-test-btn').click();
    const completeCard = page.locator('.exam-complete-card');
    let safetyCounter = 0;

    while (!(await completeCard.isVisible()) && safetyCounter < 50) {
      safetyCounter++;
      await page.locator('#exam-skip-btn').click();
    }

    // Score card and Back button must remain functional with zero uncaught exceptions
    await expect(completeCard).toBeVisible();
    await expect(page.locator('.result-actions .answer-btn').last()).toBeEnabled();
    expect(pageErrors).toEqual([]);
  });

});
