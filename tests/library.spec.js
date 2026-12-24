// @ts-check
const { test, expect } = require('@playwright/test');

test.describe('Library', () => {
  // Item 75: the welcome hint swallows the first outside click, so
  // seed its dismissal key (same as helpers.bootApp) before load.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      try { localStorage.setItem('vault-recall:hintDismissed', 'true'); } catch (e) { /* ignore */ }
    });
  });
  test('bulk select tools appear', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.libraryOrg && document.querySelector('#library-select-mode'));
    await page.evaluate(() => document.querySelector('#library-select-mode').click());
    await expect(page.locator('#library-bulk-tools')).toBeVisible();
    await expect(page.locator('#library-bulk-move')).toBeVisible();
  });
  test('folder accordion controls are present', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#library-search')).toBeVisible();
    await expect(page.locator('#library-new-action')).toBeVisible();
    await page.locator('#library-new-action').click();
    await expect(page.locator('#library-new-menu [data-library-new-action="folder"]')).toBeVisible();
  });
  test('library organization model stores folders and item metadata', async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(() => {
      const folder = window.libraryOrg.createFolder('note', 'Job Search');
      window.libraryOrg.setItem('note', 'Applied jobs', { folder_id: folder.id, tags: ['applications'], is_favorite: true });
      return window.libraryOrg.getItem('note', 'Applied jobs');
    });
    expect(result.tags).toEqual(['applications']);
    expect(result.is_favorite).toBe(true);
    expect(result.folder_id).toBeTruthy();
  });
  test('folder tools and active title render', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#library-search')).toBeVisible();
    await expect(page.locator('#library-new-action')).toBeVisible();
    await page.locator('#library-new-action').click();
    await expect(page.locator('#library-new-menu [data-library-new-action="folder"]')).toBeVisible();
    await expect(page.locator('#active-item-title')).not.toHaveText('');
  });

  test('+New menu and playback popup close each other and share a surface', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#library-new-action')).toBeVisible();
    await page.locator('#library-new-action').click();
    await expect(page.locator('#library-new-menu')).toBeVisible();
    await page.locator('#m-menu-btn').click();
    await expect(page.locator('#m-menu-popup')).toBeVisible();
    await expect(page.locator('#library-new-menu')).toBeHidden();
    await expect(page.locator('#library-new-action')).toHaveAttribute('aria-expanded', 'false');

    await page.locator('#library-new-action').click();
    await expect(page.locator('#library-new-menu')).toBeVisible();
    await expect(page.locator('#m-menu-popup')).toBeHidden();
    const backgrounds = await page.evaluate(() => ({
      newMenu: getComputedStyle(document.querySelector('#library-new-menu')).backgroundColor,
      playback: getComputedStyle(document.querySelector('#m-menu-popup')).backgroundColor,
    }));
    expect(backgrounds.newMenu).toBe(backgrounds.playback);
  });

  test('folders default closed with no saved state, then persist toggles', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.libraryOrg);
    await page.evaluate(() => {
      window.libraryOrg.createFolder('deck', 'Default Closed');
      window.dispatchEvent(new Event('cloud-hydrated'));
    });
    const heading = page.locator('.library-folder-heading', { hasText: 'Default Closed' });
    await expect(heading).toBeVisible();
    await expect(heading.locator('.library-folder-triangle')).toHaveText('▸');
    await heading.click();
    await expect(heading.locator('.library-folder-triangle')).toHaveText('▾');
    await page.reload();
    const reopened = page.locator('.library-folder-heading', { hasText: 'Default Closed' });
    await expect(reopened.locator('.library-folder-triangle')).toHaveText('▾');
    await reopened.click();
    await expect(reopened.locator('.library-folder-triangle')).toHaveText('▸');
    await page.reload();
    await expect(page.locator('.library-folder-heading', { hasText: 'Default Closed' })
      .locator('.library-folder-triangle')).toHaveText('▸');
  });

  test('AI Governance workspace is capped at 1240px and centered on desktop', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('/#/ai-governance');
    const box = await page.locator('#governance-workspace').evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const parent = el.parentElement.getBoundingClientRect();
      return { width: rect.width, leftGap: rect.left - parent.left, rightGap: parent.right - rect.right };
    });
    expect(box.width).toBeLessThanOrEqual(1240);
    expect(Math.abs(box.leftGap - box.rightGap)).toBeLessThanOrEqual(2);
  });

  test('Review Back has no bottom border or shadow line', async ({ page }) => {
    await page.goto('/');
    const style = await page.locator('#deck-review-main-back').evaluate((el) => {
      const computed = getComputedStyle(el);
      return {
        borderBottomStyle: computed.borderBottomStyle,
        borderBottomWidth: computed.borderBottomWidth,
        boxShadow: computed.boxShadow,
      };
    });
    expect(style.borderBottomStyle).toBe('none');
    expect(style.borderBottomWidth).toBe('0px');
    expect(style.boxShadow).toBe('none');
  });
});

test.describe('Desktop library', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('vault-recall:hintDismissed', 'true');
      localStorage.setItem('vault-recall:onboarded', 'true');
      localStorage.setItem('vault-recall:viewMode', JSON.stringify('lists'));
      localStorage.setItem('vault-recall:activeList', JSON.stringify('Alpha Deck'));
      localStorage.setItem('vault-recall:lists', JSON.stringify({
        'Alpha Deck': 'Dropout\tRandomly zeroes units during training',
        'Beta Deck': 'SQL\tStructured Query Language'
      }));
      localStorage.setItem('vault-recall:rows', JSON.stringify([
        { a: 'Dropout', b: 'Randomly zeroes units during training' }
      ]));
    });
  });

  test('desktop nav groups study tools and sidebar searches content', async ({ page }) => {
    test.skip(test.info().project.name.includes('mobile'), 'Desktop-only layout');
    await page.goto('/');

    await expect(page.locator('.desktop-study-nav')).toContainText('Decks');
    await expect(page.locator('.desktop-study-nav')).toContainText('Insights');
    await expect(page.locator('.desktop-study-nav')).not.toContainText('AI Governance');
    await expect(page.locator('.governance-nav-btn')).toBeVisible();
    await expect(page.locator('#library-sidebar')).toBeVisible();
    await expect(page.locator('.vs-dd')).toBeHidden();

    await page.locator('#library-search').fill('zeroes units');
    await expect(page.locator('#library-list')).toContainText('Alpha Deck');
    await expect(page.locator('#library-list')).toContainText('Randomly zeroes units');
    await expect(page.locator('#library-list')).not.toContainText('Beta Deck');

    await page.locator('#library-search').fill('');
    await expect(page.locator('.library-item-name').first()).toHaveText('Alpha Deck');
    await expect(page.locator('.library-item-name').nth(1)).toHaveText('Beta Deck');

    const playback = await page.locator('.mobile-playback-bar').boundingBox();
    const sidebar = await page.locator('#library-sidebar').boundingBox();
    expect(playback.x).toBeLessThanOrEqual(sidebar.x + 1);
    expect(playback.width).toBeLessThanOrEqual(sidebar.width + 1);
  });
});
