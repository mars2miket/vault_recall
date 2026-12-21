// @ts-check
const { test, expect } = require('@playwright/test');
const { revealWorkspace } = require('./helpers');

// Governed deck review UI tests.
// Supabase is fully mocked. These tests never write to the live database.

test.use({ serviceWorkers: 'block' });

const USER = {
  id: '00000000-0000-4000-8000-000000000101',
  email: 'deck-review-test@example.com',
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

async function mockSupabase(page, calls, reviewers = [REVIEWER], isAdmin = true) {
  let request = null;

  await page.route('**/auth/v1/**', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(USER),
  }));
  await page.route('**/rest/v1/profiles*', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ first_name: 'Test', last_name: 'User', avatar_url: null }),
  }));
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
  for (const table of ['notes', 'test_results']) {
    await page.route(`**/rest/v1/${table}*`, (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: '[]',
    }));
  }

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

    if (name === 'is_reviewer_invite_admin') result = isAdmin;
    if (name === 'list_assignable_deck_reviewers') result = reviewers;
    if (name === 'list_reviewer_invites') result = [];
    if (name === 'list_unassigned_deck_reviews') {
      result = request && request.status === 'pending_assignment' ? [request] : [];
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
    if (name === 'list_my_deck_review_notifications') {
      result = request ? [{
        id: '00000000-0000-4000-8000-000000000401',
        recipient_id: USER.id,
        request_id: REQUEST_ID,
        notification_type: request.status === 'approved'
          ? 'review_approved'
          : request.status === 'rejected' ? 'review_rejected' : 'review_assigned',
        message: request.status === 'approved'
          ? 'Your deck review was approved: Test Deck'
          : request.status === 'rejected'
            ? 'Your deck review was rejected: Test Deck'
            : 'A deck was assigned to you for review: Test Deck',
        read_at: null,
        created_at: new Date().toISOString(),
      }] : [];
    }
    if (name === 'decide_deck_review') {
      request = {
        ...request,
        status: body.p_decision,
        decision_reason: body.p_reason,
        decision_reason_code: body.p_reason_code,
        decided_at: new Date().toISOString(),
        snapshot_id: body.p_decision === 'approved'
          ? '00000000-0000-4000-8000-000000000501' : null,
      };
      result = request;
    }

    await route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify(result),
    });
  });
}

async function openAndSubmit(page) {
  await page.goto('/');
  const dismissOnboarding = page.locator('#onboarding-dismiss');
  if (await dismissOnboarding.isVisible().catch(() => false)) {
    await dismissOnboarding.click();
    await expect(page.locator('#onboarding-hint')).toBeHidden();
  }

  // Mobile: library opens full-screen and hides the workspace (and
  // #mgmt-menu-btn) until a deck is picked.
  await revealWorkspace(page);
  await page.locator('#mgmt-menu-btn').click();
  await expect(page.locator('#deck-review-open-btn')).toBeVisible();
  await page.locator('#deck-review-open-btn').click();
  await expect(page.locator('#deck-review-modal')).toHaveClass(/visible/);
  await expect(page.locator('#deck-review-current')).toContainText('Test Deck');
  // Submitter never picks (or sees) a reviewer.
  await expect(page.locator('#deck-review-reviewer')).toHaveCount(0);
  await expect(page.locator('#deck-review-modal')).not.toContainText('An admin assigns a qualified reviewer');
  await expect(page.locator('#deck-review-modal')).not.toContainText('three independent AIs');
  await expect(page.locator('#deck-review-modal')).not.toContainText('email link to set their own password');
  const viewport = page.viewportSize();
  // Wait for the open animation to settle before measuring.
  await expect.poll(async () => {
    const sheet = await page.locator('.deck-review-card').boundingBox();
    return Math.max(
      Math.abs(sheet.width - viewport.width),
      Math.abs(sheet.height - viewport.height),
    );
  }).toBeLessThanOrEqual(1);

  await page.locator('#deck-review-submit').click();
  await expect(page.locator('#deck-review-status'))
    .toContainText('Deck submitted. An admin will assign a reviewer.');
  await page.getByRole('button', { name: 'My requests ›' }).click();
  await expect(page.locator('#deck-review-mine')).toContainText('pending assignment');
  await page.locator('#deck-review-view-mine [data-review-back]').click();
  // Admin assigns from the queue.
  await page.getByRole('button', { name: 'Assignment queue ›' }).click();
  await expect(page.locator('#deck-review-queue')).toContainText('Test Deck');
  await expect(page.locator('#deck-review-queue select')).toContainText('Test Reviewer');
  await page.locator('#deck-review-queue').getByRole('button', { name: 'Assign reviewer' }).click();
  await expect(page.locator('#deck-review-status')).toContainText('Reviewer assigned');
  await page.locator('#deck-review-view-queue [data-review-back]').click();
  await page.getByRole('button', { name: 'Assigned to me ›' }).click();
  await expect(page.locator('#deck-review-assigned')).toContainText('Test Deck');
  await expect(page.locator('#pending-review-count')).toHaveText('1');
  await expect(page.locator('#pending-review-badge')).not.toHaveAttribute('hidden', '');
}

test('submit, assign, attest, and approve a deck with mocked Supabase', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls);
  await openAndSubmit(page);

  const submit = calls.find((c) => c.name === 'submit_deck_review');
  expect(submit.body.p_deck_id).toBe(DECK_ID);
  expect(submit.body.p_reviewer_id).toBeNull();
  expect(calls.some((c) => c.name === 'notify-review-admin')).toBe(true);
  expect(calls.some((c) => c.name === 'assign_deck_review')).toBe(true);
  expect(submit.body.p_cards).toEqual([
    { front: 'Term one', back: 'Definition one' },
    { front: 'Term two', back: 'Definition two' },
  ]);
  expect(submit.body.p_content_hash).toMatch(/^[0-9a-f]{64}$/);

  await page.locator('#deck-review-assigned .deck-review-row').click();
  await expect(page.locator('#deck-review-detail')).toContainText('Term one');
  await page.locator('#deck-review-detail textarea').fill('Test approval of the exact submitted version.');
  await page.getByRole('button', { name: 'Approve snapshot' }).click();
  await expect(page.locator('#deck-review-status')).toContainText('Reviewer attestation is required.');
  expect(calls.some((c) => c.name === 'decide_deck_review')).toBe(false);
  await page.locator('#deck-review-detail input[type="checkbox"]').check();
  await page.getByRole('button', { name: 'Approve snapshot' }).click();

  await expect(page.locator('#deck-review-status')).toContainText('Review approved.');
  await page.locator('#deck-review-view-assigned [data-review-back]').click();
  await page.getByRole('button', { name: 'My requests ›' }).click();
  await expect(page.locator('#deck-review-mine')).toContainText('approved');
  await expect(page.locator('#deck-review-notifications')).toContainText('was approved');

  const decision = calls.find((c) => c.name === 'decide_deck_review');
  expect(decision.body.p_decision).toBe('approved');
  expect(decision.body.p_attestation_text).toContain('exact submitted version');
});

test('rejection requires a reason code and attestation', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls);
  await openAndSubmit(page);

  await page.locator('#deck-review-assigned .deck-review-row').click();
  await page.getByRole('button', { name: 'Flag', exact: true }).first().click();
  await expect(page.locator('.deck-review-preview.is-flagged')).toHaveCount(1);
  await page.locator('.deck-review-preview.is-flagged .deck-review-flag-note').fill('Definition is inaccurate.');
  await page.locator('#deck-review-detail textarea').fill('Definition one is inaccurate.');
  await page.locator('#deck-review-detail input[type="checkbox"]').check();
  await page.getByRole('button', { name: 'Reject', exact: true }).click();
  await expect(page.locator('#deck-review-status')).toContainText('Choose a valid rejection reason.');
  expect(calls.some((c) => c.name === 'decide_deck_review')).toBe(false);

  await page.locator('#deck-review-detail select').selectOption('inaccurate_content');
  await page.getByRole('button', { name: 'Reject', exact: true }).click();

  await expect(page.locator('#deck-review-status')).toContainText('Review rejected.');
  await page.locator('#deck-review-view-assigned [data-review-back]').click();
  await page.getByRole('button', { name: 'My requests ›' }).click();
  await expect(page.locator('#deck-review-mine')).toContainText('rejected');
  await expect(page.locator('#deck-review-notifications')).toContainText('was rejected');

  const decision = calls.find((c) => c.name === 'decide_deck_review');
  expect(decision.body.p_decision).toBe('rejected');
  expect(decision.body.p_reason_code).toBe('inaccurate_content');
  expect(decision.body.p_reason).toContain('Flagged questions:');
  expect(decision.body.p_reason).toContain('Term one: Definition is inaccurate.');
  expect(decision.body.p_attestation_text).toContain('exact submitted version');
});

test('non-admin sees no assignment queue or invite tracking', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, [REVIEWER], false);
  await page.goto('/');
  const dismissOnboarding = page.locator('#onboarding-dismiss');
  if (await dismissOnboarding.isVisible().catch(() => false)) {
    await dismissOnboarding.click();
  }
  await revealWorkspace(page);
  await page.locator('#mgmt-menu-btn').click();
  await page.locator('#deck-review-open-btn').click();

  await expect(page.getByRole('button', { name: 'My requests ›' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Assignment queue ›' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Invite tracking ›' })).toBeHidden();
  expect(calls.some((c) => c.name === 'list_assignable_deck_reviewers')).toBe(false);
});

test('close exits review to Decks and badge reopens Assigned', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls);
  await openAndSubmit(page);
  await page.locator('#deck-review-close-x').click();
  await expect(page.locator('#deck-review-modal')).not.toHaveClass(/visible/);
  await page.locator('#pending-review-badge').click();
  await expect(page.locator('#deck-review-modal')).toHaveClass(/visible/);
  await expect(page.locator('#deck-review-view-assigned')).toBeVisible();
});
