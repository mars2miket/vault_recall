// @ts-check
const { test, expect } = require('@playwright/test');

// Modal instead of generic popup, lengthened deck grid, and FinOps
// metrics on the AI Governance Usage tile. Guest, no Supabase calls:
// aggregates come from the localStorage cache the page already reads.
test.use({ serviceWorkers: 'block' });

async function boot(page, path = '/') {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    localStorage.setItem('vault-recall:lists',
      JSON.stringify({ 'Alpha Deck': 'One\t1\nTwo\t2' }));
    localStorage.setItem('vault-recall:notes', JSON.stringify({}));
  });
  await page.goto(path);
  await expect(page.locator('#settings-toggle')).toBeVisible();
  const dismiss = page.locator('#onboarding-dismiss');
  if (await dismiss.isVisible().catch(() => false)) await dismiss.click();
}

test('delete while signed out shows a modal, not a generic popup', async ({ page }) => {
  let dialogs = 0;
  page.on('dialog', (dialog) => { dialogs += 1; dialog.accept(); });
  await boot(page);
  await page.locator('#settings-toggle').click();
  await expect(page.locator('#delete-my-data')).toBeVisible();
  await page.locator('#delete-my-data').click();
  await expect(page.locator('#confirm-modal')).toHaveClass(/visible/);
  await expect(page.locator('#confirm-modal-message'))
    .toContainText('Sign in first to delete account data.');
  // Notice modal: OK only, no Cancel.
  await expect(page.locator('#confirm-modal-cancel')).toBeHidden();
  await expect(page.locator('#confirm-modal-ok')).toHaveText('OK');
  await page.locator('#confirm-modal-ok').click();
  await expect(page.locator('#confirm-modal')).not.toHaveClass(/visible/);
  expect(dialogs).toBe(0);
});

test('deck grid lengthens so Cards and Start Quiz sit near the bottom', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await boot(page);
  const grid = page.locator('#spreadsheet-container');
  const footer = page.locator('.grid-footer');
  await expect(grid).toBeVisible();
  await expect(footer).toBeVisible();
  const boxes = await page.evaluate(() => {
    const r = (sel) => {
      const b = document.querySelector(sel).getBoundingClientRect();
      return { top: b.top, bottom: b.bottom, height: b.height };
    };
    return {
      grid: r('#spreadsheet-container'),
      footer: r('.grid-footer'),
      workspace: r('#grid-workspace'),
    };
  });
  // Footer hugs the grid, and the pair fills the workspace height
  // instead of stopping partway with dead space underneath.
  expect(boxes.footer.top - boxes.grid.bottom).toBeLessThan(24);
  expect(boxes.workspace.bottom - boxes.footer.bottom).toBeLessThan(24);
  expect(boxes.grid.height).toBeGreaterThan(300);
});

test('Usage tile shows FinOps budget status per provider', async ({ page }) => {
  // Keep the seeded aggregates: live cached aggregates would
  // overwrite them and re-render the card closed mid-test.
  await page.route('**/rest/v1/rpc/**', (route) => route.abort());
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:govAggregates', JSON.stringify({
      providers: {
        gemini: { calls: 3, totalTokens: 900000, avgLatencyMs: 800 },
        groq: { calls: 2, totalTokens: 1000, avgLatencyMs: 600 },
        cloudflare: { calls: 2, totalTokens: 1000000, avgLatencyMs: 900 },
      },
      finops: {
        gemini: { monthTokens: 850000, budgetTokens: 1000000, pct: 85, status: 'alert' },
        groq: { monthTokens: 1000, budgetTokens: 1000000, pct: 0.1, status: 'ok' },
        cloudflare: { monthTokens: 1000000, budgetTokens: 1000000, pct: 100, status: 'blocked' },
      },
    }));
  });
  await boot(page, '/#/ai-governance');
  const usage = page.locator('#governance-workspace .gov-card').nth(6);
  await expect(usage).toContainText('Usage');
  // Cloudflare calls now logged, so no "no calls logged yet" line.
  await expect(usage.locator('.gov-card-head'))
    .toContainText('Cloudflare: 2 calls');
  await usage.locator('.gov-card-head').click();
  const body = usage.locator('.gov-card-body');
  await expect(body).toBeVisible();
  await expect(body).toContainText('Gemini budget: 850,000 of 1,000,000');
  await expect(body).toContainText('alert: over 80%');
  await expect(body).toContainText('Groq budget: 1,000 of 1,000,000');
  await expect(body).toContainText('within budget');
  await expect(body).toContainText('Cloudflare budget: 1,000,000 of 1,000,000');
  await expect(body).toContainText('blocked at 100%');
  await expect(body).toContainText('alert at 80%');
});
