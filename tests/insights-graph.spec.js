// @ts-check
const { test, expect } = require('@playwright/test');

test('Insights quiz progress graph pages 20 at a time with hover labels', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    localStorage.setItem('vault-recall:viewMode', JSON.stringify('analytics'));
    localStorage.setItem('vault-recall:notes', JSON.stringify({}));
  });
  await page.goto('/');
  await page.evaluate(() => {
    const rows = [];
    for (let i = 25; i >= 1; i--) {
      rows.push({
        test_title: i % 2 ? 'Deck A' : 'Deck B',
        score_pct: String(40 + i),
        taken_at: new Date(Date.UTC(2026, 11, i)).toISOString(),
        ai_feedback: null
      });
    }
    window.cloudSync = {
      isAuthenticated: () => true,
      getTestResults: () => rows
    };
    window.dispatchEvent(new Event('cloud-hydrated'));
  });

  const points = page.locator('.analytics-graph-point');
  await expect(points).toHaveCount(20);
  await points.first().hover();
  await expect(page.locator('.analytics-graph-tooltip')).toHaveText(/Deck [AB] — \d+% ·/);

  await page.getByRole('button', { name: /Older/ }).click();
  await expect(points).toHaveCount(5);
  await expect(page.getByRole('button', { name: /Older/ })).toBeDisabled();

  await page.getByRole('button', { name: /Newer/ }).click();
  await expect(points).toHaveCount(20);

  await page.locator('.analytics-graph-deck').click();
  await page.locator('.analytics-graph-deck-item', { hasText: 'Deck A' }).click();
  await expect(points).toHaveCount(13);
});

test('Insights total tests and average accuracy share one tile', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    localStorage.setItem('vault-recall:viewMode', JSON.stringify('analytics'));
    localStorage.setItem('vault-recall:notes', JSON.stringify({
      '__TEST_RESULTS__':
        'Test: Deck A\nDate: 2026-12-01\nScore: 8/10 (80%)\n---\n' +
        'Test: Deck B\nDate: 2026-12-02\nScore: 6/10 (60%)\n',
    }));
  });
  await page.goto('/');
  const tile = page.locator('.analytics-card-combined');
  await expect(tile).toHaveCount(1);
  await expect(page.locator('.analytics-kpi-grid .analytics-card')).toHaveCount(1);
  await expect(tile).toContainText('2');
  await expect(tile).toContainText('70%');
  await expect(tile).toContainText('Total Tests Taken');
  await expect(tile).toContainText('Average Accuracy');
});

test('Insights graph card is width-capped and centered', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    localStorage.setItem('vault-recall:viewMode', JSON.stringify('analytics'));
    localStorage.setItem('vault-recall:notes', JSON.stringify({'__TEST_RESULTS__':'Test: Deck A\nDate: 2026-12-01\nScore: 8/10 (80%)\n'}));
  });
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/');
  const card = page.locator('.analytics-graph-card');
  await expect(card).toHaveCount(1);
  const box = await card.boundingBox();
  expect(box.width).toBeLessThanOrEqual(900);
  expect(box.x).toBeGreaterThan(0);
});
