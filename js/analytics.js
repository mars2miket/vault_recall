/** Funky!!!
 * analytics.js — classic script.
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

    if (stats.totalTests === 0) {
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

    var kpiTests = document.createElement('div');
    kpiTests.className = 'analytics-card';
    var kpiTestsVal = document.createElement('span');
    kpiTestsVal.className = 'analytics-val';
    kpiTestsVal.textContent = stats.totalTests;
    var kpiTestsLbl = document.createElement('span');
    kpiTestsLbl.className = 'analytics-lbl';
    kpiTestsLbl.textContent = t('analyticsTotalTests', 'Total Tests Taken');
    kpiTests.appendChild(kpiTestsVal);
    kpiTests.appendChild(kpiTestsLbl);

    var kpiAcc = document.createElement('div');
    kpiAcc.className = 'analytics-card';
    var kpiAccVal = document.createElement('span');
    kpiAccVal.className = 'analytics-val';
    kpiAccVal.textContent = stats.avgAccuracy + '%';
    var kpiAccLbl = document.createElement('span');
    kpiAccLbl.className = 'analytics-lbl';
    kpiAccLbl.textContent = t('analyticsAvgAccuracy', 'Average Accuracy');
    kpiAcc.appendChild(kpiAccVal);
    kpiAcc.appendChild(kpiAccLbl);

    kpiRow.appendChild(kpiTests);
    kpiRow.appendChild(kpiAcc);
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
    var seen = {};
    var aiHistory = cloudHistory.concat(Array.isArray(localHistory) ? localHistory : [])
      .filter(function (item) {
        if (!item) return false;
        var key = [item.title || '', item.tip || '', item.takenAt || ''].join('|');
        if (seen[key]) return false;
        seen[key] = true;
        return true;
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

    if (latestAI.judge && typeof latestAI.judge.score === 'number') {
      var judgeBox = document.createElement('div');
      judgeBox.className = 'ai-judge-card';
      var judgeTitle = document.createElement('strong');
      judgeTitle.textContent =
        t('aiJudgeTitle', 'Groq judge') + ': ' + latestAI.judge.score + '/100' +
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
