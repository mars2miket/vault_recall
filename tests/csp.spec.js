// @ts-check
const { test, expect } = require('@playwright/test');
const { bootApp } = require('./helpers');

// Content Security Policy: meta tag present, no inline scripts,
// no CSP violations in the console on load.

test.describe('Content Security Policy', () => {
  test('CSP meta present, scripts external, no violations on load', async ({ page }) => {
    const violations = [];
    page.on('console', (msg) => {
      const text = msg.text();
      if (/Content Security Policy|Refused to (load|execute|connect|apply)/i.test(text)) {
        violations.push(text);
      }
    });
    page.on('pageerror', (err) => {
      if (/Content Security Policy/i.test(String(err))) violations.push(String(err));
    });

    await bootApp(page);

    const policy = await page
      .locator('meta[http-equiv="Content-Security-Policy"]')
      .getAttribute('content');
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("script-src 'self' https://cdn.jsdelivr.net");
    expect(policy).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(policy).toContain("object-src 'none'");

    const inlineScripts = await page.evaluate(
      () => document.querySelectorAll('script:not([src])').length
    );
    expect(inlineScripts).toBe(0);

    const supabaseSrc = await page.evaluate(() => {
      const s = document.querySelector('script[src*="supabase-js"]');
      return s ? s.getAttribute('src') : null;
    });
    expect(supabaseSrc).toMatch(/@supabase\/supabase-js@2\.\d+\.\d+/);

    expect(violations).toEqual([]);
  });
});
