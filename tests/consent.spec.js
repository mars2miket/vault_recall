// @ts-check
const { test, expect } = require('@playwright/test');

// Privacy Policy Consent Gate tests.
// Supabase is fully mocked: auth session is seeded in localStorage and all
// REST calls are intercepted, so these run offline and in CI with no account.

// Block the service worker: in WebKit, requests under SW control can bypass
// page.route mocks, which let the consent POST escape interception.
test.use({ serviceWorkers: 'block' });

const TEST_USER = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'consent-test@example.com',
  aud: 'authenticated',
  role: 'authenticated',
};

async function seedSession(page) {
  await page.addInitScript((user) => {
    const session = {
      access_token: 'test-access-token',
      refresh_token: 'test-refresh-token',
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user,
    };
    localStorage.setItem('vault-recall:supabase-auth', JSON.stringify(session));
    localStorage.setItem('vault-recall:language', 'EN');
  }, TEST_USER);
}

// consentRow: null (no consent), or { policy_version: '...' }
async function mockSupabase(page, consentRow, calls) {
  await page.route('**/auth/v1/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(TEST_USER),
    });
  });

  await page.route('**/rest/v1/profiles*', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ first_name: 'Test', last_name: 'User', avatar_url: null }),
  }));
  await page.route('**/rest/v1/user_consents*', async (route) => {
    const req = route.request();
    if (req.method() === 'GET') {
      calls.consentGets++;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(consentRow ? [consentRow] : []),
      });
    } else {
      // POST/PATCH = consent upsert
      calls.consentWrites.push(req.postData() || '');
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: '[]',
      });
    }
  });

  for (const table of ['decks', 'list_rows', 'notes', 'test_results']) {
    await page.route(`**/rest/v1/${table}*`, async (route) => {
      calls.cloudReads.push(table);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '[]',
      });
    });
  }
}

async function boot(page) {
  await page.goto('/#/decks');
  // Dismiss first-visit onboarding when reachable. If the consent modal
  // covers it, do not block: consent is the interaction under test.
  const dismissOnboarding = page.locator('#onboarding-dismiss');
  if (await dismissOnboarding.isVisible().catch(() => false)) {
    await dismissOnboarding.click({ timeout: 2000 }).catch(() => {});
  }
}

test.describe('Vault Recall — Privacy Consent Gate', () => {
  test('signed-in user without consent sees modal and cloud sync stays blocked', async ({ page }) => {
    const calls = { consentGets: 0, consentWrites: [], cloudReads: [] };
    await seedSession(page);
    await mockSupabase(page, null, calls);
    await boot(page);

    const modal = page.locator('#privacy-consent-modal');
    await expect(modal).toHaveClass(/visible/);
    // Full policy text is inside the modal, not just a link
    await expect(page.locator('#privacy-consent-policy')).toContainText('Information We Collect');
    await expect(page.locator('#privacy-consent-agree')).toBeVisible();
    // The modal clone must not carry the privacy-page CTA: its button would
    // duplicate #privacy-page-agree and have no click listener.
    await expect(page.locator('#privacy-consent-modal #privacy-consent-cta')).toHaveCount(0);
    await expect(page.locator('#privacy-consent-modal #privacy-page-agree')).toHaveCount(0);

    // Give hydration a chance to (incorrectly) run, then assert it did not
    await page.waitForTimeout(1500);
    expect(calls.cloudReads).toEqual([]);
  });

  test('agreeing records consent for the current version and unblocks sync', async ({ page }) => {
    const calls = { consentGets: 0, consentWrites: [], cloudReads: [] };
    await seedSession(page);
    await mockSupabase(page, null, calls);
    await boot(page);

    await expect(page.locator('#privacy-consent-modal')).toHaveClass(/visible/);

    // Surface app console errors in the failure message if Agree stalls
    const consoleErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(String(err)));

    // Probe: did the click reach the button, and did a request leave?
    const consentRequests = [];
    page.on('request', (req) => {
      if (req.url().includes('user_consents')) consentRequests.push(req.method());
    });
    page.on('requestfailed', (req) => {
      if (req.url().includes('user_consents')) {
        consentRequests.push(`${req.method()} FAILED ${req.failure()?.errorText || ''}`);
      }
    });
    await page.evaluate(() => {
      window.__agreeClicked = false;
      document.getElementById('privacy-consent-agree')
        ?.addEventListener('click', () => { window.__agreeClicked = true; });
    });

    await page.locator('#privacy-consent-agree').click();

    // The consent write is the real assertion; poll for it first so a
    // failure says whether the upsert ever left the browser.
    await expect
      .poll(() => calls.consentWrites.length, {
        timeout: 10000,
        message: `consent upsert never sent; console errors: ${consoleErrors.join(' | ') || '(none)'}`,
      })
      .toBeGreaterThan(0)
      .catch(async (err) => {
        const clicked = await page.evaluate(() => window.__agreeClicked);
        throw new Error(
          `${err.message}\nclick reached button: ${clicked}; user_consents requests: ${consentRequests.join(', ') || '(none)'}`
        );
      });
    expect(calls.consentWrites.join(' ')).toContain('2026-12.5');
    await expect(page.locator('#privacy-consent-modal')).not.toHaveClass(/visible/);

    // Sync proceeds after consent (re-hydration is async; allow CI headroom)
    await expect
      .poll(() => calls.cloudReads.length, { timeout: 15000 })
      .toBeGreaterThan(0);
  });

  test('user with current consent is not prompted', async ({ page }) => {
    const calls = { consentGets: 0, consentWrites: [], cloudReads: [] };
    await seedSession(page);
    await mockSupabase(page, { policy_version: '2026-12.5' }, calls);
    await boot(page);

    await page.waitForTimeout(1500);
    await expect(page.locator('#privacy-consent-modal')).not.toHaveClass(/visible/);
    await expect(page.locator('#deck-review-accept-privacy')).toBeHidden();
    await expect.poll(() => calls.cloudReads.length).toBeGreaterThan(0);
  });

  test('stale policy version re-prompts', async ({ page }) => {
    const calls = { consentGets: 0, consentWrites: [], cloudReads: [] };
    await seedSession(page);
    await mockSupabase(page, { policy_version: '2026-12' }, calls);
    await boot(page);

    await expect(page.locator('#privacy-consent-modal')).toHaveClass(/visible/);
    await expect(page.locator('#deck-review-accept-privacy')).not.toHaveAttribute('hidden', '');
  });

  test('Not Now snoozes for the session but keeps sync blocked', async ({ page }) => {
    const calls = { consentGets: 0, consentWrites: [], cloudReads: [] };
    await seedSession(page);
    await mockSupabase(page, null, calls);
    await boot(page);

    await expect(page.locator('#privacy-consent-modal')).toHaveClass(/visible/);
    await page.locator('#privacy-consent-later').click();
    await expect(page.locator('#privacy-consent-modal')).not.toHaveClass(/visible/);

    await page.reload();
    await page.waitForTimeout(1500);
    await expect(page.locator('#privacy-consent-modal')).not.toHaveClass(/visible/);
    expect(calls.cloudReads).toEqual([]);
    expect(calls.consentWrites).toEqual([]);
  });

  test('guest is never prompted', async ({ page }) => {
    const calls = { consentGets: 0, consentWrites: [], cloudReads: [] };
    await mockSupabase(page, null, calls);
    await boot(page);

    await page.waitForTimeout(1000);
    await expect(page.locator('#privacy-consent-modal')).not.toHaveClass(/visible/);
    await expect(page.locator('#start-test-btn')).toBeEnabled();
  });
});
