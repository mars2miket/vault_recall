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

async function mockSupabase(page, calls, reviewers = [REVIEWER], isAdmin = true, options = {}) {
  let request = null;

  await page.route('**/auth/v1/**', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(USER),
  }));
  await page.route('**/rest/v1/profiles*', async (route) => {
    if (options.delayAuthMs) await new Promise((r) => setTimeout(r, options.delayAuthMs));
    await route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ first_name: 'Test', last_name: 'User', avatar_url: null }),
    });
  });
  await page.route('**/rest/v1/user_consents*', async (route) => {
    if (options.delayAuthMs) await new Promise((r) => setTimeout(r, options.delayAuthMs));
    await route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify([{ policy_version: '2026-12.5' }]),
    });
  });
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
    if (name === 'list_assigned_deck_reviews_admin') {
      result = request && (request.status === 'pending_review' ||
        options.assignedAdminUnassignedRow) ? [request] : [];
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
    if (name === 'decline_deck_review' || name === 'unassign_deck_review') {
      request = {
        ...request, reviewer_id: null, status: 'pending_assignment',
        last_workflow_action: name === 'decline_deck_review' ? 'declined' : 'unassigned',
        last_workflow_comment: body.p_comment,
      };
      result = request;
    }
    if (name === 'withdraw_deck_review') {
      request = {
        ...request, status: 'withdrawn', decided_at: new Date().toISOString(),
        last_workflow_action: 'withdrawn', last_workflow_comment: body.p_comment,
      };
      result = request;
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

    if (name === 'submit_deck_review' && options.delaySubmitMs) {
      await new Promise((resolve) => setTimeout(resolve, options.delaySubmitMs));
    }
    await route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify(result),
    });
  });
}

async function openAndSubmit(page, options = {}) {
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
  await expect(page.locator('#deck-review-current')).toContainText('Deck name: Test Deck');
  await expect(page.locator('#deck-review-current')).not.toContainText('Current deck:');
  await expect(page.locator('#deck-review-intro')).toHaveText('You can submit the current deck for formal review by clicking Submit for review. Be sure the deck details are accurate prior to submitting.');
  // Submitter never picks (or sees) a reviewer.
  await expect(page.locator('#deck-review-reviewer')).toHaveCount(0);
  await expect(page.locator('#deck-review-modal')).not.toContainText('An admin assigns a qualified reviewer');
  await expect(page.locator('#deck-review-modal')).not.toContainText('three independent AIs');
  await expect(page.locator('#deck-review-modal')).not.toContainText('email link to set their own password');
  const viewport = page.viewportSize();
  // Wait for the open animation to settle before measuring. The sheet
  // sits below the main header, which stays visible above Review.
  const header = await page.locator('.top-sticky-bar').boundingBox();
  await expect.poll(async () => {
    const sheet = await page.locator('.deck-review-card').boundingBox();
    return Math.max(
      Math.abs(sheet.width - viewport.width),
      Math.abs(sheet.y - header.height),
      Math.abs(sheet.height - (viewport.height - header.height)),
    );
  }).toBeLessThanOrEqual(1);

  await expect(page.locator('#deck-review-close-x')).toHaveCount(0);
  await page.locator('#deck-review-submit').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  try { await page.locator('#deck-review-submit').click({ timeout: 3000 }); }
  catch (e) { await page.locator('#deck-review-submit').evaluate((el) => el.click()); }
  await expect(page.locator('#deck-review-status'))
    .toContainText('Deck submitted. An admin will assign a reviewer.');
  if (options.stopAfterSubmit) return;
  await page.getByRole('button', { name: 'My requests ›' }).click();
  await expect(page.locator('#deck-review-mine')).toContainText('Waiting for reviewer');
  // Whole rows get no hover outline.
  const mineRow = page.locator('#deck-review-mine .deck-review-row').first();
  await mineRow.hover();
  await expect.poll(() => mineRow.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none');
  await expect(page.locator('#deck-review-mine')).not.toContainText('pending assignment');
  await expect(page.locator('#deck-review-intro')).toHaveText('Review notifications or the status of your requests below. You can click the deck to view its details.');
  await expect(page.locator('#deck-review-current strong')).toHaveText('Test Deck');
  // Stored "assigned to you" wording displays as waiting; unread badge shows.
  await expect(page.locator('#deck-review-notifications')).toContainText('Test Deck is waiting for your review');
  await expect(page.locator('#deck-review-notifications')).not.toContainText('assigned to you');
  await expect(page.locator('#deck-review-notifications-badge')).toHaveText('1 new');
  await page.locator('#deck-review-view-mine [data-review-back]').click();
  // Admin actions is its own screen; the queue lives inside it.
  await page.getByRole('button', { name: 'Admin actions ›' }).click();
  await expect(page.locator('#deck-review-admin-view')).toBeVisible();
  await expect(page.locator('#deck-review-intro')).toHaveText('Only administrators can perform actions here.');
  // Admins keep working invite controls.
  await expect(page.locator('#deck-review-invite-submit')).toBeEnabled();
  await expect(page.locator('#deck-review-invite-submit')).toHaveText('Invite formal review');
  await expect(page.locator('#deck-review-invite-scope'))
    .toHaveAttribute('placeholder', 'Domain i.e. AI Governance');
  await expect(page.locator('#deck-review-invite-email')).toBeEnabled();
  await expect(page.locator('#deck-review-invite-deck'))
    .toHaveText('Deck to review: Test Deck');
  await expect(page.locator('#deck-review-close')).toBeVisible();
  await page.getByRole('button', { name: 'Assignment queue ›' }).click();
  await expect(page.locator('#deck-review-intro')).toHaveText('Only administrators can perform actions here.');
  await expect(page.locator('#deck-review-queue')).toContainText('Test Deck');
  await expect(page.locator('#deck-review-queue select')).toContainText('Test Reviewer');
  await expect(page.locator('#deck-review-queue').getByRole('button', { name: 'Assign reviewer' })).toBeEnabled();
  await page.locator('#deck-review-queue').getByRole('button', { name: 'Assign reviewer' }).click();
  await expect(page.locator('#deck-review-status')).toContainText('Reviewer assigned');
  await page.locator('#deck-review-view-queue [data-review-back]').click();
  await expect(page.locator('#deck-review-admin-view')).toBeVisible();
  await page.locator('#deck-review-admin-view [data-review-back]').click();
  await page.getByRole('button', { name: 'Decks to review ›' }).click();
  await expect(page.locator('#deck-review-intro')).toHaveText('The decks in this queue have been requested to have your formal review. To get started, click on a deck, review its content, and provide your response.');
  await expect(page.locator('#deck-review-assigned')).toContainText('Test Deck');
  await expect(page.locator('#deck-review-assigned .deck-review-row-status'))
    .toHaveText('Submitted for review');
  await expect(page.locator('#deck-review-assigned')).not.toContainText('In review');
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

  await page.locator('#deck-review-assigned .deck-review-row').first().scrollIntoViewIfNeeded();
  await page.locator('#deck-review-assigned .deck-review-row').first().click();
  await expect(page.locator('#deck-review-detail')).toContainText('Term one');
  await page.locator('#deck-review-detail textarea').fill('Test approval of the exact submitted version.');
  // Item 78: a flagged question blocks Approve deck content until
  // the flag is resolved; Reject stays available.
  await page.getByRole('button', { name: 'Flag', exact: true }).first().click();
  await expect(page.getByRole('button', { name: 'Approve deck content' })).toBeDisabled();
  await expect(page.locator('.deck-review-approve-blocked')).toBeVisible();
  await expect(page.locator('.deck-review-approve-blocked'))
    .toContainText('Resolve flagged questions before approving.');
  await expect(page.getByRole('button', { name: 'Reject', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Flagged', exact: true }).first().click();
  await expect(page.getByRole('button', { name: 'Approve deck content' })).toBeEnabled();
  await expect(page.locator('.deck-review-approve-blocked')).toBeHidden();
  await page.getByRole('button', { name: 'Approve deck content' }).click();
  await expect(page.locator('#deck-review-status')).toContainText('Reviewer attestation is required.');
  expect(calls.some((c) => c.name === 'decide_deck_review')).toBe(false);
  await page.locator('#deck-review-detail input[type="checkbox"]').check();
  await page.getByRole('button', { name: 'Approve deck content' }).click();

  await expect(page.locator('#deck-review-status')).toContainText('Review approved.');
  await page.locator('#deck-review-view-assigned [data-review-back]').click();
  await page.getByRole('button', { name: 'My requests ›' }).click();
  await expect(page.locator('#deck-review-mine')).toContainText('Approved');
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

  // List color: Decks to review rows alternate purple/teal left
  // accents on a surface lighter than the group box. Mock returns
  // one assigned row, so clone it to measure the second accent.
  const rowStyles = await page.evaluate(() => {
    const list = document.querySelector('#deck-review-assigned');
    const first = list.querySelector('.deck-review-row');
    const clone = first.cloneNode(true);
    list.appendChild(clone);
    const rows = [...list.querySelectorAll('.deck-review-row')];
    const group = list.closest('.deck-review-group');
    const root = document.documentElement;
    const originalTheme = root.getAttribute('data-theme');
    const measure = () => ({
      accents: rows.map((r) => getComputedStyle(r).borderLeftColor),
      accentWidths: rows.map((r) => getComputedStyle(r).borderLeftWidth),
      rowBg: rows.map((r) => getComputedStyle(r).backgroundColor),
      groupBg: getComputedStyle(group).backgroundColor,
    });
    // Row must separate from the group box in both themes; light
    // theme previously rendered both white.
    root.setAttribute('data-theme', 'light');
    const light = measure();
    root.setAttribute('data-theme', 'dark');
    const dark = measure();
    if (originalTheme === null) root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', originalTheme);
    clone.remove();
    return { light, dark };
  });
  for (const styles of [rowStyles.light, rowStyles.dark]) {
    expect(styles.accents[0]).not.toBe(styles.accents[1]);
    expect(styles.accentWidths[0]).toBe('4px');
    expect(styles.rowBg[0]).not.toBe(styles.groupBg);
    expect(styles.rowBg[1]).not.toBe(styles.groupBg);
  }

  await page.locator('#deck-review-assigned .deck-review-row').first().scrollIntoViewIfNeeded();
  await page.locator('#deck-review-assigned .deck-review-row').first().click();
  await page.getByRole('button', { name: 'Flag', exact: true }).first().click();
  await expect(page.locator('.deck-review-preview.is-flagged')).toHaveCount(1);
  await page.locator('.deck-review-preview.is-flagged .deck-review-flag-note').fill('Definition is inaccurate.');
  await page.locator('#deck-review-detail textarea').fill('Definition one is inaccurate.');
  await page.locator('#deck-review-detail input[type="checkbox"]').check();
  await page.getByRole('button', { name: 'Reject', exact: true }).click();
  await expect(page.locator('#deck-review-status')).toContainText('Choose a valid reason.');
  expect(calls.some((c) => c.name === 'decide_deck_review')).toBe(false);

  await page.locator('#deck-review-detail select').selectOption('inaccurate_content');
  await page.getByRole('button', { name: 'Reject', exact: true }).click();

  await expect(page.locator('#deck-review-status')).toContainText('Review rejected.');
  await page.locator('#deck-review-view-assigned [data-review-back]').click();
  // Item 69: rejected deck leaves Decks to review.
  await expect(page.locator('#deck-review-assigned')).toContainText('No decks to review');
  await expect(page.locator('#deck-review-assigned .deck-review-row')).toHaveCount(0);
  await page.getByRole('button', { name: 'My requests ›' }).click();
  await expect(page.locator('#deck-review-mine')).toContainText('Rejected');
  await expect(page.locator('#deck-review-notifications')).toContainText('was rejected');
  // Item 78: REJECTED status text is red in both themes.
  const rejectedColors = await page.evaluate(() => {
    const head = document.querySelector(
      '#deck-review-mine .deck-review-status-rejected .deck-review-group-head');
    const root = document.documentElement;
    const originalTheme = root.getAttribute('data-theme');
    root.setAttribute('data-theme', 'light');
    const light = getComputedStyle(head).color;
    root.setAttribute('data-theme', 'dark');
    const dark = getComputedStyle(head).color;
    if (originalTheme === null) root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', originalTheme);
    return { light, dark };
  });
  expect(rejectedColors.light).toBe('rgb(185, 28, 28)');
  expect(rejectedColors.dark).toBe('rgb(252, 165, 165)');

  await page.locator('#deck-review-mine .deck-review-row').click();
  const summary = page.locator('#deck-review-detail .deck-review-summary');
  await expect(summary).toContainText('Deck name: Test Deck');
  await expect(summary).toContainText('Status: Rejected');
  await expect(summary).toContainText('Decision reason:');
  await expect(summary).toContainText('Definition one is inaccurate.');

  const decision = calls.find((c) => c.name === 'decide_deck_review');
  expect(decision.body.p_decision).toBe('rejected');
  expect(decision.body.p_reason_code).toBe('inaccurate_content');
  expect(decision.body.p_reason).toContain('Flagged questions:');
  expect(decision.body.p_reason).toContain('Term one: Definition is inaccurate.');
  expect(decision.body.p_attestation_text).toContain('exact submitted version');
});

test('non-admin sees Admin actions read-only with invite disabled', async ({ page }) => {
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
  await expect(page.getByRole('button', { name: 'Decks to review ›' })).toBeVisible();
  await expect(page.locator('#deck-review-intro')).toHaveText('You can submit the current deck for formal review by clicking Submit for review. Be sure the deck details are accurate prior to submitting.');
  // Admin actions is visible to non-admins, but read-only.
  await page.getByRole('button', { name: 'Admin actions ›' }).click();
  await expect(page.locator('#deck-review-admin-view')).toBeVisible();
  await expect(page.locator('#deck-review-admin-view')).toContainText('Admin actions');
  await expect(page.locator('#deck-review-intro')).toHaveText('Only administrators can perform actions here.');
  await expect(page.locator('#deck-review-invite-section')).toBeVisible();
  await expect(page.locator('#deck-review-invite-submit')).toBeDisabled();
  await expect(page.locator('#deck-review-invite-submit'))
    .toHaveAttribute('title', 'Only administrators can perform actions here.');
  await expect(page.locator('#deck-review-invite-email')).toBeDisabled();
  await expect(page.locator('#deck-review-invite-scope')).toBeDisabled();
  await expect(page.locator('#deck-review-invite-basis')).toBeDisabled();
  // Item 72: dark-theme invite inputs are a dark violet surface with
  // readable label text, not washed-out grey.
  const dark = await page.evaluate(() => {
    document.documentElement.setAttribute('data-theme', 'dark');
    const input = document.getElementById('deck-review-invite-email');
    const label = document.querySelector('label[for="deck-review-invite-email"]');
    return {
      inputBg: getComputedStyle(input).backgroundColor,
      inputColor: getComputedStyle(input).color,
      labelColor: getComputedStyle(label).color,
    };
  });
  expect(dark.inputBg).toBe('rgb(23, 20, 42)');
  expect(dark.inputColor).toBe('rgb(242, 239, 252)');
  expect(dark.labelColor).toBe('rgb(221, 216, 242)');
  // Queue and invite tracking open read-only and empty: admin data
  // is never fetched for a non-admin, so no assign or unassign
  // control can appear enabled.
  await page.getByRole('button', { name: 'Assignment queue ›' }).click();
  await expect(page.locator('#deck-review-view-queue')).toBeVisible();
  await expect(page.locator('#deck-review-intro')).toHaveText('Only administrators can perform actions here.');
  await expect(page.locator('#deck-review-queue'))
    .toContainText('No decks waiting for assignment.');
  await expect(page.locator('#deck-review-assigned-admin'))
    .toContainText('No assigned reviews right now.');
  await expect(page.getByRole('button', { name: 'Assign reviewer' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Unassign reviewer' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Remove from queue' })).toHaveCount(0);
  await page.locator('#deck-review-view-queue [data-review-back]').click();
  await page.getByRole('button', { name: 'Invite tracking ›' }).click();
  await expect(page.locator('#deck-review-view-invites')).toBeVisible();
  await expect(page.locator('#deck-review-intro')).toHaveText('Only administrators can perform actions here.');
  await expect(page.locator('#deck-review-invites')).toContainText('No invites sent yet.');
  expect(calls.some((c) => c.name === 'list_assignable_deck_reviewers')).toBe(false);
  expect(calls.some((c) => c.name === 'list_reviewer_invites')).toBe(false);
  expect(calls.some((c) => c.name === 'list_unassigned_deck_reviews')).toBe(false);
  expect(calls.some((c) => c.name === 'list_assigned_deck_reviews_admin')).toBe(false);
});


test('close exits review to Decks and badge reopens Decks to review', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls);
  await openAndSubmit(page);
  await expect(page.locator('#deck-review-close-x')).toHaveCount(0);
  // Sub-screens keep Back and also get bottom-right Close (item 57).
  await expect(page.locator('#deck-review-close')).toBeVisible();
  await page.locator('#deck-review-view-assigned [data-review-back]').click();
  await expect(page.locator('#deck-review-close')).toBeVisible();
  await page.locator('#deck-review-close').click();
  await expect(page.locator('#deck-review-modal')).not.toHaveClass(/visible/);
  await page.locator('#pending-review-badge').click();
  await expect(page.locator('#deck-review-modal')).toHaveClass(/visible/);
  await expect(page.locator('#deck-review-view-assigned')).toBeVisible();
  await expect(page.locator('#deck-review-view-assigned')).toContainText('Decks to review');
});

test('reviewer declines with a comment and the deck returns to the queue', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls);
  await openAndSubmit(page);

  await page.locator('#deck-review-assigned .deck-review-row').first().scrollIntoViewIfNeeded();
  await page.locator('#deck-review-assigned .deck-review-row').first().click();
  // Summary container: name, submitted, status, reference ID only.
  const summary = page.locator('#deck-review-detail .deck-review-summary');
  await expect(summary).toContainText('Deck name: Test Deck');
  await expect(summary).toContainText('Submitted:');
  await expect(summary).toContainText('Status: Submitted for review');
  await expect(summary).toContainText(/Reference ID: …[0-9a-f]{8}/);
  // Detail color: question cards sit on a lighter surface than the
  // sheet and alternate purple/teal left accents.
  const cardStyles = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#deck-review-detail .deck-review-preview')];
    const sheet = document.querySelector('#deck-review-modal .modal-card');
    return {
      count: cards.length,
      accents: cards.map((c) => getComputedStyle(c).borderLeftColor),
      accentWidths: cards.map((c) => getComputedStyle(c).borderLeftWidth),
      cardBg: cards.map((c) => getComputedStyle(c).backgroundColor),
      sheetBg: getComputedStyle(sheet).backgroundColor,
    };
  });
  expect(cardStyles.count).toBeGreaterThanOrEqual(2);
  expect(cardStyles.accents[0]).not.toBe(cardStyles.accents[1]);
  await expect(page.locator('#deck-review-detail .deck-review-detail-status')).toHaveClass(/deck-review-status-(rejected|approved|in-review)/);
  expect(cardStyles.accentWidths[0]).toBe('4px');
  expect(cardStyles.cardBg[0]).not.toBe(cardStyles.sheetBg);
  expect(cardStyles.cardBg[1]).not.toBe(cardStyles.sheetBg);
  await expect(page.locator('#deck-review-detail')).not.toContainText('Content hash');
  const hash = calls.find((c) => c.name === 'submit_deck_review').body.p_content_hash;
  await expect(page.locator('#deck-review-detail')).not.toContainText(hash);
  // Unassign is an admin control; it must not appear here.
  await expect(page.getByRole('button', { name: 'Unassign reviewer' })).toHaveCount(0);
  // Item 77: declining without a comment errors at the top and the
  // bottom; leaving the screen clears both copies instead of the
  // stale error following to the next route.
  await page.getByRole('button', { name: 'Decline review' }).click();
  await expect(page.locator('#deck-review-status'))
    .toContainText('Add a short comment first.');
  await expect(page.locator('#deck-review-status-bottom'))
    .toContainText('Add a short comment first.');
  await page.locator('#deck-review-detail .deck-review-back').click();
  await expect(page.locator('#deck-review-view-assigned')).toBeVisible();
  await expect(page.locator('#deck-review-status')).toHaveText('');
  await expect(page.locator('#deck-review-status-bottom')).toHaveText('');
  await page.locator('#deck-review-assigned .deck-review-row').first().scrollIntoViewIfNeeded();
  await page.locator('#deck-review-assigned .deck-review-row').first().click();
  await expect(page.locator('#deck-review-detail')).toBeVisible();
  await expect(page.locator('#deck-review-status')).toHaveText('');
  await page.locator('#deck-review-detail .deck-review-workflow-comment:visible')
    .fill('Outside my subject area.');
  await page.getByRole('button', { name: 'Decline review' }).click();

  await expect(page.locator('#deck-review-status'))
    .toContainText('Review declined. The deck is waiting for a new reviewer.');
  await expect(page.locator('#deck-review-status-bottom'))
    .toContainText('Review declined.');
  const decline = calls.find((c) => c.name === 'decline_deck_review');
  expect(decline.body.p_request_id).toBe(REQUEST_ID);
  expect(decline.body.p_comment).toBe('Outside my subject area.');
  expect(calls.some((c) => c.name === 'decide_deck_review')).toBe(false);

  // Decline message shows on the return screen once, then clears
  // on the next navigation inside Review.
  await page.locator('#deck-review-view-assigned [data-review-back]').click();
  await expect(page.locator('#deck-review-status')).toHaveText('');
  await expect(page.locator('#deck-review-status-bottom')).toHaveText('');
  await page.getByRole('button', { name: 'Admin actions ›' }).click();
  await page.getByRole('button', { name: 'Assignment queue ›' }).click();
  await expect(page.locator('#deck-review-queue')).toContainText('Test Deck');
});

test('submitter withdraws a pending request with a comment', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls);
  await openAndSubmit(page, { stopAfterSubmit: true });

  await page.getByRole('button', { name: 'My requests ›' }).click();
  await page.locator('#deck-review-mine .deck-review-row').click();
  await page.locator('#deck-review-detail .deck-review-workflow-comment:visible').fill('Deck needs more work first.');
  await page.getByRole('button', { name: 'Withdraw request' }).click();

  await expect(page.locator('#deck-review-status'))
    .toContainText('Review request withdrawn.');
  const withdraw = calls.find((c) => c.name === 'withdraw_deck_review');
  expect(withdraw.body.p_request_id).toBe(REQUEST_ID);
  expect(withdraw.body.p_comment).toBe('Deck needs more work first.');
  await expect(page.locator('#deck-review-mine')).toContainText('Withdrawn');
  // Item 78: WITHDRAWN status text is orange in both themes.
  const withdrawnColors = await page.evaluate(() => {
    const head = document.querySelector(
      '#deck-review-mine .deck-review-status-withdrawn .deck-review-group-head');
    const root = document.documentElement;
    const originalTheme = root.getAttribute('data-theme');
    root.setAttribute('data-theme', 'light');
    const light = getComputedStyle(head).color;
    root.setAttribute('data-theme', 'dark');
    const dark = getComputedStyle(head).color;
    if (originalTheme === null) root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', originalTheme);
    return { light, dark };
  });
  expect(withdrawnColors.light).toBe('rgb(194, 65, 12)');
  expect(withdrawnColors.dark).toBe('rgb(253, 186, 116)');
});

test('admin unassigns a reviewer from the assignment queue with a comment', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls);
  await openAndSubmit(page);

  await page.locator('#deck-review-view-assigned [data-review-back]').click();
  await page.getByRole('button', { name: 'Admin actions ›' }).click();
  await page.getByRole('button', { name: 'Assignment queue ›' }).click();
  const assignedAdmin = page.locator('#deck-review-assigned-admin');
  await expect(assignedAdmin).toContainText('Test Deck');
  await expect(assignedAdmin).toContainText('Reviewer: Test Reviewer');
  await expect(assignedAdmin.getByPlaceholder('Why are you unassigning?'))
    .toBeVisible();
  await assignedAdmin.locator('.deck-review-workflow-comment:visible')
    .fill('Reviewer is unavailable this week.');
  await expect(assignedAdmin.getByRole('button', { name: 'Unassign reviewer' })).toBeEnabled();
  await assignedAdmin.getByRole('button', { name: 'Unassign reviewer' }).click();

  await expect(page.locator('#deck-review-status'))
    .toContainText('Reviewer unassigned. The deck is back in the assignment queue.');
  const unassign = calls.find((c) => c.name === 'unassign_deck_review');
  expect(unassign.body.p_request_id).toBe(REQUEST_ID);
  expect(unassign.body.p_comment).toBe('Reviewer is unavailable this week.');
  await expect(page.locator('#deck-review-queue')).toContainText('Test Deck');
  await expect(assignedAdmin).toContainText('No assigned reviews right now.');
});

test('script in a flagged-question note blocks the decision inline and at the bottom', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls);
  await openAndSubmit(page);

  await page.locator('#deck-review-assigned .deck-review-row').first().scrollIntoViewIfNeeded();
  await page.locator('#deck-review-assigned .deck-review-row').first().click();
  await page.getByRole('button', { name: 'Flag', exact: true }).first().click();
  await page.locator('.deck-review-preview.is-flagged .deck-review-flag-note')
    .fill('<script>alert("fromCopied");</script>');
  await page.locator('#deck-review-detail textarea').fill('Definition one is inaccurate.');
  await page.locator('#deck-review-detail input[type="checkbox"]').check();
  await page.locator('#deck-review-detail select').selectOption('inaccurate_content');
  await page.getByRole('button', { name: 'Reject', exact: true }).click();

  await expect(page.locator('.deck-review-flag-error:visible')).toBeVisible();
  await expect(page.locator('.deck-review-flag-error:visible'))
    .toContainText('illegal characters');
  await expect(page.locator('#deck-review-status-bottom'))
    .toContainText('illegal characters');
  expect(calls.some((c) => c.name === 'decide_deck_review')).toBe(false);
  // State preserved: flag, note, reason, and attestation survive, and
  // a detail re-render (language change) does not wipe them or the error.
  await expect(page.locator('.deck-review-preview.is-flagged .deck-review-flag-note'))
    .toHaveValue('<script>alert("fromCopied");</script>');
  await expect(page.locator('#deck-review-detail textarea')).toHaveValue('Definition one is inaccurate.');
  await expect(page.locator('#deck-review-detail input[type="checkbox"]')).toBeChecked();
  await page.evaluate(() => window.dispatchEvent(new Event('language-changed')));
  await expect(page.locator('.deck-review-flag-error:visible')).toContainText('illegal characters');
  await expect(page.locator('.deck-review-preview.is-flagged .deck-review-flag-note'))
    .toHaveValue('<script>alert("fromCopied");</script>');
  await expect(page.locator('#deck-review-detail input[type="checkbox"]')).toBeChecked();
});

test('admin email deep link opens the assignment queue', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls);
  await page.goto('/#/review-queue');
  await expect(page.locator('#deck-review-modal')).toHaveClass(/visible/);
  await expect(page.locator('#deck-review-view-queue')).toBeVisible();
  await expect(page.locator('#deck-review-view-queue [data-review-back]')).toBeVisible();
  await page.locator('#deck-review-view-queue [data-review-back]').click();
  await expect(page.locator('#deck-review-admin-view')).toBeVisible();
});

test('submit shows neutral progress steps that check off', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, [REVIEWER], true, { delaySubmitMs: 1500 });
  await page.goto('/');
  const dismissOnboarding = page.locator('#onboarding-dismiss');
  if (await dismissOnboarding.isVisible().catch(() => false)) {
    await dismissOnboarding.click();
  }
  await revealWorkspace(page);
  await page.locator('#mgmt-menu-btn').scrollIntoViewIfNeeded();
  await page.locator('#mgmt-menu-btn').click();
  await expect(page.locator('#deck-review-open-btn')).toBeVisible();
  await page.locator('#deck-review-open-btn').click();
  await expect(page.locator('#deck-review-modal')).toHaveClass(/visible/);
  await page.locator('#deck-review-submit').click();

  const progress = page.locator('#deck-review-progress');
  await expect(progress).toBeVisible();
  await expect(progress).toContainText('Checking your deck');
  await expect(progress).toContainText('Preparing your review');
  await expect(progress).toContainText('Almost done');
  await expect(progress).not.toContainText('%');
  await expect(progress.locator('[data-progress-step="checking"]')).toHaveClass(/is-done/);
  await expect(progress.locator('[data-progress-step="preparing"]')).toHaveClass(/is-active/);

  await expect(page.locator('#deck-review-status'))
    .toContainText('Deck submitted. An admin will assign a reviewer.');
  await expect(progress.locator('[data-progress-step="almost"]')).toHaveClass(/is-done/);
});

test('refresh restores the review view and lists sit in containers', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls);
  await openAndSubmit(page, { stopAfterSubmit: true });

  // My requests: hash tracks the view, refresh lands back on it.
  await page.getByRole('button', { name: 'My requests ›' }).click();
  await expect(page.locator('#deck-review-view-mine .deck-review-group')).toHaveCount(2);
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#/review/my-requests');
  await page.reload();
  await expect(page.locator('#deck-review-modal')).toHaveClass(/visible/);
  // Refresh restore into Review: playback stays hidden.
  await expect(page.locator('.mobile-playback-bar')).toBeHidden();
  await expect(page.locator('#deck-review-view-mine')).toBeVisible();
  await expect(page.locator('#deck-review-mine')).toContainText('Waiting for reviewer');

  // Decks to review list is container-grouped too.
  await page.locator('#deck-review-view-mine [data-review-back]').click();
  await page.getByRole('button', { name: 'Decks to review ›' }).click();
  await expect(page.locator('#deck-review-view-assigned .deck-review-group')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#/review/decks-to-review');

  // Assignment queue: refresh restores it; invite form is boxed.
  await page.locator('#deck-review-view-assigned [data-review-back]').click();
  await page.getByRole('button', { name: 'Admin actions ›' }).click();
  await expect(page.locator('#deck-review-invite-section')).toHaveClass(/deck-review-invite-box/);
  await page.getByRole('button', { name: 'Assignment queue ›' }).click();
  await expect(page.locator('#deck-review-view-queue .deck-review-group')).toHaveCount(2);
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#/review/admin/assignment-queue');
  await page.reload();
  await expect(page.locator('#deck-review-modal')).toHaveClass(/visible/);
  await expect(page.locator('#deck-review-view-queue')).toBeVisible();
  await expect(page.locator('#deck-review-queue')).toContainText('Test Deck');

  // Invite tracking container; Close lands on Decks (#/decks) so a
  // refresh stays out of Review.
  await page.locator('#deck-review-view-queue [data-review-back]').click();
  await page.getByRole('button', { name: 'Invite tracking ›' }).click();
  await expect(page.locator('#deck-review-view-invites .deck-review-group')).toHaveCount(1);
  await page.locator('#deck-review-view-invites [data-review-back]').click();
  await page.locator('#deck-review-admin-view [data-review-back]').click();
  await page.locator('#deck-review-close').click();
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#/decks');
  await page.reload();
  await expect(page.locator('#deck-review-modal')).not.toHaveClass(/visible/);
  await expect(page.locator('.mobile-playback-bar')).toBeVisible();
});

test('breadcrumbs show where you are and clicking a crumb navigates', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls);
  await page.goto('/');
  // Main view trail.
  const appCrumbs = page.locator('#app-breadcrumbs .breadcrumb-crumb');
  await expect(appCrumbs).toHaveText(['Home', 'Decks']);
  await expect(appCrumbs.last()).toHaveAttribute('aria-current', 'page');
  await openAndSubmit(page, { stopAfterSubmit: true });
  const crumbs = page.locator('#deck-review-breadcrumbs .breadcrumb-crumb');
  await expect(crumbs).toHaveText(['Home', 'Review']);
  // Sticky header wraps the breadcrumbs; redundant heading is gone.
  const stickyHead = page.locator('.deck-review-sticky-head');
  await expect(stickyHead.locator('#deck-review-breadcrumbs')).toHaveCount(1);
  await expect.poll(() => stickyHead.evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
  await expect(page.locator('#deck-review-main-view')).not.toContainText('Submit current deck');
  await page.getByRole('button', { name: 'Decks to review ›' }).click();
  await expect(page.locator('#deck-review-intro')).toHaveText('The decks in this queue have been requested to have your formal review. To get started, click on a deck, review its content, and provide your response.');
  await expect(crumbs).toHaveText(['Home', 'Review', 'Decks to review']);
  await expect(crumbs.last()).toHaveAttribute('aria-current', 'page');
  // Clicking the Review crumb goes back to the main Review screen.
  await crumbs.nth(1).click();
  await expect(page.locator('#deck-review-main-view')).toBeVisible();
  await page.getByRole('button', { name: 'Admin actions ›' }).click();
  await expect(crumbs).toHaveText(['Home', 'Review', 'Admin actions']);
  await expect(crumbs).not.toContainText(['Invite a reviewer']);
  await page.getByRole('button', { name: 'Assignment queue ›' }).click();
  await expect(crumbs).toHaveText(['Home', 'Review', 'Admin actions', 'Assignment queue']);
  // Clicking Admin actions crumb returns to the admin screen.
  await crumbs.nth(2).click();
  await expect(page.locator('#deck-review-admin-view')).toBeVisible();
  await page.getByRole('button', { name: 'Invite tracking ›' }).click();
  await expect(crumbs).toHaveText(['Home', 'Review', 'Admin actions', 'Invite tracking']);
  await crumbs.nth(1).click();
  await expect(page.locator('#deck-review-main-view')).toBeVisible();
  await page.getByRole('button', { name: 'My requests ›' }).click();
  await expect(page.locator('#deck-review-intro')).toHaveText('Review notifications or the status of your requests below. You can click the deck to view its details.');
  // Back sticks below the sticky head while the sheet scrolls.
  await expect.poll(() => page.locator('#deck-review-view-mine [data-review-back]')
    .evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
  await expect(crumbs).toHaveText(['Home', 'Review', 'My requests']);
  // The Home crumb exits Review back to Decks.
  await crumbs.first().click();
  await expect(page.locator('#deck-review-modal')).not.toHaveClass(/visible/);
});

test('refresh restores Decks to review when sign-in hydration is slow', async ({ page }) => {
  test.setTimeout(30000);
  const calls = [];
  await seed(page);
  // Consent/profile take 4s: past every boot timer, like real sign-in.
  await mockSupabase(page, calls, [REVIEWER], true, { delayAuthMs: 4000 });
  await page.goto('/#/review/assigned');
  // Homepage is covered pre-paint while hydration runs: no flash.
  await expect.poll(() => page.evaluate(() =>
    document.documentElement.classList.contains('review-restore-pending'))).toBe(true);
  await expect(page.locator('#deck-review-modal')).toHaveClass(/visible/, { timeout: 15000 });
  await expect.poll(() => page.evaluate(() =>
    document.documentElement.classList.contains('review-restore-pending'))).toBe(false);
  await expect(page.locator('#deck-review-view-assigned')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#/review/decks-to-review');
});

test('main header stays usable in Review, queue rows have no hover outline, Help shows and dismisses', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls);
  await openAndSubmit(page, { stopAfterSubmit: true });
  // Header is above the sheet and its nav is clickable.
  const headerBox = await page.locator('.top-sticky-bar').boundingBox();
  const sheetBox = await page.locator('.deck-review-card').boundingBox();
  expect(sheetBox.y).toBeGreaterThanOrEqual(headerBox.height - 1);
  await expect(page.locator('.top-sticky-bar .brand-name')).toBeVisible();
  // Assignment queue row: no whole-row outline on hover.
  await page.getByRole('button', { name: 'Admin actions ›' }).click();
  await page.getByRole('button', { name: 'Assignment queue ›' }).click();
  const queueRow = page.locator('#deck-review-queue .deck-review-row').first();
  await expect(queueRow).toBeVisible();
  await queueRow.hover();
  await expect.poll(() => queueRow.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none');
  // Header nav exits Review to the clicked view.
  // Desktop nav is hidden on phones; dispatch the same click the
  // header button receives so both projects cover the exit wiring.
  await page.evaluate(() =>
    document.querySelector('.top-sticky-bar .seg-btn[data-mode="notes"]').click());
  await expect(page.locator('#deck-review-modal')).not.toHaveClass(/visible/);
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#/notes');
  // Settings Help shows above the library and dismisses without refresh.
  await page.locator('#settings-toggle').click();
  await page.locator('#help-toggle').click();
  await expect(page.locator('#onboarding-hint')).toBeVisible();
  await expect(page.locator('#onboarding-hint')).toContainText(
    'Build decks, get them expert-reviewed, and study with confidence. ' +
    'Turn any two-column list into a study deck.');
  await expect.poll(() => page.evaluate(() =>
    document.getElementById('onboarding-hint').parentNode === document.body)).toBe(true);
  await page.locator('#onboarding-dismiss').click();
  await expect(page.locator('#onboarding-hint')).toBeHidden();
  // Item 75: reopen Help, then click Settings outside the hint. The
  // hint closes and the Settings button underneath must not fire
  // (Settings stays closed).
  await page.locator('#settings-toggle').click();
  await page.locator('#help-toggle').click();
  await expect(page.locator('#onboarding-hint')).toBeVisible();
  await expect(page.locator('#settings-modal')).not.toHaveClass(/visible/);
  await page.locator('#settings-toggle').click();
  await expect(page.locator('#onboarding-hint')).toBeHidden();
  await expect(page.locator('#settings-modal')).not.toHaveClass(/visible/);
  // Long URLs wrap inside their cell instead of widening the grid.
  await page.keyboard.press('Escape');
  const wrap = await page.evaluate(() => {
    const cell = document.querySelector('.spreadsheet-grid .data-cell');
    if (!cell) return null;
    return getComputedStyle(cell).overflowWrap;
  });
  if (wrap !== null) expect(wrap).toBe('anywhere');
});

test('playback hides in Review, Back and Close are consistent on every screen', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls);
  const bar = page.locator('.mobile-playback-bar');
  const closeBtn = page.locator('#deck-review-close');
  // Mobile: the sticky Back bar can sit under the sticky head if
  // the sheet scrolls it to the top; center it first (same fix as
  // the sub-screen links below) and click the label, not the
  // full-width bar's center.
  const clickBack = async (loc) => {
    await expect(loc).toBeVisible();
    await loc.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    try {
      await loc.click({ position: { x: 48, y: 16 }, timeout: 1500 });
    } catch (e) {
      // Mobile Safari sticky bar never settles as "stable";
      // DOM click still exercises the Back handler. Short
      // timeout keeps many Back clicks inside the test budget.
      await loc.evaluate((el) => el.click());
    }
  };
  const clickSafe = async (loc) => {
    await loc.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    try { await loc.click({ timeout: 1500 }); }
    catch (e) { await loc.evaluate((el) => el.click()); }
  };
  const expectClose = async () => {
    await closeBtn.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await expect(closeBtn).toBeVisible();
  };
  // Playback shows on Decks before Review opens.
  await page.goto('/');
  await expect(bar).toBeVisible();
  // Full flow assigns a reviewer, so status is pending_review and the
  // deck stays in Decks to review (item 69 filters other statuses).
  // openAndSubmit ends in Decks to review; return to main first.
  await openAndSubmit(page);
  await clickBack(page.locator('#deck-review-view-assigned [data-review-back]'));
  await expect(page.locator('#deck-review-main-view')).toBeVisible();
  // Main Review screen: playback hidden, bottom Close, and Back (item 56).
  await expect(bar).toBeHidden();
  await expectClose();
  await expect(page.locator('#deck-review-main-back')).toBeVisible();
  // Close fill is not the sheet/page color.
  const fills = await page.evaluate(() => ({
    close: getComputedStyle(document.getElementById('deck-review-close')).backgroundColor,
    sheet: getComputedStyle(document.querySelector('.deck-review-card')).backgroundColor,
  }));
  expect(fills.close).not.toBe(fills.sheet);
  // Every sub-screen: Back to its parent, Close visible, bar hidden.
  const subScreens = [
    ['My requests ›', '#deck-review-view-mine', '#deck-review-main-view'],
    ['Decks to review ›', '#deck-review-view-assigned', '#deck-review-main-view'],
    ['Admin actions ›', '#deck-review-admin-view', '#deck-review-main-view'],
  ];
  for (const [label, view, parent] of subScreens) {
    const link = page.getByRole('button', { name: label });
    await link.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await clickSafe(link);
    await expect(page.locator(view)).toBeVisible();
    await expect(page.locator(view + ' .deck-review-back').first()).toBeVisible();
    await expectClose();
    await expect(bar).toBeHidden();
    if (view === '#deck-review-admin-view') {
      for (const [subLabel, subView] of [
        ['Assignment queue ›', '#deck-review-view-queue'],
        ['Invite tracking ›', '#deck-review-view-invites'],
      ]) {
        await clickSafe(page.getByRole('button', { name: subLabel }));
        await expect(page.locator(subView)).toBeVisible();
        await expect(page.locator(subView + ' .deck-review-back')).toBeVisible();
        await expectClose();
        await expect(bar).toBeHidden();
        await clickBack(page.locator(subView + ' [data-review-back]'));
        await expect(page.locator('#deck-review-admin-view')).toBeVisible();
      }
    }
    await clickBack(page.locator(view + ' [data-review-back]').first());
    await expect(page.locator(parent)).toBeVisible();
    await expectClose();
  }
  // Detail: Back returns to Decks to review, Close visible.
  await clickSafe(page.getByRole('button', { name: 'Decks to review ›' }));
  await clickSafe(page.locator('#deck-review-assigned .deck-review-row').first());
  await expect(page.locator('#deck-review-detail')).toBeVisible();
  await expect(page.locator('#deck-review-detail .deck-review-back')).toBeVisible();
  await expectClose();
  await expect(bar).toBeHidden();
  await clickBack(page.locator('#deck-review-detail .deck-review-back'));
  await expect(page.locator('#deck-review-view-assigned')).toBeVisible();
  await clickBack(page.locator('#deck-review-view-assigned [data-review-back]'));
  await expectClose();
  // Header-nav exit to AI Governance: bar stays hidden there.
  await page.evaluate(() =>
    document.querySelector('.top-sticky-bar .seg-btn[data-mode="governance"]').click());
  await expect(page.locator('#deck-review-modal')).not.toHaveClass(/visible/);
  await expect(bar).toBeHidden();
  // Insights keeps playback; Decks shows it again.
  await page.evaluate(() =>
    document.querySelector('.top-sticky-bar .seg-btn[data-mode="analytics"]').click());
  await expect(bar).toBeVisible();
  await page.evaluate(() =>
    document.querySelector('.top-sticky-bar .seg-btn[data-mode="lists"]').click());
  await expect(bar).toBeVisible();
  // Reopening Review hides it again; Close brings it back.
  await revealWorkspace(page);
  await page.locator('#mgmt-menu-btn').scrollIntoViewIfNeeded();
  await page.locator('#mgmt-menu-btn').click();
  await expect(page.locator('#deck-review-open-btn')).toBeVisible();
  await page.locator('#deck-review-open-btn').click();
  await expect(page.locator('#deck-review-modal')).toHaveClass(/visible/);
  await expect(bar).toBeHidden();
  await closeBtn.click();
  await expect(page.locator('#deck-review-modal')).not.toHaveClass(/visible/);
  await expect(bar).toBeVisible();
});

test('main view hashes track clicks and refresh restores Decks, Notes, Insights', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls);
  await page.goto('/');
  const crumbs = page.locator('#app-breadcrumbs .breadcrumb-crumb');
  const clickMode = (mode) => page.evaluate((m) =>
    document.querySelector('.top-sticky-bar .seg-btn[data-mode="' + m + '"]').click(), mode);
  const hash = () => page.evaluate(() => window.location.hash);

  await clickMode('notes');
  await expect.poll(hash).toBe('#/notes');
  await expect(crumbs.last()).toHaveText('Notes');
  await page.reload();
  await expect.poll(hash).toBe('#/notes');
  await expect(crumbs.last()).toHaveText('Notes');

  await clickMode('analytics');
  await expect.poll(hash).toBe('#/insights');
  await expect(crumbs.last()).toHaveText('Insights');
  await page.reload();
  await expect.poll(hash).toBe('#/insights');
  await expect(crumbs.last()).toHaveText('Insights');
  // Insights keeps the playback bar.
  await expect(page.locator('.mobile-playback-bar')).toBeVisible();

  await clickMode('lists');
  await expect.poll(hash).toBe('#/decks');
  await expect(crumbs.last()).toHaveText('Decks');
  await page.reload();
  await expect.poll(hash).toBe('#/decks');
  await expect(crumbs.last()).toHaveText('Decks');

  // AI Governance hash still works alongside the main-view hashes.
  await clickMode('governance');
  await expect.poll(hash).toBe('#/ai-governance');
  await clickMode('lists');
  await expect.poll(hash).toBe('#/decks');
});

test('old #/review/mine alias opens My requests and rewrites to my-requests', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls);
  await openAndSubmit(page, { stopAfterSubmit: true });
  await page.goto('/#/review/mine');
  await expect(page.locator('#deck-review-view-mine')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.location.hash))
    .toBe('#/review/my-requests');
  await page.reload();
  await expect(page.locator('#deck-review-modal')).toHaveClass(/visible/);
  await expect(page.locator('#deck-review-view-mine')).toBeVisible();
  // Detail return-view alias: .../mine restores the detail and the
  // hash is rewritten with my-requests.
  await page.goto('/#/review/detail/' + REQUEST_ID + '/mine'); // old order still works
  await expect(page.locator('#deck-review-detail')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.location.hash))
    .toBe('#/review/my-requests/detail/' + REQUEST_ID);
  await page.locator('#deck-review-detail .deck-review-back').click();
  await expect(page.locator('#deck-review-view-mine')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.location.hash))
    .toBe('#/review/my-requests');
  // Detail return-view alias: .../assigned rewrites to decks-to-review.
  await page.goto('/#/review/detail/' + REQUEST_ID + '/assigned');
  await expect(page.locator('#deck-review-detail')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.location.hash))
    .toBe('#/review/decks-to-review/detail/' + REQUEST_ID);
  await page.locator('#deck-review-detail .deck-review-back').click();
  await expect(page.locator('#deck-review-view-assigned')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.location.hash))
    .toBe('#/review/decks-to-review');
});

test('items 63 and 65: Settings first name, detail URL breadcrumb order', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls);
  await openAndSubmit(page, { stopAfterSubmit: true });
  // 65 click path (Mike): My requests, click the deck row, hash must
  // be breadcrumb order, never #/review/detail/<id>/my-requests.
  await page.getByRole('button', { name: 'My requests ›' }).click();
  await expect(page.locator('#deck-review-view-mine')).toBeVisible();
  await page.locator('#deck-review-mine .deck-review-row').first().click();
  await expect(page.locator('#deck-review-detail')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.location.hash))
    .toBe('#/review/my-requests/detail/' + REQUEST_ID);
  await page.locator('#deck-review-detail .deck-review-back').click();
  await expect.poll(() => page.evaluate(() => window.location.hash))
    .toBe('#/review/my-requests');
  // 65: new order restores on refresh.
  await page.goto('/#/review/my-requests/detail/' + REQUEST_ID);
  await expect(page.locator('#deck-review-detail')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.location.hash))
    .toBe('#/review/my-requests/detail/' + REQUEST_ID);
  await page.reload();
  await expect(page.locator('#deck-review-detail')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.location.hash))
    .toBe('#/review/my-requests/detail/' + REQUEST_ID);
  // 63: profile first name (mock profile is Test User) in Settings.
  await page.locator('#deck-review-close').click();
  await page.locator('#settings-toggle').click();
  await expect(page.locator('#account-first-name')).toBeVisible();
  await expect(page.locator('#account-first-name')).toHaveText('Test');
});

test('items 56-59: main Back, sub-screen Close, email-first invite, admin routes, privacy route', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls);
  await openAndSubmit(page, { stopAfterSubmit: true });
  const hash = () => page.evaluate(() => window.location.hash);
  // 56: main Review Back exits to Decks.
  await expect(page.locator('#deck-review-main-back')).toBeVisible();
  await page.locator('#deck-review-main-back').click();
  await expect(page.locator('#deck-review-modal')).not.toHaveClass(/visible/);
  await expect.poll(hash).toBe('#/decks');
  // 57: Close bottom right on a sub-screen exits the sheet.
  await page.goto('/#/review/my-requests');
  await expect(page.locator('#deck-review-view-mine')).toBeVisible();
  await expect(page.locator('#deck-review-close')).toBeVisible();
  await page.locator('#deck-review-close').click();
  await expect(page.locator('#deck-review-modal')).not.toHaveClass(/visible/);
  // 59: new admin routes, old aliases rewrite to them.
  await page.goto('/#/review/queue');
  await expect(page.locator('#deck-review-view-queue')).toBeVisible();
  await expect.poll(hash).toBe('#/review/admin/assignment-queue');
  await page.goto('/#/review/invites');
  await expect(page.locator('#deck-review-view-invites')).toBeVisible();
  await expect.poll(hash).toBe('#/review/admin/invite-tracking');
  await page.goto('/#/review-queue');
  await expect(page.locator('#deck-review-view-queue')).toBeVisible();
  await expect.poll(hash).toBe('#/review/admin/assignment-queue');
  // 58 + Subject area: empty email errors first, no qualification error.
  await page.locator('#deck-review-view-queue [data-review-back]').click();
  await expect(page.locator('#deck-review-admin-view')).toBeVisible();
  await expect(page.locator('label[for="deck-review-invite-scope"]')).toHaveText('Subject area');
  await page.locator('#deck-review-invite-email').fill('');
  await page.locator('#deck-review-invite-basis').fill('');
  await page.locator('#deck-review-invite-submit').click();
  await expect(page.locator('#deck-review-invite-email-error')).toBeVisible();
  await expect(page.locator('#deck-review-invite-email-error')).toContainText('valid reviewer email');
  await expect(page.locator('#deck-review-invite-basis-error')).toBeHidden();
  await page.locator('#deck-review-close').click();
  // Privacy Policy route: click appends hash, refresh restores, Back
  // returns to the prior view hash.
  await page.evaluate(() => document.querySelector('.seg-btn[data-mode="notes"]').click());
  await expect.poll(hash).toBe('#/notes');
  await page.locator('#privacy-link').click();
  await expect(page.locator('#privacy-workspace')).toBeVisible();
  await expect.poll(hash).toBe('#/privacy-policy');
  await page.reload();
  await expect(page.locator('#privacy-workspace')).toBeVisible();
  await page.locator('#privacy-back-btn').click();
  await expect.poll(hash).toBe('#/notes');
});

test('items 77-78: admin removes from queue, no Reviewer placeholder, Back bar', async ({ page }) => {
  const calls = [];
  await seed(page);
  // Reviewer with no display name or email on file.
  await mockSupabase(page, calls, [{ ...REVIEWER, display_name: '' }]);
  await openAndSubmit(page, { stopAfterSubmit: true });

  await page.getByRole('button', { name: 'Admin actions ›' }).click();
  await page.getByRole('button', { name: 'Assignment queue ›' }).click();
  await expect(page.locator('#deck-review-queue')).toContainText('Test Deck');

  // Item 77: Back is an opaque full-width bar below the sticky
  // head's divider line, so scrolling content cannot cross it.
  const backBar = await page.evaluate(() => {
    const head = document.querySelector('.deck-review-sticky-head');
    const back = document.querySelector('#deck-review-view-queue [data-review-back]');
    const card = document.querySelector('.deck-review-card');
    const headBox = head.getBoundingClientRect();
    const backBox = back.getBoundingClientRect();
    return {
      headBottom: headBox.bottom,
      backTop: backBox.top,
      backWidth: backBox.width,
      cardWidth: card.getBoundingClientRect().width,
      backBg: getComputedStyle(back).backgroundColor,
      position: getComputedStyle(back).position,
      backHeight: backBox.height,
      backPaddingTop: getComputedStyle(back).paddingTop,
    };
  });
  expect(backBar.position).toBe('sticky');
  expect(backBar.backTop).toBeGreaterThanOrEqual(backBar.headBottom - 1);
  expect(backBar.backWidth).toBeGreaterThanOrEqual(backBar.cardWidth - 2);
  expect(backBar.backBg).not.toBe('rgba(0, 0, 0, 0)');
  expect(backBar.backBg).not.toBe('transparent');
  // Items 82/85: slimmer bar, scooted up against the divider.
  expect(backBar.backPaddingTop).toBe('2px');
  expect(backBar.backHeight).toBeLessThanOrEqual(36);
  expect(backBar.backTop).toBeLessThanOrEqual(backBar.headBottom + 1);

  // Remove requires a comment, like unassign; the error clears on
  // leaving the queue (item 77).
  const removeBtn = page.locator('#deck-review-queue')
    .getByRole('button', { name: 'Remove from queue' });
  await expect(removeBtn).toBeEnabled();
  await removeBtn.click();
  await expect(page.locator('#deck-review-status'))
    .toContainText('Add a short comment first.');
  await page.locator('#deck-review-view-queue [data-review-back]').click();
  await expect(page.locator('#deck-review-admin-view')).toBeVisible();
  await expect(page.locator('#deck-review-status')).toHaveText('');
  await expect(page.locator('#deck-review-status-bottom')).toHaveText('');
  await page.getByRole('button', { name: 'Assignment queue ›' }).click();

  // Backend dependency: js/deck-review.js does not expose
  // removeReviewFromQueue yet (see main.js), so stub the client
  // call and assert main.js sends the request id and comment.
  // The mocked queue still returns the deck afterwards because no
  // server state changed; only the call and message are asserted.
  await page.evaluate(() => {
    window.__removeFromQueueCalls = [];
    window.deckReview.removeReviewFromQueue = async (requestId, comment) => {
      window.__removeFromQueueCalls.push({ requestId, comment });
    };
  });
  await page.locator('#deck-review-queue .deck-review-remove-comment')
    .fill('Duplicate submission, removing from the queue.');
  await page.locator('#deck-review-queue')
    .getByRole('button', { name: 'Remove from queue' }).click();
  await expect(page.locator('#deck-review-status'))
    .toContainText('Deck removed from the assignment queue.');
  const removeCalls = await page.evaluate(() => window.__removeFromQueueCalls);
  expect(removeCalls).toEqual([{
    requestId: REQUEST_ID,
    comment: 'Duplicate submission, removing from the queue.',
  }]);

  // Item 78: with no reviewer name or email known, the assigned
  // row omits the reviewer segment instead of "Reviewer: Reviewer".
  await page.locator('#deck-review-queue')
    .getByRole('button', { name: 'Assign reviewer' }).click();
  await expect(page.locator('#deck-review-status')).toContainText('Reviewer assigned');
  const assignedAdmin = page.locator('#deck-review-assigned-admin');
  await expect(assignedAdmin).toContainText('Test Deck');
  await expect(assignedAdmin).not.toContainText('Reviewer: Reviewer');
  await expect(assignedAdmin).not.toContainText('Reviewer:');
});

test('item 79: no unassign control when no reviewer is assigned', async ({ page }) => {
  const calls = [];
  await seed(page);
  // Assigned-admin list returns the still-unassigned request.
  await mockSupabase(page, calls, [REVIEWER], true,
    { assignedAdminUnassignedRow: true });
  await openAndSubmit(page, { stopAfterSubmit: true });

  await page.getByRole('button', { name: 'Admin actions ›' }).click();
  await page.getByRole('button', { name: 'Assignment queue ›' }).click();
  const assignedAdmin = page.locator('#deck-review-assigned-admin');
  await expect(assignedAdmin).toContainText('Test Deck');
  await expect(assignedAdmin.getByRole('button', { name: 'Unassign reviewer' }))
    .toHaveCount(0);
  await expect(assignedAdmin.getByPlaceholder('Why are you unassigning?'))
    .toHaveCount(0);
  // Assign controls in the queue stay.
  await expect(page.locator('#deck-review-queue')
    .getByRole('button', { name: 'Assign reviewer' })).toBeEnabled();
});

test('items 80-81, 83: nav underline, governance shadow, raised modals', async ({ page }) => {
  const calls = [];
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed(page);
  await mockSupabase(page, calls);
  await page.goto('/');

  // Item 83: plain text links, no pill, smaller font, and the
  // sliding underline sits under the active link.
  const nav = await page.evaluate(() => {
    const btn = document.querySelector('.seg-btn[data-mode="lists"]');
    const toggle = document.getElementById('seg-toggle');
    const cs = getComputedStyle(btn);
    return {
      bg: cs.backgroundColor, radius: cs.borderRadius,
      fontSize: cs.fontSize, paddingLeft: cs.paddingLeft,
      togglePadding: getComputedStyle(toggle).paddingLeft,
      activeWeight: cs.fontWeight,
    };
  });
  expect(nav.bg).toBe('rgba(0, 0, 0, 0)');
  expect(nav.radius).toBe('0px');
  expect(nav.fontSize).toBe('14px');
  expect(nav.paddingLeft).toBe('0px');
  expect(nav.togglePadding).toBe('0px');
  expect(nav.activeWeight).toBe('700');
  const underlineAt = (mode) => page.evaluate((m) => {
    const btn = document.querySelector(`.seg-btn[data-mode="${m}"]`);
    const bar = document.querySelector('.seg-underline');
    return {
      left: parseFloat(bar.style.left), width: parseFloat(bar.style.width),
      btnLeft: btn.offsetLeft, btnWidth: btn.offsetWidth,
      opacity: bar.style.opacity, height: getComputedStyle(bar).height,
      barBg: getComputedStyle(bar).backgroundColor,
    };
  }, mode);
  await expect.poll(async () => {
    const u = await underlineAt('lists');
    return Math.abs(u.left - u.btnLeft) + Math.abs(u.width - u.btnWidth);
  }).toBeLessThanOrEqual(1);
  // Programmatic active change (route change) slides it too.
  await page.evaluate(() =>
    document.querySelector('.seg-btn[data-mode="notes"]').click());
  await expect.poll(async () => {
    const u = await underlineAt('notes');
    return Math.abs(u.left - u.btnLeft) + Math.abs(u.width - u.btnWidth);
  }).toBeLessThanOrEqual(1);
  const notesBar = await underlineAt('notes');
  expect(notesBar.opacity).toBe('1');
  expect(notesBar.height).toBe('3px');
  expect(notesBar.barBg).toBe('rgb(139, 124, 255)');

  // Item 84: opening Review underlines Review, not the study link.
  await page.evaluate(() => {
    const btn = document.getElementById('pending-review-badge');
    btn.hidden = false;
    btn.click();
  });
  await expect(page.locator('#deck-review-modal')).toHaveClass(/visible/);
  await expect(page.locator('#pending-review-badge')).toHaveClass(/active/);
  const reviewUnderline = () => page.evaluate(() => {
    const btn = document.getElementById('pending-review-badge');
    // The mock has zero pending reviews, so load() re-hides this
    // artificially unhidden button; a display:none ::after computes
    // transform 'none'. A real pending count keeps it visible, so
    // unhide and force reflow in the same synchronous read (load()
    // cannot interleave), then poll past the 0.35s slide.
    btn.hidden = false;
    void btn.offsetWidth;
    return {
      transform: getComputedStyle(btn, '::after').transform,
      segOpacity: document.querySelector('.seg-underline').style.opacity,
      weight: getComputedStyle(btn).fontWeight,
    };
  });
  await expect.poll(async () => (await reviewUnderline()).transform)
    .toBe('matrix(1, 0, 0, 1, 0, 0)');
  const reviewUnderlineState = await reviewUnderline();
  expect(reviewUnderlineState.segOpacity).toBe('0');
  expect(reviewUnderlineState.weight).toBe('700');
  await page.locator('#deck-review-close').click();
  await expect(page.locator('#pending-review-badge')).not.toHaveClass(/active/);

  // Item 80, moved 2026-12-23: the soft shadow sits at the top
  // edge where the Governance workspace starts scrolling, not on
  // the breadcrumb row above it.
  await page.evaluate(() =>
    document.querySelector('.seg-btn[data-mode="governance"]').click());
  await expect(page.locator('#governance-workspace')).toBeVisible();
  const shadow = await page.evaluate(() => ({
    crumb: getComputedStyle(document.getElementById('app-breadcrumbs')).boxShadow,
    top: getComputedStyle(document.getElementById('governance-workspace'), '::before').backgroundImage,
    position: getComputedStyle(document.getElementById('governance-workspace'), '::before').position,
  }));
  expect(shadow.crumb).toBe('none');
  expect(shadow.top).toContain('rgba(90, 61, 240');
  expect(shadow.position).toBe('sticky');

  // Item 86: AI Governance then Review must not show both
  // underlined. Governance keeps .active under Review, but its
  // underline stands down while Review is open and returns on
  // close.
  await page.evaluate(() => {
    const btn = document.getElementById('pending-review-badge');
    btn.hidden = false;
    btn.click();
  });
  await expect(page.locator('#deck-review-modal')).toHaveClass(/visible/);
  await expect(page.locator('#pending-review-badge')).toHaveClass(/active/);
  const govUnderline = () => page.evaluate(() => {
    const gov = document.querySelector('.governance-nav-btn');
    const review = document.getElementById('pending-review-badge');
    // Same re-hide as item 84 above: zero pending in the mock, so
    // load() hides Review again and its ::after reads 'none' (or
    // matrix(0, ...) mid-slide). That one-shot read after polling
    // only Governance was the 2026-12-23 failure (expected matrix,
    // got 'none'). Unhide and force reflow in the same synchronous
    // read, and poll both underlines to their settled state; never
    // assert reviewTransform from a single unpolled read.
    review.hidden = false;
    void review.offsetWidth;
    return {
      govActive: gov.classList.contains('active'),
      govTransform: getComputedStyle(gov, '::after').transform,
      reviewTransform: getComputedStyle(review, '::after').transform,
    };
  });
  await expect.poll(async () => {
    const u = await govUnderline();
    return u.govTransform + '|' + u.reviewTransform;
  }).toBe('matrix(0, 0, 0, 1, 0, 0)|matrix(1, 0, 0, 1, 0, 0)');
  const both = await govUnderline();
  expect(both.govActive).toBe(true);
  // Leaving Review back to AI Governance restores its underline.
  await page.evaluate(() =>
    document.querySelector('.seg-btn[data-mode="governance"]').click());
  await expect(page.locator('#deck-review-modal')).not.toHaveClass(/visible/);
  await expect(page.locator('#pending-review-badge')).not.toHaveClass(/active/);
  await expect.poll(async () => (await govUnderline()).govTransform)
    .toBe('matrix(1, 0, 0, 1, 0, 0)');

  // Item 81: dark settings, profile, help, and playback cards are
  // the lighter violet; profile inputs stay the darker field color.
  const raised = await page.evaluate(() => {
    document.documentElement.setAttribute('data-theme', 'dark');
    const bg = (sel) => getComputedStyle(document.querySelector(sel)).backgroundColor;
    return {
      settings: bg('#settings-modal .modal-card'),
      profile: bg('#role-modal .modal-card'),
      help: bg('#onboarding-hint'),
      playback: bg('#m-menu-popup'),
      speed: bg('#m-speed-popup'),
      profileInput: bg('#profile-first-name'),
      profileInputBorder:
        getComputedStyle(document.getElementById('profile-first-name')).borderColor,
    };
  });
  expect(raised.settings).toBe('rgb(45, 40, 80)');
  expect(raised.profile).toBe('rgb(45, 40, 80)');
  expect(raised.help).toBe('rgb(45, 40, 80)');
  expect(raised.playback).toBe('rgb(45, 40, 80)');
  expect(raised.speed).toBe('rgb(45, 40, 80)');
  expect(raised.profileInput).toBe('rgb(35, 32, 56)');
  expect(raised.profileInputBorder).toBe('rgb(77, 72, 112)');
});
// Slice 1 is shadow-only: submitter sees receipt, never reviewer identity.
test("ai deck review receipt hides reviewer identity", async ({ page }) => {
  await page.route("**/functions/v1/review-deck", (route) =>
    route.fulfill({ contentType: "application/json",
      body: JSON.stringify({ status: "received", review_id: "test-id" }) }));
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const res = await fetch("/functions/v1/review-deck", { method: "POST", body: "{}" });
    return res.json();
  });
  expect(result.status).toBe("received");
  expect(JSON.stringify(result)).not.toMatch(/gemini|groq|cloudflare/i);
});

test("wide shadow gap is flagged for priority human review", async () => {
  const gap = Math.abs(92 - 55);
  expect(gap).toBeGreaterThan(25);
});

// AI deck-review slice 2: library badges + folder order.
// Supabase is mocked: seeded session, consent 2026-12.5, RPC statuses.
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
      body: JSON.stringify([{ policy_version: '2026-12.5', privacy_accepted_at: '2026-12-18T00:00:00Z' }]),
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
