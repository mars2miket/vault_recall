(function () {
  'use strict';

  var SESSION_KEY = 'vault-recall:supabase-auth'; // matches storageKey in supabase-client.js
  var LOADING_CLASS = 'cloud-loading';
  var LOADING_FAILSAFE_MS = 5000;

  // ─── Cloud loading state ────────────────────────────────────────────────
  // If a saved session exists, hold the UI until cloud data is applied so
  // stale local data never flashes. cloud-sync.js calls __endCloudLoading__
  // on success, failure, or when no session is found.
  function hasSavedSession() {
    try { return !!window.localStorage.getItem(SESSION_KEY); } catch (e) { return false; }
  }

  var loadingFailsafe = null;
  window.__endCloudLoading__ = function () {
    if (loadingFailsafe) { clearTimeout(loadingFailsafe); loadingFailsafe = null; }
    document.documentElement.classList.remove(LOADING_CLASS);
  };

  function startCloudLoading() {
    if (!hasSavedSession()) { window.__endCloudLoading__(); return; }
    document.documentElement.classList.add(LOADING_CLASS);
    loadingFailsafe = setTimeout(window.__endCloudLoading__, LOADING_FAILSAFE_MS);
  }

  function boot() {
    var initOrder = [
      'initModal',
      'initNav',
      'initLists',
      'initNotes',
      'initGrid',
      'initSorting',
      'initDuplicates',
      'initQbank',
      'initWorkspaceToggle',
      'initCloudSync',
      'initSpeech',
      'initExam',
      'initAnalytics',
      'initOnboarding'
    ];

    // Cloud-owned state keys — when authenticated, cloud-sync.js owns persistence.
    var CLOUD_OWNED_KEYS = { rows: 1, lists: 1, notes: 1 };

    startCloudLoading();

    // Capture saved active IDs before any init can overwrite them
    if (window.storage) {
      window.__bootActiveList = window.storage.get('activeList', null);
      window.__bootActiveNote = window.storage.get('activeNote', null);
    }

    // 1. Hydrate state from storage
    if (window.storage && window.setState) {
      var saved = {
        theme: ['dark', 'light'].indexOf(window.storage.get('theme', 'light')) === -1 ? 'light' : window.storage.get('theme', 'light'),
        lang: window.storage.get('lang', 'en'),
        rows: window.storage.get('rows', [{a:'',b:''}]),
        lists: window.storage.get('lists', {}),
        activeList: window.storage.get('activeList', null),
        notes: window.storage.get('notes', {}),
        activeNote: window.storage.get('activeNote', null),
        speed: window.storage.get('speed', 0.75),
        selectedVoiceName: window.storage.get('voiceName', null),
        examMode: window.storage.get('examMode', 'choice'),
        examReverse: window.storage.get('examReverse', false),
        viewMode: window.storage.get('viewMode', 'lists'),
        sidebarOpen: window.storage.get('sidebarOpen', window.innerWidth > 700)
      };
      window.setState(saved);
    }

    // Global persistence subscriber — registered BEFORE init so early setState calls persist
    if (window.subscribe && window.storage) {
      var PERSISTED_KEYS = {
        theme: 'theme',
        lang: 'lang',
        rows: 'rows',
        lists: 'lists',
        activeList: 'activeList',
        notes: 'notes',
        activeNote: 'activeNote',
        speed: 'speed',
        selectedVoiceName: 'voiceName',
        examMode: 'examMode',
        examReverse: 'examReverse',
        viewMode: 'viewMode',
        sidebarOpen: 'sidebarOpen'
      };

      window.subscribe(function (state, prev) {
        var isCloudAuth = !!(window.cloudSync && typeof window.cloudSync.isAuthenticated === 'function' && window.cloudSync.isAuthenticated());
        var isCloudLoading = document.documentElement.classList.contains(LOADING_CLASS);

        Object.keys(PERSISTED_KEYS).forEach(function (stateKey) {
          if (state[stateKey] !== prev[stateKey]) {
            if (isCloudAuth && CLOUD_OWNED_KEYS[stateKey]) {
              return; // skip localStorage write; cloud-sync.js owns this key
            }
            if (isCloudLoading && (stateKey === 'activeList' || stateKey === 'activeNote')) {
              return; // do not overwrite saved active deck/note while cloud is loading
            }
            window.storage.set(PERSISTED_KEYS[stateKey], state[stateKey]);
          }
        });
      });
    }

    if (!hasSavedSession()) window.__endCloudLoading__();

    initOrder.forEach(function (fn) {
      if (typeof window[fn] === 'function') {
        try {
          window[fn]();
        } catch (e) {
          console.error('[Boot]', fn, 'failed:', e);
        }
      } else {
        console.warn('[Boot] Missing init function:', fn);
      }
    });
  }

  // Since main.js is loaded at the end of the body, DOM is ready.
  // But if it's moved to <head>, wait for DOMContentLoaded.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
// UI refresh wiring: top-bar help (?) and Insights tab.
(function () {
var helpBtn = document.getElementById('help-toggle');
var onboardingHint = document.getElementById('onboarding-hint');
var onboardingBackdrop = document.getElementById('onboarding-backdrop');
function syncOnboardingBackdrop() {
  onboardingHint = document.getElementById('onboarding-hint');
  if (!onboardingHint || !onboardingBackdrop) return;
  var dismissed = false;
  try { dismissed = !!localStorage.getItem('vault-recall:hintDismissed'); } catch (e) {}
  var visible = !onboardingHint.classList.contains('exam-hidden') &&
    window.getComputedStyle(onboardingHint).display !== 'none' &&
    !dismissed && !onboardingHint.classList.contains('force-show');
  onboardingBackdrop.hidden = !visible;
}
if (onboardingHint && onboardingBackdrop) {
  syncOnboardingBackdrop();
  new MutationObserver(syncOnboardingBackdrop).observe(onboardingHint, { attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
  var onboardingDismiss = document.getElementById('onboarding-dismiss');
  if (onboardingDismiss) onboardingDismiss.addEventListener('click', function () {
    onboardingBackdrop.hidden = true;
    setTimeout(syncOnboardingBackdrop, 0);
  });
}
if (helpBtn) {
  helpBtn.addEventListener('click', function () {
    localStorage.removeItem('vault-recall:hintDismissed');
    var hint = document.getElementById('onboarding-hint');
    if (!hint && typeof window.__onboardingShow__ === 'function') {
      window.__onboardingShow__();
      hint = document.getElementById('onboarding-hint');
    }
    if (!hint) { location.reload(); return; }
    var studyBtn = document.querySelector('.seg-btn[data-mode="study"]');
    if (studyBtn) studyBtn.click();
    hint.hidden = false;
    hint.classList.add('force-show');
    hint.classList.remove('exam-hidden');
    hint.style.display = 'block';
    if (onboardingBackdrop) onboardingBackdrop.hidden = true;
    syncOnboardingBackdrop();
    hint.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
}
  document.querySelectorAll('.seg-btn[data-mode="analytics"]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.querySelectorAll('.seg-btn').forEach(function (b) { b.classList.remove('active'); });
      btn.classList.add('active');
      if (window.setState) window.setState({ viewMode: 'analytics' });
    });
  });
})();

// Branches 1–3 wiring: password eye toggle + settings modal.
// The moved buttons keep their original IDs, so their existing handlers
// (nav.js / cloud-sync.js) keep working; this block only adds the new
// show/hide and open/close behavior around them.
(function () {
  'use strict';

  // ─── Password visibility toggle ───────────────────────────────────────
  var passwordInput = document.getElementById('cloud-password');
  var eyeBtn = document.getElementById('cloud-password-eye');
  var loginForm = document.getElementById('cloud-login-form');
  var loginCancel = document.getElementById('cloud-login-cancel');

  function setPasswordVisible(visible) {
    if (!passwordInput || !eyeBtn) return;
    passwordInput.type = visible ? 'text' : 'password';
    eyeBtn.setAttribute('aria-pressed', visible ? 'true' : 'false');
    eyeBtn.setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
  }

  if (passwordInput && eyeBtn) {
    eyeBtn.addEventListener('click', function () {
      setPasswordVisible(passwordInput.type === 'password');
      passwordInput.focus();
    });
  }
  // Never leave the password readable after a submit attempt or a cancel.
  if (loginForm) {
    loginForm.addEventListener('submit', function () { setPasswordVisible(false); });
  }
  if (loginCancel) {
    loginCancel.addEventListener('click', function () { setPasswordVisible(false); });
  }

  // ─── Settings modal ───────────────────────────────────────────────────
  var settingsBtn = document.getElementById('settings-toggle');
  var settingsModal = document.getElementById('settings-modal');
  var settingsCancel = document.getElementById('settings-cancel');

  function openSettings() {
    if (!settingsModal) return;
    settingsModal.classList.add('visible');
    settingsModal.setAttribute('aria-hidden', 'false');
    if (settingsBtn) settingsBtn.setAttribute('aria-expanded', 'true');
    if (settingsCancel) settingsCancel.focus();
  }

  function closeSettings() {
    if (!settingsModal) return;
    settingsModal.classList.remove('visible');
    settingsModal.setAttribute('aria-hidden', 'true');
    if (settingsBtn) settingsBtn.setAttribute('aria-expanded', 'false');
  }

if (settingsBtn) {
  settingsBtn.setAttribute('aria-haspopup', 'dialog');
  settingsBtn.setAttribute('aria-expanded', 'false');
}
document.addEventListener('click', function (e) {
  var hit = e.composedPath().some(function (el) { return el && el.id === 'settings-toggle'; });
  if (hit) {
    settingsModal = document.getElementById('settings-modal');
    settingsBtn = document.getElementById('settings-toggle');
    settingsCancel = document.getElementById('settings-cancel');
    openSettings();
  }
});
  if (settingsCancel) settingsCancel.addEventListener('click', closeSettings);
  if (settingsModal) {
    settingsModal.addEventListener('click', function (e) {
      if (e.target === settingsModal) closeSettings();
    });
  }
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && settingsModal && settingsModal.classList.contains('visible')) {
      closeSettings();
    }
  });

  // Mike's behavior rules: language, theme, and help CLOSE the modal
  // (their own handlers still run — nothing is prevented or stopped here);
  // profile does NOT close it, so its actions happen inside the modal.
  ['lang-toggle', 'theme-toggle', 'help-toggle'].forEach(function (id) {
    var btn = document.getElementById(id);
    if (btn) btn.addEventListener('click', closeSettings);
  });
})();

// Governed deck review UI. Data/RPC rules live in js/deck-review.js and
// Supabase; this block only renders state and collects explicit decisions.
(function () {
  'use strict';
  var openBtn = document.getElementById('deck-review-open-btn');
  var modal = document.getElementById('deck-review-modal');
  if (!openBtn || !modal) return;
  var statusEl = document.getElementById('deck-review-status');
  var statusBottomEl = document.getElementById('deck-review-status-bottom');
  var currentEl = document.getElementById('deck-review-current');
  var submitBtn = document.getElementById('deck-review-submit');
  var mineEl = document.getElementById('deck-review-mine');
  var assignedEl = document.getElementById('deck-review-assigned');
  var notesEl = document.getElementById('deck-review-notifications');
  var detailEl = document.getElementById('deck-review-detail');
  var invitesEl = document.getElementById('deck-review-invites');
  var queueEl = document.getElementById('deck-review-queue');
  var isAdmin = false;
  var currentView = 'main';
  var detailReturnView = 'main';
  var selected = null;
  var selectedAssigned = false;
  var lastMine = null, lastAssigned = null, lastNotes = null, lastReviewers = null, lastInvites = null, lastQueue = null;
  var lastStatus = null; // {key, isError, vars} so language switch can rerender

  function t(key, fb, vars) {
    var v = (window.__i18n__ && window.__i18n__.t) ? window.__i18n__.t(key) : null;
    var out = (v && v !== key) ? v : fb;
    if (vars) Object.keys(vars).forEach(function (k) { out = out.split('{' + k + '}').join(vars[k]); });
    return out;
  }
  function statusLabel(status) {
    var map = { pending_assignment: 'drStatusPendingAssignment', pending_review: 'drStatusPending', approved: 'drStatusApproved',
      rejected: 'drStatusRejected', revoked: 'drStatusRevoked', superseded: 'drStatusSuperseded', withdrawn: 'drStatusWithdrawn' };
    return map[status] ? t(map[status], status.replace(/_/g, ' ')) : String(status || '').replace(/_/g, ' ');
  }

  function syncReviewButtonVisibility() {
    var mode = state().viewMode || 'lists';
    openBtn.hidden = mode !== 'lists';
    if (mode !== 'lists') hideModal();
  }

  function text(tag, value, cls) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    el.textContent = value == null ? '' : String(value);
    return el;
  }
  // Status shows at the top AND at the bottom by the action buttons, so
  // an error is visible wherever the user is on a long review sheet.
  function paintStatus(msg, isError) {
    [statusEl, statusBottomEl].forEach(function (el) {
      if (!el) return;
      el.textContent = msg || '';
      el.classList.toggle('is-error', !!isError);
    });
  }
  function setStatus(msg, isError) {
    lastStatus = msg ? { raw: msg, isError: !!isError } : null;
    paintStatus(msg || '', isError);
  }
  function setStatusKey(key, fb, isError, vars) {
    lastStatus = { key: key, fb: fb, isError: !!isError, vars: vars };
    paintStatus(t(key, fb, vars), isError);
  }
  function state() { return window.getState ? window.getState() : {}; }
  function displayName(name) {
    if (typeof window.getDisplayName === 'function') return window.getDisplayName(name, 'lists');
    if (name === '__DEFAULT_LIST__') return t('drDefaultDeck', 'Default deck');
    if (name === '__MISSED_QUESTIONS__') return t('drMissedDeck', 'Missed Questions');
    return name || t('drUntitledDeck', 'Untitled deck');
  }
  function currentDeck() {
    var s = state();
    var name = s.activeList;
    var cards = (s.rows && s.rows.length) ? s.rows : ((s.lists && name && s.lists[name]) || []);
    return { internalName: name, name: displayName(name), cards: cards };
  }
  function fmtDate(v) { return v ? new Date(v).toLocaleString() : ''; }
  function empty(el, msg) { el.replaceChildren(text('p', msg, 'deck-review-muted')); }
  function showView(view) {
    currentView = view;
    document.getElementById('deck-review-main-view').hidden = view !== 'main';
    ['mine', 'assigned', 'invites', 'queue'].forEach(function (name) {
      var el = document.getElementById('deck-review-view-' + name);
      if (el) el.hidden = view !== name;
    });
    if (view !== 'detail') detailEl.hidden = true;
  }

  function renderRequests(el, rows, assigned, emptyMsg) {
    el.replaceChildren();
    if (!rows || !rows.length) { empty(el, emptyMsg); return; }
    rows.forEach(function (r) {
      var btn = text('button', '', 'deck-review-row');
      btn.type = 'button';
      btn.appendChild(text('strong', r.deck_name));
      btn.appendChild(text('span', statusLabel(r.status) + ' · ' + fmtDate(r.submitted_at)));
      btn.addEventListener('click', function () { showDetail(r, assigned); });
      el.appendChild(btn);
    });
  }
  function renderNotifications(rows) {
    notesEl.replaceChildren();
    if (!rows || !rows.length) { empty(notesEl, t('drNoNotifications', 'No notifications.')); return; }
    rows.forEach(function (n) {
      var row = text('div', '', 'deck-review-row deck-review-note' + (n.read_at ? ' is-read' : ''));
      row.appendChild(text('span', n.message));
      row.appendChild(text('span', fmtDate(n.created_at)));
      if (!n.read_at) {
        var btn = text('button', t('drMarkRead', 'Mark read'), 'mgmt-btn');
        btn.type = 'button';
        btn.addEventListener('click', async function () {
          try { await window.deckReview.markNotificationRead(n.id); await load(); }
          catch (e) { setStatus(e.message, true); }
        });
        row.appendChild(btn);
      }
      notesEl.appendChild(row);
    });
  }
  function showDetail(r, assigned) {
    selected = r; selectedAssigned = assigned;
    detailReturnView = currentView === 'detail' ? detailReturnView : currentView;
    showView('detail');
    detailEl.hidden = false;
    var backBtn = text('button', t('drBack', '‹ Back'), 'mgmt-btn'); backBtn.type = 'button';
    backBtn.addEventListener('click', function () { showView(detailReturnView); });
    detailEl.replaceChildren(backBtn);
    detailEl.appendChild(text('h4', r.deck_name));
    detailEl.appendChild(text('p', t('drStatusLine', 'Status: {status} · Submitted {date}', { status: statusLabel(r.status), date: fmtDate(r.submitted_at) }), 'deck-review-muted'));
    detailEl.appendChild(text('p', t('drContentHash', 'Content hash: {hash}', { hash: r.content_hash }), 'deck-review-hash'));
    var cards = text('div', '', 'deck-review-cards');
    var flagged = {};
    (r.cards || []).forEach(function (c, idx) {
      var card = text('div', '', 'deck-review-preview');
      card.appendChild(text('strong', c.front));
      card.appendChild(text('span', c.back));
      if (assigned && r.status === 'pending_review') {
        var flagBtn = text('button', t('drFlag', 'Flag'), 'mgmt-btn deck-review-flag-btn');
        flagBtn.type = 'button';
        flagBtn.setAttribute('aria-pressed', 'false');
        var flagNote = document.createElement('input');
        flagNote.className = 'ctrl-input deck-review-flag-note';
        flagNote.placeholder = t('drFlagNote', 'Why is this flagged?');
        flagNote.hidden = true;
        var flagError = text('p', '', 'deck-review-flag-error');
        flagError.setAttribute('role', 'alert');
        flagError.hidden = true;
        flagBtn.addEventListener('click', function () {
          var on = !flagged[idx];
          if (on) flagged[idx] = { front: c.front, noteEl: flagNote, errorEl: flagError };
          else delete flagged[idx];
          card.classList.toggle('is-flagged', on);
          flagNote.hidden = !on;
          if (!on) { flagError.hidden = true; flagError.textContent = ''; }
          flagBtn.setAttribute('aria-pressed', String(on));
          flagBtn.textContent = on ? t('drFlagged', 'Flagged') : t('drFlag', 'Flag');
          if (on) flagNote.focus();
        });
        card.append(flagBtn, flagNote, flagError);
      }
      cards.appendChild(card);
    });
    detailEl.appendChild(cards);
    if (r.decision_reason) detailEl.appendChild(text('p', t('drDecisionReason', 'Decision reason: {reason}', { reason: r.decision_reason })));
    if (r.last_workflow_comment) {
      detailEl.appendChild(text('p', t('drLastWorkflow', 'Last workflow update ({action}): {comment}',
        { action: String(r.last_workflow_action || '').replace(/_/g, ' '), comment: r.last_workflow_comment }), 'deck-review-muted'));
    }

    // Decline / withdraw / unassign: comment required, validated inline,
    // deck returns to the queue (decline, unassign) or closes (withdraw).
    function workflowControl(labelKey, labelFb, phKey, phFb, run, okKey, okFb, returnView) {
      var wrap = text('div', '', 'deck-review-workflow');
      var comment = document.createElement('input');
      comment.className = 'ctrl-input deck-review-full deck-review-workflow-comment';
      comment.placeholder = t(phKey, phFb);
      var err = text('p', '', 'deck-review-flag-error');
      err.setAttribute('role', 'alert');
      err.hidden = true;
      var btn = text('button', t(labelKey, labelFb), 'modal-btn');
      btn.type = 'button';
      btn.addEventListener('click', async function () {
        err.hidden = true; err.textContent = '';
        try {
          window.deckReview.validateReviewField(comment.value, t(labelKey, labelFb));
        } catch (e) {
          err.textContent = comment.value.trim()
            ? e.message : t('drCommentRequired', 'Add a short comment first.');
          err.hidden = false;
          setStatus(err.textContent, true);
          comment.focus();
          return;
        }
        btn.disabled = true;
        try {
          await run(comment.value.trim());
          setStatusKey(okKey, okFb);
          showView(returnView);
          await load();
        } catch (e) { setStatus(e.message, true); btn.disabled = false; }
      });
      wrap.append(comment, err, btn);
      return wrap;
    }
    var workflow = [];
    if (assigned && r.status === 'pending_review') {
      workflow.push(workflowControl('drDecline', 'Decline assignment', 'drDeclineComment', 'Why are you declining?',
        function (c) { return window.deckReview.declineReview(r.id, c); },
        'drDeclinedMsg', 'Assignment declined. The deck is back in the assignment queue.', 'assigned'));
      if (isAdmin) {
        workflow.push(workflowControl('drUnassign', 'Unassign reviewer', 'drUnassignComment', 'Why are you unassigning?',
          function (c) { return window.deckReview.unassignReview(r.id, c); },
          'drUnassignedMsg', 'Reviewer unassigned. The deck is back in the assignment queue.', 'queue'));
      }
    }
    if (!assigned && (r.status === 'pending_assignment' || r.status === 'pending_review')) {
      workflow.push(workflowControl('drWithdraw', 'Withdraw request', 'drWithdrawComment', 'Why are you withdrawing?',
        function (c) { return window.deckReview.withdrawReview(r.id, c); },
        'drWithdrawnMsg', 'Review request withdrawn.', 'mine'));
    }
    if (!assigned || r.status !== 'pending_review') {
      workflow.forEach(function (el) { detailEl.appendChild(el); });
      return;
    }

    var reasonCode = document.createElement('select');
    reasonCode.className = 'ctrl-select deck-review-full';
    [['', t('drReasonRequired', 'Rejection reason (required only if rejecting)')],
     ['inaccurate_content', t('drReasonInaccurate', 'Inaccurate content')],
     ['junk_or_duplicate_data', t('drReasonJunk', 'Junk or duplicate data')],
     ['unclear_source', t('drReasonSource', 'Unclear source')],
     ['privacy_or_sensitive_content', t('drReasonPrivacy', 'Privacy or sensitive content')],
     ['incomplete', t('drReasonIncomplete', 'Incomplete')],
     ['not_ready', t('drReasonNotReady', 'Not ready')]].forEach(function (o) {
      var op = text('option', o[1]); op.value = o[0]; reasonCode.appendChild(op);
    });
    var reason = document.createElement('textarea');
    reason.className = 'ctrl-input deck-review-full';
    reason.placeholder = t('drReasonPlaceholder', 'Decision reason');
    reason.rows = 3;
    var attestLabel = text('label', '', 'deck-review-attest');
    var attest = document.createElement('input');
    attest.type = 'checkbox';
    attestLabel.appendChild(attest);
    attestLabel.appendChild(text('span', t('drAttestation', window.deckReview.ATTESTATION_TEXT)));
    var actions = text('div', '', 'modal-actions');
    ['approved', 'rejected'].forEach(function (decision) {
      var btn = text('button', decision === 'approved' ? t('drApprove', 'Approve snapshot') : t('drReject', 'Reject'), 'modal-btn' + (decision === 'approved' ? ' confirm' : ''));
      btn.type = 'button';
      btn.addEventListener('click', async function () {
        btn.disabled = true;
        try {
          var flagKeys = Object.keys(flagged);
          var finalReason = reason.value.trim();
          // Flagged-question notes are validated before either decision:
          // illegal characters block the submit with an inline error.
          flagKeys.forEach(function (key) {
            var item = flagged[key];
            var note = item.noteEl.value.trim();
            item.errorEl.hidden = true; item.errorEl.textContent = '';
            if (!note) return;
            try {
              window.deckReview.validateReviewField(note, 'Flagged-question note');
            } catch (e) {
              item.errorEl.textContent = t('drFlagNoteIllegal',
                'Flagged-question note contains illegal characters. Use letters, numbers, spaces, and basic punctuation only.');
              item.errorEl.hidden = false;
              item.noteEl.focus();
              throw new Error(item.errorEl.textContent);
            }
          });
          if (decision === 'rejected' && flagKeys.length) {
            var flagLines = flagKeys.map(function (key) {
              var item = flagged[key];
              var note = item.noteEl.value.trim();
              if (!note) throw new Error(t('drFlagNoteRequired', 'Add a short note for each flagged question before rejecting.'));
              return '- ' + item.front + ': ' + note;
            });
            finalReason += (finalReason ? '\n\n' : '') + 'Flagged questions:\n' + flagLines.join('\n');
          }
          await window.deckReview.decideReview({
            requestId: r.id, decision: decision,
            reasonCode: reasonCode.value || null,
            reason: finalReason, attestationAccepted: attest.checked
          });
          setStatusKey(decision === 'approved' ? 'drApprovedMsg' : 'drRejectedMsg', 'Review ' + decision + '.');
          showView('assigned');
          await load();
        } catch (e) { setStatus(e.message, true); btn.disabled = false; }
      });
      actions.appendChild(btn);
    });
    detailEl.append(reasonCode, reason, attestLabel, actions);
    workflow.forEach(function (el) { detailEl.appendChild(el); });
    detailEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  function renderInvites(rows) {
    if (!invitesEl) return;
    invitesEl.replaceChildren();
    if (!rows || !rows.length) { empty(invitesEl, t('drNoInvites', 'No invites sent yet.')); return; }
    rows.forEach(function (inv) {
      var row = text('div', '', 'deck-review-row');
      row.appendChild(text('strong', inv.email));
      row.appendChild(text('span', (inv.deck_name || t('drNoDeck', 'No deck')) + ' · ' + fmtDate(inv.sent_at) + ' · ' + inv.status));
      var btn = text('button', t('drResend', 'Resend'), 'mgmt-btn'); btn.type = 'button';
      btn.addEventListener('click', async function () {
        btn.disabled = true;
        try {
          await window.deckReview.inviteReviewer({
            email: inv.email, subjectScope: inv.subject_scope,
            qualificationBasis: inv.qualification_basis, deckName: null
          });
          setStatusKey('drInviteResent', 'Invite resent to {email}.', false, { email: inv.email });
          await load();
        } catch (e) { setStatus(e.message, true); btn.disabled = false; }
      });
      row.appendChild(btn);
      invitesEl.appendChild(row);
    });
  }
  function renderQueue(rows, reviewers) {
    if (!queueEl) return;
    queueEl.replaceChildren();
    if (!rows || !rows.length) { empty(queueEl, t('drNoQueue', 'No decks waiting for assignment.')); return; }
    rows.forEach(function (r) {
      var row = text('div', '', 'deck-review-row');
      row.appendChild(text('strong', r.deck_name));
      row.appendChild(text('span', t('drWaitingAssignment', 'Waiting for assignment') + ' · ' + fmtDate(r.submitted_at)));
      var select = document.createElement('select');
      select.className = 'ctrl-select deck-review-full';
      (reviewers || []).filter(function (rev) { return rev.user_id !== r.requester_id; })
        .forEach(function (rev) {
          var op = text('option', rev.display_name || t('drReviewerFallback', 'Reviewer'));
          op.value = rev.user_id; select.appendChild(op);
        });
      if (!select.options.length) {
        var op = text('option', t('drNoReviewers', 'No active reviewers')); op.value = ''; select.appendChild(op);
      }
      var btn = text('button', t('drAssignReviewer', 'Assign reviewer'), 'modal-btn confirm'); btn.type = 'button';
      btn.addEventListener('click', async function () {
        btn.disabled = true;
        try {
          await window.deckReview.assignReviewer(r.id, select.value);
          setStatusKey('drReviewerAssigned', 'Reviewer assigned for {name}.', false, { name: r.deck_name });
          await load();
        } catch (e) { setStatus(e.message, true); btn.disabled = false; }
      });
      row.append(select, btn);
      queueEl.appendChild(row);
    });
  }
  async function load() {
    if (!window.deckReview) throw new Error(t('drUnavailable', 'Deck review module did not load.'));
    var deck = currentDeck();
    currentEl.textContent = t('drCurrentDeck', 'Current deck: {name} · {n} rows', { name: deck.name, n: deck.cards.length });
    isAdmin = false;
    if (window.deckReview.isReviewerInviteAdmin) {
      try { isAdmin = await window.deckReview.isReviewerInviteAdmin(); } catch (e) { isAdmin = false; }
    }
    var inviteSec = document.getElementById('deck-review-invite-section');
    if (inviteSec) inviteSec.hidden = !isAdmin;
    modal.querySelectorAll('[data-admin-only]').forEach(function (el) { el.hidden = !isAdmin; });
    var results = await Promise.all([
      isAdmin ? window.deckReview.listAssignableReviewers(null) : Promise.resolve([]),
      window.deckReview.listMyReviewRequests(),
      window.deckReview.listAssignedReviewRequests(),
      window.deckReview.listNotifications(),
      isAdmin ? window.deckReview.listReviewerInvites() : Promise.resolve([]),
      isAdmin ? window.deckReview.listUnassignedReviewRequests() : Promise.resolve([])
    ]);
    lastReviewers = results[0]; lastMine = results[1]; lastAssigned = results[2]; lastNotes = results[3]; lastInvites = results[4]; lastQueue = results[5];
    renderRequests(mineEl, results[1], false, t('drNoMine', 'No requests submitted yet.'));
    renderRequests(assignedEl, results[2], true, t('drNoAssigned', 'No reviews assigned to you.'));
    renderNotifications(results[3]);
    renderInvites(results[4]);
    renderQueue(results[5], results[0]);
    refreshPendingBadge();
  }
  function open(view) {
    showView(view || 'main');
    modal.classList.add('visible');
    modal.setAttribute('aria-hidden', 'false');
    setStatusKey('drLoading', 'Loading deck review…');
    load().then(function () { setStatus(''); }).catch(function (e) { setStatus(e.message, true); });
  }
  function hideModal() {
    modal.classList.remove('visible');
    modal.setAttribute('aria-hidden', 'true');
  }
  function close() {
    hideModal();
    var decksBtn = document.querySelector('.seg-btn[data-mode="lists"]');
    if (decksBtn && !decksBtn.classList.contains('active')) decksBtn.click();
    refreshPendingBadge();
  }
  async function refreshPendingBadge() {
    var badge = document.getElementById('pending-review-badge');
    var countEl = document.getElementById('pending-review-count');
    if (!badge || !window.deckReview || !window.cloudSync || !window.cloudSync.isAuthenticated()) {
      if (badge) badge.hidden = true; return;
    }
    try {
      var n = await window.deckReview.countAssignedPendingReviews();
      if (countEl) countEl.textContent = String(n);
      badge.hidden = !(n > 0);
      badge.setAttribute('aria-label', n + ' pending review' + (n === 1 ? '' : 's'));
    } catch (e) { badge.hidden = true; }
  }
  window.openDeckReview = open;
  window.refreshPendingReviewBadge = refreshPendingBadge;
  var badgeBtn = document.getElementById('pending-review-badge');
  if (badgeBtn) badgeBtn.addEventListener('click', function () { open('assigned'); });
  window.addEventListener('cloud-hydrated', refreshPendingBadge);
  refreshPendingBadge();
  syncReviewButtonVisibility();
  if (window.subscribe) {
    window.subscribe(function (next, prev) {
      if (next.viewMode !== prev.viewMode) syncReviewButtonVisibility();
    });
  }
  window.addEventListener('language-changed', function () {
    var deck = currentDeck();
    currentEl.textContent = t('drCurrentDeck', 'Current deck: {name} · {n} rows', { name: deck.name, n: deck.cards.length });
    if (lastStatus && lastStatus.key) {
      paintStatus(t(lastStatus.key, lastStatus.fb, lastStatus.vars), lastStatus.isError);
    }
    if (lastMine) renderRequests(mineEl, lastMine, false, t('drNoMine', 'No requests submitted yet.'));
    if (lastAssigned) renderRequests(assignedEl, lastAssigned, true, t('drNoAssigned', 'No reviews assigned to you.'));
    if (lastNotes) renderNotifications(lastNotes);
    if (lastInvites) renderInvites(lastInvites);
    if (lastQueue) renderQueue(lastQueue, lastReviewers);
    if (selected && !detailEl.hidden) showDetail(selected, selectedAssigned);
  });
  modal.querySelectorAll('[data-review-view]').forEach(function (btn) {
    btn.addEventListener('click', function () { showView(btn.getAttribute('data-review-view')); });
  });
  modal.querySelectorAll('[data-review-back]').forEach(function (btn) {
    btn.addEventListener('click', function () { showView('main'); });
  });
  openBtn.addEventListener('click', function () { open('main'); });
  document.getElementById('deck-review-close').addEventListener('click', close);
  modal.addEventListener('click', function (e) { if (e.target === modal) close(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && modal.classList.contains('visible')) close();
  });

  var inviteBtn = document.getElementById('deck-review-invite-submit');
  function fieldError(id, msg) {
    var el = document.getElementById(id);
    if (el) { el.textContent = msg || ''; el.hidden = !msg; }
  }
  if (inviteBtn) inviteBtn.addEventListener('click', async function () {
    fieldError('deck-review-invite-scope-error', '');
    fieldError('deck-review-invite-basis-error', '');
    try {
      window.deckReview.validateReviewField(document.getElementById('deck-review-invite-scope').value || 'testing', 'Subject scope');
    } catch (e) {
      fieldError('deck-review-invite-scope-error', e.message);
      document.getElementById('deck-review-invite-scope').focus();
      return;
    }
    try {
      window.deckReview.validateReviewField(document.getElementById('deck-review-invite-basis').value, 'Qualification basis');
    } catch (e) {
      fieldError('deck-review-invite-basis-error', e.message);
      document.getElementById('deck-review-invite-basis').focus();
      return;
    }
    inviteBtn.disabled = true;
    try {
      if (!window.cloudSync || !window.cloudSync.isAuthenticated()) throw new Error(t('drSignInFirst', 'Sign in before submitting a deck for review.'));
      if (typeof window.serializeGrid === 'function') window.serializeGrid();
      await window.cloudSync.flushPending();
      var deck = currentDeck();
      var deckId = window.cloudSync.getDeckId && window.cloudSync.getDeckId(deck.internalName);
      if (!deckId) throw new Error(t('drNotSynced', 'This deck has not synced yet. Wait for sync to finish, then try again.'));
      var invited = await window.deckReview.inviteReviewer({
        email: document.getElementById('deck-review-invite-email').value,
        subjectScope: document.getElementById('deck-review-invite-scope').value,
        qualificationBasis: document.getElementById('deck-review-invite-basis').value,
        deckName: deck.name
      });
      try {
        await window.deckReview.submitDeckForReview({
          deckId: deckId, reviewerId: invited.reviewer_id,
          deckName: deck.name, cards: deck.cards
        });
        setStatusKey('drInviteSentAssigned', 'Invite sent and deck assigned for review.');
      } catch (assignErr) {
        setStatusKey('drInviteAssignFailed', 'Invite sent, but assigning the deck failed: {error}', true, { error: assignErr.message });
      }
      await load();
    } catch (e) { setStatus(e.message, true); }
    inviteBtn.disabled = false;
  });
  submitBtn.addEventListener('click', async function () {
    submitBtn.disabled = true;
    try {
      if (!window.cloudSync || !window.cloudSync.isAuthenticated()) throw new Error(t('drSignInFirst', 'Sign in before submitting a deck for review.'));
      if (typeof window.serializeGrid === 'function') window.serializeGrid();
      await window.cloudSync.flushPending();
      var deck = currentDeck();
      var deckId = window.cloudSync.getDeckId && window.cloudSync.getDeckId(deck.internalName);
      if (!deckId) throw new Error(t('drNotSynced', 'This deck has not synced yet. Wait for sync to finish, then try again.'));
      var submitted = await window.deckReview.submitDeckForReview({
        deckId: deckId, reviewerId: null,
        deckName: deck.name, cards: deck.cards
      });
      var requestId = submitted && (submitted.id || (submitted.request && submitted.request.id));
      var notifyNote = '';
      if (requestId && window.deckReview.notifyReviewAdmin) {
        try { await window.deckReview.notifyReviewAdmin(requestId); }
        catch (notifyErr) { notifyNote = ' Admin notification failed: ' + notifyErr.message; }
      }
      setStatus(t('drSubmittedAssign', 'Deck submitted. An admin will assign a reviewer.') + notifyNote, !!notifyNote);
      await load();
    } catch (e) { setStatus(e.message, true); }
    submitBtn.disabled = false;
  });

  // Admin email deep link: #/review-queue opens the sheet directly on
  // the Assignment queue. If signed out, the intent is kept and honored
  // when cloud hydration finishes after sign-in.
  var deepLinkPending = false;
  function maybeOpenReviewQueue() {
    if (window.location.hash !== '#/review-queue' && !deepLinkPending) return;
    if (!window.cloudSync || !window.cloudSync.isAuthenticated()) {
      deepLinkPending = true;
      return;
    }
    deepLinkPending = false;
    try {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch (e) { /* hash stays; opening once is still correct */ }
    open('queue');
  }
  window.addEventListener('hashchange', maybeOpenReviewQueue);
  window.addEventListener('cloud-hydrated', maybeOpenReviewQueue);
  [0, 500, 1500, 3000].forEach(function (ms) {
    setTimeout(maybeOpenReviewQueue, ms);
  });
})();

// Library/menu strings rendered by library-org.js and lists.js (files not
// in this bundle) are set in English. Translate the known labels in place
// whenever they render or the language changes, using the locale keys.
(function () {
  'use strict';
  var KEYS = ['libOrganize', 'libOrganizeOff', 'libNewDeck', 'libNewNote',
    'libMoveSelected', 'libRename', 'libNewFolder', 'libNewFolderBtn',
    'libCreate', 'cancel'];
  function locales() { return window.__LOCALES__ || {}; }
  function current(key) {
    var lang = (window.getState && window.getState().lang) || 'en';
    var table = locales()[lang] || locales().en || {};
    return table[key] || (locales().en || {})[key] || null;
  }
  function keyFor(textValue) {
    var tables = locales();
    for (var i = 0; i < KEYS.length; i++) {
      for (var lang in tables) {
        if (tables[lang] && tables[lang][KEYS[i]] === textValue) return KEYS[i];
      }
    }
    return null;
  }
  var applying = false;
  function translateEl(el) {
    if (!el || el.children.length) return;
    var value = (el.textContent || '').trim();
    var key = keyFor(value);
    if (!key) return;
    var next = current(key);
    if (next && next !== value) el.textContent = next;
  }
  function apply() {
    if (applying) return;
    applying = true;
    try {
      ['library-select-mode', 'library-bulk-move', 'library-new-folder']
        .forEach(function (id) { translateEl(document.getElementById(id)); });
      document.querySelectorAll('.library-new-item, .folder-modal h3, .folder-modal-actions button')
        .forEach(translateEl);
      // Deck management menu: only the exact Rename label.
      document.querySelectorAll('.mgmt-group button, .mgmt-menu button, [role="menu"] button')
        .forEach(function (btn) {
          var value = (btn.textContent || '').trim();
          if (keyFor(value) === 'libRename') translateEl(btn);
        });
    } finally { applying = false; }
  }
  var timer = null;
  function schedule() {
    if (timer) return;
    timer = setTimeout(function () { timer = null; apply(); }, 30);
  }
  apply();
  window.addEventListener('language-changed', schedule);
  if (window.MutationObserver && document.body) {
    new MutationObserver(schedule).observe(document.body, {
      childList: true, subtree: true, characterData: true,
    });
  }
})();
