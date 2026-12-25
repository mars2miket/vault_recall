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
const EXCEPTIONS = [
  { id: 'exc-1', deck_name: 'Vietnamese Basics', status: 'expired',
    risk_accepted: 'Outdated source accepted', owner: 'Mike Tran',
    reason: 'Override reason', review_due: '2026-12-20', record_type: 'test' },
  { id: 'exc-2', deck_name: 'Other Deck', status: 'open',
    risk_accepted: 'Minor gap accepted', owner: 'Mike Tran',
    reason: 'Override reason', review_due: '2027-01-25', record_type: 'test' },
];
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
    if (name === 'list_exceptions_admin' || name === 'list_exceptions_auditor') {
      result = EXCEPTIONS;
    }
    if (name === 'close_exception' || name === 'renew_exception') {
      result = EXCEPTIONS[0];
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


async function openAdmin(page) {
  await page.goto('/');
  const dismiss = page.locator('#onboarding-dismiss');
  if (await dismiss.isVisible().catch(() => false)) await dismiss.click();
  await revealWorkspace(page);
  await page.locator('#mgmt-menu-btn').click();
  await page.locator('#deck-review-open-btn').click();
  await page.getByRole('button', { name: 'Admin actions ›' }).click();
}

test('admin sees expired exceptions first and can close with a reason', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, 'admin');
  page.on('dialog', (d) => d.accept('Risk resolved'));
  await openAdmin(page);
  const list = page.locator('#deck-review-exception-list');
  await expect(list).toContainText('Outdated source accepted');
  await expect(page.locator('#deck-review-exception-status'))
    .toContainText('1 expired');
  await expect(list.locator('.exception-row').first()).toHaveClass(/is-expired/);
  await list.locator('.exception-close-btn').first().click();
  await expect.poll(() => calls.some((c) => c.name === 'close_exception' &&
    c.body.p_exception_id === 'exc-1' && c.body.p_reason === 'Risk resolved'))
    .toBe(true);
});

test('Decision log button keeps label and arrow on one line', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, 'admin');
  await openAdmin(page);
  const btn = page.locator('.decision-log-open-btn');
  await expect(btn).toBeVisible();
  const style = await btn.evaluate((n) => ({
    whiteSpace: getComputedStyle(n).whiteSpace,
    display: getComputedStyle(n).display,
    height: n.getBoundingClientRect().height,
  }));
  expect(style.whiteSpace).toBe('nowrap');
  expect(style.display).toBe('inline-flex');
  expect(style.height).toBeLessThan(60);
});

test('auditor sees exceptions read-only in Audit', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, 'auditor');
  await page.goto('/');
  const dismiss = page.locator('#onboarding-dismiss');
  if (await dismiss.isVisible().catch(() => false)) await dismiss.click();
  await revealWorkspace(page);
  const mobileBtn = page.locator('#mobile-nav-btn');
  if (await mobileBtn.isVisible().catch(() => false)) {
    await mobileBtn.click();
    await page.locator('.mobile-nav-item[data-mode="audit"]').click();
  } else {
    await page.locator('#audit-nav-btn').click();
  }
  const exc = page.locator('#audit-exceptions');
  await expect(exc).toContainText('Outdated source accepted');
  await expect(exc.locator('.is-expired')).toHaveCount(1);
  await expect(exc.getByRole('button')).toHaveCount(0);
});

test('privacy policy discloses auditor access and logging', async ({ page }) => {
  const calls = [];
  await seed(page);
  await mockSupabase(page, calls, 'user');
  await page.goto('/');
  const dismiss = page.locator('#onboarding-dismiss');
  if (await dismiss.isVisible().catch(() => false)) await dismiss.click();
  await page.evaluate(() => document.getElementById('privacy-link').click());
  await expect(page.locator('#privacy-workspace'))
    .toContainText('Authorized auditors');
  await expect(page.locator('#privacy-workspace'))
    .toContainText('searches, record views, and exports are logged');
  await expect(page.locator('#privacy-workspace')).toContainText('2026-12.5');
});
