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
- Approved, rejected, and sent back for changes
  (`changes_requested`). Send-back is distinct from rejection: it
  requires a reason category, comment, attestation, and any flagged
  questions, creates no approved snapshot, and lets the submitter
  edit and resubmit as a new linked request.
- Override (`human_override`): an admin who is not the
  submitter changes a final outcome to a
  different approved, rejected, or changes-requested outcome with a
  reason and attestation. The original rows stay untouched.
  Override to approved requires an active reviewer account and
  creates a new snapshot version; override away from approved
  revokes the current snapshot.
- Removed from queue (`removed_from_queue`): an admin closes a
  deck waiting for assignment with a required comment. The request
  and log evidence are retained; nothing is deleted.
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
- Public totals count each Production request's current approved
  or rejected outcome once, so an override does not double-count
  the original decision. Test/UAT records never count publicly.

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

1. Run `sql/decision-log.sql` in the Supabase SQL Editor if it has
   not already run.
2. Run `sql/decision-log-completion.sql` in the Supabase SQL Editor.
3. Run `sql/override-reviewer-allowed.sql` in the Supabase SQL
   Editor. It allows the original reviewer, when an admin, to
   override their own closed decision; the submitter stays blocked.
4. No Edge Function deploy is needed for this completion slice.
5. Copy the bundle files into the repo.
6. Run `npx playwright test tests/decision-log.spec.js --workers=1`,
   then the full suite with `--workers=6`.
7. Manual checks with test accounts: send a deck back for changes;
   remove a waiting deck from the assignment queue; override a
   closed decision as the original reviewer admin; confirm the
   submitter is still blocked; confirm each action appears
   in detail history and the Admin actions log with the inherited
   Test or Production record type; confirm public totals count the
   current Production outcome once.
