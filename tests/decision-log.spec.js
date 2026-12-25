// @ts-check
const { test, expect } = require('@playwright/test');
const { revealWorkspace } = require('./helpers');

// Decision log + Test/Production record type + help wording.
// Supabase is fully mocked. These tests never write to the live
// database. Server-side rules (append-only trigger, Production
// validation, public totals counting Production only) live in
// sql/decision-log.sql; here we verify the UI contract: toggle
// defaults to Test, Production needs subject area, qualification
// basis, and confirmation, history/log are read-only, non-admins
// never fetch the full log, and public totals show counts only.

test.use({ serviceWorkers: 'block' });

const USER = {
  id: '00000000-0000-4000-8000-000000000101',
  email: 'decision-log-test@example.com',
  aud: 'authenticated',
  role: 'authenticated',
};
const REVIEWER_ID = '00000000-0000-4000-8000-000000000102';
const DECK_ID = '00000000-0000-4000-8000-000000000201';
const REQUEST_ID = '00000000-0000-4000-8000-000000000301';

const REQUEST = {
  id: REQUEST_ID,
  deck_id: DECK_ID,
  requester_id: USER.id,
  reviewer_id: REVIEWER_ID,
  deck_name: 'Test Deck',
  cards: [{ front: 'Term one', back: 'Definition one' }],
  content_hash: 'a'.repeat(64),
  review_standard_version: '2026-12.1',
  status: 'approved',
  record_type: 'production',
  submitted_at: '2026-12-23T12:00:00Z',
  decided_at: '2026-12-23T13:00:00Z',
  decision_reason: 'Accurate and complete.',
};

const HISTORY = [
  {
    id: 'd1', action: 'assigned', actor_name: 'Admin User',
    actor_role: 'admin', record_type: 'production',
    created_at: '2026-12-23T12:05:00Z', comment: null,
    deck_name: 'Test Deck',
  },
  {
    id: 'd2', action: 'question_flagged', actor_name: 'Expert Reviewer',
    actor_role: 'reviewer', record_type: 'production',
    created_at: '2026-12-23T12:30:00Z',
    question_front: 'Term one', comment: 'Needs a source',
    deck_name: 'Test Deck',
  },
  {
    id: 'd3', action: 'approved', actor_name: 'Expert Reviewer',
    actor_role: 'reviewer', record_type: 'production',
    created_at: '2026-12-23T13:00:00Z',
    comment: 'Accurate and complete.', deck_name: 'Test Deck',
  },
];

const ADMIN_LOG = [
  ...HISTORY,
  {
    id: 'd5', action: 'changes_requested', actor_name: 'Expert Reviewer',
    actor_role: 'reviewer', record_type: 'production',
    created_at: '2026-12-23T13:30:00Z',
    comment: 'Add sources', deck_name: 'Test Deck',
  },
  {
    id: 'd6', action: 'human_override', actor_name: 'Admin User',
    actor_role: 'admin', record_type: 'production',
    created_at: '2026-12-23T13:45:00Z',
    comment: 'Override reason', deck_name: 'Test Deck',
  },
  {
    id: 'd7', action: 'removed_from_queue', actor_name: 'Admin User',
    actor_role: 'admin', record_type: 'test',
    created_at: '2026-12-23T13:50:00Z',
    comment: 'Duplicate request', deck_name: 'Queued Deck',
  },
  {
    id: 'd4', action: 'rejected', actor_name: 'Other Reviewer',
    actor_role: 'reviewer', record_type: 'test',
    created_at: '2026-12-23T14:00:00Z',
    comment: 'Test rejection', deck_name: 'Other Deck',
  },
];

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

async function mockSupabase(page, calls, isAdmin, overrides = {}) {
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
  await page.route('**/functions/v1/invite-reviewer', async (route) => {
    calls.push({ name: 'invite-reviewer', body: route.request().postDataJSON() });
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ reviewer_id: REVIEWER_ID, status: 'invited' }),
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
    if (name === 'get_my_access_capabilities') {
      result = { role: isAdmin ? 'admin' : 'user', isAdmin, isReviewer: isAdmin };
    }
    if (name === 'list_my_deck_review_requests') result = overrides.mine || [REQUEST];
    if (name === 'list_assigned_deck_review_requests') result = overrides.assigned || [];
    if (name === 'list_unassigned_deck_reviews') result = overrides.queue || [];
    if (name === 'list_closed_deck_reviews_admin') result = overrides.closed || [];
    if (name === 'decide_deck_review') result = { ...REQUEST, status: body.p_decision };
    if (name === 'override_deck_review' && overrides.overrideError) {
      await route.fulfill({
        status: 400, contentType: 'application/json',
        body: JSON.stringify({ message: overrides.overrideError }),
      });
      return;
    }
    if (name === 'override_deck_review') result = { ...REQUEST, status: body.p_decision };
    if (name === 'create_exception') result = { id: 'exception-1', status: 'open' };
    if (name === 'remove_deck_review_from_queue') result = { ...REQUEST, status: 'removed_from_queue' };
    if (name === 'list_decision_log_for_request') result = overrides.history || HISTORY;
    if (name === 'list_decision_log_admin') result = overrides.adminLog || ADMIN_LOG;
    if (name === 'get_public_decision_totals') {
      result = { total: 3, approved: 2, rejected: 1 };
    }
    if (name === 'submit_deck_review') {
      result = {
        ...REQUEST, status: 'pending_review',
        record_type: body.p_record_type, decision_reason: null,
      };
    }
    if (name.startsWith('list_') && result === null) result = [];
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify(result),
    });
  });
}

async function openReview(page) {
  await page.goto('/');
  const dismiss = page.locator('#onboarding-dismiss');
  if (await dismiss.isVisible().catch(() => false)) await dismiss.click();
  await revealWorkspace(page);
  await page.locator('#mgmt-menu-btn').click();
  await page.locator('#deck-review-open-btn').click();
  await expect(page.locator('#deck-review-modal')).toHaveClass(/visible/);
}

async function openAdmin(page) {
  await openReview(page);
  await page.getByRole('button', { name: 'Admin actions ›' }).click();
  await expect(page.locator('#deck-review-admin-view')).toBeVisible();
}

test('invite toggle defaults to Test; Production needs subject, basis, and confirmation', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, true);
  await openAdmin(page);

  await expect(page.locator('#deck-review-invite-record-test')).toBeChecked();
  await expect(page.locator('#deck-review-invite-record-production')).not.toBeChecked();

  await page.locator('#deck-review-invite-email').fill('expert@example.com');
  await page.locator('#deck-review-invite-basis')
    .fill('Certified subject expert with ten years in the field');
  await page.locator('#deck-review-invite-record-production').check();

  // No subject area: blocked inline, nothing sent.
  await page.locator('#deck-review-invite-submit').click();
  await expect(page.locator('#deck-review-invite-scope-error'))
    .toContainText('Production invites need a subject area.');
  expect(calls.some((c) => c.name === 'invite-reviewer')).toBe(false);

  // Subject area set: confirmation appears; cancelling resets to Test.
  await page.locator('#deck-review-invite-scope').fill('AI Governance');
  await page.locator('#deck-review-invite-submit').click();
  await expect(page.locator('#confirm-modal-message'))
    .toContainText('stamped Production');
  await page.locator('#confirm-modal-cancel').click();
  await expect(page.locator('#deck-review-invite-record-test')).toBeChecked();
  expect(calls.some((c) => c.name === 'invite-reviewer')).toBe(false);

  // Confirming sends Production to the Edge Function and stamps the
  // submitted request Production.
  await page.locator('#deck-review-invite-record-production').check();
  await page.locator('#deck-review-invite-submit').click();
  await expect(page.locator('#confirm-modal-message'))
    .toContainText('stamped Production');
  await page.locator('#confirm-modal-ok').click();
  await expect(page.locator('#deck-review-status'))
    .toContainText('Invite sent and deck assigned for review.');
  const invite = calls.find((c) => c.name === 'invite-reviewer');
  expect(invite.body.record_type).toBe('production');
  expect(invite.body.subject_scope).toBe('AI Governance');
  const submit = calls.find((c) => c.name === 'submit_deck_review');
  expect(submit.body.p_record_type).toBe('production');
});

test('detail shows decision history read-only with record type', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, false);
  await openReview(page);
  await page.getByRole('button', { name: 'My requests ›' }).click();
  await page.locator('#deck-review-mine .deck-review-row').first().click();

  await expect(page.locator('p.deck-review-record-type'))
    .toContainText('Record type: Production');
  const history = page.locator('.deck-review-history');
  await expect(history).toContainText('Decision history');
  await expect(history).toContainText('Assigned');
  await expect(history).toContainText('Flagged: Term one — Needs a source');
  await expect(history).toContainText('Approved');
  await expect(history).toContainText('Accurate and complete.');
  // Immutable UI: no edit or delete controls anywhere in history.
  await expect(history.locator('button')).toHaveCount(0);
  expect(calls.some((c) => c.name === 'list_decision_log_for_request')).toBe(true);
});

test('admin opens the full decision log from Admin actions', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, true);
  await openAdmin(page);

  await expect(page.locator('#deck-review-decision-log-recent'))
    .toHaveText('7 recent records');
  await expect(page.locator('#deck-review-admin-view #deck-review-decision-log'))
    .toHaveCount(0);
  const matrixColors = await page.locator('#deck-review-access-matrix').evaluate((el) => ({
    header: getComputedStyle(el.querySelector('th')).backgroundColor,
    body: getComputedStyle(el.querySelector('td')).backgroundColor,
  }));
  expect(matrixColors.header).toBe('rgb(51, 42, 94)');
  expect(matrixColors.body).toBe('rgb(68, 58, 120)');
  await page.locator('.decision-log-open-btn').click();
  await expect(page.locator('#deck-review-view-decisions')).toBeVisible();
  await expect(page).toHaveURL(/#\/review\/admin\/decision-log$/);
  const log = page.locator('#deck-review-decision-log');
  await expect(log).toContainText('Test Deck — Approved');
  await expect(log).toContainText('Other Deck — Rejected');
  await expect(log).toContainText('Sent back for changes');
  await expect(log).toContainText('Override · Admin User');
  await expect(log).toContainText('Removed from queue');
  await expect(log).toContainText('Test (UAT)');
  await expect(log.locator('button')).toHaveCount(0);
  await expect(page.locator('#deck-review-export-test')).toBeVisible();
  await expect(page.locator('#deck-review-export-production')).toBeVisible();
  expect(calls.some((c) => c.name === 'list_decision_log_admin')).toBe(true);
});

test('decision log pages 20 at a time and filters search, action, type, and date', async ({ page }) => {
  const calls = [];
  const rows = Array.from({ length: 25 }, (_, i) => ({
    id: `page-${i}`,
    action: i === 24 ? 'human_override' : 'approved',
    actor_name: i === 24 ? 'Override Admin' : 'Expert Reviewer',
    actor_role: i === 24 ? 'admin' : 'reviewer',
    record_type: i % 2 ? 'test' : 'production',
    created_at: new Date(Date.now() - i * 60000).toISOString(),
    comment: i === 24 ? 'Needle comment' : `Record ${i}`,
    deck_name: `Deck ${i}`,
  }));
  await seed(page);
  await mockSupabase(page, calls, true, { adminLog: rows });
  await openAdmin(page);
  await page.locator('.decision-log-open-btn').click();

  await expect(page.locator('#deck-review-decision-summary')).toContainText('25');
  await expect(page.locator('#deck-review-decision-log .deck-review-decision-row'))
    .toHaveCount(20);
  await expect(page.locator('#deck-review-decision-showing'))
    .toHaveText('Showing 20 of 25');
  await page.locator('#deck-review-decision-load-more').click();
  await expect(page.locator('#deck-review-decision-log .deck-review-decision-row'))
    .toHaveCount(25);
  await expect(page.locator('#deck-review-decision-load-more')).toBeHidden();

  await page.locator('#deck-review-decision-search').fill('Needle');
  await expect(page.locator('#deck-review-decision-log .deck-review-decision-row'))
    .toHaveCount(1);
  await page.locator('#deck-review-decision-search').fill('');
  await page.locator('#deck-review-decision-action').selectOption('human_override');
  await expect(page.locator('#deck-review-decision-log')).toContainText('Override Admin');
  await page.locator('#deck-review-decision-action').selectOption('');
  await page.locator('#deck-review-decision-record').selectOption('test');
  await expect(page.locator('#deck-review-decision-showing'))
    .toHaveText('Showing 12 of 12');
  await page.locator('#deck-review-decision-record').selectOption('');
  await page.locator('#deck-review-decision-date').selectOption('7');
  await expect(page.locator('#deck-review-decision-log .deck-review-decision-row'))
    .toHaveCount(20);
});

test('non-admin never fetches the full decision log', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, false);
  await openAdmin(page);

  await expect(page.locator('#deck-review-decision-log-recent'))
    .toContainText('Only administrators can see the full decision log.');
  await expect(page.locator('#deck-review-invite-record-production'))
    .toBeDisabled();
  expect(calls.some((c) => c.name === 'list_decision_log_admin')).toBe(false);
});

test('public governance shows Production totals only, no details', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
  });
  await page.route('**/rest/v1/rpc/*', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name === 'get_public_decision_totals') {
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ total: 3, approved: 2, rejected: 1 }),
      });
    } else {
      await route.abort();
    }
  });
  await page.goto('/#/ai-governance');
  const panel = page.locator('#governance-workspace .gov-card').nth(3);
  await expect(panel).toContainText('AI deck review panel');
  await panel.locator('.gov-card-head').click();
  await expect(panel.locator('.gov-card-body')).toContainText(
    'Production human decisions: 3 total · 2 approved · 1 rejected (test records excluded)');
  const workspace = page.locator('#governance-workspace');
  await expect(workspace).not.toContainText('Test Deck');
  await expect(workspace).not.toContainText('Needs a source');
  await expect(workspace).not.toContainText('Expert Reviewer');
});

test('help wording leads with the trusted record line', async ({ page }) => {
  await page.goto('/');
  const hint = page.locator('#onboarding-hint');
  await expect(hint).toContainText(
    'Vault Recall helps you capture knowledge, verify it with experts and governed AI, and keep a trusted record of decisions.');
  await expect(hint).toContainText(
    'Build decks, get them expert-reviewed, and study with confidence. Turn any two-column list into a study deck.');
});


test('reviewer can send a deck back for changes with reason and attestation', async ({ page }) => {
  const calls = [];
  const pending = {
    ...REQUEST,
    requester_id: '00000000-0000-4000-8000-000000000103',
    reviewer_id: USER.id,
    status: 'pending_review',
    decided_at: null,
    decision_reason: null,
  };
  await seed(page);
  await mockSupabase(page, calls, false, { assigned: [pending], mine: [] });
  await openReview(page);
  await page.getByRole('button', { name: 'Decks to review ›' }).click();
  await page.locator('#deck-review-assigned .deck-review-row').first().click();

  const detail = page.locator('#deck-review-detail');
  await detail.locator('select.ctrl-select').first().selectOption('incomplete');
  await detail.locator('textarea').fill('Add a source for term one.');
  await detail.locator('.deck-review-attest input[type="checkbox"]').check();
  await detail.getByRole('button', { name: 'Send back for changes' }).click();

  await expect(page.locator('#deck-review-status'))
    .toContainText('Deck sent back for changes.');
  const decide = calls.find((c) => c.name === 'decide_deck_review');
  expect(decide.body.p_decision).toBe('changes_requested');
  expect(decide.body.p_reason_code).toBe('incomplete');
  expect(decide.body.p_reason).toContain('Add a source');
});

test('original reviewer admin can override own decision with reason, attestation, and confirmation', async ({ page }) => {
  const calls = [];
  const closed = {
    ...REQUEST,
    requester_id: '00000000-0000-4000-8000-000000000103',
    reviewer_id: USER.id,
    status: 'approved',
  };
  await seed(page);
  await mockSupabase(page, calls, true, { closed: [closed], mine: [] });
  await openAdmin(page);
  await page.locator('#deck-review-closed-admin .deck-review-row').first().click();

  const panel = page.locator('.deck-review-override');
  await expect(panel.locator('h5')).toHaveText('Override');
  await expect(panel.locator('.deck-review-override-submit')).toHaveText('Override');
  await panel.locator('.deck-review-override-outcome').selectOption('rejected');
  await panel.locator('.deck-review-override-code').selectOption('incomplete');
  await panel.locator('.deck-review-override-reason')
    .fill('New evidence shows the approval was premature.');
  await panel.locator('.deck-review-exception-risk').fill('Approval may be premature.');
  await panel.locator('.deck-review-exception-owner').fill('Admin User');
  await panel.locator('.deck-review-exception-due').fill('2027-01-25');
  await panel.locator('.deck-review-override-attest').check();
  await panel.locator('.deck-review-override-submit').click();
  await expect(page.locator('#confirm-modal-message'))
    .toContainText('original decision will remain');
  await page.locator('#confirm-modal-ok').click();

  await expect(page.locator('#deck-review-status'))
    .toContainText('Override recorded.');
  const override = calls.find((c) => c.name === 'override_deck_review');
  expect(override.body.p_decision).toBe('rejected');
  expect(override.body.p_reason_code).toBe('incomplete');
  expect(override.body.p_reason).toContain('New evidence');
  const exception = calls.find((c) => c.name === 'create_exception');
  expect(exception.body.p_risk_accepted).toContain('premature');
  expect(exception.body.p_owner).toBe('Admin User');
  expect(exception.body.p_review_due).toBe('2027-01-25');
});

test('admin can remove a pending assignment from the queue with a comment', async ({ page }) => {
  const calls = [];
  const queued = {
    ...REQUEST,
    requester_id: '00000000-0000-4000-8000-000000000103',
    reviewer_id: null,
    status: 'pending_assignment',
    decided_at: null,
    decision_reason: null,
  };
  await seed(page);
  await mockSupabase(page, calls, true, { queue: [queued], mine: [] });
  await openAdmin(page);
  await page.getByRole('button', { name: 'Assignment queue ›' }).click();

  const row = page.locator('#deck-review-queue .deck-review-queue-row').first();
  await row.locator('.deck-review-remove-comment').fill('Duplicate request');
  await row.getByRole('button', { name: 'Remove from queue' }).click();

  await expect(page.locator('#deck-review-status'))
    .toContainText('Deck removed from the assignment queue.');
  const remove = calls.find((c) => c.name === 'remove_deck_review_from_queue');
  expect(remove.body.p_request_id).toBe(REQUEST_ID);
  expect(remove.body.p_comment).toBe('Duplicate request');
});

test('submitter override error is shown once, with no duplicate above the button', async ({ page }) => {
  const calls = [];
  const closed = {
    ...REQUEST,
    requester_id: USER.id,
    reviewer_id: REVIEWER_ID,
    status: 'rejected',
  };
  const message = 'The submitter cannot override their own deck review';
  await seed(page);
  await mockSupabase(page, calls, true, {
    closed: [closed], mine: [], overrideError: message,
  });
  await openAdmin(page);
  await page.locator('#deck-review-closed-admin .deck-review-row').first().click();
  const panel = page.locator('.deck-review-override');
  await panel.locator('.deck-review-override-outcome').selectOption('approved');
  await panel.locator('.deck-review-override-reason')
    .fill('Trying to override my own submission.');
  await panel.locator('.deck-review-exception-risk').fill('Approval may be premature.');
  await panel.locator('.deck-review-exception-owner').fill('Admin User');
  await panel.locator('.deck-review-exception-due').fill('2027-01-25');
  await panel.locator('.deck-review-override-attest').check();
  await panel.locator('.deck-review-override-submit').click();
  await page.locator('#confirm-modal-ok').click();

  await expect(page.locator('#deck-review-status')).toHaveText(message);
  await expect(page.locator('#deck-review-status-bottom')).toHaveText('');
  await expect(panel.locator('.deck-review-flag-error')).toHaveCount(0);
  const occurrences = await page.locator('#deck-review-modal').evaluate(
    (el, text) => el.innerText.split(text).length - 1, message);
  expect(occurrences).toBe(1);
});

test('signing out from Admin actions lands on Home in guest mode', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, true);
  await openAdmin(page);
  await page.locator('#account-indicator').click();
  await expect(page.locator('#role-signout')).toBeVisible();
  await page.locator('#role-signout').click();

  await expect(page.locator('#deck-review-modal')).not.toHaveClass(/visible/);
  await expect(page.locator('#role-modal')).not.toHaveClass(/visible/);
  await expect(page.locator('#account-indicator')).toHaveText('Guest');
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#/decks');
  await expect(page.locator('#library-sidebar')).toBeVisible();
});

test('Review Back bar blends with the sticky head', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, true);
  await openAdmin(page);
  const styles = await page.evaluate(() => {
    const head = document.querySelector('.deck-review-sticky-head');
    const back = document.querySelector('#deck-review-admin-view .deck-review-back');
    const hs = getComputedStyle(head);
    const bs = getComputedStyle(back);
    return {
      headBorderBottom: hs.borderBottomWidth,
      headPaddingBottom: hs.paddingBottom,
      backMarginTop: bs.marginTop,
      backBorderTop: bs.borderTopWidth,
      backBackground: bs.backgroundColor,
      backColor: bs.color,
    };
  });
  expect(styles.headBorderBottom).toBe('0px');
  expect(styles.headPaddingBottom).toBe('0px');
  expect(styles.backMarginTop).toBe('0px');
  expect(styles.backBorderTop).toBe('0px');
  if (await page.evaluate(() => window.matchMedia('(hover: hover)').matches)) {
    await page.locator('#deck-review-admin-view .deck-review-back').hover();
    const hover = await page.evaluate(() => {
      const bs = getComputedStyle(
        document.querySelector('#deck-review-admin-view .deck-review-back'));
      return { background: bs.backgroundColor, color: bs.color };
    });
    expect(hover.background).toBe(styles.backBackground);
    expect(hover.color).not.toBe(styles.backColor);
  }
});
