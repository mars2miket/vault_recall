// @ts-check
const { test, expect } = require('@playwright/test');
const { bootApp } = require('./helpers');

// Branches 1–3 wiring tests: grid scroll fix, password eye toggle,
// settings modal behavior. Runs as a guest (no Supabase session needed):
// the settings modal and sign-in form are reachable signed-out, and the
// grid scroll check is pure layout.

async function boot(page) {
  // Seeds onboarding dismissal; on mobile also reveals the deck
  // workspace. That matters here: #onboarding-hint and the grid live
  // inside .input-workspace, which mobile CSS display:none's while the
  // library is open, so the help card and grid metrics are unreachable
  // until the workspace is revealed.
  await bootApp(page);
}

async function openSettings(page) {
  await page.locator('#settings-toggle').click();
  await expect(page.locator('#settings-modal')).toHaveClass(/visible/);
}

async function openLoginModal(page) {
  // Show the cloud login modal directly; the wiring under test is the
  // eye toggle, not the account-modal path that normally opens it.
  await page.evaluate(() => {
    const m = document.getElementById('cloud-login-modal');
    m.classList.add('visible');
    m.setAttribute('aria-hidden', 'false');
  });
  await expect(page.locator('#cloud-password')).toBeVisible();
}

test.describe('Password eye toggle', () => {
  test('eye button shows and hides the password', async ({ page }) => {
    await boot(page);
    await openLoginModal(page);

    const password = page.locator('#cloud-password');
    const eye = page.locator('#cloud-password-eye');

    await password.fill('correct horse battery staple');
    await expect(password).toHaveAttribute('type', 'password');
    await expect(eye).toHaveAttribute('aria-pressed', 'false');
    await expect(eye).toHaveAttribute('aria-label', 'Show password');

    await eye.click();
    await expect(password).toHaveAttribute('type', 'text');
    await expect(eye).toHaveAttribute('aria-pressed', 'true');
    await expect(eye).toHaveAttribute('aria-label', 'Hide password');

    await eye.click();
    await expect(password).toHaveAttribute('type', 'password');
    await expect(eye).toHaveAttribute('aria-pressed', 'false');
  });

  test('password auto-hides on submit', async ({ page }) => {
    await boot(page);
    await openLoginModal(page);

    const password = page.locator('#cloud-password');
    await page.locator('#cloud-email').fill('settings-test@example.com');
    await password.fill('correct horse battery staple');
    await page.locator('#cloud-password-eye').click();
    await expect(password).toHaveAttribute('type', 'text');

    await page.locator('#cloud-login-submit').click();
    await expect(password).toHaveAttribute('type', 'password');
    await expect(page.locator('#cloud-password-eye')).toHaveAttribute('aria-pressed', 'false');
  });
});

test.describe('Settings modal', () => {
  test('settings button opens; Cancel, backdrop, and Escape close', async ({ page }) => {
    await boot(page);
    const modal = page.locator('#settings-modal');

    await openSettings(page);
    await page.locator('#settings-cancel').click();
    await expect(modal).not.toHaveClass(/visible/);

    await openSettings(page);
    await modal.click({ position: { x: 5, y: 5 } }); // backdrop, outside the card
    await expect(modal).not.toHaveClass(/visible/);

    await openSettings(page);
    await page.keyboard.press('Escape');
    await expect(modal).not.toHaveClass(/visible/);
  });

  test('theme click closes the modal and still toggles the theme', async ({ page }) => {
    await boot(page);
    const before = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));

    await openSettings(page);
    await page.locator('#theme-toggle').click();

    await expect(page.locator('#settings-modal')).not.toHaveClass(/visible/);
    const after = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    expect(after).not.toBe(before);
  });

  test('language click closes the modal', async ({ page }) => {
    await boot(page);
    await openSettings(page);
    await page.locator('#lang-toggle').click();
    await expect(page.locator('#settings-modal')).not.toHaveClass(/visible/);
  });

  test('help click closes the modal and shows the help card', async ({ page }) => {
    await boot(page);
    await openSettings(page);
    await page.locator('#help-toggle').click();

    await expect(page.locator('#settings-modal')).not.toHaveClass(/visible/);
    await expect(page.locator('#onboarding-hint')).toBeVisible();
  });

  test('profile click keeps the modal open', async ({ page }) => {
    await boot(page);
    await openSettings(page);
    await page.locator('#account-toggle').click();
    await expect(page.locator('#settings-modal')).toHaveClass(/visible/);
  });
});

test.describe('Deck grid scroll', () => {
  test('grid container scrolls when rows overflow', async ({ page }) => {
    await boot(page);

    const metrics = await page.evaluate(() => {
      const grid = document.getElementById('spreadsheet-container');
      const overflowY = getComputedStyle(grid).overflowY;
      // Fill with enough rows to overflow any viewport.
      for (let i = 0; i < 80; i++) {
        const a = document.createElement('div');
        a.className = 'cell';
        a.textContent = 'term ' + i;
        const b = document.createElement('div');
        b.className = 'cell';
        b.textContent = 'definition ' + i;
        grid.appendChild(a);
        grid.appendChild(b);
      }
      return {
        overflowY,
        scrollHeight: grid.scrollHeight,
        clientHeight: grid.clientHeight,
      };
    });

    expect(metrics.overflowY).toBe('auto');
    expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight);
  });
});
