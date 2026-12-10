// Vault Recall — Privacy Policy Consent Gate (Step 2)
// Checks Supabase for a current-version consent row before cloud sync / AI.
// Guests are exempt (local-only, no cloud data, no AI).
// Fail-closed: if the check cannot complete, cloud features stay blocked.

(function () {
  const POLICY_VERSION = '2026-12';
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
      clone.removeAttribute('id');
      policyBox.replaceChildren(...clone.childNodes);
    }
    const agreeBtn = document.getElementById('privacy-consent-agree');
    const laterBtn = document.getElementById('privacy-consent-later');
    const cleanup = () => {
      agreeBtn?.removeEventListener('click', onAgreeClick);
      laterBtn?.removeEventListener('click', onLaterClick);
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
    agreeBtn?.addEventListener('click', onAgreeClick);
    laterBtn?.addEventListener('click', onLaterClick);

  }

  // Returns true when cloud sync / AI may proceed for this user.
  // supabase: the app's Supabase client. user: signed-in user or null (guest).
  async function ensurePrivacyConsent(supabase, user) {
    if (!user) return true; // guest: local-only, exempt
    pendingUserId = user.id;
    if (cachedUserId === user.id && cachedOk) return true;
    try {
      const row = await fetchConsentRow(supabase, user.id);
      if (row && row.policy_version === POLICY_VERSION) {
        cachedUserId = user.id;
        cachedOk = true;
        return true;
      }
      // Missing or stale consent: prompt unless snoozed this session.
      if (isSnoozed(user.id)) return false;
      showConsentModal(async () => {
        clearSnooze();
        await recordConsent(supabase, user.id);
        cachedUserId = user.id;
        cachedOk = true;
        window.dispatchEvent(new CustomEvent('privacy-consent-granted'));
      });
      return false;
    } catch (err) {
      console.error('Consent check failed; cloud features blocked:', err);
      return false; // fail-closed
    }
  }



window.ensurePrivacyConsent = ensurePrivacyConsent;
  window.PRIVACY_POLICY_VERSION = POLICY_VERSION;
})();
