# banks/ — Deck Content Contract (Layer 2)

## Owns

CSV deck sources (`AI.csv`, `API_Vocab.csv`, `Business_Disciplines.csv`,
`Cybersecurity.csv`, `Electric_Utility.csv`, `PMP_2021.csv`, `Prosci.csv`).

## Rules

- **Provenance matters.** AI-built deck content is unvalidated. Unreviewed decks
  stay draft/test-only; only expert-reviewed decks count as enterprise evidence
  or feed eval claims.
- **Lifecycle (planned governance):** each deck gets one primary category from a
  short controlled list, plus tags; a status (draft / test-only /
  expert-reviewed / archived); and a source type (manual, note-built, AI-built,
  imported, test). Category cleanup happens by proposed mapping with Mike's
  approval — never silent auto-categorization.
- **Format:** two columns only (front/back) unless Mike asks otherwise.
- **Eval link:** `API_Vocab.csv` is the source deck for the draft eval set (see
  evals/CONTEXT.md). Changing it changes what the eval measures — note the
  change and rerun before quoting scores.
