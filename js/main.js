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
  var currentEl = document.getElementById('deck-review-current');
  var reviewerEl = document.getElementById('deck-review-reviewer');
  var submitBtn = document.getElementById('deck-review-submit');
  var mineEl = document.getElementById('deck-review-mine');
  var assignedEl = document.getElementById('deck-review-assigned');
  var notesEl = document.getElementById('deck-review-notifications');
  var detailEl = document.getElementById('deck-review-detail');
  var selected = null;
  var selectedAssigned = false;
  var lastMine = null, lastAssigned = null, lastNotes = null, lastReviewers = null;
  var lastStatus = null; // {key, isError, vars} so language switch can rerender

  function t(key, fb, vars) {
    var v = (window.__i18n__ && window.__i18n__.t) ? window.__i18n__.t(key) : null;
    var out = (v && v !== key) ? v : fb;
    if (vars) Object.keys(vars).forEach(function (k) { out = out.split('{' + k + '}').join(vars[k]); });
    return out;
  }
  function statusLabel(status) {
    var map = { pending_review: 'drStatusPending', approved: 'drStatusApproved',
      rejected: 'drStatusRejected', revoked: 'drStatusRevoked', superseded: 'drStatusSuperseded' };
    return map[status] ? t(map[status], status.replace('_', ' ')) : String(status || '').replace('_', ' ');
  }

  function syncReviewButtonVisibility() {
    var mode = state().viewMode || 'lists';
    openBtn.hidden = mode !== 'lists';
    if (mode !== 'lists') close();
  }

  function text(tag, value, cls) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    el.textContent = value == null ? '' : String(value);
    return el;
  }
  function setStatus(msg, isError) {
    lastStatus = msg ? { raw: msg, isError: !!isError } : null;
    statusEl.textContent = msg || '';
    statusEl.classList.toggle('is-error', !!isError);
  }
  function setStatusKey(key, fb, isError, vars) {
    lastStatus = { key: key, fb: fb, isError: !!isError, vars: vars };
    statusEl.textContent = t(key, fb, vars);
    statusEl.classList.toggle('is-error', !!isError);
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
    detailEl.hidden = false;
    detailEl.replaceChildren();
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
        flagBtn.addEventListener('click', function () {
          var on = !flagged[idx];
          if (on) flagged[idx] = { front: c.front, noteEl: flagNote };
          else delete flagged[idx];
          card.classList.toggle('is-flagged', on);
          flagNote.hidden = !on;
          flagBtn.setAttribute('aria-pressed', String(on));
          flagBtn.textContent = on ? t('drFlagged', 'Flagged') : t('drFlag', 'Flag');
          if (on) flagNote.focus();
        });
        card.append(flagBtn, flagNote);
      }
      cards.appendChild(card);
    });
    detailEl.appendChild(cards);
    if (r.decision_reason) detailEl.appendChild(text('p', t('drDecisionReason', 'Decision reason: {reason}', { reason: r.decision_reason })));
    if (!assigned || r.status !== 'pending_review') return;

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
          detailEl.hidden = true;
          await load();
        } catch (e) { setStatus(e.message, true); btn.disabled = false; }
      });
      actions.appendChild(btn);
    });
    detailEl.append(reasonCode, reason, attestLabel, actions);
    detailEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  async function load() {
    if (!window.deckReview) throw new Error(t('drUnavailable', 'Deck review module did not load.'));
    var deck = currentDeck();
    currentEl.textContent = t('drCurrentDeck', 'Current deck: {name} · {n} rows', { name: deck.name, n: deck.cards.length });
    var disclosureEl = document.getElementById('deck-review-ai-disclosure');
    if (!disclosureEl && submitBtn && submitBtn.parentNode) {
      disclosureEl = text('p', '', 'deck-review-muted');
      disclosureEl.id = 'deck-review-ai-disclosure';
      submitBtn.parentNode.insertBefore(disclosureEl, submitBtn);
    }
    if (disclosureEl) disclosureEl.textContent = t('drAiPanelDisclosure',
      (window.deckReview && window.deckReview.AI_PANEL_DISCLOSURE) || '');
    if (window.deckReview.isReviewerInviteAdmin) {
      window.deckReview.isReviewerInviteAdmin().then(function (isAdmin) {
        var sec = document.getElementById('deck-review-invite-section');
        if (sec) sec.hidden = !isAdmin;
      }).catch(function () {});
    }
    var results = await Promise.all([
      window.deckReview.listAssignableReviewers('testing'),
      window.deckReview.listMyReviewRequests(),
      window.deckReview.listAssignedReviewRequests(),
      window.deckReview.listNotifications()
    ]);
    reviewerEl.replaceChildren();
    var reviewerNames = results[0].map(function (r) {
      return String(r.display_name || t('drReviewerFallback', 'Reviewer')).split(' — ')[0].replace(/\s*\([^)]*\)\s*$/, '').trim();
    });
    results[0].forEach(function (r, i) {
      var label = reviewerNames[i];
      if (reviewerNames.indexOf(label) !== reviewerNames.lastIndexOf(label)) {
        label += ' (' + (r.subject_scopes || []).join(', ') + ')';
      }
      var op = text('option', label);
      op.value = r.user_id;
      reviewerEl.appendChild(op);
    });
    if (!results[0].length) reviewerEl.appendChild(text('option', t('drNoReviewers', 'No active reviewers')));
    lastReviewers = results[0]; lastMine = results[1]; lastAssigned = results[2]; lastNotes = results[3];
    renderRequests(mineEl, results[1], false, t('drNoMine', 'No requests submitted yet.'));
    renderRequests(assignedEl, results[2], true, t('drNoAssigned', 'No reviews assigned to you.'));
    renderNotifications(results[3]);
  }
  function open() {
    modal.classList.add('visible');
    modal.setAttribute('aria-hidden', 'false');
    setStatusKey('drLoading', 'Loading deck review…');
    load().then(function () { setStatus(''); }).catch(function (e) { setStatus(e.message, true); });
  }
  function close() {
    modal.classList.remove('visible');
    modal.setAttribute('aria-hidden', 'true');
  }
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
      statusEl.textContent = t(lastStatus.key, lastStatus.fb, lastStatus.vars);
    }
    if (lastMine) renderRequests(mineEl, lastMine, false, t('drNoMine', 'No requests submitted yet.'));
    if (lastAssigned) renderRequests(assignedEl, lastAssigned, true, t('drNoAssigned', 'No reviews assigned to you.'));
    if (lastNotes) renderNotifications(lastNotes);
    if (selected && !detailEl.hidden) showDetail(selected, selectedAssigned);
  });
  openBtn.addEventListener('click', open);
  document.getElementById('deck-review-close').addEventListener('click', close);
  modal.addEventListener('click', function (e) { if (e.target === modal) close(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && modal.classList.contains('visible')) close();
  });

  var inviteBtn = document.getElementById('deck-review-invite-submit');
  if (inviteBtn) inviteBtn.addEventListener('click', async function () {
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
        displayName: document.getElementById('deck-review-invite-name').value,
        subjectScope: document.getElementById('deck-review-invite-scope').value,
        qualificationBasis: document.getElementById('deck-review-invite-basis').value,
        deckName: deck.name
      });
      try {
        await window.deckReview.submitDeckForReview({
          deckId: deckId, reviewerId: invited.reviewer_id,
          deckName: deck.name, cards: deck.cards
        });
        setStatus('Invite sent and deck assigned for review.');
      } catch (assignErr) {
        setStatus('Invite sent, but assigning the deck failed: ' + assignErr.message, true);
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
      await window.deckReview.submitDeckForReview({
        deckId: deckId, reviewerId: reviewerEl.value,
        deckName: deck.name, cards: deck.cards
      });
      setStatusKey('drSubmittedMsg', 'Deck submitted for review.');
      await load();
    } catch (e) { setStatus(e.message, true); }
    submitBtn.disabled = false;
  });
})();
