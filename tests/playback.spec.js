// @ts-check
const { test, expect } = require('@playwright/test');
const { bootApp } = require('./helpers');

test('playback snapshots Insights and navigation does not replace it', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('vault-recall:hintDismissed', 'true');
    localStorage.setItem('vault-recall:onboarded', 'true');
    localStorage.setItem('vault-recall:viewMode', JSON.stringify('analytics'));
    localStorage.setItem('vault-recall:notes', JSON.stringify({}));
    // Headless WebKit has no SpeechSynthesisUtterance; stub the
    // constructor (only where missing) so speakText can run.
    if (typeof window.SpeechSynthesisUtterance === 'undefined') {
      window.SpeechSynthesisUtterance = class {
        constructor(text) { this.text = text; this.voice = null; this.rate = 1; }
      };
    }
    localStorage.setItem('vault-recall:aiFeedbackHistory', JSON.stringify([{
      title: 'Snapshot Deck', lang: 'en', tip: 'Insights snapshot tip.',
      explanations: [{ q: 'Term', note: 'Insights snapshot explanation.' }],
      judge: { score: 90, verdict: 'supported', rationale: 'Grounded.' }
    }]));
  });
  await page.goto('/#/insights');
  await page.evaluate(() => {
    window.cloudSync = { isAuthenticated: () => true, getTestResults: () => [] };
    window.dispatchEvent(new Event('cloud-hydrated'));
  });
  await expect(page.locator('#analytics-workspace')).toContainText('Insights snapshot tip.');

  const snapshot = await page.evaluate(() => {
    window.__speech__.synth = { speak() {}, cancel() {}, speaking: false, paused: false };
    window.__speech__.speakText();
    return window.__speech__.getActiveTextSnapshot();
  });
  expect(snapshot).toContain('Insights snapshot tip.');

  // Navigate to Decks the way each layout allows: desktop seg-toggle
  // is hidden on mobile, where the section menu does the same switch.
  const mobileBtn = page.locator('#mobile-nav-btn');
  if (await mobileBtn.isVisible().catch(() => false)) {
    await mobileBtn.click();
    await page.locator('.mobile-nav-item[data-mode="lists"]').click();
  } else {
    await page.locator('.desktop-study-nav .seg-btn[data-mode="lists"]').click();
  }
  const afterNav = await page.evaluate(() => window.__speech__.getActiveTextSnapshot());
  expect(afterNav).toContain('Insights snapshot tip.');

  await page.evaluate(() => window.__speech__.handleStop());
  const afterStop = await page.evaluate(() => window.__speech__.getActiveTextSnapshot());
  expect(afterStop).toBe('');
});

test.describe('TTS keepalive', () => {
  // TTS background keepalive: a near-silent Web Audio loop runs only while
  // reading, so tab switch / screen lock is less likely to throttle speech.
  // AudioContext, MediaSession, and speechSynthesis are mocked; no sound,
  // no network. Real Android screen-lock behavior still needs a manual check.

  test.use({ serviceWorkers: 'block' });

  // Item 75: the welcome hint swallows the first outside click, and on
  // mobile its backdrop can cover the playback bar, so the read-button
  // click times out waiting for a stable, uncovered target. Seed its
  // dismissal key before load, same as the library-bulk fix and
  // helpers.bootApp. (seed() below also sets it; this runs first and
  // cannot be undone by a throwing localStorage write inside seed.)
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      try { localStorage.setItem('vault-recall:hintDismissed', 'true'); } catch (e) { /* ignore */ }
    });
  });

  async function seed(page) {
    await page.addInitScript(() => {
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

      window.__keepalive = { started: 0, stopped: 0, suspended: 0 };
      class FakeAudioContext {
        constructor() { this.state = 'running'; this.destination = {}; }
        createOscillator() {
          return {
            frequency: { value: 0 },
            connect() {}, disconnect() {},
            start() { window.__keepalive.started++; },
            stop() { window.__keepalive.stopped++; },
          };
        }
        createGain() { return { gain: { value: 0 }, connect() {}, disconnect() {} }; }
        resume() { this.state = 'running'; return Promise.resolve(); }
        suspend() { this.state = 'suspended'; window.__keepalive.suspended++; return Promise.resolve(); }
      }
      window.AudioContext = FakeAudioContext;
      window.webkitAudioContext = FakeAudioContext;

      window.MediaMetadata = class { constructor(init) { Object.assign(this, init); } };
      Object.defineProperty(navigator, 'mediaSession', {
        configurable: true,
        value: {
          metadata: null,
          playbackState: 'none',
          handlers: {},
          setActionHandler(name, fn) { this.handlers[name] = fn; },
        },
      });

      const synth = {
        speaking: false, paused: false,
        getVoices: () => [],
        addEventListener() {},
        speak() { synth.speaking = true; },
        cancel() { synth.speaking = false; },
        pause() {}, resume() {},
      };
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: synth });
    });
  }

  test('keepalive loop starts on play and stops on pause and stop', async ({ page }) => {
    await seed(page);
    await bootApp(page);

    // Hint must be gone before touching the playback bar; if this fails,
    // the dismissal seed above is not taking effect on this origin.
    await expect(page.locator('#onboarding-hint')).toBeHidden();
    await page.locator('#m-read-btn').scrollIntoViewIfNeeded();
    await expect(page.locator('#m-read-btn')).toBeVisible();
    await page.locator('#m-read-btn').click();
    await expect.poll(() => page.evaluate(() => window.__keepalive.started)).toBe(1);
    await expect.poll(() => page.evaluate(() => navigator.mediaSession.playbackState)).toBe('playing');
    await expect.poll(() => page.evaluate(() => navigator.mediaSession.metadata && navigator.mediaSession.metadata.title))
      .toBe('Vault Recall');

    // Pause stops the loop.
    await page.locator('#m-read-btn').click();
    await expect.poll(() => page.evaluate(() => window.__keepalive.stopped)).toBe(1);
    await expect.poll(() => page.evaluate(() => navigator.mediaSession.playbackState)).toBe('paused');

    // Resume restarts it; Stop stops it for good.
    await page.locator('#m-read-btn').click();
    await expect.poll(() => page.evaluate(() => window.__keepalive.started)).toBe(2);
    await page.locator('#m-stop-btn').click();
    await expect.poll(() => page.evaluate(() => window.__keepalive.stopped)).toBe(2);
    await expect.poll(() => page.evaluate(() => navigator.mediaSession.playbackState)).toBe('none');
  });
});
