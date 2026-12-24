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
    body: JSON.stringify([{ policy_version: '2026-12.4' }]),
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
    if (name === 'list_my_deck_review_requests') result = [REQUEST];
    if (name === 'list_assigned_deck_review_requests') result = [];
    if (name === 'list_decision_log_for_request') result = HISTORY;
    if (name === 'list_decision_log_admin') result = ADMIN_LOG;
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

test('admin sees the full decision log in Admin actions', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, true);
  await openAdmin(page);

  const log = page.locator('#deck-review-decision-log');
  await expect(log).toContainText('Test Deck — Approved');
  await expect(log).toContainText('Other Deck — Rejected');
  await expect(log).toContainText('Test (UAT)');
  await expect(log.locator('button')).toHaveCount(0);
  expect(calls.some((c) => c.name === 'list_decision_log_admin')).toBe(true);
});

test('non-admin never fetches the full decision log', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, false);
  await openAdmin(page);

  await expect(page.locator('#deck-review-decision-log'))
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
