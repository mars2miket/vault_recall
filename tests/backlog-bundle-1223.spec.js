// @ts-check
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

// 2026-12-23 backlog bundle: folder persistence across sign-out,
// Home on mobile, move-to-folder order/style, playback padding,
// set-password eye, privacy email full policy body.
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
    localStorage.setItem('vault-recall:rows', JSON.stringify([{ a: 'Hola', b: 'Hello' }]));
    localStorage.setItem('vault-recall:notes', JSON.stringify({
      '__DEFAULT_NOTE__': 'Click Play to hear your notes read aloud.',
      'First Note': 'note body one',
    }));
  });
}

async function seedFolders(page) {
  await page.waitForFunction(() => window.libraryOrg);
  await page.evaluate(() => {
    window.libraryOrg.save({
      folders: [
        { id: 'f-vr', kind: 'deck', name: 'VR', parent_id: null },
        { id: 'f-ai', kind: 'deck', name: 'AI', parent_id: null },
        { id: 'f-job', kind: 'deck', name: 'Jobbing', parent_id: null },
      ],
      tags: [],
      decks: { 'Alpha Deck': { folder_id: 'f-ai', tags: [], is_favorite: false, archived_at: null } },
      notes: {},
    });
    window.dispatchEvent(new Event('cloud-hydrated'));
  });
}

test('folders default closed, explicit state uses identity key only, and expand persists', async ({ page }) => {
  await seed(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await seedFolders(page);
  const heading = page.locator('.library-folder-heading', { hasText: 'AI' });
  await expect(heading).toBeVisible();
  // No saved choice means closed.
  await expect(page.locator('.library-item', { hasText: 'Alpha Deck' })).toHaveCount(0);
  await heading.click();
  await expect(page.locator('.library-item', { hasText: 'Alpha Deck' })).toBeVisible();
  await heading.click();
  await expect(page.locator('.library-item', { hasText: 'Alpha Deck' })).toHaveCount(0);
  // Identity-only persistence: guest writes only the guest folderState key.
  const keys = await page.evaluate(() => ({
    guest: JSON.parse(localStorage.getItem('vault-recall:folderState:guest') || 'null'),
    legacy: localStorage.getItem('vault-recall:collapsedFolders'),
  }));
  expect(keys.guest.states['deck:ai']).toBe('closed');
  expect(keys.legacy).toBeNull();
  await page.reload();
  await page.waitForFunction(() => window.libraryOrg);
  await page.evaluate(() => window.dispatchEvent(new Event('cloud-hydrated')));
  await expect(page.locator('.library-folder-heading', { hasText: 'AI' })).toContainText('▸');
  await expect(page.locator('.library-item', { hasText: 'Alpha Deck' })).toHaveCount(0);
  // Expanding persists the explicit open choice for the guest identity.
  await page.locator('.library-folder-heading', { hasText: 'AI' }).click();
  await expect(page.locator('.library-item', { hasText: 'Alpha Deck' })).toBeVisible();
  const after = await page.evaluate(() => [
    JSON.parse(localStorage.getItem('vault-recall:folderState:guest') || 'null'),
    localStorage.getItem('vault-recall:collapsedFolders'),
  ]);
  expect(after[0].states['deck:ai']).toBe('open');
  expect(after[1]).toBeNull();
  await page.reload();
  await page.waitForFunction(() => window.libraryOrg);
  await page.evaluate(() => window.dispatchEvent(new Event('cloud-hydrated')));
  await expect(page.locator('.library-item', { hasText: 'Alpha Deck' })).toBeVisible();
});

test('move-to-folder list is alphabetical with purple folder icons', async ({ page }) => {
  await seed(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await seedFolders(page);
  await page.evaluate(() => document.querySelector('#library-select-mode').click());
  await page.locator('.library-item', { hasText: 'Beta Deck' })
    .locator('.library-select-check').check();
  await page.locator('#library-bulk-move').click();
  const dests = page.locator('#library-move-choices .library-move-dest');
  await expect(dests).toHaveCount(4); // Remove from folder + 3 folders
  const labels = await dests.allTextContents();
  expect(labels.map((s) => s.trim())).toEqual(
    ['Remove from folder', 'AI', 'Jobbing', 'VR']);
  // Folder rows carry the purple SVG, not the yellow emoji.
  await expect(dests.nth(1).locator('svg.library-folder-svg')).toHaveCount(1);
  expect(labels.join(' ')).not.toContain('📁');
});

test('mobile Home reopens Decks list and list clears playback bar', async ({ page }) => {
  await seed(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/notes/First%20Note');
  await expect(page.locator('#active-item-title')).toContainText('First Note');
  await page.evaluate(() => {
    document.getElementById('library-sidebar').classList.add('library-collapsed');
  });
  await page.locator('#app-breadcrumbs .breadcrumb-crumb').first().click();
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#/decks');
  await expect.poll(() => page.evaluate(() =>
    document.getElementById('library-sidebar').classList.contains('library-collapsed')))
    .toBe(false);
  const pad = await page.evaluate(() =>
    parseFloat(getComputedStyle(document.querySelector('.library-list')).paddingBottom));
  expect(pad).toBeGreaterThanOrEqual(80);
});

test('set-password screen has a working show-password eye', async ({ page }) => {
  await seed(page);
  await page.route('**/auth/v1/**', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify(route.request().url().includes('/user')
      ? { id: '00000000-0000-4000-8000-000000000101', email: 'a@example.com', aud: 'authenticated', role: 'authenticated' }
      : { access_token: 'eyJhbGciOiAibm9uZSIsICJ0eXAiOiAiSldUIn0.eyJzdWIiOiAiMDAwMDAwMDAtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMTAxIiwgImV4cCI6IDQxMDI0NDQ4MDAsICJhdWQiOiAiYXV0aGVudGljYXRlZCIsICJyb2xlIjogImF1dGhlbnRpY2F0ZWQifQ.test', refresh_token: 'test', token_type: 'bearer', expires_in: 3600,
          user: { id: '00000000-0000-4000-8000-000000000101', email: 'a@example.com' } }),
  }));
  await page.goto('/#access_token=eyJhbGciOiAibm9uZSIsICJ0eXAiOiAiSldUIn0.eyJzdWIiOiAiMDAwMDAwMDAtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMTAxIiwgImV4cCI6IDQxMDI0NDQ4MDAsICJhdWQiOiAiYXV0aGVudGljYXRlZCIsICJyb2xlIjogImF1dGhlbnRpY2F0ZWQifQ.test&refresh_token=test&type=invite');
  const input = page.locator('#set-password-input');
  await expect(input).toBeVisible();
  await input.fill('secret-password');
  await expect(input).toHaveAttribute('type', 'password');
  await page.locator('#set-password-eye').click();
  await expect(input).toHaveAttribute('type', 'text');
  await expect(page.locator('#set-password-eye')).toHaveAttribute('aria-label', 'Hide password');
  await page.locator('#set-password-eye').click();
  await expect(input).toHaveAttribute('type', 'password');
});

test('privacy email function embeds the full policy, not only a link', async () => {
  const src = fs.readFileSync(path.join(__dirname, '..',
    'supabase/functions/notify-privacy-policy/index.ts'), 'utf8');
  expect(src).toContain('POLICY_TEXT');
  expect(src).toContain('1. Information We Collect and Store');
  expect(src).toContain('8. Changes to This Policy');
  expect(src).toContain('Full Privacy Policy');
  expect(src).toContain('Read it online');
  expect(src).toContain('2026-12.5');
  expect(src).toContain('Authorized auditors');
  expect(src).toContain('earth2mike2010@gmail.com');
});
