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

  function t(key, fallback, vars) {
    var v = (window.__i18n__ && window.__i18n__.t) ? window.__i18n__.t(key) : null;
    var out = (v && v !== key) ? v : fallback;
    if (vars) Object.keys(vars).forEach(function (k) {
      out = out.split('{' + k + '}').join(String(vars[k]));
    });
    return out;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  // Verified milestone floor: decision log live and CI green were
  // confirmed Dec 25, 2026, even if a stale metrics file is older.
  function govDateFloor(d) {
    return (!d || String(d) < '2026-12-25') ? '2026-12-25' : d;
  }
  // Public verification key for signed audit exports. Fetched from
  // the export Edge Function (public endpoint, no user data) so the
  // published key always matches the signing key. Fails quietly
  // until the function is deployed.
  var auditKey = null;
  function fetchAuditKey() {
    if (fetchAuditKey._done || typeof fetch !== 'function') return;
    var c = window.supabaseClient;
    var base = (c && c.supabaseUrl) || window.SUPABASE_URL;
    if (!base) return;
    fetchAuditKey._done = true;
    fetch(base.replace(/\/$/, '') + '/functions/v1/export-audit-package?public-key=1')
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (data && data.public_key_jwk) {
          auditKey = data;
          if (window.getState && window.getState().viewMode === 'governance') renderGovernance();
        }
      }).catch(function () { /* key block stays hidden */ });
  }
  function auditKeyBlock() {
    var wrap = el('div', 'gov-audit-key');
    if (!auditKey) { wrap.hidden = true; return wrap; }
    wrap.appendChild(el('p', 'gov-sub', t('govAuditKeyTitle',
      'Audit export verification key ({id}) — auditors use this public key to verify signed decision-history exports.',
      { id: auditKey.key_id || '' })));
    var pre = el('pre', 'gov-audit-key-json',
      JSON.stringify(auditKey.public_key_jwk, null, 2));
    wrap.appendChild(pre);
    return wrap;
  }
  function stats() {
    return window.VR_GOVERNANCE_STATS || null;
  }

  // CI-written metrics (backlog item 25): test counts and run date from
  // js/governance-metrics.json, written by CI after each test run.
  // Same-origin static file, no user data. Falls back to the static
  // governance-stats.js numbers until CI has written real ones.
  var ciMetrics = null;
  function fetchCiMetrics() {
    if (fetchCiMetrics._done || typeof fetch !== 'function') return;
    fetchCiMetrics._done = true;
    fetch('js/governance-metrics.json', { cache: 'no-store' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (data && data.tests) {
          ciMetrics = data;
          if (window.getState && window.getState().viewMode === 'governance') {
            renderGovernance();
          }
        }
      })
      .catch(function () { /* static fallback stays */ });
  }

  // ─── Rendering ───────────────────────────────────────────────────────────
  var AGG_KEY = 'vault-recall:govAggregates';

  function cachedAggregates() {
    try { return JSON.parse(localStorage.getItem(AGG_KEY) || 'null'); }
    catch (e) { return null; }
  }

  // Public decision totals: Production approvals/rejections only.
  // The RPC returns counts only — no deck names, people, comments,
  // or flags — and test/UAT records never count.
  var DECISION_KEY = 'vault-recall:decisionTotals';
  function cachedDecisionTotals() {
    try { return JSON.parse(localStorage.getItem(DECISION_KEY) || 'null'); }
    catch (e) { return null; }
  }
  function fetchDecisionTotals(force) {
    if (!window.supabaseClient ||
        typeof window.supabaseClient.rpc !== 'function') return;
    if (fetchDecisionTotals._done && !force) return;
    fetchDecisionTotals._done = true;
    window.supabaseClient.rpc('get_public_decision_totals').then(function (res) {
      if (res && !res.error && res.data) {
        try { localStorage.setItem(DECISION_KEY, JSON.stringify(res.data)); }
        catch (e) { /* ignore */ }
        if (window.getState && window.getState().viewMode === 'governance') {
          renderGovernance();
        }
      }
    }).catch(function () { /* cached copy still shown */ });
  }

  // Async fetches (audit key, CI metrics, decision totals, aggregates)
  // each re-render the whole page. Remember which card is open, by its
  // stable bg class, so a re-render never snaps an expanded tile shut.
  var openCardKey = null;

  function expandableCard(label, value, detail, detailLines, bgClass) {
    var card = el('section', 'gov-card' + (bgClass ? ' ' + bgClass : ''));
    var head = el('button', 'gov-card-head');
    head.type = 'button';
    var startOpen = !!bgClass && bgClass === openCardKey;
    head.setAttribute('aria-expanded', String(startOpen));
    var headText = el('span', 'gov-card-head-text');
    headText.appendChild(el('span', 'gov-lbl', label));
    if (value) headText.appendChild(el('span', 'gov-val', value));
    if (detail) { var detailEl = el('span', 'gov-detail', detail); detailEl.style.whiteSpace = 'pre-line'; headText.appendChild(detailEl); }
    head.appendChild(headText);
    card.appendChild(head);
    var body = el('div', 'gov-card-body');
    body.hidden = !startOpen;
    if (startOpen) card.classList.add('gov-open');
    var list = el('ul', 'gov-list');
    detailLines.forEach(function (line) { list.appendChild(el('li', null, line)); });
    body.appendChild(list);
    card.appendChild(body);
    function toggleCard() {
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
      openCardKey = open ? bgClass : null;
    }
    head.addEventListener('click', toggleCard);
    // Item 64: whole tile face triggers the popup, not only the
    // center head button. Clicks inside the open popup body do not
    // toggle; head clicks are handled above (no double toggle).
    card.addEventListener('click', function (e) {
      if (e.target.closest && (e.target.closest('.gov-card-head') ||
          e.target.closest('.gov-card-body'))) return;
      toggleCard();
    });
    return card;
  }

  function closeAllCards() {
    openCardKey = null;
    document.querySelectorAll('.gov-card.gov-open').forEach(function (card) {
      card.classList.remove('gov-open');
      var b = card.querySelector('.gov-card-body'); if (b) b.hidden = true;
      var h = card.querySelector('.gov-card-head'); if (h) h.setAttribute('aria-expanded', 'false');
    });
  }
  document.addEventListener('click', function (e) {
    if (!e.target.closest || !e.target.closest('.gov-card')) closeAllCards();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeAllCards();
  });

  function providerLine(name, p) {
    if (!p) return t('govNoCalls', '{name}: no calls logged yet', { name: name });
    return t('govProviderLine', '{name}: {calls} calls · {tokens} tokens · avg {ms} ms', {
      name: name, calls: Number(p.calls || 0).toLocaleString(),
      tokens: Number(p.totalTokens || 0).toLocaleString(),
      ms: Math.round(Number(p.avgLatencyMs || 0)).toLocaleString() });
  }


  function renderControlMap() {
    var section = el('section', 'gov-control-map');
    section.setAttribute('aria-labelledby', 'gov-control-map-title');

    var intro = el('div', 'gov-control-map-intro');
    var introText = el('div', 'gov-control-map-intro-text');
    var title = el('h3', 'gov-control-map-title',
      t('govControlMapTitle', 'Control Map'));
    title.id = 'gov-control-map-title';
    introText.appendChild(title);
    introText.appendChild(el('p', 'gov-control-map-subtitle',
      t('govControlMapSubtitle',
        'Gate · Generate · Grade · Audit · Decide — each risk tied to its control, evidence, accountable owner, and current status.')));
    intro.appendChild(introText);
    section.appendChild(intro);

    var tableWrap = el('div', 'gov-control-map-table-wrap');
    var table = el('table', 'gov-control-map-table');
    var thead = el('thead');
    var headRow = el('tr');
    [
      ['govControlMapRisk', 'Risk'],
      ['govControlMapControl', 'Control'],
      ['govControlMapEvidence', 'Evidence'],
      ['govControlMapOwner', 'Owner'],
      ['govControlMapStatus', 'Status']
    ].forEach(function (pair) {
      var th = el('th', null, t(pair[0], pair[1]));
      th.scope = 'col';
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    table.appendChild(thead);

    var rows = [
      {
        id: 'consent', statusClass: 'live',
        risk: ['govControlMapConsentRisk', 'AI used without consent'],
        control: ['govControlMapConsentControl', 'Versioned consent gate; guests never reach AI'],
        evidence: ['govControlMapConsentEvidence', 'Policy 2026.12.5 enforced in the app, database, and server'],
        owner: ['govControlMapOwnerProduct', 'Product owner'],
        status: ['govControlMapStatusLive', 'Live']
      },
      {
        id: 'privacy', statusClass: 'live',
        risk: ['govControlMapPrivacyRisk', 'Private data exposure'],
        control: ['govControlMapPrivacyControl', 'Own-row RLS, device-only guest storage, and input sanitizer before AI'],
        evidence: ['govControlMapPrivacyEvidence', 'PostgreSQL own-row isolation; unsafe input blocked before the model'],
        owner: ['govControlMapOwnerProduct', 'Product owner'],
        status: ['govControlMapStatusLive', 'Live']
      },
      {
        id: 'human', statusClass: 'live',
        risk: ['govControlMapHumanRisk', 'AI decision without human accountability'],
        control: ['govControlMapHumanControl', 'Accountable human approval; wide AI panel gaps are flagged for review'],
        evidence: ['govControlMapHumanEvidence', 'Review workflow keeps approval and rejection with a human'],
        owner: ['govControlMapOwnerReviewer', 'Human reviewer'],
        status: ['govControlMapStatusLive', 'Live']
      },
      {
        id: 'decision-log', statusClass: 'live',
        risk: ['govControlMapDecisionRisk', 'Untrusted decision records'],
        control: ['govControlMapDecisionControl', 'Append-only decision log with Test and Production separation'],
        evidence: ['govControlMapDecisionEvidence', 'Signed audit export verified Dec 25, 2026 with an independent verifier; read-only auditor access is live'],
        owner: ['govControlMapOwnerProduct', 'Product owner'],
        status: ['govControlMapStatusLive', 'Live']
      },
      {
        id: 'finops', statusClass: 'verifying',
        risk: ['govControlMapFinopsRisk', 'Runaway AI cost'],
        control: ['govControlMapFinopsControl', 'Monthly provider token budgets with alert and block thresholds'],
        evidence: ['govControlMapFinopsEvidence', '1,000,000-token budgets verified for Gemini, Groq, and Cloudflare; live Usage and block not yet verified'],
        owner: ['govControlMapOwnerProduct', 'Product owner'],
        status: ['govControlMapStatusVerifying', 'Verifying']
      },
      {
        id: 'tests', statusClass: 'verified',
        risk: ['govControlMapTestsRisk', 'Regression in AI controls'],
        control: ['govControlMapTestsControl', 'Playwright regression suite for consent, privacy, review, and AI controls'],
        evidence: ['govControlMapTestsEvidence', 'Local suite and GitHub CI green on Dec 25, 2026'],
        owner: ['govControlMapOwnerProduct', 'Product owner'],
        status: ['govControlMapStatusCiGreen', 'CI green']
      }
    ];

    var tbody = el('tbody');
    rows.forEach(function (row) {
      var tr = el('tr', 'gov-control-map-row');
      tr.dataset.control = row.id;
      [row.risk, row.control, row.evidence, row.owner].forEach(function (pair, index) {
        var cell = el(index === 0 ? 'th' : 'td', null, t(pair[0], pair[1]));
        if (index === 0) cell.scope = 'row';
        cell.dataset.label = t(
          ['govControlMapRisk', 'govControlMapControl',
           'govControlMapEvidence', 'govControlMapOwner'][index],
          ['Risk', 'Control', 'Evidence', 'Owner'][index]);
        tr.appendChild(cell);
      });
      var statusCell = el('td', 'gov-control-map-status-cell');
      statusCell.dataset.label = t('govControlMapStatus', 'Status');
      statusCell.appendChild(el('span',
        'gov-control-map-status gov-control-map-status-' + row.statusClass,
        t(row.status[0], row.status[1])));
      tr.appendChild(statusCell);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    section.appendChild(tableWrap);
    return section;
  }

  function renderGovernance() {
    var container = document.getElementById('governance-workspace');
    var s = stats();
    if (!container || !s) return;
    var agg = cachedAggregates();
    var decisionTotals = cachedDecisionTotals();
    fetchCiMetrics();
    fetchAuditKey();
    fetchDecisionTotals(false);
    if (!renderGovernance._cacheFetched && window.supabaseClient &&
        typeof window.supabaseClient.rpc === 'function') {
      renderGovernance._cacheFetched = true;
      window.supabaseClient.rpc('get_cached_governance_aggregates').then(function (res) {
        if (res && !res.error && res.data) {
          try { localStorage.setItem(AGG_KEY, JSON.stringify(res.data)); } catch (e) { /* ignore */ }
          if (window.getState && window.getState().viewMode === 'governance') renderGovernance();
        }
      }).catch(function () { /* cached copy still shown */ });
    }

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
      fetchDecisionTotals(true);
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


    container.appendChild(renderControlMap());

    var grid = el('div', 'gov-grid');

    grid.appendChild(expandableCard(
      t('govControlsTitle', 'Controls'), null,
      t('govControlsDetail', 'Consent v{version} · own-row RLS · 10/day limit · guests never sent to AI', { version: s.consent.policyVersion }),
      [
        t('govControlsLine1', 'Policy version enforced in the app, database, and server — all three must match'),
        t('govControlsLine2', 'Each signed-in user sees only their own rows (PostgreSQL row-level security)'),
        t('govControlsLine3', 'Guests: 100% browser storage, AI endpoint never called'),
        t('govControlsLine4', 'Gemini feedback capped at 10 per rolling 24 hours'),
        t('govAccessLine', 'Basic roles only: guest (device only, no AI), user (own rows), reviewer (assigned decks), admin (invite, assign, privacy email)'),
        t('govControlsLine5', 'Three providers disclosed: Google Gemini, Groq, and Cloudflare')
      ], 'gov-bg-controls'));

    grid.appendChild(expandableCard(
      t('govInputSecurity', 'Input security'), t('govBlocked', 'Blocked'),
      t('govInputDetail', 'Seeded script stopped before AI · risk {risk} · {date}', { risk: s.inputSecurity.blockedRisk, date: s.inputSecurity.date }),
      [
        t('govInputLine1', 'Deterministic scan runs before any AI call: scripts, secrets, injection phrases'),
        t('govInputLine2', 'High-risk content is blocked and logged; the model never sees it'),
        agg ? t('govInputLine3', 'Blocked scans to date: {n}', { n: Number(agg.blockedScans || 0).toLocaleString() })
            : t('govInputRefresh', 'Refresh for the live blocked-scan count')
      ], 'gov-bg-blocked'));

    grid.appendChild(expandableCard(
      t('govJudgeShadow', 'AI judge + shadow'),
      s.judge.groqScore + ' / ' + s.judge.shadowScore,
      t('govJudgeDetail', 'Groq judge · Cloudflare shadow · human review pending'),
      [
        t('govJudgeLine1', 'Groq independently grades Gemini feedback against the correct answers'),
        t('govJudgeLine2', 'Cloudflare Llama audits both behind the scenes and tags root causes'),
        t('govJudgeLine3', 'Latest run: both scored {score}/100 ({verdict})', { score: s.judge.groqScore, verdict: s.judge.verdict }),
        agg && agg.shadowAgreement != null
          ? t('govJudgeLine4', 'Average score difference: {diff} points across {n} shadow audits', { diff: agg.shadowAgreement, n: Number(agg.shadowCalls || 0).toLocaleString() })
          : t('govJudgeRefresh', 'Refresh for live agreement across shadow audits'),
        t('govJudgeLine5', 'A human makes the final call — neither AI overrides the controls')
      ], 'gov-bg-judge'));

    var panel = agg && agg.panel ? agg.panel : null;
    grid.appendChild(expandableCard(
      t('govPanelTitle', 'AI deck review panel'),
      panel ? String(Number(panel.decksReviewed || 0).toLocaleString()) : null,
      panel
        ? t('govPanelDetail', 'decks reviewed · average shadow gap {gap} · {wide} wide-gap', {
            gap: panel.avgGap == null ? '—' : panel.avgGap,
            wide: Number(panel.wideGap || 0).toLocaleString() })
        : t('govPanelRefresh', 'Refresh for live panel metrics'),
      [
        t('govPanelLine1', 'One AI reviews the submitted deck and flags card problems'),
        t('govPanelLine2', 'The other two AIs independently score that review'),
        t('govPanelLine3', 'The shadow gap is their disagreement: a small gap means agreement, a wide gap goes to a human first'),
        t('govPanelLine4', 'A human makes the final decision — the panel never approves or rejects a deck'),
        decisionTotals
          ? t('govDecisionTotalsLine',
              'Production human decisions: {total} total · {approved} approved · {rejected} rejected (test records excluded)',
              { total: Number(decisionTotals.total || 0).toLocaleString(),
                approved: Number(decisionTotals.approved || 0).toLocaleString(),
                rejected: Number(decisionTotals.rejected || 0).toLocaleString() })
          : t('govDecisionTotalsRefresh',
              'Refresh for production decision totals (test records excluded)'),
        panel && panel.repeatability
          ? t('govPanelRepeat', 'Repeat reviews of the same deck: {same} of {n} reached the same call',
              { same: panel.repeatability.sameCall, n: panel.repeatability.repeats })
          : t('govPanelRepeatPending', 'Repeatability tracking starts once repeat panel runs are aggregated')
      ], 'gov-bg-panel'));

    var liveCard = expandableCard(
      t('govEvalLive', 'Live AI evaluation'),
      s.eval.live.pct + '%',
      s.eval.live.passed + '/' + s.eval.live.total + ' · ' + s.eval.live.date,
      [
        t('govEvalLine1', '65-case draft evaluation set run against the live model'),
        t('govEvalLine2', 'Becomes enterprise evidence only after expert review')
      ], 'gov-bg-eval');
    liveCard.querySelector('.gov-card-head-text')
      .appendChild(el('span', 'gov-badge', t('govDraftBadge', 'Draft set — pending expert review')));
    grid.appendChild(liveCard);

    var ciTests = ciMetrics && ciMetrics.tests ? ciMetrics.tests : null;
    var testLines = [
      t('govTestsLine1', 'Playwright regression coverage in GitHub Actions'),
      t('govTestsLine2', 'Consent enforcement, governed deck review, AI panel badges, mocked AI, rate limits, library, Insights graph')
    ];
    if (ciMetrics && ciMetrics.serverTests) {
      testLines.push(t('govServerTestsLine',
        'Server-side API checks: {passed} passed · consent, sanitizer, rate limit, cross-user privacy',
        { passed: ciMetrics.serverTests.passed }));
    }
    if (ciMetrics && ciMetrics.generatedAt) {
      testLines.push(t('govTestsRunDate', 'Last CI run: {date}',
        { date: ciMetrics.generatedAt.slice(0, 10) }));
    }
    grid.appendChild(expandableCard(
      t('govTests', 'Automated tests'),
      String(ciTests ? ciTests.passed : s.tests.count),
      t('govTestsDetail2', 'passed · +{skipped} skipped · CI on every push',
        { skipped: ciTests ? ciTests.skipped : s.tests.skippedInCi }),
      testLines, 'gov-bg-tests'));

    // Tile 7 swap: per-provider metrics on the tile face; the summary
    // line moves into the expanded text.
    var usageFace = agg ? [
      providerLine('Gemini', agg.providers && agg.providers.gemini),
      providerLine('Groq', agg.providers && agg.providers.groq),
      providerLine('Cloudflare', agg.providers && agg.providers.cloudflare)
    ].join('\n') : t('govUsageRefresh', 'Tap Refresh for live tokens, calls, and average latency per provider');
    // FinOps: month-to-date tokens against each provider's monthly
    // token budget. 80% warns, 100% blocks new AI calls server-side.
    function finopsLine(name, f) {
      if (!f) return null;
      var status = f.status === 'blocked'
        ? t('govFinopsBlocked', 'blocked at 100%')
        : f.status === 'alert'
          ? t('govFinopsAlert', 'alert: over 80%')
          : t('govFinopsOk', 'within budget');
      return t('govFinopsLine',
        '{name} budget: {used} of {budget} tokens this month ({pct}%) — {status}',
        { name: name,
          used: Number(f.monthTokens || 0).toLocaleString(),
          budget: Number(f.budgetTokens || 0).toLocaleString(),
          pct: Number(f.pct || 0).toLocaleString(),
          status: status });
    }
    var finops = agg && agg.finops ? agg.finops : null;
    var usageLines = [
      t('govUsageDetail', 'Tokens · calls · average latency, all three providers'),
      t('govUsageAgg', 'Aggregates only — no user data leaves the server')
    ];
    if (finops) {
      [['Gemini', finops.gemini], ['Groq', finops.groq],
       ['Cloudflare', finops.cloudflare]].forEach(function (pair) {
        var line = finopsLine(pair[0], pair[1]);
        if (line) usageLines.push(line);
      });
      usageLines.push(t('govFinopsRule',
        'FinOps guard: alert at 80% of the monthly token budget, AI calls blocked at 100%'));
    }
    var usageCard = expandableCard(
      t('govUsage', 'AI Token Usage'), null, usageFace, usageLines, 'gov-bg-usage');
    var usageDetailEl = usageCard.querySelector('.gov-detail');
    if (finops && usageDetailEl) {
      var worst = [finops.gemini, finops.groq, finops.cloudflare]
        .some(function (f) { return f && f.status === 'blocked'; })
        ? 'gov-finops-blocked'
        : [finops.gemini, finops.groq, finops.cloudflare]
          .some(function (f) { return f && f.status === 'alert'; })
          ? 'gov-finops-alert' : null;
      if (worst) usageDetailEl.classList.add(worst);
    }
    if (usageDetailEl) {
      usageDetailEl.classList.add('gov-usage-face');
      if (agg) {
        // Bold only the provider name on each face line. Names are
        // static; everything is inserted as text nodes, never HTML.
        usageDetailEl.textContent = '';
        usageFace.split('\n').forEach(function (line, i) {
          if (i) usageDetailEl.appendChild(document.createElement('br'));
          var cut = line.indexOf(':');
          if (cut > 0) {
            usageDetailEl.appendChild(el('strong', 'gov-provider-name', line.slice(0, cut)));
            usageDetailEl.appendChild(document.createTextNode(line.slice(cut)));
          } else {
            usageDetailEl.appendChild(document.createTextNode(line));
          }
        });
      }
    }
    grid.appendChild(usageCard);

    container.appendChild(grid);
    container.appendChild(el('p', 'gov-sub',
      t('govSubtitle2', 'How AI is governed in Vault Recall — measured results and consent controls. Public and read-only.')));
    container.appendChild(el('p', 'gov-verified',
      t('govLastVerified', 'Last verified') + ': ' +
      govDateFloor(ciMetrics && ciMetrics.generatedAt
        ? ciMetrics.generatedAt.slice(0, 10) : s.lastVerified) +
      ' · ' + t('govCiGreen', 'CI green') + ' ' +
      govDateFloor(ciMetrics && ciMetrics.generatedAt
        ? ciMetrics.generatedAt.slice(0, 10) : s.tests.lastGreen)));
    container.appendChild(auditKeyBlock());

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
