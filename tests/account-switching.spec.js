// @ts-check
const { test, expect } = require('@playwright/test');
const { bootApp, revealWorkspace } = require('./helpers');

// Account switching and the required-profile-name gate.
// Auth is stateful and fully mocked: sign-out and sign-in swap the
// current user, profiles are keyed by user_id, and cloud table reads
// are recorded so tests can prove hydration waits for a valid name.
// The live database is never touched.

test.use({ serviceWorkers: 'block' });

const USER_A = {
  id: '00000000-0000-4000-8000-000000000101',
  email: 'alice@example.com',
  aud: 'authenticated',
  role: 'authenticated',
};
const USER_B = {
  id: '00000000-0000-4000-8000-000000000102',
  email: 'beth@example.com',
  aud: 'authenticated',
  role: 'authenticated',
};
const DECK_ID = '00000000-0000-4000-8000-000000000201';

async function seed(page, user) {
  await page.addInitScript((seededUser) => {
    localStorage.setItem('vault-recall:supabase-auth', JSON.stringify({
      access_token: 'test-access-token',
      refresh_token: 'test-refresh-token',
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: seededUser,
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
  }, user);
}

// profiles: { [userId]: { first_name, last_name, avatar_url } | null }
async function mockSupabase(page, calls, state) {
  await page.route('**/auth/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    calls.push({ name: 'auth', method, path: url.pathname });

    if (url.pathname.endsWith('/auth/v1/token')) {
      const body = route.request().postDataJSON() || {};
      const user = body.email === USER_B.email ? USER_B : USER_A;
      state.currentUser = user;
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          access_token: 'test-access-token-' + user.id,
          refresh_token: 'test-refresh-token-' + user.id,
          token_type: 'bearer',
          expires_in: 3600,
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          user,
        }),
      });
      return;
    }
    if (url.pathname.endsWith('/auth/v1/logout')) {
      state.currentUser = null;
      await route.fulfill({ status: 204, body: '' });
      return;
    }
    // GET /auth/v1/user and anything else: current user or 401.
    if (state.currentUser) {
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify(state.currentUser),
      });
    } else {
      await route.fulfill({
        status: 401, contentType: 'application/json',
        body: JSON.stringify({ msg: 'No session' }),
      });
    }
  });

  await page.route('**/rest/v1/profiles*', async (route) => {
    const method = route.request().method();
    if (method === 'GET') {
      const match = decodeURIComponent(route.request().url())
        .match(/user_id=eq\.([0-9a-f-]+)/i);
      const profile = match ? state.profiles[match[1]] : null;
      calls.push({ name: 'profiles-read', userId: match ? match[1] : null });
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify(profile || null),
      });
      return;
    }
    const body = route.request().postDataJSON() || {};
    calls.push({ name: 'profiles-write', method, body });
    state.profiles[body.user_id] = {
      first_name: body.first_name, last_name: body.last_name, avatar_url: null,
    };
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify(state.profiles[body.user_id]),
    });
  });

  await page.route('**/rest/v1/user_consents*', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify([{ policy_version: '2026-12.5' }]),
  }));

  // Cloud content reads: recorded with the user_id filter so tests can
  // prove whose hydration ran (and whose did not).
  for (const table of [
    'decks', 'list_rows', 'notes', 'test_results',
    'folders', 'tags', 'deck_tags', 'note_tags',
  ]) {
    await page.route(`**/rest/v1/${table}*`, async (route) => {
      const match = decodeURIComponent(route.request().url())
        .match(/user_id=eq\.([0-9a-f-]+)/i);
      calls.push({
        name: 'cloud-read', table, userId: match ? match[1] : null,
      });
      let rows = [];
      if (table === 'decks') {
        rows = [{ id: DECK_ID, name: 'Test Deck', updated_at: new Date().toISOString() }];
      }
      if (table === 'list_rows') {
        rows = [
          { id: 'row-1', list_id: DECK_ID, a: 'Term one', b: 'Definition one', row_order: 0 },
          { id: 'row-2', list_id: DECK_ID, a: 'Term two', b: 'Definition two', row_order: 1 },
        ];
      }
      await route.fulfill({
        status: 200, contentType: 'application/json', body: JSON.stringify(rows),
      });
    });
  }

  await page.route('**/rest/v1/rpc/*', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    const body = route.request().postDataJSON() || {};
    calls.push({ name, body });
    let result = null;
    if (name === 'is_reviewer_invite_admin') result = false;
    if (name.startsWith('list_')) result = [];
    await route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify(result),
    });
  });
}

function cloudReadsFor(calls, userId) {
  return calls.filter((c) => c.name === 'cloud-read' && c.userId === userId);
}

test('sign-out clears the profile and the next account never sees the old name', async ({ page }) => {
  const calls = [];
  const state = {
    currentUser: USER_A,
    profiles: {
      [USER_A.id]: { first_name: 'Alice', last_name: 'Adams', avatar_url: null },
      [USER_B.id]: null,
    },
  };
  await seed(page, USER_A);
  await mockSupabase(page, calls, state);
  await bootApp(page);

  // Account A is hydrated and named.
  await expect(page.locator('#account-indicator')).toHaveText('AA');
  await page.locator('#account-indicator').click();
  await expect(page.locator('#role-modal')).toHaveClass(/visible/);
  await expect(page.locator('#account-email')).toHaveText(USER_A.email);
  await expect(page.locator('#profile-first-name')).toHaveValue('Alice');
  await expect(page.locator('#profile-last-name')).toHaveValue('Adams');

  // Sign out: modal closes, initials hide, Sign in returns. There
  // is no Guest indicator anymore; Sign in alone is the guest state.
  await page.locator('#role-signout').click();
  await expect(page.locator('#role-modal')).not.toHaveClass(/visible/);
  await expect(page.locator('#account-indicator')).toBeHidden();
  await expect(page.locator('#home-signin-btn')).toBeVisible();

  // No stale email or name is left behind for the next account.
  await expect(page.locator('#account-email')).toHaveText('');
  await expect(page.locator('#profile-fields')).toBeHidden();
  await expect(page.locator('#profile-first-name')).toHaveValue('');
  await expect(page.locator('#profile-last-name')).toHaveValue('');

  // Sign in as account B, which has no profile name yet.
  await page.locator('#home-signin-btn').click();
  await expect(page.locator('#cloud-login-modal')).toHaveClass(/visible/);
  await page.locator('#cloud-email').fill(USER_B.email);
  await page.locator('#cloud-password').fill('test-password');
  await page.locator('#cloud-login-submit').click();

  // Name gate prompts B; fields are blank, never Alice Adams.
  await expect(page.locator('#role-modal')).toHaveClass(/visible/);
  await expect(page.locator('#profile-status')).toContainText(
    'Cloud sync and review stay off until you save it',
  );
  await expect(page.locator('#account-email')).toHaveText(USER_B.email);
  await expect(page.locator('#profile-first-name')).toHaveValue('');
  await expect(page.locator('#profile-last-name')).toHaveValue('');
  await expect(page.locator('#account-indicator')).not.toHaveText('AA');

  // Cloud hydration for B has not run while the name is missing.
  expect(cloudReadsFor(calls, USER_B.id)).toEqual([]);

  // Saving a valid name unblocks B and hydration runs for B.
  await page.locator('#profile-first-name').fill('Beth');
  await page.locator('#profile-last-name').fill('Baker');
  await page.locator('#profile-save').click();
  await expect(page.locator('#role-modal')).not.toHaveClass(/visible/);
  await expect(page.locator('#account-indicator')).toHaveText('BB');

  const write = calls.find((c) => c.name === 'profiles-write');
  expect(write.body.user_id).toBe(USER_B.id);
  expect(write.body.first_name).toBe('Beth');
  expect(write.body.last_name).toBe('Baker');
  await expect.poll(() => cloudReadsFor(calls, USER_B.id).length)
    .toBeGreaterThan(0);
});

test('blank-name account is blocked from cloud and review but local use stays open', async ({ page }) => {
  const calls = [];
  const state = {
    currentUser: USER_B,
    profiles: { [USER_B.id]: null },
  };
  await seed(page, USER_B);
  await mockSupabase(page, calls, state);
  await bootApp(page);

  // Signed in with no name: setup prompt, no cloud hydration.
  await expect(page.locator('#role-modal')).toHaveClass(/visible/);
  await expect(page.locator('#profile-status')).toContainText(
    'Please add your first and last name',
  );
  await expect(page.locator('#account-email')).toHaveText(USER_B.email);
  expect(cloudReadsFor(calls, USER_B.id)).toEqual([]);

  // Cancelling returns to local use; the local deck is untouched.
  await page.locator('#role-cancel').click();
  await expect(page.locator('#role-modal')).not.toHaveClass(/visible/);
  await revealWorkspace(page);
  const localLists = await page.evaluate(
    () => localStorage.getItem('vault-recall:lists'),
  );
  expect(localLists).toContain('Term one');

  // Review refuses with the name-gate message and sends nothing.
  await page.locator('#mgmt-menu-btn').click();
  await expect(page.locator('#deck-review-open-btn')).toBeVisible();
  await page.locator('#deck-review-open-btn').click();
  await expect(page.locator('#deck-review-modal')).toHaveClass(/visible/);
  await expect(page.locator('#deck-review-status')).toContainText(
    'Add your first and last name to finish setting up your account before using review.',
  );
  await page.locator('#deck-review-submit').click();
  await expect(page.locator('#deck-review-status')).toContainText(
    'Add your first and last name',
  );
  expect(calls.some((c) => c.name === 'submit_deck_review')).toBe(false);
  expect(cloudReadsFor(calls, USER_B.id)).toEqual([]);

  // Saving a valid name through the account modal unblocks cloud.
  await page.locator('#deck-review-close').click();
  await expect(page.locator('#deck-review-modal')).not.toHaveClass(/visible/);
  await page.locator('#account-indicator').click();
  await expect(page.locator('#role-modal')).toHaveClass(/visible/);
  await page.locator('#profile-first-name').fill('Beth');
  await page.locator('#profile-last-name').fill('Baker');
  await page.locator('#profile-save').click();
  await expect(page.locator('#role-modal')).not.toHaveClass(/visible/);
  await expect(page.locator('#account-indicator')).toHaveText('BB');
  await expect.poll(() => cloudReadsFor(calls, USER_B.id).length)
    .toBeGreaterThan(0);
});

test('invalid stored name keeps the gate closed until a valid name is saved', async ({ page }) => {
  const calls = [];
  const state = {
    currentUser: USER_B,
    profiles: {
      [USER_B.id]: { first_name: 'Beth', last_name: '$', avatar_url: null },
    },
  };
  await seed(page, USER_B);
  await mockSupabase(page, calls, state);
  await bootApp(page);

  // A stored illegal-character name does not open cloud hydration.
  await expect.poll(
    () => calls.some((c) => c.name === 'profiles-read' && c.userId === USER_B.id),
  ).toBe(true);
  expect(cloudReadsFor(calls, USER_B.id)).toEqual([]);
  const valid = await page.evaluate(
    () => window.cloudSync.hasValidProfileName(),
  );
  expect(valid).toBe(false);

  // Fixing the name in the account modal opens the gate.
  await page.locator('#account-indicator').click();
  await expect(page.locator('#role-modal')).toHaveClass(/visible/);
  await expect(page.locator('#profile-first-name')).toHaveValue('Beth');
  await page.locator('#profile-last-name').fill('Baker');
  await page.locator('#profile-save').click();
  await expect(page.locator('#role-modal')).not.toHaveClass(/visible/);
  await expect(page.locator('#account-indicator')).toHaveText('BB');
  await expect.poll(() => cloudReadsFor(calls, USER_B.id).length)
    .toBeGreaterThan(0);
});
