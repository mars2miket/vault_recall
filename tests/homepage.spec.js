// Homepage (2026-12-25): governance-first landing, guest nav,
// Start studying as a guest, Q Bank modal, deck-review wording.
// Role-only nav items hidden from guests still match plain
// locators, so guest counts use :visible only. Desktop and
// mobile have different nav surfaces, so nav assertions branch
// by viewport width (700px breakpoint) instead of assuming the
// desktop nav is visible in every project.
import { test, expect } from '@playwright/test';

const GUEST_NAV = ['Home', 'Decks', 'Notes', 'Q Bank', 'Insights', 'AI Gov'];

function isMobile(page) {
  const size = page.viewportSize();
  return !!size && size.width <= 700;
}

async function expectMobileGuestNav(page) {
  await expect(page.locator('#mobile-nav-btn')).toBeVisible();
  await page.locator('#mobile-nav-btn').click();
  const items = page.locator('.mobile-nav-item:visible');
  const labels = (await items.allTextContents()).map((t) => t.trim());
  expect(labels).toEqual(GUEST_NAV);
}

test.describe('homepage', () => {
  test('headline, hero, and guest nav with Home first', async ({ page }) => {
    await page.goto('/#/home');
    await expect(page.getByRole('heading', {
      name: 'AI can advise. A human decides.'
    })).toBeVisible();
    await expect(page.locator('.home-hero-img')).toBeVisible();
    await expect(page.locator('.home-hero-svg')).toBeVisible();
    await expect(page.getByText('Guests never touch an AI endpoint')).toBeVisible();

    if (isMobile(page)) {
      // Desktop nav is hidden on mobile; the section dropdown is
      // the guest nav, and Audit stays out of the visible items.
      await expectMobileGuestNav(page);
    } else {
      const nav = page.locator('.desktop-study-nav .seg-btn:visible, .topbar-actions .seg-btn:visible');
      const labels = (await nav.allTextContents()).map((t) => t.trim());
      expect(labels.slice(0, 6)).toEqual(GUEST_NAV);
      // Audit is role-only: present in the DOM, hidden for guests.
      await expect(page.locator('#audit-nav-btn')).toBeHidden();
      await expect(page.locator('#account-indicator')).toBeVisible();
      await expect(page.locator('#home-signin-btn')).toBeVisible();
    }
  });

  test('Insights and AI Gov have no duplicate heading', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });

    await page.goto('/#/insights');
    await expect(page.locator('#analytics-workspace')).toBeVisible();
    await expect(page.locator('#analytics-workspace .analytics-title')).toBeHidden();
    await page.goto('/#/ai-governance');
    await expect(page.locator('#governance-workspace')).toBeVisible();
    await expect(page.locator('#governance-workspace .gov-title')).toBeHidden();
    await expect(page.locator('#governance-workspace .gov-refresh-btn')).toBeVisible();
  });

  test('deck review wording and public proof strip', async ({ page }) => {
    await page.goto('/#/home');
    await expect(page.getByRole('heading', {
      name: 'AI assisted deck review process'
    })).toBeVisible();
    await expect(page.getByText('One AI reviews the deck.')).toBeVisible();
    await expect(page.getByText(
      'Two AIs score the review and a wide gap in AI panel review flags the case and escalates it to a human expert.'
    )).toBeVisible();
    await expect(page.getByText('A human expert makes the final decision.')).toBeVisible();
    await expect(page.getByText('AI panel disagreed')).toHaveCount(0);
    await expect(page.getByRole('heading', {
      name: 'Public proof. Private records.'
    })).toBeVisible();
  });

  test('Start studying as a guest goes to Decks', async ({ page }) => {
    await page.goto('/#/home');
    await page.locator('#home-start-guest').click();
    await expect(page).toHaveURL(/#\/decks$/);
    await expect(page.locator('#home-workspace')).toBeHidden();
    if (isMobile(page)) {
      // Mobile Decks lands on the full-screen library list; the
      // grid appears after a deck is picked.
      await expect(page.locator('#library-sidebar')).toBeVisible();
      await expect(page.locator('#library-list')).toBeVisible();
    } else {
      await expect(page.locator('#grid-workspace')).toBeVisible();
    }
  });

  test('Q Bank opens its modal from the homepage nav', async ({ page }) => {
    await page.goto('/#/home');
    if (isMobile(page)) {
      await expect(page.locator('#mobile-nav-btn')).toBeVisible();
      await page.locator('#mobile-nav-btn').click();
      await page.locator('#mobile-nav-qbank').click();
    } else {
      await page.locator('#qbank-open-btn').click();
    }
    await expect(
      page.locator('.modal-overlay.visible, [role="dialog"]:visible').first()
    ).toBeVisible();
  });

  test('mobile nav lists Home first and counts visible items only', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#/home');
    await expectMobileGuestNav(page);
  });

  test('privacy back returns to Home when opened from Home', async ({ page }) => {
    await page.addInitScript(() => {
      try { localStorage.setItem('vault-recall:hintDismissed', 'true'); } catch (e) { /* ignore */ }
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#/home');
    await expect(page.locator('#home-workspace')).toBeVisible();
    await expect(page.locator('#mobile-nav-label')).toHaveText('Home');
    await expect(page.locator('.mobile-nav-item[data-mode="home"]')).toHaveClass(/active/);
    await page.locator('#privacy-link').click();
    await expect(page.locator('#privacy-workspace')).toBeVisible();
    await page.locator('#privacy-back-btn').click();
    await expect(page.locator('#home-workspace')).toBeVisible();
    await expect(page).toHaveURL(/#\/home$/);
    await expect(page.locator('#mobile-nav-label')).toHaveText('Home');
  });
});
