/**
 * exam.js — classic script.
 * Speed-Grill exam engine. Wires the Start Test button and renders the exam.
 */
(function () {
  'use strict';

  function t(key) {
    return (window.__i18n__ && window.__i18n__.t) ? window.__i18n__.t(key) : key;
  }

  var RESULTS_KEY = '__TEST_RESULTS__';
  var MISSED_KEY  = '__MISSED_QUESTIONS__';

  // ─── Module state ────────────────────────────────────────────────────────
  var deck = [];
  var currentItem = null;
  var mode = 'choice';
  var modesUsed = [];
  var skipped = [];
  var totalCount = 0;
  var reverse = false;
  var counter = 0;
  var correct = 0;
  var answered = 0;
  var missed = [];
  var listName = null;
  var active = false;
  var examComplete = false;
  var servedItems = {};
  var aiFeedback = null;


  var EXAM_KEY = 'examSession';

  // ─── DOM refs ────────────────────────────────────────────────────────────
  var startBtn, backBtn, picker, viewer, grid, gridFooter, hintCard, counterStrip, counterWrap;
  var gridContainer, viewSwitch;

  // ─── Init ────────────────────────────────────────────────────────────────
  function initExam() {
    startBtn      = document.getElementById('start-test-btn');
    backBtn       = document.getElementById('exam-back-btn');
    picker        = document.getElementById('exam-list-picker');
    viewer        = document.getElementById('recall-viewer');
    counterStrip  = document.getElementById('exam-counter');
    counterWrap   = document.querySelector('.exam-counter-strip');
    gridContainer = document.getElementById('grid-workspace');
    gridFooter    = document.querySelector('.grid-footer');
    hintCard      = document.getElementById('onboarding-hint');
    viewSwitch    = document.querySelector('.view-switch');

    if (startBtn) startBtn.addEventListener('click', function () { startExam(); });
    if (backBtn)  backBtn.addEventListener('click', exitExam);

    // Exit exam if the user switches away from Lists view
    window.subscribe(function (state, prev) {
      if (state.viewMode !== prev.viewMode && state.viewMode !== 'lists' && active) {
        exitExam();
      }
      // Sync mode/reverse from state if they change externally
      if (state.examMode !== prev.examMode) {
        mode = state.examMode;
      }
      if (state.examReverse !== prev.examReverse) {
        reverse = state.examReverse;
      }
    });

    restoreExam();
  }

  // ─── Persist / restore (survives browser refresh) ────────────────────────
  function saveExam() {
    try {
      window.storage.set(EXAM_KEY, JSON.stringify({
        active: active, complete: examComplete,
        deck: deck, currentItem: currentItem, mode: mode, modesUsed: modesUsed,
        skipped: skipped, totalCount: totalCount, reverse: reverse,
        counter: counter, correct: correct, answered: answered,
        missed: missed, listName: listName, servedItems: servedItems,
        aiFeedback: aiFeedback
      }));

    } catch (err) {}
  }

  function clearExam() {
    try { window.storage.set(EXAM_KEY, null); } catch (err) {}
  }

  function restoreExam() {
    var s = null;
    try { s = window.storage.get(EXAM_KEY, null); } catch (err) {}
    if (typeof s === 'string') { try { s = JSON.parse(s); } catch (err2) { s = null; } }
    if (!s || (!s.active && !s.complete)) return;

    deck = s.deck || [];
    currentItem = s.currentItem || null;
    mode = s.mode || mode;
    modesUsed = s.modesUsed || [mode];
    skipped = s.skipped || [];
    totalCount = s.totalCount || 0;
    reverse = !!s.reverse;
    counter = s.counter || 0;
    correct = s.correct || 0;
    answered = s.answered || 0;
    missed = s.missed || [];
    listName = s.listName || null;
    servedItems = s.servedItems || {};
    aiFeedback = s.aiFeedback || null;
    active = !!s.active;
    examComplete = !!s.complete;

    if (typeof window.setViewMode === 'function') window.setViewMode('lists');
    window.setState({ examMode: mode, examReverse: reverse });

    enterExamUI();
    renderExamShell();
    if (examComplete) {
      renderCompleteCard();
      updateCounter();
    } else if (currentItem) {
      renderQuestion();
      updateCounter();
    }
  }

  // ─── Start / Exit ────────────────────────────────────────────────────────
  function startExam() {
    var state = window.getState();
    var rows = state.rows || [];

    deck = buildItems(rows, reverse);

    if (deck.length === 0) {
      alert('No testable rows. Fill both columns first.');
      return;
    }

    deck = shuffle(deck);

    listName = window.getDisplayName ? window.getDisplayName(state.activeList, 'lists') : (state.activeList || 'Untitled');
    totalCount = deck.length;
    skipped = [];
    counter = 0;
    correct = 0;
    answered = 0;
    missed = [];
    modesUsed = [mode];
    servedItems = {};
    aiFeedback = null;
    active = true;
    examComplete = false;

    enterExamUI();
    window.setState({ viewMode: 'lists' }); // ensure we stay in lists view
    refreshPicker();
    renderExamShell();

    nextQuestion();
  }

  // ─── Question building ───────────────────────────────────────────────────
  function norm(x) { return String(x || '').trim().toLowerCase(); }

  function buildItems(rows, rev) {
    var groups = {}, order = [];
    (rows || []).forEach(function (r) {
      var a = (r.a || '').trim(), b = (r.b || '').trim();
      if (!a || !b) return;
      var p = rev ? b : a, ans = rev ? a : b;
      var k = norm(p);
      if (!groups[k]) { groups[k] = { prompt: p, answers: [] }; order.push(k); }
      var g = groups[k];
      if (!g.answers.some(function (x) { return norm(x) === norm(ans); })) g.answers.push(ans);
    });
    return order.map(function (k) {
      var g = groups[k];
      g.answer = g.answers.join(' / ');
      return g;
    });
  }

  function validAnswers(item) {
    return (item.answers && item.answers.length) ? item.answers : [item.answer];
  }

  function wrongPoolFor(item) {
    var valid = {}, seen = {}, pool = [];
    validAnswers(item).forEach(function (x) { valid[norm(x)] = true; });

    if (!reverse && typeof window.qbankWrongFor === 'function') {
      var curated = window.qbankWrongFor(item.prompt);
      if (curated) {
        curated = curated.filter(function (x) { return !valid[norm(x)]; });
        if (curated.length) return curated;
      }
    }

    (window.getState().rows || []).forEach(function (r) {
      var a = (r.a || '').trim(), b = (r.b || '').trim();
      if (!a || !b) return;
      var ans = reverse ? a : b;
      var k = norm(ans);
      if (valid[k] || seen[k]) return;
      seen[k] = true;
      pool.push(ans);
    });
    return pool;
  }

  function itemPairs(item, rev) {
    return validAnswers(item).map(function (x) {
      return rev ? { a: x, b: item.prompt } : { a: item.prompt, b: x };
    });
  }

  function enableNext(btn) {
    if (btn) btn.disabled = false;
    var sk = document.getElementById('exam-skip-btn');
    if (sk) sk.disabled = true;
  }

  function skipCurrent() {
    var nb = document.getElementById('exam-next-btn');
    if (!currentItem || !nb || !nb.disabled) return;
    var entry = { prompt: currentItem.prompt, answer: currentItem.answer,
                  answers: validAnswers(currentItem), rev: reverse, skipped: true };
    skipped.push(entry);
    missed.push(entry);
    addToMissedList(entry);
    markServed(currentItem);
    nextQuestion();
  }

  function enterExamUI() {
    if (gridContainer) gridContainer.classList.add('exam-hidden');
    if (gridFooter)    gridFooter.classList.add('exam-hidden');
    if (hintCard)      hintCard.classList.add('exam-hidden');
    if (viewSwitch)    viewSwitch.classList.add('exam-hidden');
    if (viewer)        viewer.classList.add('exam-active');
    if (counterWrap)   counterWrap.classList.add('exam-active');
  }

  function exitExam() {
    active = false;
    clearExam();

    if (gridContainer) gridContainer.classList.remove('exam-hidden');
    if (gridFooter)    gridFooter.classList.remove('exam-hidden');
    if (hintCard && !window.storage.get('hintDismissed')) {
      hintCard.classList.remove('exam-hidden');
    }
    if (viewSwitch) viewSwitch.classList.remove('exam-hidden');
    if (viewer) viewer.classList.remove('exam-active');
    if (counterWrap) counterWrap.classList.remove('exam-active');
  }

  // ─── Deck helpers ────────────────────────────────────────────────────────
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = a[i]; a[i] = a[j]; a[j] = tmp;
    }
    return a;
  }

  function nextQuestion() {
    if (deck.length === 0) {
      completeExam();
      return;
    }
    currentItem = deck.pop();
    counter++;
    renderQuestion();
    updateCounter();
  }

  function updateCounter() {
    if (!counterStrip) return;
    counterStrip.textContent =
      t('examQuestionLabel') + ' ' + counter + ' · ' +
      correct + ' ' + t('examTallyCorrect') + ' / ' +
      answered + ' ' + t('examTallyAnswered') + ' · ' + t('examTotal') + ': ' + (totalCount || 0) +
      (skipped.length ? ' · ' + t('resultSkipped') + ': ' + skipped.length : '');
  }

  // ─── Render shell ────────────────────────────────────────────────────────
  function renderExamShell() {
    if (!viewer) return;
    var topbar = viewer.querySelector('.exam-topbar');
    viewer.replaceChildren();
    if (topbar) viewer.appendChild(topbar);

    var wrap = document.createElement('div');
    wrap.className = 'exam-question-wrapper';
    viewer.appendChild(wrap);
  }

  function getWrapper() {
    return viewer ? viewer.querySelector('.exam-question-wrapper') : null;
  }

  // ─── Render question ─────────────────────────────────────────────────────
  function renderQuestion() {
    var wrap = getWrapper();
    if (!wrap) {
      renderExamShell();
      wrap = getWrapper();
    }
    wrap.replaceChildren();

    wrap.appendChild(buildModeRow());
    wrap.appendChild(buildDirectionBtn());

    var prompt = document.createElement('div');
    prompt.className = 'prompt-line';
    var promptLabel = document.createElement('strong');
    promptLabel.textContent = t('examPrompt') + ': ';
    prompt.appendChild(promptLabel);
    prompt.appendChild(document.createTextNode(currentItem.prompt));
    wrap.appendChild(prompt);

    var body = document.createElement('div');
    body.className = 'exam-body mode-' + mode;
    wrap.appendChild(body);

    var feedback = document.createElement('div');
    feedback.className = 'exam-feedback';
    wrap.appendChild(feedback);

    var nextRow = document.createElement('div');
    nextRow.className = 'next-row';

    var nextBtn = document.createElement('button');
    nextBtn.className = 'answer-btn primary';
    nextBtn.id = 'exam-next-btn';
    nextBtn.textContent = t('examNext') + ' →';
    nextBtn.disabled = true;
    nextBtn.addEventListener('click', function () { nextQuestion(); });

    var skipBtn = document.createElement('button');
    skipBtn.className = 'answer-btn';
    skipBtn.id = 'exam-skip-btn';
    skipBtn.textContent = t('examSkip');
    skipBtn.addEventListener('click', skipCurrent);

    nextRow.appendChild(skipBtn);
    nextRow.appendChild(nextBtn);
    wrap.appendChild(nextRow);

    if (mode === 'tf') buildTF(body, feedback, nextBtn);
    else buildChoice(body, feedback, nextBtn);

    saveExam();
  }

  function buildModeRow() {
    var row = document.createElement('div');
    row.className = 'mode-row';

    var modes = [
      { id: 'choice', labelKey: 'examMultiChoice' },
      { id: 'tf',     labelKey: 'examTF' }
    ];

    modes.forEach(function (m) {
      var b = document.createElement('button');
      b.className = 'mode-btn' + (m.id === mode ? ' active' : '');
      b.textContent = t(m.labelKey);
      b.addEventListener('click', function () {
        if (mode === m.id) return;
        mode = m.id;
        window.setState({ examMode: mode });
        if (modesUsed.indexOf(mode) === -1) modesUsed.push(mode);
        renderQuestion();
      });
      row.appendChild(b);
    });

    return row;
  }

  function buildDirectionBtn() {
    var btn = document.createElement('button');
    btn.className = 'dir-btn';
    btn.textContent = reverse ? 'B → A' : 'A → B';
    btn.addEventListener('click', function () {
      reverse = !reverse;
      window.setState({ examReverse: reverse });
      var nb = document.getElementById('exam-next-btn');
      if (currentItem && nb && nb.disabled) {
        var firstAns = norm(validAnswers(currentItem)[0]);
        var oldPrompt = currentItem.prompt;
        var found = buildItems(window.getState().rows || [], reverse).filter(function (g) {
          return norm(g.prompt) === firstAns;
        })[0];
        currentItem = found || {
          prompt: validAnswers(currentItem)[0], answers: [oldPrompt], answer: oldPrompt
        };
        markServed(currentItem);
      }
      rebuildRemainingDeck();
      renderQuestion();
    });
    return btn;
  }

  function rebuildRemainingDeck() {
    var allItems = buildItems(window.getState().rows || [], reverse);
    deck = allItems.filter(function (item) { return !isServed(item); });
    deck = shuffle(deck);
  }

  function pairKey(p) { return p.a + '\u0001' + p.b; }
  function markServed(item) {
    itemPairs(item, reverse).forEach(function (p) { servedItems[pairKey(p)] = true; });
  }
  function isServed(item) {
    return itemPairs(item, reverse).every(function (p) { return !!servedItems[pairKey(p)]; });
  }

  // ─── Answer builders ─────────────────────────────────────────────────────
  function buildChoice(body, feedback, nextBtn) {
    var valid = validAnswers(currentItem);
    var correctText = valid[Math.floor(Math.random() * valid.length)];
    var wrongPool = shuffle(wrongPoolFor(currentItem)).slice(0, 3);
    var options = shuffle([correctText].concat(wrongPool));

    options.forEach(function (opt) {
      var btn = document.createElement('button');
      btn.className = 'answer-btn';
      btn.textContent = opt;
      btn.addEventListener('click', function () {
        var isRight = opt === correctText;
        body.querySelectorAll('.answer-btn').forEach(function (b) {
          b.disabled = true;
          if (b.textContent === correctText) b.classList.add('correct');
        });
        if (!isRight) {
          btn.classList.add('wrong');
          recordMiss(opt);
        } else {
          correct++;
        }
        answered++;
        updateCounter();
        markServed(currentItem);
        showFeedback(feedback, isRight, currentItem.answer);
        enableNext(nextBtn);
      });
      body.appendChild(btn);
    });
  }

  function buildTF(body, feedback, nextBtn) {
    var valid = validAnswers(currentItem);
    var wrongPool = wrongPoolFor(currentItem);

    var isTrue = wrongPool.length === 0 || Math.random() < 0.5;
    var shown = isTrue
      ? valid[Math.floor(Math.random() * valid.length)]
      : wrongPool[Math.floor(Math.random() * wrongPool.length)];

    var statement = document.createElement('div');
    statement.className = 'tf-statement';
    statement.textContent = shown;
    body.appendChild(statement);

    [
      { labelKey: 'examTrue',  val: true  },
      { labelKey: 'examFalse', val: false }
    ].forEach(function (entry) {
      var btn = document.createElement('button');
      btn.className = 'answer-btn';
      btn.textContent = t(entry.labelKey);
      btn.addEventListener('click', function () {
        var isCorrect = entry.val === isTrue;
        body.querySelectorAll('.answer-btn').forEach(function (b) {
          b.disabled = true;
          var correctBtn = (b.textContent === t('examTrue')) === isTrue;
          if (correctBtn) b.classList.add('correct');
        });
        if (!isCorrect) {
          btn.classList.add('wrong');
          recordMiss(entry.val ? t('examTrue') : t('examFalse'));
        } else {
          correct++;
        }
        answered++;
        updateCounter();
        markServed(currentItem);
        showFeedback(feedback, isCorrect, isTrue ? t('examTrue') : t('examFalse'));
        enableNext(nextBtn);
      });
      body.appendChild(btn);
    });
  }

  function buildType(body, feedback, nextBtn) {
    var input = document.createElement('input');
    input.type = 'text';
    input.className = 'answer-input';
    input.placeholder = t('examYourAnswer');
    input.autocomplete = 'off';

    var submit = document.createElement('button');
    submit.className = 'answer-btn primary';
    submit.textContent = t('examCheck');
    submit.addEventListener('click', function () {
      var given = input.value.trim().toLowerCase();
      var isCorrect = validAnswers(currentItem).some(function (v) { return norm(v) === given; });

      input.disabled = true;
      submit.disabled = true;

      if (!isCorrect) {
        recordMiss(input.value.trim());
        submit.classList.add('wrong');
      } else {

        correct++;
      }
      answered++;
      updateCounter();
      markServed(currentItem);
      showFeedback(feedback, isCorrect, currentItem.answer);
      enableNext(nextBtn);
    });

    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); submit.click(); }
    });

    body.appendChild(input);
    body.appendChild(submit);
    input.focus();
  }

  function showFeedback(el, correct, expected) {
    el.replaceChildren();
    var span = document.createElement('span');
    span.className = correct ? 'ok' : 'bad';
    span.textContent = correct ? t('examCorrect') : t('examIncorrect');
    el.appendChild(span);
    if (!correct) {
      el.appendChild(document.createTextNode(' '));
      var strong = document.createElement('strong');
      strong.textContent = expected;
      el.appendChild(strong);
    }
  }

  function recordMiss(pickedVal) {
    var entry = { prompt: currentItem.prompt, answer: currentItem.answer,
                  answers: validAnswers(currentItem), rev: reverse,
                  picked: pickedVal || '' };
    missed.push(entry);
    addToMissedList(entry);
  }

  // ─── Complete ────────────────────────────────────────────────────────────
  function completeExam() {
    active = false;
    examComplete = true;
    aiFeedback = null;

    var total = answered + skipped.length;
    var recordId = String(Date.now());

    writeResultsToNote({
      listName: listName,
      correct: correct,
      answered: answered,
      missed: missed.slice(),
      skipped: skipped.slice(),
      modes: modesUsed.slice()
    }, false);

    if (window.cloudSync && window.cloudSync.isAuthenticated()) {
      window.cloudSync.saveTestResult({
        test_title: listName,
        test_mode: (modesUsed.length ? modesUsed : [mode]).join(','),
        correct_count: correct,
        total_questions: total,
        score_pct: total > 0 ? Math.round((correct / total) * 100) : 0,
        missed_items: missed.map(function (m) { return { prompt: m.prompt, answer: m.answer }; })
      });
    }

    renderCompleteCard();
    saveExam();
    requestAIFeedback(recordId, total);
  }

  async function requestAIFeedback(recordId, total) {
    var box = document.getElementById('ai-feedback-container');
    if (!box) return;

    var isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    var isAuthed = !!(window.cloudSync && window.cloudSync.isAuthenticated());

    if (!isOnline || !isAuthed) {
      renderAIStatus(box, 'Sign in & connect online for AI Quick Review.');
      return;
    }
    if (missed.length === 0 || total < 3) return;

    renderAIStatus(box, 'Generating AI Quick Review...');

    var cfg = window.__VAULT_SUPABASE_CONFIG__;
    if (!cfg || !cfg.url || !window.supabaseClient) {
      box.replaceChildren();
      return;
    }

    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 7000);

    try {
      var sessRes = await window.supabaseClient.auth.getSession();
      var token = sessRes && sessRes.data && sessRes.data.session && sessRes.data.session.access_token;
      if (!token) {
        clearTimeout(timer);
        renderAIStatus(box, 'Sign in & connect online for AI Quick Review.');
        return;
      }

      var lang = String((window.getState() && window.getState().lang) || 'en').toUpperCase();
      var payload = {
        language: lang,
        totalQuestions: total,
        missedItems: missed.slice(0, 5).map(function (m) {
          return {
            q: String(m.prompt || '').slice(0, 120),
            correct: String(m.answer || '').slice(0, 120),
            picked: String(m.picked || (m.skipped ? 'Skipped' : '')).slice(0, 120)
          };
        })
      };

      var res = await fetch(cfg.url + '/functions/v1/analyze-test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + token,
          'apikey': cfg.anonKey
        },
        signal: controller.signal,
        body: JSON.stringify(payload)
      });
      clearTimeout(timer);

      if (!res.ok) {
        box.replaceChildren();
        return;
      }

      var data = await res.json();
      if (!data || !data.available || !data.tip) {
        box.replaceChildren();
        return;
      }

      aiFeedback = {
        id: recordId,
        title: listName || 'Untitled',
        date: formatDate(new Date()),
        tip: data.tip,
        explanations: Array.isArray(data.explanations) ? data.explanations : []
      };

      var history = window.storage.get('aiFeedbackHistory', []);
      if (!Array.isArray(history)) history = [];
      history.unshift(aiFeedback);
      window.storage.set('aiFeedbackHistory', history.slice(0, 30));

      renderAICard(box, aiFeedback);
      saveExam();
    } catch (e) {
      clearTimeout(timer);
      box.replaceChildren();
    }
  }

  function renderAIStatus(box, msg) {
    box.replaceChildren();
    var p = document.createElement('p');
    p.className = 'ai-status-note';
    p.textContent = msg;
    box.appendChild(p);
  }

  function renderAICard(box, fb) {
    box.replaceChildren();
    var card = document.createElement('div');
    card.className = 'ai-review-card';

    var hdr = document.createElement('div');
    hdr.className = 'ai-review-header';
    hdr.textContent = 'AI Quick Review';
    card.appendChild(hdr);

    var tip = document.createElement('div');
    tip.className = 'ai-tip-banner';
    var strong = document.createElement('strong');
    strong.textContent = 'Study Tip: ';
    tip.appendChild(strong);
    tip.appendChild(document.createTextNode(fb.tip));
    card.appendChild(tip);

    if (fb.explanations && fb.explanations.length > 0) {
      var ol = document.createElement('ol');
      ol.className = 'ai-explanations-list';
      fb.explanations.forEach(function (item) {
        var li = document.createElement('li');
        var qBold = document.createElement('strong');
        qBold.textContent = (item.q || '') + ': ';
        li.appendChild(qBold);
        li.appendChild(document.createTextNode(item.note || ''));
        ol.appendChild(li);
      });
      card.appendChild(ol);
    }

    box.appendChild(card);
  }

  function renderCompleteCard() {
    var wrap = getWrapper();
    if (!wrap) return;
    wrap.replaceChildren();

    var total = answered + skipped.length;
    var pct = total > 0 ? Math.round((correct / total) * 100) : 0;
    var wrongCount = Math.max(0, missed.length - skipped.length);
    var ringClass = pct >= 80 ? 'ring-good' : (pct >= 50 ? 'ring-mid' : 'ring-low');
    var R = 52, C = 2 * Math.PI * R;

    var card = document.createElement('div');
    card.className = 'exam-complete-card';

    var title = document.createElement('h3');
    title.textContent = t('examComplete');
    card.appendChild(title);

    var sub = document.createElement('p');
    sub.className = 'result-title';
    sub.textContent = listName || '';
    card.appendChild(sub);

    var chips = document.createElement('div');
    chips.className = 'mode-chips';
    (modesUsed.length ? modesUsed : [mode]).forEach(function (id) {
      var chip = document.createElement('span');
      chip.className = 'mode-chip';
      chip.textContent = modeLabel(id);
      chips.appendChild(chip);
    });
    card.appendChild(chips);

    var ring = document.createElement('div');
    ring.className = 'score-ring ' + ringClass;
    var svgNS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 120 120');
    svg.setAttribute('aria-hidden', 'true');
    var bgCircle = document.createElementNS(svgNS, 'circle');
    bgCircle.setAttribute('class', 'ring-bg');
    bgCircle.setAttribute('cx', '60');
    bgCircle.setAttribute('cy', '60');
    bgCircle.setAttribute('r', String(R));
    svg.appendChild(bgCircle);
    var fgCircle = document.createElementNS(svgNS, 'circle');
    fgCircle.setAttribute('class', 'ring-fg');
    fgCircle.setAttribute('cx', '60');
    fgCircle.setAttribute('cy', '60');
    fgCircle.setAttribute('r', String(R));
    fgCircle.setAttribute('stroke-dasharray', String(C));
    fgCircle.setAttribute('stroke-dashoffset', String(C));
    svg.appendChild(fgCircle);
    ring.appendChild(svg);
    var ringText = document.createElement('div');
    ringText.className = 'ring-text';
    var ringPct = document.createElement('span');
    ringPct.className = 'ring-pct';
    ringPct.textContent = '0%';
    ringText.appendChild(ringPct);
    ring.appendChild(ringText);
    card.appendChild(ring);

    var ringSub = document.createElement('p');
    ringSub.className = 'ring-sub';
    ringSub.textContent = correct + ' / ' + total + ' ' + t('examTallyCorrect');
    card.appendChild(ringSub);

    var tiles = document.createElement('div');
    tiles.className = 'stat-tiles';
    [
      { n: correct,    label: t('tileCorrect'),   cls: 'tile-good' },
      { n: wrongCount, label: t('tileIncorrect'), cls: 'tile-bad' }
    ].concat(skipped.length ? [{ n: skipped.length, label: t('resultSkipped'), cls: 'tile-skip' }] : [])
     .forEach(function (x) {
      var tile = document.createElement('div');
      tile.className = 'stat-tile ' + x.cls;
      var strong = document.createElement('strong');
      strong.textContent = String(x.n);
      tile.appendChild(strong);
      var span = document.createElement('span');
      span.textContent = x.label;
      tile.appendChild(span);
      tiles.appendChild(tile);
    });
    card.appendChild(tiles);

    if (missed.length > 0) {
      var h = document.createElement('h4');
      h.textContent = t('examMissed');
      card.appendChild(h);

      var ul = document.createElement('ul');
      ul.className = 'missed-list';
      missed.forEach(function (m) {
        var li = document.createElement('li');
        var txt = document.createElement('span');
        txt.textContent = m.prompt + ' → ' + m.answer;
        li.appendChild(txt);
        if (m.skipped) {
          var badge = document.createElement('em');
          badge.className = 'skip-badge';
          badge.textContent = t('resultSkipped');
          li.appendChild(badge);
        }
        ul.appendChild(li);
      });
      card.appendChild(ul);
    } else if (total > 0) {
      var perfect = document.createElement('p');
      perfect.className = 'perfect-msg';
      perfect.textContent = t('resultPerfect');
      card.appendChild(perfect);
    }

    var aiBox = document.createElement('div');
    aiBox.id = 'ai-feedback-container';
    card.appendChild(aiBox);
    if (aiFeedback) {
      renderAICard(aiBox, aiFeedback);
    } else if (missed.length > 0 && total >= 3) {
      var isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
      var isAuthed = !!(window.cloudSync && window.cloudSync.isAuthenticated());
      if (!isOnline || !isAuthed) {
        renderAIStatus(aiBox, 'Sign in & connect online for AI Quick Review.');
      }
    }

    var actions = document.createElement('div');
    actions.className = 'result-actions';

    var missedN = missedListCount();
    if (missedN > 0) {
      var retry = document.createElement('button');
      retry.className = 'answer-btn primary';
      retry.textContent = t('examTestMissedBtn') + ' (' + missedN + ')';
      retry.addEventListener('click', startMissedTest);
      actions.appendChild(retry);
    }

    var back = document.createElement('button');
    back.className = 'answer-btn' + (missedN > 0 ? '' : ' primary');
    back.textContent = t('examBackToList');
    back.addEventListener('click', exitExam);
    actions.appendChild(back);
    card.appendChild(actions);

    var hint = document.createElement('p');
    hint.className = 'exam-complete-subtitle';
    hint.textContent = t('examCompleteHint');
    card.appendChild(hint);

    wrap.appendChild(card);

    // Animate ring + count-up
    var fg = ring.querySelector('.ring-fg');
    var pctEl = ring.querySelector('.ring-pct');
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(function () {
      fg.style.strokeDashoffset = String(C * (1 - pct / 100));
    });
    if (reduce) {
      pctEl.textContent = pct + '%';
    } else {
      var t0 = null;
      var step = function (ts) {
        if (t0 === null) t0 = ts;
        var p = Math.min((ts - t0) / 900, 1);
        pctEl.textContent = Math.round(p * pct) + '%';
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
  }

  // ─── Results note ────────────────────────────────────────────────────────
  function modeLabel(id) {
    if (id === 'choice') return t('examMultiChoice');
    if (id === 'tf') return t('examTF');
    return t('examFillBlank');
  }

  function writeResultsToNote(result) {
    var state = window.getState();
    var notes = Object.assign({}, state.notes);
    var existing = notes[RESULTS_KEY] || '';

    var skippedList = result.skipped || [];
    var total = result.answered + skippedList.length;
    var pct = total > 0 ? Math.round((result.correct / total) * 100) : 0;
    var modes = (result.modes && result.modes.length ? result.modes : [mode]).map(modeLabel).join(', ');

    var body = t('resultDate') + ': ' + formatDate(new Date()) + '\n'
             + t('resultTitle') + ': ' + result.listName + '\n'
             + t('resultMode') + ': ' + modes + '\n'
             + t('resultScore') + ': ' + result.correct + ' ' + t('examScoreOutOf') + ' '
             + total + ' ' + t('examTallyCorrect') + ' (' + pct + '%)\n';

    if (result.missed && result.missed.length > 0) {
      body += t('resultIncorrect') + ':\n';
      result.missed.forEach(function (m) {
        body += '\t' + m.prompt + ' → ' + m.answer + '\n';
      });
    }
    body += '---\n';

    notes[RESULTS_KEY] = (existing ? existing + '\n' : '') + body;
    window.setState({ notes: notes });
  }

  // ─── Missed Questions list ───────────────────────────────────────────────
  function cleanCell(v) { return String(v).replace(/[\t\n]+/g, ' '); }

  function addToMissedList(entry) {
    var st = window.getState();
    if (st.activeList === MISSED_KEY) return;

    var lists = Object.assign({}, st.lists);
    var rows = lists[MISSED_KEY] ? window.parseList(lists[MISSED_KEY]).filter(function (r) {
      return r.a || r.b;
    }) : [];

    var changed = false;
    itemPairs(entry, entry.rev).forEach(function (p) {
      var a = cleanCell(p.a), b = cleanCell(p.b);
      var exists = rows.some(function (r) { return r.a === a && r.b === b; });
      if (!exists) { rows.push({ a: a, b: b }); changed = true; }
    });
    if (!changed) return;

    lists[MISSED_KEY] = rows.map(function (r) { return r.a + '\t' + r.b; }).join('\n');
    window.setState({ lists: lists });
  }

  function missedListCount() {
    var st = window.getState();
    var text = (st.activeList === MISSED_KEY && typeof window.serializeGrid === 'function')
      ? window.serializeGrid() : (st.lists || {})[MISSED_KEY];
    if (!text) return 0;
    return window.parseList(text).filter(function (r) { return r.a && r.b; }).length;
  }

  function startMissedTest() {
    var st = window.getState();
    if (st.activeList !== MISSED_KEY) {
      if (!(st.lists && MISSED_KEY in st.lists)) return;
      var lists = Object.assign({}, st.lists);
      lists[st.activeList] = window.serializeGrid();
      window.setState({
        lists: lists,
        activeList: MISSED_KEY,
        rows: window.parseList(lists[MISSED_KEY])
      });
      if (typeof window.__gridRerender__ === 'function') window.__gridRerender__();
      if (typeof window.updateCharCount === 'function') window.updateCharCount();
      if (typeof window.syncStartTestButton === 'function') window.syncStartTestButton();
    }
    startExam();
  }

  function formatDate(d) {
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  // ─── List picker ─────────────────────────────────────────────────────────
  function refreshPicker() {
    if (!picker) return;
    var state = window.getState();
    var names = Object.keys(state.lists || {});
    picker.replaceChildren();
    names.forEach(function (name) {
      var op = document.createElement('option');
      op.value = name;
      op.textContent = window.getDisplayName ? window.getDisplayName(name, 'lists') : name;
      picker.appendChild(op);
    });
    if (state.activeList) picker.value = state.activeList;
    picker.onchange = onPickerChange;
  }

  function onPickerChange() {
    var newName = picker.value;
    var state = window.getState();
    if (newName === state.activeList) return;

    var lists = Object.assign({}, state.lists);
    lists[state.activeList] = window.serializeGrid();
    window.setState({
      lists: lists,
      activeList: newName,
      rows: window.parseList(lists[newName])
    });

    active = false;
    startExam();
  }

  // ─── Language reactivity ─────────────────────────────────────────────────
  function refreshExamLanguage() {
    var wrap = getWrapper();
    if (!wrap) return;

    if (examComplete) {
      renderCompleteCard();
    } else if (active && currentItem) {
      renderQuestion();
      updateCounter();
    } else {
      renderExamShell();
    }
  }

  // Re-render exam UI when language changes mid-test
  window.addEventListener('language-changed', refreshExamLanguage);

  window.initExam = initExam;
  window.refreshExamLanguage = refreshExamLanguage;
})();