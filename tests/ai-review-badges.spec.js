// @ts-check
const { test, expect } = require('@playwright/test');

// AI deck-review slice 2: library badges + folder order.
// Supabase is mocked: seeded session, consent 2026-12.4, RPC statuses.
test.use({ serviceWorkers: 'block' });

const TEST_USER = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'badge-test@example.com',
  aud: 'authenticated',
  role: 'authenticated',
};

const STATUSES = [
  { deck_title: 'Reviewed Deck', status: 'ai_consensus', priority: 'normal', created_at: '2026-12-18T12:00:00Z' },
  { deck_title: 'Pending Deck', status: 'pending_human', priority: 'normal', created_at: '2026-12-18T12:00:00Z' },
  { deck_title: 'Wide Gap Deck', status: 'pending_human', priority: 'high', created_at: '2026-12-18T12:00:00Z' },
  // 'Plain Deck' intentionally absent: unreviewed, must show no badge.
];

test.beforeEach(async ({ page }) => {
  await page.addInitScript((user) => {
    localStorage.setItem('vault-recall:supabase-auth', JSON.stringify({
      access_token: 'test-access-token',
      refresh_token: 'test-refresh-token',
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user,
    }));
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    localStorage.setItem('vault-recall:language', 'EN');
    localStorage.setItem('vault-recall:viewMode', JSON.stringify('lists'));
    localStorage.setItem('vault-recall:activeList', JSON.stringify('Plain Deck'));
    const card = 'Term\tDefinition';
    localStorage.setItem('vault-recall:lists', JSON.stringify({
      'Plain Deck': card,
      'Reviewed Deck': card,
      'Pending Deck': card,
      'Wide Gap Deck': card,
      'Filed Deck': card,
    }));
    localStorage.setItem('vault-recall:rows', JSON.stringify([{ a: 'Term', b: 'Definition' }]));
  }, TEST_USER);

  await page.route('**/auth/v1/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(TEST_USER) }));
  await page.route('**/rest/v1/user_consents*', (route) =>
    route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify([{ policy_version: '2026-12.4', privacy_accepted_at: '2026-12-18T00:00:00Z' }]),
    }));
  await page.route('**/rest/v1/rpc/get_my_ai_deck_review_statuses*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(STATUSES) }));
  for (const table of ['decks', 'list_rows', 'notes', 'test_results', 'profiles']) {
    await page.route(`**/rest/v1/${table}*`, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  }
});

function row(page, name) {
  return page.locator('.library-item', { has: page.locator('.library-item-name', { hasText: name }) });
}

test('badges show by status; unreviewed deck stays blank', async ({ page }) => {
  await page.goto('/');
  await expect(row(page, 'Reviewed Deck').locator('.ai-review-badge-reviewed')).toHaveText('AI reviewed');
  await expect(row(page, 'Pending Deck').locator('.ai-review-badge-pending')).toHaveText('Pending human');
  await expect(row(page, 'Wide Gap Deck').locator('.ai-review-badge-priority')).toHaveText('Priority review');
  await expect(row(page, 'Wide Gap Deck')).toContainText('Wide gap in AI panel review');
  await expect(row(page, 'Plain Deck').locator('.ai-review-badge')).toHaveCount(0);
});

test('folders render above unfiled decks', async ({ page }) => {
  await page.goto('/');
  await expect(row(page, 'Filed Deck')).toBeVisible();
  await page.evaluate(() => {
    const folder = window.libraryOrg.createFolder('deck', 'AI');
    window.libraryOrg.setItem('deck', 'Filed Deck', { folder_id: folder.id });
    window.dispatchEvent(new CustomEvent('language-changed'));
  });
  const names = await page.locator('#library-list .library-folder-name, #library-list .library-item-name')
    .allTextContents();
  expect(names.indexOf('AI')).toBeGreaterThanOrEqual(0);
  expect(names.indexOf('AI')).toBeLessThan(names.indexOf('Plain Deck'));
  expect(names.indexOf('Filed Deck')).toBeLessThan(names.indexOf('Plain Deck'));
});
