# Exception register

When an admin overrides a closed decision, the override form now also
requires the risk accepted, an owner, and a review/expiry date. Saving
the override creates an exception record and logs
`exception_created` in the decision log.

Admin actions shows the register; expired exceptions surface first
with a warning count. Admins can close or renew (30 days) with a
reason; both are logged (`exception_closed`, `exception_renewed`).
Overdue open exceptions are marked expired and logged
(`exception_expired`) the next time the register is listed.
Auditors see the same register read-only in Audit.

## Privacy policy 2026-12.5

Discloses authorized auditor access and logging of auditor searches,
views, and exports. Client locales, `js/consent.js`,
`require_deck_review_consent()`, the export package, and the
notify-privacy-policy function move to 2026-12.5 together.
**Before pushing, bump the service-worker cache version in `sw.js`**
so installed clients pick up the new policy; sw.js is not in this
bundle.

## Privacy email

Admin-triggered from Admin actions. Sends once per policy version,
only to earth2mike2010@gmail.com (Resend unverified). Dedupe is the
`privacy_policy_notifications` primary key plus per-recipient
delivery rows; a completed version returns alreadyNotified and sends
nothing.
