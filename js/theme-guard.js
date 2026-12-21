// Synchronously pull saved config to prevent theme/view flash.
(function () {
  var PREFIX = 'vault-recall:';
  function get(key, fallback) {
    try {
      var raw = localStorage.getItem(PREFIX + key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (e) { return fallback; }
  }
  var theme = get('theme', 'light');
  if (['dark', 'light'].indexOf(theme) === -1) theme = 'light';
  var view = get('viewMode', 'lists');
  var lang = get('lang', 'en');

  var root = document.documentElement;
  root.setAttribute('data-theme', theme);
  root.setAttribute('data-view-mode', view);
  root.setAttribute('data-lang', lang);
  root.setAttribute('lang', lang);
  try {
    if (localStorage.getItem('vault-recall:supabase-auth')) {
      root.classList.add('cloud-loading');
      // Refresh/deep link into Review: cover the homepage before first
      // paint so it does not flash while sign-in hydration restores the
      // sheet. Guests/signed-out (no saved session) are never covered;
      // main.js removes the class when the sheet opens or restore ends.
      if (/^#\/review(-queue|\/(mine|assigned|admin|queue|invites|detail\/[^/]+\/(mine|assigned|main)))?$/.test(window.location.hash || '')) {
        root.classList.add('review-restore-pending');
      }
    }
  } catch (e) {}
  document.body && document.body.setAttribute('data-view-mode', view);
})();
