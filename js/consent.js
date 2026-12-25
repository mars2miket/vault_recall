// Vault Recall — Privacy Policy Consent Gate (Step 2)
// Checks Supabase for a current-version consent row before cloud sync / AI.
// Guests are exempt (local-only, no cloud data, no AI).
// Fail-closed: if the check cannot complete, cloud features stay blocked.

(function () {
  const POLICY_VERSION = '2026-12.5';
  const SNOOZE_KEY = 'vault-recall:consent-snooze';
  const isSnoozed = (userId) => {
    try { return sessionStorage.getItem(SNOOZE_KEY) === userId; } catch (e) { return false; }
  };
  const setSnooze = (userId) => {
    try { sessionStorage.setItem(SNOOZE_KEY, userId); } catch (e) {}
  };
  const clearSnooze = () => {
    try { sessionStorage.removeItem(SNOOZE_KEY); } catch (e) {}
  };
  let cachedUserId = null;
  let pendingUserId = null;
  let cachedOk = false;
  let pendingClient = null;
  let pendingUser = null;

  // Sync pill + privacy-page agree CTA: visible while consent is pending.
  function setConsentPendingUI(pending) {
    document.getElementById('sync-pill')?.classList.toggle('show', pending);
    document.getElementById('privacy-consent-cta')?.classList.toggle('show', pending);
    var acceptBtn = document.getElementById('deck-review-accept-privacy');
    if (acceptBtn) acceptBtn.hidden = !pending;
  }

  async function agreeAndSync() {
    const supabase = window.supabaseClient || pendingClient;
    if (!supabase) throw new Error('Supabase client unavailable');
    const { data, error } = await supabase.auth.getUser();
    if (error) throw error;
    const user = data && data.user;
    if (!user) throw new Error('Sign in before accepting Privacy Policy');
    pendingClient = supabase; pendingUser = user; pendingUserId = user.id;
    clearSnooze();
    await recordConsent(supabase, user.id);
    cachedUserId = user.id;
    cachedOk = true;
    setConsentPendingUI(false);
    window.dispatchEvent(new CustomEvent('privacy-consent-granted'));
  }

  function wireConsentUI() {
    document.getElementById('sync-pill')?.addEventListener('click', () => {
      if (!pendingUser) return;
      clearSnooze();
      showConsentModal(agreeAndSync);
    });
    document.getElementById('privacy-page-agree')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try { await agreeAndSync(); }
      catch (err) { console.error('Consent could not be recorded:', err); btn.disabled = false; }
    });
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wireConsentUI);
  } else {
    wireConsentUI();
  }

  async function fetchConsentRow(supabase, userId) {
    const { data, error } = await supabase
      .from('user_consents')
      .select('policy_version, privacy_accepted_at')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw error;
    return data;
  }

  async function recordConsent(supabase, userId) {
    const { error } = await supabase
      .from('user_consents')
      .upsert(
        {
          user_id: userId,
          policy_version: POLICY_VERSION,
          privacy_accepted_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      );
    if (error) throw error;
  }

  function showConsentModal(onAgree) {
    const modal = document.getElementById('privacy-consent-modal');
    if (!modal) return;
    modal.classList.add('visible');
    modal.setAttribute('aria-hidden', 'false');
    const policyBox = document.getElementById('privacy-consent-policy');
    const policySource = document.getElementById('privacy-workspace');
    if (policyBox && policySource && !policyBox.dataset.filled) {
      policyBox.dataset.filled = '1';
      const clone = policySource.cloneNode(true);
      clone.querySelector('#privacy-back-btn')?.remove();
      clone.querySelector('#privacy-consent-cta')?.remove();
      clone.removeAttribute('id');
      policyBox.replaceChildren(...clone.childNodes);
    }
    const agreeBtn = document.getElementById('privacy-consent-agree');
    const laterBtn = document.getElementById('privacy-consent-later');
    const cleanup = () => {
      agreeBtn?.removeEventListener('click', onAgreeClick);
      laterBtn?.removeEventListener('click', onLaterClick);
      delete modal.dataset.wired; // allow re-wiring if the modal reopens
    };
    const onAgreeClick = async () => {
      agreeBtn.disabled = true;
      try {
        await onAgree();
        modal.classList.remove('visible');
        modal.setAttribute('aria-hidden', 'true');
      } catch (err) {
        console.error('Consent could not be recorded:', err);
        agreeBtn.disabled = false;
      } finally {
        cleanup();
      }
    };
    const onLaterClick = () => {
      if (pendingUserId) setSnooze(pendingUserId);
      modal.classList.remove('visible');
      modal.setAttribute('aria-hidden', 'true');
      cleanup();
    };
    // Wire once: ensurePrivacyConsent can run more than once (init + auth
    // event), and stacked listeners would fire duplicate consent writes.
    if (!modal.dataset.wired) {
      modal.dataset.wired = '1';
      agreeBtn?.addEventListener('click', onAgreeClick);
      laterBtn?.addEventListener('click', onLaterClick);
    }

  }

  // Returns true when cloud sync / AI may proceed for this user.
  // supabase: the app's Supabase client. user: signed-in user or null (guest).
  async function ensurePrivacyConsent(supabase, user) {
    if (!user) { setConsentPendingUI(false); return true; } // guest: local-only, exempt
    pendingUserId = user.id;
    pendingClient = supabase;
    pendingUser = user;
    if (cachedUserId === user.id && cachedOk) { setConsentPendingUI(false); return true; }
    try {
      const row = await fetchConsentRow(supabase, user.id);
      if (row && row.policy_version === POLICY_VERSION) {
        cachedUserId = user.id;
        cachedOk = true;
        setConsentPendingUI(false);
        return true;
      }
      // Missing or stale consent: show pill/CTA; prompt unless snoozed.
      setConsentPendingUI(true);
      if (isSnoozed(user.id)) return false;
      showConsentModal(agreeAndSync);
      return false;
    } catch (err) {
      console.error('Consent check failed; cloud features blocked:', err);
      setConsentPendingUI(true);
      return false; // fail-closed
    }
  }



window.ensurePrivacyConsent = ensurePrivacyConsent;
  window.openPrivacyConsent = async function(){ var supabase=window.supabaseClient||pendingClient; var user=null; if(supabase){var res=await supabase.auth.getUser(); user=res.data&&res.data.user;} if(supabase&&user){pendingClient=supabase;pendingUser=user;pendingUserId=user.id;showConsentModal(agreeAndSync);} };
  document.addEventListener('click',function(e){if(e.target&&e.target.id==='deck-review-accept-privacy')window.openPrivacyConsent();});
  window.PRIVACY_POLICY_VERSION = POLICY_VERSION;
})();
