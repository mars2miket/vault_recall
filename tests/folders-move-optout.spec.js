// @ts-check
const { test, expect } = require('@playwright/test');

test.use({ serviceWorkers: 'block' });

async function seedLibrary(page) {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    localStorage.setItem('vault-recall:activeList', JSON.stringify('Deck One'));
    localStorage.setItem('vault-recall:lists', JSON.stringify({
      'Deck One': 'Term\tDefinition',
    }));
    localStorage.setItem('vault-recall:rows', JSON.stringify([{ a: 'Term', b: 'Definition' }]));
  });
  await page.goto('/#/decks');
  await page.waitForFunction(() => window.libraryOrg && document.querySelector('#library-select-mode'));
  await page.evaluate(() => {
    window.libraryOrg.save({
      folders: [{ id: 'folder-1', kind: 'deck', name: 'Study', parent_id: null }],
      tags: [],
      decks: { 'Deck One': { folder_id: 'folder-1', tags: [], is_favorite: false, archived_at: null } },
      notes: {},
    });
    window.dispatchEvent(new Event('cloud-hydrated'));
  });
}

test('folder collapsed state persists across reload (item 7)', async ({ page }) => {
  await seedLibrary(page);
  const heading = page.locator('.library-folder-heading', { hasText: 'Study' });
  await expect(heading).toBeVisible();
  await expect(page.locator('.library-item', { hasText: 'Deck One' })).toHaveCount(0);
  await heading.click();
  await expect(page.locator('.library-item', { hasText: 'Deck One' })).toBeVisible();
  await heading.click();
  await expect(page.locator('.library-item', { hasText: 'Deck One' })).toHaveCount(0);
  await page.reload();
  await page.waitForFunction(() => window.libraryOrg);
  await page.evaluate(() => window.dispatchEvent(new Event('cloud-hydrated')));
  await expect(page.locator('.library-folder-heading', { hasText: 'Study' })).toContainText('▸');
  await expect(page.locator('.library-item', { hasText: 'Deck One' })).toHaveCount(0);
});

test('Organize Move is disabled with nothing selected (item 8)', async ({ page }) => {
  await seedLibrary(page);
  await page.locator('.library-folder-heading', { hasText: 'Study' }).click();
  await expect(page.locator('.library-item', { hasText: 'Deck One' })).toBeVisible();
  await page.evaluate(() => document.querySelector('#library-select-mode').click());
  const move = page.locator('#library-bulk-move');
  await expect(move).toBeVisible();
  await expect(move).toBeDisabled();
  await expect(page.locator('#library-move-choices')).toBeHidden();
  await page.locator('.library-select-check').first().check();
  await expect(move).toBeEnabled();
  await page.locator('.library-select-check').first().uncheck();
  await expect(move).toBeDisabled();
});

test('AI quiz feedback opt-out toggle is in Settings, disabled for guests (item 51)', async ({ page }) => {
  await seedLibrary(page);
  const toggle = page.locator('#ai-feedback-optout');
  await expect(toggle).toHaveCount(1);
  await expect(toggle).toBeDisabled();
  await expect(page.locator('#settings-modal')).toContainText('AI quiz feedback');
});
