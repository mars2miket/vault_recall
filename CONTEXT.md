# Vault Recall — Routing (Layer 1)

Read `AGENTS.md` first. Then route by task:

| Task | Folder | Read first |
|---|---|---|
| App behavior, UI, consent gate, locales, speech | `js/`, `styles/`, `index.html` | `js/CONTEXT.md` |
| Tests, CI failures | `tests/`, `.github/workflows/` | `tests/CONTEXT.md` |
| AI eval scores, eval set, scorer | `evals/` | `evals/CONTEXT.md` |
| Edge Function, policy version, RLS, SQL | `supabase/`, `sql/` | `supabase/CONTEXT.md` |
| Release steps (build → test → deploy → verify) | `docs/workflow/` | `docs/workflow/CONTEXT.md` |
| Deck content (CSV banks) | `banks/` | `banks/CONTEXT.md` |

## Repo map

- `index.html`, `landing.html`, `sw.js`, `manifest.json` — app shell, service worker.
- `js/` — all app logic (zero-build ES modules loaded by `index.html`).
- `js/locales/` — `en.js`, `vi.js`, `fr.js`; every user-facing string lives here.
- `styles/` — `tokens.css`, `reset.css`, `layout.css`, `components.css`,
  `qbank.css`, `responsive.css`.
- `tests/` — Playwright specs; `playwright.config.js` (headless default),
  `playwright.config-visible.js` (headed debugging).
- `evals/` — AI feedback eval harness and reports.
- `supabase/functions/analyze-test/` — the only Edge Function (Gemini + consent gate).
- `sql/` — migrations Mike runs himself in Supabase.
- `banks/` — CSV deck sources. AI-built decks are unvalidated until expert review.
- `icons/` — PWA icons (192/512/maskable, favicons, apple touch icon).

## Not source of truth

`playwright-report/`, `test-results/`, `supabase/.temp/` are generated output.
Loose root files (`body.json`, `typescript.ts`, `manifest copy.json`, `*.txt`
notes, `Vault_Recall_Analytics.pbix`, `VR_UI.jpg`) are working artifacts, not
app code — do not treat them as current without checking with Mike.
