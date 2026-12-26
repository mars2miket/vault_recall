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
        viewMode: (window.location.hash === '#/home' || (!window.location.hash && !window.storage.get('viewMode', null) && !hasSavedSession())) ? 'home' : window.storage.get('viewMode', 'lists'),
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
// Help lives inside the workspace in the markup, where an ancestor
// stacking context traps its z-index under Settings and the library:
// clicking Help showed nothing, then it surfaced on AI Governance
// (library hidden) and would not dismiss. Move card and backdrop to
// <body> so calc(--z-modal + 30) really stacks above Settings.
if (onboardingBackdrop && onboardingBackdrop.parentNode !== document.body) {
  document.body.appendChild(onboardingBackdrop);
}
if (onboardingHint && onboardingHint.parentNode !== document.body) {
  document.body.appendChild(onboardingHint);
}
// Help is manual only now that the homepage exists: suppress any
// automatic first-load showing from onboarding.js. Only the Help
// button adds .force-show, and CSS keeps the card hidden without it.
if (onboardingHint) {
  onboardingHint.classList.remove('force-show');
  onboardingHint.style.display = '';
  onboardingHint.hidden = true;
}
if (onboardingBackdrop) onboardingBackdrop.hidden = true;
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
  function dismissHint() {
    // Help sets inline display:block + .force-show; the hidden
    // attribute alone cannot override inline display, which is why
    // Dismiss appeared to do nothing until a refresh.
    var hint = document.getElementById('onboarding-hint');
    if (hint) {
      hint.classList.remove('force-show');
      hint.style.display = '';
      hint.hidden = true;
    }
    try { localStorage.setItem('vault-recall:hintDismissed', 'true'); } catch (e) {}
    onboardingBackdrop.hidden = true;
    setTimeout(syncOnboardingBackdrop, 0);
  }
  if (onboardingDismiss) onboardingDismiss.addEventListener('click', dismissHint);
  // Item 75: any click outside the welcome/help hint closes it and
  // must not fire the button underneath. Capture phase on document
  // runs before the target's own handlers, so stopping propagation
  // here swallows that click. Clicks inside the hint (including
  // Dismiss) pass through untouched. The Help click that opens the
  // hint is unaffected: the hint is still hidden during capture.
  document.addEventListener('click', function (e) {
    var hint = document.getElementById('onboarding-hint');
    if (!hint || hint.hidden || hint.classList.contains('exam-hidden')) return;
    if (window.getComputedStyle(hint).display === 'none') return;
    if (hint.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    dismissHint();
  }, true);
}
if (helpBtn) {
  helpBtn.addEventListener('click', function () {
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
    btn.addEventListener('click', function (e) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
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
  // Item 68: privacy policy opt-out mention links to Settings (no toggle in policy).
  var privacySettingsLink = document.getElementById('privacy-settings-link');
  if (privacySettingsLink) privacySettingsLink.addEventListener('click', function (e) {
    e.preventDefault();
    settingsModal = document.getElementById('settings-modal');
    settingsBtn = document.getElementById('settings-toggle');
    settingsCancel = document.getElementById('settings-cancel');
    openSettings();
  });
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
  var assignedAdminEl = document.getElementById('deck-review-assigned-admin');
  var closedAdminEl = document.getElementById('deck-review-closed-admin');
  var isAdmin = false;
  var pendingAdminView = null; // admin view requested before admin status known
  var currentView = 'main';
  var detailReturnView = 'main';
  var selected = null;
  var selectedAssigned = false;
  var lastMine = null, lastAssigned = null, lastNotes = null, lastReviewers = null, lastInvites = null, lastQueue = null, lastAssignedAdmin = null, lastClosedAdmin = null, lastDecisionLog = null;
  var decisionVisibleCount = 20;
  var lastStatus = null; // {key, isError, vars} so language switch can rerender
  var statusCarried = false; // success shown on its return screen once
  // Item 48: the current review view lives in the URL hash
  // (#/review, #/review/my-requests, #/review/decks-to-review, #/review/admin,
  // #/review/admin/assignment-queue, #/review/admin/invite-tracking,
  // #/review/<from>/detail/<id>; old #/review/detail/<id>/<from> still parses and rewrites)
  // so a refresh restores it instead of dropping back to Decks.
  // The old #/review/mine (and detail .../mine) still works as an
  // alias; new hashes always write my-requests. Internal view names
  // stay 'mine' etc. so markup, breadcrumbs, and data attributes are
  // untouched. replaceState keeps view changes out of browser history.
  var REVIEW_SLUG = { mine: 'my-requests', assigned: 'decks-to-review', queue: 'admin/assignment-queue', invites: 'admin/invite-tracking', decisions: 'admin/decision-log' };
  var REVIEW_VIEW = { 'my-requests': 'mine', mine: 'mine', 'decks-to-review': 'assigned', assigned: 'assigned', 'admin/assignment-queue': 'queue', queue: 'queue', 'admin/invite-tracking': 'invites', invites: 'invites', 'admin/decision-log': 'decisions', decisions: 'decisions' };
  function reviewSlug(view) { return REVIEW_SLUG[view] || view; }
  // Item 65: breadcrumb order, e.g. #/review/my-requests/detail/<id>.
  function detailHash(id, from) {
    return (from && from !== 'main')
      ? '#/review/' + reviewSlug(from) + '/detail/' + encodeURIComponent(id)
      : '#/review/detail/' + encodeURIComponent(id);
  }
  var routeActive = false;
  var restoreRoute = null; // parsed hash waiting for auth/hydration
  var pendingDetailId = null;
  var suppressRouteSync = false;
  function parseReviewRoute(hash) {
    if (hash === '#/review-queue') return { view: 'queue' }; // admin email deep link
    var m = (hash || '').match(/^#\/review(?:\/(my-requests|mine|decks-to-review|assigned|admin\/assignment-queue|admin\/invite-tracking|admin\/decision-log|admin|queue|invites|decisions))?$/);
    if (m) return { view: REVIEW_VIEW[m[1]] || m[1] || 'main' };
    m = (hash || '').match(/^#\/review\/(my-requests|mine|decks-to-review|assigned)\/detail\/([^/]+)$/);
    if (m) return { view: 'detail', id: decodeURIComponent(m[2]),
      from: REVIEW_VIEW[m[1]] || m[1] };
    if ((m = (hash || '').match(/^#\/review\/detail\/([^/]+)$/))) {
      return { view: 'detail', id: decodeURIComponent(m[1]), from: 'main' };
    }
    m = (hash || '').match(/^#\/review\/detail\/([^/]+)\/(my-requests|mine|decks-to-review|assigned|main)$/);
    if (m) return { view: 'detail', id: decodeURIComponent(m[1]),
      from: REVIEW_VIEW[m[2]] || m[2] };
    return null;
  }
  function syncReviewRoute() {
    if (!routeActive || suppressRouteSync) return;
    // Admin status still unknown: load() is showing main temporarily;
    // keep the requested admin hash until hydration decides.
    if (pendingAdminView && currentView === 'main') return;
    var hash = '#/review';
    if (currentView === 'detail' && selected && selected.id) {
      hash += detailHash(selected.id, detailReturnView).slice('#/review'.length);
    } else if (currentView !== 'main' && currentView !== 'detail') {
      hash += '/' + reviewSlug(currentView);
    }
    if (window.location.hash !== hash) {
      try { window.history.replaceState(null, '', hash); } catch (e) { /* hash stays */ }
    }
  }
  function clearReviewRoute() {
    routeActive = false;
    restoreRoute = null;
    pendingDetailId = null;
    if (parseReviewRoute(window.location.hash)) {
      try {
        window.history.replaceState(null, '',
          window.location.pathname + window.location.search);
      } catch (e) { /* hash stays */ }
    }
  }

  // Pre-paint cover set by theme-guard.js on a Review refresh/deep
  // link (signed-in only). Removed as soon as the sheet opens, the
  // user leaves, hydration proves signed-out, or a timeout passes, so
  // the homepage never flashes and the cover can never stick.
  function clearRestoreCover() {
    document.documentElement.classList.remove('review-restore-pending');
  }
  if (document.documentElement.classList.contains('review-restore-pending')) {
    setTimeout(function () {
      if (!modal.classList.contains('visible')) clearRestoreCover();
    }, 8000);
    window.addEventListener('cloud-hydrated', function () {
      if (!window.cloudSync || !window.cloudSync.isAuthenticated()) clearRestoreCover();
    });
  }

  function t(key, fb, vars) {
    var v = (window.__i18n__ && window.__i18n__.t) ? window.__i18n__.t(key) : null;
    var out = (v && v !== key) ? v : fb;
    if (vars) Object.keys(vars).forEach(function (k) { out = out.split('{' + k + '}').join(vars[k]); });
    return out;
  }
  function statusLabel(status) {
    // Item 78: pending_review displays as "Submitted for review"
    // (group heads uppercase it); the internal status is unchanged.
    var map = { pending_assignment: 'drGroupWaiting', pending_review: 'drGroupInReview', approved: 'drStatusApproved',
      rejected: 'drStatusRejected', changes_requested: 'drStatusChangesRequested', removed_from_queue: 'drStatusRemovedFromQueue', revoked: 'drStatusRevoked', superseded: 'drStatusSuperseded', withdrawn: 'drStatusWithdrawn' };
    var fb = { pending_assignment: 'Waiting for reviewer', pending_review: 'Submitted for review',
      approved: 'Approved', rejected: 'Rejected', changes_requested: 'Changes requested', removed_from_queue: 'Removed from queue', revoked: 'Revoked',
      superseded: 'Superseded', withdrawn: 'Withdrawn' };
    return map[status] ? t(map[status], fb[status]) : String(status || '').replace(/_/g, ' ');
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
  function paintStatus(msg, isError, topOnly) {
    [statusEl, statusBottomEl].forEach(function (el, idx) {
      if (!el) return;
      var show = !(topOnly && idx === 1);
      el.textContent = show ? (msg || '') : '';
      el.classList.toggle('is-error', show && !!isError);
    });
    // A long status can wrap and grow the sticky head; republish its
    // height so the sticky Back bar stays below the divider line.
    syncStickyHeadHeight();
  }
  // Item 77: a review error belongs to the screen that raised it.
  // Leaving that screen (Back, links, breadcrumbs, hash route, close)
  // clears the top and bottom status copies and every inline field
  // error, so a stale "Add a short comment first." never follows the
  // user. Success messages are kept: workflow actions set theirs
  // before navigating to the return screen, which must still show it.
  function clearReviewErrors() {
    if (lastStatus && lastStatus.isError) {
      lastStatus = null;
      paintStatus('', false);
    }
    modal.querySelectorAll('.deck-review-flag-error, .deck-review-field-error')
      .forEach(function (el) { el.textContent = ''; el.hidden = true; });
  }
  function setStatus(msg, isError, topOnly) {
    statusCarried = false;
    lastStatus = msg ? { raw: msg, isError: !!isError, topOnly: !!topOnly } : null;
    paintStatus(msg || '', isError, topOnly);
  }
  function setStatusKey(key, fb, isError, vars) {
    statusCarried = false;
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
  // Route-specific subtitle (item 73): each Review screen says what
  // to do there. Detail keeps the subtitle of the screen it came
  // from; Admin actions, Assignment queue, and Invite tracking share
  // the administrators-only line.
  function renderIntro(view) {
    var introEl = document.getElementById('deck-review-intro');
    if (!introEl) return;
    var v = view || currentView;
    if (v === 'detail') v = detailReturnView;
    var map = {
      mine: ['drIntroMine', 'Review notifications or the status of your requests below. You can click the deck to view its details.'],
      assigned: ['drIntroAssigned', 'The decks in this queue have been requested to have your formal review. To get started, click on a deck, review its content, and provide your response.'],
      admin: ['drIntroAdmin', 'Only administrators can perform actions here.'],
      queue: ['drIntroAdmin', 'Only administrators can perform actions here.'],
      invites: ['drIntroAdmin', 'Only administrators can perform actions here.']
    };
    var entry = map[v] || ['drIntro', 'You can submit the current deck for formal review by clicking Submit for review. Be sure the deck details are accurate prior to submitting.'];
    introEl.textContent = t(entry[0], entry[1]);
  }
  // Item 73: Back sticks below the sticky head while the sheet
  // scrolls. The head height varies with the subtitle, so publish
  // the measured height for the CSS top offset.
  function syncStickyHeadHeight() {
    var head = modal.querySelector('.deck-review-sticky-head');
    // Never publish 0: showView runs inside open() before the sheet
    // is visible, when offsetHeight is 0. A stale 0 (or any stale
    // smaller height) pins the sticky Back bar under the sticky
    // head, which then covers it and swallows clicks on mobile.
    if (head && head.offsetHeight) {
      modal.style.setProperty('--deck-review-head-h', head.offsetHeight + 'px');
    }
  }
  // The head can grow after the last explicit sync (status wraps,
  // fonts load, subtitle reflows on a narrow screen). Republish on
  // every size change so the Back bar always sticks below the
  // divider, never underneath the head.
  var stickyHead = modal.querySelector('.deck-review-sticky-head');
  if (stickyHead && window.ResizeObserver) {
    new ResizeObserver(syncStickyHeadHeight).observe(stickyHead);
  }
  // Item 73: non-admins see Admin actions read-only. Admin-only
  // controls render disabled with the reason as their title; admins
  // are unaffected. Server RPCs still enforce every action.
  function adminGate(el) {
    if (!el) return;
    el.disabled = !isAdmin;
    if (!isAdmin) el.title = t('drIntroAdmin', 'Only administrators can perform actions here.');
    else el.removeAttribute('title');
  }
  function applyAdminReadOnly() {
    ['deck-review-invite-email', 'deck-review-invite-scope',
     'deck-review-invite-basis', 'deck-review-invite-submit',
     'deck-review-invite-record-test',
     'deck-review-invite-record-production',
     'deck-review-privacy-email-submit', 'deck-review-auditor-email',
     'deck-review-auditor-grant', 'deck-review-auditor-revoke']
      .forEach(function (id) { adminGate(document.getElementById(id)); });
  }
  // Current-deck line with the deck name bold.
  function renderCurrentDeck(deck) {
    var tpl = t('drCurrentDeck', 'Deck name: {name} · {n} rows')
      .split('{n}').join(deck.cards.length);
    var parts = tpl.split('{name}');
    currentEl.replaceChildren(document.createTextNode(parts[0] || ''));
    currentEl.appendChild(text('strong', deck.name));
    if (parts[1]) currentEl.appendChild(document.createTextNode(parts[1]));
  }
  function renderInviteDeck() {
    var el = document.getElementById('deck-review-invite-deck');
    if (!el) return;
    el.textContent = t('drInviteDeck', 'Deck to review: {name}',
      { name: currentDeck().name });
  }
  function empty(el, msg) { el.replaceChildren(text('p', msg, 'deck-review-muted')); }
  // Decision log (append-only): one read-only row per recorded
  // action. There are deliberately no edit or delete controls.
  var DECISION_ACTIONS = {
    invite_created: ['drActionInviteCreated', 'Invite created'],
    invite_resent: ['drActionInviteResent', 'Invite resent'],
    assigned: ['drActionAssigned', 'Assigned'],
    unassigned: ['drActionUnassigned', 'Unassigned'],
    declined: ['drActionDeclined', 'Declined'],
    withdrawn: ['drActionWithdrawn', 'Withdrawn'],
    approved: ['drActionApproved', 'Approved'],
    rejected: ['drActionRejected', 'Rejected'],
    changes_requested: ['drActionChangesRequested', 'Sent back for changes'],
    human_override: ['drActionHumanOverride', 'Override'],
    removed_from_queue: ['drActionRemovedFromQueue', 'Removed from queue'],
    question_flagged: ['drActionQuestionFlagged', 'Question flagged'],
    reviewer_comment: ['drActionReviewerComment', 'Reviewer comment'],
    audit_exported: ['drActionAuditExported', 'Audit package exported'],
    exception_created: ['drActionExceptionCreated', 'Exception created'],
    exception_closed: ['drActionExceptionClosed', 'Exception closed'],
    exception_renewed: ['drActionExceptionRenewed', 'Exception renewed'],
    exception_expired: ['drActionExceptionExpired', 'Exception expired']
  };
  function recordTypeLabel(type) {
    return type === 'production'
      ? t('drRecordProduction', 'Production')
      : t('drRecordTest', 'Test (UAT)');
  }
  function decisionRow(d, showDeck) {
    var row = text('div', '', 'deck-review-row deck-review-decision-row');
    var main = text('span', '', 'deck-review-row-main');
    var entry = DECISION_ACTIONS[d.action] || [null, String(d.action || '').replace(/_/g, ' ')];
    var actor = d.actor_name || d.actor_role || '';
    main.appendChild(text('strong',
      (showDeck && d.deck_name ? d.deck_name + ' — ' : '') +
      t('drDecisionLine', '{action} · {actor} · {date} · {type}', {
        action: entry[0] ? t(entry[0], entry[1]) : entry[1],
        actor: actor,
        date: fmtDate(d.created_at),
        type: recordTypeLabel(d.record_type)
      })));
    if (d.action === 'question_flagged') {
      main.appendChild(text('span',
        t('drDecisionFlagLine', 'Flagged: {front} — {note}',
          { front: d.question_front || '', note: d.comment || '' }),
        'deck-review-decision-comment'));
    } else if (d.comment) {
      main.appendChild(text('span', d.comment, 'deck-review-decision-comment'));
    }
    row.appendChild(main);
    return row;
  }
  function renderDecisionRows(el, rows, showDeck) {
    if (!el) return;
    el.replaceChildren();
    if (!rows || !rows.length) {
      empty(el, t('drDecisionLogEmpty', 'No decisions recorded yet.'));
      return;
    }
    rows.forEach(function (d) { el.appendChild(decisionRow(d, showDeck)); });
  }
  function decisionActionLabel(action) {
    var entry = DECISION_ACTIONS[action] ||
      [null, String(action || '').replace(/_/g, ' ')];
    return entry[0] ? t(entry[0], entry[1]) : entry[1];
  }
  function filteredDecisionRows() {
    var rows = (lastDecisionLog || []).slice().sort(function (a, b) {
      return String(b.created_at || '').localeCompare(String(a.created_at || ''));
    });
    var searchEl = document.getElementById('deck-review-decision-search');
    var actionEl = document.getElementById('deck-review-decision-action');
    var recordEl = document.getElementById('deck-review-decision-record');
    var dateEl = document.getElementById('deck-review-decision-date');
    var query = searchEl ? searchEl.value.trim().toLowerCase() : '';
    var cutoff = null;
    if (dateEl && dateEl.value === 'today') {
      cutoff = new Date(); cutoff.setHours(0, 0, 0, 0);
    } else if (dateEl && dateEl.value) {
      cutoff = new Date(Date.now() - Number(dateEl.value) * 86400000);
    }
    return rows.filter(function (d) {
      if (actionEl && actionEl.value && d.action !== actionEl.value) return false;
      if (recordEl && recordEl.value && d.record_type !== recordEl.value) return false;
      if (cutoff && new Date(d.created_at) < cutoff) return false;
      if (!query) return true;
      return [d.deck_name, d.actor_name, d.actor_role, d.action,
        decisionActionLabel(d.action), d.comment, d.question_front,
        recordTypeLabel(d.record_type)].join(' ').toLowerCase().indexOf(query) !== -1;
    });
  }
  function renderDecisionLogPage() {
    var recent = document.getElementById('deck-review-decision-log-recent');
    var summary = document.getElementById('deck-review-decision-summary');
    var list = document.getElementById('deck-review-decision-log');
    var showing = document.getElementById('deck-review-decision-showing');
    var more = document.getElementById('deck-review-decision-load-more');
    var actionEl = document.getElementById('deck-review-decision-action');
    if (!list) return;
    if (!isAdmin) {
      if (recent) recent.textContent = t('drDecisionLogAdminOnly',
        'Only administrators can see the full decision log.');
      empty(list, t('drDecisionLogAdminOnly',
        'Only administrators can see the full decision log.'));
      if (summary) summary.replaceChildren();
      if (showing) showing.textContent = '';
      if (more) more.hidden = true;
      return;
    }
    var rows = lastDecisionLog || [];
    if (recent) recent.textContent = t('drDecisionRecentCount',
      '{n} recent records', { n: rows.length });
    if (actionEl) {
      var selectedAction = actionEl.value;
      actionEl.replaceChildren();
      var all = document.createElement('option');
      all.value = ''; all.textContent = t('drDecisionAllActions', 'All actions');
      actionEl.appendChild(all);
      Object.keys(DECISION_ACTIONS).forEach(function (action) {
        var option = document.createElement('option');
        option.value = action;
        option.textContent = decisionActionLabel(action);
        actionEl.appendChild(option);
      });
      actionEl.value = selectedAction;
    }
    if (summary) {
      var counts = [
        ['drDecisionSummaryTotal', 'Total', rows.length],
        ['drRecordProduction', 'Production',
          rows.filter(function (d) { return d.record_type === 'production'; }).length],
        ['drRecordTest', 'Test (UAT)',
          rows.filter(function (d) { return d.record_type !== 'production'; }).length],
        ['drActionHumanOverride', 'Override',
          rows.filter(function (d) { return d.action === 'human_override'; }).length]
      ];
      summary.replaceChildren();
      counts.forEach(function (item) {
        var card = text('div', '', 'decision-log-summary-card');
        card.appendChild(text('strong', String(item[2])));
        card.appendChild(text('span', t(item[0], item[1])));
        summary.appendChild(card);
      });
    }
    var filtered = filteredDecisionRows();
    var visible = filtered.slice(0, decisionVisibleCount);
    if (!visible.length) {
      empty(list, t('drDecisionNoMatches', 'No decision records match these filters.'));
    } else {
      list.replaceChildren();
      visible.forEach(function (d) { list.appendChild(decisionRow(d, true)); });
    }
    if (showing) showing.textContent = t('drDecisionShowing',
      'Showing {shown} of {total}', { shown: visible.length, total: filtered.length });
    if (more) more.hidden = visible.length >= filtered.length;
  }
  // Decision history on the detail screen, loaded after render so a
  // slow or unavailable log never blocks the review itself. The
  // server limits rows to admins and people part of this request.
  function loadDecisionHistory(requestId, host) {
    if (!window.deckReview ||
        typeof window.deckReview.listDecisionLogForRequest !== 'function') {
      empty(host, t('drDecisionHistoryUnavailable',
        'Decision history is unavailable right now.'));
      return;
    }
    window.deckReview.listDecisionLogForRequest(requestId)
      .then(function (rows) {
        if (!selected || selected.id !== requestId) return;
        renderDecisionRows(host, rows || [], false);
      })
      .catch(function () {
        if (!selected || selected.id !== requestId) return;
        empty(host, t('drDecisionHistoryUnavailable',
          'Decision history is unavailable right now.'));
      });
  }
  var ADMIN_VIEWS = { admin: 1, invites: 1, queue: 1, decisions: 1 };
  // Clickable breadcrumb trail: Home > Review > ... > current
  // screen. The Home crumb exits Review to Decks, same as Close.
  // Admin actions ends at Admin actions; the invite form lives on
  // that screen, so it gets no crumb of its own.
  function crumbLabel(key, fb) {
    return (key ? t(key, fb) : fb).replace(/\s*›\s*$/, '');
  }
  function renderReviewBreadcrumbs(view) {
    var nav = document.getElementById('deck-review-breadcrumbs');
    if (!nav) return;
    nav.setAttribute('aria-label', t('breadcrumbLabel', 'Breadcrumb'));
    var home = ['home', 'breadcrumbHome', 'Home'];
    var review = ['main', 'drReviewBtn', 'Review'];
    var admin = ['admin', 'drReviewAdmin', 'Admin actions'];
    var trails = {
      main: [home, review],
      mine: [home, review, ['mine', 'drMyRequests', 'My requests']],
      assigned: [home, review, ['assigned', 'drAssigned', 'Decks to review']],
      admin: [home, review, admin],
      queue: [home, review, admin,
              ['queue', 'drAssignmentQueue', 'Assignment queue']],
      invites: [home, review, admin,
              ['invites', 'drInviteTracking', 'Invite tracking']],
      decisions: [home, review, admin,
              ['decisions', 'drDecisionLogTitle', 'Decision log']]
    };
    var trail = trails[view];
    if (view === 'detail') {
      trail = (trails[detailReturnView] || trails.main).slice();
      trail.push(['detail', 'breadcrumbDetail', 'Detail']);
    }
    if (!trail) trail = trails.main;
    nav.replaceChildren();
    trail.forEach(function (crumb, i) {
      if (i) nav.appendChild(text('span', '›', 'breadcrumb-sep'));
      var btn = text('a', crumbLabel(crumb[1], crumb[2]), 'breadcrumb-crumb');
      btn.href = crumb[0] === 'home' ? '#/decks'
        : crumb[0] === 'main' ? '#/review'
        : crumb[0] === 'mine' ? '#/review/my-requests'
        : crumb[0] === 'assigned' ? '#/review/decks-to-review'
        : crumb[0] === 'admin' ? '#/review/admin/assignment-queue'
        : crumb[0] === 'queue' ? '#/review/admin/assignment-queue'
        : crumb[0] === 'invites' ? '#/review/admin/invite-tracking'
        : crumb[0] === 'decisions' ? '#/review/admin/decision-log'
        : window.location.hash;
      btn.setAttribute('data-breadcrumb-view', crumb[0]);
      if (i === trail.length - 1) btn.setAttribute('aria-current', 'page');
      btn.addEventListener('click', function (e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
        e.preventDefault();
        if (crumb[0] === 'home') close();
        else if (crumb[0] !== 'detail') showView(crumb[0]);
      });
      nav.appendChild(btn);
    });
  }
  function showView(view) {
    // Item 77: every route/view change drops the previous screen's
    // errors. Same-view re-renders (language change, detail draft
    // restore) keep them, so an error being read is not wiped.
    if (view !== currentView) {
      clearReviewErrors();
      // Success (e.g. decline) shows on the return screen once;
      // the next navigation inside Review clears it instead of
      // letting it follow the user across screens.
      if (lastStatus && !lastStatus.isError) {
        if (statusCarried) { lastStatus = null; paintStatus('', false); }
        else statusCarried = true;
      }
    }
    currentView = view;
    document.getElementById('deck-review-main-view').hidden = view !== 'main';
    var adminView = document.getElementById('deck-review-admin-view');
    if (adminView) adminView.hidden = view !== 'admin';
    ['mine', 'assigned', 'invites', 'queue', 'decisions'].forEach(function (name) {
      var el = document.getElementById('deck-review-view-' + name);
      if (el) el.hidden = view !== name;
    });
    if (view !== 'detail') detailEl.hidden = true;
    // Item 57: bottom-right Close on every Review screen, main and
    // sub-screens alike; Back stays on sub-screens (and main, item 56).
    var closeRow = document.getElementById('deck-review-close-row');
    if (closeRow) closeRow.hidden = false;
    renderIntro(view);
    renderInviteDeck();
    renderReviewBreadcrumbs(view);
    syncStickyHeadHeight();
    syncReviewRoute();
  }

  function requestRow(r, assigned, showStatus) {
    var btn = text('button', '', 'deck-review-row');
    btn.type = 'button';
    var main = text('span', '', 'deck-review-row-main');
    main.appendChild(text('strong', r.deck_name));
    var meta = text('span', '', 'deck-review-row-date');
    if (showStatus) {
      meta.appendChild(text('span', statusLabel(r.status),
        'deck-review-row-status deck-review-status-text-' + r.status));
      meta.appendChild(document.createTextNode(' · '));
    }
    meta.appendChild(document.createTextNode(fmtDate(r.submitted_at)));
    main.appendChild(meta);
    btn.appendChild(main);
    btn.addEventListener('click', function () { showDetail(r, assigned); });
    return btn;
  }
  // My requests are grouped by status in plain words (Waiting for
  // reviewer, Submitted for review, then decided/closed states).
  // an unknown status gets its own group under its plain label.
  var REQUEST_GROUPS = [
    ['pending_assignment', 'drGroupWaiting', 'Waiting for reviewer'],
    ['pending_review', 'drGroupInReview', 'Submitted for review'],
    ['approved', 'drStatusApproved', 'Approved'],
    ['rejected', 'drStatusRejected', 'Rejected'],
    ['changes_requested', 'drStatusChangesRequested', 'Changes requested'],
    ['removed_from_queue', 'drStatusRemovedFromQueue', 'Removed from queue'],
    ['withdrawn', 'drStatusWithdrawn', 'Withdrawn'],
    ['revoked', 'drStatusRevoked', 'Revoked'],
    ['superseded', 'drStatusSuperseded', 'Superseded']
  ];
  function renderRequests(el, rows, assigned, emptyMsg) {
    el.replaceChildren();
    if (!rows || !rows.length) { empty(el, emptyMsg); return; }
    if (assigned) {
      // Item 69: decided decks (approved, rejected, withdrawn, etc.)
      // leave Decks to review; only pending_review stays.
      var open = rows.filter(function (r) { return r.status === 'pending_review'; });
      if (!open.length) { empty(el, emptyMsg); return; }
      open.forEach(function (r) { el.appendChild(requestRow(r, true, true)); });
      return;
    }
    var seen = {};
    REQUEST_GROUPS.forEach(function (g) {
      var groupRows = rows.filter(function (r) { return r.status === g[0]; });
      if (!groupRows.length) return;
      seen[g[0]] = true;
      var box = text('div', '', 'deck-review-status-group deck-review-status-' + g[0]);
      box.appendChild(text('h5', t(g[1], g[2]), 'deck-review-group-head'));
      groupRows.forEach(function (r) { box.appendChild(requestRow(r, false, false)); });
      el.appendChild(box);
    });
    rows.forEach(function (r) {
      if (!seen[r.status]) el.appendChild(requestRow(r, false, true));
    });
  }
  // Stored messages from before the rename say "assigned to you";
  // display maps them to the waiting wording without rewriting history.
  function notificationText(message) {
    var m = (message || "").match(/^A deck was assigned to you for review:\s*(.+)$/);
    if (m) return t('drNoteWaiting', '{name} is waiting for your review', { name: m[1] });
    m = (message || "").match(/^A deck is waiting for your review:\s*(.+)$/);
    if (m) return t('drNoteWaiting', '{name} is waiting for your review', { name: m[1] });
    return message || '';
  }
  function renderNotifications(rows) {
    var badge = document.getElementById('deck-review-notifications-badge');
    var unread = (rows || []).filter(function (n) { return !n.read_at; }).length;
    if (badge) {
      badge.hidden = unread === 0;
      badge.textContent = unread ? t('drNewCount', '{n} new', { n: unread }) : '';
    }
    notesEl.replaceChildren();
    if (!rows || !rows.length) { empty(notesEl, t('drNoNotifications', 'No notifications.')); return; }
    rows.forEach(function (n) {
      var row = text('div', '', 'deck-review-row deck-review-note' + (n.read_at ? ' is-read' : ' is-unread'));
      var main = text('span', '', 'deck-review-row-main');
      main.appendChild(text('span', notificationText(n.message)));
      main.appendChild(text('span', fmtDate(n.created_at), 'deck-review-row-date'));
      row.appendChild(main);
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
  // Draft of the open detail form, kept across re-renders (route
  // restore timers, language change) so flag/reason/attestation and a
  // shown validation error are never wiped under the reviewer.
  var detailDraft = null;
  function showDetail(r, assigned) {
    selected = r; selectedAssigned = assigned;
    if (!detailDraft || detailDraft.id !== r.id) {
      detailDraft = { id: r.id, flagged: {}, reason: '', reasonCode: '', attest: false, errorIdx: null };
    }
    var draft = detailDraft;
    detailReturnView = currentView === 'detail' ? detailReturnView : currentView;
    showView('detail');
    detailEl.hidden = false;
    var backBtn = text('button', t('drBack', '‹ Back'), 'mgmt-btn deck-review-back'); backBtn.type = 'button';
    backBtn.addEventListener('click', function () { showView(detailReturnView); });
    detailEl.replaceChildren(backBtn);
    // Summary container: deck name, submitted, status, reference ID
    // (last 8 of the content hash; the full hash stays in logs/audit,
    // never in the UI), then the decision reason when there is one.
    var summary = text('div', '', 'deck-review-summary');
    summary.appendChild(text('p', t('drDeckNameLine', 'Deck name: {name}', { name: r.deck_name }), 'deck-review-summary-name'));
    summary.appendChild(text('p', t('drSubmittedLine', 'Submitted: {date}', { date: fmtDate(r.submitted_at) }), 'deck-review-muted'));
    var statusClass = { rejected: 'deck-review-status-rejected', changes_requested: 'deck-review-status-changes-requested', removed_from_queue: 'deck-review-status-removed-from-queue', withdrawn: 'deck-review-status-withdrawn',
      approved: 'deck-review-status-approved',
      pending_review: 'deck-review-status-in-review', pending_assignment: 'deck-review-status-in-review' }[r.status] || '';
    summary.appendChild(text('p', t('drStatusOnlyLine', 'Status: {status}', { status: statusLabel(r.status) }),
      'deck-review-muted deck-review-detail-status' + (statusClass ? ' ' + statusClass : '')));
    summary.appendChild(text('p', t('drReferenceId', 'Reference ID: …{ref}', { ref: String(r.content_hash || '').slice(-8) }), 'deck-review-muted deck-review-ref'));
    summary.appendChild(text('p', t('drRecordTypeLine', 'Record type: {type}',
      { type: recordTypeLabel(r.record_type) }), 'deck-review-muted deck-review-record-type'));
    if (r.decision_reason) {
      summary.appendChild(text('p', t('drDecisionReason', 'Decision reason: {reason}', { reason: r.decision_reason }), 'deck-review-summary-reason'));
    }
    if (r.last_workflow_comment) {
      summary.appendChild(text('p', t('drLastWorkflow', 'Last workflow update ({action}): {comment}',
        { action: String(r.last_workflow_action || '').replace(/_/g, ' '), comment: r.last_workflow_comment }), 'deck-review-muted'));
    }
    detailEl.appendChild(summary);
    var historyBox = text('div', '', 'deck-review-history');
    historyBox.appendChild(text('h5', t('drDecisionHistory', 'Decision history'),
      'deck-review-group-head'));
    var historyList = text('div', '', 'deck-review-list deck-review-history-list');
    historyBox.appendChild(historyList);
    detailEl.appendChild(historyBox);
    loadDecisionHistory(r.id, historyList);
    var cards = text('div', '', 'deck-review-cards');
    var flagged = {};
    // Item 78: any flagged question blocks Approve deck content
    // until the flags are resolved (unflagged). Reject stays
    // available; flagged notes are its evidence. The button and
    // its note are created below, after the cards, so both start
    // null and this sync is safe to call from the flag toggles.
    var approveBtn = null;
    var approveBlockedNote = null;
    function syncApproveBlocked() {
      var blocked = Object.keys(flagged).length > 0;
      if (approveBtn) {
        approveBtn.disabled = blocked;
        if (blocked) approveBtn.title = t('drApproveBlockedByFlags',
          'Resolve flagged questions before approving. You can still reject.');
        else approveBtn.removeAttribute('title');
      }
      if (approveBlockedNote) approveBlockedNote.hidden = !blocked;
    }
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
        if (Object.prototype.hasOwnProperty.call(draft.flagged, idx)) {
          flagged[idx] = { front: c.front, noteEl: flagNote, errorEl: flagError };
          flagNote.value = draft.flagged[idx];
          flagNote.hidden = false;
          card.classList.add('is-flagged');
          flagBtn.setAttribute('aria-pressed', 'true');
          flagBtn.textContent = t('drFlagged', 'Flagged');
          if (draft.errorIdx === idx) {
            flagError.textContent = t('drFlagNoteIllegal',
              'Flagged-question note contains illegal characters. Use letters, numbers, spaces, and basic punctuation only.');
            flagError.hidden = false;
          }
        }
        flagNote.addEventListener('input', function () { draft.flagged[idx] = flagNote.value; });
        flagBtn.addEventListener('click', function () {
          var on = !flagged[idx];
          if (on) { flagged[idx] = { front: c.front, noteEl: flagNote, errorEl: flagError }; draft.flagged[idx] = flagNote.value; }
          else { delete flagged[idx]; delete draft.flagged[idx]; if (draft.errorIdx === idx) draft.errorIdx = null; }
          card.classList.toggle('is-flagged', on);
          flagNote.hidden = !on;
          if (!on) { flagError.hidden = true; flagError.textContent = ''; }
          flagBtn.setAttribute('aria-pressed', String(on));
          flagBtn.textContent = on ? t('drFlagged', 'Flagged') : t('drFlag', 'Flag');
          syncApproveBlocked();
          if (on) flagNote.focus();
        });
        card.append(flagBtn, flagNote, flagError);
      }
      cards.appendChild(card);
    });
    detailEl.appendChild(cards);


    function overridePanel() {
      var wrap = text('div', '', 'deck-review-workflow deck-review-override');
      wrap.appendChild(text('h5', t('drOverrideTitle', 'Override'),
        'deck-review-group-head'));
      wrap.appendChild(text('p', t('drOverrideDetailIntro',
        'Change this final outcome with a reason. The original decision remains in the append-only decision log.'),
        'deck-review-muted'));
      var outcome = document.createElement('select');
      outcome.className = 'ctrl-select deck-review-full deck-review-override-outcome';
      outcome.setAttribute('aria-label', t('drOverrideOutcome', 'Override outcome'));
      [['approved', t('drStatusApproved', 'Approved')],
       ['rejected', t('drStatusRejected', 'Rejected')],
       ['changes_requested', t('drStatusChangesRequested', 'Changes requested')]]
        .filter(function (o) { return o[0] !== r.status; })
        .forEach(function (o) {
          var op = text('option', o[1]); op.value = o[0]; outcome.appendChild(op);
        });
      var code = document.createElement('select');
      code.className = 'ctrl-select deck-review-full deck-review-override-code';
      [['', t('drOverrideReasonCode', 'Reason category (required unless approving)')],
       ['inaccurate_content', t('drReasonInaccurate', 'Inaccurate content')],
       ['junk_or_duplicate_data', t('drReasonJunk', 'Junk or duplicate data')],
       ['unclear_source', t('drReasonSource', 'Unclear source')],
       ['privacy_or_sensitive_content', t('drReasonPrivacy', 'Privacy or sensitive content')],
       ['incomplete', t('drReasonIncomplete', 'Incomplete')],
       ['not_ready', t('drReasonNotReady', 'Not ready')]].forEach(function (o) {
        var op = text('option', o[1]); op.value = o[0]; code.appendChild(op);
      });
      var reason = document.createElement('textarea');
      reason.className = 'ctrl-input deck-review-full deck-review-override-reason';
      reason.placeholder = t('drOverrideReason', 'Why is this override needed?');
      reason.rows = 3;
      var risk = document.createElement('input');
      risk.className = 'ctrl-input deck-review-full deck-review-exception-risk';
      risk.placeholder = t('exceptionRisk', 'Risk accepted');
      var owner = document.createElement('input');
      owner.className = 'ctrl-input deck-review-full deck-review-exception-owner';
      owner.placeholder = t('exceptionOwner', 'Exception owner');
      var due = document.createElement('input');
      due.type = 'date';
      due.className = 'ctrl-input deck-review-full deck-review-exception-due';
      due.setAttribute('aria-label', t('exceptionDue', 'Review or expiry date'));
      var attestLabel = text('label', '', 'deck-review-attest');
      var attest = document.createElement('input');
      attest.type = 'checkbox';
      attest.className = 'deck-review-override-attest';
      attestLabel.appendChild(attest);
      attestLabel.appendChild(text('span', t('drAttestation',
        window.deckReview.ATTESTATION_TEXT)));
      var btn = text('button', t('drOverrideSubmit', 'Override'),
        'modal-btn confirm deck-review-override-submit');
      btn.type = 'button';
      btn.addEventListener('click', async function () {
        try {
          if (outcome.value !== 'approved' && !code.value) {
            throw new Error(t('drOverrideCodeRequired', 'Choose a reason category.'));
          }
          if (!reason.value.trim()) {
            throw new Error(t('drOverrideReasonRequired', 'Add the override reason.'));
          }
          if (!attest.checked) {
            throw new Error(t('drOverrideAttestRequired', 'Attestation is required.'));
          }
          if (!risk.value.trim() || !owner.value.trim() || !due.value) {
            throw new Error(t('exceptionRequired',
              'Add the risk accepted, owner, and review date for this override.'));
          }
          var confirmed = await confirmAction(
            t('drOverrideConfirmTitle', 'Override?'),
            t('drOverrideConfirmBody',
              'This changes the current outcome to {outcome}. The original decision will remain in the append-only log.',
              { outcome: statusLabel(outcome.value) }),
            t('drOverrideSubmit', 'Override'));
          if (!confirmed) return;
          btn.disabled = true;
          await window.deckReview.overrideReview({
            requestId: r.id,
            decision: outcome.value,
            reasonCode: code.value || null,
            reason: reason.value.trim(),
            attestationAccepted: attest.checked
          });
          await window.deckReview.createException({
            requestId: r.id,
            riskAccepted: risk.value.trim(),
            owner: owner.value.trim(),
            reason: reason.value.trim(),
            reviewDue: due.value
          });
          detailDraft = null;
          setStatusKey('drOverrideDone', 'Override recorded.');
          showView('admin');
          await load();
        } catch (e) {
          // One copy only: the sticky-head status. No inline duplicate
          // above the button and no bottom-status duplicate.
          setStatus(e.message, true, true); btn.disabled = false;
        }
      });
      wrap.append(outcome, code, reason, risk, owner, due, attestLabel, btn);
      return wrap;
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
      // Decline is the reviewer's control and stays in Decks to review.
      // Unassign is the admin's control and lives in the Assignment
      // queue (renderAssignedAdmin), never on this screen.
      workflow.push(workflowControl('drDecline', 'Decline review', 'drDeclineComment', 'Why are you declining?',
        function (c) { return window.deckReview.declineReview(r.id, c); },
        'drDeclinedMsg', 'Review declined. The deck is waiting for a new reviewer.', 'assigned'));
    }
    if (!assigned && (r.status === 'pending_assignment' || r.status === 'pending_review')) {
      workflow.push(workflowControl('drWithdraw', 'Withdraw request', 'drWithdrawComment', 'Why are you withdrawing?',
        function (c) { return window.deckReview.withdrawReview(r.id, c); },
        'drWithdrawnMsg', 'Review request withdrawn.', 'mine'));
    }
    if (!assigned || r.status !== 'pending_review') {
      workflow.forEach(function (el) { detailEl.appendChild(el); });
      if (isAdmin && ['approved', 'rejected', 'changes_requested'].indexOf(r.status) !== -1) {
        detailEl.appendChild(overridePanel());
      }
      return;
    }

    var reasonCode = document.createElement('select');
    reasonCode.className = 'ctrl-select deck-review-full';
    [['', t('drReasonRequired', 'Reason category (required if rejecting or sending back)')],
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
    approveBlockedNote = text('p', t('drApproveBlockedByFlags',
      'Resolve flagged questions before approving. You can still reject.'),
      'deck-review-approve-blocked');
    approveBlockedNote.setAttribute('role', 'status');
    approveBlockedNote.hidden = true;
    var actions = text('div', '', 'modal-actions');
    ['approved', 'changes_requested', 'rejected'].forEach(function (decision) {
      var btn = text('button', decision === 'approved' ? t('drApprove', 'Approve deck content') : decision === 'changes_requested' ? t('drSendBack', 'Send back for changes') : t('drReject', 'Reject'), 'modal-btn' + (decision === 'approved' ? ' confirm' : ''));
      btn.type = 'button';
      if (decision === 'approved') approveBtn = btn;
      btn.addEventListener('click', async function () {
        btn.disabled = true;
        try {
          var flagKeys = Object.keys(flagged);
          // Item 78 guard, in case the disabled button is bypassed:
          // flagged questions must be resolved before approving.
          if (decision === 'approved' && flagKeys.length) {
            throw new Error(t('drApproveBlockedByFlags',
              'Resolve flagged questions before approving. You can still reject.'));
          }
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
              draft.errorIdx = Number(key);
              item.noteEl.focus();
              throw new Error(item.errorEl.textContent);
            }
          });
          if ((decision === 'rejected' || decision === 'changes_requested') && flagKeys.length) {
            var flagLines = flagKeys.map(function (key) {
              var item = flagged[key];
              var note = item.noteEl.value.trim();
              if (!note) throw new Error(t('drFlagNoteRequired', 'Add a short note for each flagged question before rejecting or sending back.'));
              return '- ' + item.front + ': ' + note;
            });
            finalReason += (finalReason ? '\n\n' : '') + 'Flagged questions:\n' + flagLines.join('\n');
          }
          await window.deckReview.decideReview({
            requestId: r.id, decision: decision,
            reasonCode: reasonCode.value || null,
            reason: finalReason, attestationAccepted: attest.checked,
            flags: flagKeys.map(function (key) {
              return {
                index: Number(key),
                front: flagged[key].front,
                note: flagged[key].noteEl.value.trim()
              };
            })
          });
          detailDraft = null;
          setStatusKey(decision === 'approved' ? 'drApprovedMsg' : decision === 'changes_requested' ? 'drChangesRequestedMsg' : 'drRejectedMsg', decision === 'changes_requested' ? 'Deck sent back for changes.' : 'Review ' + decision + '.');
          showView('assigned');
          await load();
        } catch (e) {
          setStatus(e.message, true);
          btn.disabled = decision === 'approved' && Object.keys(flagged).length > 0;
        }
      });
      actions.appendChild(btn);
    });
    // A restored draft may already carry flags: start blocked.
    syncApproveBlocked();
    reasonCode.value = draft.reasonCode || '';
    reason.value = draft.reason || '';
    attest.checked = !!draft.attest;
    reasonCode.addEventListener('change', function () { draft.reasonCode = reasonCode.value; });
    reason.addEventListener('input', function () { draft.reason = reason.value; });
    attest.addEventListener('change', function () { draft.attest = attest.checked; });
    detailEl.append(reasonCode, reason, attestLabel, approveBlockedNote, actions);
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
      row.appendChild(text('span', (inv.deck_name || t('drNoDeck', 'No deck')) + ' · ' + fmtDate(inv.sent_at) + ' · ' + inv.status + ' · ' + recordTypeLabel(inv.record_type)));
      var btn = text('button', t('drResend', 'Resend'), 'mgmt-btn'); btn.type = 'button';
      adminGate(btn);
      btn.addEventListener('click', async function () {
        btn.disabled = true;
        try {
          await window.deckReview.inviteReviewer({
            email: inv.email, subjectScope: inv.subject_scope,
            qualificationBasis: inv.qualification_basis, deckName: null,
            recordType: inv.record_type || 'test'
          });
          setStatusKey('drInviteResent', 'Invite resent to {email}.', false, { email: inv.email });
          await load();
        } catch (e) { setStatus(e.message, true); btn.disabled = !isAdmin; }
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
      var row = text('div', '', 'deck-review-row deck-review-queue-row');
      row.appendChild(text('strong', r.deck_name));
      row.appendChild(text('span', t('drWaitingAssignment', 'Waiting for assignment') + ' · ' + fmtDate(r.submitted_at)));
      var select = document.createElement('select');
      select.className = 'ctrl-select deck-review-full';
      (reviewers || []).filter(function (rev) { return rev.user_id !== r.requester_id; })
        .forEach(function (rev) {
          var op = text('option', rev.display_name || rev.email || t('drReviewerFallback', 'Reviewer'));
          op.value = rev.user_id; select.appendChild(op);
        });
      if (!select.options.length) {
        var op = text('option', t('drNoReviewers', 'No active reviewers')); op.value = ''; select.appendChild(op);
      }
      var btn = text('button', t('drAssignReviewer', 'Assign reviewer'), 'modal-btn confirm'); btn.type = 'button';
      adminGate(select); adminGate(btn);
      btn.addEventListener('click', async function () {
        btn.disabled = true;
        try {
          await window.deckReview.assignReviewer(r.id, select.value);
          setStatusKey('drReviewerAssigned', 'Reviewer assigned for {name}.', false, { name: r.deck_name });
          await load();
        } catch (e) { setStatus(e.message, true); btn.disabled = !isAdmin; }
      });
      row.append(select, btn);
      // Admin remove-from-queue: comment required; the server
      // closes the pending assignment and logs the removal.
      var removeComment = document.createElement('input');
      removeComment.className = 'ctrl-input deck-review-full deck-review-workflow-comment deck-review-remove-comment';
      removeComment.placeholder = t('drRemoveFromQueueComment', 'Why are you removing this deck from the queue?');
      var removeErr = text('p', '', 'deck-review-flag-error');
      removeErr.setAttribute('role', 'alert');
      removeErr.hidden = true;
      var removeBtn = text('button', t('drRemoveFromQueue', 'Remove from queue'), 'modal-btn');
      removeBtn.type = 'button';
      adminGate(removeComment); adminGate(removeBtn);
      removeBtn.addEventListener('click', async function () {
        removeErr.hidden = true; removeErr.textContent = '';
        try {
          window.deckReview.validateReviewField(removeComment.value,
            t('drRemoveFromQueue', 'Remove from queue'));
        } catch (e) {
          removeErr.textContent = removeComment.value.trim()
            ? e.message : t('drCommentRequired', 'Add a short comment first.');
          removeErr.hidden = false;
          setStatus(removeErr.textContent, true);
          removeComment.focus();
          return;
        }
        removeBtn.disabled = true;
        try {
          if (!window.deckReview || typeof window.deckReview.removeReviewFromQueue !== 'function') {
            throw new Error(t('drRemoveFromQueueUnavailable',
              'Removing a deck from the queue is not available yet.'));
          }
          await window.deckReview.removeReviewFromQueue(r.id, removeComment.value.trim());
          setStatusKey('drRemovedFromQueueMsg', 'Deck removed from the assignment queue.');
          await load();
        } catch (e) { setStatus(e.message, true); removeBtn.disabled = !isAdmin; }
      });
      row.append(removeComment, removeErr, removeBtn);
      queueEl.appendChild(row);
    });
  }
  // Admin-only: assigned pending reviews with the unassign control.
  // Comment required, same validation as the other workflow controls.
  function renderAssignedAdmin(rows, reviewers) {
    if (!assignedAdminEl) return;
    assignedAdminEl.replaceChildren();
    if (!rows || !rows.length) { empty(assignedAdminEl, t('drNoAssignedReviews', 'No assigned reviews right now.')); return; }
    var names = {};
    (reviewers || []).forEach(function (rev) {
      names[rev.user_id] = rev.display_name || rev.email || '';
    });
    rows.forEach(function (r) {
      var row = text('div', '', 'deck-review-row deck-review-assigned-admin-row');
      row.appendChild(text('strong', r.deck_name));
      // Item 78: show the real reviewer name or email when one is
      // known. With neither, omit the line's reviewer segment
      // instead of the duplicated placeholder "Reviewer: Reviewer".
      var reviewerName = String(names[r.reviewer_id] || r.reviewer_name ||
        r.reviewer_email || '').trim();
      var placeholders = [t('drReviewerFallback', 'Reviewer'), t('drReviewer', 'Reviewer')];
      if (placeholders.some(function (ph) {
        return reviewerName.toLowerCase() === String(ph).trim().toLowerCase();
      })) reviewerName = '';
      row.appendChild(text('span',
        (reviewerName
          ? t('drReviewerLine', 'Reviewer: {name}', { name: reviewerName }) + ' · '
          : '') + fmtDate(r.submitted_at)));
      // Item 79: no reviewer assigned yet, so there is nobody to
      // unassign: hide the comment input and button for this row.
      // A reviewer_id with no known name still counts as assigned.
      if (!r.reviewer_id && !reviewerName) {
        assignedAdminEl.appendChild(row);
        return;
      }
      var comment = document.createElement('input');
      comment.className = 'ctrl-input deck-review-full deck-review-workflow-comment';
      comment.placeholder = t('drUnassignComment', 'Why are you unassigning?');
      var err = text('p', '', 'deck-review-flag-error');
      err.setAttribute('role', 'alert');
      err.hidden = true;
      var btn = text('button', t('drUnassign', 'Unassign reviewer'), 'modal-btn');
      btn.type = 'button';
      adminGate(comment); adminGate(btn);
      btn.addEventListener('click', async function () {
        err.hidden = true; err.textContent = '';
        try {
          window.deckReview.validateReviewField(comment.value, t('drUnassign', 'Unassign reviewer'));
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
          await window.deckReview.unassignReview(r.id, comment.value.trim());
          setStatusKey('drUnassignedMsg', 'Reviewer unassigned. The deck is back in the assignment queue.');
          await load();
        } catch (e) { setStatus(e.message, true); btn.disabled = !isAdmin; }
      });
      row.append(comment, err, btn);
      assignedAdminEl.appendChild(row);
    });
  }

  function renderClosedAdmin(rows) {
    if (!closedAdminEl) return;
    closedAdminEl.replaceChildren();
    if (!isAdmin) {
      empty(closedAdminEl, t('drOverrideAdminOnly',
        'Only administrators can override a decision.'));
      return;
    }
    if (!rows || !rows.length) {
      empty(closedAdminEl, t('drNoClosedReviews', 'No closed reviews to override.'));
      return;
    }
    rows.forEach(function (r) {
      closedAdminEl.appendChild(requestRow(r, false, true));
    });
  }
  function renderExceptions(rows) {
    var list = document.getElementById('deck-review-exception-list');
    var status = document.getElementById('deck-review-exception-status');
    if (!list) return;
    list.replaceChildren();
    rows = Array.isArray(rows) ? rows : [];
    var expired = rows.filter(function (x) { return x.status === 'expired'; });
    if (status) status.textContent = expired.length
      ? t('exceptionExpiredCount', '{n} expired exception(s) need attention.', { n: expired.length }) : '';
    if (!rows.length) { empty(list, t('exceptionEmpty', 'No exceptions recorded.')); return; }
    rows.forEach(function (x) {
      var row = text('div', '', 'deck-review-row exception-row' +
        (x.status === 'expired' ? ' is-expired' : ''));
      row.appendChild(text('strong',
        (x.deck_name || '') + ' — ' + x.status + ' · ' + x.risk_accepted));
      row.appendChild(text('span',
        [x.owner, x.review_due, x.reason].filter(Boolean).join(' · '),
        'deck-review-decision-comment'));
      if (isAdmin && x.status !== 'closed') {
        var closeBtn = text('button', t('exceptionClose', 'Close exception'), 'mgmt-btn exception-close-btn');
        closeBtn.type = 'button';
        closeBtn.addEventListener('click', async function () {
          var reason = window.prompt(t('exceptionCloseReason', 'Why is this exception closing?'));
          if (!reason || !reason.trim()) return;
          await window.deckReview.closeException(x.id, reason.trim());
          setStatusKey('exceptionClosed', 'Exception closed.'); await load();
        });
        var renewBtn = text('button', t('exceptionRenew', 'Renew 30 days'), 'mgmt-btn exception-renew-btn');
        renewBtn.type = 'button';
        renewBtn.addEventListener('click', async function () {
          var reason = window.prompt(t('exceptionRenewReason', 'Why is this exception being renewed?'));
          if (!reason || !reason.trim()) return;
          var d = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
          await window.deckReview.renewException(x.id, d, reason.trim());
          setStatusKey('exceptionRenewed', 'Exception renewed.'); await load();
        });
        row.append(closeBtn, renewBtn);
      }
      list.appendChild(row);
    });
  }
  async function loadExceptions() {
    if (!isAdmin || !window.deckReview.listExceptionsAdmin) { renderExceptions([]); return; }
    try { renderExceptions(await window.deckReview.listExceptionsAdmin()); }
    catch (e) { renderExceptions([]); }
  }
  async function load() {
    if (!window.deckReview) throw new Error(t('drUnavailable', 'Deck review module did not load.'));
    var deck = currentDeck();
    renderCurrentDeck(deck);
    renderIntro();
    renderReviewBreadcrumbs(currentView);
    isAdmin = false;
    // Admin status can be unknown (not false) while sign-in, profile,
    // or consent is still loading, especially on the mobile deep link.
    // A thrown check is retried briefly; only a completed false answer
    // may bounce an admin view or show the admins-only message.
    var adminKnown = !window.deckReview.isReviewerInviteAdmin;
    var maxAttempts = ADMIN_VIEWS[currentView] ? 6 : 1;
    for (var attempt = 0; attempt < maxAttempts && !adminKnown; attempt++) {
      try {
        isAdmin = await window.deckReview.isReviewerInviteAdmin();
        adminKnown = true;
      } catch (e) {
        if (attempt < maxAttempts - 1) await new Promise(function (r) { setTimeout(r, 400); });
      }
    }
    if (!adminKnown && ADMIN_VIEWS[currentView]) {
      // Still unknown: keep the intent, show main without the
      // admins-only error, and retry when cloud hydration finishes.
      pendingAdminView = currentView;
      showView('main');
      setStatusKey('drLoading', 'Loading deck review\u2026');
      return;
    }
    if (adminKnown) pendingAdminView = null;
    // Admin actions is visible to non-admins read-only (item 73):
    // the invite form shows with its controls disabled. Admin data
    // (reviewers, invites, queue, assigned-admin) is still only
    // fetched for admins below, so invite emails and the queue
    // never load for a non-admin; the server enforces this too.
    var inviteSec = document.getElementById('deck-review-invite-section');
    if (inviteSec) inviteSec.hidden = false;
    applyAdminReadOnly();
    loadAccessMatrixYou();
    loadPrivacyEmailStatus();
    loadExceptions();
    var results = await Promise.all([
      isAdmin ? window.deckReview.listAssignableReviewers(null) : Promise.resolve([]),
      window.deckReview.listMyReviewRequests(),
      window.deckReview.listAssignedReviewRequests(),
      window.deckReview.listNotifications(),
      isAdmin ? window.deckReview.listReviewerInvites() : Promise.resolve([]),
      isAdmin ? window.deckReview.listUnassignedReviewRequests() : Promise.resolve([]),
      isAdmin && window.deckReview.listAssignedReviewsAdmin
        ? window.deckReview.listAssignedReviewsAdmin() : Promise.resolve([]),
      isAdmin && window.deckReview.listDecisionLogAdmin
        ? window.deckReview.listDecisionLogAdmin(500).catch(function () { return []; })
        : Promise.resolve(null),
      isAdmin && window.deckReview.listClosedReviewsAdmin
        ? window.deckReview.listClosedReviewsAdmin().catch(function () { return []; })
        : Promise.resolve([])
    ]);
    lastReviewers = results[0]; lastMine = results[1]; lastAssigned = results[2]; lastNotes = results[3]; lastInvites = results[4]; lastQueue = results[5]; lastAssignedAdmin = results[6]; lastClosedAdmin = results[8];
    renderRequests(mineEl, results[1], false, t('drNoMine', 'No requests submitted yet.'));
    renderRequests(assignedEl, results[2], true, t('drNoAssigned', 'No decks to review right now.'));
    renderNotifications(results[3]);
    renderInvites(results[4]);
    renderQueue(results[5], results[0]);
    renderAssignedAdmin(results[6], results[0]);
    renderClosedAdmin(results[8]);
    lastDecisionLog = isAdmin ? (results[7] || []) : null;
    renderDecisionLogPage();
    refreshPendingBadge();
    if (pendingDetailId) {
      var wanted = pendingDetailId;
      pendingDetailId = null;
      var pools = [[results[2], true], [results[1], false]];
      var found = null, foundAssigned = false;
      pools.forEach(function (pool) {
        (pool[0] || []).forEach(function (r) {
          if (!found && r.id === wanted) { found = r; foundAssigned = pool[1]; }
        });
      });
      if (found) showDetail(found, foundAssigned);
      else showView(detailReturnView);
    }
  }
  // Playback bar is hidden while Review is open (item 55): it reads
  // the last loaded deck, which is wrong in Review. A body class (not
  // inline display like AI Governance uses) so the two never fight:
  // leaving Review for Governance keeps Governance's inline hide, and
  // leaving Governance restores the bar only when Review is closed.
  // Insights keeps the bar; it reads Insights items.
  function syncPlaybackVisibility() {
    document.body.classList.toggle('review-open',
      modal.classList.contains('visible'));
  }
  function open(view) {
    clearRestoreCover();
    routeActive = true;
    showView(view || 'main');
    setProgress(null);
    modal.classList.add('visible');
    syncPlaybackVisibility();
    modal.setAttribute('aria-hidden', 'false');
    setStatusKey('drLoading', 'Loading deck review…');
    load().then(function () {
      if (lastStatus && lastStatus.key === 'drLoading') setStatus('');
    }).catch(function (e) { setStatus(e.message, true); });
  }
  // Neutral submit wait state (item 39): steps check off as real phases
  // complete. No percentages, no AI names, and the last step only
  // checks after the server has answered and the reload finishes.
  var PROGRESS_STEPS = ['checking', 'preparing', 'almost'];
  var lastProgressStep = 'checking';
  function setProgress(step) {
    var el = document.getElementById('deck-review-progress');
    if (!el) return;
    if (!step) { el.hidden = true; return; }
    el.hidden = false;
    if (PROGRESS_STEPS.indexOf(step) !== -1) lastProgressStep = step;
    var active = PROGRESS_STEPS.indexOf(step === 'error' ? lastProgressStep : step);
    el.querySelectorAll('[data-progress-step]').forEach(function (li) {
      var idx = PROGRESS_STEPS.indexOf(li.getAttribute('data-progress-step'));
      li.classList.toggle('is-done', step === 'done' || idx < active);
      li.classList.toggle('is-active', step !== 'done' && step !== 'error' && idx === active);
      li.classList.toggle('is-error', step === 'error' && idx === active);
    });
  }
  function hideModal() {
    clearReviewErrors();
    clearRestoreCover();
    var wasVisible = modal.classList.contains('visible');
    modal.classList.remove('visible');
    syncPlaybackVisibility();
    modal.setAttribute('aria-hidden', 'true');
    // Boot/view-mode sync calls this before restore runs; clearing the
    // route then would erase a refresh/deep-link hash before it is read.
    if (wasVisible || routeActive) clearReviewRoute();
  }
  function close() {
    hideModal();
    var decksBtn = document.querySelector('.seg-btn[data-mode="lists"]');
    if (decksBtn && !decksBtn.classList.contains('active')) decksBtn.click();
    if (window.location.hash !== '#/decks') {
      try { window.history.replaceState(null, '', '#/decks'); } catch (e) { /* hash stays */ }
    }
    refreshPendingBadge();
  }
  async function refreshPendingBadge() {
    var badge = document.getElementById('pending-review-badge');
    var countEl = document.getElementById('pending-review-count');
    if (!badge || !window.deckReview || !window.cloudSync || !window.cloudSync.isAuthenticated()) {
      if (badge) badge.hidden = true;
      ['mobile-nav-review-badge', 'mobile-nav-review-count'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.hidden = true;
      });
      return;
    }
    try {
      var n = await window.deckReview.countAssignedPendingReviews();
      if (countEl) countEl.textContent = String(n);
      badge.hidden = !(n > 0);
      ['mobile-nav-review-badge', 'mobile-nav-review-count'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) { el.textContent = String(n); el.hidden = !(n > 0); }
      });
      badge.setAttribute('aria-label', n + ' pending review' + (n === 1 ? '' : 's'));
    } catch (e) { badge.hidden = true; }
  }
  window.openDeckReview = open;
  window.refreshPendingReviewBadge = refreshPendingBadge;
  var badgeBtn = document.getElementById('pending-review-badge');
  if (badgeBtn) badgeBtn.addEventListener('click', function (e) {
    // Review is a link (#/review): modified clicks open a new tab;
    // plain clicks open in place so open() owns the route.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
    e.preventDefault();
    open('assigned');
  });
  // The main header stays visible above the Review sheet, so its nav
  // must exit Review like the home crumb and Close do. hideModal only:
  // the clicked nav handler still sets the destination view. Settings
  // and account stay usable without leaving Review.
  document.querySelectorAll(
    '.top-sticky-bar .seg-btn[data-mode], .top-sticky-bar #qbank-open-btn, .mobile-nav-item[data-mode]'
  ).forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
      if (modal.classList.contains('visible')) hideModal();
    });
  });
  window.addEventListener('resize', syncStickyHeadHeight);
  window.addEventListener('cloud-signed-out', function () {
    restoreRoute = null;
    pendingDetailId = null;
    pendingAdminView = null;
    hideModal();
    refreshPendingBadge();
  });
  window.addEventListener('cloud-hydrated', refreshPendingBadge);
  window.addEventListener('cloud-hydrated', function () {
    if (pendingAdminView && modal.classList.contains('visible')) {
      var view = pendingAdminView;
      pendingAdminView = null;
      open(view);
    }
  });
  refreshPendingBadge();
  syncReviewButtonVisibility();
  if (window.subscribe) {
    window.subscribe(function (next, prev) {
      if (next.viewMode !== prev.viewMode) syncReviewButtonVisibility();
    });
  }
  window.addEventListener('language-changed', function () {
    var deck = currentDeck();
    renderCurrentDeck(deck);
    renderIntro();
    applyAdminReadOnly();
    syncStickyHeadHeight();
    if (lastStatus && lastStatus.key) {
      paintStatus(t(lastStatus.key, lastStatus.fb, lastStatus.vars), lastStatus.isError, lastStatus.topOnly);
    }
    if (lastMine) renderRequests(mineEl, lastMine, false, t('drNoMine', 'No requests submitted yet.'));
    if (lastAssigned) renderRequests(assignedEl, lastAssigned, true, t('drNoAssigned', 'No decks to review right now.'));
    if (lastNotes) renderNotifications(lastNotes);
    if (lastInvites) renderInvites(lastInvites);
    if (lastQueue) renderQueue(lastQueue, lastReviewers);
    if (lastAssignedAdmin) renderAssignedAdmin(lastAssignedAdmin, lastReviewers);
    if (lastClosedAdmin) renderClosedAdmin(lastClosedAdmin);
    renderDecisionLogPage();
    if (selected && !detailEl.hidden) showDetail(selected, selectedAssigned);
  });
  ['deck-review-decision-search', 'deck-review-decision-action',
   'deck-review-decision-record', 'deck-review-decision-date'].forEach(function (id) {
    var control = document.getElementById(id);
    if (!control) return;
    control.addEventListener(control.tagName === 'INPUT' ? 'input' : 'change', function () {
      decisionVisibleCount = 20;
      renderDecisionLogPage();
    });
  });
  function downloadAuditPackage(recordType, btn) {
    var status = document.getElementById('deck-review-export-status');
    if (!window.deckReview || typeof window.deckReview.exportAuditPackage !== 'function') return;
    btn.disabled = true;
    if (status) status.textContent = t('drExportAuditWorking', 'Building signed audit package…');
    window.deckReview.exportAuditPackage(recordType).then(function (pkg) {
      var blob = new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'vault-recall-audit-' + recordType + '-' +
        new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      if (status) status.textContent = t('drExportAuditDone',
        'Audit package downloaded. The export itself was recorded in the decision log.');
    }).catch(function (e) {
      if (status) status.textContent = (e && e.message) || t('drExportAuditFailed', 'Audit export failed.');
    }).then(function () { btn.disabled = false; });
  }
  [['deck-review-auditor-grant', true],
   ['deck-review-auditor-revoke', false]].forEach(function (pair) {
    var btn = document.getElementById(pair[0]);
    if (!btn) return;
    btn.addEventListener('click', async function () {
      var emailEl = document.getElementById('deck-review-auditor-email');
      var statusEl = document.getElementById('deck-review-auditor-status');
      btn.disabled = true;
      try {
        await window.deckReview.setAuditorAccess(emailEl.value, pair[1]);
        if (statusEl) statusEl.textContent = pair[1]
          ? t('auditAccessGranted', 'Auditor access granted.')
          : t('auditAccessRevoked', 'Auditor access revoked.');
        if (window.refreshAuditAccess) window.refreshAuditAccess();
      } catch (e) {
        if (statusEl) statusEl.textContent = (e && e.message) ||
          t('auditAccessFailed', 'Auditor access could not be updated.');
      } finally { btn.disabled = !isAdmin; }
    });
  });
  [['deck-review-export-test', 'test'],
   ['deck-review-export-production', 'production']].forEach(function (pair) {
    var btn = document.getElementById(pair[0]);
    if (btn) btn.addEventListener('click', function () { downloadAuditPackage(pair[1], btn); });
  });
  var decisionMore = document.getElementById('deck-review-decision-load-more');
  if (decisionMore) decisionMore.addEventListener('click', function () {
    decisionVisibleCount += 20;
    renderDecisionLogPage();
  });
  modal.querySelectorAll('[data-review-view]').forEach(function (btn) {
    btn.addEventListener('click', function () { showView(btn.getAttribute('data-review-view')); });
  });
  modal.querySelectorAll('[data-review-back]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      showView(btn.getAttribute('data-review-back') || 'main');
    });
  });
  openBtn.addEventListener('click', function () { open('main'); });
  document.getElementById('deck-review-close').addEventListener('click', close);
  var mainBackBtn = document.getElementById('deck-review-main-back');
  if (mainBackBtn) mainBackBtn.addEventListener('click', close);
  modal.addEventListener('click', function (e) { if (e.target === modal) close(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && modal.classList.contains('visible')) close();
  });


  // Access matrix: basic roles only. The server RPC reports the
  // signed-in user's role from reviewer_invite_admins and
  // deck_reviewers; the table above it is documentation, and every
  // action is still enforced server-side.
  async function loadAccessMatrixYou() {
    var el = document.getElementById('deck-review-access-matrix-you');
    if (!el) return;
    var role = isAdmin ? 'admin' : 'user';
    var c = window.supabaseClient;
    if (c && typeof c.rpc === 'function') {
      try {
        var res = await c.rpc('get_my_access_capabilities');
        if (!res.error && res.data && res.data.role) role = res.data.role;
      } catch (e) { /* fall back to admin check above */ }
    }
    var label = role === 'admin' ? t('drAccessAdmin', 'Admin')
      : role === 'auditor' ? t('auditAccessRole', 'Auditor')
      : role === 'reviewer' ? t('drAccessReviewer', 'Reviewer')
      : t('drAccessUser', 'User');
    el.textContent = t('drAccessYou', 'Your access: {role}', { role: label });
  }

  // Privacy policy email: admin triggers one notification per policy
  // version. The Edge Function enforces admin, version match, and
  // duplicate prevention; this only calls it and shows status.
  var PRIVACY_POLICY_VERSION = '2026-12.5';
  var privacyEmailBtn = document.getElementById('deck-review-privacy-email-submit');
  var privacyEmailStatus = document.getElementById('deck-review-privacy-email-status');
  function setPrivacyEmailStatus(msg) {
    if (privacyEmailStatus) privacyEmailStatus.textContent = msg || '';
  }
  async function loadPrivacyEmailStatus() {
    if (!privacyEmailStatus || !isAdmin) return;
    var c = window.supabaseClient;
    if (!c || typeof c.rpc !== 'function') return;
    try {
      var res = await c.rpc('get_privacy_policy_notification_status');
      if (res.error) throw res.error;
      if (!res.data) {
        setPrivacyEmailStatus(t('drPrivacyEmailNone', 'No privacy policy email has been sent yet.'));
        return;
      }
      setPrivacyEmailStatus(t('drPrivacyEmailStatus',
        'Last privacy email: version {version}, {status}, {sent} sent, {failed} failed.',
        { version: res.data.policyVersion, status: res.data.status,
          sent: res.data.sentCount, failed: res.data.failedCount }));
    } catch (e) { /* status is best effort; sending still enforces server-side */ }
  }
  if (privacyEmailBtn) privacyEmailBtn.addEventListener('click', async function () {
    privacyEmailBtn.disabled = true;
    setPrivacyEmailStatus(t('drPrivacyEmailSending', 'Sending privacy policy email…'));
    try {
      var c = window.supabaseClient;
      if (!c) throw new Error('Supabase client unavailable.');
      var sessionRes = await c.auth.getSession();
      var token = sessionRes && sessionRes.data && sessionRes.data.session &&
        sessionRes.data.session.access_token;
      if (!token) throw new Error(t('drSignInFirst', 'Sign in before submitting a deck for review.'));
      var base = c.supabaseUrl || window.SUPABASE_URL;
      if (!base) throw new Error('Supabase URL missing.');
      var res = await fetch(base.replace(/\/$/, '') + '/functions/v1/notify-privacy-policy', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
        body: JSON.stringify({ policy_version: PRIVACY_POLICY_VERSION })
      });
      var data = await res.json().catch(function () { return null; });
      if (!res.ok) throw new Error((data && data.error) || 'Privacy email failed.');
      if (data.alreadyNotified) {
        setPrivacyEmailStatus(t('drPrivacyEmailAlready',
          'Privacy policy {version} was already emailed ({sent} sent).',
          { version: data.policyVersion, sent: data.sentCount }));
      } else if (data.failedCount > 0) {
        setPrivacyEmailStatus(t('drPrivacyEmailPartial',
          'Privacy policy {version}: {sent} sent, {failed} failed. Click again to retry the failures.',
          { version: data.policyVersion, sent: data.sentCount, failed: data.failedCount }));
      } else {
        setPrivacyEmailStatus(t('drPrivacyEmailDone',
          'Privacy policy {version} emailed to {sent} of {total} accounts.',
          { version: data.policyVersion, sent: data.sentCount, total: data.recipientCount }));
      }
    } catch (e) {
      setPrivacyEmailStatus(e.message);
    }
    privacyEmailBtn.disabled = !isAdmin;
  });

  var inviteBtn = document.getElementById('deck-review-invite-submit');
  function inviteRecordType() {
    var prod = document.getElementById('deck-review-invite-record-production');
    return prod && prod.checked ? 'production' : 'test';
  }
  function resetInviteRecordType() {
    var test = document.getElementById('deck-review-invite-record-test');
    var prod = document.getElementById('deck-review-invite-record-production');
    if (test) test.checked = true;
    if (prod) prod.checked = false;
  }
  // Production confirmation on the shared confirm modal. Cancelling
  // returns the toggle to Test, so a production record is always a
  // deliberate, confirmed choice.
  function confirmProduction() {
    return new Promise(function (resolve) {
      var message = t('drProductionConfirmBody',
        'This invite, assignment, and final decision will be stamped Production and will count in public totals. Continue?');
      if (typeof window.showConfirm !== 'function') {
        resolve(window.confirm(message));
        return;
      }
      var settled = false;
      var cancel = document.getElementById('confirm-modal-cancel');
      function done(v) {
        if (!settled) { settled = true; resolve(v); }
      }
      if (cancel) cancel.addEventListener('click', function onCancel() {
        cancel.removeEventListener('click', onCancel); done(false);
      });
      window.showConfirm(
        t('drProductionConfirmTitle', 'Production record?'), message,
        t('drProductionConfirmBtn', 'Use Production'),
        function () { done(true); });
    });
  }

  function confirmAction(title, message, buttonLabel) {
    return new Promise(function (resolve) {
      if (typeof window.showConfirm !== 'function') {
        resolve(window.confirm(message));
        return;
      }
      var settled = false;
      var cancel = document.getElementById('confirm-modal-cancel');
      function done(v) {
        if (!settled) { settled = true; resolve(v); }
      }
      if (cancel) cancel.addEventListener('click', function onCancel() {
        cancel.removeEventListener('click', onCancel); done(false);
      });
      window.showConfirm(title, message, buttonLabel,
        function () { done(true); });
    });
  }
  function fieldError(id, msg) {
    var el = document.getElementById(id);
    if (el) { el.textContent = msg || ''; el.hidden = !msg; }
  }
  if (inviteBtn) inviteBtn.addEventListener('click', async function () {
    fieldError('deck-review-invite-email-error', '');
    fieldError('deck-review-invite-scope-error', '');
    fieldError('deck-review-invite-basis-error', '');
    // Item 58: reviewer email required and validated first, inline,
    // before subject area or qualification basis errors can show.
    var inviteEmail = (document.getElementById('deck-review-invite-email').value || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inviteEmail)) {
      fieldError('deck-review-invite-email-error',
        t('drReviewerEmailRequired', 'Enter a valid reviewer email.'));
      document.getElementById('deck-review-invite-email').focus();
      return;
    }
    var recordType = inviteRecordType();
    var scopeValue = (document.getElementById('deck-review-invite-scope').value || '').trim();
    if (recordType === 'production' &&
        (!scopeValue || scopeValue.toLowerCase() === 'testing')) {
      fieldError('deck-review-invite-scope-error',
        t('drProductionScopeRequired', 'Production invites need a subject area.'));
      document.getElementById('deck-review-invite-scope').focus();
      return;
    }
    try {
      window.deckReview.validateReviewField(scopeValue || 'testing', 'Subject area');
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
    if (recordType === 'production' && !await confirmProduction()) {
      resetInviteRecordType();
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
        deckName: deck.name,
        recordType: recordType
      });
      try {
        await window.deckReview.submitDeckForReview({
          deckId: deckId, reviewerId: invited.reviewer_id,
          deckName: deck.name, cards: deck.cards,
          recordType: recordType
        });
        setStatusKey('drInviteSentAssigned', 'Invite sent and deck assigned for review.');
      } catch (assignErr) {
        setStatusKey('drInviteAssignFailed', 'Invite sent, but assigning the deck failed: {error}', true, { error: assignErr.message });
      }
      await load();
    } catch (e) { setStatus(e.message, true); }
    inviteBtn.disabled = !isAdmin;
  });
  submitBtn.addEventListener('click', async function () {
    submitBtn.disabled = true;
    setProgress('checking');
    try {
      if (!window.cloudSync || !window.cloudSync.isAuthenticated()) throw new Error(t('drSignInFirst', 'Sign in before submitting a deck for review.'));
      // Name gate first: a blank-name account never syncs, so checking
      // sync first would mask the actionable name message.
      if (typeof window.cloudSync.hasValidProfileName === 'function' &&
          !window.cloudSync.hasValidProfileName()) {
        throw new Error(t('drNameGate', 'Add your first and last name to finish setting up your account before using review.'));
      }
      if (typeof window.serializeGrid === 'function') window.serializeGrid();
      await window.cloudSync.flushPending();
      var deck = currentDeck();
      var deckId = window.cloudSync.getDeckId && window.cloudSync.getDeckId(deck.internalName);
      if (!deckId) throw new Error(t('drNotSynced', 'This deck has not synced yet. Wait for sync to finish, then try again.'));
      var submitted = await window.deckReview.submitDeckForReview({
        deckId: deckId, reviewerId: null,
        deckName: deck.name, cards: deck.cards
      }, setProgress);
      var requestId = submitted && (submitted.id || (submitted.request && submitted.request.id));
      var notifyNote = '';
      if (requestId && window.deckReview.notifyReviewAdmin) {
        try { await window.deckReview.notifyReviewAdmin(requestId); }
        catch (notifyErr) { notifyNote = ' Admin notification failed: ' + notifyErr.message; }
      }
      setStatus(t('drSubmittedAssign', 'Deck submitted. An admin will assign a reviewer.') + notifyNote, !!notifyNote);
      await load();
      setProgress('done');
    } catch (e) { setProgress('error'); setStatus(e.message, true); }
    submitBtn.disabled = false;
  });

  // Refresh / deep-link restore (item 48). The admin email link
  // #/review-queue still opens the Assignment queue; every review
  // view now has its own hash (see parseReviewRoute). If signed out,
  // or the profile name gate is not satisfied yet, the intent is kept
  // and honored when cloud hydration finishes after sign-in. Admin
  // views still bounce to main for non-admins inside load().
  function maybeRestoreReviewRoute() {
    var route = parseReviewRoute(window.location.hash) || restoreRoute;
    if (!route) return;
    if (modal.classList.contains('visible') && routeActive &&
        window.location.hash.indexOf('#/review') === 0 &&
        !restoreRoute) {
      // Already on this view/detail (boot timers and cloud-hydrated
      // re-fire restore): do not reopen and wipe the form.
      if (route.view === currentView &&
          (route.view !== 'detail' || (selected && selected.id === route.id))) {
        // Item 65: even when already on this detail, an old-order hash
        // (#/review/detail/<id>/my-requests) must rewrite to breadcrumb
        // order instead of staying in the address bar.
        if (route.view === 'detail') { detailReturnView = route.from; syncReviewRoute(); }
        return;
      }
      // Hash edited by hand while open: follow it.
      if (route.view === 'detail') {
        detailReturnView = route.from;
        pendingDetailId = route.id;
        open(route.from);
      } else if (route.view !== currentView) {
        open(route.view);
      }
      return;
    }
    if (!window.cloudSync || !window.cloudSync.isAuthenticated()) {
      restoreRoute = route;
      return;
    }
    if (typeof window.cloudSync.hasValidProfileName === 'function' &&
        !window.cloudSync.hasValidProfileName()) {
      restoreRoute = route;
      return;
    }
    restoreRoute = null;
    if (route.view === 'detail') {
      detailReturnView = route.from;
      pendingDetailId = route.id;
      suppressRouteSync = true;
      open(route.from);
      suppressRouteSync = false;
      syncReviewRoute(); // writes the detail hash back (selected not set yet: from-view hash until load finds it)
      // Keep the detail hash in the URL while load() runs so a second
      // refresh during loading still restores the same detail.
      try {
        window.history.replaceState(null, '',
          detailHash(route.id, route.from));
      } catch (e) { /* hash stays */ }
    } else {
      open(route.view);
    }
  }
  window.addEventListener('hashchange', maybeRestoreReviewRoute);
  window.addEventListener('cloud-hydrated', maybeRestoreReviewRoute);
  [0, 500, 1500, 3000].forEach(function (ms) {
    setTimeout(maybeRestoreReviewRoute, ms);
  });
  // Real sign-in hydration can take longer than the boot timers above,
  // and if a hydration query fails cloud-sync never dispatches
  // cloud-hydrated, so neither path would ever restore the view.
  // Poll while a review hash is waiting and the sheet is not open yet;
  // stops as soon as restore opens it, the hash goes away, or ~30s pass
  // (signed-out deep link: intent stays in restoreRoute for sign-in).
  var restorePolls = 0;
  var restorePoll = setInterval(function () {
    restorePolls++;
    if (restorePolls > 60 || modal.classList.contains('visible') ||
        (!parseReviewRoute(window.location.hash) && !restoreRoute)) {
      clearInterval(restorePoll);
      return;
    }
    maybeRestoreReviewRoute();
  }, 500);
})();

// Library/menu strings rendered by library-org.js and lists.js (files not
// in this bundle) are set in English. Translate the known labels in place
// whenever they render or the language changes, using the locale keys.
(function () {
  'use strict';
  var KEYS = ['libOrganize', 'libOrganizeOff', 'libNewDeck', 'libNewNote',
    'libMoveSelected', 'libRename', 'libNewFolder', 'libNewFolderBtn',
    'libNewAction', 'libImportFile', 'libCreate', 'cancel'];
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
      document.querySelectorAll('.library-new-menu button, .folder-modal h3, .folder-modal-actions button')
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

// Breadcrumbs for main views and Settings: Home > current view.
// Clicking Home goes to the homepage; clicking the current crumb
// re-selects that view. Review sub-screens render their own trail above.
(function () {
  'use strict';
  var MODES = {
    home: ['homeNav', 'Home'],
    lists: ['decks', 'Decks'], notes: ['notes', 'Notes'],
    analytics: ['dashboard', 'Insights'], governance: ['aiGovernance', 'AI Governance'],
    audit: ['auditNav', 'Audit'],
    privacy: ['privacyPolicy', 'Privacy Policy']
  };
  // Main views live in the hash too, same pattern as Review and AI
  // Governance: clicking Decks, Notes, or Insights appends #/decks,
  // #/notes, or #/insights, and a refresh or deep link restores that
  // view. AI Governance keeps #/ai-governance (ai-governance.js also
  // syncs it; both write the same hash, so they never fight).
  var HASH_BY_MODE = {
    home: '#/home',
    lists: '#/decks', notes: '#/notes',
    analytics: '#/insights', governance: '#/ai-governance', audit: '#/audit', privacy: '#/privacy-policy'
  };
  var MODE_BY_HASH = {
    '#/home': 'home',
    '#/decks': 'lists', '#/notes': 'notes',
    '#/insights': 'analytics', '#/ai-governance': 'governance', '#/audit': 'audit', '#/privacy-policy': 'privacy'
  };
  function reviewOpen() {
    var modal = document.getElementById('deck-review-modal');
    return !!(modal && modal.classList.contains('visible'));
  }
  function itemRoute() {
    var m = window.location.hash.match(/^#\/(decks|notes)\/(.+)$/);
    if (!m) return null;
    var name = m[2];
    try { name = decodeURIComponent(name); } catch (e) { /* keep raw */ }
    return { mode: m[1] === 'notes' ? 'notes' : 'lists', name: name };
  }
  function syncMainHash(mode) {
    var hash = HASH_BY_MODE[mode];
    // A deck/note tile route (#/decks/<name>) already names the
    // view; do not flatten it to the plain mode hash.
    var item = itemRoute();
    if (item && item.mode === mode) return;
    // Review owns the hash while its sheet is open, and while a
    // refresh/deep-link restore is still waiting to open it; the
    // header-nav click handler below re-syncs after Review exits.
    if (!hash || reviewOpen()) return;
    if (/^#\/review(-queue|\/|$)/.test(window.location.hash)) return;
    if (window.location.hash !== hash) {
      try { window.history.replaceState(null, '', hash); } catch (e) { /* hash stays */ }
    }
  }
  var pendingItem = null;
  function applyPendingItem() {
    if (!pendingItem || !window.getState || !window.setState) return;
    var state = window.getState();
    if (pendingItem.mode === 'lists') {
      if (!state.lists || !(pendingItem.name in state.lists)) return;
      if (state.activeList !== pendingItem.name) {
        var lists = Object.assign({}, state.lists);
        if (state.activeList && typeof window.serializeGrid === 'function' &&
            state.viewMode === 'lists') {
          // On a fresh-tab deep link the grid may not be ready yet;
          // a serialize failure must not block selecting the deck.
          try { lists[state.activeList] = window.serializeGrid(); } catch (e) { /* keep saved copy */ }
        }
        window.setState({
          lists: lists, activeList: pendingItem.name,
          rows: window.parseList ? window.parseList(lists[pendingItem.name]) : []
        });
        if (typeof window.__gridRerender__ === 'function') window.__gridRerender__();
        if (typeof window.syncStartTestButton === 'function') window.syncStartTestButton();
      }
    } else {
      if (!state.notes || !(pendingItem.name in state.notes)) return;
      if (state.activeNote !== pendingItem.name || !state.noteActive) {
        window.setState({ noteActive: true, activeNote: pendingItem.name });
      }
    }
    pendingItem = null;
  }
  function applyMainHash() {
    var item = itemRoute();
    var mode = item ? item.mode : MODE_BY_HASH[window.location.hash];
    if (!mode) return;
    if (item) pendingItem = item;
    // Persist first: if boot hydration has not run yet it reads the
    // saved viewMode, so the deep link must win there too.
    if (window.storage) window.storage.set('viewMode', mode);
    var current = window.getState && window.getState().viewMode;
    if (current !== mode && window.setState) window.setState({ viewMode: mode });
    else if (reviewOpen()) goMode(mode); // same mode, but exit Review
    // Tile route: select that deck/note. On a fresh tab the cloud
    // data may not be loaded yet, so applyPendingItem no-ops and
    // the cloud-hydrated listener below retries.
    applyPendingItem();
  }
  function t(key, fb) {
    var v = (window.__i18n__ && window.__i18n__.t) ? window.__i18n__.t(key) : null;
    return (v && v !== key) ? v : fb;
  }
  function goHome() {
    // Home is the governance-first homepage. Clear any deck/note
    // tile route first so a same-mode switch cannot keep it open.
    if (typeof cancelItemRetries === 'function') cancelItemRetries();
    pendingItem = null;
    if (window.storage) window.storage.set('viewMode', 'home');
    try { window.history.replaceState(null, '', '#/home'); } catch (e) { /* hash stays */ }
    if (window.setState) window.setState({ viewMode: 'home', noteActive: false });
  }
  function goMode(mode) {
    var btn = document.querySelector('.seg-btn[data-mode="' + mode + '"]') ||
      document.querySelector('.mobile-nav-item[data-mode="' + mode + '"]');
    if (btn) btn.click();
    else if (window.setState) window.setState({ viewMode: mode });
  }
  function render(nav, crumbs) {
    if (!nav) return;
    nav.setAttribute('aria-label', t('breadcrumbLabel', 'Breadcrumb'));
    nav.replaceChildren();
    crumbs.forEach(function (crumb, i) {
      if (i) {
        var sep = document.createElement('span');
        sep.className = 'breadcrumb-sep'; sep.textContent = '›';
        nav.appendChild(sep);
      }
      var btn = document.createElement('a');
      btn.className = 'breadcrumb-crumb';
      btn.href = HASH_BY_MODE[crumb.mode] || window.location.hash;
      btn.textContent = crumb.label;
      btn.setAttribute('data-breadcrumb-mode', crumb.mode);
      if (i === crumbs.length - 1) btn.setAttribute('aria-current', 'page');
      btn.addEventListener('click', function (e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
        e.preventDefault();
        crumb.onClick();
      });
      nav.appendChild(btn);
    });
  }
  function renderApp() {
    var mode = (window.getState && window.getState().viewMode) || 'lists';
    if (!MODES[mode]) mode = 'lists';
    render(document.getElementById('app-breadcrumbs'), mode === 'home' ? [
      { label: t('breadcrumbHome', 'Home'), mode: 'home', onClick: function () { goHome(); } }
    ] : [
      { label: t('breadcrumbHome', 'Home'), mode: 'home', onClick: function () { goHome(); } },
      { label: t(MODES[mode][0], MODES[mode][1]), mode: mode,
        onClick: function () { goMode(mode); } }
    ]);
    render(document.getElementById('settings-breadcrumbs'), [
      { label: t('breadcrumbHome', 'Home'), mode: 'lists', onClick: function () {
          var m = document.getElementById('settings-modal');
          if (m) { m.classList.remove('visible'); m.setAttribute('aria-hidden', 'true'); }
          goHome();
        } },
      { label: t('settingsTitle', 'Settings'), mode: 'settings', onClick: function () {} }
    ]);
  }
  renderApp();
  applyMainHash();
  window.addEventListener('hashchange', applyMainHash);
  // Fresh-tab tile route (#/decks/<name>): boot hydration and cloud
  // sync settle asynchronously and can restore the saved active
  // deck/note over the deep link after it first applies (the
  // links-shadow spec caught Beta Deck reverting to Alpha Deck).
  // Re-apply from the hash a few times while boot settles; a manual
  // tile pick or dropdown change cancels the retries so the user
  // always wins.
  var itemRetryTimers = [0, 300, 1000, 2500].map(function (ms) {
    return setTimeout(function () {
      var item = itemRoute();
      if (!item) return;
      pendingItem = item;
      applyPendingItem();
    }, ms);
  });
  function cancelItemRetries() {
    itemRetryTimers.forEach(clearTimeout);
    itemRetryTimers = [];
    pendingItem = null;
  }
  document.addEventListener('click', function (e) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
    if (e.target && e.target.closest && e.target.closest('.library-item-main')) {
      cancelItemRetries();
    }
  }, true);
  var viewSelectEl = document.getElementById('view-select');
  if (viewSelectEl) viewSelectEl.addEventListener('change', cancelItemRetries);
  // Header/mobile nav clicks: sync after the click settles. This
  // covers exiting Review to the mode already underneath it (no
  // viewMode change fires) and the Review sheet clearing its hash.
  document.querySelectorAll('.seg-btn[data-mode], .mobile-nav-item[data-mode]')
    .forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
        var mode = btn.getAttribute('data-mode');
        setTimeout(function () { syncMainHash(mode); }, 0);
      });
    });
  if (window.subscribe) window.subscribe(function (next, prev) {
    if (next.viewMode !== prev.viewMode) syncMainHash(next.viewMode);
    if (next.viewMode !== prev.viewMode || next.lang !== prev.lang) renderApp();
    applyPendingItem();
  });
  window.addEventListener('language-changed', renderApp);
  window.addEventListener('cloud-signed-out', function () {
    // Sign-out from anywhere lands on Home in guest mode.
    goHome();
  });
  window.addEventListener('cloud-hydrated', function () {
    renderApp();
    // Hydration restores the saved active deck/note; if the hash
    // still names a tile, that deep link wins over the restore.
    var item = itemRoute();
    if (item) pendingItem = item;
    applyPendingItem();
  });
})();

// Export all data (item 50): Settings CSV (readable) and JSON (restore).
// Uses data already loaded in state, so guests export local data and
// signed-in users export their loaded cloud data. No server or AI call.
(function () {
  'use strict';
  function displayName(name, kind) {
    return (typeof window.getDisplayName === 'function') ? window.getDisplayName(name, kind) : name;
  }
  function collect() {
    var state = (window.getState && window.getState()) || {};
    var lists = Object.assign({}, state.lists || {});
    // Active deck edits live in the grid until saved back into lists.
    if (state.activeList && typeof window.serializeGrid === 'function') {
      try { lists[state.activeList] = window.serializeGrid(); } catch (e) { /* keep saved copy */ }
    }
    var decks = Object.keys(lists).map(function (name) {
      var rows = String(lists[name] || '').split('\n').filter(function (line) { return line.trim() !== ''; })
        .map(function (line) {
          var cols = line.split('\t');
          return { front: cols[0] || '', back: cols.slice(1).join('\t') || '' };
        });
      return { name: displayName(name, 'lists'), rows: rows };
    }).filter(function (d) { return d.rows.length > 0; });
    var notesObj = state.notes || {};
    var notes = Object.keys(notesObj).map(function (name) {
      return { name: displayName(name, 'notes'), content: String(notesObj[name] || '') };
    }).filter(function (n) { return n.content.trim() !== ''; });
    return { decks: decks, notes: notes };
  }
  // Neutralize spreadsheet formula injection: a leading =, +, -, @, tab,
  // or carriage return (after optional spaces) gets an apostrophe prefix.
  function csvCell(value) {
    var text = String(value == null ? '' : value);
    if (/^\s*[=+\-@\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }
  function toCsv(data) {
    var lines = [['type', 'deck_or_note', 'front', 'back_or_content'].map(csvCell).join(',')];
    data.decks.forEach(function (deck) {
      deck.rows.forEach(function (row) {
        lines.push(['deck', deck.name, row.front, row.back].map(csvCell).join(','));
      });
    });
    data.notes.forEach(function (note) {
      lines.push(['note', note.name, '', note.content].map(csvCell).join(','));
    });
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }
  function download(filename, text, type) {
    var blob = new Blob([text], { type: type });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 0);
  }
  function stamp() { return new Date().toISOString().slice(0, 10); }
  var csvBtn = document.getElementById('export-all-csv');
  var jsonBtn = document.getElementById('export-all-json');
  if (csvBtn) csvBtn.addEventListener('click', function () {
    download('vault-recall-export-' + stamp() + '.csv', toCsv(collect()), 'text/csv;charset=utf-8');
  });
  if (jsonBtn) jsonBtn.addEventListener('click', function () {
    var data = collect();
    var payload = { app: 'Vault Recall', version: 1, exportedAt: new Date().toISOString(), decks: data.decks, notes: data.notes };
    download('vault-recall-export-' + stamp() + '.json', JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
  });
})();

// Item 62: delete all account data. Two explicit warnings; the
// server RPC deletes child-first in one transaction.
(function () {
  'use strict';
  var btn = document.getElementById('delete-my-data');
  if (!btn) return;
  function tr(key, fallback) {
    var lang = (window.getState && window.getState().lang) || 'en';
    var dict = (window.__LOCALES__ || {})[lang] || (window.__LOCALES__ || {}).en || {};
    return dict[key] || fallback;
  }
  function ask(message, typeName) {
    return new Promise(function (resolve) {
      if (typeof window.showConfirm !== 'function') {
        if (!window.confirm(message)) { resolve(false); return; }
        if (!typeName) { resolve(true); return; }
        var typed = window.prompt(message);
        resolve(!!typed &&
          typed.trim().toLowerCase() === typeName.trim().toLowerCase());
        return;
      }
      var settled = false;
      var cancel = document.getElementById('confirm-modal-cancel');
      var ok = document.getElementById('confirm-modal-ok');
      var input = document.getElementById('confirm-modal-input');
      function cleanup() {
        if (input) {
          input.removeEventListener('input', onInput);
          input.value = '';
          input.hidden = true;
          input.removeAttribute('placeholder');
          input.removeAttribute('aria-label');
        }
        if (ok) ok.disabled = false;
      }
      function onInput() {
        if (!ok || !input || !typeName) return;
        ok.disabled =
          input.value.trim().toLowerCase() !== typeName.trim().toLowerCase();
      }
      function done(v) {
        if (!settled) { settled = true; cleanup(); resolve(v); }
      }
      if (cancel) cancel.addEventListener('click', function onCancel() {
        cancel.removeEventListener('click', onCancel); done(false);
      });
      window.showConfirm(tr('settingsDeleteData', 'Delete all my data'), message,
        tr('deleteDataBtn', 'Delete everything'), function () { done(true); });
      // Second warning only: type your first name to enable Delete.
      // The confirm modal already carries a hidden text input.
      if (typeName && input && ok) {
        input.value = '';
        input.hidden = false;
        input.placeholder = typeName;
        input.setAttribute('aria-label', message);
        input.addEventListener('input', onInput);
        onInput();
        input.focus();
      }
    });
  }
  // Notice modal: one OK button on the shared confirm modal, never
  // the browser's generic popup. Falls back to alert only if the
  // modal helper failed to load.
  function notice(message) {
    return new Promise(function (resolve) {
      if (typeof window.showConfirm !== 'function') {
        window.alert(message); resolve(); return;
      }
      var cancel = document.getElementById('confirm-modal-cancel');
      var settled = false;
      function done() {
        if (settled) return; settled = true;
        if (cancel) cancel.hidden = false;
        resolve();
      }
      window.showConfirm(tr('settingsDeleteData', 'Delete all my data'),
        message, tr('ok', 'OK'), done);
      if (cancel) cancel.hidden = true;
    });
  }
  btn.addEventListener('click', async function () {
    if (!window.cloudSync || !window.cloudSync.isAuthenticated()) {
      await notice(tr('deleteDataSignIn', 'Sign in first to delete account data.')); return;
    }
    if (!await ask(tr('deleteDataWarn1', 'Delete all your data? This cannot be undone.'))) return;
    var nameEl = document.getElementById('account-first-name');
    var firstName = nameEl ? nameEl.textContent.trim() : '';
    // No profile name loaded: fall back to typing DELETE so the
    // second confirmation still takes a deliberate typed step.
    var typeName = firstName || 'DELETE';
    var warn2 = tr('deleteDataWarn2', 'Are you absolutely sure? This permanently deletes your account data.') +
      ' ' + tr('deleteDataTypeName', 'Type {name} to confirm.').split('{name}').join(typeName);
    if (!await ask(warn2, typeName)) return;
    btn.disabled = true;
    try {
      var res = await window.cloudSync.deleteMyData();
      if (res && res.error) throw res.error;
      Object.keys(localStorage).filter(function (k) { return k.indexOf('vault-recall:') === 0 && k !== 'vault-recall:supabase-auth'; })
        .forEach(function (k) { localStorage.removeItem(k); });
      await notice(tr('deleteDataDone', 'Your data has been deleted.'));
      window.location.reload();
    } catch (e) {
      console.error('Delete my data failed', e);
      await notice(tr('deleteDataFailed', 'Delete failed. Nothing was deleted; please try again.'));
      btn.disabled = false;
    }
  });
})();

// Item 83: sliding underline for the top nav. One indicator element
// inside #seg-toggle moves to the active link; a MutationObserver
// catches active state set programmatically on route change, not
// just clicks. On mobile the toggle is hidden (dropdown nav), so
// the indicator hides with it and repositions on resize back.
(function () {
  'use strict';
  var toggle = document.getElementById('seg-toggle');
  if (!toggle) return;
  var indicator = toggle.querySelector('.seg-underline');
  if (!indicator) return;
  // Item 84: Review sits outside #seg-toggle in .topbar-actions and
  // never got .active, so its underline never showed. Mark it while
  // the Review sheet is open (hash route counts too, for refresh
  // restore before the sheet paints); its ::after underline then
  // slides in like AI Governance. The seg underline hides meanwhile
  // so only one link reads active.
  var reviewBtn = document.getElementById('pending-review-badge');
  var reviewModal = document.getElementById('deck-review-modal');
  var topBar = toggle.closest('.top-sticky-bar');
  function reviewActive() {
    return !!((reviewModal && reviewModal.classList.contains('visible')) ||
      /^#\/review(-queue|\/|$)/.test(window.location.hash));
  }
  function sync() {
    var onReview = reviewActive();
    if (reviewBtn) reviewBtn.classList.toggle('active', onReview);
    // Item 86: AI Governance keeps .active (its viewMode is still
    // underneath Review), and it sits in .topbar-actions beside
    // Review with its own ::after underline, so Governance then
    // Review showed both underlined. The header class lets CSS
    // suppress the Governance underline while Review is open;
    // closing Review restores it, state untouched.
    if (topBar) topBar.classList.toggle('review-nav-active', onReview);
    if (onReview) { indicator.style.opacity = '0'; return; }
    var active = toggle.querySelector('.seg-btn.active');
    if (!active || !active.offsetWidth) {
      indicator.style.opacity = '0';
      return;
    }
    indicator.style.left = active.offsetLeft + 'px';
    indicator.style.width = active.offsetWidth + 'px';
    indicator.style.opacity = '1';
  }
  sync();
  // Enable the slide only after the first placement, so the
  // underline does not sweep in from the left on page load.
  window.requestAnimationFrame(function () {
    indicator.classList.add('is-ready');
    sync();
  });
  new MutationObserver(sync).observe(toggle, {
    attributes: true, attributeFilter: ['class'], subtree: true
  });
  if (reviewModal) new MutationObserver(sync).observe(reviewModal, {
    attributes: true, attributeFilter: ['class']
  });
  window.addEventListener('hashchange', sync);
  window.addEventListener('resize', sync);
  window.addEventListener('load', sync);
  window.addEventListener('language-changed', function () {
    window.requestAnimationFrame(sync);
  });
  if (window.ResizeObserver) new ResizeObserver(sync).observe(toggle);
})();
