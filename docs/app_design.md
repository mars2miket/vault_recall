# Vault Recall — Architecture & Dependency Design

**Last updated:** December 13, 2026  
**Stack:** Static PWA (vanilla JavaScript, CSS, HTML; no build step) + Supabase (Auth, PostgreSQL, Edge Functions) + Gemini API + Playwright  
**Live app:** https://mars2miket.github.io/vault_recall  
**Public AI governance page:** https://mars2miket.github.io/vault_recall/#/ai-governance

> Status labels matter. **Live** means deployed or verified in production. **Prepared** means files exist but still need installation, testing, commit, or push. **Planned** means designed or discussed but not built.

---

## 1. Product and trust model

Vault Recall is a local-first study app for decks, notes, quizzes, playback, and AI feedback.

- **Guests:** content stays in browser storage. No account is required and guest content does not go to Supabase or the AI endpoint.
- **Signed-in users:** cloud sync is invite-only and protected by PostgreSQL Row-Level Security (RLS), so each user can access only their own rows.
- **AI:** available only to signed-in users who accepted the current privacy policy. The server checks consent before calling Gemini.
- **Languages:** English, Vietnamese, and French UI.
- **Verification:** unreviewed content is not presented as expert-verified. Governed deck review creates an approved, immutable snapshot with reviewer attestation and audit history.
- **Known limitation:** browser text-to-speech can still behave inconsistently when a tab is backgrounded or a mobile screen locks.

---

## 2. High-level architecture

```text
Browser / installed PWA
├── index.html
├── styles/*.css
├── js/*.js
├── banks/*.csv
├── localStorage (guest data, preferences, caches)
└── Service worker (offline shell and static-asset cache)
        │
        ├── Supabase Auth
        ├── Supabase PostgreSQL + RLS
        │   ├── decks / list_rows / notes / test_results
        │   ├── user_consents
        │   ├── ai_usage_logs
        │   └── governed deck-review tables and RPCs
        │
        └── Supabase Edge Function: analyze-test
            ├── verifies the signed-in user
            ├── verifies current privacy consent
            ├── enforces 10 AI calls per rolling 24 hours
            └── calls Gemini using a server-side secret

GitHub
├── Source code and documentation
├── GitHub Pages deployment
└── GitHub Actions Playwright CI
```

GitHub stores and versions the source. It does not run the Edge Function; the deployed function runs in Supabase.

---

## 3. Frontend layers

### Entry and offline shell

- `index.html` loads styles, the Supabase browser SDK, and classic JavaScript files in a defined order.
- `manifest.json` provides PWA metadata and icons.
- `sw.js` caches local app assets, avoids caching Supabase API traffic as app content, and must have its cache version bumped when shipped assets change.

### Styles

- `styles/tokens.css` — shared design variables and themes.
- `styles/reset.css` — browser normalization.
- `styles/layout.css` — app shell and major view layout.
- `styles/components.css` — modals, grid, exam, analytics, governance, review, and shared components.
- `styles/responsive.css` — mobile and breakpoint behavior.
- `styles/qbank.css` — Question Bank interface.

### Core JavaScript

- `js/supabase-client.js` — creates the browser Supabase client and guards against accidentally embedding a service-role or secret key.
- `js/storage.js` — namespaced browser-storage access.
- `js/state.js` — shared application state and subscriptions.
- `js/cloud-sync.js` — authentication state, cloud hydration, migration, debounced writes, retries, and sync status.
- `js/locales/en.js`, `vi.js`, `fr.js` — translation dictionaries.
- `js/i18n.js` — language selection and UI translation.
- `js/modal.js`, `js/nav.js`, `js/onboarding.js` — dialogs, navigation, first-use experience, and sample content.
- `js/grid.js` — two-column deck/note editing surface.
- `js/lists.js` and `js/notes.js` — deck and note management.
- `js/qbank.js` plus `banks/*.csv` — Question Bank loading and quiz distractors.
- `js/speech-*.js` — browser text-to-speech voices, controls, chunking, and playback behavior.
- `js/exam.js` — quiz flow, missed-question capture, results, and AI-feedback requests.
- `js/analytics.js` — test-history and AI-review presentation.
- `js/workspace-toggle.js` — Decks, Notes, and related workspace switching.
- `js/main.js` — application bootstrap and cross-feature wiring.

### Governance and review modules

- `js/governance-stats.js` — published governance metrics and audit entries shown on the public AI governance page. It is a reviewed static snapshot, not a live Supabase query.
- `js/deck-review.js` — governed deck-review client logic: content normalization, SHA-256 hashing, reviewer lookup, submission, queues, decisions, snapshots, revocation, and notifications.

---

## 4. Data model

### Browser storage

Browser storage holds preferences, guest decks and notes, active selections, quiz-session state, Question Bank progress, cached AI feedback, and the Supabase auth session. Signed-in cloud content is not treated as guest content during hydration.

### Supabase PostgreSQL

Core tables include:

- `public.decks`
- `public.list_rows`
- `public.notes`
- `public.test_results`, including saved AI feedback and feedback language for signed-in users
- `public.ai_usage_logs`, containing usage metadata rather than deck content
- `public.user_consents`, recording the accepted privacy-policy version and timestamp

Governed deck review adds:

- `public.deck_reviewers`
- `public.deck_review_requests`
- `public.deck_snapshots`
- `public.deck_review_audit_events`
- `public.deck_review_notifications`

Deck-review tables are accessed through controlled RPC functions rather than unrestricted direct table access. Approved snapshots and audit events are protected against ordinary modification.

---

## 5. Core runtime flows

### Guest flow

1. The user creates or imports decks and notes.
2. Content remains in browser storage.
3. Quiz, playback, and local analysis work without an account.
4. Guest content is not sent to Supabase or Gemini.

### Signed-in sync flow

1. Supabase Auth restores or creates a session.
2. The app prevents local guest data from flashing over cloud data during hydration.
3. The privacy-consent gate checks whether the user accepted the current policy.
4. Until consent is accepted, cloud sync writes and AI remain blocked.
5. After consent, decks, notes, and test results sync under own-row RLS.

### AI feedback flow

1. A signed-in, consented user completes a qualifying quiz.
2. The browser sends only the limited missed-item data needed for feedback.
3. `analyze-test` verifies the user and current consent server-side.
4. The function enforces the rolling limit of 10 AI calls per 24 hours.
5. Gemini is called with a server-side secret; the key is not shipped to the browser.
6. Feedback is displayed and, for signed-in users, saved with the test result as disclosed in the privacy policy.

### Governed deck-review flow

1. A signed-in user submits a deck version to an assigned reviewer.
2. The submitted content is normalized and hashed.
3. The assigned reviewer inspects the exact submitted version.
4. Approval requires a reason and attestation.
5. Approval creates an immutable snapshot tied to the content hash.
6. Rejection requires a reason and does not create an approved snapshot.
7. Audit events and in-app notifications record the workflow.
8. Later edits create a new draft/version rather than changing the approved snapshot.

Current limitation: the two seeded reviewers are Mike’s test accounts. Their approvals validate the workflow only; they are not expert review. Self-assignment as reviewer still needs to be blocked in both the UI and Supabase.

---

## 6. Public AI governance

The public AI governance page is available without sign-in and publishes summary proof without exposing deck contents, email addresses, or per-user activity.

It currently presents:

- Live AI evaluation: **53/65 (81.5%)**, draft and not expert-validated.
- Mock AI evaluation: **63/65 (96.9%)**.
- Automated tests: **42**, with the live evaluation excluded from ordinary CI.
- Evaluation trend.
- Consent, rate-limit, and guardrail controls.
- Audit trail, newest first.

These figures are published snapshots. They should be updated only after the underlying test or evaluation result is verified.

---

## 7. Testing and CI

Playwright provides end-to-end coverage across desktop Chromium and mobile Safari projects. Coverage includes core app behavior, consent enforcement, mocked AI responses, rate-limit handling, AI evaluations, paste behavior, and governed deck-review workflow tests.

Important distinctions:

- CI reports test results; it does not by itself prove that GitHub Pages has finished deploying.
- Mocked tests validate workflow behavior without writing test data to production Supabase.
- AI evaluation scores remain draft until the evaluation set is expert-reviewed.
- Generated `playwright-report/` and `test-results/` folders are local/CI output and should not be committed.

---

## 8. Security controls and gaps

### Implemented controls

- Local-only guest mode.
- Invite-only cloud access.
- Own-row PostgreSQL RLS.
- Privacy-consent gate in the UI and again in the Edge Function.
- Server-side Gemini secret.
- AI rate limit of 10 calls per rolling 24 hours.
- Reviewer attestation, content hashing, immutable approved snapshots, and audit events.
- Public governance disclosure without private user data.
- Browser-client guard against service-role or secret keys.

### Prepared, not yet live

- `.github/workflows/security.yml` for Semgrep, Gitleaks, and `npm audit`.
- `.github/dependabot.yml` for grouped dependency and GitHub Actions updates.
- Card-flipping study mode and the related English/Vietnamese/French localization pass.
- Root `.gitignore` covering `node_modules/`, generated test output, local secrets, logs, and local notes.

### Known gaps and next hardening work

- Block reviewer self-assignment in the UI and enforce it in Supabase.
- Add cross-user access-control tests.
- Add an XSS regression test to CI.
- Evaluate and add a Content Security Policy.
- Test encrypted backup and restore.
- Add anomaly detection and failed-login alerting.
- Evaluate CAPTCHA, MFA, and leaked-password protection.
- Commit `supabase/functions/analyze-test/index.ts` to GitHub for version history, backup, review, and reproducible deployment.
- Complete the live two-account deck-review assignment test and record the result.

Automated security scanning should not be described as live until the prepared workflow is installed, pushed, and its first baseline is reviewed.

---

## 9. Repository hygiene

Commit source, tests, SQL, documentation, `package.json`, and `package-lock.json`.

Do not commit:

- `node_modules/`
- `playwright-report/`
- `test-results/`
- `.env` files or other local secrets
- `supabase/.temp/`
- local notes, logs, exports, and machine-specific files

The `supabase/` folder itself belongs in GitHub when it contains Edge Function source, SQL, migrations, or configuration. Only local temporary state and secret files inside it should be ignored.

`node_modules/` is recreated locally or in CI with `npm install`; it is not application source.

---

## 10. Planned direction

Planned work remains gated by explicit build decisions:

1. Threat model and security-test expansion.
2. Human review of AI feedback and evaluation-set validation.
3. Feedback-capture workflow.
4. RAG only from approved snapshots, with per-deck or per-note opt-in and citations.
5. Email notifications for deck review after the in-app workflow is proven.
6. SSO/MFA and stronger account-abuse controls.
7. Continued study-experience and localization improvements.

RAG, vector search, SSO, automated security scanning, and expert review must not be described as live until each is built and verified.
