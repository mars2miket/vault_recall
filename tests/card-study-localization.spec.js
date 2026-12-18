// @ts-check
const { test, expect } = require('@playwright/test');
const { revealWorkspace } = require('./helpers');

// Card study + localization tests.
// Guest session only: card study is local/session-only and must not
// write mastery history or touch Supabase.

test.use({ serviceWorkers: 'block' });

async function dismissOnboarding(page) {
  const dismiss = page.locator('#onboarding-dismiss');
  if (await dismiss.isVisible().catch(() => false)) {
    await dismiss.click();
    await expect(page.locator('#onboarding-hint')).toBeHidden();
  }
}

async function seedDeck(page) {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:activeList', JSON.stringify('Test Deck'));
    localStorage.setItem('vault-recall:lists', JSON.stringify({
      'Test Deck': 'Term one\tDefinition one\nTerm two\tDefinition two',
    }));
    localStorage.setItem('vault-recall:rows', JSON.stringify([
      { a: 'Term one', b: 'Definition one' },
      { a: 'Term two', b: 'Definition two' },
      { a: '', b: 'Incomplete row is skipped' },
    ]));
    localStorage.setItem('vault-recall:lang', JSON.stringify('en'));
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    Math.random = () => 0.999; // deterministic shuffle in tests
  });
  await page.goto('/');
  await dismissOnboarding(page);
  await revealWorkspace(page);
  await expect(page.locator('#card-study-open-btn')).toBeVisible();
  const cardsBox = await page.locator('#card-study-open-btn').boundingBox();
  const quizBox = await page.locator('#start-test-btn').boundingBox();
  expect(cardsBox.x).toBeLessThan(quizBox.x);
}

async function switchLanguage(page, lang) {
  await page.locator('#settings-toggle').click();
  await expect(page.locator('#settings-modal')).toHaveClass(/visible/);
  await page.locator('#lang-toggle').click();
  await page.locator(`.lang-opt[data-lang="${lang}"]`).click();
}

test.describe('Onboarding', () => {
  test('first load is blurred and Dismiss closes onboarding', async ({ page }) => {
    await page.goto('/');
    await revealWorkspace(page);
    await expect(page.locator('#onboarding-hint h4')).toHaveText('Welcome to Vault Recall');
    await expect(page.locator('#onboarding-backdrop')).toBeVisible();
    await expect(page.locator('#onboarding-backdrop')).toHaveCSS('backdrop-filter', /blur/);
    await expect(page.locator('#onboarding-dismiss')).toHaveText('Dismiss');
    await page.locator('#onboarding-dismiss').click();
    await expect(page.locator('#onboarding-hint')).toBeHidden();
    await expect(page.locator('#onboarding-backdrop')).toBeHidden();
    await page.locator('#settings-toggle').click();
    await expect(page.locator('#settings-modal')).toHaveClass(/visible/);
    await page.locator('#help-toggle').click();
    await expect(page.locator('#onboarding-hint')).toBeVisible();
    await expect(page.locator('#onboarding-backdrop')).toBeHidden();
  });
});

test.describe('Card study', () => {
  test('flip, grade, skip, review skipped, and finish the deck', async ({ page }) => {
    await seedDeck(page);
    await page.locator('#card-study-open-btn').click();
    await expect(page.locator('#card-study-modal')).toHaveClass(/visible/);
    await expect(page.locator('#card-study-text-front')).toHaveText('Term one');
    await expect(page.locator('#card-study-side-front')).toHaveText('Term');
    await expect(page.locator('#card-study-hint')).toBeVisible();
    await expect(page.locator('#card-study-flash #card-study-hint')).toHaveCount(0);
    await expect(page.locator('#card-study-prev, #card-study-next')).toHaveCount(0);
    await expect(page.locator('#card-study-progress')).toHaveText('Card 1 of 2');
    await expect(page.locator('#card-study-modal')).toHaveCSS('backdrop-filter', /blur/);
    await page.locator('#card-study-reverse').check();
    await expect(page.locator('#card-study-text-front')).toHaveText('Definition one');
    await expect(page.locator('#card-study-side-front')).toHaveText('Definition');
    await page.locator('#card-study-reverse').uncheck();
    await expect(page.locator('#card-study-text-front')).toHaveText('Term one');

    // Flip to the back, then grade Got it.
    await expect(page.locator('#card-study-flash')).toHaveClass(/is-entering-next/);
    await page.locator('#card-study-flash').click();
    await expect(page.locator('#card-study-flash')).toHaveClass(/is-flipped/);
    await expect(page.locator('#card-study-flash')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#card-study-text-back')).toHaveText('Definition one');
    await expect(page.locator('#card-study-flip-inner')).toHaveCSS('transition-property', 'transform');
    await page.locator('#card-study-got').click();
    await expect(page.locator('#card-study-flash')).not.toHaveClass(/is-flipped/);
    await expect(page.locator('#card-study-text-front')).toHaveText('Term two');
    await expect(page.locator('#card-study-remembered')).toHaveText('1 remembered');

    // Skip removes the card for this session and offers it at the end.
    await page.locator('#card-study-skip').click();
    await expect(page.locator('#card-study-text-front')).toHaveText('Deck complete. Nice work.');
    await expect(page.locator('#card-study-review-skipped')).toBeVisible();
    await page.locator('#card-study-review-skipped').click();
    await expect(page.locator('#card-study-text-front')).toHaveText('Term two');
    await page.locator('#card-study-got').click();
    await expect(page.locator('#card-study-text-front')).toHaveText('Deck complete. Nice work.');
    await expect(page.locator('#card-study-restart')).toBeVisible();

    // Restart begins a fresh session; Escape closes.
    await page.locator('#card-study-restart').click();
    await expect(page.locator('#card-study-text-front')).toHaveText('Term one');
    await page.keyboard.press('Escape');
    await expect(page.locator('#card-study-modal')).not.toHaveClass(/visible/);
  });

  test('long definitions shrink and scroll inside the card', async ({ page }) => {
    await page.addInitScript(() => {
      const definition = 'A sandbox is an isolated test environment that mimics production behavior without affecting real data or money. '.repeat(4);
      localStorage.setItem('vault-recall:activeList', JSON.stringify('Long Deck'));
      localStorage.setItem('vault-recall:lists', JSON.stringify({ 'Long Deck': 'Sandbox\t' + definition }));
      localStorage.setItem('vault-recall:rows', JSON.stringify([{ a: 'Sandbox', b: definition }]));
      localStorage.setItem('vault-recall:lang', JSON.stringify('en'));
      localStorage.setItem('vault-recall:hintDismissed', 'true');
    });
    await page.goto('/');
    await dismissOnboarding(page);
    await revealWorkspace(page);
    await page.locator('#card-study-open-btn').click();
    await page.locator('#card-study-reverse').check();
    const text = page.locator('#card-study-text-front');
    await expect(text).toHaveClass(/is-very-long/);
    await expect(text).toHaveCSS('overflow-y', 'auto');
    const cardBox = await page.locator('#card-study-flash').boundingBox();
    const textBox = await text.boundingBox();
    expect(textBox.y).toBeGreaterThanOrEqual(cardBox.y);
    expect(textBox.y + textBox.height).toBeLessThanOrEqual(cardBox.y + cardBox.height + 1);
  });

  test('reduced motion disables card and modal animation', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await seedDeck(page);
    await page.locator('#card-study-open-btn').click();
    await expect(page.locator('#card-study-modal .card-study-card')).toHaveCSS('animation-name', 'none');
    await expect(page.locator('#card-study-flash')).toHaveCSS('animation-name', 'none');
    // WebKit serializes 1e-05s as 0.00001s; same duration.
    await expect(page.locator('#card-study-flip-inner')).toHaveCSS('transition-duration', /^(0s|1e-05s|0\.00001s)$/);
    await expect(page.locator('#card-study-bar-fill')).toHaveCSS('transition-duration', /^(0s|1e-05s|0\.00001s)$/);
    await page.locator('#card-study-flash').click();
    await expect(page.locator('#card-study-flash')).toHaveClass(/is-flipped/);
    await expect(page.locator('#card-study-text-back')).toHaveText('Definition one');
  });

  test('keyboard: 1 is Skip, 2 is Got it', async ({ page }) => {
    await seedDeck(page);
    await page.locator('#card-study-open-btn').click();
    await expect(page.locator('#card-study-text-front')).toHaveText('Term one');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#card-study-text-front')).toHaveText('Term one');
    await page.keyboard.press('2');
    await expect(page.locator('#card-study-text-front')).toHaveText('Term two');
    await page.keyboard.press('1');
    await expect(page.locator('#card-study-review-skipped')).toBeVisible();
  });
});

test.describe('Localization', () => {
  test('Settings, Review, and card labels rerender in Vietnamese and French', async ({ page }) => {
    await seedDeck(page);

    // English baseline. RAG is not built, so Settings must not offer it.
    await page.locator('#settings-toggle').click();
    await expect(page.locator('#settings-modal-title')).toHaveText('Settings');
    await expect(page.locator('#rag-toggle')).toHaveCount(0);
    await page.locator('#settings-cancel').click();
    await expect(page.locator('#deck-review-open-btn')).toHaveText('Review');
    await expect(page.locator('#card-study-open-btn')).toHaveText('Cards');

    // Vietnamese.
    await switchLanguage(page, 'vi');
    await expect(page.locator('#deck-review-open-btn')).toHaveText('Đánh giá');
    await expect(page.locator('#card-study-open-btn')).toHaveText('Thẻ');
    await page.locator('#settings-toggle').click();
    await expect(page.locator('#settings-modal-title')).toHaveText('Cài đặt');
    await expect(page.locator('#rag-toggle')).toHaveCount(0);
    await page.locator('#settings-cancel').click();

    // Deck review modal static labels (guest: dynamic load may error,
    // but the translated chrome must render). Review lives in the ⋯ menu.
    await page.locator('#mgmt-menu-btn').click();
    await expect(page.locator('#deck-review-open-btn')).toBeVisible();
    await page.locator('#deck-review-open-btn').click();
    await expect(page.locator('#deck-review-title')).toHaveText('Đánh giá bộ thẻ có kiểm soát');
    await expect(page.locator('#deck-review-submit')).toHaveText('Gửi để đánh giá');
    await expect(page.locator('#deck-review-close')).toHaveText('Đóng');
    await page.locator('#deck-review-close').click();

    // Card study labels.
    await page.locator('#card-study-open-btn').click();
    await expect(page.locator('#card-study-title')).toHaveText('Học bằng thẻ');
    await expect(page.locator('#card-study-skip')).toHaveText('Bỏ qua');
    await expect(page.locator('.card-study-reverse span')).toHaveText('Đảo ngược');
    await expect(page.locator('#card-study-got')).toHaveText('Đã nhớ');
    await expect(page.locator('#card-study-progress')).toHaveText('Thẻ 1 / 2');
    await page.locator('#card-study-close').click();

    // French.
    await switchLanguage(page, 'fr');
    await expect(page.locator('#deck-review-open-btn')).toHaveText('Révision');
    await expect(page.locator('#card-study-open-btn')).toHaveText('Cartes');
    await page.locator('#settings-toggle').click();
    await expect(page.locator('#settings-modal-title')).toHaveText('Paramètres');
    await expect(page.locator('#rag-toggle')).toHaveCount(0);
    await page.locator('#settings-cancel').click();
  });
});
