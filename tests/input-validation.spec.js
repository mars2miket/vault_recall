// @ts-check
const { test, expect } = require('@playwright/test');
const { bootApp, revealWorkspace } = require('./helpers');

// Cross-field illegal-character sweep: profile names, invite subject
// scope, invite qualification basis, and flagged-question notes.
// Supabase and Edge Functions are fully mocked; no email is sent and
// the live database is never touched. Script payloads must be blocked
// inline, must not reach the network, and must never execute.

test.use({ serviceWorkers: 'block' });

const USER = {
  id: '00000000-0000-4000-8000-000000000101',
  email: 'validation-test@example.com',
  aud: 'authenticated',
  role: 'authenticated',
};
const REVIEWER = {
  user_id: '00000000-0000-4000-8000-000000000102',
  display_name: 'Test Reviewer',
  qualification_basis: 'Test reviewer for workflow validation; not an expert qualification.',
  subject_scopes: ['testing'],
};
const DECK_ID = '00000000-0000-4000-8000-000000000201';
const REQUEST_ID = '00000000-0000-4000-8000-000000000301';
const SCRIPT = '<script>alert("xss")</script>';

function watchDialogs(page) {
  const dialogs = [];
  page.on('dialog', async (dialog) => {
    dialogs.push(dialog.message());
    await dialog.dismiss();
  });
  return dialogs;
}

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
      'Test Deck': 'Term one\tDefinition one\nTerm two\tDefinition two',
    }));
    localStorage.setItem('vault-recall:rows', JSON.stringify([
      { a: 'Term one', b: 'Definition one' },
      { a: 'Term two', b: 'Definition two' },
    ]));
  }, USER);
}

async function mockSupabase(page, calls) {
  let request = null;

  await page.route('**/auth/v1/**', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(USER),
  }));
  await page.route('**/rest/v1/profiles*', async (route) => {
    const method = route.request().method();
    if (method === 'GET') {
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ first_name: 'Test', last_name: 'User', avatar_url: null }),
      });
      return;
    }
    const body = route.request().postDataJSON() || {};
    calls.push({ name: 'profiles-write', method, body });
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        first_name: body.first_name, last_name: body.last_name, avatar_url: null,
      }),
    });
  });
  await page.route('**/rest/v1/user_consents*', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify([{ policy_version: '2026-12.4' }]),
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
  for (const table of ['notes', 'test_results', 'folders', 'tags', 'deck_tags', 'note_tags']) {
    await page.route(`**/rest/v1/${table}*`, (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: '[]',
    }));
  }
  await page.route('**/functions/v1/invite-reviewer', async (route) => {
    calls.push({ name: 'invite-reviewer', body: route.request().postDataJSON() });
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        reviewer_id: REVIEWER.user_id, status: 'invited', email: 'expert@example.com',
      }),
    });
  });
  await page.route('**/functions/v1/review-deck', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ status: 'received', review_id: 'ai-1' }),
  }));
  await page.route('**/functions/v1/notify-review-admin', async (route) => {
    calls.push({ name: 'notify-review-admin', body: route.request().postDataJSON() });
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ status: 'notified' }),
    });
  });
  await page.route('**/rest/v1/rpc/*', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    const body = route.request().postDataJSON() || {};
    calls.push({ name, body });
    let result = null;

    if (name === 'is_reviewer_invite_admin') result = true;
    if (name === 'list_assignable_deck_reviewers') result = [REVIEWER];
    if (name === 'list_reviewer_invites') result = [];
    if (name === 'list_unassigned_deck_reviews') {
      result = request && request.status === 'pending_assignment' ? [request] : [];
    }
    if (name === 'list_assigned_deck_reviews_admin') {
      result = request && request.status === 'pending_review' ? [request] : [];
    }
    if (name === 'assign_deck_review') {
      request = { ...request, reviewer_id: body.p_reviewer_id, status: 'pending_review' };
      result = request;
    }
    if (name === 'submit_deck_review') {
      request = {
        id: REQUEST_ID,
        deck_id: body.p_deck_id,
        requester_id: USER.id,
        reviewer_id: body.p_reviewer_id,
        deck_name: body.p_deck_name,
        cards: body.p_cards,
        content_hash: body.p_content_hash,
        review_standard_version: body.p_review_standard_version,
        status: body.p_reviewer_id ? 'pending_review' : 'pending_assignment',
        submitted_at: new Date().toISOString(),
        decision_reason: null,
      };
      result = request;
    }
    if (name === 'list_my_deck_review_requests') result = request ? [request] : [];
    if (name === 'list_assigned_deck_review_requests') result = request ? [request] : [];
    if (name === 'list_my_deck_review_notifications') result = [];
    if (name === 'decide_deck_review') {
      request = {
        ...request,
        status: body.p_decision,
        decision_reason: body.p_reason,
        decision_reason_code: body.p_reason_code,
        decided_at: new Date().toISOString(),
        snapshot_id: null,
      };
      result = request;
    }

    await route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify(result),
    });
  });
}

async function openReview(page) {
  await bootApp(page);
  await revealWorkspace(page);
  await page.locator('#mgmt-menu-btn').click();
  await expect(page.locator('#deck-review-open-btn')).toBeVisible();
  await page.locator('#deck-review-open-btn').click();
  await expect(page.locator('#deck-review-modal')).toHaveClass(/visible/);
  await expect(page.locator('#deck-review-current')).toContainText('Test Deck');
}

test('script and illegal characters in profile names are blocked, valid name saves', async ({ page }) => {
  const calls = [];
  const dialogs = watchDialogs(page);
  await seed(page);
  await mockSupabase(page, calls);
  await bootApp(page);

  // Wait for cloud hydration (initials replace Guest) so nav.js has
  // attached the account-indicator handler before clicking; on mobile
  // the button is visible in static HTML before boot finishes.
  await expect(page.locator('#account-indicator')).toHaveText('TU');
  await page.locator('#account-indicator').click();
  await expect(page.locator('#role-modal')).toHaveClass(/visible/);
  await expect(page.locator('#profile-first-name')).toHaveValue('Test');
  await expect(page.locator('#profile-last-name')).toHaveValue('User');

  // Blank name is required-field blocked.
  await page.locator('#profile-first-name').fill('');
  await page.locator('#profile-save').click();
  await expect(page.locator('#profile-status'))
    .toHaveText('First and last name are required.');
  await expect(page.locator('#role-modal')).toHaveClass(/visible/);

  // Script tag in first name is blocked inline, nothing is written.
  await page.locator('#profile-first-name').fill(SCRIPT);
  await page.locator('#profile-save').click();
  await expect(page.locator('#profile-status')).toContainText(
    'Names may use letters, spaces, hyphens, apostrophes, and periods only',
  );
  await expect(page.locator('#role-modal')).toHaveClass(/visible/);
  expect(calls.some((c) => c.name === 'profiles-write')).toBe(false);

  // Illegal character in last name is blocked the same way.
  await page.locator('#profile-first-name').fill('Test');
  await page.locator('#profile-last-name').fill('$');
  await page.locator('#profile-save').click();
  await expect(page.locator('#profile-status')).toContainText(
    'Names may use letters, spaces, hyphens, apostrophes, and periods only',
  );
  expect(calls.some((c) => c.name === 'profiles-write')).toBe(false);

  // Hyphen, apostrophe, and period are legitimate name characters.
  await page.locator('#profile-first-name').fill('Mary-Jane');
  await page.locator('#profile-last-name').fill("O'Brien Jr.");
  await page.locator('#profile-save').click();
  await expect(page.locator('#role-modal')).not.toHaveClass(/visible/);

  const write = calls.find((c) => c.name === 'profiles-write');
  expect(write.body.user_id).toBe(USER.id);
  expect(write.body.first_name).toBe('Mary-Jane');
  expect(write.body.last_name).toBe("O'Brien Jr.");
  expect(calls.some((c) => c.name === 'sync_my_reviewer_name')).toBe(true);
  expect(dialogs).toEqual([]);
});

test('script in invite scope or basis is blocked, valid invite is sent', async ({ page }) => {
  const calls = [];
  const dialogs = watchDialogs(page);
  await seed(page);
  await mockSupabase(page, calls);
  await openReview(page);
  await page.getByRole('button', { name: 'Admin actions ›' }).click();
  await expect(page.locator('#deck-review-admin-view')).toBeVisible();
  await expect(page.locator('#deck-review-invite-section')).toBeVisible();
  await page.locator('#deck-review-invite-email').fill('expert@example.com');

  await page.locator('#deck-review-invite-scope').fill(SCRIPT);
  await page.locator('#deck-review-invite-basis')
    .fill('Subject expert for workflow validation.');
  await page.locator('#deck-review-invite-submit').click();
  await expect(page.locator('#deck-review-invite-scope-error')).toBeVisible();
  await expect(page.locator('#deck-review-invite-scope-error'))
    .toContainText('illegal characters');
  expect(calls.some((c) => c.name === 'invite-reviewer')).toBe(false);
  expect(calls.some((c) => c.name === 'submit_deck_review')).toBe(false);

  await page.locator('#deck-review-invite-scope').fill('AI governance');
  await page.locator('#deck-review-invite-basis').fill(SCRIPT);
  await page.locator('#deck-review-invite-submit').click();
  await expect(page.locator('#deck-review-invite-basis-error')).toBeVisible();
  await expect(page.locator('#deck-review-invite-basis-error'))
    .toContainText('illegal characters');
  expect(calls.some((c) => c.name === 'invite-reviewer')).toBe(false);
  expect(calls.some((c) => c.name === 'submit_deck_review')).toBe(false);

  await page.locator('#deck-review-invite-basis')
    .fill('Subject expert for workflow validation.');
  await page.locator('#deck-review-invite-submit').click();
  await expect(page.locator('#deck-review-status'))
    .toContainText('Invite sent and deck assigned for review.');

  const invite = calls.find((c) => c.name === 'invite-reviewer');
  expect(invite.body.email).toBe('expert@example.com');
  expect(invite.body.subject_scope).toBe('AI governance');
  expect(invite.body.qualification_basis)
    .toBe('Subject expert for workflow validation.');
  expect(dialogs).toEqual([]);
});

test('script in a flagged-question note blocks rejection, corrected note succeeds', async ({ page }) => {
  const calls = [];
  const dialogs = watchDialogs(page);
  await seed(page);
  await mockSupabase(page, calls);
  await openReview(page);

  // Submit, then assign from the queue so the deck is in Decks to review.
  await page.locator('#deck-review-submit').click();
  await expect(page.locator('#deck-review-status'))
    .toContainText('Deck submitted. An admin will assign a reviewer.');
  await page.getByRole('button', { name: 'Admin actions ›' }).click();
  await page.getByRole('button', { name: 'Assignment queue ›' }).click();
  await expect(page.locator('#deck-review-queue')).toContainText('Test Deck');
  await page.locator('#deck-review-queue')
    .getByRole('button', { name: 'Assign reviewer' }).click();
  await expect(page.locator('#deck-review-status')).toContainText('Reviewer assigned');
  await page.locator('#deck-review-view-queue [data-review-back]').click();
  await page.locator('#deck-review-admin-view [data-review-back]').click();
  await page.getByRole('button', { name: 'Decks to review ›' }).click();
  await page.locator('#deck-review-assigned .deck-review-row').click();
  await expect(page.locator('#deck-review-detail')).toContainText('Term one');

  await page.getByRole('button', { name: 'Flag', exact: true }).first().click();
  await page.locator('.deck-review-preview.is-flagged .deck-review-flag-note')
    .fill(SCRIPT);
  await page.locator('#deck-review-detail textarea')
    .fill('Definition one is inaccurate.');
  await page.locator('#deck-review-detail input[type="checkbox"]').check();
  await page.locator('#deck-review-detail select')
    .selectOption('inaccurate_content');
  await page.getByRole('button', { name: 'Reject', exact: true }).click();

  await expect(page.locator('.deck-review-flag-error:visible')).toBeVisible();
  await expect(page.locator('.deck-review-flag-error:visible'))
    .toContainText('illegal characters');
  await expect(page.locator('#deck-review-status-bottom'))
    .toContainText('illegal characters');
  expect(calls.some((c) => c.name === 'decide_deck_review')).toBe(false);

  // Correcting the note unblocks the same decision.
  await page.locator('.deck-review-preview.is-flagged .deck-review-flag-note')
    .fill('Definition is inaccurate.');
  await page.getByRole('button', { name: 'Reject', exact: true }).click();
  await expect(page.locator('#deck-review-status')).toContainText('Review rejected.');

  const decision = calls.find((c) => c.name === 'decide_deck_review');
  expect(decision.body.p_decision).toBe('rejected');
  expect(decision.body.p_reason).toContain('Term one: Definition is inaccurate.');
  expect(decision.body.p_reason).not.toContain('<script>');
  expect(dialogs).toEqual([]);
});
