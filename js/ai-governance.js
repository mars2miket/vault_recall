/**
 * ai-governance.js — classic script.
 * Public AI Governance page: read-only proof rendered from
 * window.VR_GOVERNANCE_STATS only. Makes no network calls and reads
 * no decks, notes, or user data. Visible to every visitor.
 */
(function () {
  'use strict';

  var HASH = '#/ai-governance';
  var HINT_KEY = 'vault-recall:govHintDismissed';

  function t(key, fallback) {
    var v = (window.__i18n__ && window.__i18n__.t) ? window.__i18n__.t(key) : null;
    return (v && v !== key) ? v : fallback;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function stats() {
    return window.VR_GOVERNANCE_STATS || null;
  }

  // ─── Rendering ───────────────────────────────────────────────────────────
  function metricCard(label, value, detail) {
    var card = el('section', 'gov-card');
    card.appendChild(el('span', 'gov-lbl', label));
    card.appendChild(el('span', 'gov-val', value));
    if (detail) card.appendChild(el('p', 'gov-detail', detail));
    return card;
  }

  function renderGovernance() {
    var container = document.getElementById('governance-workspace');
    var s = stats();
    if (!container || !s) return;

    container.replaceChildren();
    container.appendChild(el('h2', 'gov-title', t('aiGovernance', 'AI Governance')));
    container.appendChild(el('p', 'gov-sub',
      t('govSubtitle', 'Measured AI quality, enforced privacy controls, and a dated record of changes. Public and read-only.')));

    // Exactly six cards: three rows of two on desktop, stacked on mobile.
    var grid = el('div', 'gov-grid');

    var liveCard = metricCard(
      t('govEvalLive', 'Live AI evaluation'),
      s.eval.live.pct + '%',
      s.eval.live.passed + '/' + s.eval.live.total + ' · ' + s.eval.live.date
    );
    liveCard.appendChild(el('span', 'gov-badge', t('govDraftBadge', 'Draft set — pending expert review')));
    grid.appendChild(liveCard);

    grid.appendChild(metricCard(
      t('govEvalMock', 'Mock AI evaluation'),
      s.eval.mock.pct + '%',
      s.eval.mock.passed + '/' + s.eval.mock.total + ' · ' + s.eval.mock.date
    ));

    grid.appendChild(metricCard(
      t('govTests', 'Automated tests'),
      String(s.tests.count),
      t('govTestsDetail', 'Playwright regression tests in GitHub Actions CI on every push') +
        ' · +' + s.tests.skippedInCi + ' ' + t('govTestsSkipped', 'live eval skipped in CI')
    ));

    var trendCard = el('section', 'gov-card');
    trendCard.appendChild(el('h3', 'gov-panel-title', t('govTrendTitle', 'AI evaluation trend')));
    s.eval.trend.forEach(function (point) {
      var row = el('div', 'gov-trend-row');
      row.appendChild(el('span', 'gov-trend-label', t(point.labelKey, point.labelKey) + ' · ' + point.date));
      var barWrap = el('div', 'gov-trend-bar');
      var fill = el('div', 'gov-trend-fill');
      fill.style.width = point.pct + '%';
      barWrap.appendChild(fill);
      row.appendChild(barWrap);
      row.appendChild(el('span', 'gov-trend-val', point.pct + '%'));
      trendCard.appendChild(row);
    });
    trendCard.appendChild(el('p', 'gov-note',
      t('govDraftNote', 'The live score uses a draft evaluation set. It becomes enterprise evidence only after expert review.')));
    grid.appendChild(trendCard);

    // Consent is one enforced control, not a separate overlapping section.
    var controlsCard = el('section', 'gov-card');
    controlsCard.appendChild(el('h3', 'gov-panel-title', t('govControlsTitle', 'Controls')));
    var controlsList = el('ul', 'gov-list');
    s.guardrails.forEach(function (g) {
      controlsList.appendChild(el('li', null, t(g.key, g.key)));
    });
    controlsCard.appendChild(controlsList);
    controlsCard.appendChild(el('p', 'gov-note',
      t('govPolicyVersion', 'Privacy Policy') + ' v' + s.consent.policyVersion));
    grid.appendChild(controlsCard);

    var auditCard = el('section', 'gov-card');
    auditCard.appendChild(el('h3', 'gov-panel-title', t('govAuditTitle', 'Audit trail · newest first')));
    var auditList = el('ul', 'gov-audit-list');
    s.audit.slice().sort(function (a, b) {
      return String(b.date).localeCompare(String(a.date));
    }).forEach(function (a) {
      var item = el('li', 'gov-audit-item');
      item.appendChild(el('span', 'gov-audit-date', a.date));
      item.appendChild(el('span', 'gov-audit-text', t(a.key, a.key)));
      auditList.appendChild(item);
    });
    auditCard.appendChild(auditList);
    grid.appendChild(auditCard);

    container.appendChild(grid);
    container.appendChild(el('p', 'gov-verified',
      t('govLastVerified', 'Last verified') + ': ' + s.lastVerified + ' · ' +
      t('govCiGreen', 'CI green') + ' ' + s.tests.lastGreen));
  }

  // ─── First-visit hint (lists view only) ──────────────────────────────────
  function hintDismissed() {
    try { return localStorage.getItem(HINT_KEY) === '1'; } catch (e) { return true; }
  }

  function renderHint() {
    var existing = document.getElementById('gov-hint');
    var mode = window.getState ? window.getState().viewMode : 'lists';
    if (hintDismissed() || mode !== 'lists') {
      if (existing) existing.remove();
      return;
    }
    if (existing) {
      var existingText = existing.querySelector('.gov-hint-text');
      var existingBtn = existing.querySelector('.gov-hint-btn');
      var existingDismiss = existing.querySelector('.gov-hint-dismiss');
      if (existingText) existingText.textContent = t('govHintText', 'New: see how AI is governed in Vault Recall — public, no sign-in needed.');
      if (existingBtn) existingBtn.textContent = t('govHintBtn', 'View AI Governance');
      if (existingDismiss) existingDismiss.textContent = t('govHintDismiss', 'Stop showing this');
      return;
    }

    var host = document.querySelector('.input-workspace');
    if (!host) return;

    var hint = el('div', 'gov-hint');
    hint.id = 'gov-hint';
    var hintText = el('span', 'gov-hint-text',
      t('govHintText', 'New: see how AI is governed in Vault Recall — public, no sign-in needed.'));
    hintText.dataset.i18n = 'govHintText';
    hint.appendChild(hintText);
    var viewBtn = el('button', 'gov-hint-btn', t('govHintBtn', 'View AI Governance'));
    viewBtn.dataset.i18n = 'govHintBtn';
    viewBtn.type = 'button';
    viewBtn.addEventListener('click', function () {
      if (typeof window.setViewMode === 'function') window.setViewMode('governance');
    });
    hint.appendChild(viewBtn);
    var dismiss = el('button', 'gov-hint-dismiss', t('govHintDismiss', 'Stop showing this'));
    dismiss.dataset.i18n = 'govHintDismiss';
    dismiss.type = 'button';
    dismiss.addEventListener('click', function () {
      try { localStorage.setItem(HINT_KEY, '1'); } catch (e) { /* ignore */ }
      hint.remove();
    });
    hint.appendChild(dismiss);

    var viewSwitch = host.querySelector('.view-switch');
    if (viewSwitch) host.insertBefore(hint, viewSwitch);
    else host.appendChild(hint);
  }

  // ─── Hash deep link ──────────────────────────────────────────────────────
  function applyHash() {
    if (location.hash === HASH && typeof window.setViewMode === 'function') {
      window.setViewMode('governance');
    }
  }

  function syncHash(mode) {
    if (mode === 'governance') {
      if (location.hash !== HASH) history.replaceState(null, '', HASH);
    } else if (location.hash === HASH) {
      history.replaceState(null, '', location.pathname + location.search);
    }
  }

  // ─── Init ────────────────────────────────────────────────────────────────
  function initGovernance() {
    if (!window.subscribe) return;
    window.subscribe(function (state, prev) {
      if (state.viewMode !== prev.viewMode) {
        syncHash(state.viewMode);
        renderHint();
      }
      if (state.viewMode === 'governance' && state.viewMode !== prev.viewMode) {
        renderGovernance();
      }
    });
    window.addEventListener('language-changed', function () {
      if (window.getState().viewMode === 'governance') renderGovernance();
      renderHint();
    });
    window.addEventListener('hashchange', applyHash);
    window.addEventListener('load', function () {
      applyHash();
      renderHint();
      if (window.getState().viewMode === 'governance') renderGovernance();
    });
  }

  initGovernance();
})();
