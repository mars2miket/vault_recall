# Vault Recall

A local-first, multilingual study app built to enterprise AI governance standards: consent enforcement, data isolation, and controlled AI access — verified by automated testing on every release.

**Live app:** https://mars2miket.github.io/vault_recall  
**AI Governance dashboard:** https://mars2miket.github.io/vault_recall/#/ai-governance

The governance dashboard is public and read-only. No sign-in is required to view the proof page.

## Why it exists

Vault Recall started as a personal tool for learning Vietnamese. It became a working demonstration of a question every enterprise AI rollout faces: how do you give people useful AI help without giving up control of their data?

The answer built into this app: AI stays off until the user approves it, guests' data never leaves their device, cloud data is isolated per user at the database level, and those controls are covered by automated tests that run on every push.

## Enterprise controls at a glance

| Control | What it does | How it is verified |
| --- | --- | --- |
| Consent gate | Cloud sync and AI stay blocked until the user accepts the current privacy policy | Client gate plus server-side check in the Edge Function; regression tests |
| Data isolation | PostgreSQL Row-Level Security restricts each signed-in user to their own rows | RLS policies on user tables |
| Controlled AI access | Gemini calls go through a Supabase Edge Function, never directly from the browser; rolling limit of 10 requests/day | Mocked AI contract tests and rate-limit handling tests |
| Guest privacy | Guests run 100% in browser storage — no sign-up, no data leaves the device, and the AI endpoint is never touched | Playwright guest-mode tests |
| Release verification | Playwright regression suite runs in GitHub Actions CI on every push | GitHub Actions results and the public AI Governance dashboard |

## What the app does

- Build decks of term/definition cards, or take notes.
- Quiz yourself from a deck and track results over time.
- Get optional AI study feedback on missed items when signed in and after consent.
- Use the interface in English, Vietnamese, or French.
- Run offline as an installable progressive web app. Guests need no account.

## How privacy and AI access work

**Guests:** Everything stays in browser storage. There is no account, no cloud sync, and no AI call.

**Signed-in users:** Cloud sync is invite-only. Before sync or AI unlocks, the user must accept the current privacy policy (v2026-12.1). Choosing “Not Now” keeps sync and AI blocked; the user can opt in later.

**Server-side enforcement:** The `analyze-test` Edge Function checks consent after login verification and returns `consent_required` (403) before any AI call is made. The gate is not just a UI prompt.

**Data isolation:** Supabase/PostgreSQL Row-Level Security restricts each signed-in user to their own rows.

**AI boundary:** The browser never calls Gemini directly. Requests go through the Edge Function and are capped at 10 per rolling 24 hours. For signed-in cloud quizzes, saved AI feedback text and language are stored in Supabase for review and quality checks, disclosed in the privacy policy, and deleted with account data on deletion request.

## Proof: tests, CI, and AI evaluations

- Automated Playwright regression testing covers app behavior, privacy consent gating, mocked AI responses, rate-limit handling, and AI quality evaluations, running in GitHub Actions CI on every push.
- AI feedback evaluations are scored against an eval set in live and mock modes. Current scores are labeled **draft** until expert review; the public dashboard shows the measured numbers and that label.
- The AI Governance dashboard is public for every visitor, signed in or not, and shows real measured numbers only.

## Architecture

- Framework-free vanilla JavaScript progressive web app; no build step.
- The only runtime library is the Supabase client, loaded from CDN. Playwright and local static-server tooling are development dependencies.
- Supabase/PostgreSQL provides invite-only cloud sync with Row-Level Security.
- Gemini AI feedback runs through a Supabase Edge Function so API keys never reach the browser.
- A service worker provides offline caching; cache-version bumps ship updates.

The architecture choices are deliberate: local-first for privacy, zero-build for simplicity, and a server-side AI boundary for control.

## Known limitations

- Mobile speech playback can pause or stutter when switching tabs or locking the screen. Mobile browsers throttle background audio; sentence chunking and heartbeat checks help but do not fully overcome operating-system limits.
- Cloud sync is invite-only; there is no public sign-up.
- AI evaluation scores are draft until expert review.
- A few friends have tried the app and liked it, but it has not yet had extensive user testing because the feedback-capture feature is still planned.

## Roadmap — planned, not yet built

1. Human-review loop for saved AI feedback, so reviewed results become the quality evidence bar.
2. Deck governance: reviewer assignment, expert-reviewed status, and category/tag/source cleanup.
3. Feedback-capture MVP to support wider user testing.
4. Security hardening: access-control tests, server-side rate-limit enforcement test, Content Security Policy, secret/dependency scanning in CI, and encrypted backups with a restore drill.
5. Anomaly-detection checks for unusual AI, sync, auth, and import activity.
6. Large-deck performance test (1,000–5,000 rows) with a stated performance budget.
7. Per-deck/per-note opt-in RAG. The design is settled, but RAG, embeddings, and vector search are not built yet.

## Running it locally

Guest mode needs no configuration. Clone the repo and serve the folder with any static server:

```bash
git clone https://github.com/mars2miket/vault_recall.git
cd vault_recall
npx http-server .
```

Then open the local URL printed by the server.

To run the desktop Chromium test project:

```bash
npm install
npx playwright install chromium
npx playwright test --project=chromium-desktop
```

Signed-in cloud sync and AI feedback require the project's Supabase configuration and an invited account.

## Repository layout

- `index.html` — app entry point
- `js/` — application modules, including consent, cloud sync, grid, notes, quiz, speech, and AI Governance
- `styles/` — CSS tokens, layout, components, and responsive rules
- `tests/` — Playwright regression tests
- `evals/` — AI feedback evaluation set and runner
- `banks/` — starter deck content
- `supabase/functions/analyze-test/` — serverless AI feedback endpoint with consent and rate-limit checks

## About the builder

Built solo by Michael Tran, an enterprise project/product professional (Visa, Wells Fargo) repositioning into business systems analysis and implementation work. AI was used as a co-builder; product vision, scope, architecture and privacy tradeoffs, UAT, and release decisions were mine. The project is a learning and portfolio piece — it is not a product for sale.
