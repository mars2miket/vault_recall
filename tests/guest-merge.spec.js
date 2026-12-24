// @ts-check
const { test, expect } = require('@playwright/test');

// Guest data merge: decks/notes made before sign-in are offered at
// sign-in even when the account already has cloud data. Name
// clashes import as copies; cloud items are never overwritten.
// Supabase is fully mocked with state; nothing touches live data.

test.use({ serviceWorkers: 'block' });

const USER = {
  id: '00000000-0000-4000-8000-000000000101',
  email: 'guest-merge-test@example.com',
  aud: 'authenticated',
  role: 'authenticated',
};

async function seedGuest(page) {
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
    localStorage.setItem('vault-recall:activeList', JSON.stringify('Guest Deck'));
    localStorage.setItem('vault-recall:lists', JSON.stringify({
      'Guest Deck': 'Hola\tHello',
      'Test Deck': 'Guest front\tGuest back',
      'Same Deck': 'Same\tSame',
    }));
    localStorage.setItem('vault-recall:rows', JSON.stringify([
      { a: 'Hola', b: 'Hello' },
    ]));
    localStorage.setItem('vault-recall:notes', JSON.stringify({
      'Guest Note': 'guest note body',
      'Cloud Note': 'guest version',
    }));
  }, USER);
}

async function mockSupabase(page, cloud) {
  await page.route('**/auth/v1/**', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(USER),
  }));
  await page.route('**/rest/v1/**', async (route) => {
    const req = route.request();
    const table = new URL(req.url()).pathname.split('/').pop();
    const method = req.method();
    const json = (body) => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify(body),
    });
    if (table === 'profiles') {
      return json({ first_name: 'Test', last_name: 'User', avatar_url: null });
    }
    if (table === 'user_consents') return json([{ policy_version: '2026-12.4' }]);
    if (table === 'decks') {
      if (method === 'GET') return json(cloud.decks);
      const body = req.postDataJSON();
      let deck = cloud.decks.find((d) => d.name === body.name);
      if (!deck) {
        deck = { id: 'deck-' + (cloud.decks.length + 1), name: body.name };
        cloud.decks.push(deck);
      }
      return json({ id: deck.id });
    }
    if (table === 'list_rows') {
      if (method === 'GET') return json(cloud.rows);
      if (method === 'DELETE') {
        const listId = new URL(req.url()).searchParams.get('list_id') || '';
        const id = listId.replace('eq.', '');
        cloud.rows = cloud.rows.filter((r) => r.list_id !== id);
        return json([]);
      }
      const body = req.postDataJSON();
      cloud.rows.push(...(Array.isArray(body) ? body : [body]));
      return json([]);
    }
    if (table === 'notes') {
      if (method === 'GET') return json(cloud.notes);
      const body = req.postDataJSON();
      let note = cloud.notes.find((n) => n.title === body.title);
      if (!note) {
        note = { id: 'note-' + (cloud.notes.length + 1), title: body.title, content: body.content };
        cloud.notes.push(note);
      } else {
        note.content = body.content;
      }
      return json({ id: note.id });
    }
    if (table.startsWith('rpc')) return json(false);
    return json([]);
  });
}

function freshCloud() {
  return {
    decks: [
      { id: 'deck-1', name: 'Test Deck' },
      { id: 'deck-2', name: 'Same Deck' },
    ],
    rows: [
      { id: 'r1', list_id: 'deck-1', a: 'Cloud front', b: 'Cloud back', row_order: 0 },
      { id: 'r2', list_id: 'deck-2', a: 'Same', b: 'Same', row_order: 0 },
    ],
    notes: [{ id: 'note-1', title: 'Cloud Note', content: 'cloud version' }],
  };
}

test('guest merge imports new items and copies on name clash', async ({ page }) => {
  const cloud = freshCloud();
  await seedGuest(page);
  await mockSupabase(page, cloud);
  await page.goto('/');

  // Same Deck is identical in cloud, so only 2 decks + 2 notes offer.
  await expect(page.locator('#confirm-modal-title'))
    .toHaveText('Decks and notes from before you signed in');
  await expect(page.locator('#confirm-modal-message'))
    .toContainText('You made 2 deck(s) and 2 note(s) on this device before signing in.');
  await expect(page.locator('#confirm-modal-message'))
    .toContainText("Don't add leaves them only on this device.");
  await expect(page.locator('#confirm-modal-ok')).toHaveText('Add');
  await expect(page.locator('#confirm-modal-cancel'))
    .toHaveText("Don't add");
  // Add first, then Don't add.
  const okBox = await page.locator('#confirm-modal-ok').boundingBox();
  const cancelBox = await page.locator('#confirm-modal-cancel').boundingBox();
  expect(okBox.x).toBeLessThan(cancelBox.x);
  await page.locator('#confirm-modal-ok').click();

  await expect.poll(() => cloud.decks.map((d) => d.name).sort()).toEqual([
    'Guest Deck', 'Same Deck', 'Test Deck', 'Test Deck (imported)',
  ]);
  await expect.poll(() => cloud.notes.map((n) => n.title).sort()).toEqual([
    'Cloud Note', 'Cloud Note (imported)', 'Guest Note',
  ]);
  // Cloud originals untouched.
  expect(cloud.rows.filter((r) => r.list_id === 'deck-1'))
    .toEqual([expect.objectContaining({ a: 'Cloud front' })]);
  expect(cloud.notes.find((n) => n.title === 'Cloud Note').content)
    .toBe('cloud version');
  // Hydrated state shows merged library.
  await expect.poll(() => page.evaluate(() =>
    Object.keys(window.getState().lists).sort())).toEqual([
    'Guest Deck', 'Same Deck', 'Test Deck', 'Test Deck (imported)',
  ]);

  // Guest copies removed after successful Add; identical Same Deck too.
  const guestLeft = await page.evaluate(() => ({
    lists: JSON.parse(localStorage.getItem('vault-recall:lists') || '{}'),
    notes: JSON.parse(localStorage.getItem('vault-recall:notes') || '{}'),
  }));
  expect(Object.keys(guestLeft.lists)).not.toContain('Guest Deck');
  expect(Object.keys(guestLeft.lists)).not.toContain('Test Deck');
  expect(Object.keys(guestLeft.lists)).not.toContain('Same Deck');
  expect(Object.keys(guestLeft.notes)).not.toContain('Guest Note');
  expect(Object.keys(guestLeft.notes)).not.toContain('Cloud Note');
  // Reload: no second prompt, no duplicate copies.
  await page.reload();
  await expect.poll(() => page.evaluate(() =>
    Object.keys(window.getState().lists).length)).toBe(4);
  await expect(page.locator('#confirm-modal-title')).toBeHidden();
  expect(cloud.decks).toHaveLength(4);
});

test('guest merge decline keeps cloud only and does not re-prompt', async ({ page }) => {
  const cloud = freshCloud();
  await seedGuest(page);
  await mockSupabase(page, cloud);
  await page.goto('/');

  await expect(page.locator('#confirm-modal-title'))
    .toHaveText('Decks and notes from before you signed in');
  await page.locator('#confirm-modal-cancel').click();

  // Hydration completes with cloud data only.
  await expect.poll(() => page.evaluate(() =>
    Object.keys(window.getState().lists).sort())).toEqual(['Same Deck', 'Test Deck']);
  expect(cloud.decks).toHaveLength(2);
  expect(cloud.notes).toHaveLength(1);

  await page.reload();
  await expect.poll(() => page.evaluate(() =>
    Object.keys(window.getState().lists).length)).toBe(2);
  await expect(page.locator('#confirm-modal-title')).toBeHidden();
});

test('repeated Add creates no duplicates, even with numbered imported copies', async ({ page }) => {
  const cloud = freshCloud();
  // Earlier Add already copied the guest items; guest deck rows carry
  // trailing tabs the cloud copy does not.
  cloud.decks.push({ id: 'deck-3', name: 'Guest Deck' });
  cloud.decks.push({ id: 'deck-4', name: 'Test Deck (imported) 2' });
  cloud.rows.push({ id: 'r3', list_id: 'deck-3', a: 'Hola', b: 'Hello', row_order: 0 });
  cloud.rows.push({ id: 'r4', list_id: 'deck-4', a: 'Guest front', b: 'Guest back', row_order: 0 });
  cloud.notes.push({ id: 'note-2', title: 'Guest Note', content: 'guest note body' });
  cloud.notes.push({ id: 'note-3', title: 'Cloud Note (imported)', content: 'guest version' });
  await seedGuest(page);
  await mockSupabase(page, cloud);
  await page.goto('/');
  await expect.poll(() => page.evaluate(() =>
    Object.keys(window.getState().lists).length)).toBe(4);
  await expect(page.locator('#confirm-modal-title')).toBeHidden();
  expect(cloud.decks).toHaveLength(4);
  expect(cloud.notes).toHaveLength(3);
  await page.reload();
  await expect.poll(() => page.evaluate(() =>
    Object.keys(window.getState().lists).length)).toBe(4);
  await expect(page.locator('#confirm-modal-title')).toBeHidden();
  expect(cloud.decks).toHaveLength(4);
});
