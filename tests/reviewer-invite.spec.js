// @ts-check
const { test, expect } = require('@playwright/test');
const { bootApp, revealWorkspace } = require('./helpers');

// Reviewer invite UI tests. Supabase and the invite Edge Function are
// fully mocked; no email is sent and the live database is never touched.

test.use({ serviceWorkers: 'block' });

const USER = {
  id: '00000000-0000-4000-8000-000000000101',
  email: 'invite-admin@example.com',
  aud: 'authenticated',
  role: 'authenticated',
};
const INVITED_ID = '00000000-0000-4000-8000-000000000102';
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
    localStorage.setItem('vault-recall:activeList', JSON.stringify('Test Deck'));
    localStorage.setItem('vault-recall:lists', JSON.stringify({
      'Test Deck': 'Term one\tDefinition one\nTerm two\tDefinition two',
    }));
    localStorage.setItem('vault-recall:rows', JSON.stringify([
      { a: 'Term one', b: 'Definition one' },
      { a: 'Term two', b: 'Definition two' },
    ]));
  }, USER);
}

async function mockSupabase(page, calls, isAdmin) {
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
    body: JSON.stringify([
      { id: 'row-1', list_id: DECK_ID, a: 'Term one', b: 'Definition one', row_order: 0 },
      { id: 'row-2', list_id: DECK_ID, a: 'Term two', b: 'Definition two', row_order: 1 },
    ]),
  }));
  for (const table of ['notes', 'test_results']) {
    await page.route(`**/rest/v1/${table}*`, (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: '[]',
    }));
  }
  await page.route('**/functions/v1/invite-reviewer', async (route) => {
    calls.push({ name: 'invite-reviewer', body: route.request().postDataJSON() });
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ reviewer_id: INVITED_ID, status: 'invited', email: 'expert@example.com' }),
    });
  });
  await page.route('**/functions/v1/review-deck', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ status: 'received', review_id: 'ai-1' }),
  }));
  await page.route('**/rest/v1/rpc/*', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    const body = route.request().postDataJSON() || {};
    calls.push({ name, body });
    let result = null;
    if (name === 'is_reviewer_invite_admin') result = isAdmin;
    if (name === 'list_assignable_deck_reviewers') result = [];
    if (name === 'list_unassigned_deck_reviews') result = [];
    if (name === 'list_reviewer_invites') {
      result = [{
        id: 'invite-1', email: 'expert@example.com', deck_name: 'Test Deck',
        subject_scope: 'testing',
        qualification_basis: 'Subject expert for workflow validation.',
        reviewer_id: INVITED_ID, status: 'sent',
        sent_at: new Date().toISOString(),
      }];
    }
    if (name === 'submit_deck_review') {
      result = {
        id: '00000000-0000-4000-8000-000000000301',
        deck_id: body.p_deck_id,
        reviewer_id: body.p_reviewer_id,
        deck_name: body.p_deck_name,
        cards: body.p_cards,
        content_hash: body.p_content_hash,
        status: 'pending_review',
        submitted_at: new Date().toISOString(),
      };
    }
    if (name.startsWith('list_')) result = result ?? [];
    await route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify(result),
    });
  });
}

async function openReview(page) {
  await bootApp(page);
  await revealWorkspace(page);
  await page.locator('#mgmt-menu-btn').click();
  await page.locator('#deck-review-open-btn').click();
  await expect(page.locator('#deck-review-modal')).toHaveClass(/visible/);
  await expect(page.locator('#deck-review-current')).toContainText('Test Deck');
}

// Invite form and invite tracking live on the Admin actions screen.
async function openReviewAdmin(page) {
  await openReview(page);
  await page.getByRole('button', { name: 'Admin actions ›' }).click();
  await expect(page.locator('#deck-review-admin-view')).toBeVisible();
}

test('admin can invite a reviewer and assign the current deck', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, true);
  await openReviewAdmin(page);

  await expect(page.locator('#deck-review-invite-section')).toBeVisible();
  await page.locator('#deck-review-invite-email').fill('expert@example.com');
  await page.locator('#deck-review-invite-scope').fill('testing');
  await page.locator('#deck-review-invite-basis').fill('Subject expert for workflow validation.');
  await page.locator('#deck-review-invite-submit').click();

  await expect(page.locator('#deck-review-status'))
    .toContainText('Invite sent and deck assigned for review.');
  const invite = calls.find((c) => c.name === 'invite-reviewer');
  expect(invite.body.email).toBe('expert@example.com');
  expect(invite.body.deck_name).toBe('Test Deck');
  const submit = calls.find((c) => c.name === 'submit_deck_review');
  expect(submit.body.p_reviewer_id).toBe(INVITED_ID);
  expect(submit.body.p_deck_id).toBe(DECK_ID);
});

test('admin sees invite tracking and can resend', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, true);
  await openReviewAdmin(page);

  await page.getByRole('button', { name: 'Invite tracking ›' }).click();
  await expect(page.locator('#deck-review-invites')).toContainText('expert@example.com');
  await expect(page.locator('#deck-review-invites')).toContainText('sent');
  await page.locator('#deck-review-invites').getByRole('button', { name: 'Resend' }).click();
  await expect(page.locator('#deck-review-status')).toContainText('Invite resent');
  const invites = calls.filter((c) => c.name === 'invite-reviewer');
  expect(invites).toHaveLength(1);
  expect(invites[0].body.email).toBe('expert@example.com');
  expect(invites[0].body.deck_name).toBeNull();
  // Resend does not assign a deck.
  expect(calls.some((c) => c.name === 'submit_deck_review')).toBe(false);
  await page.locator('#deck-review-view-invites [data-review-back]').click();
  await expect(page.locator('#deck-review-admin-view')).toBeVisible();
  await expect(page.locator('#deck-review-invite-section')).toBeVisible();
});

test('non-admin sees Admin actions read-only, invite disabled', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, false);
  await openReview(page);
  // Item 73: Admin actions is visible to signed-in users, but
  // non-admin controls are disabled and admin data is not loaded.
  await page.getByRole('button', { name: 'Admin actions ›' }).click();
  await expect(page.locator('#deck-review-admin-view')).toBeVisible();
  await expect(page.locator('#deck-review-invite-submit')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Invite tracking ›' })).toBeVisible();
});

test('forgot password button is on the sign-in form', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, false);
  await bootApp(page);
  await expect(page.locator('#cloud-forgot-password')).toHaveCount(1);
});

test('script in subject scope or qualification basis is blocked inline', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, true);
  await openReviewAdmin(page);
  await page.locator('#deck-review-invite-email').fill('expert@example.com');
  await page.locator('#deck-review-invite-scope').fill('<script>alert("subjectScope")</script>');
  await page.locator('#deck-review-invite-basis').fill('Subject expert.');
  await page.locator('#deck-review-invite-submit').click();
  await expect(page.locator('#deck-review-invite-scope-error')).toContainText('illegal characters');
  expect(calls.some((c) => c.name === 'invite-reviewer')).toBe(false);

  await page.locator('#deck-review-invite-scope').fill('testing');
  await page.locator('#deck-review-invite-basis').fill('<script>alert("qualifications")</script>');
  await page.locator('#deck-review-invite-submit').click();
  await expect(page.locator('#deck-review-invite-basis-error')).toContainText('illegal characters');
  expect(calls.some((c) => c.name === 'invite-reviewer')).toBe(false);
});
