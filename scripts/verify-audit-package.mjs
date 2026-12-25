#!/usr/bin/env node
// Verify a Vault Recall Export Audit Package the way an auditor would.
// Usage: node scripts/verify-audit-package.mjs <package.json> [public-key.json]
import { readFile } from 'node:fs/promises';
import { createHash, webcrypto } from 'node:crypto';

const [packagePath, publicKeyPath] = process.argv.slice(2);
if (!packagePath) {
  console.error('Usage: node scripts/verify-audit-package.mjs <package.json> [public-key.json]');
  process.exit(2);
}

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort()
    .map((k) => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
}
function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}
function fail(message) {
  console.error('FAIL:', message);
  process.exit(1);
}

const pkg = JSON.parse(await readFile(packagePath, 'utf8'));
const manifest = pkg.manifest || {};
const records = pkg.records || [];
if (manifest.record_count !== records.length) fail('record_count does not match records length');

let previous = 'GENESIS';
for (const [index, record] of records.entries()) {
  if (record.previous_hash !== previous) fail(`record ${index + 1} previous_hash mismatch`);
  const { previous_hash, record_hash, ...unsigned } = record;
  const expected = sha256(previous + '\n' + canonical(unsigned));
  if (record_hash !== expected) fail(`record ${index + 1} hash mismatch`);
  previous = record_hash;
}
if (manifest.chain_head_hash !== previous) fail('chain_head_hash mismatch');

let publicKeyJwk = pkg.public_key_jwk;
if (publicKeyPath) {
  const published = JSON.parse(await readFile(publicKeyPath, 'utf8'));
  publicKeyJwk = published.public_key_jwk || published;
  if (canonical(publicKeyJwk) !== canonical(pkg.public_key_jwk)) {
    fail('package public key does not match published public key');
  }
}
const key = await webcrypto.subtle.importKey(
  'jwk', publicKeyJwk, { name: 'Ed25519' }, false, ['verify']);
const signature = Buffer.from(pkg.signature, 'base64url');
const valid = await webcrypto.subtle.verify(
  'Ed25519', key, signature, new TextEncoder().encode(canonical(manifest)));
if (!valid) fail('signature verification failed');

console.log(`PASS: ${records.length} records, hash chain and Ed25519 signature verified for key ${manifest.key_id}.`);
