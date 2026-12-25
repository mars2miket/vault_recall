# Export Audit Package

Admin-only download from Review > Admin actions > Decision log.
Test and Production records export separately; each export is itself
recorded in the decision log (`audit_exported`) and appears in the
package. Records are minimized: no actor, reviewer, or requester
ids, no comments, no question text, no evidence payloads, no AI scores.

## Package format (version 1)

- `manifest`: format, record type, export timestamp, record count,
  chain head hash, policy versions, algorithms, and key id.
- `records`: decision rows, oldest first. Each record carries
  `previous_hash` and `record_hash`, where
  `record_hash = SHA-256(previous_hash + "\n" + canonical_json(record_without_hashes))`
  and the first `previous_hash` is the string `GENESIS`.
- `signature`: Ed25519 signature (base64url) over the canonical JSON
  of `manifest`. Canonical JSON means sorted keys and no whitespace.
- `public_key_jwk`: the verification key. The same key is published
  on the public AI governance page and at
  `GET /functions/v1/export-audit-package?public-key=1`.

## Verifying a package

1. Recompute each record hash in order and confirm the chain ends at
   `manifest.chain_head_hash` with `manifest.record_count` records.
2. Verify the Ed25519 signature over the canonical manifest using
   the published public key for `manifest.key_id`.
3. Confirm the key matches the one on the public AI governance page,
   not only the copy inside the package.

## Key handling

The private key exists only as a Supabase Edge Function secret
(`AUDIT_SIGNING_PRIVATE_KEY_JWK`). To rotate: generate a new Ed25519
key pair, set the three `AUDIT_SIGNING_*` secrets with a new key id,
redeploy, and keep the retired public key published so older
packages still verify.


## Auditor verifier

Run the local verifier against a downloaded package:

```powershell
node scripts/verify-audit-package.mjs path\to\audit-package.json
```

It recomputes the hash chain and verifies the Ed25519 signature.
For stronger assurance, save the public key JSON from the AI
Governance page and pass it as the second argument so the verifier
also confirms the package key matches the published key.

## Deploy note

The public-key endpoint must stay reachable without sign-in, while
the export POST still requires an admin JWT and passes the SQL admin
check. Deploy with JWT verification off for this function, or set
`verify_jwt = false` for `export-audit-package` in
`supabase/config.toml`:

```powershell
npx supabase functions deploy export-audit-package --no-verify-jwt
```
