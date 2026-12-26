// @ts-check
const { test, expect } = require('@playwright/test');

// Item 62: Settings delete-all-my-data requires two warnings and
// calls the delete_my_data RPC once. Supabase fully mocked.
test.use({ serviceWorkers: 'block' });

const USER = {
  id: '00000000-0000-4000-8000-000000000062',
  email: 'delete-data-test@example.com',
  aud: 'authenticated', role: 'authenticated',
};

async function setup(page, state) {
  await page.addInitScript((user) => {
    localStorage.setItem('vault-recall:supabase-auth', JSON.stringify({
      access_token: 'test', refresh_token: 'test', token_type: 'bearer',
      expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user,
    }));
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    localStorage.setItem('vault-recall:lists', JSON.stringify({ 'Same Deck': 'Same\tSame' }));
    localStorage.setItem('vault-recall:notes', JSON.stringify({}));
  }, USER);
  await page.route('**/auth/v1/**', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(USER),
  }));
  await page.route('**/rest/v1/**', (route) => {
    const table = new URL(route.request().url()).pathname.split('/').pop();
    const json = (body) => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify(body),
    });
    if (table === 'delete_my_data') { state.rpc += 1; return json({ remaining_user_rows: 0 }); }
    if (table === 'profiles') return json({ first_name: 'Test', last_name: 'User', avatar_url: null });
    if (table === 'user_consents') return json([{ policy_version: '2026-12.5' }]);
    if (table === 'decks') return json([{ id: 'deck-1', name: 'Same Deck' }]);
    if (table === 'list_rows') return json([
      { id: 'r1', list_id: 'deck-1', a: 'Same', b: 'Same', row_order: 0 }]);
    return json([]);
  });
  page.on('dialog', (dialog) => dialog.accept());
}

test('two warnings then one RPC call', async ({ page }) => {
  const state = { rpc: 0 };
  await setup(page, state);
  await page.goto('/#/decks');
  await page.locator('#settings-toggle').click();
  await expect(page.locator('#delete-my-data')).toBeVisible();
  await page.locator('#delete-my-data').click();
  await expect(page.locator('#confirm-modal-message')).toContainText('cannot be undone');
  expect(state.rpc).toBe(0);
  await page.locator('#confirm-modal-ok').click();
  await expect(page.locator('#confirm-modal-message')).toContainText('absolutely sure');
  await expect(page.locator('#confirm-modal-message')).toContainText('Type Test to confirm');
  expect(state.rpc).toBe(0);
  // Type-name gate: Delete stays disabled until the first name
  // from the profile (Test) is typed.
  await expect(page.locator('#confirm-modal-input')).toBeVisible();
  await expect(page.locator('#confirm-modal-ok')).toBeDisabled();
  await page.locator('#confirm-modal-input').fill('Wrong');
  await expect(page.locator('#confirm-modal-ok')).toBeDisabled();
  await page.locator('#confirm-modal-input').fill('Test');
  await expect(page.locator('#confirm-modal-ok')).toBeEnabled();
  await page.locator('#confirm-modal-ok').click();
  await expect.poll(() => state.rpc).toBe(1);
});

test('cancelling either warning deletes nothing', async ({ page }) => {
  const state = { rpc: 0 };
  await setup(page, state);
  await page.goto('/#/decks');
  await page.locator('#settings-toggle').click();
  await page.locator('#delete-my-data').click();
  await page.locator('#confirm-modal-ok').click();
  await expect(page.locator('#confirm-modal-message')).toContainText('absolutely sure');
  await page.locator('#confirm-modal-cancel').click();
  await page.waitForTimeout(300);
  expect(state.rpc).toBe(0);
});
