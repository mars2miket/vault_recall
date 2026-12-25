// Vault Recall — read-only auditor view.
// Separate from Review: auditors inspect decision evidence, they never
// approve, reject, override, invite, assign, or change records. The
// server RPCs enforce auditor/admin access and log search/view/export.
(function () {
  'use strict';
  var HASH = '#/audit';
  var access = null;
  var records = [];
  var selectedId = null;
  var debounce = null;
  var loadSeq = 0;

  function t(key, fb, vars) {
    var v = window.__i18n__ && window.__i18n__.t ? window.__i18n__.t(key, vars) : null;
    if (!v || v === key) v = fb;
    if (vars) Object.keys(vars).forEach(function (k) {
      v = v.replace('{' + k + '}', String(vars[k]));
    });
    return v;
  }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function workspace() { return document.getElementById('audit-workspace'); }
  function navItems() {
    return document.querySelectorAll('#audit-nav-btn, .mobile-nav-item[data-mode="audit"]');
  }
  function setNavVisible(visible) {
    navItems().forEach(function (n) { n.hidden = !visible; });
  }
  function signedIn() {
    return !!(window.cloudSync && window.cloudSync.isAuthenticated &&
      window.cloudSync.isAuthenticated());
  }
  async function refreshAccess() {
    if (!signedIn() || !window.deckReview || !window.deckReview.getAuditAccess) {
      access = null; setNavVisible(false); return null;
    }
    try {
      access = await window.deckReview.getAuditAccess();
    } catch (e) { access = null; }
    var visible = !!(access && (access.isAuditor || access.isAdmin));
    setNavVisible(visible);
    return access;
  }
  var AUDIT_ACTIVITY = ['audit_search', 'audit_viewed', 'audit_exported',
    'auditor_granted', 'auditor_revoked'];
  function actionLabel(action) {
    var label = String(action || '').replace(/_/g, ' ');
    return label.charAt(0).toUpperCase() + label.slice(1);
  }
  function fmtDate(value) {
    if (!value) return t('auditUnavailable', 'Not stored');
    var d = new Date(value);
    return isNaN(d.getTime()) ? String(value) : d.toLocaleString();
  }
  function findAiEvidence(value, depth) {
    if (!value || typeof value !== 'object' || depth > 4) return null;
    var keys = ['ai_recommendation', 'ai_panel', 'aiPanel', 'panel',
      'recommendation', 'shadow_gap', 'scores'];
    for (var i = 0; i < keys.length; i++) {
      if (value[keys[i]] != null) return value[keys[i]];
    }
    var all = Object.keys(value);
    for (var j = 0; j < all.length; j++) {
      var found = findAiEvidence(value[all[j]], depth + 1);
      if (found != null) return found;
    }
    return null;
  }
  function detailRow(label, value) {
    var row = el('div', 'audit-detail-row');
    row.appendChild(el('span', 'audit-detail-label', label));
    row.appendChild(el('span', 'audit-detail-value',
      value == null || value === '' ? t('auditUnavailable', 'Not stored') : String(value)));
    return row;
  }
  function renderShell() {
    var ws = workspace();
    if (!ws || ws.dataset.ready) return;
    ws.dataset.ready = '1';
    var head = el('div', 'audit-head');
    head.appendChild(el('h2', 'gov-title', t('auditTitle', 'Audit')));
    head.appendChild(el('p', 'gov-sub', t('auditIntro',
      'Read-only decision evidence. Searches, record views, and exports are logged.')));
    var badge = el('span', 'audit-readonly-badge', t('auditReadOnly', 'Read-only'));
    head.appendChild(badge);
    ws.appendChild(head);

    var controls = el('div', 'audit-controls');
    function field(labelKey, labelFb, control) {
      var wrap = el('label', 'audit-field');
      wrap.appendChild(el('span', '', t(labelKey, labelFb)));
      wrap.appendChild(control);
      return wrap;
    }
    var search = el('input', 'ctrl-input');
    search.id = 'audit-search'; search.type = 'search';
    search.placeholder = t('auditSearchPlaceholder', 'Deck, person, action');
    controls.appendChild(field('auditSearch', 'Search', search));

    function select(id, options) {
      var s = el('select', 'ctrl-select'); s.id = id;
      options.forEach(function (o) {
        var opt = el('option', '', o[1]); opt.value = o[0]; s.appendChild(opt);
      });
      return s;
    }
    controls.appendChild(field('auditRecordType', 'Record type', select('audit-record-type', [
      ['', t('auditAllTypes', 'All record types')],
      ['production', t('drRecordProduction', 'Production')],
      ['test', t('drRecordTest', 'Test (UAT)')],
    ])));
    controls.appendChild(field('auditAction', 'Action', select('audit-action', [
      ['', t('auditAllActions', 'All actions')],
      ['approved', 'Approved'], ['rejected', 'Rejected'],
      ['changes_requested', 'Changes requested'],
      ['human_override', 'Human override'],
      ['question_flagged', 'Question flagged'],
      ['assigned', 'Assigned'], ['audit_exported', 'Audit exported'],
      ['audit_search', 'Audit search'], ['audit_viewed', 'Audit viewed'],
      ['auditor_granted', 'Auditor granted'],
      ['auditor_revoked', 'Auditor revoked'],
      ['exception_created', 'Exception created'],
      ['exception_closed', 'Exception closed'],
      ['exception_renewed', 'Exception renewed'],
      ['exception_expired', 'Exception expired'],
    ])));
    controls.appendChild(field('auditOutcome', 'Outcome', select('audit-outcome', [
      ['', t('auditAllOutcomes', 'All outcomes')],
      ['approved', t('auditOutcomeApproved', 'Approved')],
      ['rejected', t('auditOutcomeRejected', 'Rejected')],
      ['changes_requested', t('auditOutcomeChanges', 'Changes requested')],
      ['human_override', t('auditOutcomeOverride', 'Override')],
    ])));
    controls.appendChild(field('auditDate', 'Date', select('audit-date', [
      ['', t('auditAllDates', 'All dates')],
      ['today', t('auditToday', 'Today')],
      ['7', t('auditLast7', 'Last 7 days')],
      ['30', t('auditLast30', 'Last 30 days')],
    ])));
    ws.appendChild(controls);

    var exportRow = el('div', 'audit-export-row');
    [['test', 'drExportAuditTest', 'Export Audit Package (Test)'],
     ['production', 'drExportAuditProduction', 'Export Audit Package (Production)']
    ].forEach(function (pair) {
      var btn = el('button', 'mgmt-btn', t(pair[1], pair[2]));
      btn.type = 'button'; btn.id = 'audit-export-' + pair[0];
      btn.addEventListener('click', function () { downloadExport(pair[0], btn); });
      exportRow.appendChild(btn);
    });
    ws.appendChild(exportRow);
    var status = el('p', 'deck-review-muted'); status.id = 'audit-status';
    status.setAttribute('role', 'status'); ws.appendChild(status);

    var layout = el('div', 'audit-layout');
    var list = el('div', 'audit-list'); list.id = 'audit-list';
    var detail = el('section', 'audit-detail'); detail.id = 'audit-detail';
    detail.appendChild(el('p', 'deck-review-muted',
      t('auditSelectRecord', 'Select a record to inspect its evidence.')));
    layout.appendChild(list); layout.appendChild(detail);
    ws.appendChild(layout);
    var excHead = el('h3', '', t('exceptionTitle', 'Exception register'));
    var excList = el('div', 'audit-list'); excList.id = 'audit-exceptions';
    ws.appendChild(excHead); ws.appendChild(excList);

    search.addEventListener('input', function () {
      clearTimeout(debounce);
      debounce = setTimeout(loadRecords, 350);
    });
    ['audit-record-type', 'audit-action', 'audit-outcome', 'audit-date']
      .forEach(function (id) {
        document.getElementById(id).addEventListener('change', loadRecords);
      });
  }
  function filters() {
    var date = document.getElementById('audit-date').value;
    var from = null;
    if (date === 'today') {
      var d = new Date(); d.setHours(0, 0, 0, 0); from = d.toISOString();
    } else if (date) {
      from = new Date(Date.now() - Number(date) * 86400000).toISOString();
    }
    return {
      search: document.getElementById('audit-search').value.trim() || null,
      recordType: document.getElementById('audit-record-type').value || null,
      action: document.getElementById('audit-action').value || null,
      outcome: document.getElementById('audit-outcome').value || null,
      from: from,
      limit: 100,
    };
  }
  function setStatus(text) {
    var s = document.getElementById('audit-status');
    if (s) s.textContent = text || '';
  }
  async function loadExceptions() {
    var list = document.getElementById('audit-exceptions');
    if (!list || !window.deckReview.listExceptionsAuditor) return;
    try {
      var rows = await window.deckReview.listExceptionsAuditor();
      list.replaceChildren();
      if (!rows || !rows.length) {
        list.appendChild(el('p', 'deck-review-muted',
          t('auditExceptionsEmpty', 'No exceptions recorded.')));
        return;
      }
      rows.forEach(function (x) {
        var row = el('div', 'audit-record' + (x.status === 'expired' ? ' is-expired' : ''));
        row.appendChild(el('strong', '', (x.deck_name || '') + ' — ' + x.status));
        row.appendChild(el('span', '', x.risk_accepted || ''));
        row.appendChild(el('span', 'deck-review-muted',
          [x.owner, x.review_due, x.reason].filter(Boolean).join(' · ')));
        list.appendChild(row);
      });
    } catch (e) { /* exceptions are best effort beside decision records */ }
  }
  async function loadRecords() {
    renderShell();
    var seq = ++loadSeq;
    setStatus(t('auditLoading', 'Loading decision records…'));
    try {
      var rows = await window.deckReview.listAuditRecords(filters());
      if (seq !== loadSeq) return;
      records = Array.isArray(rows) ? rows : [];
      // Auditor activity stays logged and exportable, but it is not
      // decision evidence, so it stays out of the default list. It
      // shows when the Action filter explicitly selects it.
      var chosen = document.getElementById('audit-action').value;
      if (AUDIT_ACTIVITY.indexOf(chosen) === -1) {
        records = records.filter(function (r) {
          return AUDIT_ACTIVITY.indexOf(r.action) === -1;
        });
      }
      renderList();
      setStatus(t('auditShowing', 'Showing {n} records', { n: records.length }));
    } catch (e) {
      if (seq !== loadSeq) return;
      records = []; renderList();
      setStatus((e && e.message) || t('auditLoadFailed', 'Audit records could not be loaded.'));
    }
  }
  function renderList() {
    var list = document.getElementById('audit-list');
    if (!list) return;
    list.replaceChildren();
    if (!records.length) {
      list.appendChild(el('p', 'deck-review-muted',
        t('auditNoRecords', 'No decision records match.')));
      return;
    }
    records.forEach(function (r) {
      var btn = el('button', 'audit-record' + (r.id === selectedId ? ' is-selected' : ''));
      btn.type = 'button'; btn.dataset.auditRecordId = r.id;
      btn.appendChild(el('strong', '', actionLabel(r.action)));
      btn.appendChild(el('span', '', r.deck_name || t('auditNoDeck', 'No deck named')));
      btn.appendChild(el('span', 'deck-review-muted',
        [r.record_type, r.actor_name || r.actor_role, fmtDate(r.created_at)]
          .filter(Boolean).join(' · ')));
      btn.addEventListener('click', function () { openRecord(r.id); });
      list.appendChild(btn);
    });
  }
  async function openRecord(id) {
    selectedId = id; renderList();
    var detail = document.getElementById('audit-detail');
    detail.replaceChildren(el('p', 'deck-review-muted',
      t('auditLoadingDetail', 'Loading evidence…')));
    try {
      var data = await window.deckReview.getAuditRecord(id);
      renderDetail(data || {});
    } catch (e) {
      detail.replaceChildren(el('p', 'deck-review-muted',
        (e && e.message) || t('auditLoadFailed', 'Audit records could not be loaded.')));
    }
  }
  function renderDetail(data) {
    var r = data.record || data;
    var related = Array.isArray(data.related) ? data.related : [];
    var detail = document.getElementById('audit-detail');
    detail.replaceChildren();
    detail.appendChild(el('h3', '', actionLabel(r.action)));
    var ai = findAiEvidence(r.evidence, 0);
    detail.appendChild(detailRow(t('auditAiRecommended', 'What AI recommended'),
      ai == null ? null : (typeof ai === 'string' ? ai : JSON.stringify(ai))));
    detail.appendChild(detailRow(t('auditEvidence', 'Evidence'),
      r.comment || r.question_front || r.reason_code || null));
    detail.appendChild(detailRow(t('auditDecidedBy', 'Who decided'),
      [r.actor_name, r.actor_role].filter(Boolean).join(' · ') || null));
    detail.appendChild(detailRow(t('auditDeck', 'Deck'), r.deck_name));
    detail.appendChild(detailRow(t('auditRecordType', 'Record type'), r.record_type));
    detail.appendChild(detailRow(t('auditWhen', 'When'), fmtDate(r.created_at)));
    detail.appendChild(detailRow(t('auditStatusChange', 'Status change'),
      [r.previous_status, r.new_status].filter(Boolean).join(' → ') || null));
    detail.appendChild(detailRow(t('auditContentHash', 'Content hash'), r.content_hash));
    detail.appendChild(detailRow(t('auditVerification', 'Verification'),
      t('auditVerificationNote',
        'Record hashes are created in the signed export package; use Export and the verifier to check them.')));

    var overrides = related.filter(function (x) { return x.action === 'human_override'; });
    detail.appendChild(el('h4', '', t('auditOverrideHistory', 'Override history')));
    if (!overrides.length) {
      detail.appendChild(el('p', 'deck-review-muted',
        t('auditNoOverrides', 'No override recorded for this request.')));
    } else {
      overrides.forEach(function (o) {
        detail.appendChild(el('p', 'audit-history-row',
          [fmtDate(o.created_at), o.actor_name || o.actor_role, o.comment]
            .filter(Boolean).join(' · ')));
      });
    }
    detail.appendChild(el('h4', '', t('auditRelated', 'Related decision history')));
    related.forEach(function (x) {
      detail.appendChild(el('p', 'audit-history-row',
        [fmtDate(x.created_at), actionLabel(x.action),
         x.actor_name || x.actor_role].filter(Boolean).join(' · ')));
    });

    var actions = el('div', 'audit-disabled-actions');
    ['auditApprove', 'auditReject', 'auditOverride', 'auditInvite'].forEach(function (key, i) {
      var labels = ['Approve', 'Reject', 'Override', 'Invite'];
      var btn = el('button', 'mgmt-btn', t(key, labels[i]));
      btn.type = 'button'; btn.disabled = true;
      btn.title = t('auditReadOnlyTitle', 'Auditors are read-only.');
      actions.appendChild(btn);
    });
    detail.appendChild(actions);
  }
  async function downloadExport(recordType, btn) {
    btn.disabled = true;
    setStatus(t('drExportAuditWorking', 'Building signed audit package…'));
    try {
      var pkg = await window.deckReview.exportAuditPackage(recordType);
      var blob = new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'vault-recall-audit-' + recordType + '-' +
        new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      setStatus(t('drExportAuditDone',
        'Audit package downloaded. The export itself was recorded in the decision log.'));
    } catch (e) {
      setStatus((e && e.message) || t('drExportAuditFailed', 'Audit export failed.'));
    } finally { btn.disabled = false; }
  }
  async function openAudit() {
    var current = await refreshAccess();
    if (!current || !(current.isAuditor || current.isAdmin)) {
      setNavVisible(false);
      if (window.setViewMode) window.setViewMode('lists');
      return;
    }
    if (window.setViewMode) window.setViewMode('audit');
    else if (window.setState) window.setState({ viewMode: 'audit' });
    if (location.hash !== HASH) history.replaceState(null, '', HASH);
    document.querySelectorAll('.seg-btn[data-mode]').forEach(function (n) {
      n.classList.toggle('active', n.getAttribute('data-mode') === 'audit');
    });
    var mobileLabel = document.getElementById('mobile-nav-label');
    if (mobileLabel) mobileLabel.textContent = t('auditNav', 'Audit');
    renderShell();
    loadRecords();
    loadExceptions();
  }
  function init() {
    navItems().forEach(function (n) {
      n.addEventListener('click', function (e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
        e.preventDefault(); openAudit();
      });
    });
    window.addEventListener('cloud-hydrated', function () {
      refreshAccess().then(function () {
        if (location.hash === HASH) openAudit();
      });
    });
    window.addEventListener('cloud-signed-out', function () {
      access = null; setNavVisible(false);
    });
    window.addEventListener('hashchange', function () {
      if (location.hash === HASH) openAudit();
    });
    window.addEventListener('language-changed', function () {
      var ws = workspace();
      if (ws && window.getState && window.getState().viewMode === 'audit') {
        delete ws.dataset.ready; ws.replaceChildren(); renderShell(); renderList();
      }
    });
    refreshAccess().then(function () {
      if (location.hash === HASH) openAudit();
    });
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else init();
  window.openAuditView = openAudit;
  window.refreshAuditAccess = refreshAccess;
})();
