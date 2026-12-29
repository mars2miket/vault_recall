/**
 * workspace-toggle.js — classic script.
 * Manages view switching and the dynamic dropdown below it.
 */
(function () {
  'use strict';

  var toggle, viewSelect, vsBtn, vsList;
  var LOCKED = ['__MISSED_QUESTIONS__', '__TEST_RESULTS__'];
  var PRIVACY_RETURN_KEY = 'vault-recall:privacyReturnMode';
  var PRIVACY_RETURN_MODES = ['home', 'lists', 'notes', 'analytics', 'governance', 'audit'];
  var privacyReturnModeValue = null;

  function rememberPrivacyReturnMode(mode) {
    if (PRIVACY_RETURN_MODES.indexOf(mode) === -1) mode = 'lists';
    privacyReturnModeValue = mode;
    try { sessionStorage.setItem(PRIVACY_RETURN_KEY, mode); } catch (e) { /* ignore */ }
    return mode;
  }

  function privacyReturnMode() {
    if (PRIVACY_RETURN_MODES.indexOf(privacyReturnModeValue) !== -1) return privacyReturnModeValue;
    var mode = null;
    try { mode = sessionStorage.getItem(PRIVACY_RETURN_KEY); } catch (e) { /* ignore */ }
    return PRIVACY_RETURN_MODES.indexOf(mode) === -1 ? 'lists' : mode;
  }

  // ─── Custom dropdown ─────────────────────────────────────────────────────
  function ensureCustomDropdown() {
    vsBtn = document.getElementById('vs-btn');
    vsList = document.getElementById('vs-list');
    // HTML already has the wrapper, we just need the references.
  }

  function buildCustom() {
    if (!vsBtn || !vsList || !viewSelect) return;

    var cur = viewSelect.options[viewSelect.selectedIndex];
    vsBtn.textContent = cur ? cur.textContent : '';
    vsList.replaceChildren();

    function pick(v) {
      viewSelect.value = v;
      viewSelect.dispatchEvent(new Event('change'));
      vsList.classList.remove('open');
    }

    Array.prototype.forEach.call(viewSelect.options, function (op) {
      var row = document.createElement('div');
      row.className = 'vs-item' + (op.value === viewSelect.value ? ' active' : '');

      var label = document.createElement('span');
      label.className = 'vs-label';
      label.textContent = op.textContent;
      row.appendChild(label);

      row.addEventListener('click', function () { pick(op.value); });

      if (LOCKED.indexOf(op.value) === -1) {
        var pen = document.createElement('button');
        pen.type = 'button';
        pen.className = 'vs-edit';
        pen.title = 'Rename';
        pen.textContent = '✎';
        pen.addEventListener('click', function (e) {
          e.stopPropagation();
          pick(op.value);
          var a = window.getState().viewMode === 'lists' ? window.listActions : window.noteActions;
          if (a && typeof a.rename === 'function') a.rename();
        });
        row.appendChild(pen);
      }
      vsList.appendChild(row);
    });
  }

  // ─── Menu exclusivity: only one menu open at a time ─────────────────────
  function closeAllMenus(exceptEl) {
    var vs = document.getElementById('vs-list');
    if (vs && vs !== exceptEl) vs.classList.remove('open');
    var mg = document.getElementById('mgmt-group');
    if (mg && mg !== exceptEl) {
      mg.classList.remove('open');
      var mb = document.getElementById('mgmt-menu-btn');
      if (mb) mb.setAttribute('aria-expanded', 'false');
    }
    var mn = document.getElementById('mobile-nav-menu');
    if (mn && mn !== exceptEl) {
      mn.classList.remove('open');
      mn.hidden = true;
      var nb = document.getElementById('mobile-nav-shield');
      if (nb) nb.setAttribute('aria-expanded', 'false');
    }
    ['m-menu-popup', 'm-speed-popup'].forEach(function (id) {
      var pop = document.getElementById(id);
      if (pop && pop !== exceptEl) pop.hidden = true;
    });
  }
  window.closeAllMenus = closeAllMenus;

  // Playback menus are wired by the speech scripts; close other menus in
  // the capture phase so their openers cannot stack menus.
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('#m-menu-btn')) closeAllMenus(document.getElementById('m-menu-popup'));
    else if (t.closest('#m-speed-open-btn')) closeAllMenus(document.getElementById('m-speed-popup'));
    else if (t.closest('#m-voices-open-btn')) closeAllMenus(null);
  }, true);

  // ─── Mobile section row + governance shield ─────────────────────
  // Student links stay visible in one row below the sticky header.
  // AI Gov, Audit, and Review sit in the small shield popup, so the
  // row works on every screen, Audit included (the old dropdown
  // lived in the library head, which Audit and Home hide).
  function mobileNavMode() {
    if (/^#\/review(-queue|\/|$)/.test(window.location.hash)) return 'review';
    var modal = document.getElementById('deck-review-modal');
    if (modal && modal.classList.contains('visible')) return 'review';
    var hashModes = { '#/home': 'home', '#/decks': 'lists', '#/notes': 'notes', '#/insights': 'analytics', '#/ai-governance': 'governance', '#/audit': 'audit', '#/privacy-policy': 'privacy' };
    var itemMatch = window.location.hash.match(/^#\/(decks|notes)\//);
    if (itemMatch) return itemMatch[1] === 'notes' ? 'notes' : 'lists';
    return hashModes[window.location.hash] ||
      (window.getState ? (window.getState().viewMode || 'lists') : 'lists');
  }

  function syncMobileNav() {
    var nav = document.getElementById('mobile-nav');
    if (!nav) return;
    var mode = mobileNavMode();
    nav.querySelectorAll('.mobile-nav-item[data-mode]').forEach(function (item) {
      var selected = item.dataset.mode === mode;
      item.classList.toggle('active', selected);
      if (selected) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });
    var shield = document.getElementById('mobile-nav-shield');
    if (shield) {
      shield.classList.toggle('active',
        mode === 'governance' || mode === 'audit' || mode === 'review');
    }
    // Role visibility mirrors the desktop header: Audit follows the
    // desktop Audit button (auditor.js owns that grant check), and
    // Review shows for signed-in accounts only.
    var auditBtn = document.getElementById('audit-nav-btn');
    var mobileAudit = document.getElementById('mobile-nav-audit');
    if (mobileAudit) mobileAudit.hidden = !(auditBtn && !auditBtn.hidden);
    var signedIn = !!(window.cloudSync && window.cloudSync.isAuthenticated &&
      window.cloudSync.isAuthenticated());
    if (!signedIn) {
      var indicator = document.getElementById('account-indicator');
      signedIn = !!(indicator && indicator.classList.contains('signed-in'));
    }
    var mobileReview = document.getElementById('mobile-nav-review');
    if (mobileReview) mobileReview.hidden = !signedIn;
    // Governance link removed from Vault Recall: guests would see an
    // empty shield menu, so shield and divider show signed-in only.
    var showShield = signedIn || !!(auditBtn && !auditBtn.hidden);
    if (shield) shield.hidden = !showShield;
    var divider = nav.querySelector('.mobile-nav-divider');
    if (divider) divider.hidden = !showShield;
    if (!showShield) closeMobileNavMenu();
    // Review badge mirrors the desktop pending count.
    var countEl = document.getElementById('pending-review-count');
    var n = countEl ? (parseInt(countEl.textContent, 10) || 0) : 0;
    ['mobile-nav-review-badge', 'mobile-nav-review-count'].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.textContent = String(n);
      el.hidden = !(signedIn && n > 0);
    });
  }

  function closeMobileNavMenu() {
    var menu = document.getElementById('mobile-nav-menu');
    var shield = document.getElementById('mobile-nav-shield');
    if (menu) { menu.classList.remove('open'); menu.hidden = true; }
    if (shield) shield.setAttribute('aria-expanded', 'false');
  }

  function initMobileNav() {
    var nav = document.getElementById('mobile-nav');
    var shield = document.getElementById('mobile-nav-shield');
    var menu = document.getElementById('mobile-nav-menu');
    if (!nav || !shield || !menu) return;
    shield.addEventListener('click', function (e) {
      e.stopPropagation();
      var willOpen = menu.hidden;
      closeAllMenus(menu);
      if (!willOpen) {
        menu.hidden = true;
        menu.classList.remove('open');
        shield.setAttribute('aria-expanded', 'false');
        return;
      }
      // Audit visibility settles asynchronously (auditor.js grant
      // check). Refresh it before showing the popup so Audit does
      // not pop in late or stay missing on a fast open; the timeout
      // keeps the popup from hanging if that check stalls.
      var show = function () {
        syncMobileNav();
        menu.hidden = false;
        menu.classList.add('open');
        shield.setAttribute('aria-expanded', 'true');
      };
      if (typeof window.refreshAuditAccess === 'function') {
        var shown = false;
        var once = function () { if (!shown) { shown = true; show(); } };
        window.refreshAuditAccess().then(once, once);
        setTimeout(once, 800);
      } else {
        show();
      }
    });
    nav.querySelectorAll('.mobile-nav-item').forEach(function (item) {
      item.addEventListener('click', function (e) {
        // Nav items are links now: modified clicks open a new tab
        // untouched; plain clicks keep the in-place mode switch.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
        if (item.dataset.mode) e.preventDefault();
        closeAllMenus(null);
        var sb = document.getElementById('library-sidebar');
        if (sb) sb.classList.remove('library-collapsed');
        if (item.id === 'mobile-nav-qbank') {
          var qb = document.getElementById('qbank-open-btn');
          if (qb) qb.click();
        } else if (item.id === 'mobile-nav-review') {
          // Match the desktop badge: pending assigned reviews open
          // straight to Decks to review; none pending opens Review home.
          var countEl = document.getElementById('pending-review-count');
          var pending = countEl ? (parseInt(countEl.textContent, 10) || 0) : 0;
          if (typeof window.openDeckReview === 'function') {
            window.openDeckReview(pending > 0 ? 'assigned' : 'main');
          } else if (pending > 0) {
            var badge = document.getElementById('pending-review-badge');
            if (badge) badge.click();
          } else {
            var openBtn = document.getElementById('deck-review-open-btn');
            if (openBtn) openBtn.click();
          }
          syncMobileNav();
        } else if (item.dataset.mode) {
          setMode(item.dataset.mode);
        }
      });
    });
    document.addEventListener('click', function (e) {
      if (!nav.contains(e.target)) closeMobileNavMenu();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeMobileNavMenu();
    });
    // Audit grant and sign-in state settle asynchronously; mirror
    // the desktop header whenever they change.
    ['cloud-hydrated', 'cloud-signed-out'].forEach(function (name) {
      window.addEventListener(name, syncMobileNav);
    });
    if (window.MutationObserver) {
      var auditBtn = document.getElementById('audit-nav-btn');
      if (auditBtn) new MutationObserver(syncMobileNav).observe(auditBtn,
        { attributes: true, attributeFilter: ['hidden'] });
      var indicator = document.getElementById('account-indicator');
      if (indicator) new MutationObserver(syncMobileNav).observe(indicator,
        { attributes: true, attributeFilter: ['class'] });
      var reviewModal = document.getElementById('deck-review-modal');
      if (reviewModal) new MutationObserver(syncMobileNav).observe(reviewModal,
        { attributes: true, attributeFilter: ['class'] });
    }
    syncMobileNav();
  }

  // ─── Desktop library sidebar ───────────────────────────────────────────
  var libraryQuery = '';
  var libraryFolderFilter = 'all';
  var libraryExpandedFolders = new Set();
  var libraryFoldersInitialized = false;
  var librarySelectMode = false;
  var librarySelected = new Set();
  var librarySort = 'recent';
  var librarySortDir = -1;
  try { librarySort = localStorage.getItem('vault-recall:librarySort') || 'recent'; } catch (e) {}
  // Folder open/closed state belongs to one identity and is stored
  // explicitly per folder. Absence means closed: after browser
  // storage is cleared and the account signs in, every folder starts
  // closed, then each user toggle persists. The old model stored
  // only a collapsed set, so absence meant open and an empty set was
  // written on first read, erasing "no saved choice yet".
  // Existing collapsed sets are migrated once, after hydration for
  // signed-in accounts, so folders that were open stay open.
  var folderStateHydrated = false;
  window.addEventListener('cloud-hydrated', function () {
    folderStateHydrated = true;
  });
  function folderIdentitySuffix(){
    var u = window.cloudSync && window.cloudSync.getUser && window.cloudSync.getUser();
    if (!u || !u.id) {
      // Before cloud-sync finishes booting, the saved session still
      // identifies the account, so the first render and any early
      // toggle use the account key instead of the guest key.
      try {
        var auth = JSON.parse(localStorage.getItem('vault-recall:supabase-auth') || 'null');
        u = auth && (auth.user || (auth.currentSession && auth.currentSession.user) ||
          (auth.session && auth.session.user));
      } catch (e) { u = null; }
    }
    if (u && u.id) {
      try { localStorage.setItem('vault-recall:lastAccountId', u.id); } catch (e) {}
      return String(u.id);
    }
    return 'guest';
  }
  function normalizeCollapsedKeys(values){
    var out = new Set();
    (Array.isArray(values) ? values : []).forEach(function (k) {
      var m = String(k).match(/^(deck|decks|lists|note|notes):([\s\S]*)$/);
      if (m) out.add((m[1] === 'note' || m[1] === 'notes' ? 'note' : 'deck') +
        ':' + m[2].trim().toLowerCase());
    });
    return out;
  }
  function readCollapsedKey(key){
    try {
      var raw = localStorage.getItem(key);
      return raw == null ? null : normalizeCollapsedKeys(JSON.parse(raw || '[]'));
    } catch (e) { return null; }
  }
  // Returns null when no saved choice exists at all. A saved empty
  // set is a real choice (everything open) and must be respected.
  function legacyCollapsedKeys(){
    var suffix = folderIdentitySuffix();
    var own = readCollapsedKey('vault-recall:collapsedFolders:' + suffix);
    if (own) return own;
    var seeded = null;
    ['vault-recall:collapsedFolders:v2', 'vault-recall:collapsedFolders',
     'vault-recall:collapsedFolders:guest'].forEach(function (legacyKey) {
      var values = readCollapsedKey(legacyKey);
      if (values) {
        seeded = seeded || new Set();
        values.forEach(function (v) { seeded.add(v); });
      }
    });
    return seeded;
  }
  function folderStateKey(){
    return 'vault-recall:folderState:' + folderIdentitySuffix();
  }
  function readFolderState(){
    try {
      var raw = localStorage.getItem(folderStateKey());
      if (raw == null) return null;
      var value = JSON.parse(raw || 'null');
      if (!value || typeof value !== 'object') return null;
      var states = {};
      Object.keys(value.states || {}).forEach(function (k) {
        var normalized = Array.from(normalizeCollapsedKeys([k]))[0];
        if (normalized && (value.states[k] === 'open' || value.states[k] === 'closed')) {
          states[normalized] = value.states[k];
        }
      });
      return { migrated: !!value.migrated, states: states };
    } catch (e) { return null; }
  }
  function writeFolderState(state){
    try { localStorage.setItem(folderStateKey(), JSON.stringify(state)); } catch (e) {}
    return state;
  }
  function syncExpandedFolders(org, kind){
    var folders = (org.folders || []).filter(function (f) { return f.kind === kind; });
    var state = readFolderState();
    var legacy = legacyCollapsedKeys();
    var signedIn = folderIdentitySuffix() !== 'guest';
    if (legacy && (!state || !state.migrated)) {
      if (signedIn && !folderStateHydrated) {
        // Cloud folders have not loaded yet; honor the old set for
        // this render without finalizing migration against a
        // partial local folder list.
        folders.forEach(function (f) {
          var key = folderKey(kind, f);
          if (state && state.states[key]) {
            if (state.states[key] === 'open') libraryExpandedFolders.add(key);
            else libraryExpandedFolders.delete(key);
          } else if (!legacy.has(key)) libraryExpandedFolders.add(key);
          else libraryExpandedFolders.delete(key);
        });
        return;
      }
      state = state || { migrated: false, states: {} };
      folders.forEach(function (f) {
        var key = folderKey(kind, f);
        if (!state.states[key]) state.states[key] = legacy.has(key) ? 'closed' : 'open';
      });
      state.migrated = true;
      writeFolderState(state);
    }
    folders.forEach(function (f) {
      var key = folderKey(kind, f);
      if (state && state.states[key] === 'open') libraryExpandedFolders.add(key);
      else libraryExpandedFolders.delete(key);
    });
  }
  function setFolderOpen(kind, folder, open){
    var key = folderKey(kind, folder);
    var state = readFolderState() || { migrated: !legacyCollapsedKeys(), states: {} };
    state.states[key] = open ? 'open' : 'closed';
    writeFolderState(state);
    if (open) libraryExpandedFolders.add(key);
    else libraryExpandedFolders.delete(key);
  }
  function renameFolderState(kind, oldFolder, newName){
    var oldKey = folderKey(kind, oldFolder);
    var newKey = folderKey(kind, { name: newName });
    var state = readFolderState();
    var wasOpen = libraryExpandedFolders.has(oldKey);
    if (state && state.states[oldKey]) {
      state.states[newKey] = state.states[oldKey];
      delete state.states[oldKey];
      writeFolderState(state);
    } else if (wasOpen) {
      setFolderOpen(kind, { name: newName }, true);
    }
    libraryExpandedFolders.delete(oldKey);
    if (wasOpen) libraryExpandedFolders.add(newKey);
  }
  function forgetFolderState(kind, folder){
    var key = folderKey(kind, folder);
    var state = readFolderState();
    if (state && state.states[key]) {
      delete state.states[key];
      writeFolderState(state);
    }
    libraryExpandedFolders.delete(key);
  }
  function folderKind(f){
    var kind = String((f && f.kind) || '').trim().toLowerCase();
    return (kind === 'note' || kind === 'notes') ? 'note' : 'deck';
  }
  function folderKey(kind,f){return kind+':'+String(f.name||'').trim().toLowerCase();}
  function folderSvg(){var s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('class','library-folder-svg');s.setAttribute('aria-hidden','true');var path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d','M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z');path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');path.setAttribute('stroke-width','1.8');s.appendChild(path);return s;}

  function libraryText(key, fallback) {
    var v = (window.__i18n__ && window.__i18n__.t) ? window.__i18n__.t(key) : null;
    return (v && v !== key) ? v : fallback;
  }

  function lastOpenedMap() {
    try { return JSON.parse(localStorage.getItem('vault-recall:lastOpened') || '{}') || {}; }
    catch (e) { return {}; }
  }

  function markOpened(mode, name) {
    if (!name) return;
    var map = lastOpenedMap();
    map[mode + ':' + name] = Date.now();
    try { localStorage.setItem('vault-recall:lastOpened', JSON.stringify(map)); } catch (e) {}
  }

  function itemCount(mode, raw) {
    if (!raw) return 0;
    if (mode === 'notes') return String(raw).trim() ? String(raw).trim().split(/\s+/).length : 0;
    return String(raw).split(/\r?\n/).filter(function (line) {
      var parts = line.split('\t');
      return parts.length >= 2 && parts[0].trim() && parts[1].trim();
    }).length;
  }

  function snippetFor(raw, query) {
    var text = String(raw || '').replace(/\s+/g, ' ').trim();
    var idx = text.toLowerCase().indexOf(query);
    if (idx === -1) return '';
    var start = Math.max(0, idx - 36);
    var end = Math.min(text.length, idx + query.length + 54);
    return (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
  }

  function folderModal(title, bodyText, inputValue, confirmText, onConfirm, extraCheckboxText) {
    var old=document.getElementById('folder-modal'); if(old)old.remove();
    var overlay=document.createElement('div');overlay.id='folder-modal';overlay.className='folder-modal-overlay';
    var box=document.createElement('div');box.className='folder-modal';
    var h=document.createElement('h3');h.textContent=title;box.appendChild(h);
    if(bodyText){var p=document.createElement('p');p.textContent=bodyText;box.appendChild(p);}
    var input=null; if(inputValue!==null){input=document.createElement('input');input.value=inputValue||'';input.className='folder-modal-input';box.appendChild(input);}
    var extra=null; if(extraCheckboxText){var label=document.createElement('label');extra=document.createElement('input');extra.type='checkbox';label.appendChild(extra);label.appendChild(document.createTextNode(' '+extraCheckboxText));box.appendChild(label);}
    var actions=document.createElement('div');actions.className='folder-modal-actions';
    var cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancel';cancel.addEventListener('click',function(){overlay.remove();});
    var confirm=document.createElement('button');confirm.type='button';confirm.textContent=confirmText;confirm.addEventListener('click',async function(){var ok=await onConfirm(input?input.value:'',extra?extra.checked:false);if(ok!==false)overlay.remove();});
    actions.appendChild(cancel);actions.appendChild(confirm);box.appendChild(actions);overlay.appendChild(box);document.body.appendChild(overlay);
    if(input){input.focus();input.select();input.addEventListener('keydown',function(e){if(e.key==='Enter')confirm.click();if(e.key==='Escape')overlay.remove();});}
  }
  // AI deck-review badges (slice 2): own latest status per deck title via
  // security-definer RPC. No badge when unreviewed. Guests get nothing:
  // the RPC returns no rows without a signed-in user.
  var aiReviewStatuses = {}; // deck title -> {status, priority, created_at}
  var aiReviewFetchedAt = 0;
  var aiReviewFetching = false;
  function refreshAiReviewStatuses() {
    var now = Date.now();
    if (aiReviewFetching || now - aiReviewFetchedAt < 30000) return;
    var c = window.supabaseClient;
    if (!c || typeof c.rpc !== 'function') return;
    try { var _auth = JSON.parse(localStorage.getItem('vault-recall:supabase-auth') || 'null'); if (!_auth || !_auth.access_token) return; } catch (e) { return; }
    aiReviewFetching = true;
    c.rpc('get_my_ai_deck_review_statuses').then(function (res) {
      aiReviewFetching = false;
      aiReviewFetchedAt = Date.now();
      if (res.error || !Array.isArray(res.data)) return;
      var next = {};
      res.data.forEach(function (r) { if (r && r.deck_title) next[r.deck_title] = r; });
      aiReviewStatuses = next;
      renderLibrary();
    }).catch(function () { aiReviewFetching = false; aiReviewFetchedAt = Date.now(); });
  }
  window.addEventListener('ai-deck-review-submitted', function () {
    aiReviewFetchedAt = 0; refreshAiReviewStatuses();
  });
  function aiReviewBadge(item) {
    var r = aiReviewStatuses[item.display] || aiReviewStatuses[item.name];
    if (!r) return null;
    if (r.status === 'pending_human' && r.priority === 'high') {
      return { cls: 'ai-review-badge-priority', text: 'Priority review', sub: 'Wide gap in AI panel review' };
    }
    if (r.status === 'pending_human') {
      return { cls: 'ai-review-badge-pending', text: 'Pending human', sub: 'AI reviewed \u00b7 awaiting human' };
    }
    if (r.status === 'ai_consensus' || r.status === 'decided' || r.status === 'shadow') {
      var d = r.created_at ? new Date(r.created_at) : null;
      var when = d && !isNaN(d) ? ' \u00b7 ' + d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
      return { cls: 'ai-review-badge-reviewed', text: 'AI reviewed', sub: 'AI reviewed' + when };
    }
    return null; // blocked_deterministic / superseded: no badge
  }
  var newItemWatch = null;
  function watchNewItem(mode) {
    if (newItemWatch) clearInterval(newItemWatch);
    var before = Object.keys((mode === 'notes' ? window.getState().notes : window.getState().lists) || {});
    var tries = 0;
    newItemWatch = setInterval(function () {
      tries++;
      var st = window.getState();
      var src = (mode === 'notes' ? st.notes : st.lists) || {};
      var created = Object.keys(src).filter(function (k) { return before.indexOf(k) === -1; });
      var active = mode === 'notes' ? st.activeNote : st.activeList;
      var modal = document.getElementById('confirm-modal');
      var modalOpen = modal && (modal.classList.contains('visible') || modal.offsetParent !== null);
      if (created.length && !modalOpen) {
        clearInterval(newItemWatch); newItemWatch = null;
        var name = created.indexOf(active) !== -1 ? active : created[0];
        if (mode === 'notes') window.setState({ viewMode: 'notes', activeNote: name });
        else window.setState({ viewMode: 'lists', activeList: name });
        var sb = document.getElementById('library-sidebar');
        if (sb && window.innerWidth <= 700) sb.classList.add('library-collapsed');
        try { history.replaceState(null, '', (mode === 'notes' ? '#/notes/' : '#/decks/') + encodeURIComponent(name)); } catch (e) {}
        renderLibrary();
        var title = document.getElementById('active-item-title');
        if (title) title.scrollIntoView({ block: 'start' });
      } else if (tries > 240) { clearInterval(newItemWatch); newItemWatch = null; }
    }, 250);
  }
  function closeLibraryNewMenu(){
    var btn=document.getElementById('library-new-action');
    var menu=document.getElementById('library-new-menu');
    if(menu)menu.hidden=true;
    if(btn)btn.setAttribute('aria-expanded','false');
  }
  function syncLibraryNewAction(mode){
    var btn=document.getElementById('library-new-action');
    var menu=document.getElementById('library-new-menu');
    if(!btn||!menu)return;
    btn.textContent=libraryText('libNewAction','+ New')+' \u25be';
    var item=menu.querySelector('[data-library-new-action="item"]');
    var folder=menu.querySelector('[data-library-new-action="folder"]');
    var imp=menu.querySelector('[data-library-new-action="import"]');
    if(item)item.textContent=libraryText(mode==='notes'?'libNewNote':'libNewDeck',mode==='notes'?'+ New note':'+ New deck').replace(/^\+\s*/,'');
    if(folder)folder.textContent=libraryText('libNewFolder','New Folder');
    if(imp)imp.textContent=libraryText('libImportFile','Import file');
    if(btn.dataset.wired)return;
    var cleanBtn=btn.cloneNode(true);btn.replaceWith(cleanBtn);btn=cleanBtn;
    btn.dataset.wired='true';
    btn.addEventListener('click',function(e){
      e.stopPropagation();
      var open=menu.hidden;
      menu.hidden=!open;
      btn.setAttribute('aria-expanded',open?'true':'false');
      if(open){var first=menu.querySelector('button');if(first)first.focus();}
    });
    menu.addEventListener('click',function(e){
      var choice=e.target.closest('[data-library-new-action]');
      if(!choice)return;
      var action=choice.getAttribute('data-library-new-action');
      var currentMode=window.getState().viewMode==='notes'?'notes':'lists';
      closeLibraryNewMenu();
      if(action==='item'){
        watchNewItem(currentMode);
        var create=document.getElementById('mgmt-new-btn');if(create)create.click();
      }else if(action==='folder'){
        var nf=document.getElementById('library-new-folder');if(nf)nf.click();
      }else if(action==='import'){
        var impBtn=document.getElementById('list-import-btn');if(impBtn)impBtn.click();
      }
    });
    menu.addEventListener('keydown',function(e){
      var items=Array.from(menu.querySelectorAll('button'));
      var idx=items.indexOf(document.activeElement);
      if(e.key==='Escape'){closeLibraryNewMenu();btn.focus();}
      else if(e.key==='ArrowDown'){e.preventDefault();items[(idx+1)%items.length].focus();}
      else if(e.key==='ArrowUp'){e.preventDefault();items[(idx-1+items.length)%items.length].focus();}
      else if(e.key==='Home'){e.preventDefault();items[0].focus();}
      else if(e.key==='End'){e.preventDefault();items[items.length-1].focus();}
    });
    document.addEventListener('click',function(e){
      if(!menu.hidden&&!menu.contains(e.target)&&e.target!==btn)closeLibraryNewMenu();
    });
    document.addEventListener('keydown',function(e){
      if(e.key==='Escape'&&!menu.hidden)closeLibraryNewMenu();
    });
  }
  function renderLibrary() {
    installNameGuard();
    var list = document.getElementById('library-list');
    var sort = document.getElementById('library-sort');
    if (!list || !window.getState) return;
    var state = window.getState();
    var mode = state.viewMode === 'notes' ? 'notes' : 'lists';
    var source = mode === 'notes' ? (state.notes || {}) : (state.lists || {});
    var active = mode === 'notes' ? state.activeNote : state.activeList;
    var query = libraryQuery.trim().toLowerCase();
    var opened = lastOpenedMap();

    var activeTitle = document.getElementById('active-item-title');
    if (activeTitle) {
      var orgForTitle = window.libraryOrg ? window.libraryOrg.load() : { folders: [] };
      var itemOrg = window.libraryOrg ? window.libraryOrg.getItem(mode === 'notes' ? 'note' : 'deck', active) : {};
      var folderForTitle = orgForTitle.folders.find(function (f) { return f.id === itemOrg.folder_id; });
      var displayTitle = window.getDisplayName ? window.getDisplayName(active, mode) : active;
      activeTitle.textContent = folderForTitle ? folderForTitle.name + '/' + displayTitle : displayTitle;
    }
    if (mode === 'lists') refreshAiReviewStatuses();
    var org = window.libraryOrg ? window.libraryOrg.load() : { folders: [], decks: {}, notes: {} };
    var kind = mode === 'notes' ? 'note' : 'deck';
    org.folders.forEach(function(f){f.kind=folderKind(f);});
    syncExpandedFolders(org,kind);
    var addSlot=document.getElementById('library-add-folder-slot');
    if(addSlot && !addSlot.firstChild){var add=document.createElement('button');add.type='button';add.className='library-add-folder';add.title='New folder';add.setAttribute('aria-label','New folder');var icon=document.createElement('span');icon.className='library-folder-icon';icon.appendChild(folderSvg());var plus=document.createElement('span');plus.className='library-folder-plus';plus.textContent='+';icon.appendChild(plus);add.appendChild(icon);add.addEventListener('click',function(){var nf=document.getElementById('library-new-folder');if(nf)nf.click();});addSlot.appendChild(add);}
    var staleNewItem=document.getElementById('library-new-item');if(staleNewItem)staleNewItem.remove();
    syncLibraryNewAction(mode);
    var moveChoices=document.getElementById('library-move-choices');
    if(moveChoices && !moveChoices.hidden && librarySelected.size > 0){
      moveChoices.replaceChildren(); var heading=document.createElement('div');heading.className='library-move-heading';heading.textContent='Move '+librarySelected.size+' item'+(librarySelected.size===1?'':'s')+' to:';moveChoices.appendChild(heading);
      var dests=[['','Remove from folder']];
      org.folders.filter(function(f,idx,arr){return f.kind===kind&&arr.findIndex(function(x){return x.kind===f.kind&&x.name.toLowerCase()===f.name.toLowerCase();})===idx;}).sort(function(a,b){return a.name.localeCompare(b.name,undefined,{sensitivity:'base'});}).forEach(function(f){dests.push([f.id,f.name]);});
      dests.forEach(function(pair){var b=document.createElement('button');b.type='button';b.className='library-folder-row library-move-dest';if(pair[0])b.appendChild(folderSvg());var destLabel=document.createElement('span');destLabel.textContent=pair[1];b.appendChild(destLabel);b.addEventListener('click',function(){window.__bulkPatch && window.__bulkPatch({folder_id:pair[0]||null});moveChoices.hidden=true;});moveChoices.appendChild(b);}); var cancel=document.createElement('button');cancel.type='button';cancel.className='library-folder-row library-move-cancel';cancel.textContent='Cancel';cancel.addEventListener('click',function(){moveChoices.hidden=true;});moveChoices.appendChild(cancel);
    }
    if (sort && sort.value !== librarySort) sort.value = librarySort;

    var items = Object.keys(source).map(function (name) {
      var display = window.getDisplayName ? window.getDisplayName(name, mode) : name;
      var raw = source[name] || '';
      return {
        name: name,
        display: display,
        raw: raw,
        count: itemCount(mode, raw),
        opened: opened[mode + ':' + name] || 0,
        titleMatch: !query || display.toLowerCase().indexOf(query) !== -1,
        snippet: query ? snippetFor(raw, query) : ''
      };
    }).filter(function (item) {
      var metaOrg = window.libraryOrg ? window.libraryOrg.getItem(kind, item.name) : {};
      var folderOk = true ? !metaOrg.archived_at
        : libraryFolderFilter === 'unfiled' ? !metaOrg.folder_id && !metaOrg.archived_at
        : libraryFolderFilter === 'favorites' ? !!metaOrg.is_favorite && !metaOrg.archived_at
        : libraryFolderFilter === 'archived' ? !!metaOrg.archived_at
        : (function(){ var selectedFolder = org.folders.find(function(f){return f.id===libraryFolderFilter;}); var itemFolder = org.folders.find(function(f){return f.id===metaOrg.folder_id;}); return !!selectedFolder && !!itemFolder && selectedFolder.name.toLowerCase()===itemFolder.name.toLowerCase() && !metaOrg.archived_at; })();
      return folderOk && (!query || item.titleMatch || item.snippet);
    });

    org.folders.filter(function(f,idx,arr){return f.kind===kind&&arr.findIndex(function(x){return x.kind===f.kind&&x.name.toLowerCase()===f.name.toLowerCase();})===idx;}).forEach(function(f){if(!items.some(function(it){var o=window.libraryOrg?window.libraryOrg.getItem(kind,it.name):{};var ff=org.folders.find(function(x){return x.id===o.folder_id;});return ff&&ff.name.toLowerCase()===f.name.toLowerCase();}))items.push({name:'__empty_folder__'+f.id,display:f.name,raw:'',count:0,opened:0,titleMatch:true,snippet:'',folderOnly:f});});
    {var canonFolder=function(f){if(!f)return null;return org.folders.find(function(x){return x.kind===kind&&x.name.toLowerCase()===String(f.name||'').toLowerCase();})||f;};
    var folderOf=function(it){var o=window.libraryOrg?window.libraryOrg.getItem(kind,it.name):{};return canonFolder(it.folderOnly||org.folders.find(function(f){return f.id===o.folder_id;}));};
    var sortKey=function(it){var f=folderOf(it);if(!f)return [1,'','0','',it.display.toLowerCase()];var parent=f.parent_id?canonFolder(org.folders.find(function(x){return x.id===f.parent_id&&x.kind===kind;})):null;if(parent)return [0,parent.name.toLowerCase(),'1',f.name.toLowerCase(),it.folderOnly?'':it.display.toLowerCase()];return [0,f.name.toLowerCase(),'0','',it.folderOnly?'':it.display.toLowerCase()];};
    items.sort(function(a,b){var ka=sortKey(a),kb=sortKey(b);for(var i=0;i<ka.length;i++){var c=(typeof ka[i]==='number')?ka[i]-kb[i]:ka[i].localeCompare(kb[i]);if(c)return c;}return 0;});}
    if(false) items.sort(function (a, b) {
      var result;
      if (query && a.titleMatch !== b.titleMatch) return a.titleMatch ? -1 : 1;
      if (librarySort === 'name') result = a.display.localeCompare(b.display);
      else if (librarySort === 'count') result = a.count - b.count || a.display.localeCompare(b.display);
      else result = a.opened - b.opened || a.display.localeCompare(b.display);
      return result * librarySortDir;
    });

    list.replaceChildren();
    if(false){var selected=org.folders.find(function(f){return f.id===libraryFolderFilter;});if(selected){var fh=document.createElement('div');fh.className='library-folder-heading';fh.textContent='📁 '+selected.name;list.appendChild(fh);}}
    if (!items.length) {
      var empty = document.createElement('p');
      empty.className = 'library-empty';
      empty.textContent = libraryText('libraryNoMatches', 'No matches.');
      list.appendChild(empty);
      return;
    }

    var lastFolder='';
    items.forEach(function (item) {
      var itemOrg2=window.libraryOrg?window.libraryOrg.getItem(kind,item.name):{};var _rawFolder=item.folderOnly||org.folders.find(function(f){return f.id===itemOrg2.folder_id;});var itemFolder=_rawFolder?(org.folders.find(function(f){return f.kind===kind&&f.name.toLowerCase()===String(_rawFolder.name||'').toLowerCase();})||_rawFolder):null;
      var parentFolder=itemFolder&&itemFolder.parent_id?org.folders.find(function(x){return x.id===itemFolder.parent_id&&x.kind===kind;}):null;var parentCollapsed=parentFolder&&!libraryExpandedFolders.has(folderKey(kind,parentFolder));if(itemFolder&&!parentCollapsed&&itemFolder.id!==lastFolder){lastFolder=itemFolder.id;var gh=document.createElement('button');gh.type='button';gh.className='library-folder-heading'+(itemFolder.parent_id?' library-folder-nested':'');var tri=document.createElement('span');tri.className='library-folder-triangle';tri.textContent=libraryExpandedFolders.has(folderKey(kind,itemFolder))?'▾':'▸';gh.appendChild(tri);gh.appendChild(folderSvg());var fname=document.createElement('span');fname.className='library-folder-name';fname.textContent=itemFolder.name;gh.appendChild(fname);gh.addEventListener('click',function(){setFolderOpen(kind,itemFolder,!libraryExpandedFolders.has(folderKey(kind,itemFolder)));renderLibrary();});var wrap=document.createElement('div');wrap.className='library-folder-heading-row';wrap.appendChild(gh);var menu=document.createElement('button');menu.type='button';menu.className='library-folder-menu';menu.textContent='⋯';menu.setAttribute('aria-label','Folder options');menu.addEventListener('click',function(){folderModal(itemFolder.name,'',null,'Rename',async function(){return false;});var box=document.querySelector('#folder-modal .folder-modal');var actions=box.querySelector('.folder-modal-actions');var del=document.createElement('button');del.type='button';del.textContent='Delete';del.addEventListener('click',function(){document.getElementById('folder-modal').remove();var count=items.filter(function(it){var o=window.libraryOrg?window.libraryOrg.getItem(kind,it.name):{};var f=org.folders.find(function(x){return x.id===o.folder_id;});return f&&f.name.toLowerCase()===itemFolder.name.toLowerCase();}).length;folderModal('Delete folder?','Delete '+itemFolder.name+'? Its files will become unfiled, not deleted.',null,'Delete folder',async function(_v,deleteFiles){var org2=window.libraryOrg.load();var ids=org2.folders.filter(function(f){return f.kind===kind&&f.name.toLowerCase()===itemFolder.name.toLowerCase();}).map(function(f){return f.id;});for(var id of ids){if(window.cloudSync&&window.cloudSync.deleteFolder)await window.cloudSync.deleteFolder(kind,id,deleteFiles);}var bucket=kind==='deck'?org2.decks:org2.notes;Object.keys(bucket).forEach(function(name){if(ids.indexOf(bucket[name].folder_id)!==-1){if(deleteFiles){var st=window.getState();var src=kind==='deck'?Object.assign({},st.lists):Object.assign({},st.notes);delete src[name];window.setState(kind==='deck'?{lists:src}:{notes:src});delete bucket[name];}else bucket[name].folder_id=null;}});org2.folders=org2.folders.filter(function(f){return ids.indexOf(f.id)===-1;});window.libraryOrg.save(org2);forgetFolderState(kind,itemFolder);renderLibrary();},'Also delete '+count+' files inside');});actions.insertBefore(del,actions.firstChild);var moveBtn=document.createElement('button');moveBtn.type='button';moveBtn.textContent='Move folder';moveBtn.addEventListener('click',function(){document.getElementById('folder-modal').remove();folderModal('Move folder','Move '+itemFolder.name+' into:',null,'Top level',async function(){var org2=window.libraryOrg.load();org2.folders.filter(function(f){return f.kind===kind&&f.name.toLowerCase()===itemFolder.name.toLowerCase();}).forEach(async function(f){f.parent_id=null;if(window.cloudSync&&window.cloudSync.moveFolder)await window.cloudSync.moveFolder(f.id,null);});window.libraryOrg.save(org2);renderLibrary();});var box2=document.querySelector('#folder-modal .folder-modal');var acts=box2.querySelector('.folder-modal-actions');org.folders.filter(function(f){return f.kind===kind&&f.name.toLowerCase()!==itemFolder.name.toLowerCase()&&!f.parent_id;}).sort(function(a,b){return b.name.localeCompare(a.name,undefined,{sensitivity:'base'});}).forEach(function(dest){var b=document.createElement('button');b.type='button';b.className='library-move-dest';b.appendChild(folderSvg());var destLabel2=document.createElement('span');destLabel2.textContent=dest.name;b.appendChild(destLabel2);b.addEventListener('click',async function(){var org2=window.libraryOrg.load();var targets=org2.folders.filter(function(f){return f.kind===kind&&f.name.toLowerCase()===itemFolder.name.toLowerCase();});await Promise.all(targets.map(async function(f){f.parent_id=dest.id;if(window.cloudSync&&window.cloudSync.moveFolder)await window.cloudSync.moveFolder(f.id,dest.id);}));window.libraryOrg.save(org2);document.getElementById('folder-modal').remove();renderLibrary();});acts.insertBefore(b,acts.firstChild);});});actions.insertBefore(moveBtn,actions.firstChild);var renameBtn=actions.lastChild;renameBtn.addEventListener('click',function(){document.getElementById('folder-modal').remove();folderModal('Rename folder','',itemFolder.name,'Rename',async function(value){var name=value.trim();if(!name)return false;var org2=window.libraryOrg.load();if(org2.folders.some(function(f){return f.kind===kind&&f.id!==itemFolder.id&&f.name.toLowerCase()===name.toLowerCase();})){window.alert('Folder already exists');return false;}var ids=org2.folders.filter(function(f){return f.kind===kind&&f.name.toLowerCase()===itemFolder.name.toLowerCase();});for(var f of ids){if(window.cloudSync&&window.cloudSync.renameFolder)await window.cloudSync.renameFolder(f.id,name);f.name=name;}window.libraryOrg.save(org2);renameFolderState(kind,itemFolder,name);renderLibrary();});});});wrap.appendChild(menu);list.appendChild(wrap);} if(item.folderOnly) return; if(parentCollapsed) return; if(itemFolder&&!libraryExpandedFolders.has(folderKey(kind,itemFolder))) return;
      var row = document.createElement('div');
      row.className = 'library-item' + (item.name === active ? ' active' : '') + (itemFolder ? ' library-item-indented' : '') + (parentFolder ? ' library-item-nested' : '');

      // Deck/note tiles are real links (right-click / ctrl-click
      // opens that item in a new tab via its hash route); plain
      // clicks keep the in-place pick below.
      var main = document.createElement('a');
      main.href = (mode === 'notes' ? '#/notes/' : '#/decks/') +
        encodeURIComponent(item.name);
      main.className = 'library-item-main';
      var nameEl = document.createElement('span');
      nameEl.className = 'library-item-name';
      nameEl.textContent = item.display;
      var meta = document.createElement('span');
      meta.className = 'library-item-meta';
      meta.textContent = mode === 'notes'
        ? item.count + ' ' + libraryText('libraryWords', 'words')
        : item.count + ' ' + libraryText('libraryCards', 'cards');
      main.appendChild(nameEl);
      main.appendChild(meta);
      var aiBadge = mode === 'lists' ? aiReviewBadge(item) : null;
      if (aiBadge) {
        var aiSub = document.createElement('span');
        aiSub.className = 'library-item-ai-sub';
        aiSub.textContent = aiBadge.sub;
        main.appendChild(aiSub);
      }
      if (item.snippet && !item.titleMatch) {
        var snip = document.createElement('span');
        snip.className = 'library-item-snippet';
        snip.textContent = item.snippet;
        main.appendChild(snip);
      }
      main.addEventListener('click', function (e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
        e.preventDefault();
        pickLibraryItem(mode, item.name);
      });
      if (librarySelectMode && LOCKED.indexOf(item.name) === -1) {
        var check = document.createElement('input');
        check.type = 'checkbox'; check.className = 'library-select-check'; check.checked = librarySelected.has(item.name);
        check.setAttribute('aria-label', 'Select ' + item.display);
        check.addEventListener('change', function () { check.checked ? librarySelected.add(item.name) : librarySelected.delete(item.name); if (window.__syncBulkMove) window.__syncBulkMove(); if (window.__syncBulkDelete) window.__syncBulkDelete(); });
        row.appendChild(check);
      }
      row.appendChild(main);
      if (aiBadge) {
        var badgeEl = document.createElement('span');
        badgeEl.className = 'ai-review-badge ' + aiBadge.cls;
        badgeEl.textContent = aiBadge.text;
        row.appendChild(badgeEl);
      }

      if (LOCKED.indexOf(item.name) === -1) {
        var pen = document.createElement('button');
        pen.type = 'button';
        pen.className = 'library-rename';
        pen.title = libraryText('rename', 'Rename');
        pen.setAttribute('aria-label', libraryText('rename', 'Rename') + ' ' + item.display);
        pen.textContent = '✎';
        pen.addEventListener('click', function (e) {
          e.stopPropagation();
          pickLibraryItem(mode, item.name);
          var actions = mode === 'lists' ? window.listActions : window.noteActions;
          if (actions && typeof actions.rename === 'function') { var oldName=item.name; var oldOrg=window.libraryOrg?window.libraryOrg.getItem(kind,oldName):null; actions.rename(); var tries=0;var timer=setInterval(function(){tries++;var st=window.getState();var newName=mode==='notes'?st.activeNote:st.activeList;if(oldOrg&&newName&&newName!==oldName&&window.libraryOrg){window.libraryOrg.setItem(kind,newName,oldOrg);clearInterval(timer);renderLibrary();}else if(tries>120)clearInterval(timer);},250); }
        });
        row.appendChild(pen);
      }
      list.appendChild(row);
    });
  }

  function pickLibraryItem(mode, name) {
    if (window.getState().viewMode !== mode) setMode(mode);
    markOpened(mode, name);
    if (viewSelect) {
      viewSelect.value = name;
      viewSelect.dispatchEvent(new Event('change'));
    }
    if(window.innerWidth<=700){var sb=document.getElementById('library-sidebar');if(sb)sb.classList.add('library-collapsed');}
    renderLibrary();
  }

  // Duplicate names: block create/rename to a name another deck or
  // note already shows (trimmed, case-insensitive), including the
  // Sample Deck / Sample Notes display names of the default items.
  var nameGuard = null;
  function displayNameTaken(mode, name, excludeKey) {
    var state = window.getState();
    var source = mode === 'notes' ? (state.notes || {}) : (state.lists || {});
    var wanted = String(name || '').trim().toLowerCase();
    return Object.keys(source).some(function (key) {
      if (key === excludeKey) return false;
      var shown = window.getDisplayName ? window.getDisplayName(key, mode) : key;
      return String(shown).trim().toLowerCase() === wanted;
    });
  }
  function showDuplicateAlert(mode) {
    var key = mode === 'notes' ? 'errNoteExists' : 'errListExists';
    var text = libraryText(key, mode === 'notes'
      ? 'A note with that name already exists.'
      : 'A deck with that name already exists.');
    nameGuard = null;
    // Notice on the shared confirm modal so the text is in the DOM.
    // showAlert may not exist in modal.js; a native alert fallback
    // would leave no visible message (and tests cannot see it).
    if (typeof window.showConfirm === 'function' &&
        document.getElementById('confirm-modal')) {
      var cancel = document.getElementById('confirm-modal-cancel');
      var input = document.getElementById('confirm-modal-input');
      window.showConfirm('', text, libraryText('ok', 'OK'), function () {
        if (cancel) cancel.hidden = false;
      });
      if (input) { input.value = ''; input.hidden = true; }
      if (cancel) cancel.hidden = true;
      var msg = document.getElementById('confirm-modal-message');
      if (msg && msg.textContent !== text) msg.textContent = text;
      return;
    }
    if (typeof window.showAlert === 'function') window.showAlert('', text);
    else window.alert(text);
  }
  // Snapshot of keys, shown names, values, and active item, copied
  // by value. State updates may mutate the previous lists/notes
  // object in place, so prev.* cannot be trusted to lack new keys.
  function snapshotLibrary() {
    var state = window.getState ? window.getState() : {};
    function snap(mode, source, active) {
      var keys = Object.keys(source || {});
      var shown = {};
      var values = {};
      keys.forEach(function (k) {
        shown[k] = String(window.getDisplayName
          ? window.getDisplayName(k, mode) : k).trim().toLowerCase();
        values[k] = source[k];
      });
      return { keys: keys, shown: shown, values: values, active: active };
    }
    return {
      lists: snap('lists', state.lists, state.activeList),
      notes: snap('notes', state.notes, state.activeNote)
    };
  }
  var librarySnapshot = null;
  function guardBlocks(mode, raw, exclude) {
    return !!(raw && String(raw).trim() &&
      displayNameTaken(mode, raw, exclude));
  }
  // Layered guard. The create/rename prompt does not always go
  // through window.showPrompt (it may use the confirm modal with
  // an input, or its own modal), and the action/prompt functions
  // can be replaced after init, so: re-wrap whatever is present
  // on every render, wrap both prompt and confirm callbacks, and
  // keep a state-subscription backstop that reverts a duplicate
  // create/rename and shows the alert if every wrapper is bypassed.
  function installNameGuard() {
    if (typeof window.showPrompt === 'function' &&
        !window.showPrompt._nameGuard) {
      var origPrompt = window.showPrompt;
      var promptWrapper = function (title, msg, def, cb) {
        origPrompt(title, msg, def, function (raw) {
          var guard = nameGuard; nameGuard = null;
          if (guard && guardBlocks(guard.mode, raw, guard.exclude)) {
            showDuplicateAlert(guard.mode);
            return;
          }
          cb(raw);
        });
      };
      promptWrapper._nameGuard = true;
      window.showPrompt = promptWrapper;
    }
    if (typeof window.showConfirm === 'function' &&
        !window.showConfirm._nameGuard) {
      var origConfirm = window.showConfirm;
      var confirmWrapper = function (title, msg, okLabel, cb) {
        var rest = Array.prototype.slice.call(arguments, 4);
        origConfirm.apply(null, [title, msg, okLabel, function (raw) {
          var guard = nameGuard;
          if (guard) {
            var value = typeof raw === 'string' ? raw : null;
            if (value === null) {
              var input = document.getElementById('confirm-modal-input');
              if (input && !input.hidden) value = input.value;
            }
            if (value !== null) {
              nameGuard = null;
              if (guardBlocks(guard.mode, value, guard.exclude)) {
                showDuplicateAlert(guard.mode);
                return;
              }
            }
          }
          if (typeof cb === 'function') cb(raw);
        }].concat(rest));
      };
      confirmWrapper._nameGuard = true;
      window.showConfirm = confirmWrapper;
    }
    [['lists', 'listActions', 'activeList'], ['notes', 'noteActions', 'activeNote']]
      .forEach(function (cfg) {
        var actions = window[cfg[1]];
        if (!actions) return;
        ['create', 'rename'].forEach(function (fn) {
          if (typeof actions[fn] !== 'function' || actions[fn]._nameGuard) return;
          var orig = actions[fn];
          var wrapped = function () {
            var state = window.getState();
            librarySnapshot = snapshotLibrary();
            nameGuard = { mode: cfg[0], at: Date.now(),
              exclude: fn === 'rename' ? state[cfg[2]] : null,
              snapshot: librarySnapshot };
            return orig.apply(this, arguments);
          };
          wrapped._nameGuard = true;
          actions[fn] = wrapped;
        });
      });
    if (!installNameGuard._cancelWired) {
      installNameGuard._cancelWired = true;
      document.addEventListener('click', function (e) {
        if (e.target && e.target.id === 'confirm-modal-cancel') {
          nameGuard = null;
        }
      }, true);
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') nameGuard = null;
      }, true);
    }
    if (window.subscribe && !installNameGuard._subscribed) {
      installNameGuard._subscribed = true;
      if (!librarySnapshot) librarySnapshot = snapshotLibrary();
      window.subscribe(function (state, prev) {
        if (installNameGuard._reverting) return;
        if (document.documentElement.classList.contains('cloud-loading')) {
          librarySnapshot = snapshotLibrary();
          return;
        }
        var before = (nameGuard && nameGuard.snapshot) || librarySnapshot ||
          snapshotLibrary();
        var handled = false;
        [['lists', state.lists, 'activeList'],
         ['notes', state.notes, 'activeNote']]
          .forEach(function (cfg) {
            var mode = cfg[0], cur = cfg[1] || {};
            var snap = before[mode];
            var newKeys = Object.keys(cur).filter(function (k) {
              return snap.keys.indexOf(k) === -1;
            });
            newKeys.forEach(function (key) {
              var shown = String(window.getDisplayName
                ? window.getDisplayName(key, mode) : key)
                .trim().toLowerCase();
              var dupOfSnap = snap.keys.some(function (k) {
                return !(nameGuard && k === nameGuard.exclude) &&
                  snap.shown[k] === shown;
              });
              var dupOfCur = Object.keys(cur).some(function (k) {
                if (k === key) return false;
                var other = window.getDisplayName
                  ? window.getDisplayName(k, mode) : k;
                return String(other).trim().toLowerCase() === shown;
              });
              if (!dupOfSnap && !dupOfCur) return;
              var guard = nameGuard;
              var guardLive = guard && guard.mode === mode &&
                Date.now() - guard.at < 5 * 60 * 1000;
              handled = true;
              installNameGuard._reverting = true;
              if (guardLive) {
                // Create/rename bypassed the prompt wrappers, or
                // state was mutated in place: remove the new key,
                // restore a renamed-away key, and alert in the DOM.
                var next = {};
                Object.keys(cur).forEach(function (k) {
                  if (k !== key) next[k] = cur[k];
                });
                var active = state[cfg[2]];
                if (guard.exclude && !(guard.exclude in next) &&
                    snap.keys.indexOf(guard.exclude) !== -1) {
                  next[guard.exclude] = cur[key] !== undefined
                    ? cur[key] : snap.values[guard.exclude];
                  if (active === key) active = guard.exclude;
                } else if (active === key) {
                  active = snap.active in next ? snap.active
                    : Object.keys(next)[0];
                }
                var patch = mode === 'notes'
                  ? { notes: next, activeNote: active }
                  : { lists: next, activeList: active,
                      rows: window.parseList && next[active] !== undefined
                        ? window.parseList(next[active]) : state.rows };
                nameGuard = null;
                window.setState(patch);
                installNameGuard._reverting = false;
                librarySnapshot = snapshotLibrary();
                showDuplicateAlert(mode);
                return;
              }
              // Import naming: an imported file whose name collides
              // with a shown name (e.g. Sample Notes.txt) is renamed
              // with a number instead of a second same-name file.
              var n = 2, candidate = key + ' (' + n + ')';
              while (candidate in cur || displayNameTaken(mode, candidate, key)) {
                n++; candidate = key + ' (' + n + ')';
              }
              var renamed = {};
              Object.keys(cur).forEach(function (k) {
                renamed[k === key ? candidate : k] = cur[k];
              });
              var patch2 = mode === 'notes'
                ? { notes: renamed, activeNote: state.activeNote === key ? candidate : state.activeNote }
                : { lists: renamed, activeList: state.activeList === key ? candidate : state.activeList };
              window.setState(patch2);
              installNameGuard._reverting = false;
              librarySnapshot = snapshotLibrary();
            });
          });
        if (!handled) librarySnapshot = snapshotLibrary();
      });
    }
  }

  function initLibrary() {
    installNameGuard();
    {var vr=document.querySelector('.view-row');var at=document.getElementById('active-item-title');var mg=document.getElementById('mgmt-menu-btn');if(vr&&at&&mg)vr.insertBefore(at,mg);}
    var navBtn2=document.getElementById('mobile-nav-shield'); var mgmtBtn=document.getElementById('mgmt-menu-btn');
    if(navBtn2)navBtn2.addEventListener('click',function(){var g=document.getElementById('mgmt-group');if(g)g.classList.remove('open');});
    if(mgmtBtn)mgmtBtn.addEventListener('click',function(){closeMobileNavMenu();});
    var mgmtGroup=document.getElementById('mgmt-group'); if(mgmtGroup&&!document.getElementById('mgmt-rename-btn')){var rb=document.createElement('button');rb.id='mgmt-rename-btn';rb.className='mgmt-btn';rb.type='button';rb.textContent='Rename';rb.addEventListener('click',function(){var pen=document.querySelector('.library-item.active .library-rename')||document.querySelector('.library-rename');if(pen)pen.click();});mgmtGroup.insertBefore(rb,mgmtGroup.firstChild);}
    setInterval(function(){var mode=window.getState().viewMode;var libraryMode=mode==='lists'||mode==='notes';var sb=document.getElementById('library-sidebar');if(sb)sb.classList.toggle('library-hidden-view',!libraryMode);var vr=document.querySelector('.view-row');if(vr)vr.style.display=libraryMode?'flex':'none';},250);
    var search = document.getElementById('library-search');
    var sort = document.getElementById('library-sort');
    if (search) search.addEventListener('input', function () {
      libraryQuery = search.value || '';
      renderLibrary();
    });
    if (sort) {
      sort.value = librarySort;
      sort.addEventListener('change', function () {
        librarySort = sort.value;
        librarySortDir = librarySort === 'name' ? 1 : -1;
        syncSortDir();
        try { localStorage.setItem('vault-recall:librarySort', librarySort); } catch (e) {}
        renderLibrary();
      });
    }
    document.addEventListener('change', function (event) { if (event.target && event.target.id === 'library-folder-filter') { libraryFolderFilter = event.target.value; renderLibrary(); } });
    var newFolder = document.getElementById('library-new-folder');
    if (newFolder) newFolder.addEventListener('click', async function () {
      var name = await new Promise(function(resolve){folderModal('New Folder','', '', 'Create', function(value){resolve(value);});});
      if (!name || !name.trim()) return;
      var state = window.getState(); var kind = state.viewMode === 'notes' ? 'note' : 'deck';
      var existingOrg = window.libraryOrg ? window.libraryOrg.load() : { folders: [] };
      var folder = existingOrg.folders.find(function (f) { return f.kind === kind && f.name.toLowerCase() === name.trim().toLowerCase(); }) || null; if(folder){window.alert('Folder already exists');return;}
      if (!folder && window.cloudSync && window.cloudSync.isAuthenticated() && window.cloudSync.createFolder) folder = await window.cloudSync.createFolder(kind, name);
      if (!folder && window.libraryOrg) folder = window.libraryOrg.createFolder(kind, name);
      if (folder && window.libraryOrg) {
        var org = window.libraryOrg.load();
        if (!org.folders.some(function (f) { return f.id === folder.id; })) { org.folders.push(folder); window.libraryOrg.save(org); }
        setFolderOpen(kind,folder,true);
      }
      renderLibrary();
    });
    var selectModeBtn = document.getElementById('library-select-mode');
    if (selectModeBtn) selectModeBtn.addEventListener('click', function () {
      librarySelectMode = !librarySelectMode;
      if (!librarySelectMode) librarySelected.clear();
      if (window.__syncBulkMove) window.__syncBulkMove();
      if (window.__syncBulkDelete) window.__syncBulkDelete();
      selectModeBtn.textContent = librarySelectMode ? 'Organize Off' : 'Organize';
      var tools = document.getElementById('library-bulk-tools'); if (tools) tools.hidden = !librarySelectMode;
      renderLibrary();
    });
    async function bulkPatch(patch) {
      var state = window.getState(); var kind = state.viewMode === 'notes' ? 'note' : 'deck';
      for (var name of Array.from(librarySelected)) {
        if (window.libraryOrg) window.libraryOrg.setItem(kind, name, patch);
        if (window.cloudSync && window.cloudSync.setItemOrganization) {
          var itemId = kind === 'deck' ? window.cloudSync.getDeckId(name) : window.cloudSync.getNoteId(name);
          if (itemId) await window.cloudSync.setItemOrganization(kind, itemId, patch);
        }
      }
      librarySelected.clear(); if (window.__syncBulkMove) window.__syncBulkMove(); renderLibrary();
    }
    window.__bulkPatch = bulkPatch;
    var bulkMove = document.getElementById('library-bulk-move');
    function syncBulkMove(){
      if (!bulkMove) return;
      bulkMove.disabled = librarySelected.size === 0;
      bulkMove.setAttribute('aria-disabled', String(librarySelected.size === 0));
      if (librarySelected.size === 0) {
        var choices = document.getElementById('library-move-choices');
        if (choices) choices.hidden = true;
      }
    }
    window.__syncBulkMove = syncBulkMove;
    if (bulkMove) bulkMove.addEventListener('click', function () {
      if (librarySelected.size === 0) { syncBulkMove(); return; }
      var choices=document.getElementById('library-move-choices');
      if(choices){choices.hidden=!choices.hidden; renderLibrary();}
    });
    syncBulkMove();
    var bulkDelete = document.getElementById('library-bulk-delete');
    function syncBulkDelete() {
      if (!bulkDelete) return;
      bulkDelete.disabled = librarySelected.size === 0;
      bulkDelete.setAttribute('aria-disabled', String(librarySelected.size === 0));
    }
    window.__syncBulkDelete = syncBulkDelete;
    if (bulkDelete) bulkDelete.addEventListener('click', function () {
      var names = Array.from(librarySelected)
        .filter(function (n) { return LOCKED.indexOf(n) === -1; });
      if (!names.length) { syncBulkDelete(); return; }
      var mode = window.getState().viewMode === 'notes' ? 'notes' : 'lists';
      var doDelete = function () {
        var state = window.getState();
        var source = Object.assign({}, mode === 'notes' ? state.notes : state.lists);
        names.forEach(function (n) { delete source[n]; });
        if (window.libraryOrg) {
          var org = window.libraryOrg.load();
          var bucket = mode === 'notes' ? org.notes : org.decks;
          names.forEach(function (n) { delete bucket[n]; });
          window.libraryOrg.save(org);
        }
        librarySelected.clear();
        if (mode === 'notes') {
          if (!Object.keys(source).length) source['__DEFAULT_NOTE__'] = '';
          var nextNote = state.activeNote in source
            ? state.activeNote : Object.keys(source)[0];
          window.setState({ notes: source, activeNote: nextNote, noteActive: true });
        } else {
          if (!Object.keys(source).length) source['__DEFAULT_LIST__'] = '';
          var nextList = state.activeList in source
            ? state.activeList : Object.keys(source)[0];
          window.setState({ lists: source, activeList: nextList,
            rows: window.parseList ? window.parseList(source[nextList]) : [{ a: '', b: '' }] });
          if (typeof window.__gridRerender__ === 'function') window.__gridRerender__();
        }
        if (window.__syncBulkMove) window.__syncBulkMove();
        syncBulkDelete();
        renderLibrary();
      };
      var title = libraryText('libBulkDeleteTitle', 'Delete selected?');
      var body = libraryText('libBulkDeleteBody',
        'Delete {n} selected item(s)? This cannot be undone.')
        .replace('{n}', String(names.length));
      if (typeof window.showConfirm === 'function') {
        window.showConfirm(title, body, libraryText('delete', 'Delete'), doDelete);
      } else if (window.confirm(body)) doDelete();
    });
    syncBulkDelete();
    var bulkFav = document.getElementById('library-bulk-favorite');
    if (bulkFav) bulkFav.addEventListener('click', function () { bulkPatch({ is_favorite: true }); });
    var bulkArchive = document.getElementById('library-bulk-archive');
    if (bulkArchive) bulkArchive.addEventListener('click', function () { bulkPatch({ archived_at: new Date().toISOString() }); });
    var dir = document.getElementById('library-sort-dir');
    if (dir) dir.addEventListener('click', function () {
      librarySortDir *= -1;
      syncSortDir();
      renderLibrary();
    });
    syncSortDir();
    var state = window.getState();
    markOpened(state.viewMode === 'notes' ? 'notes' : 'lists', state.viewMode === 'notes' ? state.activeNote : state.activeList);
    renderLibrary();
    window.addEventListener('cloud-hydrated', renderLibrary);
  }

  function syncSortDir() {
    var dir = document.getElementById('library-sort-dir');
    if (dir) dir.textContent = librarySortDir === 1 ? '↑' : '↓';
  }

  // ─── Init ────────────────────────────────────────────────────────────────
  function initWorkspaceToggle() {
    toggle     = document.getElementById('seg-toggle');
    viewSelect = document.getElementById('view-select');
    if (!toggle || !viewSelect) return;

    ensureCustomDropdown();
    initMobileNav();
    initLibrary();

    if (vsBtn && vsList) {
      vsBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        var willOpen = !vsList.classList.contains('open');
        closeAllMenus(vsList);
        vsList.classList.toggle('open', willOpen);
      });
      document.addEventListener('click', function () { vsList.classList.remove('open'); });
    }

    // Wire toggle buttons
    document.querySelectorAll('.seg-btn[data-mode]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        if (btn.id === 'qbank-open-btn') return; // handled by qbank.js
        // Nav items are links now: modified clicks open a new tab
        // untouched; plain clicks keep the in-place mode switch
        // (main.js syncs the hash), so no anchor navigation.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
        e.preventDefault();
        setMode(btn.dataset.mode);
      });
    });

    // Wire the (hidden) native dropdown
    viewSelect.addEventListener('change', onDropdownChange);

    // Wire privacy link
    var privacyLink = document.getElementById('privacy-link');
    if (privacyLink) {
      privacyLink.addEventListener('click', function (e) {
        e.preventDefault();
        // Capture where the user actually is from the visible mode
        // and hash, not only state: on Home the two can diverge
        // (state still 'lists' while data-view-mode is 'home'),
        // which sent Back to Decks. Remember after setMode so
        // setMode's state-based capture cannot overwrite this.
        var visibleMode = document.body.getAttribute('data-view-mode');
        var fromMode = window.location.hash === '#/home' ? 'home'
          : (PRIVACY_RETURN_MODES.indexOf(visibleMode) !== -1 ? visibleMode
            : window.getState().viewMode);
        setMode('privacy');
        rememberPrivacyReturnMode(fromMode);
      });
    }

    // Wire privacy back button
    var privacyBackBtn = document.getElementById('privacy-back-btn');
    if (privacyBackBtn) {
      privacyBackBtn.addEventListener('click', function () {
        var returnMode = privacyReturnMode();
        setMode(returnMode);
        if (returnMode === 'home') {
          if (window.storage) window.storage.set('viewMode', 'home');
          try { window.history.replaceState(null, '', '#/home'); } catch (e) { /* hash stays */ }
          if (window.setState) window.setState({ viewMode: 'home', noteActive: false });
        }
        applyMode();
        if (returnMode === 'home') {
          // Home visibility keys off data-view-mode; force it last
          // so a state/attribute divergence cannot keep Home hidden.
          document.documentElement.setAttribute('data-view-mode', 'home');
          document.body.setAttribute('data-view-mode', 'home');
        }
      });
    }

    // Wire management buttons
    var mgmtNew    = document.getElementById('mgmt-new-btn');
    var mgmtDelete = document.getElementById('mgmt-delete-btn');

    function runMgmt(action) {
      var mode = window.getState().viewMode;
      var actions = (mode === 'lists') ? window.listActions : window.noteActions;
      if (actions && typeof actions[action] === 'function') {
        actions[action]();
      }
    }

    if (mgmtNew)    mgmtNew.addEventListener('click',    function () { runMgmt('create'); });
    if (mgmtDelete) mgmtDelete.addEventListener('click', function () { runMgmt('remove'); });

    // Actions popup (⋯)
    var menuBtn = document.getElementById('mgmt-menu-btn');
    var menuGroup = document.getElementById('mgmt-group');

    function closeMenu() {
      if (!menuGroup) return;
      menuGroup.classList.remove('open');
      if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false');
    }

    if (menuBtn && menuGroup) {
      menuBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        var willOpen = !menuGroup.classList.contains('open');
        closeAllMenus(menuGroup);
        var open = menuGroup.classList.toggle('open', willOpen);
        menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
      menuGroup.addEventListener('click', closeMenu);
      document.addEventListener('click', function (e) {
        if (!menuGroup.contains(e.target) && e.target !== menuBtn) closeMenu();
      });
    }

    // React to state changes
    window.subscribe(function (state, prev) {
      if (state.viewMode !== prev.viewMode) {
        applyMode();
      }
      if (state.lists !== prev.lists
       || state.activeList !== prev.activeList
       || state.notes !== prev.notes
       || state.activeNote !== prev.activeNote
       || state.lang !== prev.lang) {
        refreshDropdown();
        renderLibrary();
      }
    });

    // Initial render
    applyMode();
  }

  // ─── Mode switching ──────────────────────────────────────────────────────
  function setMode(mode) {
    var state = window.getState();
    if (state.viewMode === mode) { applyMode(); return; }

    if (mode === 'privacy') rememberPrivacyReturnMode(state.viewMode);

    // Save the current grid into its list before leaving Lists mode
    if (state.viewMode === 'lists' && typeof window.serializeGrid === 'function') {
      var lists = Object.assign({}, state.lists);
      if (state.activeList) {
        lists[state.activeList] = window.serializeGrid();
        window.setState({ lists: lists });
      }
    }

    // Update state layout keys
    if (mode === 'notes') {
      var lastNote = state.activeNote;
      var noteExists = lastNote && lastNote in state.notes;
      var targetNote = noteExists ? lastNote : Object.keys(state.notes)[0];
      window.setState({
        viewMode: 'notes',
        noteActive: !!targetNote,
        activeNote: targetNote || null
      });
    } else {
      window.setState({
        viewMode: mode,
        noteActive: false
      });
    }

    applyMode();
  }

  function applyMode() {
    var state = window.getState();
    var mode = state.viewMode || 'lists';

    document.documentElement.setAttribute('data-view-mode', mode);
    document.body.setAttribute('data-view-mode', mode);

    // The onboarding hint is hidden on Home by CSS; Privacy had no
    // such rule, so it covered the Back button on mobile.
    var hint = document.getElementById('onboarding-hint');
    var hintBackdrop = document.getElementById('onboarding-backdrop');
    var hideHint = mode === 'home' || mode === 'privacy';
    if (hint) hint.style.display = hideHint ? 'none' : '';
    if (hintBackdrop) hintBackdrop.style.display = hideHint ? 'none' : '';

    document.querySelectorAll('.seg-btn[data-mode]').forEach(function (b) {
      if (b.dataset.mode) {
        b.classList.toggle('active', b.dataset.mode === mode);
      }
    });

    if (mode !== 'analytics' && mode !== 'governance') {
      refreshDropdown();
    }
    syncMobileNav();
    renderLibrary();

    if (typeof window.updateCharCount === 'function') window.updateCharCount();
  }

  // ─── Dropdown ────────────────────────────────────────────────────────────
  function refreshDropdown() {
    var state = window.getState();
    var mode = state.viewMode || 'lists';

    if (!viewSelect) return;
    viewSelect.replaceChildren();

    if (mode === 'lists') {
      var listNames = Object.keys(state.lists || {});
      listNames.forEach(function (name) {
        var op = document.createElement('option');
        op.value = name;
        op.textContent = (window.getDisplayName) ? window.getDisplayName(name, 'lists') : name;
        viewSelect.appendChild(op);
      });

      viewSelect.value = state.activeList && state.activeList in state.lists
        ? state.activeList
        : (listNames[0] || '');

    } else if (mode === 'notes') {
      var noteNames = Object.keys(state.notes || {});
      noteNames.forEach(function (name) {
        var op = document.createElement('option');
        op.value = name;
        op.textContent = (window.getDisplayName) ? window.getDisplayName(name, 'notes') : name;
        viewSelect.appendChild(op);
      });

      viewSelect.value = state.activeNote && state.activeNote in state.notes
        ? state.activeNote
        : (noteNames[0] || '');
    }

    buildCustom();
    renderLibrary();
  }

  function onDropdownChange() {
    var name = viewSelect.value;
    var state = window.getState();

    if (state.viewMode === 'lists') {
      if (!name || !(name in state.lists)) return;
      if (name === state.activeList) return;

      var lists = Object.assign({}, state.lists);
      if (state.activeList && typeof window.serializeGrid === 'function') {
        lists[state.activeList] = window.serializeGrid();
      }

      window.setState({
        lists: lists,
        activeList: name,
        rows: window.parseList ? window.parseList(lists[name]) : []
      });

      if (typeof window.__gridRerender__ === 'function') window.__gridRerender__();
      if (typeof window.updateCharCount === 'function') window.updateCharCount();
      if (typeof window.syncStartTestButton === 'function') window.syncStartTestButton();

    } else if (state.viewMode === 'notes') {
      if (!name || !(name in state.notes)) return;

      window.setState({
        noteActive: true,
        activeNote: name
      });
    }
  }

  // Force dropdown to update text when language changes
  window.addEventListener('hashchange', syncMobileNav);
  window.addEventListener('language-changed', function() {
    refreshDropdown();
    syncMobileNav();
    renderLibrary();
  });

  window.initWorkspaceToggle = initWorkspaceToggle;
  window.setViewMode = setMode;
})();
// Study-app homepage example: flashcard flip, sample quiz, and
// See how it works scroll. Step color animation stays in
// homepage.js via the existing [data-home-step] hooks.
(function () {
  'use strict';
  var card = document.getElementById('home-flashcard');
  if (card) {
    card.addEventListener('click', function () {
      var flipped = card.getAttribute('aria-pressed') === 'true';
      card.setAttribute('aria-pressed', String(!flipped));
      card.setAttribute('aria-label', !flipped
        ? 'Flashcard. Back: Paris. Activate to flip back to the front.'
        : 'Flashcard. Front: France. Activate to flip and see the back.');
    });
  }
  var options = document.querySelectorAll('#home-quiz-options button');
  var result = document.getElementById('home-quiz-result');
  function localeText(key, fallback) {
    var lang = document.documentElement.lang || 'en';
    var dict = (window.__LOCALES__ && (window.__LOCALES__[lang] || window.__LOCALES__.en)) || {};
    return dict[key] || fallback;
  }
  Array.prototype.forEach.call(options, function (btn) {
    btn.addEventListener('click', function () {
      if (btn.getAttribute('data-correct') === 'true') {
        Array.prototype.forEach.call(options, function (b) {
          b.classList.remove('is-wrong');
          b.disabled = b !== btn;
        });
        btn.classList.add('is-right');
        if (result) result.textContent = localeText('homeQuizRight',
          'Right — Tokyo. That is the back of the Japan row, checked.');
      } else {
        btn.classList.add('is-wrong');
        if (result) result.textContent = localeText('homeQuizWrong',
          'Not that one. Try again — the answer is in the list.');
      }
    });
  });
  var seeHow = document.getElementById('home-see-how');
  if (seeHow) {
    seeHow.addEventListener('click', function () {
      var how = document.getElementById('home-how');
      if (how) how.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }
  var helpBtn = document.getElementById('home-help-btn');
  if (helpBtn) {
    helpBtn.addEventListener('click', function () {
      var toggle = document.getElementById('help-toggle');
      if (toggle) toggle.click();
    });
  }
})();
