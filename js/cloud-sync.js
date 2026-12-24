/**
 * cloud-sync.js — classic script.
 * Hybrid storage router: keeps localStorage untouched for guests and syncs
 * lists, list_rows, notes, and test_results to Supabase when logged in.
 */
(function () {
  'use strict';

  var client = window.supabaseClient;
  var currentUser = null;
  var consentOk = false; // Privacy Consent Gate: cloud writes blocked until true

  async function gateConsent(user) {
    if (!user) return true;
    if (typeof window.ensurePrivacyConsent !== 'function') return true;
    consentOk = await window.ensurePrivacyConsent(client, user);
    return consentOk;
  }

  window.addEventListener('privacy-consent-granted', function () {
    consentOk = true;
    if (currentUser) hydrateFromCloud(currentUser);
  });
  var isHydrating = false;

  // ─── Reentrancy guard for hydrateFromCloud ──────────────────────────────
  // Coalesces overlapping calls (onAuthStateChange + getSession on boot, or
  // the post-migration recursion) into a single in-flight hydration.
  // If a hydration is already running for a user, new callers await it
  // rather than starting a second query suite.
  var hydrationPromise = null;
  var hydrationUserId = null;

  var listIds = {};
  var listTimers = {};
  var pendingLists = {};

  var noteIds = {};
  var noteTimers = {};
  var pendingNotes = {};

  var RESULTS_KEY = '__TEST_RESULTS__';
  var DEBOUNCE_MS = 900;
  var QUERY_TIMEOUT_MS = 10000;

  var cloudTestResults = [];
  var currentProfile = null;
  var currentProfileUserId = null;
  var NAME_PATTERN = /^[\p{L}][\p{L} .'-]{0,49}$/u;
  function profileNameValid() {
    return !!(currentUser && currentProfile && currentProfileUserId === currentUser.id &&
      NAME_PATTERN.test(String(currentProfile.first_name || '').trim()) &&
      NAME_PATTERN.test(String(currentProfile.last_name || '').trim()));
  }
  function canUseCloud() { return consentOk && profileNameValid(); }
  function clearProfileCache() { currentProfile = null; currentProfileUserId = null; }
  var bannerEl = null;

  var EN_FALLBACK = {
    cloudQuotaDecks: 'Deck limit reached (100 decks max). Delete a deck to add another.',
    cloudQuotaRows: 'This deck is over the row limit (1,000 rows max) and was not synced.',
    cloudQuotaNotes: 'Note limit reached (100 notes max). Delete a note to add another.',
    cloudQuotaCell: 'A cell is over the limit (2,000 characters max per cell) and was not synced.',
    cloudImportTitle: 'Import your local decks?',
    cloudImportBody: 'This account has no cloud decks yet. Import the decks and notes saved in this browser?',
    cloudImportBtn: 'Import',
    cloudMergeTitle: 'Decks and notes from before you signed in',
    cloudMergeBody: 'You made {decks} deck(s) and {notes} note(s) on this device before signing in. Add copies them into your account and overwrites nothing. Don\'t add leaves them only on this device.',
    cloudMergeBtn: 'Add',
    cloudMergeDontAddBtn: "Don't add",
    cloudMergePartial: 'Some guest items were not added because your account is at its deck or note limit. They stay saved in this browser.',
    cloudMergeImportedSuffix: ' (imported)'
  };
  function t(key) {
    var v = (window.__i18n__ && window.__i18n__.t) ? window.__i18n__.t(key) : null;
    return (v && v !== key) ? v : (EN_FALLBACK[key] || key);
  }

  // ─── Banner / Resilience UI ──────────────────────────────────────────────
  function showSyncBanner(msg, isError) {
    if (!bannerEl) {
      bannerEl = document.createElement('div');
      bannerEl.id = 'cloud-sync-banner';
      bannerEl.setAttribute('role', 'status');
      bannerEl.setAttribute('aria-live', 'polite');

      var textSpan = document.createElement('span');
      var closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', 'Dismiss');
      closeBtn.textContent = '\u00D7';
      closeBtn.addEventListener('click', hideSyncBanner);

      bannerEl.appendChild(textSpan);
      bannerEl.appendChild(closeBtn);
      document.body.appendChild(bannerEl);
    }

    bannerEl.classList.toggle('is-error', !!isError);
    var span = bannerEl.querySelector('span');
    if (span) {
      span.textContent = String(msg || '');
    }
    bannerEl.style.display = 'flex';
  }

  function hideSyncBanner() {
    if (bannerEl) bannerEl.style.display = 'none';
  }

  // ─── Timeout & Retry Wrapper ─────────────────────────────────────────────
  // NOTE: banner side-effects are handled by the *caller* on success/failure
  // of the outer call, not per-attempt, so a retry chain doesn't spuriously
  // hide an unrelated error banner when an inner attempt succeeds.
  function withTimeout(promiseFactory, retries) {
    retries = retries || 0;
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        reject(new Error('CLOUD_TIMEOUT'));
      }, QUERY_TIMEOUT_MS);

      Promise.resolve()
        .then(promiseFactory)
        .then(function (res) {
          clearTimeout(timer);
          if (res && res.error) {
            reject(res.error);
          } else {
            resolve(res);
          }
        })
        .catch(function (err) {
          clearTimeout(timer);
          if (retries > 0) {
            showSyncBanner(t('cloudSyncRetrying'), false);
            setTimeout(function () {
              withTimeout(promiseFactory, retries - 1).then(resolve).catch(reject);
            }, 2500);
          } else {
            reject(err);
          }
        });
    });
  }

  function handleQueryError(err, context) {
    console.error('[CloudSync]', context, err);
    var msg = (err && (err.message || err.code)) || '';
    if (String(msg).indexOf('JWT') !== -1 || (err && err.status === 401)) {
      showSyncBanner(t('cloudSyncExpired'), true);
      currentUser = null;
      updateStorageBadges();
      return;
    }
    // Server quota blocks (item 45) get a plain, specific message.
    var quotaKeys = [
      ['Deck limit reached', 'cloudQuotaDecks'],
      ['Row limit reached', 'cloudQuotaRows'],
      ['Note limit reached', 'cloudQuotaNotes'],
      ['Cell limit exceeded', 'cloudQuotaCell'],
      ['Note title limit exceeded', 'cloudSyncNoteTooLong'],
      ['Note content limit exceeded', 'cloudSyncNoteTooLong']
    ];
    for (var i = 0; i < quotaKeys.length; i++) {
      if (String(msg).indexOf(quotaKeys[i][0]) !== -1) {
        showSyncBanner(t(quotaKeys[i][1]), true);
        return;
      }
    }
    showSyncBanner(t('cloudSyncDelayed') + ' (' + context + ')', true);
  }

  // ─── Status Badge Helper ─────────────────────────────────────────────────
  function updateStorageBadges() {
    var isCloud = !!currentUser;
    document.querySelectorAll('[data-storage-badge]').forEach(function (el) {
      el.textContent = isCloud ? t('storageCloud') : t('storageLocal');
      el.classList.toggle('is-cloud', isCloud);
    });
    var signInBtn = document.getElementById('cloud-signin-open-btn');
    if (signInBtn) {
      signInBtn.style.display = isCloud ? 'none' : 'inline-flex';
    }
    var signOutBtn = document.getElementById('role-signout');
    if (signOutBtn && isCloud) {
      signOutBtn.style.display = 'block';
    }
    var accBtn = document.getElementById('account-toggle');
    if (accBtn) {
      accBtn.classList.toggle('signed-in', isCloud || !!window.storage.get('accountRole', null));
    }
    // Item 63: Settings profile row shows the signed-in first name.
    var nameEl = document.getElementById('account-first-name');
    if (nameEl) {
      var firstName = (isCloud && currentProfile && currentProfileUserId === currentUser.id)
        ? String(currentProfile.first_name || '').trim() : '';
      nameEl.textContent = firstName;
      nameEl.hidden = !firstName;
    }
  }

  // ─── Hydration from Supabase ─────────────────────────────────────────────
  // Public entry: dedupes concurrent calls for the same user and lets
  // callers await the in-flight hydration if one is already running.
  async function hydrateFromCloud(user) {
    if (!client || !user) return Promise.resolve();
    // Record the user before the consent check: if they agree while this
    // check is still in flight, the consent-granted listener needs
    // currentUser set to re-run hydration.
    if (currentUser && currentUser.id !== user.id) clearProfileCache();
    currentUser = user;
    if (!(await gateConsent(user))) {
      currentUser = user;
      updateStorageBadges();
      window.dispatchEvent(new Event('cloud-hydrated'));
      if (window.__endCloudLoading__) window.__endCloudLoading__();
      return Promise.resolve();
    }
    await loadProfile();
    if (!profileNameValid()) {
      // Name gate: signed-in cloud/review use waits for a valid first
      // and last name. Guest/local data stays untouched and usable.
      updateStorageBadges();
      window.dispatchEvent(new Event('cloud-hydrated'));
      if (window.__endCloudLoading__) window.__endCloudLoading__();
      return Promise.resolve();
    }
    if (hydrationPromise && hydrationUserId === user.id) {
      // Already hydrating this user — piggyback.
      return hydrationPromise;
    }
    hydrationUserId = user.id;
    hydrationPromise = _doHydrate(user).finally(function () {
      hydrationPromise = null;
      hydrationUserId = null;
    });
    return hydrationPromise;
  }

  async function _doHydrate(user) {
    currentUser = user;
    updateStorageBadges();
    showSyncBanner(t('cloudSyncSyncing'), false);
    isHydrating = true;

    try {
      var listsRes = await withTimeout(function () {
        return client.from('decks').select('id, name, updated_at, folder_id, is_favorite, archived_at').eq('user_id', user.id);
      }, 2);

      var rowsRes = await withTimeout(function () {
        return client.from('list_rows').select('id, list_id, a, b, row_order').eq('user_id', user.id).order('row_order', { ascending: true });
      }, 1);

      var notesRes = await withTimeout(function () {
        return client.from('notes').select('id, title, content, updated_at, folder_id, is_favorite, archived_at').eq('user_id', user.id);
      }, 1);

      var foldersRes = await client.from('folders').select('id,kind,name,parent_id').eq('user_id', user.id);
      var tagsRes = await client.from('tags').select('id,name').eq('user_id', user.id);
      var deckTagsRes = await client.from('deck_tags').select('deck_id,tag_id').eq('user_id', user.id);
      var noteTagsRes = await client.from('note_tags').select('note_id,tag_id').eq('user_id', user.id);

      var testsRes = await withTimeout(function () {
        return client.from('test_results').select('*').eq('user_id', user.id).order('taken_at', { ascending: false });
      }, 1);

      var remoteLists = listsRes.data || [];
      var remoteRows = rowsRes.data || [];
      var remoteNotes = notesRes.data || [];
      cloudTestResults = testsRes.data || [];

      // Guest data merge: decks/notes made in this browser before
      // sign-in must not vanish behind cloud data. Anything not
      // already in the account (same name AND same content) is
      // offered once per guest-data version; a name clash imports
      // as a copy, never overwriting the cloud item.
      var mergePlan = planGuestMerge(remoteLists, remoteRows, remoteNotes);
      if (mergePlan && (mergePlan.decks.length || mergePlan.notes.length)) {
        hideSyncBanner();
        var shouldMerge = await askMigrationPrompt(mergePlan);
        // Declining is a final answer for this unchanged guest data,
        // including any items over the import cap that were not in
        // the prompt count. Remember them per item so a hard refresh
        // cannot ask again; changed or new guest items still can.
        if (!shouldMerge) rememberGuestHandled(user.id, mergePlan.candidates || []);
        rememberGuestMerge(user.id, mergePlan.fingerprint,
          !shouldMerge || !mergePlan.skipped);
        if (shouldMerge) {
          var skipped = await migrateLocalToCloud(mergePlan);
          if (skipped > 0) showSyncBanner(t('cloudMergePartial'), true);
          // Re-run hydration inline (awaiting the new promise). The guard
          // above would otherwise coalesce with the call we're still inside.
          hydrationPromise = null;
          hydrationUserId = null;
          return hydrateFromCloud(user);
        }
      }

      var rowsByListId = {};
      remoteRows.forEach(function (r) {
        if (!rowsByListId[r.list_id]) rowsByListId[r.list_id] = [];
        rowsByListId[r.list_id].push((r.a || '') + '\t' + (r.b || ''));
      });

      listIds = {};
      var hydratedLists = {};
      var defaultListLabel = (typeof window.getDisplayName === 'function')
        ? window.getDisplayName('__DEFAULT_LIST__', 'lists')
        : '__DEFAULT_LIST__';
      var missedListLabel = (typeof window.getDisplayName === 'function')
        ? window.getDisplayName('__MISSED_QUESTIONS__', 'lists')
        : '__MISSED_QUESTIONS__';
      remoteLists.forEach(function (l) {
        var internalName = l.name;
        if (l.name === defaultListLabel) internalName = '__DEFAULT_LIST__';
        else if (l.name === missedListLabel) internalName = '__MISSED_QUESTIONS__';
        listIds[internalName] = l.id;
        hydratedLists[internalName] = (rowsByListId[l.id] || []).join('\n');
      });

      if (Object.keys(hydratedLists).length === 0) {
        hydratedLists['__DEFAULT_LIST__'] = '';
      }

      noteIds = {};
      var hydratedNotes = {};
      remoteNotes.forEach(function (n) {
        if (n.title === RESULTS_KEY) return;
        noteIds[n.title] = n.id;
        hydratedNotes[n.title] = n.content || '';
      });

      if (Object.keys(hydratedNotes).length === 0) {
        hydratedNotes['__DEFAULT_NOTE__'] = 'Click Play to hear your notes read aloud.';
      }

      // Rebuild the Test Results note from cloud rows (oldest first)
      if (cloudTestResults.length > 0) {
        var tr = function (k) { return (window.__i18n__ && window.__i18n__.t) ? window.__i18n__.t(k) : k; };
        var modeKey = { choice: 'examMultiChoice', tf: 'examTF' };
        hydratedNotes[RESULTS_KEY] = cloudTestResults.slice().reverse().map(function (r) {
          var modes = String(r.test_mode || 'choice').split(',').map(function (m) {
            return tr(modeKey[m] || 'examFillBlank');
          }).join(', ');
          var body = tr('resultDate') + ': ' + new Date(r.taken_at).toLocaleString() + '\n'
                   + tr('resultTitle') + ': ' + (r.test_title || '') + '\n'
                   + tr('resultMode') + ': ' + modes + '\n'
                   + tr('resultScore') + ': ' + r.correct_count + ' ' + tr('examScoreOutOf') + ' '
                   + r.total_questions + ' ' + tr('examTallyCorrect') + ' (' + r.score_pct + '%)\n';
          var missedItems = r.missed_items || [];
          if (missedItems.length) {
            body += tr('resultIncorrect') + ':\n';
            missedItems.forEach(function (m) { body += '\t' + m.prompt + ' → ' + m.answer + '\n'; });
          }
          return body + '---\n';
        }).join('\n');
      }

      var currentSt = window.getState();
      var savedList = window.__bootActiveList || window.storage.get('activeList', null);
      var savedNote = window.__bootActiveNote || window.storage.get('activeNote', null);
      window.__bootActiveList = null;
      window.__bootActiveNote = null;
      var nextActiveList = (savedList && savedList in hydratedLists)
        ? savedList
        : (currentSt.activeList && currentSt.activeList in hydratedLists)
          ? currentSt.activeList
          : Object.keys(hydratedLists)[0];
      var nextActiveNote = (savedNote && savedNote in hydratedNotes)
        ? savedNote
        : (currentSt.activeNote && currentSt.activeNote in hydratedNotes)
          ? currentSt.activeNote
          : Object.keys(hydratedNotes)[0];

      window.setState({
        lists: hydratedLists,
        activeList: nextActiveList,
        rows: window.parseList ? window.parseList(hydratedLists[nextActiveList]) : [{ a: '', b: '' }],
        notes: hydratedNotes,
        activeNote: nextActiveNote
      });

      window.storage.set('activeList', nextActiveList);
      window.storage.set('activeNote', nextActiveNote);

      if (typeof window.__gridRerender__ === 'function') window.__gridRerender__();
      if (typeof window.updateCharCount === 'function') window.updateCharCount();
      if (typeof window.syncStartTestButton === 'function') window.syncStartTestButton();
      if (typeof window.refreshListDropdown === 'function') window.refreshListDropdown();
      if (typeof window.refreshNoteDropdown === 'function') window.refreshNoteDropdown();
      if (window.libraryOrg) {
        var tagNames = {}; (tagsRes.data || []).forEach(function (t) { tagNames[t.id] = t.name; });
        var org = { folders: foldersRes.data || [], tags: tagsRes.data || [], decks: {}, notes: {} };
        remoteLists.forEach(function (d) { org.decks[d.name] = { folder_id: d.folder_id || null, is_favorite: !!d.is_favorite, archived_at: d.archived_at || null, tags: [] }; });
        remoteNotes.forEach(function (n) { org.notes[n.title] = { folder_id: n.folder_id || null, is_favorite: !!n.is_favorite, archived_at: n.archived_at || null, tags: [] }; });
        (deckTagsRes.data || []).forEach(function (x) { var d = remoteLists.find(function (v) { return v.id === x.deck_id; }); if (d && org.decks[d.name]) org.decks[d.name].tags.push(tagNames[x.tag_id]); });
        (noteTagsRes.data || []).forEach(function (x) { var n = remoteNotes.find(function (v) { return v.id === x.note_id; }); if (n && org.notes[n.title]) org.notes[n.title].tags.push(tagNames[x.tag_id]); });
        window.libraryOrg.save(org);
      }
      await loadProfile();
      window.dispatchEvent(new Event('cloud-hydrated'));
      hideSyncBanner();
    } catch (err) {
      handleQueryError(err, 'initial sync');
    } finally {
      isHydrating = false;
      if (window.__endCloudLoading__) window.__endCloudLoading__();
    }
  }

  // ─── Guest data merge ───────────────────────────────────────────────
  // Local (guest) lists/notes stay in localStorage while signed in:
  // cloud-owned keys are not written back (see main.js), so the
  // guest snapshot is still here at sign-in. Plan what is missing
  // from the account; identical name+content is already merged.
  var mergePromptedKey = null;
  function normalizeGuestContent(value) {
    return String(value || '').split('\n')
      .map(function (line) { return line.replace(/[ \t]+$/, ''); })
      .filter(function (line) { return line.trim(); }).join('\n');
  }
  function guestFingerprint(entries) {
    // Order and blank-row/trailing-space differences are not new
    // guest data. The old raw, insertion-ordered fingerprint could
    // change across a hard refresh and re-ask the same question.
    var text = entries.map(function (e) {
      return e.kind + '\u0000' + e.name + '\u0000' + normalizeGuestContent(e.content);
    }).sort().join('\u0001');
    var hash = 5381;
    for (var i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
    return entries.length + ':' + hash.toString(36);
  }
  function guestMergeSeen(userId, fingerprint) {
    if (mergePromptedKey === userId + '|' + fingerprint) return true;
    try {
      return window.localStorage.getItem('vault-recall:guestMergeSeen:' + userId) === fingerprint;
    } catch (e) { return false; }
  }
  function guestItemKey(entry) {
    return guestFingerprint([{ kind: entry.kind, name: entry.sourceName || entry.name, content: entry.content }]);
  }
  function guestHandledKeys(userId) {
    try { return JSON.parse(window.localStorage.getItem('vault-recall:guestHandled:' + userId) || '[]') || []; }
    catch (e) { return []; }
  }
  function rememberGuestHandled(userId, entries) {
    var keys = guestHandledKeys(userId);
    entries.forEach(function (e) { var k = guestItemKey(e); if (keys.indexOf(k) === -1) keys.push(k); });
    try { window.localStorage.setItem('vault-recall:guestHandled:' + userId, JSON.stringify(keys.slice(-500))); } catch (e) {}
  }
  function removeGuestCopies(entries) {
    if (!entries.length) return;
    var lists = Object.assign({}, window.storage.get('lists', {}));
    var notes = Object.assign({}, window.storage.get('notes', {}));
    entries.forEach(function (e) {
      if (e.kind === 'deck') delete lists[e.sourceKey || e.sourceName || e.name];
      else delete notes[e.sourceKey || e.sourceName || e.name];
    });
    if (!Object.keys(lists).length) lists['__DEFAULT_LIST__'] = '';
    if (!Object.keys(notes).length) notes['__DEFAULT_NOTE__'] = 'Click Play to hear your notes read aloud.';
    window.storage.set('lists', lists);
    window.storage.set('notes', notes);
    if (!(window.storage.get('activeList', null) in lists)) window.storage.set('activeList', Object.keys(lists)[0]);
    if (!(window.storage.get('activeNote', null) in notes)) window.storage.set('activeNote', Object.keys(notes)[0]);
  }
  function rememberGuestMerge(userId, fingerprint, persist) {
    // Set before importing too: a failed/partial import must not
    // re-prompt (and re-copy) on the re-hydration that follows.
    // Guest data stays in this browser either way; editing it as a
    // guest changes the fingerprint and offers the merge again.
    mergePromptedKey = userId + '|' + fingerprint;
    if (persist === false) return;
    try {
      window.localStorage.setItem('vault-recall:guestMergeSeen:' + userId, fingerprint);
    } catch (e) { /* in-session guard above still applies */ }
  }
  function displayGuestName(name, kind) {
    return (typeof window.getDisplayName === 'function')
      ? window.getDisplayName(name, kind) : name;
  }
  function planGuestMerge(remoteLists, remoteRows, remoteNotes) {
    var localLists = Object.assign({}, window.storage.get('lists', {}));
    var localNotes = window.storage.get('notes', {});
    var rowsByListId = {};
    (remoteRows || []).forEach(function (r) {
      if (!rowsByListId[r.list_id]) rowsByListId[r.list_id] = [];
      rowsByListId[r.list_id].push((r.a || '') + '\t' + (r.b || ''));
    });
    var cloudDecks = {}, cloudNotes = {};
    (remoteLists || []).forEach(function (l) {
      cloudDecks[l.name] = (rowsByListId[l.id] || []).join('\n');
    });
    (remoteNotes || []).forEach(function (n) { cloudNotes[n.title] = n.content || ''; });
    // Unsaved active-deck grid edits are guest work too, but after
    // a signed-in hard refresh the grid holds the cloud deck. Only
    // use it when it differs from the cloud copy; otherwise it
    // would replace the guest snapshot and change the fingerprint.
    var st = (typeof window.getState === 'function') ? window.getState() : {};
    if (st.activeList && st.activeList in localLists &&
        typeof window.serializeGrid === 'function') {
      try {
        var gridText = window.serializeGrid();
        var cloudText = cloudDecks[st.activeList];
        if (cloudText == null ||
            normalizeGuestContent(gridText) !== normalizeGuestContent(cloudText)) {
          localLists[st.activeList] = gridText;
        }
      } catch (e) { /* saved copy */ }
    }

    var suffix = t('cloudMergeImportedSuffix');
    if (suffix === 'cloudMergeImportedSuffix') suffix = ' (imported)';
    function uniqueName(base, taken) {
      var lower = {};
      Object.keys(taken).forEach(function (k) { lower[k.trim().toLowerCase()] = 1; });
      if (!lower[base.trim().toLowerCase()]) return base;
      var candidate = base + suffix, n = 2;
      while (lower[candidate.trim().toLowerCase()]) {
        candidate = base + suffix + ' ' + n; n++;
      }
      return candidate;
    }
    function collect(local, cloud, kind, skip) {
      var taken = Object.assign({}, cloud), out = [], handled = guestHandledKeys(currentUser.id);
      Object.keys(local || {}).forEach(function (key) {
        var content = String(local[key] || '');
        if (!content.trim() || skip[key]) return;
        var name = displayGuestName(key, kind === 'deck' ? 'lists' : 'notes');
        // Trailing blank rows/newlines are not a difference, and an
        // earlier "(imported)" copy with this content means merged.
        var norm = normalizeGuestContent;
        // Identical already in account under its own name or any
        // earlier imported copy (including numbered copies from a
        // previous Add) means merged: never copy it again.
        var target0 = norm(content);
        var already = Object.keys(cloud).some(function (cloudName) {
          var cn = cloudName.trim().toLowerCase();
          var bn = name.trim().toLowerCase();
          var sn = suffix.trim().toLowerCase();
          var isCopy = cn === bn || cn === bn + ' ' + sn ||
            new RegExp('^' + bn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') +
              ' ' + sn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' \\d+$').test(cn);
          return isCopy && norm(cloud[cloudName]) === target0;
        });
        var entry0 = { kind: kind, sourceKey: key, sourceName: name, content: content };
        if (already || handled.indexOf(guestItemKey(entry0)) !== -1) {
          // Already in account (or added in an earlier Add): remove
          // the guest copy so deleting the cloud item later cannot
          // resurrect it as a fresh guest offer.
          removeGuestCopies([entry0]);
          rememberGuestHandled(currentUser.id, [entry0]);
          return;
        }
        var target = uniqueName(name, taken);
        taken[target] = content;
        out.push({ kind: kind, name: target, sourceKey: key, sourceName: name, content: content });
      });
      return out;
    }
    var decks = collect(localLists, cloudDecks, 'deck',
      { '__MISSED_QUESTIONS__': 1 });
    var notes = collect(localNotes, cloudNotes, 'note',
      { '__TEST_RESULTS__': 1 });
    // The untouched default note is placeholder text, not guest work.
    notes = notes.filter(function (n) {
      return !((n.sourceName || n.name) === displayGuestName('__DEFAULT_NOTE__', 'notes') &&
        n.content.trim() === 'Click Play to hear your notes read aloud.');
    });
    if (!decks.length && !notes.length) return null;
    // Fingerprint the guest source, not import targets, so Add and
    // decline both record the same unchanged guest data.
    var fingerprint = guestFingerprint(decks.concat(notes).map(function (e) {
      return { kind: e.kind, name: e.sourceName || e.name, content: e.content };
    }));
    if (guestMergeSeen(currentUser.id, fingerprint)) return null;
    // Respect the per-account caps (100 decks / 100 notes): import
    // what fits, report the rest instead of failing silently.
    var deckSlots = Math.max(0, 100 - Object.keys(cloudDecks).length);
    var noteSlots = Math.max(0, 100 - Object.keys(cloudNotes).length);
    return {
      candidates: decks.concat(notes),
      decks: decks.slice(0, deckSlots),
      notes: notes.slice(0, noteSlots),
      skipped: Math.max(0, decks.length - deckSlots) +
        Math.max(0, notes.length - noteSlots),
      fingerprint: fingerprint
    };
  }

  async function askMigrationPrompt(plan) {
    // Prompt only after sign-in, never to a guest.
    if (!currentUser) return false;
    // Never cover the invite/reset set-password modal; queue behind it.
    while (document.getElementById('set-password-modal')) {
      await new Promise(function (r) { setTimeout(r, 250); });
      if (!currentUser) return false;
    }
    var body = t('cloudMergeBody')
      .replace('{decks}', String(plan.decks.length))
      .replace('{notes}', String(plan.notes.length));
    return new Promise(function (resolve) {
      if (typeof window.showConfirm === 'function') {
        var settled = false;
        var cancelBtn = document.getElementById('confirm-modal-cancel');
        var oldCancelText = cancelBtn ? cancelBtn.textContent : '';
        var modal = document.getElementById('confirm-modal');
        if (modal) modal.classList.add('guest-add-prompt');
        function done(v) {
          if (settled) return; settled = true;
          if (cancelBtn) cancelBtn.textContent = oldCancelText;
          if (modal) modal.classList.remove('guest-add-prompt');
          resolve(v);
        }
        if (cancelBtn) {
          cancelBtn.addEventListener('click', function onCancel() {
            cancelBtn.removeEventListener('click', onCancel);
            done(false);
          });
        }
        window.showConfirm(
          t('cloudMergeTitle'), body, t('cloudMergeBtn'),
          function () { done(true); }
        );
        if (cancelBtn) cancelBtn.textContent = t('cloudMergeDontAddBtn');
      } else {
        resolve(window.confirm(body));
      }
    });
  }

  async function migrateLocalToCloud(plan) {
    showSyncBanner(t('cloudSyncImporting'), false);
    var done = [], failed = 0;
    for (var i = 0; i < plan.decks.length; i++) {
      if (await upsertListNow(plan.decks[i].name, plan.decks[i].content)) done.push(plan.decks[i]);
      else failed++;
    }
    for (var j = 0; j < plan.notes.length; j++) {
      if (await upsertNoteNow(plan.notes[j].name, plan.notes[j].content)) done.push(plan.notes[j]);
      else failed++;
    }
    // Only successful Adds lose their guest copy; failures stay on
    // this device and can be offered again.
    removeGuestCopies(done);
    rememberGuestHandled(currentUser.id, done);
    return (plan.skipped || 0) + failed;
  }

  // ─── Debounced List & Note Sync ──────────────────────────────────────────
  function scheduleListSync(listName, serializedText) {
    if (!currentUser || isHydrating || !listName || !canUseCloud()) return;
    pendingLists[listName] = serializedText;
    clearTimeout(listTimers[listName]);
    listTimers[listName] = setTimeout(function () {
      var payload = pendingLists[listName];
      delete pendingLists[listName];
      delete listTimers[listName];
      upsertListNow(listName, payload);
    }, DEBOUNCE_MS);
  }

  async function upsertListNow(listName, serializedText) {
    if (!client || !currentUser || !listName || !canUseCloud()) return false;
    if (listName.length > 200) {
      showSyncBanner(t('cloudSyncDeckTitleTooLong'), true);
      return false;
    }

    var parsed = window.parseList ? window.parseList(serializedText) : [];
    var cleanRows = parsed.filter(function (r) {
      return (r.a && r.a.trim()) || (r.b && r.b.trim());
    });
    if (cleanRows.length > 1000) {
      showSyncBanner(t('cloudQuotaRows'), true);
      return false;
    }
    for (var i = 0; i < cleanRows.length; i++) {
      if ((cleanRows[i].a || '').length > 2000 || (cleanRows[i].b || '').length > 2000) {
        showSyncBanner(t('cloudSyncRowTooLong').replace('{n}', i + 1), true);
        return false;
      }
    }

    try {
      var cloudName = listName;
      if (typeof window.getDisplayName === 'function' &&
          (listName === '__DEFAULT_LIST__' || listName === '__MISSED_QUESTIONS__')) {
        cloudName = window.getDisplayName(listName, 'lists');
      }
      var listRes = await withTimeout(function () {
        return client
          .from('decks')
          .upsert({
            user_id: currentUser.id,
            name: cloudName,
            updated_at: new Date().toISOString()
          }, { onConflict: 'user_id,name' })
          .select('id')
          .single();
      }, 1);

      var listId = listRes.data && listRes.data.id;
      if (!listId) return false;
      listIds[listName] = listId;

      await withTimeout(function () {
        return client.from('list_rows').delete().eq('list_id', listId).eq('user_id', currentUser.id);
      }, 1);

      if (cleanRows.length > 0) {
        var insertPayload = cleanRows.map(function (r, idx) {
          return {
            list_id: listId,
            user_id: currentUser.id,
            a: r.a || '',
            b: r.b || '',
            row_order: idx
          };
        });
        await withTimeout(function () {
          return client.from('list_rows').insert(insertPayload);
        }, 1);
      }
      hideSyncBanner();
    } catch (err) {
      handleQueryError(err, 'saving deck "' + listName + '"');
    }
  }

  async function deleteListCloud(listName) {
    if (!canUseCloud()) return;
    if (!client || !currentUser || !listName) return;
    clearTimeout(listTimers[listName]);
    delete pendingLists[listName];
    var cloudName = listName;
    if (typeof window.getDisplayName === 'function' &&
        (listName === '__DEFAULT_LIST__' || listName === '__MISSED_QUESTIONS__')) {
      cloudName = window.getDisplayName(listName, 'lists');
    }
    try {
      await withTimeout(function () {
        return client.from('decks').delete().eq('user_id', currentUser.id).eq('name', cloudName);
      }, 1);
      delete listIds[listName];
      hideSyncBanner();
      if (typeof window.refreshPendingReviewBadge === 'function') {
        window.refreshPendingReviewBadge();
      }
    } catch (err) {
      handleQueryError(err, 'deleting deck');
    }
  }

  function scheduleNoteSync(title, content) {
    if (!currentUser || isHydrating || !title || title === RESULTS_KEY || !canUseCloud()) return;
    pendingNotes[title] = content;
    clearTimeout(noteTimers[title]);
    noteTimers[title] = setTimeout(function () {
      var payload = pendingNotes[title];
      delete pendingNotes[title];
      delete noteTimers[title];
      upsertNoteNow(title, payload);
    }, DEBOUNCE_MS);
  }

  async function upsertNoteNow(title, content) {
    if (!canUseCloud()) return false;
    if (!client || !currentUser || !title || title === RESULTS_KEY) return false;
    if (title.length > 200 || (content || '').length > 100000) {
      showSyncBanner(t('cloudSyncNoteTooLong'), true);
      return false;
    }
    try {
      var res = await withTimeout(function () {
        return client
          .from('notes')
          .upsert({
            user_id: currentUser.id,
            title: title,
            content: content || '',
            updated_at: new Date().toISOString()
          }, { onConflict: 'user_id,title' })
          .select('id')
          .single();
      }, 1);
      if (res.data && res.data.id) noteIds[title] = res.data.id;
      hideSyncBanner();
    } catch (err) {
      handleQueryError(err, 'saving note "' + title + '"');
    }
  }

  async function deleteNoteCloud(title) {
    if (!canUseCloud()) return;
    if (!client || !currentUser || !title || title === RESULTS_KEY) return;
    clearTimeout(noteTimers[title]);
    delete pendingNotes[title];
    try {
      await withTimeout(function () {
        return client.from('notes').delete().eq('user_id', currentUser.id).eq('title', title);
      }, 1);
      delete noteIds[title];
      hideSyncBanner();
    } catch (err) {
      handleQueryError(err, 'deleting note');
    }
  }

  // ─── Test Results (Exam & Analytics) ─────────────────────────────────────
  async function saveTestResultCloud(payload) {
    if (!canUseCloud()) return;
    if (!client || !currentUser) return null;
    try {
      var row = {
        user_id: currentUser.id,
        test_title: payload.test_title || 'Untitled',
        test_mode: payload.test_mode || 'choice',
        correct_count: payload.correct_count || 0,
        total_questions: payload.total_questions || 0,
        score_pct: payload.score_pct || 0,
        missed_items: payload.missed_items || [],
        taken_at: new Date().toISOString()
      };
      var res = await withTimeout(function () {
        return client.from('test_results').insert(row).select('*').single();
      }, 1);
      if (res.data) {
        cloudTestResults.unshift(res.data);
        hideSyncBanner();
        return res.data.id;
      }
      hideSyncBanner();
      return null;
    } catch (err) {
      handleQueryError(err, 'saving exam result');
      return null;
    }
  }

  async function updateTestResultAIFeedback(resultId, feedback, lang) {
    if (!canUseCloud()) return;
    if (!client || !currentUser || !resultId || !feedback) return false;
    var cleanLang = (lang === 'vi' || lang === 'fr') ? lang : 'en';
    try {
      var res = await withTimeout(function () {
        return client
          .from('test_results')
          .update({
            ai_feedback: feedback,
            ai_feedback_lang: cleanLang
          })
          .eq('id', resultId)
          .eq('user_id', currentUser.id)
          .select('*')
          .single();
      }, 1);
      if (res.data) {
        for (var i = 0; i < cloudTestResults.length; i++) {
          if (cloudTestResults[i].id === resultId) {
            cloudTestResults[i] = res.data;
            break;
          }
        }
      }
      hideSyncBanner();
      return true;
    } catch (err) {
      handleQueryError(err, 'saving AI feedback');
      return false;
    }
  }

  function getTestResultsCloud() {
    return cloudTestResults.slice();
  }


  // ─── Flush on Tab Close / Sign-Out ───────────────────────────────────────
  async function flushPending() {
    if (!canUseCloud()) return;
    var tasks = [];
    Object.keys(pendingLists).forEach(function (name) {
      clearTimeout(listTimers[name]);
      var text = pendingLists[name];
      delete pendingLists[name];
      delete listTimers[name];
      tasks.push(upsertListNow(name, text));
    });
    Object.keys(pendingNotes).forEach(function (title) {
      clearTimeout(noteTimers[title]);
      var content = pendingNotes[title];
      delete pendingNotes[title];
      delete noteTimers[title];
      tasks.push(upsertNoteNow(title, content));
    });
    if (tasks.length) await Promise.allSettled(tasks);
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden' && currentUser) flushPending();
  });
  window.addEventListener('beforeunload', function () {
    if (currentUser) flushPending();
  });

  // ─── State Diff Watcher ──────────────────────────────────────────────────
  // Fixes:
  //   (a) rows edits are mirrored back into state.lists[activeList] before
  //       scheduling, so lists is never stale relative to rows.
  //   (b) the rows-branch mutation of lists no longer causes the lists-
  //       branch to schedule a second, potentially-divergent payload —
  //       we short-circuit the active list in the lists branch.
  function bindStateSync() {
    if (!window.subscribe) return;

    window.subscribe(function (state, prev) {
      if (!currentUser || isHydrating || !canUseCloud()) return;

      var activeList = state.activeList;
      var rowsChanged = state.rows !== prev.rows && activeList;
      var mirroredActiveList = false;

      if (rowsChanged) {
        var serialized = typeof window.serializeGrid === 'function' ? window.serializeGrid() : '';
        // Mirror the edit back into state.lists so every reader of
        // state.lists (deck switches, sign-out reload, other consumers)
        // sees the same content the cloud is about to receive.
        if (state.lists && state.lists[activeList] !== serialized) {
          var nextLists = Object.assign({}, state.lists);
          nextLists[activeList] = serialized;
          window.setState({ lists: nextLists });
          mirroredActiveList = true;
        }
        scheduleListSync(activeList, serialized);
      }

      if (state.lists !== prev.lists) {
        var prevKeys = Object.keys(prev.lists || {});
        var nextKeys = Object.keys(state.lists || {});

        prevKeys.forEach(function (k) {
          if (!(k in state.lists)) deleteListCloud(k);
        });

        nextKeys.forEach(function (k) {
          // Skip the active list if we already scheduled it above from
          // the rows branch — avoids a second debounced write with a
          // potentially different serialization.
          if (mirroredActiveList && k === activeList) return;
          if (!(k in prev.lists) || state.lists[k] !== prev.lists[k]) {
            scheduleListSync(k, state.lists[k]);
          }
        });
      }

      if (state.notes !== prev.notes) {
        var prevNoteKeys = Object.keys(prev.notes || {});
        var nextNoteKeys = Object.keys(state.notes || {});

        prevNoteKeys.forEach(function (k) {
          if (!(k in state.notes)) deleteNoteCloud(k);
        });

        nextNoteKeys.forEach(function (k) {
          if (k !== RESULTS_KEY && (!(k in prev.notes) || state.notes[k] !== prev.notes[k])) {
            scheduleNoteSync(k, state.notes[k]);
          }
        });
      }
    });
  }

  // ─── Auth Actions & Boot ─────────────────────────────────────────────────
  async function signIn(email, password, captchaToken) {
    if (!client) throw new Error('Supabase client is not configured.');
    var opts = { email: email, password: password };
    if (captchaToken) opts.options = { captchaToken: captchaToken };
    var res = await client.auth.signInWithPassword(opts);
    if (res.error) throw res.error;
    // onAuthStateChange('SIGNED_IN') will drive hydrateFromCloud, which sets
    // currentUser synchronously and refreshes badges. Return the data so
    // callers can act on the session immediately if they need to.
    return res.data;
  }

  async function signOut() {
    if (!client) return;
    await flushPending();
    // Preserve collapsed-folder state across sign-out by leaving the
    // account's own key untouched. Do not mirror it into the guest
    // or legacy keys: guest and account folder state are separate,
    // and mirroring let one identity overwrite the other.
    try {
      if (currentUser && currentUser.id) {
        localStorage.setItem('vault-recall:lastAccountId', currentUser.id);
      }
    } catch (e) { /* storage unavailable; account key still kept */ }
    await client.auth.signOut();
    currentUser = null;
    hydrationPromise = null;
    hydrationUserId = null;
    listIds = {};
    noteIds = {};
    cloudTestResults = [];
    clearProfileCache();
    consentOk = false;
    updateStorageBadges();

    var localLists = window.storage.get('lists', { '__DEFAULT_LIST__': '' });
    var localActiveList = window.storage.get('activeList', Object.keys(localLists)[0]);
    var localNotes = window.storage.get('notes', { '__DEFAULT_NOTE__': 'Click Play to hear your notes read aloud.' });
    var localActiveNote = window.storage.get('activeNote', Object.keys(localNotes)[0]);

    isHydrating = true;
    window.setState({
      lists: localLists,
      activeList: localActiveList,
      rows: window.parseList ? window.parseList(localLists[localActiveList]) : [{ a: '', b: '' }],
      notes: localNotes,
      activeNote: localActiveNote
    });
    isHydrating = false;

    if (typeof window.__gridRerender__ === 'function') window.__gridRerender__();
    if (typeof window.updateCharCount === 'function') window.updateCharCount();
    if (typeof window.syncStartTestButton === 'function') window.syncStartTestButton();
    window.dispatchEvent(new Event('cloud-signed-out'));
    window.dispatchEvent(new Event('cloud-hydrated'));
  }

  async function initCloudSync() {
    bindAiFeedbackToggle();
    bindStateSync();
    updateStorageBadges();
    if (!client) { if (window.__endCloudLoading__) window.__endCloudLoading__(); return; }

    client.auth.onAuthStateChange(function (event, session) {
      if ((event === 'SIGNED_IN' || event === 'INITIAL_SESSION') && session && session.user) {
        if (!currentUser || currentUser.id !== session.user.id) {
          hydrateFromCloud(session.user);
        }
      } else if (event === 'SIGNED_OUT') {
        if (window.__endCloudLoading__) window.__endCloudLoading__();
        currentUser = null;
        clearProfileCache();
        consentOk = false;
        hydrationPromise = null;
        hydrationUserId = null;
        updateStorageBadges();
        window.dispatchEvent(new Event('cloud-signed-out'));
        window.dispatchEvent(new Event('cloud-hydrated'));
      }
    });

    try {
      var sessionRes = await client.auth.getSession();
      var session = sessionRes && sessionRes.data && sessionRes.data.session;
      if (session && session.user) {
        // hydrateFromCloud coalesces with the listener's call if it already
        // started, so this is safe to call unconditionally here.
        await hydrateFromCloud(session.user);
      } else if (window.__endCloudLoading__) {
        window.__endCloudLoading__();
      }
    } catch (err) {
      if (window.__endCloudLoading__) window.__endCloudLoading__();
      handleQueryError(err, 'session check');
    }
  }

  async function loadProfile() {
    if (!client || !currentUser) { clearProfileCache(); return null; }
    var uid = currentUser.id;
    if (currentProfileUserId && currentProfileUserId !== uid) clearProfileCache();
    var res = await client.from('profiles').select('first_name,last_name,avatar_url,ai_feedback_opt_out').eq('user_id', uid).maybeSingle();
    if (res.error) {
      // Opt-out column not migrated yet: profile must still load.
      res = await client.from('profiles').select('first_name,last_name,avatar_url').eq('user_id', uid).maybeSingle();
    }
    if (!currentUser || currentUser.id !== uid) return null; // account switched mid-load
    if (!res.error) { currentProfile = res.data || null; currentProfileUserId = uid; }
    syncAiFeedbackToggle();
    updateStorageBadges();
    return currentProfile;
  }

  async function saveProfile(profile) {
    if (!client || !currentUser) return false;
    var namePattern = /^[\p{L}][\p{L} .'-]{0,49}$/u;
    if (!namePattern.test(String(profile && profile.firstName || '').trim()) ||
        !namePattern.test(String(profile && profile.lastName || '').trim())) return false;
    var row = {
      user_id: currentUser.id,
      first_name: String(profile && profile.firstName || '').trim(),
      last_name: String(profile && profile.lastName || '').trim(),
      updated_at: new Date().toISOString()
    };
    var res = await client.from('profiles').upsert(row, { onConflict: 'user_id' }).select('first_name,last_name,avatar_url').single();
    if (res.error) return false;
    currentProfile = res.data;
    currentProfileUserId = currentUser.id;
    // Keep the reviewer identity in step with the profile name the
    // user set themselves. No-op for non-reviewers (RLS own row).
    try {
      await client.rpc('sync_my_reviewer_name');
    } catch (err) { /* profile saved; reviewer sync is best effort */ }
    updateStorageBadges();
    window.dispatchEvent(new Event('cloud-hydrated'));
    if (currentUser) hydrateFromCloud(currentUser);
    return true;
  }

  function isAiFeedbackOptedOut() {
    return !!(currentUser && currentProfileUserId === currentUser.id &&
      currentProfile && currentProfile.ai_feedback_opt_out);
  }
  async function setAiFeedbackOptOut(optOut) {
    if (!client || !currentUser) return false;
    var res = await client.from('profiles')
      .update({ ai_feedback_opt_out: !!optOut })
      .eq('user_id', currentUser.id)
      .select('first_name,last_name,avatar_url,ai_feedback_opt_out').maybeSingle();
    if (!res.error && !res.data) {
      var row = { user_id: currentUser.id, ai_feedback_opt_out: !!optOut };
      if (currentProfile && currentProfile.first_name) row.first_name = currentProfile.first_name;
      if (currentProfile && currentProfile.last_name) row.last_name = currentProfile.last_name;
      res = await client.from('profiles').upsert(row, { onConflict: 'user_id' })
        .select('first_name,last_name,avatar_url,ai_feedback_opt_out').single();
    }
    if (res.error) { console.error('AI feedback opt-out save failed', res.error); return false; }
    currentProfile = res.data;
    currentProfileUserId = currentUser.id;
    syncAiFeedbackToggle();
    return true;
  }
  function syncAiFeedbackToggle() {
    var box = document.getElementById('ai-feedback-optout');
    if (!box) return;
    box.disabled = !currentUser;
    box.checked = isAiFeedbackOptedOut();
  }
  function bindAiFeedbackToggle() {
    var box = document.getElementById('ai-feedback-optout');
    if (!box || box.__bound) return;
    box.__bound = true;
    box.addEventListener('change', async function () {
      var ok = await setAiFeedbackOptOut(box.checked);
      if (!ok) syncAiFeedbackToggle();
    });
    window.addEventListener('cloud-hydrated', syncAiFeedbackToggle);
    syncAiFeedbackToggle();
  }

  async function createFolder(kind, name, parentId) {
    if (!client || !currentUser) return null;
    var res = await client.from('folders').insert({ user_id: currentUser.id, kind: kind, name: String(name || '').trim().slice(0,80), parent_id: parentId || null }).select('id,kind,name,parent_id').single();
    return res.error ? null : res.data;
  }
  async function setItemOrganization(kind, itemId, patch) {
    if (!client || !currentUser || !itemId) return false;
    var table = kind === 'deck' ? 'decks' : 'notes';
    var res = await client.from(table).update(patch).eq('id', itemId).eq('user_id', currentUser.id);
    return !res.error;
  }

  async function renameFolder(folderId, name) { if(!client||!currentUser)return false; var res=await client.from('folders').update({name:String(name||'').trim().slice(0,80)}).eq('id',folderId).eq('user_id',currentUser.id); return !res.error; }
  async function deleteFolder(kind, folderId, deleteFiles) { if(!client||!currentUser)return false; var table=kind==='deck'?'decks':'notes'; if(deleteFiles){var del=await client.from(table).delete().eq('folder_id',folderId).eq('user_id',currentUser.id); if(del.error)return false;} else {var upd=await client.from(table).update({folder_id:null}).eq('folder_id',folderId).eq('user_id',currentUser.id); if(upd.error)return false;} var res=await client.from('folders').delete().eq('id',folderId).eq('user_id',currentUser.id); return !res.error; }
  async function moveFolder(folderId,parentId){if(!client||!currentUser)return false;var res=await client.from('folders').update({parent_id:parentId||null}).eq('id',folderId).eq('user_id',currentUser.id);return !res.error;}
  async function deleteMyData() {
    if (!client || !currentUser) return { error: new Error('not signed in') };
    var res = await client.rpc('delete_my_data');
    if (!res.error) {
      currentProfile = null; currentProfileUserId = null;
      listIds = {}; noteIds = {}; pendingLists = {}; pendingNotes = {};
    }
    return res;
  }
  window.cloudSync = {
    isAuthenticated: function () { return !!currentUser; },
    getUser: function () { return currentUser; },
    signIn: signIn,
    signOut: signOut,
    flushPending: flushPending,
    getDeckId: function (listName) { return listIds[listName] || null; },
    getNoteId: function (title) { return noteIds[title] || null; },
    saveTestResult: saveTestResultCloud,
    updateTestResultAIFeedback: updateTestResultAIFeedback,
    getTestResults: getTestResultsCloud,
    updateStorageBadges: updateStorageBadges,
    getProfile: function () {
      return (currentUser && currentProfileUserId === currentUser.id) ? currentProfile : null;
    },
    hasValidProfileName: profileNameValid,
    loadProfile: loadProfile,
    saveProfile: saveProfile,
    isAiFeedbackOptedOut: isAiFeedbackOptedOut,
    setAiFeedbackOptOut: setAiFeedbackOptOut,
    createFolder: createFolder,
    setItemOrganization: setItemOrganization,
    renameFolder: renameFolder,
    deleteFolder: deleteFolder,
    moveFolder: moveFolder,
    deleteMyData: deleteMyData
  };


  window.initCloudSync = initCloudSync;
})();