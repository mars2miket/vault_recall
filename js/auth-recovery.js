// Vault Recall — invite / password-recovery landing + forgot password.
//
// The Supabase client runs with detectSessionInUrl: false, so invite and
// recovery links (which arrive with tokens in the URL hash) are handled
// here explicitly: establish the session from the hash, show a
// set-password form, save the password, then clear the hash so tokens
// never linger in the address bar or history.
(function () {
  'use strict';

  function client() { return window.supabaseClient || null; }

  function parseHash(rawHash) {
    var raw = String(rawHash || '').replace(/^#/, '');
    var out = {};
    raw.split('&').forEach(function (pair) {
      if (!pair) return;
      var i = pair.indexOf('=');
      var k = i === -1 ? pair : pair.slice(0, i);
      var v = i === -1 ? '' : pair.slice(i + 1);
      try { out[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' ')); }
      catch (e) { out[k] = v; }
    });
    return out;
  }

  function clearHash() {
    try {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch (e) { window.location.hash = ''; }
  }

  function showSetPassword(onSave) {
    var old = document.getElementById('set-password-modal');
    if (old) old.remove();
    var overlay = document.createElement('div');
    overlay.id = 'set-password-modal';
    overlay.className = 'modal-overlay visible';
    overlay.style.zIndex = '10000';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    var card = document.createElement('div');
    card.className = 'modal-card';
    var title = document.createElement('h3');
    title.className = 'modal-title';
    title.textContent = 'Set your password';
    var desc = document.createElement('p');
    desc.className = 'cloud-login-desc';
    desc.textContent = 'Choose a password for your Vault Recall reviewer account.';
    var label = document.createElement('label');
    label.className = 'ctrl-label';
    label.textContent = 'New password';
    var field = document.createElement('div');
    field.className = 'password-field';
    var input = document.createElement('input');
    input.id = 'set-password-input';
    input.type = 'password';
    input.className = 'ctrl-input';
    input.autocomplete = 'new-password';
    input.placeholder = 'At least 8 characters';
    label.htmlFor = 'set-password-input';
    var eye = document.createElement('button');
    eye.type = 'button';
    eye.id = 'set-password-eye';
    eye.className = 'password-eye-btn';
    eye.setAttribute('aria-label', 'Show password');
    eye.setAttribute('aria-pressed', 'false');
    var svgNs = 'http://www.w3.org/2000/svg';
    function makeEyeIcon(className, pathData, extra) {
      var svg = document.createElementNS(svgNs, 'svg');
      svg.setAttribute('class', className);
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', '18');
      svg.setAttribute('height', '18');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      var path = document.createElementNS(svgNs, 'path');
      path.setAttribute('d', pathData);
      svg.appendChild(path);
      if (extra) svg.appendChild(extra);
      return svg;
    }
    var eyeCircle = document.createElementNS(svgNs, 'circle');
    eyeCircle.setAttribute('cx', '12');
    eyeCircle.setAttribute('cy', '12');
    eyeCircle.setAttribute('r', '3');
    var eyeLine = document.createElementNS(svgNs, 'line');
    eyeLine.setAttribute('x1', '1');
    eyeLine.setAttribute('y1', '1');
    eyeLine.setAttribute('x2', '23');
    eyeLine.setAttribute('y2', '23');
    eye.append(
      makeEyeIcon('icon-eye', 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z', eyeCircle),
      makeEyeIcon('icon-eye-off', 'M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19M14.12 14.12A3 3 0 1 1 9.88 9.88', eyeLine)
    );
    eye.addEventListener('click', function () {
      var visible = input.type === 'password';
      input.type = visible ? 'text' : 'password';
      eye.setAttribute('aria-pressed', String(visible));
      eye.setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
      input.focus();
    });
    field.append(input, eye);
    var error = document.createElement('p');
    error.className = 'cloud-login-error';
    error.setAttribute('role', 'alert');
    var actions = document.createElement('div');
    actions.className = 'modal-actions';
    var save = document.createElement('button');
    save.type = 'button';
    save.className = 'modal-btn confirm';
    save.textContent = 'Save password';
    save.addEventListener('click', async function () {
      var password = input.value || '';
      if (password.length < 8) {
        error.textContent = 'Password must be at least 8 characters.';
        return;
      }
      input.type = 'password';
      eye.setAttribute('aria-pressed', 'false');
      save.disabled = true;
      try {
        await onSave(password);
        overlay.remove();
        if (typeof window.openDeckReview === 'function') window.openDeckReview('assigned');
        if (typeof window.refreshPendingReviewBadge === 'function') window.refreshPendingReviewBadge();
      } catch (e) {
        error.textContent = (e && e.message) || 'Could not save the password. The link may have expired; ask for a new invite.';
        save.disabled = false;
      }
    });
    actions.appendChild(save);
    card.append(title, desc, label, field, error, actions);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    input.focus();
  }

  async function handleAuthLink() {
    var params = parseHash(window.location.hash);
    if (params.error_description || params.error) {
      clearHash();
      window.alert('That sign-in link is invalid or expired. Ask for a new invite, or use Forgot password on the sign-in screen.');
      return;
    }
    if (!params.access_token || (params.type !== 'invite' && params.type !== 'recovery')) return;
    var c = client();
    if (!c) return;
    var res = await c.auth.setSession({
      access_token: params.access_token,
      refresh_token: params.refresh_token || '',
    });
    clearHash();
    if (res.error) {
      window.alert('That sign-in link is invalid or expired. Ask for a new invite, or use Forgot password on the sign-in screen.');
      return;
    }
    showSetPassword(async function (password) {
      var upd = await c.auth.updateUser({ password: password });
      if (upd.error) throw upd.error;
    });
  }

  function addForgotPassword() {
    var form = document.getElementById('cloud-login-form');
    if (!form || document.getElementById('cloud-forgot-password')) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'cloud-forgot-password';
    btn.className = 'modal-btn';
    btn.textContent = 'Forgot password?';
    btn.addEventListener('click', async function () {
      var emailEl = document.getElementById('cloud-email');
      var errorEl = document.getElementById('cloud-login-error');
      var email = emailEl ? String(emailEl.value || '').trim() : '';
      if (!email) {
        if (errorEl) errorEl.textContent = 'Enter your email above, then tap Forgot password.';
        if (emailEl) emailEl.focus();
        return;
      }
      var c = client();
      if (!c) return;
      btn.disabled = true;
      try {
        var res = await c.auth.resetPasswordForEmail(email, {
          redirectTo: window.location.origin + window.location.pathname,
        });
        if (res.error) throw res.error;
        if (errorEl) errorEl.textContent = 'If that email has an account, a password reset link is on its way.';
      } catch (e) {
        if (errorEl) errorEl.textContent = (e && e.message) || 'Could not send the reset email.';
      }
      btn.disabled = false;
    });
    var actions = form.querySelector('.modal-actions');
    if (actions) actions.insertBefore(btn, actions.firstChild);
    else form.appendChild(btn);
  }

  function init() { addForgotPassword(); handleAuthLink(); }

  // Allows Node unit tests without changing browser behavior.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { parseHash: parseHash };
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }
})();
