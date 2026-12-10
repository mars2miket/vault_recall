// @ts-check
const { test, expect } = require('@playwright/test');

/**
 * Regression tests for the four quiz bugs fixed in Dec 2026:
 *  1. Stale quiz after reload / deck change / mid-quiz edit
 *  2. Duplicate or undersized multiple-choice options
 *  3. Mixed languages after switching EN / VI / FR
 *  4. Start Test enabling without a complete pair
 *
 * Decks are seeded through the app's own state API (window.setState +
 * window.parseList, the same path qbank import uses) so the tests stay
 * focused on quiz behavior instead of list-management UI.
 */

async function seedDeck(page, name, pairs) {
  await page.evaluate(({ name, pairs }) => {
    const text = pairs.map(([a, b]) => a + '\t' + b).join('\n');
    const st = window.getState();
    const lists = Object.assign({}, st.lists, { [name]: text });
    window.setState({
      lists,
      activeList: name,
      rows: window.parseList(text),
      viewMode: 'lists'
    });
    if (typeof window.__gridRerender__ === 'function') window.__gridRerender__();
    if (typeof window.syncStartTestButton === 'function') window.syncStartTestButton();
  }, { name, pairs });
}

async function startQuiz(page) {
  const startBtn = page.locator('#start-test-btn');
  await expect(startBtn).toBeEnabled();
  await startBtn.click();
  await expect(page.locator('#recall-viewer')).toHaveClass(/exam-active/);
  await expect(page.locator('.prompt-line')).toBeVisible();
}

async function currentPrompt(page) {
  const text = await page.locator('.prompt-line').innerText();
  // Prompt line is "Exam Prompt: <term>" (label localized) — take the term.
  return text.split(':').slice(1).join(':').trim();
}

async function optionTexts(page) {
  return page.locator('.exam-body .answer-btn').allInnerTexts();
}

async function answerFirstOption(page) {
  await page.locator('.exam-body .answer-btn').first().click();
  await expect(page.locator('#exam-next-btn')).toBeEnabled();
}

async function nextQuestion(page) {
  await page.locator('#exam-next-btn').click();
}

async function setLanguage(page, code) {
  const names = { EN: 'English', VI: 'Vietnamese', FR: 'French' };
  const label = page.locator('#lang-toggle-label');
  if ((await label.innerText()).trim() === code) return;
  // Language now lives in the Settings modal: open it first.
  if (!(await page.locator('#lang-toggle').isVisible())) {
    await page.locator('#settings-toggle').click();
    await expect(page.locator('#settings-modal')).toBeVisible();
  }
  await page.locator('#lang-toggle').click();
  const picker = page.locator('#lang-modal');
  await expect(picker).toBeVisible();
  await picker.getByRole('button', { name: names[code], exact: true }).click();
  await expect(label).toHaveText(code);
}

test.describe('Vault Recall — Quiz Bug Regressions', () => {

  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    const closeWelcome = page.locator('button:has-text("×")').first();
    if (await closeWelcome.isVisible()) {
      await closeWelcome.click();
    }
    await setLanguage(page, 'EN');
  });

  // ── Bug 4: Start Test guardrail ──────────────────────────────────────────
  test('Bug 4: Start Test needs a complete pair, hints when choice is impossible', async ({ page }) => {
    await seedDeck(page, 'Guardrail Deck', [['', '']]);
    const startBtn = page.locator('#start-test-btn');
    const hint = page.locator('#start-test-disabled-hint');

    // Empty grid: disabled + explanatory hint
    await expect(startBtn).toBeDisabled();
    await expect(hint).toBeVisible();
    await expect(hint).toContainText('complete pair');

    // One column only: still disabled
    await page.locator('.data-cell[data-row="1"][data-col="A"]').fill('TERM1');
    await expect(startBtn).toBeDisabled();

    // One complete pair: enabled, soft hint says True/False will be used
    await page.locator('.data-cell[data-row="1"][data-col="B"]').fill('DEF1');
    await expect(startBtn).toBeEnabled();
    await expect(hint).toBeVisible();
    await expect(hint).toContainText('True/False');

    // Four unique pairs: enabled, hint gone
    await seedDeck(page, 'Guardrail Deck', [
      ['TERM1', 'DEF1'], ['TERM2', 'DEF2'], ['TERM3', 'DEF3'], ['TERM4', 'DEF4']
    ]);
    await expect(startBtn).toBeEnabled();
    await expect(hint).toBeHidden();
  });

  // ── Bug 2c: undersized deck falls back to True/False ────────────────────
  test('Bug 2: 1-pair deck uses True/False, never a 1-option choice', async ({ page }) => {
    await seedDeck(page, 'Tiny Deck', [['STERM1', 'SDEF1']]);
    await startQuiz(page);

    await expect(page.locator('.exam-body')).toHaveClass(/mode-tf/);
    const options = await optionTexts(page);
    expect(options).toHaveLength(2);
  });

  // ── Bug 2a: duplicate definitions never duplicate an option ─────────────
  test('Bug 2: duplicate definitions produce unique options', async ({ page }) => {
    await seedDeck(page, 'Dup Deck', [
      ['DTERM1', 'DUPDEF'],
      ['DTERM2', 'DUPDEF'],
      ['DTERM3', 'DEF3'],
      ['DTERM4', 'DEF4'],
      ['DTERM5', 'DEF5']
    ]);
    await startQuiz(page);

    for (let q = 0; q < 5; q++) {
      const options = (await optionTexts(page)).map((s) => s.trim());
      expect(options).toHaveLength(4);
      expect(new Set(options).size).toBe(options.length);
      await answerFirstOption(page);
      await nextQuestion(page);
    }
    await expect(page.locator('.exam-complete-card')).toBeVisible();
  });

  // ── Bug 1: stale quiz ─────────────────────────────────────────────────────
  test('Bug 1: deck switch, reload, and mid-quiz edit never serve stale questions', async ({ page }) => {
    const deckA = [['ATERM1', 'ADEF1'], ['ATERM2', 'ADEF2'], ['ATERM3', 'ADEF3'], ['ATERM4', 'ADEF4']];
    const deckB = [['BTERM1', 'BDEF1'], ['BTERM2', 'BDEF2'], ['BTERM3', 'BDEF3'], ['BTERM4', 'BDEF4']];
    const bTerms = deckB.map(([a]) => a);

    await seedDeck(page, 'Deck A', deckA);
    await startQuiz(page);
    expect(await currentPrompt(page)).toMatch(/^ATERM/);
    await answerFirstOption(page);
    await page.locator('#exam-back-btn').click();

    // Switch decks: only Deck B questions may appear
    await seedDeck(page, 'Deck B', deckB);
    await startQuiz(page);
    const promptBeforeReload = await currentPrompt(page);
    expect(bTerms).toContain(promptBeforeReload);
    await answerFirstOption(page);

    // Reload mid-quiz: same Deck B question resumes, answered state kept
    await page.reload();
    await expect(page.locator('#recall-viewer')).toHaveClass(/exam-active/);
    expect(await currentPrompt(page)).toBe(promptBeforeReload);
    await expect(page.locator('#exam-next-btn')).toBeEnabled();

    // Mid-quiz edit: quiz must not keep serving the old definition
    await page.locator('#exam-back-btn').click();
    await seedDeck(page, 'Deck B', [
      ['BTERM1', 'BDEF1'], ['BTERM2', 'BDEF2'], ['BTERM3', 'BDEF3NEW'], ['BTERM4', 'BDEF4']
    ]);
    await startQuiz(page);
    for (let q = 0; q < 4; q++) {
      const options = await optionTexts(page);
      expect(options.join(' ')).not.toContain('BDEF3\n');
      expect(options.map((s) => s.trim())).not.toContain('BDEF3');
      await answerFirstOption(page);
      await nextQuestion(page);
    }
  });

  // ── Bug 3: language switching ─────────────────────────────────────────────
  test('Bug 3: language switch re-renders quiz and analysis, keeps answered state', async ({ page }) => {
    await seedDeck(page, 'Lang Deck', [
      ['LTERM1', 'LDEF1'], ['LTERM2', 'LDEF2'], ['LTERM3', 'LDEF3'], ['LTERM4', 'LDEF4']
    ]);
    await startQuiz(page);
    await answerFirstOption(page);
    const counterBefore = await page.locator('#exam-counter').innerText();

    // Switch to Vietnamese mid-quiz: labels change, answer + tally survive
    await setLanguage(page, 'VI');
    const viPromptLabel = await page.evaluate(() => window.__LOCALES__.vi.examPrompt);
    await expect(page.locator('.prompt-line')).toContainText(viPromptLabel);
    await expect(page.locator('#exam-next-btn')).toBeEnabled();
    const counterAfter = await page.locator('#exam-counter').innerText();
    const tally = (s) => (s.match(/\d+/g) || []).join(',');
    expect(tally(counterAfter)).toBe(tally(counterBefore));

    // Analysis headings follow the language in place (no navigate-away needed)
    await page.evaluate(() => window.setState({ viewMode: 'analytics' }));
    const viDashboard = await page.evaluate(() => window.__LOCALES__.vi.dashboard);
    await expect(page.locator('#analytics-workspace')).toContainText(viDashboard);

    await setLanguage(page, 'FR');
    const frDashboard = await page.evaluate(() => window.__LOCALES__.fr.dashboard);
    await expect(page.locator('#analytics-workspace')).toContainText(frDashboard);
    await expect(page.locator('#analytics-workspace')).not.toContainText(viDashboard);
  });

  // ── Bug 2b: qbank curated wrongs are deduped and answer-safe ────────────
  test('Bug 2: qbankWrongFor dedupes curated wrongs and excludes correct answers', async ({ page }) => {
    const wrongs = await page.evaluate(() => {
      // Replicate qbank's itemId: hash(norm(prompt) + '\t' + norm(answer))
      function hash(str) {
        let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
        for (let i = 0, ch; i < str.length; i++) {
          ch = str.charCodeAt(i);
          h1 = Math.imul(h1 ^ ch, 2654435761);
          h2 = Math.imul(h2 ^ ch, 1597334677);
        }
        h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
        h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
        return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
      }
      const norm = (s) => String(s || '').replace(/[\t\r\n]+/g, ' ').trim().toLowerCase();
      const key = hash(norm('What is 2+2?') + '\t' + norm('Four'));
      const map = {};
      // Duplicates (case variants) + the correct answer smuggled in as a wrong
      map[key] = ['Three', 'three', 'Four', 'Five', '  Three  '];
      window.storage.set('qbankWrong', map);
      return window.qbankWrongFor('What is 2+2?', ['Four']);
    });
    expect(wrongs).toEqual(['Three', 'Five']);
  });

});
