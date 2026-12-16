# supabase/ — Backend Contract (Layer 2)

## Owns

`functions/analyze-test/index.ts` (the only Edge Function), `sql/` migrations,
and the database rules the client depends on.

## Rules

- **The Edge Function is the AI gatekeeper.** After login verification it checks
  `public.user_consents` for the current `POLICY_VERSION` and returns
  `consent_required` (403) before any Gemini call. Server enforcement is
  required; client-only checks are not acceptable.
- **Policy version changes touch five places:** this function's
  `POLICY_VERSION`, `js/consent.js`, `js/governance-stats.js`, the locale
  version strings, and `tests/consent.spec.js`. Deploy the function with the
  new version or agreeing users stay blocked from AI.
- **Current version:** `2026-12.1` (deployed 2026-12-11). It discloses that AI
  feedback text and language are saved in Supabase with the test result.
- **Data rules:** `user_consents` is own-row RLS (select/insert/update own row
  only). Guests never reach the AI endpoint. Signed-in AI feedback is saved to
  `test_results.ai_feedback` / `ai_feedback_lang` when consent is current;
  `ai_usage_logs` records call metadata (endpoint, timestamp; tokens/latency
  may be null).
- **Secrets stay server-side.** The Gemini key lives in Edge Function secrets.
  Never put a service-role key in browser code, files, or chat.
- **Migrations:** Mike runs SQL himself in Supabase. Prepare the SQL, state
  exactly what it changes, and verify with a read query afterward. RAG-related
  tables (`user_ai_preferences`, chunk tables) are designed, not deployed —
  do not run or claim them without Mike's go.
- **AI limits:** rolling 24-hour limit of 10 requests/day per user, enforced
  server-side; provider outages degrade gracefully (quiz still works, feedback
  unavailable).

## Verify

After a function deploy: sign in, confirm the consent prompt matches the new
version, agree, and confirm AI feedback works. "Not Now" must keep AI blocked
with no `ai_usage_logs` row.
