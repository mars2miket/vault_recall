// @ts-check
const { test, expect } = require('@playwright/test');
test.use({ serviceWorkers: 'block' });

async function boot(page) {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    localStorage.setItem('vault-recall:lists', JSON.stringify({
      'Alpha Deck': 'One\tFirst\nTwo\tSecond',
    }));
    localStorage.setItem('vault-recall:activeList', JSON.stringify('Alpha Deck'));
    localStorage.setItem('vault-recall:notes', JSON.stringify({ 'Alpha Note': 'hello world' }));
    localStorage.setItem('vault-recall:activeNote', JSON.stringify('Alpha Note'));
  });
  await page.route('**/auth/v1/**', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: '{}' }));
  await page.route('**/rest/v1/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await page.goto('/');
}

test('workspace has no huge gap, smaller search, buttons near Privacy Policy', async ({ page }) => {
  await boot(page);
  await expect(page.locator('#active-item-title')).toContainText('Alpha Deck');
  const m = await page.evaluate(() => {
    const r = (sel) => document.querySelector(sel).getBoundingClientRect();
    const search = document.querySelector('#library-search');
    return {
      titleTop: r('#active-item-title').top,
      switchBottom: r('.view-switch').bottom,
      btnBottom: r('#start-test-btn').bottom,
      privacyTop: r('.workspace-footer-link').top,
      searchPad: search ? getComputedStyle(search).paddingTop : null,
      titleSize: getComputedStyle(document.querySelector('#active-item-title')).fontSize,
    };
  });
  expect(m.titleTop - m.switchBottom).toBeLessThan(40);
  expect(m.privacyTop - m.btnBottom).toBeGreaterThanOrEqual(0);
  expect(m.privacyTop - m.btnBottom).toBeLessThanOrEqual(20);
  if (m.searchPad) expect(parseFloat(m.searchPad)).toBeLessThanOrEqual(6);
  expect(parseFloat(m.titleSize)).toBeLessThanOrEqual(18);
});

test('collapsed folder persists across reload with legacy key variants', async ({ page }) => {
  await boot(page);
  await page.waitForFunction(() => window.libraryOrg);
  await page.evaluate(() => {
    window.libraryOrg.save({
      folders: [{ id: 'f1', kind: 'deck', name: 'AI', parent_id: null }],
      tags: [],
      decks: { 'Alpha Deck': { folder_id: 'f1', is_favorite: false, archived_at: null, tags: [] } },
      notes: {},
    });
    localStorage.setItem('vault-recall:collapsedFolders', JSON.stringify(['lists: AI ']));
    window.dispatchEvent(new Event('cloud-hydrated'));
  });
  await expect(page.locator('.library-folder-heading')).toContainText('AI');
  await expect(page.locator('.library-item-name', { hasText: 'Alpha Deck' })).toHaveCount(0);
  await page.reload();
  await page.waitForFunction(() => window.libraryOrg);
  await page.evaluate(() => window.dispatchEvent(new Event('cloud-hydrated')));
  await expect(page.locator('.library-folder-heading')).toContainText('AI');
  await expect(page.locator('.library-item-name', { hasText: 'Alpha Deck' })).toHaveCount(0);
});

test('New note button stays on the newly created note', async ({ page }) => {
  await boot(page);
  await page.goto('/#/notes');
  const newBtn = page.locator('#library-new-item');
  await expect(newBtn).toBeVisible();
  await newBtn.click();
  await page.locator('#confirm-modal-input').fill('Fresh Note');
  await page.locator('#confirm-modal-ok').click();
  await expect.poll(() => page.evaluate(() => window.getState().activeNote)).toBe('Fresh Note');
  await expect(page.locator('#active-item-title')).toContainText('Fresh Note');
  await expect(page).toHaveURL(/#\/notes\/Fresh%20Note/);
});
