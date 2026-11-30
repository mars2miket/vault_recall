# Vault Recall

[Live Web Application Link via GitHub Pages: https://mars2miket.github.io/vault_recall/]

## 1. Product Goal
Vault Recall is a web app built to turn lists into quick memory tests. Flashcard apps usually force you to create an account, while spreadsheets are clumsy for self-testing. Vault Recall solves this by instantly converting any pasted two-column list into an interactive, testable deck directly in your browser.

### Who it is for
* **The Quick Learner:** Wants to paste a list of terms, hide a column, and test themselves immediately without signing up.
* **The Mobile User:** Wants an app that runs locally so they can study their material while moving, without needing a steady internet connection.
* **The Cross-Device Learner:** Wants optional cloud sync across desktop and mobile and AI-powered post-test study feedback without giving up instant offline speed.
    * *Invite-Only Cloud Access:* Disabled public self-registration and anonymous sign-ins in Supabase so cloud sync and AI study reviews are strictly restricted to manually provisioned accounts, preventing unauthorized database usage and quota abuse.

---

## 2. Product Setup & Scope
I defined the requirements, set the boundaries, and managed the architecture and delivery to build this modular JavaScript application.

* **Modular Organization:** Split the code into clean, dedicated files (`grid.js`, `exam.js`, `storage.js`, `cloud-sync.js`, `analytics.js`) with zero build tools to keep the app lightweight and easy to maintain.
* **Phased Storage Evolution (Local MVP to Hybrid Cloud):** Launched initially as a zero-server local app to hit a fast release date, then evolved it into a hybrid local-first and Supabase/PostgreSQL model—keeping guests in `localStorage` with zero sign-up friction while giving invited accounts automatic cross-device sync.
* **Serverless AI Quick Review (`analyze-test` Edge Function):** Built and deployed a Deno-based Supabase Edge Function integrated with **Google Gemini (`gemini-2.5-flash-lite`)**. When an authenticated online user completes a quiz with 3+ questions and misses at least one item, the app generates a concise overall study tip and per-question explanations right on the results screen (`exam.js`) and caches them in `localStorage` (`aiFeedbackHistory`) for instant viewing in the Testing Analysis dashboard (`analytics.js`).
* **AI Cost, Quota & Privacy Guardrails:** Engineered strict backend protections including JWT session validation, origin-locked CORS headers, input truncation (max 5 missed items, 120 chars each), a 6-second timeout with graceful offline/error degradation, and a rolling 24-hour rate limit (10 requests/day per user) backed by a dedicated `public.ai_usage_logs` table with PostgreSQL Row-Level Security (`RLS`).
* **Application Security Hardening:** Enforced PostgreSQL `RLS` across user tables, invite-only authentication with tightened brute-force rate limits, and XSS-safe DOM rendering (`textContent` / `createElement`—zero raw HTML injection) across all dynamic UI and AI feedback cards.
* **Multi-Language Support & Question Bank:** Set up a translation system for English, Vietnamese, and French, alongside a built-in Question Bank (`banks/*.csv`) and a Testing Analysis dashboard (`analytics.js`) to track missed terms over time.

---

## 3. Quality Assurance, UAT & Automated CI/CD
I acted as the lead tester and QA architect, combining structured manual UAT across desktop and mobile browsers with an automated end-to-end testing pipeline.

### Automated E2E Testing & CI/CD Pipeline
* **Playwright E2E Suite (`tests/ai-feedback.spec.js`):** Built headless browser tests that verify offline-first quiz execution, `localStorage` persistence, mocked Edge Function JSON contracts, and graceful HTTP `429` rate-limit degradation.
* **GitHub Actions Gate (`.github/workflows/ci.yml`):** Configured automated CI runs on every push and pull request to `main` to spin up a local HTTP server, run Playwright tests, and block regressions before deployment.

### Core Manual UAT Issues Found & Resolved
* **Mobile Audio Interruption:** Found that mobile phones pause the text-to-speech engine when the browser tab is hidden or the screen locks. Wrote down the technical requirements and created test cases to find a workaround for background playback.
* **Mobile Screen Layout:** Found navigation issues on smaller phone screens. Designed a layout rule that moves crowded settings buttons into clean mobile popup menus and dismisses the mobile drawer cleanly when switching views.
* **Data Entry Validation:** Created a rule that highlights duplicate words in yellow instantly so users don't mess up their quiz scores.
* **Hybrid Sync & Reload Isolation:** Caught stale local data flashing briefly on page reload before cloud hydration completed, and added synchronous startup guards plus tab-close flush handling so edits never get dropped.
* **CORS Preflight & Gateway Auth Handling:** Identified that browser `OPTIONS` preflight requests lack `Authorization` headers and resolved gateway blocking by configuring `--no-verify-jwt` on the `analyze-test` Edge Function while enforcing strict user JWT verification inside the function runtime.

---

## 4. Next Steps
* **Alternative Audio Handling:** Look into improving audio streaming due to local mobile browser background-playback limitations.

