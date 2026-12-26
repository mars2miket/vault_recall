/* homepage.js — governance-first homepage: routing help, hero
   document animation, deck-review step lights, page transition.
   Classic script, no dependencies. The vault wheel in the artwork
   is static by design (no rotation). */
(function () {
  'use strict';

  var reducedMotion = window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function isHome() {
    return !!(window.getState && window.getState().viewMode === 'home') ||
      window.location.hash === '#/home';
  }

  function goHome(e) {
    if (e && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button)) return;
    if (e) e.preventDefault();
    if (window.storage) window.storage.set('viewMode', 'home');
    try { window.history.replaceState(null, '', '#/home'); } catch (err) { /* hash stays */ }
    if (window.setState) window.setState({ viewMode: 'home', noteActive: false });
    syncNav();
  }

  function syncNav() {
    var home = isHome();
    document.querySelectorAll('[data-mode="home"]').forEach(function (el) {
      el.classList.toggle('active', home);
      if (home) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    });
    if (home) {
      document.querySelectorAll('.seg-btn[data-mode]:not([data-mode="home"])')
        .forEach(function (el) { el.classList.remove('active'); });
      var label = document.getElementById('mobile-nav-label');
      var homeLink = document.querySelector('.mobile-nav-item[data-mode="home"]');
      if (label && homeLink) label.textContent = homeLink.textContent;
    }
  }

  document.querySelectorAll('[data-mode="home"]').forEach(function (el) {
    el.addEventListener('click', goHome);
  });

  // Start studying as a guest: plain Decks route, no sign-up and
  // nothing leaves the device (guest storage is local-only).
  var startGuest = document.getElementById('home-start-guest');
  if (startGuest) {
    startGuest.addEventListener('click', function (e) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
      e.preventDefault();
      var decks = document.querySelector('.seg-btn[data-mode="lists"]');
      if (decks) decks.click();
      else if (window.setState) window.setState({ viewMode: 'lists' });
      try { window.history.replaceState(null, '', '#/decks'); } catch (err) { /* hash stays */ }
    });
  }

  // Sign in: reuse the existing cloud sign-in flow. Hidden once
  // signed in; the Guest indicator beside it is the account chip.
  var signInBtn = document.getElementById('home-signin-btn');
  function syncSignIn() {
    if (!signInBtn) return;
    var indicator = document.getElementById('account-indicator');
    var signedIn = !!(indicator && indicator.classList.contains('signed-in')) ||
      !!(window.cloudSync && typeof window.cloudSync.isAuthenticated === 'function' &&
         window.cloudSync.isAuthenticated());
    signInBtn.hidden = signedIn;
  }
  if (signInBtn) {
    signInBtn.addEventListener('click', function () {
      var open = document.getElementById('cloud-signin-open-btn');
      if (open) { open.click(); return; }
      var indicator = document.getElementById('account-indicator');
      if (indicator) indicator.click();
    });
    syncSignIn();
    window.addEventListener('cloud-hydrated', syncSignIn);
    window.addEventListener('cloud-signed-out', syncSignIn);
    var indicatorEl = document.getElementById('account-indicator');
    if (indicatorEl && window.MutationObserver) {
      new MutationObserver(syncSignIn).observe(indicatorEl,
        { attributes: true, attributeFilter: ['class'] });
    }
    var tries = 0;
    var timer = setInterval(function () {
      syncSignIn();
      if (++tries > 20) clearInterval(timer);
    }, 500);
  }

  // Page transition: quick fade, new page rises slightly (~200ms).
  if (window.subscribe && !reducedMotion) {
    window.subscribe(function (next, prev) {
      if (next.viewMode === prev.viewMode) return;
      syncNav();
      var ws = document.querySelector('.input-workspace');
      if (!ws) return;
      ws.classList.remove('page-enter');
      void ws.offsetWidth; // restart the animation
      ws.classList.add('page-enter');
      setTimeout(function () { ws.classList.remove('page-enter'); }, 220);
    });
  } else if (window.subscribe) {
    window.subscribe(function (next, prev) {
      if (next.viewMode !== prev.viewMode) syncNav();
    });
  }
  window.addEventListener('hashchange', syncNav);
  syncNav();

  /* ── Hero document animation ────────────────────────────────
     Red leaves the stack, turns orange after the scanner gate,
     the stamp press comes down and it turns green, then it
     slides into the black slot and disappears at the slot
     opening (SVG clip on the slot's top edge plus the slot
     cover drawn above the documents). */
  var docs = Array.prototype.slice.call(document.querySelectorAll('.home-doc'));
  var pressPlate = document.getElementById('home-press-plate');
  var pressRod = document.getElementById('home-press-rod');
  var scanLine = document.getElementById('home-scan-line');
  var art = document.querySelector('.home-hero-art');

  var COLORS = { red: '#ef4444', orange: '#f59e0b', green: '#34d399' };
  // Keyframes: [phase, x, y, color, scale]
  // Measured from assets/vault-hero.png (1256x800, viewBox 1:1):
  // stack red document centroid (237,617), scanner line x=452,
  // stamp footprint center (740,402), slot band center (950,292).
  // The whole route follows the belt's isometric travel angle
  // (slope about -0.46): stack, gate, stamp, front press leg,
  // then straight into the slot. The document stays full size
  // until the slot approach at (900,326) and only then shrinks,
  // uniformly, while continuing on that same line to (960,298)
  // under the slot cover. No rotation and no axis squash during
  // the shrink, so the document keeps the belt angle throughout.
  // Color phases are equal thirds (red 0-.30, orange .30-.60,
  // green .60-.90, hidden .90-1) and documents start a third of
  // a cycle apart, so there is never more than one document of
  // each color on screen.
  var PATH = [
    [0.00, 237, 617, 'red', 0.90],
    [0.24, 430, 530, 'red', 0.90],
    [0.30, 475, 508, 'orange', 0.90],
    [0.48, 740, 402, 'orange', 0.90],
    [0.60, 740, 402, 'green', 0.90],
    [0.70, 835, 360, 'green', 0.90],
    [0.79, 900, 326, 'green', 0.90],
    [0.85, 935, 308, 'green', 0.62],
    [0.90, 960, 298, 'green', 0.38],
    [1.00, 960, 298, 'green', 0.38]
  ];
  var CYCLE_MS = 9000;

  function frameAt(phase) {
    for (var i = 1; i < PATH.length; i++) {
      if (phase <= PATH[i][0]) {
        var a = PATH[i - 1], b = PATH[i];
        var span = b[0] - a[0] || 1;
        var t = (phase - a[0]) / span;
        t = t * t * (3 - 2 * t); // smoothstep
        return {
          x: a[1] + (b[1] - a[1]) * t,
          y: a[2] + (b[2] - a[2]) * t,
          color: phase < 0.30 ? 'red' : (phase < 0.60 ? 'orange' : 'green'),
          scale: a[4] + (b[4] - a[4]) * t,
          squash: (phase > 0.54 && phase < 0.60) ? 0.82 : 1
        };
      }
    }
    var last = PATH[PATH.length - 1];
    return { x: last[1], y: last[2], color: 'green', scale: last[4], squash: 1 };
  }

  function paintDoc(el, phase) {
    var f = frameAt(phase);
    el.setAttribute('transform',
      'translate(' + f.x.toFixed(1) + ' ' + f.y.toFixed(1) + ') scale(' +
      f.scale.toFixed(3) + ' ' + (f.scale * f.squash).toFixed(3) + ')');
    var body = el.querySelector('.home-doc-body');
    if (body) body.setAttribute('fill', COLORS[f.color]);
    var check = el.querySelector('.home-doc-check');
    if (check) check.style.opacity = f.color === 'green' ? '1' : '0';
    el.style.opacity = phase >= 0.90 ? '0' : '1';
    return f;
  }

  function paintPress(phases) {
    // Plate drops while any document is under it (phase .50-.64).
    var drop = 0;
    phases.forEach(function (p) {
      var d = 0;
      if (p > 0.50 && p < 0.56) d = (p - 0.50) / 0.06;
      else if (p >= 0.56 && p < 0.60) d = 1;
      else if (p >= 0.60 && p < 0.66) d = 1 - (p - 0.60) / 0.06;
      if (d > drop) drop = d;
    });
    var y = -52 + 52 * drop;
    if (pressPlate) pressPlate.setAttribute('transform', 'translate(0 ' + y.toFixed(1) + ')');
    if (pressRod) pressRod.setAttribute('height', String(58 + 52 * drop));
    return drop;
  }

  function paintScan(phases) {
    if (!scanLine) return;
    var on = phases.some(function (p) { return p > 0.22 && p < 0.32; });
    scanLine.style.opacity = on ? '0.95' : '0.35';
  }

  if (docs.length && art) {
    if (reducedMotion) {
      // Static scene: one document at each stage, press raised.
      paintDoc(docs[0], 0.15);
      if (docs[1]) paintDoc(docs[1], 0.45);
      if (docs[2]) paintDoc(docs[2], 0.79);
      paintPress([]);
      paintScan([]);
    } else {
      var visible = true;
      if (window.IntersectionObserver) {
        new IntersectionObserver(function (entries) {
          visible = entries[0].isIntersecting;
        }).observe(art);
      }
      var start = null;
      var raf = function (now) {
        requestAnimationFrame(raf);
        if (!visible || document.hidden || !isHome()) { start = null; return; }
        if (start === null) start = now;
        var elapsed = now - start;
        var phases = docs.map(function (el, i) {
          var phase = ((elapsed + i * (CYCLE_MS * 0.301)) % CYCLE_MS) / CYCLE_MS;
          paintDoc(el, phase);
          return phase;
        });
        paintPress(phases);
        paintScan(phases);
      };
      requestAnimationFrame(raf);
    }
  }

  /* ── Deck-review step lights ────────────────────────────────
     Each number turns red, then yellow, then green at 0.5s
     intervals; as soon as it turns green the next number starts. */
  var steps = Array.prototype.slice.call(document.querySelectorAll('[data-home-step]'));
  if (steps.length) {
    if (reducedMotion) {
      steps.forEach(function (li) { li.classList.add('is-lit'); });
    } else {
      var tick = 0;
      setInterval(function () {
        if (document.hidden || !isHome()) return;
        var stepIndex = Math.floor(tick / 3) % steps.length;
        var stage = tick % 3; // 0 red, 1 yellow, 2 green
        steps.forEach(function (li, i) {
          li.classList.remove('is-red', 'is-yellow', 'is-green', 'is-lit');
          if (i < stepIndex || (i === stepIndex && stage === 2)) {
            li.classList.add('is-green', 'is-lit');
          } else if (i === stepIndex) {
            li.classList.add(stage === 0 ? 'is-red' : 'is-yellow');
          }
        });
        tick++;
        if (tick >= steps.length * 3 + 2) tick = 0; // brief all-green hold
      }, 500);
    }
  }
})();
