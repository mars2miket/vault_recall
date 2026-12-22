/**
 * card-study.js — classic script.
 * Flip-card study mode for the current two-column deck.
 * Each complete front/back row becomes one card. Session-only:
 * no mastery history is saved and no database/Supabase data is touched.
 * The two-column grid remains the editing view.
 */
(function () {
  'use strict';

  var openBtn = document.getElementById('card-study-open-btn');
  var modal = document.getElementById('card-study-modal');
  if (!openBtn || !modal) return;

  var flashEl = document.getElementById('card-study-flash');
  var frontFaceEl = flashEl.querySelector('.card-study-face-front');
  var backFaceEl = flashEl.querySelector('.card-study-face-back');
  var frontSideEl = document.getElementById('card-study-side-front');
  var backSideEl = document.getElementById('card-study-side-back');
  var frontTextEl = document.getElementById('card-study-text-front');
  var backTextEl = document.getElementById('card-study-text-back');
  var hintEl = document.getElementById('card-study-hint');
  var progressEl = document.getElementById('card-study-progress');
  var rememberedEl = document.getElementById('card-study-remembered');
  var barFillEl = document.getElementById('card-study-bar-fill');
  var skipBtn = document.getElementById('card-study-skip');
  var reverseToggle = document.getElementById('card-study-reverse');
  var reviewSkippedBtn = document.getElementById('card-study-review-skipped');
  var gotBtn = document.getElementById('card-study-got');
  var restartBtn = document.getElementById('card-study-restart');
  var closeBtn = document.getElementById('card-study-close');

  var queue = [];      // remaining cards in shuffled study order
  var skipped = [];    // skipped this session, offered again at the end
  var total = 0;       // complete cards at session start
  var remembered = 0;  // graded "Got it" this session
  var index = 0;       // current position in queue
  var flipped = false;
  var done = false;

  function t(key, fb, vars) {
    var v = (window.__i18n__ && window.__i18n__.t) ? window.__i18n__.t(key) : null;
    var out = (v && v !== key) ? v : fb;
    if (vars) Object.keys(vars).forEach(function (k) { out = out.split('{' + k + '}').join(vars[k]); });
    return out;
  }

  function state() { return window.getState ? window.getState() : {}; }

  function currentCards() {
    var s = state();
    var rows = (s.rows && s.rows.length) ? s.rows
      : ((s.lists && s.activeList && s.lists[s.activeList]) || []);
    // lists may store a tab/newline string in older saves; rows is the live shape.
    if (typeof rows === 'string') {
      rows = rows.split('\n').map(function (line) {
        var parts = line.split('\t');
        return { a: parts[0] || '', b: parts[1] || '' };
      });
    }
    return (rows || []).filter(function (r) {
      return r && String(r.a || '').trim() && String(r.b || '').trim();
    }).map(function (r) {
      return { front: String(r.a).trim(), back: String(r.b).trim() };
    });
  }

  function animateEntry(direction) {
    if (!direction) return;
    var className = direction < 0 ? 'is-entering-prev' : 'is-entering-next';
    flashEl.classList.remove('is-entering-next', 'is-entering-prev');
    // Restart the CSS animation even when moving quickly between cards.
    void flashEl.offsetWidth;
    flashEl.classList.add(className);
  }

  function fitText(el) {
    var len = el.textContent.length;
    el.classList.toggle('is-long', len > 90);
    el.classList.toggle('is-very-long', len > 220);
    el.scrollTop = 0;
  }

  function render(direction) {
    var hasCards = total > 0;
    skipBtn.disabled = !hasCards || done;
    gotBtn.disabled = !hasCards || done;
    restartBtn.hidden = !(done && hasCards);
    reviewSkippedBtn.hidden = !(done && skipped.length);
    hintEl.hidden = done || !hasCards;
    flashEl.classList.toggle('is-flipped', flipped && hasCards && !done);
    flashEl.classList.toggle('is-static', done || !hasCards);
    flashEl.setAttribute('aria-pressed', flipped && hasCards && !done ? 'true' : 'false');
    frontFaceEl.setAttribute('aria-hidden', flipped && hasCards && !done ? 'true' : 'false');
    backFaceEl.setAttribute('aria-hidden', flipped && hasCards && !done ? 'false' : 'true');
    barFillEl.style.width = (hasCards ? Math.round(((remembered + skipped.length) / total) * 100) : 0) + '%'; // skipped counts toward completion
    rememberedEl.textContent = hasCards
      ? t('csRemembered', '{n} remembered', { n: remembered }) : '';

    if (!hasCards) {
      frontSideEl.textContent = '';
      backSideEl.textContent = '';
      frontTextEl.textContent = t('csEmpty', 'Add at least one complete front/back row to study cards.');
      backTextEl.textContent = '';
      progressEl.textContent = '';
      fitText(frontTextEl); fitText(backTextEl);
      animateEntry(direction);
      return;
    }
    if (done) {
      frontSideEl.textContent = '';
      backSideEl.textContent = '';
      frontTextEl.textContent = t('csDone', 'Deck complete. Nice work.');
      backTextEl.textContent = '';
      progressEl.textContent = t('csProgress', 'Card {n} of {total}', { n: total, total: total });
      fitText(frontTextEl); fitText(backTextEl);
      animateEntry(direction);
      return;
    }
    var card = queue[index];
    var reverse = reverseToggle.checked;
    frontSideEl.textContent = reverse ? t('csDefinition', 'Definition') : t('csTerm', 'Term');
    backSideEl.textContent = reverse ? t('csTerm', 'Term') : t('csDefinition', 'Definition');
    frontTextEl.textContent = reverse ? card.back : card.front;
    backTextEl.textContent = reverse ? card.front : card.back;
    fitText(frontTextEl);
    fitText(backTextEl);
    progressEl.textContent = t('csProgress', 'Card {n} of {total}',
      { n: Math.min(total, remembered + skipped.length + index + 1), total: total });
    animateEntry(direction);
  }

  function shuffle(cards) {
    var out = cards.slice();
    for (var i = out.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = out[i]; out[i] = out[j]; out[j] = tmp;
    }
    return out;
  }

  function start() {
    if (typeof window.serializeGrid === 'function') {
      try { window.serializeGrid(); } catch (e) { /* study what state already holds */ }
    }
    queue = shuffle(currentCards());
    skipped = [];
    total = queue.length;
    remembered = 0;
    index = 0;
    flipped = false;
    done = false;
    render(1);
  }

  function grade(gotIt) {
    if (done || !queue.length) return;
    var card = queue.splice(index, 1)[0];
    if (gotIt) {
      remembered += 1;
    } else {
      skipped.push(card); // Skip: out for this session, reviewable at the end
    }
    if (!queue.length) {
      done = true;
    } else if (index >= queue.length) {
      index = queue.length - 1;
    }
    flipped = false;
    render(1);
    flashEl.focus();
  }


  function open() {
    start();
    modal.classList.add('visible');
    modal.setAttribute('aria-hidden', 'false');
    flashEl.focus();
  }

  function close() {
    modal.classList.remove('visible');
    modal.setAttribute('aria-hidden', 'true');
    openBtn.focus();
  }

  function syncVisibility() {
    var mode = state().viewMode || 'lists';
    openBtn.hidden = mode !== 'lists';
    if (mode !== 'lists' && modal.classList.contains('visible')) close();
  }

  openBtn.addEventListener('click', open);
  closeBtn.addEventListener('click', close);
  restartBtn.addEventListener('click', function () { start(); flashEl.focus(); });
  var pointerStart = null;
  flashEl.addEventListener('pointerdown', function (e) {
    pointerStart = { x: e.clientX, y: e.clientY };
  });
  flashEl.addEventListener('click', function (e) {
    if (pointerStart && Math.hypot(e.clientX - pointerStart.x, e.clientY - pointerStart.y) > 8) {
      pointerStart = null;
      return; // scrolling long card text, not flipping
    }
    pointerStart = null;
    if (done || !queue.length) return;
    flipped = !flipped;
    render();
  });
  skipBtn.addEventListener('click', function () { grade(false); });
  reverseToggle.addEventListener('change', function () { flipped = false; render(); });
  reviewSkippedBtn.addEventListener('click', function () {
    queue = shuffle(skipped); skipped = []; total = queue.length;
    remembered = 0; index = 0; flipped = false; done = false; render(1); flashEl.focus();
  });
  gotBtn.addEventListener('click', function () { grade(true); });
  modal.addEventListener('click', function (e) { if (e.target === modal) close(); });

  document.addEventListener('keydown', function (e) {
    if (!modal.classList.contains('visible')) return;
    if (e.key === 'Escape') { close(); return; }
    if (e.key === '1') { grade(false); }
    else if (e.key === '2') { grade(true); }
    // Space/Enter flip via the flashcard button's native click.
  });

  window.addEventListener('language-changed', function () { render(); });
  syncVisibility();
  if (window.subscribe) {
    window.subscribe(function (next, prev) {
      if (next.viewMode !== prev.viewMode) syncVisibility();
    });
  }
})();
