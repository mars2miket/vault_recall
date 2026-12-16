# Vault Recall — Agent Rules (Layer 0: Identity)

Vault Recall is a local-first, zero-build progressive web app (vanilla JavaScript,
standard browser APIs, no framework, no build step) with optional Supabase/PostgreSQL
cloud sync and Gemini AI study feedback. Live: https://mars2miket.github.io/vault_recall
Public proof page: https://mars2miket.github.io/vault_recall/#/ai-governance

Owner: Mike Tran. He owns vision, scope, architecture/privacy tradeoffs, UAT, and
every go/no-go decision. AI tools are co-builders, not decision-makers.

## Hard rules for any AI working in this repo

1. **No code without Mike's explicit go-ahead for that task.** Default to advice:
   which files change and why. When Mike says stop, stop.
2. **Name the environment before claiming anything is done:** local (Live Server /
   Playwright), CI (GitHub Actions), or production (GitHub Pages live site).
   A local pass is not production; a CI green is not a live verification.
3. **Mike's local files win.** He updates his local repo first. Never overwrite a
   local file with an older prepared copy; when unsure which is newer, ask.
4. **Honesty limits — never claim these until built and verified:** RAG / vector
   search / pgvector, automated security scanning, a passing XSS test, SOC 2,
   SSO, SLA commitments, CI gating the Pages deploy (CI reports; it does not gate),
   speech/TTS reliability on mobile (still buggy, browser-limited).
5. **Eval scores stay labeled "draft"** until a live run against an expert-reviewed
   set. Only expert-reviewed results count as enterprise evidence.
6. **Privacy consent is server-enforced.** The current policy version must match in
   every place it appears (see supabase/CONTEXT.md). Guests never touch the AI
   endpoint and never leave the device.
7. **Every shipped change bumps the service-worker cache** in `sw.js`, and `sw.js`
   uploads last.
8. **RAG scope is per-deck / per-note opt-in only.** No all-notes/all-decks index.
   The master switch is permission only; opt-out deletes that item's chunks and
   stops its use immediately. RAG is designed, not built — do not build it without
   Mike's explicit go.
9. **Enterprise value first** in any summary, bullet, or page copy: risk reduced,
   compliance, trust, cost, adoption — then implementation detail as proof.
10. **Keep responses and docs brief and plain.** Mike prefers short, answer-first
    communication; expand only when asked.

## Where to go next

Read `CONTEXT.md` (Layer 1 routing) to find which folder owns your task, then read
that folder's `CONTEXT.md` before changing anything in it.
