# js/ — App Code Contract (Layer 2)

## Owns

All client behavior: views (`workspace.js`, `nav.js`, `lists.js`, `notes.js`,
`qbank.js`, `exam.js`, `analytics.js`), the grid editor (`grid.js`), consent
(`consent.js`), cloud sync (`cloud-sync.js`, `supabase-client.js`), speech
(`speech-core.js`, `speech-controls.js`, `speech-engine.js`, `speech-popups.js`,
`speech-voices.js`), storage/state (`storage.js`, `state.js`), i18n (`i18n.js`,
`locales/`), and the public governance page (`ai-governance.js`,
`governance-stats.js`).

## Rules

- **Zero-build:** plain ES modules, no framework, no bundler. New files must be
  loaded from `index.html` and added to the `sw.js` FILES list.
- **Cache:** every shipped change bumps `CACHE` in `sw.js`; upload `sw.js` last.
  The service worker must return without `respondWith` for Supabase requests so
  Playwright route mocks apply.
- **Consent gate:** `consent.js` `POLICY_VERSION` is the client source of truth
  (currently `2026-12.1`). Signed-in users are blocked from sync and AI until the
  current version is accepted; "Not Now" is a sessionStorage snooze only. Guests
  are exempt and fully local.
- **Policy version changes touch five places:** `consent.js`, the Edge Function
  (see supabase/CONTEXT.md), `governance-stats.js`, the locale version strings,
  and `tests/consent.spec.js`. Change all or none.
- **Locales:** every user-facing string goes in `en.js`, `vi.js`, and `fr.js`
  with matching keys. JS-built UI (banners, toasts) must re-render on
  `language-changed`; hard-coded English in JS is a bug.
- **Governance page:** renders only from `window.VR_GOVERNANCE_STATS` in
  `governance-stats.js`. No network calls, no deck/note/user data. Update the
  stats only after a verified event (green CI run, live eval), and bump the
  cache with it.
- **Menus:** only one menu open at a time, including the mobile section dropdown
  and the speech popups. Mobile (≤700px) uses the section dropdown, not tabs.
- **Speech:** `speechSynthesis` quirks on mobile are browser limits, not solved.
  Popup wiring must not depend on speech synthesis being available.
- **Grid paste:** single-line paste inserts at the caret; block paste confirms
  before overwriting non-empty cells and creates no rows on cancel.
- **`main.js` caution:** Mike's local `main.js` carries fixes newer than older
  prepared copies. Confirm which version is current before replacing it.

## Verify

Run the touched specs locally first, then the full suite:
`npx playwright test --project=chromium-desktop` and `--project=mobile-safari`.
Report results by environment (local / CI / production).
