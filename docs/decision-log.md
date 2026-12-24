# Decision log and Test/Production records

Vault Recall records accountable human review actions in an
append-only decision log, so a deck's review history can be shown
as a trusted record of decisions instead of reconstructed from
status fields.

## What is recorded

One row per action in `public.decision_log`:

- Invite created and invite resent (admin, from the invite-reviewer
  Edge Function).
- Assigned (admin queue assignment, and the invite-and-assign path).
- Unassigned, declined, withdrawn (including auto-withdraw when the
  deck is deleted).
- Approved and rejected (the reviewer's final decision; rejection
  is the request-changes path — the submitter is told the deck
  "needs changes" — and is labeled accurately as rejected. There is
  no separate send-back or human-override workflow today.)
- One row per flagged question, with the question text and the
  reviewer's note. Flagged questions block approval in the client
  and on the server.
- The reviewer's decision comment as its own row.

Each row stores who acted (actor and role), what happened, when
(`created_at`, the response timestamp), why (comment and reason
code), evidence references (deck, request, invite, and snapshot
ids, content hash, question index and text), previous and new
status, subject area and qualification basis where relevant, and
the record type.

## Test and Production inheritance

- The admin chooses Test (UAT, the default) or Production in the
  Invite reviewer form. Production requires confirmation, a subject
  area, and a qualification basis. The Edge Function and the submit
  RPC both re-check this server-side; the client toggle is never
  trusted alone.
- The choice is stamped on the invite, inherited by the assignment
  and the review request, and inherited again by the final
  decision, flags, and comments. Reviewers get no toggle and cannot
  change it. A resend keeps the original invite's type. Assigning
  from the queue inherits the reviewer's latest invite type.
- Everything that existed before this feature — invites, requests,
  decisions — is backfilled as Test. Nothing historical counts as
  Production.
- Public totals count Production approvals and rejections only.
  Test/UAT records never count publicly.

## Who sees what

- Review detail shows the decision history for that deck. Admins
  see every row; a signed-in user sees history only for a request
  they are part of (their own request, their assignment, or an
  action they took). Nobody sees another user's deck history.
- Admin actions shows the full decision log to admins only.
  Non-admins see an admin-only note and the full log is never
  fetched for them.
- The public AI governance page shows aggregate Production totals
  only: total, approved, rejected. No deck names, people, comments,
  or flags.

## Immutability and its limits

Decision-log rows are append-only through the application:

- Row-level security is on with no policies, and all table
  privileges are revoked from `anon` and `authenticated`. Direct
  table access is denied to browser roles.
- A trigger raises on any update or delete.
- Rows are written only inside security-definer RPCs in the same
  transaction as the action itself, and by the invite-reviewer
  Edge Function through the service role.
- The UI has no edit or delete controls for log rows.
- A request's record type can change only on the assignment
  transition, where it inherits the invite type. Closed records
  cannot be reclassified.

This is an app and database control, not a legal immutability
guarantee. A database owner or service-role holder can bypass it.
The one deliberate exception is delete-my-data: a user's own
decision rows are erased in the same transaction as the rest of
their data, with the append-only trigger disabled only inside that
transaction, matching the existing audit and snapshot handling.

## Install order

1. Run `sql/decision-log.sql` in the Supabase SQL Editor.
2. Deploy the Edge Function:
   `npx supabase functions deploy invite-reviewer --project-ref zzwyjyshhdvlrrqthdyp`
3. Copy the bundle files into the repo.
4. Run `npx playwright test tests/decision-log.spec.js --workers=1`,
   then the full suite with `--workers=6`.
5. Manual checks: invite as Test and confirm the decision stays out
   of public totals; invite as Production and confirm subject area,
   qualification basis, and confirmation are required; approve and
   reject with a flagged question; check detail history, the Admin
   actions log, and the governance totals line.
