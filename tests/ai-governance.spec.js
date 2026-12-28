// @ts-check
const { test, expect } = require('@playwright/test');

// AI Governance round: public page, mobile link row and shield, menu
// exclusivity. Runs as a guest — the governance page must work signed-out
// and must not call Supabase.

async function dismissOnboarding(page) {
  const dismiss = page.locator('#onboarding-dismiss');
  if (await dismiss.isVisible().catch(() => false)) {
    await dismiss.click();
    await expect(page.locator('#onboarding-hint')).toBeHidden();
  }
}

async function boot(page, path = '/#/decks') {
  await page.goto(path);
  await expect(page.locator('#settings-toggle')).toBeVisible();
  await dismissOnboarding(page);
}

async function revealWorkspace(page) {
  await dismissOnboarding(page);
  const item = page.locator('.library-item-main').first();
  if (await item.isVisible().catch(() => false)) await item.click();
}

async function openSection(page, mode) {
  // Mobile: student links sit in the row, governance behind the
  // shield. Desktop tabs are hidden on mobile, so never fall
  // through to a .seg-btn click there.
  if (await page.locator('#mobile-nav').isVisible().catch(() => false)) {
    if (mode === 'governance' || mode === 'audit' || mode === 'review') {
      await page.locator('#mobile-nav-shield').click();
      await expect(page.locator('#mobile-nav-menu')).toBeVisible();
    }
    await page.locator(`#mobile-nav .mobile-nav-item[data-mode="${mode}"]`).click();
  } else {
    await page.locator(`.seg-btn[data-mode="${mode}"]`).click();
  }
}

async function expectActiveSection(page, mode) {
  if (await page.locator('#mobile-nav').isVisible().catch(() => false)) {
    await expect(page.locator(`#mobile-nav .mobile-nav-item[data-mode="${mode}"]`))
      .toHaveClass(/active/);
    if (mode === 'governance' || mode === 'audit' || mode === 'review') {
      await expect(page.locator('#mobile-nav-shield')).toHaveClass(/active/);
    }
  } else {
    await expect(page.locator(`.seg-btn[data-mode="${mode}"]`)).toHaveClass(/active/);
  }
}

test.describe('AI Governance page (guest)', () => {
  test('governance tab is visible signed-out and renders measured proof', async ({ page }) => {
    await boot(page);
    await openSection(page, 'governance');
    const ws = page.locator('#governance-workspace');
    await expect(ws).toBeVisible();
    await expect(ws).toContainText('81.5%');
    await expect(ws).toContainText('53/65');
    await expect(ws).toContainText('Draft set');
    await expect(ws).toContainText('Last verified');
    await expect(ws.locator('.gov-card')).toHaveCount(7);
    await expect(ws.locator('.gov-card').nth(0)).toContainText('Controls');
    await expect(ws.locator('.gov-card').nth(1)).toContainText('Input security');
    await expect(ws.locator('.gov-card').nth(2)).toContainText('AI judge + shadow');
    await expect(ws.locator('.gov-card').nth(3)).toContainText('AI deck review panel');
    await expect(ws.locator('.gov-card').nth(4)).toContainText('Live AI eval');
    await expect(ws.locator('.gov-card').nth(5)).toContainText('Automated tests');
    await expect(ws.locator('.gov-card').nth(6)).toContainText('AI Token Usage');
    // Usage swap: summary lives in expanded text, not on the tile face.
    await expect(ws.locator('.gov-card').nth(6).locator('.gov-card-head')).not.toContainText('all three providers');
    await ws.locator('.gov-card').nth(6).locator('.gov-card-head').click();
    await expect(ws.locator('.gov-card').nth(6)).toContainText('all three providers');
    await page.keyboard.press('Escape');
    await expect(ws.locator('.gov-chevron')).toHaveCount(0);
    await expect(ws).toContainText('Refresh');
    await expect(ws).toContainText('Last refreshed');
    await ws.locator('.gov-card').nth(0).locator('.gov-card-head').click();
    await expect(ws.locator('.gov-card').nth(0)).toContainText('row-level security');
    await expect(ws.locator('.gov-card').nth(0)).toContainText('2026-12.5');
    // Click-away closes the expanded tile.
    const wsBox = await ws.boundingBox();
    await page.mouse.click(wsBox.x + 5, wsBox.y + 5);
    await expect(ws.locator('.gov-card.gov-open')).toHaveCount(0);
    // Escape closes it too.
    await ws.locator('.gov-card').nth(3).locator('.gov-card-head').click();
    await expect(ws.locator('.gov-card').nth(3)).toContainText('shadow gap');
    await page.keyboard.press('Escape');
    await expect(ws.locator('.gov-card.gov-open')).toHaveCount(0);
    await expect(ws).not.toContainText('Privacy consent gate');
  });

test('item 64: clicking tile corner toggles popup', async ({ page }) => {
  await boot(page);
  await openSection(page, 'governance');
  // Governance re-renders async (cached aggregates, CI metrics),
  // replacing card nodes and dropping gov-open. Wait until the
  // first card node survives unchanged, re-locate before every
  // click, and never scrollIntoView (detaches mid-scroll).
  const card = () => page.locator('#governance-workspace .gov-card').nth(0);
  await expect(page.locator('#governance-workspace .gov-card')).toHaveCount(7);
  await expect.poll(async () => {
    await card().evaluate((el) => { el.dataset.stableMark = '1'; });
    await page.waitForTimeout(600);
    return card().evaluate((el) => el.dataset.stableMark === '1').catch(() => false);
  }, { timeout: 10000 }).toBe(true);
  // Corner click, guarded so a retry after a re-render cannot
  // double-toggle a card that already reached the target state.
  const cornerToggle = async (wantOpen) => {
    await expect(async () => {
      const isOpen = await card().evaluate((el) => el.classList.contains('gov-open'));
      if (isOpen !== wantOpen) await card().click({ position: { x: 4, y: 4 } });
      await expect(card()).toHaveClass(wantOpen ? /gov-open/ : /^(?!.*gov-open).*$/, { timeout: 1000 });
    }).toPass({ timeout: 10000 });
  };
  await cornerToggle(true);
  await expect(card().locator('.gov-card-body')).toBeVisible();
  await cornerToggle(false);
});

test('AI Token Usage provider names show and expanded dropdown opens', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('vault-recall:govAggregates', JSON.stringify({
        providers: {
          gemini: { calls: 1, totalTokens: 282, avgLatencyMs: 848 },
          groq: { calls: 1, totalTokens: 682, avgLatencyMs: 661 },
          cloudflare: null
        }
      }));
    });
    await boot(page, '/#/ai-governance');
    const usage = page.locator('#governance-workspace .gov-card').nth(6);
    const names = usage.locator('.gov-usage-face .gov-provider-name');
    await expect(names).toHaveText(['Gemini', 'Groq', 'Cloudflare']);
    await expect(usage.locator('.gov-card-head')).toContainText(/\d+ calls/);
    await usage.locator('.gov-card-head').click();
    const body = usage.locator('.gov-card-body');
    await expect(body).toBeVisible();
  });

  test('deep link opens the governance view', async ({ page }) => {
    await boot(page, '/#/ai-governance');
    await expect(page.locator('#governance-workspace')).toBeVisible();
    await expectActiveSection(page, 'governance');
  });

  test('privacy back returns to governance, not Decks', async ({ page }) => {
    await boot(page, '/#/ai-governance');
    await expect(page.locator('#governance-workspace')).toBeVisible();
    await page.locator('#privacy-link').click();
    await expect(page.locator('#privacy-workspace')).toBeVisible();
    await page.locator('#privacy-back-btn').click();
    await expect(page.locator('#governance-workspace')).toBeVisible();
    await expectActiveSection(page, 'governance');
    await expect(page).toHaveURL(/#\/ai-governance$/);
  });

  test('privacy back returns to Notes when opened from Notes', async ({ page }) => {
    await boot(page);
    await openSection(page, 'notes');
    await revealWorkspace(page);
    await expect(page.locator('#notes-workspace')).toBeVisible();
    await page.locator('#privacy-link').click();
    await expect(page.locator('#privacy-workspace')).toBeVisible();
    await page.locator('#privacy-back-btn').click();
    await expect(page.locator('#notes-workspace')).toBeVisible();
    await expectActiveSection(page, 'notes');
  });

  test('governance view only reads cached aggregates and shows no emails', async ({ page }) => {
    await boot(page);
    const supabaseHits = [];
    page.on('request', (req) => {
      if (req.url().includes('supabase.co')) supabaseHits.push(req.url());
    });
    await openSection(page, 'governance');
    await expect(page.locator('#governance-workspace')).toBeVisible();
    await page.waitForTimeout(1000);
    // Only read-only public reads may fire on open: cached governance
    // aggregates, Production decision totals, and the public audit
    // verification key.
    expect(supabaseHits.every((u) =>
      u.includes('get_cached_governance_aggregates') ||
      u.includes('get_public_decision_totals') ||
      u.includes('export-audit-package?public-key=1'))).toBe(true);
    const text = await page.locator('#governance-workspace').innerText();
    expect(text).not.toMatch(/[^\s@]+@[^\s@]+\.[^\s@]+/);
  });

  test('first-visit hint points to governance and dismisses', async ({ page }) => {
    await boot(page);
    await revealWorkspace(page);
    const hint = page.locator('#gov-hint');
    await expect(hint).toBeVisible();
    await hint.locator('.gov-hint-btn').click();
    await expect(page.locator('#governance-workspace')).toBeVisible();
    await openSection(page, 'lists');
    await page.locator('.library-item-main').first().evaluate((el) => el.click());
    await expect(page.locator('#gov-hint')).toBeVisible();
    await expect(page.locator('#gov-hint .gov-hint-dismiss')).toHaveText('Stop showing this');
    await page.locator('#gov-hint .gov-hint-dismiss').click();
    await expect(page.locator('#gov-hint')).toHaveCount(0);
  });

  test('first-visit hint switches language with the app', async ({ page }) => {
    await boot(page);
    await revealWorkspace(page);
    const hint = page.locator('#gov-hint');
    await expect(hint).toBeVisible();
    await expect(hint.locator('.gov-hint-text')).toContainText('New: see how AI is governed');

    await page.locator('#settings-toggle').click();
    await page.locator('#lang-toggle').click();
    await page.locator('.lang-opt[data-lang="vi"]').click();

    await expect(hint.locator('.gov-hint-text')).toContainText('Mới: xem cách AI được quản trị');
    await expect(hint.locator('.gov-hint-btn')).toHaveText('Xem Quản trị');
    await expect(hint.locator('.gov-hint-dismiss')).toHaveText('Không hiện nữa');
  });
});

test.describe('Mobile link row and shield', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('tabs hide, row shows five student links, shield holds Governance for guests, governance opens', async ({ page }) => {
    await boot(page);
    await expect(page.locator('#seg-toggle')).toBeHidden();
    const row = page.locator('.mobile-nav-row .mobile-nav-item:visible');
    await expect(row).toHaveText(['Home', 'Decks', 'Notes', 'Q Bank', 'Insights']);
    await expect(page.locator('.mobile-nav-row .mobile-nav-item[data-mode="lists"]'))
      .toHaveClass(/active/);
    const menu = page.locator('#mobile-nav-menu');
    await expect(menu).toBeHidden();
    await page.locator('#mobile-nav-shield').click();
    await expect(page.locator('#mobile-nav-shield'))
      .toHaveAttribute('aria-expanded', 'true');
    await expect(menu).toBeVisible();
    const menuLabels = (await menu.locator('.mobile-nav-item:visible').allTextContents())
      .map((t) => t.replace('✓', '').trim());
    expect(menuLabels).toEqual(['Governance']);
    await expect(page.locator('#mobile-nav-audit')).toBeHidden();
    await expect(page.locator('#mobile-nav-review')).toBeHidden();
    await menu.locator('.mobile-nav-item[data-mode="governance"]').click();
    await expect(page.locator('#governance-workspace')).toBeVisible();
    await expect(menu).toBeHidden();
    await expect(page.locator('#mobile-nav-shield')).toHaveClass(/active/);
    await expect(page.locator('#mobile-nav-shield'))
      .toHaveAttribute('aria-expanded', 'false');
  });
});

test.describe('Menu exclusivity', () => {
  test('mobile: opening the ⋯ menu closes the shield popup', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await boot(page);
    await page.locator('.library-item-main').first().click();
    await dismissOnboarding(page);
    await page.locator('#mobile-nav-shield').click();
    await expect(page.locator('#mobile-nav-menu')).toBeVisible();
    await page.locator('#mgmt-menu-btn').evaluate((el) => el.click());
    await expect(page.locator('#mgmt-group')).toHaveClass(/open/);
    await expect(page.locator('#mobile-nav-menu')).toBeHidden();
  });

  test('mobile: opening the shield popup closes the ⋯ menu', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await boot(page);
    await page.locator('.library-item-main').first().click();
    await dismissOnboarding(page);
    await page.locator('#mgmt-menu-btn').click();
    await expect(page.locator('#mgmt-group')).toHaveClass(/open/);
    await page.locator('#mobile-nav-shield').click();
    await expect(page.locator('#mobile-nav-menu')).toBeVisible();
    await expect(page.locator('#mgmt-group')).not.toHaveClass(/open/);
  });

  test('mobile: opening Voices/Speed menu closes the ⋯ menu', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await boot(page);
    await page.locator('.library-item-main').first().click();
    await dismissOnboarding(page);
    await page.locator('#mgmt-menu-btn').click();
    await expect(page.locator('#mgmt-group')).toHaveClass(/open/);
    await page.locator('#m-menu-btn').click();
    await expect(page.locator('#m-menu-popup')).toBeVisible();
    await expect(page.locator('#mgmt-group')).not.toHaveClass(/open/);
  });
  test('automated tests tile reads CI-written metrics', async ({ browser }) => {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.route('**/js/governance-metrics.json', (route) => route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        generatedAt: '2026-12-21T00:00:00.000Z',
        tests: { passed: 190, failed: 0, skipped: 3, total: 193 },
        serverTests: { passed: 4, failed: 0, skipped: 1, total: 5 },
      }),
    }));
    await boot(page);
    await openSection(page, 'governance');
    const ws = page.locator('#governance-workspace');
    await expect(ws.locator('.gov-card').nth(5)).toContainText('190');
    await ws.locator('.gov-card').nth(5).locator('.gov-card-head').click();
    await expect(ws.locator('.gov-card').nth(5)).toContainText('Server-side API checks: 4 passed');
    await expect(ws.locator('.gov-card').nth(5)).toContainText('Last CI run: 2026-12-21');
    await expect(ws).toContainText('Last verified: 2026-12-25');
    await context.close();
  });

test('governance page scrolls on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page);
  await openSection(page, 'governance');
  const ws = page.locator('#governance-workspace');
  await expect(ws).toBeVisible();
  await expect(ws.locator('.gov-card')).toHaveCount(7);
  const metrics = await ws.evaluate((el) => {
    const before = el.scrollTop;
    el.scrollTop = el.scrollHeight;
    return {
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      before,
      after: el.scrollTop,
    };
  });
  expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight);
  expect(metrics.after).toBeGreaterThan(metrics.before);
});

});

test.describe('Public Control Map', () => {
  test('sits above tiles with honest evidence and statuses', async ({ page }) => {
    await boot(page, '/#/ai-governance');
    const ws = page.locator('#governance-workspace');
    const map = ws.locator('.gov-control-map');
    const grid = ws.locator('.gov-grid');
    await expect(map).toBeVisible();
    await expect(map).toContainText('Control Map');
    await expect(map.locator('thead th')).toHaveText(
      ['Risk', 'Control', 'Evidence', 'Owner', 'Status']);
    await expect(map.locator('.gov-control-map-row')).toHaveCount(6);
    await expect(ws.locator('.gov-card')).toHaveCount(7);

    const placement = await page.evaluate(() => {
      const mapEl = document.querySelector('.gov-control-map');
      const gridEl = document.querySelector('.gov-grid');
      return {
        mapBeforeGrid: Boolean(mapEl.compareDocumentPosition(gridEl) &
          Node.DOCUMENT_POSITION_FOLLOWING),
      };
    });
    expect(placement.mapBeforeGrid).toBe(true);

    await expect(map.locator('[data-control="consent"]'))
      .toContainText('Policy 2026.12.5');
    await expect(map.locator('[data-control="consent"] .gov-control-map-status'))
      .toHaveText('Live');
    await expect(map.locator('[data-control="privacy"]'))
      .toContainText('Own-row RLS');
    await expect(map.locator('[data-control="human"]'))
      .toContainText('AI decision without human accountability');
    await expect(map.locator('[data-control="human"]'))
      .toContainText('Human reviewer');
    await expect(map.locator('[data-control="decision-log"]'))
      .toContainText('read-only auditor access is live');
    await expect(map.locator('[data-control="decision-log"] .gov-control-map-status'))
      .toHaveText('Live');
    await expect(map.locator('[data-control="finops"]'))
      .toContainText('1,000,000-token budgets verified');
    await expect(map.locator('[data-control="finops"]'))
      .toContainText('live Usage and block not yet verified');
    await expect(map.locator('[data-control="finops"] .gov-control-map-status'))
      .toHaveText('Verifying');
    await expect(map.locator('[data-control="tests"]'))
      .toContainText('Local suite and GitHub CI green on Dec 25, 2026');
    await expect(map.locator('[data-control="tests"] .gov-control-map-status'))
      .toHaveText('CI green');
    await expect(map.locator('.gov-control-map-status-live')).toHaveCount(4);
    const text = await map.innerText();
    expect(text).not.toMatch(/[^\s@]+@[^\s@]+\.[^\s@]+/);
  });

  test('mobile rows stack without horizontal page overflow', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await boot(page, '/#/ai-governance');
    const map = page.locator('#governance-workspace .gov-control-map');
    await expect(map).toBeVisible();
    await expect(map.locator('.gov-control-map-row')).toHaveCount(6);
    const metrics = await map.evaluate((el) => {
      const row = el.querySelector('.gov-control-map-row');
      const cells = Array.from(row.children);
      return {
        mapWidth: el.getBoundingClientRect().width,
        workspaceWidth: document.getElementById('governance-workspace')
          .getBoundingClientRect().width,
        documentOverflow: document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
        cellTops: cells.map((cell) => cell.getBoundingClientRect().top),
      };
    });
    expect(metrics.mapWidth).toBeLessThanOrEqual(metrics.workspaceWidth);
    expect(metrics.documentOverflow).toBeLessThanOrEqual(1);
    for (let i = 1; i < metrics.cellTops.length; i += 1) {
      expect(metrics.cellTops[i]).toBeGreaterThan(metrics.cellTops[i - 1]);
    }
  });
});

test('AI Governance has no duplicate heading and Audit is hidden for guests', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await boot(page, '/#/ai-governance');
  const ws = page.locator('#governance-workspace');
  await expect(ws).toBeVisible();
  await expect(ws.locator('.gov-title')).toBeHidden();
  await expect(page.locator('#audit-nav-btn')).toBeHidden();
  await expect(page.locator('.mobile-nav-item[data-mode="audit"]')).toBeHidden();
});
