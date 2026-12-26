// @ts-check
const { test, expect } = require('@playwright/test');
const { revealWorkspace } = require('./helpers');

// Privacy policy email: admin trigger, duplicate prevention surfaced
// as already-notified, status line, non-admin read-only.
// Supabase and the Edge Function are fully mocked.

test.use({ serviceWorkers: 'block' });

const USER = {
  id: '00000000-0000-4000-8000-000000000101',
  email: 'privacy-email-test@example.com',
  aud: 'authenticated',
  role: 'authenticated',
};
const DECK_ID = '00000000-0000-4000-8000-000000000201';

async function seed(page) {
  await page.addInitScript((user) => {
    localStorage.setItem('vault-recall:supabase-auth', JSON.stringify({
      access_token: 'test-token',
      refresh_token: 'test-refresh',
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

async function mockSupabase(page, state, isAdmin) {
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
  await page.route('**/functions/v1/notify-privacy-policy', async (route) => {
    state.calls.push(route.request().postDataJSON());
    if (!isAdmin) {
      return route.fulfill({
        status: 403, contentType: 'application/json',
        body: JSON.stringify({ error: 'Only an administrator can send the privacy policy notification.' }),
      });
    }
    if (state.sent) {
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          alreadyNotified: true, policyVersion: '2026-12.5',
          recipientCount: 3, sentCount: 3, failedCount: 0,
        }),
      });
    }
    state.sent = true;
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        alreadyNotified: false, policyVersion: '2026-12.5', status: 'completed',
        recipientCount: 3, sentCount: 3, failedCount: 0,
      }),
    });
  });
  await page.route('**/rest/v1/rpc/*', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    let result = null;
    if (name === 'is_reviewer_invite_admin') result = isAdmin;
    if (name === 'list_assignable_deck_reviewers') result = [];
    if (name === 'list_reviewer_invites') result = [];
    if (name === 'list_unassigned_deck_reviews') result = [];
    if (name === 'list_assigned_deck_reviews_admin') result = [];
    if (name === 'list_my_deck_review_requests') result = [];
    if (name === 'list_assigned_deck_review_requests') result = [];
    if (name === 'list_my_deck_review_notifications') result = [];
    if (name === 'get_privacy_policy_notification_status') {
      result = state.sent ? {
        policyVersion: '2026-12.5', status: 'completed',
        recipientCount: 3, sentCount: 3, failedCount: 0,
      } : null;
    }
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

test('admin emails privacy update once, second click is already notified', async ({ page }) => {
  const state = { sent: false, calls: [] };
  await seed(page);
  await mockSupabase(page, state, true);
  await openAdmin(page);

  const btn = page.locator('#deck-review-privacy-email-submit');
  await expect(btn).toBeEnabled();
  await expect(page.locator('#deck-review-privacy-email-status'))
    .toContainText('No privacy policy email has been sent yet.');

  await btn.click();
  await expect(page.locator('#deck-review-privacy-email-status'))
    .toContainText('emailed to 3 of 3 accounts');
  expect(state.calls).toEqual([{ policy_version: '2026-12.5' }]);

  await btn.click();
  await expect(page.locator('#deck-review-privacy-email-status'))
    .toContainText('was already emailed');
});

test('non-admin sees privacy email button disabled', async ({ page }) => {
  const state = { sent: false, calls: [] };
  await seed(page);
  await mockSupabase(page, state, false);
  await openAdmin(page);
  await expect(page.locator('#deck-review-privacy-email-submit')).toBeDisabled();
  expect(state.calls).toHaveLength(0);
});
