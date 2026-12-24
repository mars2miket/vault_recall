// @ts-check
const { test, expect } = require('@playwright/test');

// Bulk delete, duplicate-name guard, folder persistence, and Home
// breadcrumb leaving a deck/note tile route. Guest, local only.
test.use({ serviceWorkers: 'block' });

async function seed(page) {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    localStorage.setItem('vault-recall:activeList', JSON.stringify('Alpha Deck'));
    localStorage.setItem('vault-recall:lists', JSON.stringify({
      'Alpha Deck': 'Hola\tHello',
      'Beta Deck': 'Gracias\tThanks',
      'Gamma Deck': 'Si\tYes',
    }));
    localStorage.setItem('vault-recall:rows', JSON.stringify([{ a: 'Hola', b: 'Hello' }]));
    localStorage.setItem('vault-recall:notes', JSON.stringify({
      '__DEFAULT_NOTE__': 'Click Play to hear your notes read aloud.',
      'First Note': 'note body one',
      'Second Note': 'note body two',
    }));
  });
  await page.setViewportSize({ width: 1280, height: 800 });
}

async function submitPrompt(page, value) {
  const input = page.locator('#confirm-modal-input');
  await expect(input).toBeVisible();
  await input.fill(value);
  await page.locator('#confirm-modal-ok').click();
}

test('bulk delete decks and notes from Organize mode', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  await page.waitForFunction(() => document.querySelector('#library-select-mode'));
  await page.evaluate(() => document.querySelector('#library-select-mode').click());
  const del = page.locator('#library-bulk-delete');
  await expect(del).toBeVisible();
  await expect(del).toBeDisabled();
  // No Decks/Notes heading in the left nav.
  await expect(page.locator('#library-title')).toHaveCount(0);
  // Delete selected sits level with Move selected, same font size.
  const move = page.locator('#library-bulk-move');
  const moveBox = await move.boundingBox();
  const delBox = await del.boundingBox();
  expect(Math.abs(moveBox.y - delBox.y)).toBeLessThan(2);
  const fonts = await page.evaluate(() => [
    getComputedStyle(document.querySelector('#library-bulk-move')).fontSize,
    getComputedStyle(document.querySelector('#library-bulk-delete')).fontSize,
  ]);
  expect(fonts[0]).toBe(fonts[1]);
  await page.locator('.library-item', { hasText: 'Beta Deck' })
    .locator('.library-select-check').check();
  await page.locator('.library-item', { hasText: 'Gamma Deck' })
    .locator('.library-select-check').check();
  await expect(del).toBeEnabled();
  await del.click();
  await expect(page.locator('#confirm-modal-message'))
    .toContainText('Delete 2 selected item(s)?');
  await page.locator('#confirm-modal-ok').click();
  await expect.poll(() => page.evaluate(() =>
    Object.keys(window.getState().lists))).toEqual(['Alpha Deck']);

  await page.locator('.seg-btn[data-mode="notes"]').click();
  await page.locator('.library-item', { hasText: 'Second Note' })
    .locator('.library-select-check').check();
  await del.click();
  await page.locator('#confirm-modal-ok').click();
  await expect.poll(() => page.evaluate(() =>
    Object.keys(window.getState().notes).sort()))
    .toEqual(['First Note', '__DEFAULT_NOTE__']);
});

test('duplicate deck and note names are blocked, including Sample names', async ({ page }) => {
  await seed(page);
  await page.goto('/');

  // New deck named like an existing deck (different case).
  await page.evaluate(() => window.listActions.create());
  await submitPrompt(page, 'alpha deck');
  await expect(page.locator('#confirm-modal-message'))
    .toContainText('A deck with that name already exists.');
  await page.locator('#confirm-modal-ok').click();
  expect(await page.evaluate(() => Object.keys(window.getState().lists).length)).toBe(3);

  // New note named like the default note's display name.
  await page.locator('.seg-btn[data-mode="notes"]').click();
  await page.evaluate(() => window.noteActions.create());
  await submitPrompt(page, 'Sample Notes');
  await expect(page.locator('#confirm-modal-message'))
    .toContainText('A note with that name already exists.');
  await page.locator('#confirm-modal-ok').click();
  const noteNames = await page.evaluate(() => Object.keys(window.getState().notes));
  expect(noteNames.filter((n) => n === 'Sample Notes')).toHaveLength(0);

  // Rename a deck onto an existing deck name (different case).
  await page.locator('.seg-btn[data-mode="lists"]').click();
  await page.evaluate(() => {
    window.setState({ activeList: 'Beta Deck' });
    window.listActions.rename();
  });
  await submitPrompt(page, 'ALPHA DECK');
  await expect(page.locator('#confirm-modal-message'))
    .toContainText('A deck with that name already exists.');
  await page.locator('#confirm-modal-ok').click();
  expect(await page.evaluate(() =>
    Object.keys(window.getState().lists).sort()))
    .toEqual(['Alpha Deck', 'Beta Deck', 'Gamma Deck']);

  // Rename a note onto the default note's display name.
  await page.locator('.seg-btn[data-mode="notes"]').click();
  await page.evaluate(() => {
    window.setState({ activeNote: 'First Note' });
    window.noteActions.rename();
  });
  await submitPrompt(page, 'sample notes');
  await expect(page.locator('#confirm-modal-message'))
    .toContainText('A note with that name already exists.');
  await page.locator('#confirm-modal-ok').click();
  expect(await page.evaluate(() =>
    Object.keys(window.getState().notes).sort()))
    .toEqual(['First Note', 'Second Note', '__DEFAULT_NOTE__']);
});

test('folder collapsed state persists across reload', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  await page.waitForFunction(() => window.libraryOrg);
  await page.evaluate(() => {
    window.libraryOrg.save({
      folders: [{ id: 'folder-1', kind: 'deck', name: 'Study', parent_id: null }],
      tags: [],
      decks: { 'Alpha Deck': { folder_id: 'folder-1', tags: [], is_favorite: false, archived_at: null } },
      notes: {},
    });
    window.dispatchEvent(new Event('cloud-hydrated'));
  });
  const heading = page.locator('.library-folder-heading', { hasText: 'Study' });
  await expect(heading).toBeVisible();
  await expect(page.locator('.library-item', { hasText: 'Alpha Deck' })).toHaveCount(0);
  await heading.click();
  await expect(page.locator('.library-item', { hasText: 'Alpha Deck' })).toBeVisible();
  await heading.click();
  await expect(page.locator('.library-item', { hasText: 'Alpha Deck' })).toHaveCount(0);
  await page.reload();
  await page.waitForFunction(() => window.libraryOrg);
  await page.evaluate(() => window.dispatchEvent(new Event('cloud-hydrated')));
  await expect(page.locator('.library-folder-heading', { hasText: 'Study' }))
    .toContainText('▸');
  await expect(page.locator('.library-item', { hasText: 'Alpha Deck' })).toHaveCount(0);
});

test('Home breadcrumb leaves a note and a deck tile route', async ({ page }) => {
  await seed(page);
  await page.goto('/#/notes/First%20Note');
  await expect(page.locator('#active-item-title')).toContainText('First Note');
  await page.locator('#app-breadcrumbs .breadcrumb-crumb').first().click();
  await expect.poll(() => page.evaluate(() => window.getState().viewMode)).toBe('lists');
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#/decks');

  await page.goto('/#/decks/Beta%20Deck');
  await expect(page.locator('#active-item-title')).toContainText('Beta Deck');
  await page.locator('#app-breadcrumbs .breadcrumb-crumb').first().click();
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#/decks');
  await expect.poll(() => page.evaluate(() => window.getState().viewMode)).toBe('lists');
});
