// @ts-check
const { test, expect } = require('@playwright/test');

test('Voices modal fills when Edge voices arrive late', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    let calls = 0;
    const synth = new EventTarget();
    synth.getVoices = () => (++calls < 3 ? [] : [{ name: 'Microsoft Aria Online', lang: 'en-US' }]);
    synth.speak = () => {};
    synth.cancel = () => {};
    synth.pause = () => {};
    synth.resume = () => {};
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  });
  await page.goto('/#/decks');
  await page.locator('#m-menu-btn').click();
  await page.locator('#m-voices-open-btn').click();
  await expect(page.locator('#vm-select')).toContainText('Microsoft Aria Online');
});

test('Edge mobile default voice does not block playback', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    localStorage.setItem('vault-recall:viewMode', JSON.stringify('notes'));
    localStorage.setItem('vault-recall:notes', JSON.stringify({ 'Default Note': 'Read this aloud.' }));
    localStorage.setItem('vault-recall:activeNote', JSON.stringify('Default Note'));
    const synth = new EventTarget();
    synth.getVoices = () => [];
    synth.speak = () => { window.__defaultVoiceSpoke = true; };
    synth.cancel = () => {};
    synth.pause = () => {};
    synth.resume = () => {};
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
    // Headless WebKit has no SpeechSynthesisUtterance; the speech
    // engine constructs one before calling synth.speak, so stub the
    // constructor (only where missing) or playback never reaches speak.
    if (typeof window.SpeechSynthesisUtterance === 'undefined') {
      window.SpeechSynthesisUtterance = class {
        constructor(text) { this.text = text; this.voice = null; this.rate = 1; }
      };
    }
  });
  await page.goto('/#/notes');
  await page.locator('#m-menu-btn').click();
  await page.locator('#m-voices-open-btn').click();
  await expect(page.locator('#vm-select')).toContainText('Default voice');
  await page.locator('#vm-close').click();
  await page.locator('#m-read-btn').click();
  await expect.poll(() => page.evaluate(() => window.__defaultVoiceSpoke)).toBe(true);
});
