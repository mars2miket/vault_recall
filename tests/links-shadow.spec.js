// @ts-check
const { test, expect } = require('@playwright/test');

// Links + scroll-top shadow (2026-12-23): nav items, breadcrumb
// Home, and deck/note tiles are real anchors (right-click opens a
// new tab) with the same styling; plain clicks still switch in
// place. The soft shadow sits at the top edge where Governance
// and Insights start scrolling, not on the breadcrumb row.
test.use({ serviceWorkers: 'block' });

async function seed(page) {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    localStorage.setItem('vault-recall:activeList', JSON.stringify('Alpha Deck'));
    localStorage.setItem('vault-recall:lists', JSON.stringify({
      'Alpha Deck': 'Hola\tHello',
      'Beta Deck': 'Gracias\tThanks',
    }));
    localStorage.setItem('vault-recall:rows', JSON.stringify([
      { a: 'Hola', b: 'Hello' },
    ]));
    localStorage.setItem('vault-recall:notes', JSON.stringify({
      'First Note': 'note body one',
    }));
  });
}

test('nav, breadcrumb, and tiles are links; plain clicks stay in place', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed(page);
  await page.goto('/');

  const hrefs = await page.evaluate(() => {
    const get = (sel) => {
      const el = document.querySelector(sel);
      return el ? { tag: el.tagName, href: el.getAttribute('href') } : null;
    };
    return {
      decks: get('.seg-btn[data-mode="lists"]'),
      notes: get('.seg-btn[data-mode="notes"]'),
      insights: get('.seg-btn[data-mode="analytics"]'),
      governance: get('.seg-btn[data-mode="governance"]'),
      review: get('#pending-review-badge'),
      home: get('#app-breadcrumbs .breadcrumb-crumb'),
      tile: get('.library-item-main'),
    };
  });
  expect(hrefs.decks).toEqual({ tag: 'A', href: '#/decks' });
  expect(hrefs.notes).toEqual({ tag: 'A', href: '#/notes' });
  expect(hrefs.insights).toEqual({ tag: 'A', href: '#/insights' });
  expect(hrefs.governance).toEqual({ tag: 'A', href: '#/ai-governance' });
  expect(hrefs.review).toEqual({ tag: 'A', href: '#/review' });
  expect(hrefs.home).toEqual({ tag: 'A', href: '#/decks' });
  expect(hrefs.tile.tag).toBe('A');
  expect(hrefs.tile.href).toMatch(/^#\/decks\//);

  // Plain click on a deck tile selects it in place.
  await page.locator('.library-item-main', { hasText: 'Beta Deck' }).click();
  await expect(page.locator('#active-item-title')).toContainText('Beta Deck');

  // Plain click on Notes switches view and the note tile is a link.
  await page.locator('.seg-btn[data-mode="notes"]').click();
  await expect(page.locator('.library-item-main').first())
    .toHaveAttribute('href', '#/notes/First%20Note');
});

test('deck tile route opens that deck', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed(page);
  await page.goto('/#/decks/Beta%20Deck');
  await expect(page.locator('#active-item-title')).toContainText('Beta Deck');
});

test('shadow at scroll top for Governance and Insights', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed(page);
  await page.goto('/');

  for (const [mode, workspace] of [
    ['governance', '#governance-workspace'],
    ['analytics', '#analytics-workspace'],
  ]) {
    await page.evaluate((m) =>
      document.querySelector(`.seg-btn[data-mode="${m}"]`).click(), mode);
    await expect(page.locator(workspace)).toBeVisible();
    const shadow = await page.evaluate((sel) => {
      const before = getComputedStyle(document.querySelector(sel), '::before');
      return {
        crumb: getComputedStyle(document.getElementById('app-breadcrumbs')).boxShadow,
        background: before.backgroundImage,
        position: before.position,
        top: before.top,
      };
    }, workspace);
    expect(shadow.crumb).toBe('none');
    expect(shadow.background).toContain('rgba(90, 61, 240');
    expect(shadow.position).toBe('sticky');
    expect(shadow.top).toBe('0px');
  }
});
