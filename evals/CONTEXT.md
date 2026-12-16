# evals/ — AI Evaluation Contract (Layer 2)

## Owns

`ai-feedback-eval-set.json` (the eval set), `run-evals.js` (the scorer/runner),
and `last-report.json` (latest run output).

## Rules

- **The set is draft.** It is built from the AI-created API Vocabulary deck and
  is not expert-reviewed. Every score from it is labeled "draft" everywhere it
  appears (governance page, resume, interviews) until a live run against an
  expert-reviewed set exists.
- **What the score means:** 65 checks score AI feedback *text* (expected terms
  included, confusing terms avoided, synonym-group scoring). It does not measure
  a human learner's quiz performance.
- **Mock ≠ live.** The mock run (63/65, 96.9%) proves the harness and scoring
  work with canned responses. The live run (53/65, 81.5%, 2026-12-09) is the
  real measured AI feedback score against the draft set.
- **Known scorer blind spot:** "avoids" checks flag correct contrast wording
  ("X, not Y"). Fix the scorer before treating a rerun as a quality change.
- **Running live:** from the repo root, with `EVAL_ENDPOINT` set to the real
  Supabase project URL and `EVAL_JWT` set in the same PowerShell window:
  `node evals/run-evals.js --live`. Placeholder endpoints fail with
  "fetch failed" — that is setup, not an AI result.
- **After a live run:** record the score and date, update
  `js/governance-stats.js` (with a cache bump), and note real misses (e.g.
  Idempotency, Pagination) separately from scorer artifacts.
- **Human review path:** saved feedback in `test_results.ai_feedback` is the
  raw material for an expert-reviewed set. Reviewed labels, not raw scores,
  are what upgrade the evidence grade.
