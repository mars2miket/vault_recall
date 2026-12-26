// @ts-check
const { expect } = require('@playwright/test');

// Shared test setup for desktop-written specs running at phone size
// (mobile-safari project). Two first-load states block those specs:
//
// 1. The first-visit onboarding overlay intercepts clicks. Seed the app's
//    real dismissal key before load instead of clicking through it.
//    (Tests that verify onboarding itself must NOT seed this.)
// 2. On mobile the library opens full-screen and CSS hides the deck
//    workspace (.input-workspace) until a deck is picked, which adds
//    .library-collapsed to #library-sidebar. Reveal the workspace the
//    same way picking the already-active deck would, without switching
//    decks. No-op above the 700px breakpoint, so desktop is unchanged.

async function seedOnboardingDismissed(page) {
  await page.addInitScript(() => {
    try { localStorage.setItem('vault-recall:hintDismissed', 'true'); } catch (e) { /* ignore */ }
  });
}

async function revealWorkspace(page) {
  await page.evaluate(() => {
    if (window.innerWidth <= 700) {
      const sb = document.getElementById('library-sidebar');
      if (sb) sb.classList.add('library-collapsed');
    }
  });
}

// Seed onboarding dismissal, load the app, and reveal the workspace on
// mobile. Pass { reveal: false } for tests that need the mobile library
// itself open (e.g. clicking a library item).
async function bootApp(page, path = '/#/decks', options = {}) {
  await seedOnboardingDismissed(page);
  await page.goto(path);
  await expect(page.locator('#settings-toggle')).toBeVisible();
  if (options.reveal !== false) await revealWorkspace(page);
}

module.exports = { seedOnboardingDismissed, revealWorkspace, bootApp };
