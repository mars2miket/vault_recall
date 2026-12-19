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
  try { if (localStorage.getItem('vault-recall:supabase-auth')) root.classList.add('cloud-loading'); } catch (e) {}
  document.body && document.body.setAttribute('data-view-mode', view);
})();
