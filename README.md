# Vault Recall

**Live Application:** [https://mars2miket.github.io/vault_recall/](https://mars2miket.github.io/vault_recall/)

Vault Recall is a lightweight, local-first Progressive Web App (PWA) designed to turn custom two-column key-value lists into instant, interactive memory tests. It fills the gap between account-mandatory flashcard applications and static spreadsheets by enabling users to paste custom lists, toggle privacy masks, run self-quizzes, listen to native text-to-speech pronunciation, and access optional cloud synchronization and serverless AI study feedback.

---

## 1. Product Overview & Key Personas

Vault Recall solves core friction points in self-directed learning: standard flashcard platforms enforce account creation and lock data behind paywalls, while spreadsheets lack interactive testing mechanics, offline mobile support, and active recall features.

### Targeted Use Cases & Personas
* **Zero-Friction Learner:** Pastes lists of terms, hides target columns, and tests themselves immediately in the browser without registering an account.
* **Mobile & Offline Learner:** Requires a Progressive Web App (PWA) that precaches static assets locally for uninterrupted studying in low-connectivity or offline environments.
* **Cross-Device & AI-Assisted Learner:** Prefers automatic cloud synchronization across desktop and mobile alongside serverless AI-generated quiz reviews, backed by invite-only authentication and database security controls.

---

## 2. Architecture & Engineering Philosophy

Vault Recall was intentionally engineered without external JavaScript frameworks (such as React, Vue, or Svelte) or bundlers (Vite, Webpack). Instead, it adopts a **Zero-Build, Pure Vanilla JavaScript** architecture.

### Strategic Advantages of the Zero-Build Architecture
* **Infinite Software Longevity & Zero Churn:** By building exclusively on standard Web APIs (DOM, Web Storage, Service Workers, Web Speech API), the application has zero third-party package dependencies. It runs natively in modern web browsers over time without breaking due to package deprecations or build tool updates.
* **Sub-Second Performance & Minimal Overhead:** Eliminating framework bundles, virtual DOM diffing, and client hydration delays yields sub-second page loads and minimal memory consumption on mobile devices.
* **Complete Architectural Transparency:** State management, DOM rendering, storage namespacing, and cloud sync pipelines are written directly in pure classic JavaScript modules (`state.js`, `storage.js`, `cloud-sync.js`), providing total operational visibility and precise control over data flow.
* **AI-Assisted Engineering Leadership:** Developed using AI tools as a force multiplier under strict technical governance—defining product scope, establishing modular architecture, enforcing security policies (PostgreSQL Row-Level Security, CORS headers, rate limits), and implementing automated end-to-end testing (Playwright).

---

## 3. Core Features & Capabilities

* **Instant Deck Generation & Active Recall:** Converts any two-column dataset (terms/definitions, vocabulary/translations, study questions) into interactive grid decks with toggleable column visibility (`grid.js`).
* **Interactive Testing Engine (`exam.js`):** Runs customizable quizzes with real-time scoring, missed-item tracking, adaptive True/False fallbacks, session hash validation, and duplicate entry detection (`duplicates.js`).
* **Multi-Language Localization (`i18n.js`):** Full UI localization across English (`js/locales/en.js`), French (`js/locales/fr.js`), and Vietnamese (`js/locales/vi.js`).
* **Text-to-Speech (TTS) Engine (`speech-engine.js`):** Native browser speech synthesis with sentence chunking, playback speed controls, voice selection (`speech-voices.js`), and popup controls (`speech-popups.js`).
* **Built-in Question Bank (`qbank.js`):** Direct import of standardized CSV study decks (e.g., AI, Cybersecurity, Electric Utility, Prosci, PMP exam preparation materials) with automated distractor deduplication.
* **Testing Analytics Dashboard (`analytics.js`):** Long-term tracking of test history, missed term frequency, and language-aware cached AI study reviews.

---

## 4. System Design & Hybrid Data Pipeline

Vault Recall operates on a **Local-First, Hybrid Cloud** data architecture. Guest users run entirely inside local browser storage, while invited authenticated accounts receive automatic cloud synchronization and AI feature access.

### 4.1 Local-First Engine & State Management
* **`state.js`**: A custom publish-subscribe (pub/sub) state store managing app state, active decks, quiz progress, and UI preferences.
* **`storage.js`**: Namespaced wrapper over `localStorage` ensuring clean data boundaries and immediate fallback for guest users.
* **`sw.js`**: Service Worker managing offline asset precaching (`CACHE = 'vault-recall-v1.1.6'`), network-first Question Bank CSV updates, and offline app execution.

### 4.2 Cloud Synchronization & Security Posture
* **`supabase-client.js` & `cloud-sync.js`**: Manages authentication sessions and background database sync. Synchronous startup guards prevent stale local data flashing on page load, while tab-close flush handlers ensure pending updates are written to Supabase PostgreSQL.
* **Invite-Only Security & Database Rules**: Disabled public registration and anonymous sign-ins in Supabase. PostgreSQL Row-Level Security (RLS) policies restrict database access strictly to authenticated account owners.

### 4.3 Serverless AI Study Feedback Pipeline
* **Supabase Deno Edge Function (`analyze-test`)**: Secure serverless backend written in TypeScript that interfaces with the **Google Gemini API (`gemini-2.5-flash-lite`)**.
* **Trigger Condition:** When an authenticated user completes a quiz of 3+ questions and misses at least one item, the Edge Function processes the missed items and returns an overall study tip and per-question explanations right on the results screen.
* **AI Guardrails & Technical Safeguards:**
  * **Session Authorization:** Validates user identity tokens inside function runtime.
  * **CORS Preflight Handling:** Configured gateway settings alongside explicit runtime token verification to ensure browser preflight requests succeed cleanly.
  * **Input Truncation:** Caps payload size to max 5 missed items (120 characters per item) with a 6-second timeout.
  * **Database Rate Limiting:** Enforces a rolling limit of 10 AI requests per 24-hour period per user, tracked in `public.ai_usage_logs` via database security rules.
  * **Safe DOM Rendering:** All AI feedback cards and dynamic lists are rendered into the DOM using safe node creation (`textContent` / `createElement` / `replaceChildren`) to prevent script injection.

---

## 5. Quality Assurance, UAT & Automated CI/CD

Vault Recall maintains quality and stability through automated end-to-end (E2E) testing and structured User Acceptance Testing (UAT).

### 5.1 Automated E2E Testing Pipeline
* **Playwright E2E Regression Suite (`tests/`):** Automated headless browser tests covering offline quiz execution, `localStorage` state persistence, quiz session invalidation, duplicate-option prevention, multi-language switching, input guardrails, mocked Edge Function JSON contracts, and HTTP `429` rate-limit resilience.
* **GitHub Actions CI/CD (`.github/workflows/ci.yml`):** Automated pipeline triggered on every push and pull request to main. It spins up a local web server and runs the Playwright suite in desktop Chrome (a mobile Safari project is defined in the config); results are visible on the Actions tab.

### 5.2 Key UAT Issues Diagnosed & Resolved
* **Quiz Session Integrity (`exam.js`):** Tied persisted quiz sessions (`version: 2`) to both the active deck key and a row content hash to automatically invalidate stale quizzes on deck switches or edits while preserving valid sessions across async cloud hydration.
* **Adaptive Mode Guardrails & Option Deduplication (`exam.js`, `grid.js`, `qbank.js`):** Deduplicated Question Bank distractors at import time, padded partial distractor sets from category answers, added live readiness hints under **Start Test**, and automatically fell back to True/False per question when fewer than 4 unique answers exist.
* **Fallback Localization & Mid-Quiz Language Stability (`i18n.js`, `exam.js`, `analytics.js`, `js/locales/*.js`):** Updated `t()` to honor fallback strings, localized AI Quick Review labels and hints across English, Vietnamese, and French, and prevented mid-question language switches from resetting or double-counting answered items.
* **Mobile Text-to-Speech Interruption (`speech-engine.js`):** known limitation: Speech playback can still pause or stutter on mobile when switching tabs or locking the screen, because mobile browsers throttle background audio. Sentence chunking and heartbeat checks are in place, but they do not fully overcome these browser/OS limits; a complete fix is still being explored.
* **Responsive Mobile Navigation (`speech-popups.js`, `nav.js`):** Designed dynamic drawer and popup menus to optimize navigation on small viewports.
* **Duplicate Word Validation (`duplicates.js`):** Added yellow visual highlighting for duplicate deck entries to prevent scoring anomalies.
* **Sync Reload Isolation (`cloud-sync.js`, `main.js`):** Prevented stale local data flashing on reload by adding synchronous startup initialization prior to cloud hydration.
* **Gateway Authorization Preflight Handling (`analyze-test/index.ts`):** Resolved API gateway blocking on browser preflight requests by handling authorization logic inside the Edge Function runtime.

---

## 6. Codebase File Structure

| Module / File | Responsibility |
| :--- | :--- |
| `main.js` | Core app initialization and script load ordering |
| `state.js` | Reactive pub/sub state manager |
| `storage.js` | Namespaced `localStorage` persistence layer |
| `cloud-sync.js` | Local-to-cloud sync pipeline with Supabase PostgreSQL |
| `grid.js` | Interactive two-column grid rendering, readiness hints, and DOM node management |
| `exam.js` | Self-testing quiz engine, session hash validation, and AI feedback container |
| `analytics.js` | Test analytics dashboard, performance history, and language-aware AI review display |
| `qbank.js` | Pre-built CSV question bank importer with distractor deduplication |
| `js/i18n.js` / `js/locales/*.js` | Multi-language internationalization engine (EN, FR, VI) with fallback support |
| `speech-*.js` | Web Speech API integration, chunking, voice selection, and popups |
| `sw.js` | Service Worker offline asset precaching and network-first CSV routing |
| `supabase/functions/analyze-test/` | Deno Edge Function invoking Google Gemini API |
| `tests/*.spec.js` | Playwright automated E2E regression test suite |
| `.github/workflows/ci.yml` | GitHub Actions CI/CD gating pipeline |
