// @ts-check
const { test, expect } = require('@playwright/test');
const fs = require('fs');

test.use({ serviceWorkers: 'block' });

async function seedGuest(page) {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    localStorage.setItem('vault-recall:activeList', JSON.stringify('Test Deck'));
    localStorage.setItem('vault-recall:lists', JSON.stringify({
      'Test Deck': 'Term one\tDefinition one\n=2+2\tFormula cell',
      'Second Deck': 'Xin chào\tHello',
    }));
    localStorage.setItem('vault-recall:rows', JSON.stringify([
      { a: 'Term one', b: 'Definition one' },
      { a: '=2+2', b: 'Formula cell' },
    ]));
    localStorage.setItem('vault-recall:notes', JSON.stringify({
      'My Note': 'Note body, with "quotes"',
    }));
    localStorage.setItem('vault-recall:activeNote', JSON.stringify('My Note'));
  });
}

async function downloadFromSettings(page, buttonId) {
  await page.goto('/');
  await page.locator('#settings-toggle').click();
  await expect(page.locator('#settings-modal')).toHaveClass(/visible/);
  await expect(page.locator('#export-all-csv')).toBeVisible();
  await expect(page.locator('#export-all-json')).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator(buttonId).click(),
  ]);
  const path = await download.path();
  return { name: download.suggestedFilename(), text: fs.readFileSync(path, 'utf8') };
}

test('export all data as CSV with formula cells sanitized', async ({ page }) => {
  await seedGuest(page);
  const { name, text } = await downloadFromSettings(page, '#export-all-csv');
  expect(name).toMatch(/^vault-recall-export-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(text).toContain('"type","deck_or_note","front","back_or_content"');
  expect(text).toContain('"deck","Test Deck","Term one","Definition one"');
  expect(text).toContain('"deck","Second Deck","Xin chào","Hello"');
  expect(text).toContain('"note","My Note","","Note body, with ""quotes"""');
  // Formula injection neutralized with an apostrophe prefix.
  expect(text).toContain('"\'=2+2"');
  expect(text).not.toContain(',"=2+2"');
});

test('export all data as JSON for restore', async ({ page }) => {
  await seedGuest(page);
  const { name, text } = await downloadFromSettings(page, '#export-all-json');
  expect(name).toMatch(/^vault-recall-export-\d{4}-\d{2}-\d{2}\.json$/);
  const data = JSON.parse(text);
  expect(data.app).toBe('Vault Recall');
  expect(data.decks).toContainEqual({
    name: 'Test Deck',
    rows: [
      { front: 'Term one', back: 'Definition one' },
      { front: '=2+2', back: 'Formula cell' },
    ],
  });
  expect(data.decks).toContainEqual({
    name: 'Second Deck',
    rows: [{ front: 'Xin chào', back: 'Hello' }],
  });
  expect(data.notes).toContainEqual({ name: 'My Note', content: 'Note body, with "quotes"' });
});
