// @ts-check
const { test, expect } = require('@playwright/test');
const { revealWorkspace } = require('./helpers');

// Access matrix: basic roles documented in Admin actions, role
// reported by get_my_access_capabilities, admin controls enabled
// only for admins, guests see basic-roles line on governance.
// Supabase is fully mocked.

test.use({ serviceWorkers: 'block' });

const USER = {
  id: '00000000-0000-4000-8000-000000000101',
  email: 'access-matrix-test@example.com',
  aud: 'authenticated',
  role: 'authenticated',
};
const DECK_ID = '00000000-0000-4000-8000-000000000201';

async function seed(page) {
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
    localStorage.setItem('vault-recall:activeList', JSON.stringify('Test Deck'));
    localStorage.setItem('vault-recall:lists', JSON.stringify({
      'Test Deck': 'Term one\tDefinition one',
    }));
    localStorage.setItem('vault-recall:rows', JSON.stringify([
      { a: 'Term one', b: 'Definition one' },
    ]));
  }, USER);
}

async function mockSupabase(page, role) {
  const isAdmin = role === 'admin';
  await page.route('**/auth/v1/**', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(USER),
  }));
  await page.route('**/rest/v1/profiles*', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ first_name: 'Test', last_name: 'User', avatar_url: null }),
  }));
  await page.route('**/rest/v1/user_consents*', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify([{ policy_version: '2026-12.5' }]),
  }));
  await page.route('**/rest/v1/decks*', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify([{ id: DECK_ID, name: 'Test Deck', updated_at: new Date().toISOString() }]),
  }));
  await page.route('**/rest/v1/list_rows*', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify([{ id: 'row-1', list_id: DECK_ID, a: 'Term one', b: 'Definition one', row_order: 0 }]),
  }));
  for (const table of ['notes', 'test_results']) {
    await page.route(`**/rest/v1/${table}*`, (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: '[]',
    }));
  }
  await page.route('**/rest/v1/rpc/*', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    let result = null;
    if (name === 'is_reviewer_invite_admin') result = isAdmin;
    if (name === 'get_my_access_capabilities') {
      result = {
        role,
        isAdmin,
        isReviewer: role === 'reviewer' || isAdmin,
        capabilities: {
          localDecksNotes: true,
          cloudSyncOwnRows: true,
          aiFeedbackAndPanel: true,
          submitForReview: true,
          reviewAssignedDecks: role !== 'user',
          inviteAssignUnassign: isAdmin,
          sendPrivacyPolicyEmail: isAdmin,
        },
      };
    }
    if (name.startsWith('list_')) result = [];
    await route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify(result),
    });
  });
}

async function openAdmin(page) {
  await page.goto('/#/decks');
  const dismiss = page.locator('#onboarding-dismiss');
  if (await dismiss.isVisible().catch(() => false)) await dismiss.click();
  await revealWorkspace(page);
  await page.locator('#mgmt-menu-btn').click();
  await page.locator('#deck-review-open-btn').click();
  await expect(page.locator('#deck-review-modal')).toHaveClass(/visible/);
  await page.getByRole('button', { name: 'Admin actions ›' }).click();
  await expect(page.locator('#deck-review-admin-view')).toBeVisible();
}

test('admin sees access matrix, own role, and enabled admin controls', async ({ page }) => {
  await seed(page);
  await mockSupabase(page, 'admin');
  await openAdmin(page);

  const matrix = page.locator('#deck-review-access-matrix');
  await expect(matrix).toBeVisible();
  await expect(matrix).toContainText('Cloud sync, own rows only');
  await expect(matrix).toContainText('Send privacy policy email');
  await expect(matrix).toContainText('Assigned only');
  await expect(page.locator('#deck-review-access-matrix-you'))
    .toContainText('Your access: Admin');
  await expect(page.locator('#deck-review-privacy-email-submit')).toBeEnabled();
  await expect(page.locator('#deck-review-invite-submit')).toBeEnabled();
});

test('reviewer sees matrix read-only with reviewer role', async ({ page }) => {
  await seed(page);
  await mockSupabase(page, 'reviewer');
  await openAdmin(page);

  await expect(page.locator('#deck-review-access-matrix')).toBeVisible();
  await expect(page.locator('#deck-review-access-matrix-you'))
    .toContainText('Your access: Reviewer');
  await expect(page.locator('#deck-review-privacy-email-submit')).toBeDisabled();
  await expect(page.locator('#deck-review-invite-submit')).toBeDisabled();
});

test('plain user sees matrix read-only with user role', async ({ page }) => {
  await seed(page);
  await mockSupabase(page, 'user');
  await openAdmin(page);

  await expect(page.locator('#deck-review-access-matrix-you'))
    .toContainText('Your access: User');
  await expect(page.locator('#deck-review-privacy-email-submit')).toBeDisabled();
  await expect(page.locator('#deck-review-invite-email')).toBeDisabled();
});

test('guest governance page states basic roles and no AI for guests', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
  });
  await page.route('**/rest/v1/rpc/**', (route) => route.abort());
  await page.goto('/#/ai-governance');
  const controls = page.locator('#governance-workspace .gov-card').first();
  await expect(controls).toContainText('Controls');
  await controls.locator('.gov-card-head').click();
  await expect(controls.locator('.gov-card-body'))
    .toContainText('Basic roles only');
  await expect(controls.locator('.gov-card-body'))
    .toContainText('guest (device only, no AI)');
});
