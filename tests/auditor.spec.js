// @ts-check
const { test, expect } = require('@playwright/test');
const { revealWorkspace } = require('./helpers');

test.use({ serviceWorkers: 'block' });

const USER = {
  id: '00000000-0000-4000-8000-000000000101',
  email: 'auditor-test@example.com',
  aud: 'authenticated',
  role: 'authenticated',
};
const RECORDS = [
  {
    id: 'audit-1', action: 'approved', actor_name: 'Expert Reviewer',
    actor_role: 'reviewer', record_type: 'production',
    created_at: '2026-12-25T12:00:00Z', deck_name: 'Vietnamese Basics',
    comment: 'Accurate and complete.', content_hash: 'a'.repeat(64),
    previous_status: 'pending_review', new_status: 'approved',
    request_id: 'request-1', evidence: {},
  },
  {
    id: 'audit-2', action: 'human_override', actor_name: 'Admin User',
    actor_role: 'admin', record_type: 'production',
    created_at: '2026-12-25T13:00:00Z', deck_name: 'Vietnamese Basics',
    comment: 'Override reason', content_hash: 'b'.repeat(64),
    previous_status: 'approved', new_status: 'rejected',
    request_id: 'request-1', evidence: {},
  },
  {
    id: 'audit-4', action: 'audit_search', actor_name: 'Admin User',
    actor_role: 'admin', record_type: 'test',
    created_at: '2026-12-25T15:00:00Z', deck_name: null,
    comment: null, content_hash: null,
    previous_status: null, new_status: null,
    request_id: null, evidence: {},
  },
  {
    id: 'audit-3', action: 'rejected', actor_name: 'Other Reviewer',
    actor_role: 'reviewer', record_type: 'test',
    created_at: '2026-12-25T14:00:00Z', deck_name: 'Other Deck',
    comment: 'Needs work', content_hash: 'c'.repeat(64),
    previous_status: 'pending_review', new_status: 'rejected',
    request_id: 'request-2', evidence: {},
  },
];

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

async function mockSupabase(page, calls, role) {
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
    body: JSON.stringify([{ id: 'deck-1', name: 'Test Deck', updated_at: new Date().toISOString() }]),
  }));
  await page.route('**/rest/v1/list_rows*', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify([{ id: 'row-1', list_id: 'deck-1', a: 'Term one', b: 'Definition one', row_order: 0 }]),
  }));
  for (const table of ['notes', 'test_results']) {
    await page.route(`**/rest/v1/${table}*`, (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: '[]',
    }));
  }
  await page.route('**/functions/v1/export-audit-package*', async (route) => {
    calls.push({ name: 'export-audit-package', body: route.request().postDataJSON() });
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ manifest: { record_count: 0 }, records: [], signature: 'x' }),
    });
  });
  await page.route('**/rest/v1/rpc/*', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    const body = route.request().postDataJSON() || {};
    calls.push({ name, body });
    let result = null;
    const isAdmin = role === 'admin';
    const isAuditor = role === 'auditor';
    if (name === 'is_reviewer_invite_admin') result = isAdmin;
    if (name === 'get_my_audit_access') {
      result = { role, isAuditor, isAdmin };
    }
    if (name === 'get_my_access_capabilities') {
      result = { role, isAdmin, isAuditor, isReviewer: false };
    }
    if (name === 'list_audit_decision_records') {
      result = RECORDS.filter((r) =>
        (!body.p_search || JSON.stringify(r).toLowerCase()
          .includes(String(body.p_search).toLowerCase())) &&
        (!body.p_record_type || r.record_type === body.p_record_type) &&
        (!body.p_action || r.action === body.p_action) &&
        (!body.p_outcome || r.action === body.p_outcome || r.new_status === body.p_outcome));
    }
    if (name === 'get_audit_decision_record') {
      const record = RECORDS.find((r) => r.id === body.p_id) || RECORDS[0];
      result = {
        record,
        related: RECORDS.filter((r) => r.request_id === record.request_id),
      };
    }
    if (name === 'set_auditor_access') {
      result = { user_id: 'target-1', isAuditor: body.p_grant };
    }
    if (name === 'get_public_decision_totals') {
      result = { total: 0, approved: 0, rejected: 0 };
    }
    if (name.startsWith('list_') && result === null) result = [];
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify(result),
    });
  });
}

async function openAudit(page) {
  await page.goto('/#/decks');
  const dismiss = page.locator('#onboarding-dismiss');
  if (await dismiss.isVisible().catch(() => false)) await dismiss.click();
  await revealWorkspace(page);
  if (await page.locator('#mobile-nav').isVisible().catch(() => false)) {
    await page.locator('#mobile-nav-shield').click();
    await expect(page.locator('#mobile-nav-menu')).toBeVisible();
    await page.locator('#mobile-nav-audit').click();
  } else {
    await page.locator('#audit-nav-btn').click();
  }
  await expect(page.locator('#audit-workspace')).toBeVisible();
}

test('auditor sees Audit between AI Governance and Review, searches live, and stays read-only', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, 'auditor');
  await page.goto('/#/decks');
  // Desktop header Audit hides on mobile; there it lives in the
  // shield popup instead.
  if (await page.locator('#mobile-nav').isVisible().catch(() => false)) {
    await page.locator('#mobile-nav-shield').click();
    await expect(page.locator('#mobile-nav-audit')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#mobile-nav-menu')).toBeHidden();
  } else {
    await expect(page.locator('#audit-nav-btn')).toBeVisible();
  }
  // On mobile the topbar may wrap; DOM order is the contract there.
  const domOrder = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll(
      '.topbar-actions .governance-nav-btn, .topbar-actions #audit-nav-btn, .topbar-actions #pending-review-badge')];
    return nodes.map((n) => n.id || n.className);
  });
  expect(domOrder[0]).toContain('governance');
  expect(domOrder[1]).toBe('audit-nav-btn');
  expect(domOrder[2]).toBe('pending-review-badge');

  await openAudit(page);
  // Audit activity is logged but stays out of the default list.
  await expect(page.locator('.audit-record')).toHaveCount(3);
  await expect(page.locator('#audit-status')).toHaveText('Showing 3 records');
  await expect(page.locator('#active-item-title')).toBeHidden();
  await expect(page.locator('#mgmt-menu-btn')).toBeHidden();
  await expect(page.locator('.mobile-playback-bar')).toBeHidden();
  await page.locator('#audit-action').selectOption('audit_search');
  await expect(page.locator('.audit-record')).toHaveCount(1);
  await expect(page.locator('.audit-record').first()).toContainText('Audit search');
  await page.locator('#audit-action').selectOption('');
  await expect(page.locator('.audit-record')).toHaveCount(3);
  await page.locator('#audit-search').fill('Vietnamese');
  await expect(page.locator('.audit-record')).toHaveCount(2);
  await page.locator('#audit-outcome').selectOption('human_override');
  await expect(page.locator('.audit-record')).toHaveCount(1);
  await page.locator('.audit-record').first().click();
  const detail = page.locator('#audit-detail');
  await expect(detail).toContainText('What AI recommended');
  await expect(detail).toContainText('Not stored');
  await expect(detail).toContainText('Override history');
  await expect(detail.getByRole('button', { name: 'Approve' })).toBeDisabled();
  await expect(detail.getByRole('button', { name: 'Reject' })).toBeDisabled();
  await expect(detail.getByRole('button', { name: 'Override' })).toBeDisabled();
  await expect(detail.getByRole('button', { name: 'Invite' })).toBeDisabled();
  expect(calls.some((c) => c.name === 'list_audit_decision_records')).toBe(true);
  expect(calls.some((c) => c.name === 'get_audit_decision_record')).toBe(true);
});

test('non-auditor does not see Audit nav', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, 'user');
  await page.goto('/#/decks');
  await page.waitForTimeout(500);
  await expect(page.locator('#audit-nav-btn')).toBeHidden();
  await expect(page.locator('#mobile-nav-audit')).toBeHidden();
});

test('admin can grant auditor access from Admin actions', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, 'admin');
  await page.goto('/#/decks');
  const dismiss = page.locator('#onboarding-dismiss');
  if (await dismiss.isVisible().catch(() => false)) await dismiss.click();
  await revealWorkspace(page);
  await page.locator('#mgmt-menu-btn').click();
  await page.locator('#deck-review-open-btn').click();
  await page.getByRole('button', { name: 'Admin actions ›' }).click();
  await page.locator('#deck-review-auditor-email').fill('auditor@example.com');
  await page.locator('#deck-review-auditor-grant').click();
  await expect(page.locator('#deck-review-auditor-status'))
    .toContainText('Auditor access granted');
  expect(calls.some((c) => c.name === 'set_auditor_access' &&
    c.body.p_email === 'auditor@example.com' && c.body.p_grant === true)).toBe(true);
});

test('mobile link row and shield popup open with Audit and Review', async ({ page }) => {
  const calls = [];
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page);
  await mockSupabase(page, calls, 'admin');
  await page.goto('/#/decks');
  const dismiss = page.locator('#onboarding-dismiss');
  if (await dismiss.isVisible().catch(() => false)) await dismiss.click();
  await revealWorkspace(page);
  const row = page.locator('.mobile-nav-row .mobile-nav-item:visible');
  await expect(row).toHaveText(['Home', 'Decks', 'Notes', 'Q Bank', 'Insights']);
  const menu = page.locator('#mobile-nav-menu');
  await expect(menu).toBeHidden();
  await page.locator('#mobile-nav-shield').click();
  await expect(page.locator('#mobile-nav-shield'))
    .toHaveAttribute('aria-expanded', 'true');
  await expect(menu).toBeVisible();
  const menuLabels = (await menu.locator('.mobile-nav-item:visible').allTextContents())
    .map((t) => t.replace('✓', '').replace(/\d+$/, '').trim());
  expect(menuLabels).toEqual(['Governance', 'Audit', 'Review']);
});
