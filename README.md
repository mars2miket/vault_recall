# Vault Recall

A study app I built to learn Vietnamese — and to learn how to run AI safely.

**Live app:** https://mars2miket.github.io/vault_recall
**Public AI governance page:** https://mars2miket.github.io/vault_recall/#/ai-governance

I am not a software developer, and this is not a developer credential. I made the decisions — what to build, what not to build, how to protect user data, and how to test it. AI wrote much of the code under my direction. The app is live since August 2025, but it is not for sale.

## Privacy came first

- Guests need no account. Their decks and notes stay in their own browser, and guests never touch the AI.
- Cloud sync is invite-only. Each signed-in user can see only their own data — PostgreSQL row-level security enforces that in the database, not just on screen.
- Consent comes before AI. A signed-in user must accept the current privacy policy before cloud sync or AI turns on, and the server checks again before calling any model. The policy names all three AI providers and states that guest content is never sent to any of them.
- Interface in English, Vietnamese, and French. Zero-build progressive web app in vanilla JavaScript — no framework, no build step.

## Three AI providers, so none checks itself

1. **Gemini** gives feedback. When a learner misses a question, it explains why — not just right or wrong. Keys stay server-side in a Supabase Edge Function. Limit: 10 feedback calls per user per rolling 24 hours. Cost and speed are logged per provider.
2. **Groq** scores Gemini's feedback against the deck and the learner's wrong answers, so quality is measured, not trusted. It fails open if unavailable, and a human is always the final judge.
3. **Cloudflare Workers AI** (Llama 3.3 70B) audits both in the background. Learners never see it. It scores independently, tags likely root causes, and drafts fixes that wait for human approval. In the first live run, Groq and Cloudflare agreed on their own: 92 of 100, supported.

Before any AI sees a card, a deterministic safety screen checks it for personal data, prompt injection, and unsafe HTML. In live testing, a clean card passed at risk 0 and a seeded script card was blocked at risk 70, with no feedback generated. Simple rules enforce; AI only advises.

## Human review and public proof

- Decks can go through governed review: an assigned reviewer sees the exact version, attests to their qualification and what they checked, then approves a locked snapshot or rejects with reasons. Self-review is blocked in the app and the database.
- The public AI governance page shows six tiles — consent and data controls, input security, judge and shadow scores, evaluation results, automated tests, and usage by provider. Refresh loads totals only, never user content, with a global recompute cap of 10 per day.
- Learners get a quiz-progress graph: score per quiz, 20 at a time, filterable by deck.
- 69 Playwright tests, 1 skipped, run in GitHub Actions on every push — consent, governed review, mocked AI, rate limits, governance, and the progress graph.

## Known limits

- The AI evaluation set is still a draft: 53 of 65 live (81.5%) is a baseline, not a quality claim.
- Both deck reviewers today are my own test accounts. The process works; expert review does not exist yet.
- No in-app feedback channel yet, and voice playback still stutters in Chrome.
- No RAG or vector search, no unified audit log, and no automated security scanning in CI. Each is designed or backlogged, not built.
- Guest work can still be lost when signing in. The merge fix is next, not done.

## What is next

A content-security policy, the guest-work merge, one clean PII-safe audit log, and security tests in CI. The pattern stays the same: gate the input, grade the output, audit the grader, keep a human final. Controls first, capability second, claims only as strong as the evidence.
