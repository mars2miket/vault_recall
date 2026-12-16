# docs/workflow — Release Stages (Layer 2)

Vault Recall releases run in four sequential stages with a human check (Mike)
between each. One stage's output is the next stage's input.

## 01 — Build

- Inputs: Mike's go-ahead for the specific task; the relevant folder CONTEXT.md.
- Process: prepare changed files as copies; syntax-check (`node --check`);
  list exactly which files change and where each one goes in the repo.
- Outputs: a named install set (file → repo path), exclusions stated (e.g.
  paused RAG files stay out).
- Gate: Mike reviews the install set before anything is copied.

## 02 — Test

- Inputs: the install set, copied into Mike's local repo.
- Process: targeted specs first, then the full suite
  (`chromium-desktop` + `mobile-safari`). Diagnose failures by project and
  environment before changing code; test bugs and app bugs are different fixes.
- Outputs: pass/fail per project, with error evidence for failures.
- Gate: full local suite green (live-eval skip expected).

## 03 — Deploy

- Inputs: green local suite.
- Process: deploy server pieces first when they changed (Edge Function policy
  version), then upload changed files only — never a blind full re-upload —
  with `sw.js` last (cache bumped). Watch the GitHub Actions run the upload
  triggers.
- Outputs: CI green on the upload commit; Pages deploy complete.
- Gate: CI green confirmed by Mike on GitHub.

## 04 — Verify

- Inputs: green CI + Pages deploy.
- Process: live spot-checks — governance page renders signed-out with current
  stats, consent re-prompt on version change, AI feedback after Agree, and the
  specific behavior the change touched (paste, menus, language switch).
  Pages may lag a few minutes after CI; lag is not failure.
- Outputs: pass/fail per check, environment named (production).
- Gate: Mike confirms; then governance stats (test count, last-green date) may
  be refreshed in a final small upload.

## Standing notes

- Claimed-done means verified in the named environment. Local ≠ CI ≠ production.
- If a stage fails, fix within that stage; do not skip ahead.
- Record outcomes (scores, dates, versions) in the owning folder's files, not
  only in chat.
