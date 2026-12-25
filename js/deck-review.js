// Vault Recall — Governed deck review data layer.
//
// This file intentionally contains no screen markup. It is the browser-side
// contract for the governed review workflow: consent checks, canonical deck
// hashing, review submission, reviewer decisions, immutable-snapshot reads,
// revocation, and in-app notifications.
//
// Security boundary: this client code is not the enforcement point. Supabase
// Row-Level Security and the RPC functions named below must verify ownership,
// current consent, reviewer assignment, qualification, and status transitions
// again on the server. Approval must create the snapshot, decision/attestation
// record, audit event, and notifications atomically in the database.

(function () {
  'use strict';

  var REVIEW_STANDARD_VERSION = '2026-12.1';
  var ATTESTATION_TEXT =
    'I attest that I am qualified to review this subject area, I reviewed ' +
    'the exact submitted version identified by its content hash, and my ' +
    'decision is based on accuracy, source clarity, completeness, and ' +
    'suitability for AI use.';

  var AI_PANEL_DISCLOSURE = '';

  var REJECTION_REASONS = [
    'inaccurate_content',
    'junk_or_duplicate_data',
    'unclear_source',
    'privacy_or_sensitive_content',
    'incomplete',
    'not_ready',
  ];

  function client() {
    return (typeof window !== 'undefined' && window.supabaseClient) || null;
  }

  function policyVersion() {
    return (
      (typeof window !== 'undefined' && window.PRIVACY_POLICY_VERSION) ||
      '2026-12.5'
    );
  }

  function requireClient() {
    var c = client();
    if (!c) throw new Error('Deck review is unavailable: Supabase client missing.');
    return c;
  }

  function cleanText(value) {
    return String(value == null ? '' : value).trim();
  }

  function isValidEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanText(value).toLowerCase());
  }

  var SAFE_FIELD = /^[\p{L}\p{N}][\p{L}\p{N} .,'&()\/-]{0,499}$/u;
  function validateReviewField(value, label) {
    var text = requireText(value, label);
    if (!SAFE_FIELD.test(text) || /<|>/.test(text)) {
      throw new Error(label + ' contains illegal characters. Use letters, numbers, spaces, and basic punctuation only.');
    }
    return text;
  }
  function requireText(value, label) {
    var text = cleanText(value);
    if (!text) throw new Error(label + ' is required.');
    return text;
  }

  function normalizeCard(card, index) {
    if (!card || typeof card !== 'object') {
      throw new Error('Card ' + (index + 1) + ' is invalid.');
    }

    // Accept the app's stored row shape ({ a, b }) and the clearer review
    // shape ({ front, back }). The submitted snapshot always stores front/back.
    var front = cleanText(card.front != null ? card.front : card.a);
    var back = cleanText(card.back != null ? card.back : card.b);

    if (!front && !back) return null;
    if (!front || !back) {
      throw new Error('Card ' + (index + 1) + ' needs both a front and a back.');
    }
    return { front: front, back: back };
  }

  function normalizeCards(cards) {
    if (!Array.isArray(cards)) throw new Error('Deck cards must be an array.');
    var normalized = [];
    cards.forEach(function (card, index) {
      var next = normalizeCard(card, index);
      if (next) normalized.push(next);
    });
    if (!normalized.length) throw new Error('A deck needs at least one complete card for review.');
    return normalized;
  }

  function canonicalize(value) {
    if (Array.isArray(value)) return value.map(canonicalize);
    if (value && typeof value === 'object') {
      var out = {};
      Object.keys(value).sort().forEach(function (key) {
        out[key] = canonicalize(value[key]);
      });
      return out;
    }
    return value;
  }

  function canonicalDeckPayload(deckName, cards) {
    return canonicalize({
      cards: normalizeCards(cards),
      deck_name: requireText(deckName, 'Deck name'),
      review_standard_version: REVIEW_STANDARD_VERSION,
    });
  }

  async function sha256Hex(text) {
    var cryptoObj = typeof window !== 'undefined' ? window.crypto : null;
    if (!cryptoObj || !cryptoObj.subtle || typeof TextEncoder === 'undefined') {
      throw new Error('Secure hashing is unavailable in this browser context.');
    }
    var bytes = new TextEncoder().encode(text);
    var digest = await cryptoObj.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map(function (byte) { return byte.toString(16).padStart(2, '0'); })
      .join('');
  }

  async function hashDeck(deckName, cards) {
    var payload = canonicalDeckPayload(deckName, cards);
    return {
      payload: payload,
      contentHash: await sha256Hex(JSON.stringify(payload)),
    };
  }

  async function currentUser() {
    var c = requireClient();
    if (c.auth && typeof c.auth.getUser === 'function') {
      var userRes = await c.auth.getUser();
      if (userRes.error) throw userRes.error;
      if (userRes.data && userRes.data.user) return userRes.data.user;
    }
    if (typeof window !== 'undefined' && window.cloudSync && typeof window.cloudSync.getUser === 'function') {
      return window.cloudSync.getUser();
    }
    return null;
  }

  async function requireConsentedUser() {
    var user = await currentUser();
    if (!user) throw new Error('Sign in to use deck review.');
    if (typeof window !== 'undefined' && window.cloudSync &&
        typeof window.cloudSync.hasValidProfileName === 'function' &&
        !window.cloudSync.hasValidProfileName()) {
      throw new Error('Add your first and last name to finish setting up your account before using review.');
    }

    var c = requireClient();
    var res = await c
      .from('user_consents')
      .select('policy_version')
      .eq('user_id', user.id)
      .maybeSingle();
    if (res.error) throw res.error;
    if (!res.data || res.data.policy_version !== policyVersion()) {
      throw new Error('Accept the current Privacy Policy to use deck review.');
    }
    return user;
  }

  async function callRpc(name, args) {
    var c = requireClient();
    var res = await c.rpc(name, args || {});
    if (res.error) throw res.error;
    return res.data;
  }

  // Reviewer choices are admin-only (enforced in SQL): submitters never
  // see the reviewer directory. Only the assignment queue calls this.
  async function listAssignableReviewers(subjectScope) {
    var user = await requireConsentedUser();
    var reviewers = await callRpc('list_assignable_deck_reviewers', {
      p_subject_scope: cleanText(subjectScope) || null,
    });
    return (reviewers || []).filter(function (reviewer) {
      return reviewer && reviewer.user_id !== user.id;
    });
  }

  async function requestAiPanelReview(deckId, deckTitle, cards) {
    var c = requireClient();
    var sessionRes = await c.auth.getSession();
    var token = sessionRes && sessionRes.data && sessionRes.data.session &&
      sessionRes.data.session.access_token;
    if (!token) throw new Error('Sign in required for AI review.');
    var base = c.supabaseUrl || window.SUPABASE_URL;
    if (!base) throw new Error('AI review is unavailable: Supabase URL missing.');
    var res = await fetch(base.replace(/\/$/, '') + '/functions/v1/review-deck', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({
        deck_id: deckId || null,
        deck_title: deckTitle,
        cards: cards.map(function (card) { return { q: card.front, a: card.back }; }),
      }),
    });
    var data = await res.json().catch(function () { return null; });
    if (!res.ok) {
      throw new Error((data && (data.error || data.reason)) || 'AI review request failed.');
    }
    return data; // { status: 'received', review_id } — never reviewer identity
  }

  // onPhase (optional) reports real client-known phases for the submit
  // wait state: 'checking' (consent, name gate, hashing), 'preparing'
  // (submission and panel request in flight), 'almost' (server has
  // answered; caller is finishing up). It never reports completion.
  async function submitDeckForReview(input, onPhase) {
    input = input || {};
    var phase = typeof onPhase === 'function' ? onPhase : function () {};
    phase('checking');
    var user = await requireConsentedUser();

    var deckId = requireText(input.deckId, 'Deck ID');
    // No reviewerId = pending_assignment; an admin assigns later.
    var reviewerId = cleanText(input.reviewerId) || null;
    if (reviewerId && reviewerId === user.id) {
      throw new Error('You cannot review your own deck.');
    }
    var hashed = await hashDeck(input.deckName, input.cards);

    phase('preparing');
    // Record type inherits from the admin invite. Production is
    // re-validated server-side (admin plus a production invite with
    // subject area and qualification basis); default is test.
    var recordType = cleanText(input.recordType).toLowerCase() || 'test';
    if (recordType !== 'test' && recordType !== 'production') {
      throw new Error('Record type must be test or production.');
    }
    var result = await callRpc('submit_deck_review', {
      p_deck_id: deckId,
      p_reviewer_id: reviewerId,
      p_deck_name: hashed.payload.deck_name,
      p_cards: hashed.payload.cards,
      p_content_hash: hashed.contentHash,
      p_review_standard_version: REVIEW_STANDARD_VERSION,
      p_previous_request_id: cleanText(input.previousRequestId) || null,
      p_record_type: recordType,
    });

    // One-button flow: the AI panel runs right after human-review
    // submission. An AI-panel failure does not undo the human submission;
    // it is reported back so the UI can say so honestly.
    var aiPanel = null;
    try {
      aiPanel = await requestAiPanelReview(deckId, hashed.payload.deck_name, hashed.payload.cards);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('ai-deck-review-submitted'));
      }
    } catch (e) {
      aiPanel = { status: 'unavailable', error: e.message || String(e) };
    }
    phase('almost');
    if (result && typeof result === 'object' && !Array.isArray(result)) {
      result.aiPanel = aiPanel;
      return result;
    }
    return { request: result, aiPanel: aiPanel };
  }


  async function isReviewerInviteAdmin() {
    await requireConsentedUser();
    var result = await callRpc('is_reviewer_invite_admin', {});
    return result === true;
  }

  // Admin-only (enforced again in the Edge Function): creates or finds the
  // reviewer account, records their qualification, and emails them a
  // set-password link through Resend. Returns { reviewer_id, status }.
  // The caller then submits the deck through submitDeckForReview so all
  // existing consent, ownership, and self-review checks still run.
  async function inviteReviewer(input) {
    input = input || {};
    await requireConsentedUser();
    var email = requireText(input.email, 'Reviewer email').toLowerCase();
    if (!isValidEmail(email)) {
      throw new Error('Enter a valid reviewer email.');
    }
    // Test is the default. Production needs an explicit subject
    // area (never the testing default) and a qualification basis;
    // the Edge Function checks both again server-side.
    var recordType = cleanText(input.recordType).toLowerCase() || 'test';
    if (recordType !== 'test' && recordType !== 'production') {
      throw new Error('Record type must be test or production.');
    }
    var subjectScope = cleanText(input.subjectScope);
    if (recordType === 'production' &&
        (!subjectScope || subjectScope.toLowerCase() === 'testing')) {
      throw new Error('Production invites need a subject area.');
    }
    var c = requireClient();
    var sessionRes = await c.auth.getSession();
    var token = sessionRes && sessionRes.data && sessionRes.data.session &&
      sessionRes.data.session.access_token;
    if (!token) throw new Error('Sign in required to invite a reviewer.');
    var base = c.supabaseUrl || window.SUPABASE_URL;
    if (!base) throw new Error('Invite is unavailable: Supabase URL missing.');
    var res = await fetch(base.replace(/\/$/, '') + '/functions/v1/invite-reviewer', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({
        email: email,
        subject_scope: validateReviewField(subjectScope || 'testing', 'Subject scope'),
        qualification_basis: validateReviewField(input.qualificationBasis, 'Qualification basis'),
        deck_name: cleanText(input.deckName) || null,
        record_type: recordType,
        redirect_to: window.location.origin + window.location.pathname,
      }),
    });
    var data = await res.json().catch(function () { return null; });
    if (!res.ok) {
      throw new Error((data && (data.error || data.reason)) || 'Invite request failed.');
    }
    return data;
  }

  async function notifyReviewAdmin(requestId) {
    await requireConsentedUser();
    var c = requireClient();
    var sessionRes = await c.auth.getSession();
    var token = sessionRes && sessionRes.data && sessionRes.data.session &&
      sessionRes.data.session.access_token;
    if (!token) throw new Error('Sign in required.');
    var base = c.supabaseUrl || window.SUPABASE_URL;
    if (!base) throw new Error('Notification is unavailable: Supabase URL missing.');
    var res = await fetch(base.replace(/\/$/, '') + '/functions/v1/notify-review-admin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({ request_id: requireText(requestId, 'Review request ID') }),
    });
    var data = await res.json().catch(function () { return null; });
    if (!res.ok) throw new Error((data && (data.error || data.reason)) || 'Admin notification failed.');
    return data;
  }

  async function listUnassignedReviewRequests() {
    await requireConsentedUser();
    return callRpc('list_unassigned_deck_reviews', {});
  }

  async function assignReviewer(requestId, reviewerId) {
    await requireConsentedUser();
    return callRpc('assign_deck_review', {
      p_request_id: requireText(requestId, 'Review request ID'),
      p_reviewer_id: requireText(reviewerId, 'Reviewer'),
    });
  }

  // Admin-only (enforced in SQL): assigned pending reviews, for the
  // Assignment queue unassign controls. Reviewers never see this list.
  async function listAssignedReviewsAdmin() {
    await requireConsentedUser();
    return callRpc('list_assigned_deck_reviews_admin', {});
  }

  async function listReviewerInvites() {
    await requireConsentedUser();
    return callRpc('list_reviewer_invites', {});
  }

  async function countAssignedPendingReviews() {
    await requireConsentedUser();
    var rows = await callRpc('list_assigned_deck_review_requests', {});
    return (rows || []).filter(function (r) { return r && r.status === 'pending_review'; }).length;
  }
  async function listMyReviewRequests() {
    await requireConsentedUser();
    return callRpc('list_my_deck_review_requests', {});
  }

  async function listAssignedReviewRequests() {
    await requireConsentedUser();
    return callRpc('list_assigned_deck_review_requests', {});
  }

  async function getReviewRequest(requestId) {
    await requireConsentedUser();
    return callRpc('get_deck_review_request', {
      p_request_id: requireText(requestId, 'Review request ID'),
    });
  }

  async function decideReview(input) {
    input = input || {};
    await requireConsentedUser();

    var decision = cleanText(input.decision).toLowerCase();
    if (decision !== 'approved' && decision !== 'rejected' && decision !== 'changes_requested') {
      throw new Error('Decision must be approved, rejected, or changes requested.');
    }
    if (input.attestationAccepted !== true) {
      throw new Error('Reviewer attestation is required.');
    }

    var reasonCode = cleanText(input.reasonCode) || null;
    var reason = requireText(input.reason, 'Decision reason');
    if (/<\s*\/?\s*script/i.test(reason)) {
      throw new Error('Decision reason contains illegal characters. Use letters, numbers, spaces, and basic punctuation only.');
    }
    if (decision === 'rejected' || decision === 'changes_requested') {
      if (!reasonCode || REJECTION_REASONS.indexOf(reasonCode) === -1) {
        throw new Error('Choose a valid reason.');
      }
    } else {
      reasonCode = null;
    }

    // Structured per-question flags: each becomes its own immutable
    // decision-log row server-side. Flagged questions block approval.
    var flags = Array.isArray(input.flags) ? input.flags.map(function (f) {
      return {
        index: Number.isInteger(f && f.index) ? f.index : null,
        front: cleanText(f && f.front),
        note: validateReviewField(f && f.note, 'Flagged-question note'),
      };
    }) : [];
    if (decision === 'approved' && flags.length) {
      throw new Error('Resolve flagged questions before approving. You can still reject or send back for changes.');
    }
    return callRpc('decide_deck_review', {
      p_request_id: requireText(input.requestId, 'Review request ID'),
      p_decision: decision,
      p_reason_code: reasonCode,
      p_reason: reason,
      p_attestation_text: ATTESTATION_TEXT,
      p_review_standard_version: REVIEW_STANDARD_VERSION,
      p_flags: flags,
    });
  }

  // Admin override: server enforces admin, non-submitter, final
  // status, reason, attestation, snapshot handling, and logging.
  // The original reviewer may override their own decision.
  async function overrideReview(input) {
    input = input || {};
    await requireConsentedUser();
    var decision = cleanText(input.decision).toLowerCase();
    if (decision !== 'approved' && decision !== 'rejected' &&
        decision !== 'changes_requested') {
      throw new Error('Override decision must be approved, rejected, or changes requested.');
    }
    if (input.attestationAccepted !== true) {
      throw new Error('Override attestation is required.');
    }
    var reasonCode = cleanText(input.reasonCode) || null;
    if (decision !== 'approved' &&
        (!reasonCode || REJECTION_REASONS.indexOf(reasonCode) === -1)) {
      throw new Error('Choose a valid reason.');
    }
    return callRpc('override_deck_review', {
      p_request_id: requireText(input.requestId, 'Review request ID'),
      p_decision: decision,
      p_reason_code: decision === 'approved' ? null : reasonCode,
      p_reason: requireText(input.reason, 'Override reason'),
      p_attestation_text: ATTESTATION_TEXT,
    });
  }

  async function listClosedReviewsAdmin() {
    await requireConsentedUser();
    return callRpc('list_closed_deck_reviews_admin', {});
  }

  // Admin removes a deck waiting for assignment. The server closes
  // the request and writes the decision-log row; nothing is deleted.
  async function removeReviewFromQueue(requestId, comment) {
    await requireConsentedUser();
    return callRpc('remove_deck_review_from_queue', {
      p_request_id: requireText(requestId, 'Review request ID'),
      p_comment: validateReviewField(comment, 'Remove from queue comment'),
    });
  }

  // Reviewer declines an assignment (distinct from rejecting the deck):
  // the request returns to pending_assignment with the comment recorded.
  async function declineReview(requestId, comment) {
    await requireConsentedUser();
    return callRpc('decline_deck_review', {
      p_request_id: requireText(requestId, 'Review request ID'),
      p_comment: validateReviewField(comment, 'Decline comment'),
    });
  }

  // Submitter withdraws their own pending request (terminal).
  async function withdrawReview(requestId, comment) {
    await requireConsentedUser();
    return callRpc('withdraw_deck_review', {
      p_request_id: requireText(requestId, 'Review request ID'),
      p_comment: validateReviewField(comment, 'Withdraw comment'),
    });
  }

  // Admin unassigns a reviewer; the deck returns to the queue.
  async function unassignReview(requestId, comment) {
    await requireConsentedUser();
    return callRpc('unassign_deck_review', {
      p_request_id: requireText(requestId, 'Review request ID'),
      p_comment: validateReviewField(comment, 'Unassign comment'),
    });
  }

  async function revokeApprovedSnapshot(input) {
    input = input || {};
    await requireConsentedUser();
    return callRpc('revoke_deck_snapshot', {
      p_snapshot_id: requireText(input.snapshotId, 'Snapshot ID'),
      p_reason: requireText(input.reason, 'Revocation reason'),
    });
  }

  async function getApprovedSnapshot(deckId) {
    await requireConsentedUser();
    return callRpc('get_approved_deck_snapshot', {
      p_deck_id: requireText(deckId, 'Deck ID'),
    });
  }

  // Decision history for one request. The server returns rows only
  // to an admin or to someone part of that request.
  async function listDecisionLogForRequest(requestId) {
    await requireConsentedUser();
    return callRpc('list_decision_log_for_request', {
      p_request_id: requireText(requestId, 'Review request ID'),
    });
  }

  // Full decision log, admin-only server-side.
  async function listDecisionLogAdmin(limit) {
    await requireConsentedUser();
    return callRpc('list_decision_log_admin', {
      p_limit: Number.isInteger(limit) ? limit : 100,
    });
  }

  // Signed audit export. The Edge Function verifies admin rights
  // server-side (RPC), builds the hash chain, and signs it with a
  // private key that never leaves Supabase secrets.
  async function exportAuditPackage(recordType) {
    var c = requireClient();
    await requireConsentedUser();
    var sessionRes = await c.auth.getSession();
    var token = sessionRes && sessionRes.data && sessionRes.data.session &&
      sessionRes.data.session.access_token;
    if (!token) throw new Error('Sign in required for audit export.');
    var base = c.supabaseUrl || window.SUPABASE_URL;
    if (!base) throw new Error('Audit export is unavailable: Supabase URL missing.');
    var res = await fetch(base.replace(/\/$/, '') + '/functions/v1/export-audit-package', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({ record_type: recordType === 'production' ? 'production' : 'test' }),
    });
    var data = await res.json().catch(function () { return null; });
    if (!res.ok) throw new Error((data && data.error) || 'Audit export failed.');
    return data;
  }

  // Public aggregate totals, Production approvals/rejections only.
  // No consent or sign-in needed; the RPC returns counts only.
  async function getPublicDecisionTotals() {
    return callRpc('get_public_decision_totals', {});
  }

  async function getAuditAccess() {
    return callRpc('get_my_audit_access', {});
  }
  async function listAuditRecords(filters) {
    filters = filters || {};
    await requireConsentedUser();
    return callRpc('list_audit_decision_records', {
      p_search: cleanText(filters.search) || null,
      p_record_type: cleanText(filters.recordType) || null,
      p_action: cleanText(filters.action) || null,
      p_outcome: cleanText(filters.outcome) || null,
      p_from: filters.from || null,
      p_to: filters.to || null,
      p_limit: Number.isInteger(filters.limit) ? filters.limit : 100,
    });
  }
  async function getAuditRecord(id) {
    await requireConsentedUser();
    return callRpc('get_audit_decision_record', {
      p_id: requireText(id, 'Decision record ID'),
    });
  }
  async function listExceptionsAdmin() {
    await requireConsentedUser();
    return callRpc('list_exceptions_admin', {});
  }
  async function listExceptionsAuditor() {
    await requireConsentedUser();
    return callRpc('list_exceptions_auditor', {});
  }
  async function createException(input) {
    input = input || {};
    await requireConsentedUser();
    return callRpc('create_exception', {
      p_request_id: requireText(input.requestId, 'Review request ID'),
      p_risk_accepted: requireText(input.riskAccepted, 'Risk accepted'),
      p_owner: requireText(input.owner, 'Exception owner'),
      p_reason: requireText(input.reason, 'Exception reason'),
      p_review_due: requireText(input.reviewDue, 'Review date'),
    });
  }
  async function closeException(id, reason) {
    await requireConsentedUser();
    return callRpc('close_exception', {
      p_exception_id: requireText(id, 'Exception ID'),
      p_reason: requireText(reason, 'Close reason'),
    });
  }
  async function renewException(id, reviewDue, reason) {
    await requireConsentedUser();
    return callRpc('renew_exception', {
      p_exception_id: requireText(id, 'Exception ID'),
      p_review_due: requireText(reviewDue, 'Review date'),
      p_reason: requireText(reason, 'Renew reason'),
    });
  }
  async function setAuditorAccess(email, grant) {
    await requireConsentedUser();
    var cleanEmail = requireText(email, 'Auditor email').toLowerCase();
    if (!isValidEmail(cleanEmail)) throw new Error('Enter a valid auditor email.');
    return callRpc('set_auditor_access', {
      p_email: cleanEmail,
      p_grant: grant === true,
    });
  }
  async function listNotifications() {
    await requireConsentedUser();
    return callRpc('list_my_deck_review_notifications', {});
  }

  async function markNotificationRead(notificationId) {
    await requireConsentedUser();
    return callRpc('mark_deck_review_notification_read', {
      p_notification_id: requireText(notificationId, 'Notification ID'),
    });
  }

  var api = {
    REVIEW_STANDARD_VERSION: REVIEW_STANDARD_VERSION,
    ATTESTATION_TEXT: ATTESTATION_TEXT,
    AI_PANEL_DISCLOSURE: AI_PANEL_DISCLOSURE,
    REJECTION_REASONS: REJECTION_REASONS.slice(),
    normalizeCards: normalizeCards,
    isValidEmail: isValidEmail,
    cleanText: cleanText,
    canonicalDeckPayload: canonicalDeckPayload,
    hashDeck: hashDeck,
    listAssignableReviewers: listAssignableReviewers,
    isReviewerInviteAdmin: isReviewerInviteAdmin,
    inviteReviewer: inviteReviewer,
    notifyReviewAdmin: notifyReviewAdmin,
    listUnassignedReviewRequests: listUnassignedReviewRequests,
    listAssignedReviewsAdmin: listAssignedReviewsAdmin,
    assignReviewer: assignReviewer,
    listReviewerInvites: listReviewerInvites,
    submitDeckForReview: submitDeckForReview,
    listMyReviewRequests: listMyReviewRequests,
    listAssignedReviewRequests: listAssignedReviewRequests,
    countAssignedPendingReviews: countAssignedPendingReviews,
    validateReviewField: validateReviewField,
    getReviewRequest: getReviewRequest,
    decideReview: decideReview,
    overrideReview: overrideReview,
    listClosedReviewsAdmin: listClosedReviewsAdmin,
    removeReviewFromQueue: removeReviewFromQueue,
    declineReview: declineReview,
    withdrawReview: withdrawReview,
    unassignReview: unassignReview,
    revokeApprovedSnapshot: revokeApprovedSnapshot,
    getApprovedSnapshot: getApprovedSnapshot,
    listDecisionLogForRequest: listDecisionLogForRequest,
    listDecisionLogAdmin: listDecisionLogAdmin,
    exportAuditPackage: exportAuditPackage,
    getAuditAccess: getAuditAccess,
    listAuditRecords: listAuditRecords,
    getAuditRecord: getAuditRecord,
    setAuditorAccess: setAuditorAccess,
    listExceptionsAdmin: listExceptionsAdmin,
    listExceptionsAuditor: listExceptionsAuditor,
    createException: createException,
    closeException: closeException,
    renewException: renewException,
    getPublicDecisionTotals: getPublicDecisionTotals,
    listNotifications: listNotifications,
    markNotificationRead: markNotificationRead,
  };

  if (typeof window !== 'undefined') {
    window.deckReview = api;
  }

  // Allows Node-based syntax/unit checks without changing browser behavior.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
