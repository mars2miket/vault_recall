# Auditor Access

Audit is a separate top-level view between AI Governance and Review.
It is visible only to signed-in auditors and admins. Review remains
where decisions happen; Audit is where independent inspection happens.

## Role

An admin grants or revokes auditor access in Review, then Admin
actions, then Auditor access. The person must already have an account.
Grant and revoke events are recorded in the decision log.

Auditors are read-only. They can search and filter decision records,
open evidence, see related history and overrides, and download the
signed audit package. Approve, Reject, Override, and Invite controls
are disabled, and the server RPCs do not provide those actions.

## Server enforcement

Run `sql/auditor-access.sql` after the decision-log and audit-export
SQL. It adds:

- `audit_access` role table with RLS on and no direct table access
- scoped search, evidence-view, and export RPCs
- consent plus auditor/admin checks inside every RPC
- `audit_search`, `audit_viewed`, and `audit_exported` log rows
- admin-only grant/revoke RPC

Auditors do not receive broad admin RPC access.

## Evidence honesty

The detail view shows AI recommendation evidence only when it is
stored in the decision record evidence. If it is not stored, the UI
says “Not stored” rather than inventing a recommendation.

Content hashes are shown when present. Record hashes and the hash
chain are created in the signed export package; verify them with
`scripts/verify-audit-package.mjs`. Verification proves the exported
file was not changed after signing. It does not by itself prove the
database was never changed before export; an external audit anchor
remains backlogged.

## Deploy note

Redeploy the export Edge Function after installing this bundle so
auditor exports use the scoped auditor RPC:

```powershell
npx supabase functions deploy export-audit-package --no-verify-jwt
```
