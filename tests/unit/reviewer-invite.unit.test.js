// Unit tests for the reviewer-invite slice logic.
// Run with: node --test "tests/unit/*.unit.test.js"
// No browser, no network, no extra dependencies (Node's built-in runner).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const deckReview = require('../../js/deck-review.js');
const { parseHash } = require('../../js/auth-recovery.js');

test('isValidEmail accepts normal addresses', () => {
  assert.equal(deckReview.isValidEmail('expert@example.com'), true);
  assert.equal(deckReview.isValidEmail('  Jane.Smith+review@university.edu '), true);
});

test('isValidEmail rejects malformed addresses', () => {
  for (const bad of ['', 'not-an-email', 'a@b', 'a b@example.com', '@example.com', 'a@.com', null, undefined]) {
    assert.equal(deckReview.isValidEmail(bad), false, String(bad));
  }
});

test('parseHash reads invite tokens from the URL hash', () => {
  const params = parseHash('#access_token=abc123&refresh_token=def456&type=invite');
  assert.equal(params.access_token, 'abc123');
  assert.equal(params.refresh_token, 'def456');
  assert.equal(params.type, 'invite');
});

test('parseHash reads recovery type and decodes error text', () => {
  const params = parseHash('#error=access_denied&error_description=Link+expired%2C+try+again&type=recovery');
  assert.equal(params.type, 'recovery');
  assert.equal(params.error_description, 'Link expired, try again');
});

test('parseHash handles empty and missing hashes', () => {
  assert.deepEqual(parseHash(''), {});
  assert.deepEqual(parseHash('#'), {});
  assert.deepEqual(parseHash(null), {});
});

test('normalizeCards accepts front/back and a/b shapes, drops blank rows', () => {
  assert.deepEqual(
    deckReview.normalizeCards([
      { front: ' Q1 ', back: ' A1 ' },
      { a: 'Q2', b: 'A2' },
      { front: '', back: '' },
    ]),
    [{ front: 'Q1', back: 'A1' }, { front: 'Q2', back: 'A2' }],
  );
});

test('normalizeCards rejects half-complete cards', () => {
  assert.throws(
    () => deckReview.normalizeCards([{ front: 'Q only', back: '' }]),
    /needs both a front and a back/,
  );
  assert.throws(() => deckReview.normalizeCards([]), /at least one complete card/);
});

test('canonicalDeckPayload is stable regardless of key order', () => {
  const a = deckReview.canonicalDeckPayload('Deck', [{ front: 'Q', back: 'A' }]);
  const b = deckReview.canonicalDeckPayload('Deck', [{ back: 'A', front: 'Q' }]);
  assert.deepEqual(a, b);
  assert.equal(a.review_standard_version, deckReview.REVIEW_STANDARD_VERSION);
});
