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
  var AGG_KEY = 'vault-recall:govAggregates';

  function cachedAggregates() {
    try { return JSON.parse(localStorage.getItem(AGG_KEY) || 'null'); }
    catch (e) { return null; }
  }

  function expandableCard(label, value, detail, detailLines, bgClass) {
    var card = el('section', 'gov-card' + (bgClass ? ' ' + bgClass : ''));
    var head = el('button', 'gov-card-head');
    head.type = 'button';
    head.setAttribute('aria-expanded', 'false');
    var headText = el('span', 'gov-card-head-text');
    headText.appendChild(el('span', 'gov-lbl', label));
    if (value) headText.appendChild(el('span', 'gov-val', value));
    if (detail) headText.appendChild(el('span', 'gov-detail', detail));
    head.appendChild(headText);
    head.appendChild(el('span', 'gov-chevron', '▾'));
    card.appendChild(head);
    var body = el('div', 'gov-card-body');
    body.hidden = true;
    var list = el('ul', 'gov-list');
    detailLines.forEach(function (line) { list.appendChild(el('li', null, line)); });
    body.appendChild(list);
    card.appendChild(body);
    head.addEventListener('click', function () {
      var open = body.hidden;
      document.querySelectorAll('.gov-card.gov-open').forEach(function (other) {
        if (other === card) return;
        other.classList.remove('gov-open');
        var ob = other.querySelector('.gov-card-body'); if (ob) ob.hidden = true;
        var oh = other.querySelector('.gov-card-head'); if (oh) oh.setAttribute('aria-expanded', 'false');
      });
      body.hidden = !open;
      head.setAttribute('aria-expanded', String(open));
      card.classList.toggle('gov-open', open);
    });
    return card;
  }

  function providerLine(name, p) {
    if (!p) return name + ': no calls logged yet';
    return name + ': ' + Number(p.calls || 0).toLocaleString() + ' calls · ' +
      Number(p.totalTokens || 0).toLocaleString() + ' tokens · avg ' +
      Math.round(Number(p.avgLatencyMs || 0)).toLocaleString() + ' ms';
  }

  function renderGovernance() {
    var container = document.getElementById('governance-workspace');
    var s = stats();
    if (!container || !s) return;
    var agg = cachedAggregates();

    container.replaceChildren();

    var top = el('div', 'gov-top');
    top.appendChild(el('h2', 'gov-title', t('aiGovernance', 'AI Governance')));
    var actions = el('div', 'gov-actions');
    var refreshBtn = el('button', 'gov-refresh-btn', '↻ ' + t('govRefresh', 'Refresh'));
    refreshBtn.type = 'button';
    var stamp = el('span', 'gov-stamp',
      t('govLastRefreshed', 'Last refreshed') + ': ' +
      (agg && agg.refreshedAt ? new Date(agg.refreshedAt).toLocaleString() : '—'));
    refreshBtn.addEventListener('click', function () {
      if (!window.supabaseClient || typeof window.supabaseClient.rpc !== 'function') return;
      refreshBtn.disabled = true;
      window.supabaseClient.rpc('get_governance_aggregates').then(function (res) {
        refreshBtn.disabled = false;
        if (res && !res.error && res.data) {
          try { localStorage.setItem(AGG_KEY, JSON.stringify(res.data)); } catch (e) { /* ignore */ }
          renderGovernance();
        }
      });
    });
    var refreshWrap = el('div', 'gov-refresh-wrap');
    refreshWrap.appendChild(refreshBtn);
    refreshWrap.appendChild(stamp);
    actions.appendChild(refreshWrap);
    top.appendChild(actions);
    container.appendChild(top);


    var grid = el('div', 'gov-grid');

    grid.appendChild(expandableCard(
      t('govControlsTitle', 'Controls'), null,
      'Consent v' + s.consent.policyVersion + ' · own-row RLS · 10/day limit · guests never sent to AI',
      [
        'Policy version enforced in the app, database, and server — all three must match',
        'Each signed-in user sees only their own rows (PostgreSQL row-level security)',
        'Guests: 100% browser storage, AI endpoint never called',
        'Gemini feedback capped at 10 per rolling 24 hours',
        'Three providers disclosed: Google Gemini, Groq, and Cloudflare'
      ], 'gov-bg-controls'));

    grid.appendChild(expandableCard(
      t('govInputSecurity', 'Input security'), 'Blocked',
      'Seeded script stopped before AI · risk ' + s.inputSecurity.blockedRisk + ' · ' + s.inputSecurity.date,
      [
        'Deterministic scan runs before any AI call: scripts, secrets, injection phrases',
        'High-risk content is blocked and logged; the model never sees it',
        agg ? 'Blocked scans to date: ' + Number(agg.blockedScans || 0).toLocaleString()
            : 'Refresh for the live blocked-scan count'
      ], 'gov-bg-blocked'));

    grid.appendChild(expandableCard(
      t('govJudgeShadow', 'AI judge + shadow'),
      s.judge.groqScore + ' / ' + s.judge.shadowScore,
      'Groq judge · Cloudflare shadow · human review pending',
      [
        'Groq independently grades Gemini feedback against the correct answers',
        'Cloudflare Llama audits both behind the scenes and tags root causes',
        'Latest run: both scored ' + s.judge.groqScore + '/100 (' + s.judge.verdict + ')',
        agg && agg.shadowAgreement != null
          ? 'Average score difference: ' + agg.shadowAgreement + ' points across ' +
            Number(agg.shadowCalls || 0).toLocaleString() + ' shadow audits'
          : 'Refresh for live agreement across shadow audits',
        'A human makes the final call — neither AI overrides the controls'
      ], 'gov-bg-judge'));

    var liveCard = expandableCard(
      t('govEvalLive', 'Live AI evaluation'),
      s.eval.live.pct + '%',
      s.eval.live.passed + '/' + s.eval.live.total + ' · ' + s.eval.live.date,
      [
        '65-case draft evaluation set run against the live model',
        'Becomes enterprise evidence only after expert review'
      ], 'gov-bg-eval');
    liveCard.querySelector('.gov-card-head-text')
      .appendChild(el('span', 'gov-badge', t('govDraftBadge', 'Draft set — pending expert review')));
    grid.appendChild(liveCard);

    grid.appendChild(expandableCard(
      t('govTests', 'Automated tests'), String(s.tests.count),
      'passed · +' + s.tests.skippedInCi + ' skipped · CI on every push',
      [
        'Playwright regression coverage in GitHub Actions',
        'Consent enforcement, governed deck review, mocked AI, rate limits, library, Insights graph'
      ], 'gov-bg-tests'));

    var usageLines = agg ? [
      providerLine('Gemini', agg.providers && agg.providers.gemini),
      providerLine('Groq', agg.providers && agg.providers.groq),
      providerLine('Cloudflare', agg.providers && agg.providers.cloudflare),
      'Aggregates only — no user data leaves the server'
    ] : ['Tap Refresh for live tokens, calls, and average latency per provider'];
    grid.appendChild(expandableCard(
      t('govUsage', 'Usage'), null,
      'Tokens · calls · average latency, all three providers', usageLines, 'gov-bg-usage'));

    container.appendChild(grid);
    container.appendChild(el('p', 'gov-sub',
      t('govSubtitle2', 'How AI is governed in Vault Recall — measured results and consent controls. Public and read-only.')));
    container.appendChild(el('p', 'gov-verified',
      t('govLastVerified', 'Last verified') + ': ' + s.lastVerified + ' · ' +
      t('govCiGreen', 'CI green') + ' ' + s.tests.lastGreen));

    var bar = document.querySelector('.mobile-playback-bar');
    if (bar) bar.style.display = 'none';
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
        if (state.viewMode !== 'governance') {
          var bar = document.querySelector('.mobile-playback-bar');
          if (bar) bar.style.display = '';
        }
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
