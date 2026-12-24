/** Funky!!!
 * insights.js — classic script.
 * Parses __TEST_RESULTS__ from state.notes and renders the Analytics dashboard.
 */
(function () {
  'use strict';

  var RESULTS_KEY = '__TEST_RESULTS__';

  function t(key, fallback) {
    var v = (window.__i18n__ && window.__i18n__.t) ? window.__i18n__.t(key) : null;
    return (v && v !== key) ? v : fallback;
  }

  function initAnalytics() {
    window.subscribe(function (state, prev) {
      if (state.viewMode === 'analytics' &&
         (state.viewMode !== prev.viewMode ||
          state.notes !== prev.notes)) {
        renderAnalytics();
      }
    });

    window.addEventListener('cloud-hydrated', function () {
      if (window.getState().viewMode === 'analytics') renderAnalytics();
    });

    window.addEventListener('language-changed', function () {
      if (window.getState().viewMode === 'analytics') {
        renderAnalytics();
      }
    });

    // Boot restores viewMode before initAnalytics subscribes, so a refresh
    // on Insights produces no later viewMode change to trigger rendering.
    if (window.getState().viewMode === 'analytics') {
      renderAnalytics();
    }
  }

  function renderAnalytics() {
    var container = document.getElementById('analytics-workspace');
    if (!container) return;

    var rawText = (window.getState().notes || {})[RESULTS_KEY] || '';
    var stats = parseTestResults(rawText);

    container.replaceChildren();

    var heading = document.createElement('h2');
    heading.className = 'analytics-title';
    heading.textContent = t('dashboard', 'Testing Analysis');
    container.appendChild(heading);
    var hasGraph = renderProgressGraph(container, rawText);

    if (stats.totalTests === 0) {
      if (hasGraph) { renderAISection(container); return; }
      var empty = document.createElement('p');
      empty.className = 'analytics-empty';
      empty.textContent = t('analyticsEmpty', 'No analytics test data found. Complete an exam to see dashboard!');
      container.appendChild(empty);
      renderAISection(container);
      return;
    }

    // ─── KPI Cards ─────────────────────────────────────────────────────────
    var kpiRow = document.createElement('div');
    kpiRow.className = 'analytics-kpi-grid';

    // One tile: total tests and average accuracy together (item 11).
    var kpiCombined = document.createElement('div');
    kpiCombined.className = 'analytics-card analytics-card-combined';
    var kpiTestsVal = document.createElement('span');
    kpiTestsVal.className = 'analytics-val';
    kpiTestsVal.textContent = stats.totalTests;
    var kpiTestsLbl = document.createElement('span');
    kpiTestsLbl.className = 'analytics-lbl';
    kpiTestsLbl.textContent = t('analyticsTotalTests', 'Total Tests Taken');
    var kpiAccVal = document.createElement('span');
    kpiAccVal.className = 'analytics-val';
    kpiAccVal.textContent = stats.avgAccuracy + '%';
    var kpiAccLbl = document.createElement('span');
    kpiAccLbl.className = 'analytics-lbl';
    kpiAccLbl.textContent = t('analyticsAvgAccuracy', 'Average Accuracy');
    kpiCombined.appendChild(kpiTestsVal);
    kpiCombined.appendChild(kpiTestsLbl);
    kpiCombined.appendChild(kpiAccVal);
    kpiCombined.appendChild(kpiAccLbl);
    kpiRow.appendChild(kpiCombined);
    container.appendChild(kpiRow);

    // ─── Top Missed Items ──────────────────────────────────────────────────
    var missedTitle = document.createElement('h3');
    missedTitle.className = 'analytics-sub';
    missedTitle.textContent = t('analyticsTopMissed', 'Top 5 Missed Items');
    container.appendChild(missedTitle);

    if (stats.topMissed.length === 0) {
      var perf = document.createElement('p');
      perf.className = 'analytics-empty';
      perf.textContent = t('analyticsPerfect', 'Perfect score! No missed items tracked.');
      container.appendChild(perf);
    } else {
      var list = document.createElement('ul');
      list.className = 'analytics-missed-list';

      stats.topMissed.forEach(function (item) {
        var li = document.createElement('li');
        li.className = 'analytics-missed-item';

        var term = document.createElement('span');
        term.className = 'analytics-term';
        term.textContent = item.term;

        var count = document.createElement('span');
        count.className = 'analytics-badge';
        count.textContent = item.count + '×';

        li.appendChild(term);
        li.appendChild(count);
        list.appendChild(li);
      });

      container.appendChild(list);
    }

    renderAISection(container);
  }

  function renderAISection(container) {
    if (!window.cloudSync || typeof window.cloudSync.isAuthenticated !== 'function' ||
        !window.cloudSync.isAuthenticated()) return;
    var localHistory = window.storage.get('aiFeedbackHistory', []);
    var cloudHistory = [];
    if (window.cloudSync && typeof window.cloudSync.getTestResults === 'function') {
      cloudHistory = window.cloudSync.getTestResults()
        .filter(function (row) { return row && row.ai_feedback; })
        .map(function (row) {
          var item = Object.assign({}, row.ai_feedback);
          item.title = item.title || row.test_title || '';
          item.lang = item.lang || row.ai_feedback_lang || 'en';
          item.takenAt = row.taken_at || item.takenAt || '';
          return item;
        });
    }
    var byIdentity = {};
    var aiHistory = [];
    cloudHistory.concat(Array.isArray(localHistory) ? localHistory : [])
      .forEach(function (item) {
        if (!item) return;
        var key = [item.title || '', item.tip || '',
          JSON.stringify(item.explanations || [])].join('|');
        var existing = byIdentity[key];
        if (!existing) {
          byIdentity[key] = item;
          aiHistory.push(item);
          return;
        }
        // A stale cloud/local copy must not shadow the judge or usage
        // recorded on the matching copy of the same feedback.
        if (!existing.judge && item.judge) existing.judge = item.judge;
        if (!existing.usage && item.usage) existing.usage = item.usage;
        if (!existing.takenAt && (item.takenAt || item.date)) {
          existing.takenAt = item.takenAt || item.date;
        }
      });
    aiHistory.sort(function (a, b) {
      return String(b.takenAt || b.date || '')
        .localeCompare(String(a.takenAt || a.date || ''));
    });
    if (!Array.isArray(aiHistory) || aiHistory.length === 0) return;

    // Prefer the newest review written in the current language; cached AI
    // prose cannot be re-translated, so flag it when it differs.
    var lang = window.getState().lang || 'en';
    var latestAI = null;
    for (var i = 0; i < aiHistory.length; i++) {
      if (aiHistory[i] && aiHistory[i].lang === lang) { latestAI = aiHistory[i]; break; }
    }
    var langMismatch = false;
    if (!latestAI) {
      latestAI = aiHistory[0];
      langMismatch = !!(latestAI && latestAI.lang && latestAI.lang !== lang);
    }
    if (!latestAI) return;

    var aiSec = document.createElement('div');
    aiSec.className = 'ai-review-card analytics-ai-card';

    var aiHdr = document.createElement('h3');
    aiHdr.className = 'ai-review-header';
    aiHdr.textContent = t('aiLatestReviewTitle', 'Latest AI Quick Review') + ' — ' + (latestAI.title || '');
    aiSec.appendChild(aiHdr);

    if (langMismatch) {
      var langNote = document.createElement('p');
      langNote.className = 'ai-lang-note';
      langNote.textContent = t('aiOriginalLanguage', 'Shown in its original language.');
      aiSec.appendChild(langNote);
    }

    var aiTip = document.createElement('p');
    aiTip.className = 'ai-tip-banner';
    var tipStrong = document.createElement('strong');
    tipStrong.textContent = t('aiStudyTip', 'Study Tip') + ': ';
    aiTip.appendChild(tipStrong);
    aiTip.appendChild(document.createTextNode(latestAI.tip || ''));
    aiSec.appendChild(aiTip);

    if (Array.isArray(latestAI.explanations) && latestAI.explanations.length > 0) {
      var aiOl = document.createElement('ol');
      aiOl.className = 'ai-explanations-list';
      latestAI.explanations.forEach(function (item) {
        var li = document.createElement('li');
        var qStrong = document.createElement('strong');
        qStrong.textContent = (item.q || '') + ': ';
        li.appendChild(qStrong);
        li.appendChild(document.createTextNode(item.note || ''));
        aiOl.appendChild(li);
      });
      aiSec.appendChild(aiOl);
    }

    var judgeScore = latestAI.judge ? Number(latestAI.judge.score) : NaN;
    if (latestAI.judge && isFinite(judgeScore)) {
      var judgeBox = document.createElement('div');
      judgeBox.className = 'ai-judge-card';
      var judgeTitle = document.createElement('strong');
      judgeTitle.textContent =
        t('aiJudgeTitle', 'Groq judge') + ': ' + judgeScore + '/100' +
        (latestAI.judge.verdict ? ' (' + latestAI.judge.verdict + ')' : '');
      judgeBox.appendChild(judgeTitle);
      if (latestAI.judge.rationale) {
        var judgeText = document.createElement('p');
        judgeText.textContent = latestAI.judge.rationale;
        judgeBox.appendChild(judgeText);
      }
      if (Array.isArray(latestAI.judge.flags) && latestAI.judge.flags.length) {
        var judgeFlags = document.createElement('p');
        judgeFlags.className = 'ai-judge-flags';
        judgeFlags.textContent = latestAI.judge.flags.join(' · ');
        judgeBox.appendChild(judgeFlags);
      }
      aiSec.appendChild(judgeBox);
    }

    if (latestAI.usage) {
      var usageGrid = document.createElement('div');
      usageGrid.className = 'ai-usage-grid';
      ['gemini', 'groq'].forEach(function (provider) {
        var u = latestAI.usage[provider];
        if (!u) return;
        var card = document.createElement('div');
        card.className = 'ai-usage-card';
        var label = document.createElement('span');
        label.className = 'ai-usage-label';
        label.textContent = provider === 'gemini' ? 'Gemini usage' : 'Groq usage';
        var value = document.createElement('strong');
        value.className = 'ai-usage-value';
        value.textContent = (u.totalTokens || 0).toLocaleString() + ' tokens';
        var meta = document.createElement('span');
        meta.className = 'ai-usage-meta';
        meta.textContent = (u.latencyMs || 0).toLocaleString() + ' ms';
        card.appendChild(label);
        card.appendChild(value);
        card.appendChild(meta);
        usageGrid.appendChild(card);
      });
      if (usageGrid.children.length) aiSec.appendChild(usageGrid);
    }

    container.appendChild(aiSec);
  }

  // ─── Quiz progress graph ─────────────────────────────────────────────────
  var graphState = { page: 0, deck: 'all' };
  var GRAPH_PAGE_SIZE = 20;

  function collectGraphPoints(rawText) {
    var points = [];
    if (window.cloudSync && typeof window.cloudSync.isAuthenticated === 'function' &&
        window.cloudSync.isAuthenticated() &&
        typeof window.cloudSync.getTestResults === 'function') {
      points = window.cloudSync.getTestResults()
        .filter(function (row) { return row && isFinite(Number(row.score_pct)); })
        .map(function (row) {
          return { title: row.test_title || '', score: Number(row.score_pct), date: row.taken_at || '' };
        });
    }
    if (!points.length && rawText) {
      rawText.split('---').map(function (b) { return b.trim(); }).filter(Boolean)
        .forEach(function (block) {
          var pct = block.match(/\((\d+)%\)/);
          if (!pct) return;
          var lines = block.split('\n');
          function afterColon(line) {
            var i = (line || '').indexOf(':');
            return i === -1 ? '' : line.slice(i + 1).trim();
          }
          points.push({
            title: afterColon(lines[1]),
            score: parseInt(pct[1], 10),
            date: afterColon(lines[0])
          });
        });
    }
    return points.sort(function (a, b) {
      return String(a.date).localeCompare(String(b.date));
    });
  }

  function formatGraphDate(value) {
    var d = new Date(value);
    if (isNaN(d.getTime())) return String(value || '');
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function renderProgressGraph(container, rawText) {
    var all = collectGraphPoints(rawText);
    if (!all.length) return false;

    var decks = [];
    all.forEach(function (pt) {
      if (pt.title && decks.indexOf(pt.title) === -1) decks.push(pt.title);
    });
    if (graphState.deck !== 'all' && decks.indexOf(graphState.deck) === -1) {
      graphState.deck = 'all'; graphState.page = 0;
    }
    var filtered = graphState.deck === 'all' ? all :
      all.filter(function (pt) { return pt.title === graphState.deck; });
    var maxPage = Math.max(0, Math.ceil(filtered.length / GRAPH_PAGE_SIZE) - 1);
    if (graphState.page > maxPage) graphState.page = maxPage;
    var end = filtered.length - graphState.page * GRAPH_PAGE_SIZE;
    var start = Math.max(0, end - GRAPH_PAGE_SIZE);
    var pagePoints = filtered.slice(start, end);

    var card = document.createElement('div');
    card.className = 'analytics-graph-card';

    var head = document.createElement('div');
    head.className = 'analytics-graph-head';
    var title = document.createElement('h3');
    title.className = 'analytics-graph-title';
    title.textContent = t('analyticsQuizProgress', 'Quiz progress');
    head.appendChild(title);

    var deckWrap = document.createElement('div');
    deckWrap.className = 'analytics-graph-deck-wrap';
    var deckBtn = document.createElement('button');
    deckBtn.type = 'button';
    deckBtn.className = 'analytics-graph-deck';
    deckBtn.setAttribute('aria-label', t('analyticsDeckFilter', 'Filter by deck'));
    deckBtn.textContent = (graphState.deck === 'all'
      ? t('analyticsAllDecks', 'All decks') : graphState.deck) + ' \u25BE';
    var deckMenu = document.createElement('div');
    deckMenu.className = 'analytics-graph-deck-menu';
    deckMenu.hidden = true;
    [{ value: 'all', label: t('analyticsAllDecks', 'All decks') }]
      .concat(decks.map(function (name) { return { value: name, label: name }; }))
      .forEach(function (item) {
        var opt = document.createElement('button');
        opt.type = 'button';
        opt.className = 'analytics-graph-deck-item';
        opt.textContent = item.label;
        opt.addEventListener('click', function () {
          graphState.deck = item.value; graphState.page = 0; renderAnalytics();
        });
        deckMenu.appendChild(opt);
      });
    deckBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      deckMenu.hidden = !deckMenu.hidden;
    });
    document.addEventListener('click', function () { deckMenu.hidden = true; }, { once: true });
    deckWrap.appendChild(deckBtn);
    deckWrap.appendChild(deckMenu);
    head.appendChild(deckWrap);
    card.appendChild(head);

    var NS = 'http://www.w3.org/2000/svg';
    var W = 640, H = 198, L = 44, R = 16, T = 12, B = 27;
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('class', 'analytics-graph-svg' +
      (graphState.slide ? ' analytics-graph-slide-' + graphState.slide : ''));
    graphState.slide = null;
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', title.textContent);

    function el(name, attrs, text) {
      var node = document.createElementNS(NS, name);
      Object.keys(attrs).forEach(function (k) { node.setAttribute(k, attrs[k]); });
      if (text != null) node.textContent = text;
      svg.appendChild(node);
      return node;
    }
    function yFor(score) { return T + (100 - Math.max(0, Math.min(100, score))) / 100 * (H - T - B); }
    function xFor(i) {
      if (pagePoints.length === 1) return L + (W - L - R) / 2;
      return L + i / (pagePoints.length - 1) * (W - L - R);
    }

    [100, 50, 0].forEach(function (v) {
      el('line', { x1: L, y1: yFor(v), x2: W - R, y2: yFor(v), 'class': 'analytics-graph-grid' });
      el('text', { x: L - 6, y: yFor(v) + 4, 'text-anchor': 'end', 'class': 'analytics-graph-axis' }, v + '%');
    });

    if (pagePoints.length > 1) {
      el('polyline', {
        points: pagePoints.map(function (pt, i) { return xFor(i) + ',' + yFor(pt.score); }).join(' '),
        'class': 'analytics-graph-line'
      });
    }

    var tooltip = document.createElement('div');
    tooltip.className = 'analytics-graph-tooltip';
    tooltip.hidden = true;

    pagePoints.forEach(function (pt, i) {
      var label = (pt.title || 'Quiz') + ' — ' + Math.round(pt.score) + '% · ' + formatGraphDate(pt.date);
      var circle = el('circle', {
        cx: xFor(i), cy: yFor(pt.score), r: 5, 'class': 'analytics-graph-point', tabindex: '0'
      });
      circle.setAttribute('aria-label', label);
      function show() {
        tooltip.textContent = label;
        tooltip.hidden = false;
        tooltip.style.left = (xFor(i) / W * 100) + '%';
        tooltip.style.top = (yFor(pt.score) / H * 100) + '%';
      }
      function hide() { tooltip.hidden = true; }
      circle.addEventListener('mouseenter', show);
      circle.addEventListener('mouseleave', hide);
      circle.addEventListener('click', show);
      circle.addEventListener('focus', show);
      circle.addEventListener('blur', hide);
    });

    if (pagePoints.length) {
      el('text', { x: L, y: H - 8, 'class': 'analytics-graph-axis' },
        formatGraphDate(pagePoints[0].date));
      el('text', { x: W - R, y: H - 8, 'text-anchor': 'end', 'class': 'analytics-graph-axis' },
        formatGraphDate(pagePoints[pagePoints.length - 1].date));
    }
    var graphWrap = document.createElement('div');
    graphWrap.className = 'analytics-graph-wrap';
    graphWrap.appendChild(svg);
    graphWrap.appendChild(tooltip);
    card.appendChild(graphWrap);

    var sum = pagePoints.reduce(function (a, pt) { return a + pt.score; }, 0);
    var best = pagePoints.reduce(function (a, pt) { return Math.max(a, pt.score); }, 0);
    var stats = document.createElement('div');
    stats.className = 'analytics-graph-stats';
    stats.textContent =
      t('analyticsAverage', 'Average') + ' ' + Math.round(sum / pagePoints.length) + '% · ' +
      t('analyticsBest', 'Best') + ' ' + Math.round(best) + '% · ' +
      pagePoints.length + ' ' + t('analyticsQuizzes', 'quizzes');
    card.appendChild(stats);

    var nav = document.createElement('div');
    nav.className = 'analytics-graph-nav';
    var older = document.createElement('button');
    older.type = 'button';
    older.className = 'analytics-graph-arrow';
    older.textContent = '‹ ' + t('analyticsOlder', 'Older');
    older.disabled = graphState.page >= maxPage;
    older.addEventListener('click', function () { graphState.page++; graphState.slide = 'left'; renderAnalytics(); });
    var newer = document.createElement('button');
    newer.type = 'button';
    newer.className = 'analytics-graph-arrow';
    newer.textContent = t('analyticsNewer', 'Newer') + ' ›';
    newer.disabled = graphState.page <= 0;
    newer.addEventListener('click', function () { graphState.page--; graphState.slide = 'right'; renderAnalytics(); });
    nav.appendChild(older);
    nav.appendChild(newer);
    card.appendChild(nav);

    container.appendChild(card);
    return true;
  }

  function parseTestResults(text) {
    var blocks = text.split('---').map(function (b) { return b.trim(); }).filter(Boolean);
    var totalTests = 0;
    var pctSum = 0;
    var missCounts = {};

    blocks.forEach(function (block) {
      var pctMatch = block.match(/\((\d+)%\)/);
      if (pctMatch) {
        totalTests++;
        pctSum += parseInt(pctMatch[1], 10);
      }

      var lines = block.split('\n');
      lines.forEach(function (line) {
        if (line.indexOf('\t') === 0 || line.indexOf('  ') === 0) {
          var clean = line.trim();
          if (clean.indexOf('→') !== -1) {
            missCounts[clean] = (missCounts[clean] || 0) + 1;
          }
        }
      });
    });

    var avgAccuracy = totalTests > 0 ? Math.round(pctSum / totalTests) : 0;

    var topMissed = Object.keys(missCounts)
      .map(function (term) { return { term: term, count: missCounts[term] }; })
      .sort(function (a, b) { return b.count - a.count; })
      .slice(0, 5);

    return {
      totalTests: totalTests,
      avgAccuracy: avgAccuracy,
      topMissed: topMissed
    };
  }

  window.initAnalytics = initAnalytics;
})();
