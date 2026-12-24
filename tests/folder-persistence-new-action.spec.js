// @ts-check
const { test, expect } = require('@playwright/test');
test.use({ serviceWorkers: 'block' });

async function boot(page) {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    if (!localStorage.getItem('vault-recall:lists')) {
      localStorage.setItem('vault-recall:lists', JSON.stringify({
        'Alpha Deck': 'One\tFirst\nTwo\tSecond',
      }));
      localStorage.setItem('vault-recall:activeList', JSON.stringify('Alpha Deck'));
      localStorage.setItem('vault-recall:notes', JSON.stringify({ 'Alpha Note': 'hello world' }));
      localStorage.setItem('vault-recall:activeNote', JSON.stringify('Alpha Note'));
    }
  });
  await page.route('**/auth/v1/**', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: '{}' }));
  await page.route('**/rest/v1/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await page.goto('/');
  await expect(page.locator('#library-new-action')).toBeVisible();
}

test('one New action menu offers deck, folder, and import; notes label follows mode', async ({ page }) => {
  await boot(page);
  await expect(page.locator('#library-add-folder-slot')).toHaveCount(0);
  await expect(page.locator('.library-add-folder')).toHaveCount(0);
  await page.locator('#library-new-action').click();
  const menu = page.locator('#library-new-menu');
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-library-new-action="item"]')).toHaveText('New deck');
  await expect(menu.locator('[data-library-new-action="folder"]')).toHaveText('New Folder');
  await expect(menu.locator('[data-library-new-action="import"]')).toHaveText('Import file');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  await page.goto('/#/notes');
  await page.locator('#library-new-action').click();
  await expect(menu.locator('[data-library-new-action="item"]')).toHaveText('New note');
  await menu.locator('[data-library-new-action="item"]').click();
  await page.locator('#confirm-modal-input').fill('Fresh Note');
  await page.locator('#confirm-modal-ok').click();
  await expect.poll(() => page.evaluate(() => window.getState().activeNote)).toBe('Fresh Note');
});

test('New action import uses the existing import file flow', async ({ page }) => {
  await boot(page);
  await page.locator('#library-new-action').click();
  const chooserPromise = page.waitForEvent('filechooser');
  await page.locator('[data-library-new-action="import"]').click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: 'Imported Deck.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Term\tDefinition\n'),
  });
  await expect.poll(() => page.evaluate(() =>
    Object.keys(window.getState().lists).some((name) => name.indexOf('Imported Deck') !== -1)
  )).toBe(true);
});

test('collapsed folder persists across reload and explicit expand stays expanded', async ({ page }) => {
  await boot(page);
  await page.waitForFunction(() => window.libraryOrg);
  await page.evaluate(() => {
    window.libraryOrg.save({
      folders: [{ id: 'f1', kind: 'lists', name: 'AI', parent_id: null }],
      tags: [],
      decks: { 'Alpha Deck': { folder_id: 'f1', is_favorite: false, archived_at: null, tags: [] } },
      notes: {},
    });
    localStorage.removeItem('vault-recall:collapsedFolders:guest');
    localStorage.setItem('vault-recall:collapsedFolders', JSON.stringify(['lists: AI ']));
    window.dispatchEvent(new Event('cloud-hydrated'));
  });
  const heading = page.locator('.library-folder-heading', { hasText: 'AI' });
  await expect(heading).toBeVisible();
  await expect(page.locator('.library-item-name', { hasText: 'Alpha Deck' })).toHaveCount(0);

  await page.reload();
  await expect(page.locator('.library-folder-heading', { hasText: 'AI' })).toBeVisible();
  await expect(page.locator('.library-item-name', { hasText: 'Alpha Deck' })).toHaveCount(0);

  await page.locator('.library-folder-heading', { hasText: 'AI' }).click();
  await expect(page.locator('.library-item-name', { hasText: 'Alpha Deck' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.library-item-name', { hasText: 'Alpha Deck' })).toBeVisible();

  await page.locator('.library-folder-heading', { hasText: 'AI' }).click();
  await expect(page.locator('.library-item-name', { hasText: 'Alpha Deck' })).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.library-item-name', { hasText: 'Alpha Deck' })).toHaveCount(0);
});

test('AI Governance is capped at 1240px and centered on desktop, full width on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await boot(page);
  await page.goto('/#/ai-governance');
  const gov = page.locator('#governance-workspace');
  await expect(gov).toBeVisible();
  const desktop = await gov.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const parent = el.parentElement.getBoundingClientRect();
    return { width: r.width, leftGap: r.left - parent.left, rightGap: parent.right - r.right };
  });
  expect(desktop.width).toBeLessThanOrEqual(1240);
  expect(Math.abs(desktop.leftGap - desktop.rightGap)).toBeLessThanOrEqual(2);

  await page.setViewportSize({ width: 390, height: 844 });
  // Crossing the mobile breakpoint can remount the shell; enter the
  // governance route again at the mobile size before measuring it.
  await page.goto('/#/ai-governance');
  await expect(gov).toBeVisible();
  await expect.poll(() => gov.evaluate((el) => el.getBoundingClientRect().width))
    .toBeGreaterThan(320);
  const mobileWidth = await gov.evaluate((el) => el.getBoundingClientRect().width);
  expect(mobileWidth).toBeLessThanOrEqual(390);
});
