# tests/ — Test Contract (Layer 2)

## Owns

Playwright specs (`ai-eval`, `ai-feedback`, `ai-governance`, `consent`,
`grid-paste`, `quiz-bugs`, `settings`), `playwright.config.js`, and CI behavior
in `.github/workflows/ci.yml`.

## Rules

- **CI runs `chromium-desktop` only** (Node 20, Chromium, 10-minute timeout).
  CI reports results; it does not gate the GitHub Pages deploy. Never claim
  deploy gating.
- **Projects:** `chromium-desktop` and `mobile-safari` run headless by default.
  The headed `visible` project runs only when explicitly requested.
- **Mobile navigation in tests:** desktop `.seg-btn` tabs are hidden ≤700px by
  design. Navigate via the mobile section dropdown (`#mobile-nav-btn` →
  `.mobile-nav-item[data-mode="…"]`) when it is visible; a hidden-tab failure on
  mobile is a test bug, not an app bug.
- **Service workers and mocks:** under service-worker control, WebKit requests
  bypass Playwright `page.route` mocks. Specs that mock Supabase writes (e.g.
  consent) must use `test.use({ serviceWorkers: 'block' })`.
- **Consent spec:** current-version assertions must match `POLICY_VERSION`
  (`2026-12.1`); the stale-version test uses the previous version to prove
  re-prompting. Modal buttons wire once (`modal.dataset.wired`).
- **Speech popups on WebKit:** popup wiring happens before any speech-synthesis
  check; a WebKit-only dead menu button means init order, not the popup code.
- **Eval tests:** the live-eval test skips in CI by design (+1 skipped is
  expected). Mock eval failures in CI usually mean `evals/` files are missing
  from the repo — check before changing tests.
- **Test count honesty:** the governance page test count changes only after a
  full green run, and the exact count is omitted from resumes by Mike's rule.

## Verify

`npx playwright test` for the full local suite; report pass/fail per project and
per environment. A green local run still needs CI green after upload, then a
live spot-check.
