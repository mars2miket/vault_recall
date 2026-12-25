// Export Audit Package Edge Function.
// POST { record_type: 'test' | 'production' } with a signed-in auditor/admin
// JWT: returns a signed JSON package of minimized decision history.
// GET ?public-key=1: returns the public verification key (no auth,
// no user data) so auditors can verify packages offline.
// Secrets (Supabase Edge Function secrets only, never in repo/client):
//   AUDIT_SIGNING_PRIVATE_KEY_JWK  Ed25519 private key, JWK JSON
//   AUDIT_SIGNING_PUBLIC_KEY_JWK   matching public key, JWK JSON
//   AUDIT_SIGNING_KEY_ID           e.g. vault-recall-audit-2026-12
// SUPABASE_URL and SUPABASE_ANON_KEY are provided by the platform.
import { createClient } from 'jsr:@supabase/supabase-js@2';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status, headers: { ...CORS, 'content-type': 'application/json' },
  });
}
// Canonical JSON: sorted keys, no whitespace. Verifiers must use the
// same canonical form (documented in docs/audit-export.md).
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const obj = value as Record<string, unknown>;
  return '{' + Object.keys(obj).sort()
    .map((k) => JSON.stringify(k) + ':' + canonical(obj[k])).join(',') + '}';
}
const enc = new TextEncoder();
function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function b64url(buf: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function sha256(text: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  const keyId = Deno.env.get('AUDIT_SIGNING_KEY_ID') || 'vault-recall-audit';
  const publicJwkRaw = Deno.env.get('AUDIT_SIGNING_PUBLIC_KEY_JWK');
  if (req.method === 'GET') {
    if (!publicJwkRaw) return json({ error: 'Signing key not configured.' }, 503);
    return json({ key_id: keyId, algorithm: 'Ed25519',
      public_key_jwk: JSON.parse(publicJwkRaw) });
  }
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  const privateJwkRaw = Deno.env.get('AUDIT_SIGNING_PRIVATE_KEY_JWK');
  if (!privateJwkRaw || !publicJwkRaw) {
    return json({ error: 'Signing key not configured.' }, 503);
  }
  const auth = req.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) return json({ error: 'Sign in required.' }, 401);
  let recordType = 'test';
  try {
    const body = await req.json();
    if (body && body.record_type === 'production') recordType = 'production';
    else if (body && body.record_type && body.record_type !== 'test') {
      return json({ error: 'record_type must be test or production.' }, 400);
    }
  } catch { return json({ error: 'Invalid JSON body.' }, 400); }

  // User-scoped client: the scoped RPC enforces consent plus
  // auditor/admin server-side and logs the export.
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { authorization: auth } } });
  const { data: rows, error } = await supabase
    .rpc('export_decision_log_auditor', { p_record_type: recordType });
  if (error) return json({ error: error.message }, 403);

  // SHA-256 hash chain over canonical records, oldest first.
  let previous = 'GENESIS';
  const records = [];
  for (const row of rows as Record<string, unknown>[]) {
    const recordHash = await sha256(previous + '\n' + canonical(row));
    records.push({ ...row, previous_hash: previous, record_hash: recordHash });
    previous = recordHash;
  }
  const manifest = {
    format: 'vault-recall-audit-package',
    format_version: 1,
    record_type: recordType,
    exported_at: new Date().toISOString(),
    record_count: records.length,
    chain_head_hash: previous,
    policy_versions: { privacy_policy: '2026-12.4' },
    hash_algorithm: 'SHA-256',
    signature_algorithm: 'Ed25519',
    key_id: keyId,
  };
  const privateKey = await crypto.subtle.importKey(
    'jwk', JSON.parse(privateJwkRaw), { name: 'Ed25519' }, false, ['sign']);
  const signature = await crypto.subtle.sign(
    'Ed25519', privateKey, enc.encode(canonical(manifest)));
  return json({
    manifest,
    records,
    signature: b64url(signature),
    public_key_jwk: JSON.parse(publicJwkRaw),
  });
});
