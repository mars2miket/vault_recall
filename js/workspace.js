/**
 * workspace-toggle.js — classic script.
 * Manages view switching and the dynamic dropdown below it.
 */
(function () {
  'use strict';

  var toggle, viewSelect, vsBtn, vsList;
  var LOCKED = ['__MISSED_QUESTIONS__', '__TEST_RESULTS__'];
  var PRIVACY_RETURN_KEY = 'vault-recall:privacyReturnMode';
  var PRIVACY_RETURN_MODES = ['lists', 'notes', 'analytics', 'governance'];

  function rememberPrivacyReturnMode(mode) {
    if (PRIVACY_RETURN_MODES.indexOf(mode) === -1) mode = 'lists';
    try { sessionStorage.setItem(PRIVACY_RETURN_KEY, mode); } catch (e) { /* ignore */ }
    return mode;
  }

  function privacyReturnMode() {
    var mode = null;
    try { mode = sessionStorage.getItem(PRIVACY_RETURN_KEY); } catch (e) { /* ignore */ }
    return PRIVACY_RETURN_MODES.indexOf(mode) === -1 ? 'lists' : mode;
  }

  // ─── Custom dropdown ─────────────────────────────────────────────────────
  function ensureCustomDropdown() {
    vsBtn = document.getElementById('vs-btn');
    vsList = document.getElementById('vs-list');
    // HTML already has the wrapper, we just need the references.
  }

  function buildCustom() {
    if (!vsBtn || !vsList || !viewSelect) return;

    var cur = viewSelect.options[viewSelect.selectedIndex];
    vsBtn.textContent = cur ? cur.textContent : '';
    vsList.replaceChildren();

    function pick(v) {
      viewSelect.value = v;
      viewSelect.dispatchEvent(new Event('change'));
      vsList.classList.remove('open');
    }

    Array.prototype.forEach.call(viewSelect.options, function (op) {
      var row = document.createElement('div');
      row.className = 'vs-item' + (op.value === viewSelect.value ? ' active' : '');

      var label = document.createElement('span');
      label.className = 'vs-label';
      label.textContent = op.textContent;
      row.appendChild(label);

      row.addEventListener('click', function () { pick(op.value); });

      if (LOCKED.indexOf(op.value) === -1) {
        var pen = document.createElement('button');
        pen.type = 'button';
        pen.className = 'vs-edit';
        pen.title = 'Rename';
        pen.textContent = '✎';
        pen.addEventListener('click', function (e) {
          e.stopPropagation();
          pick(op.value);
          var a = window.getState().viewMode === 'lists' ? window.listActions : window.noteActions;
          if (a && typeof a.rename === 'function') a.rename();
        });
        row.appendChild(pen);
      }
      vsList.appendChild(row);
    });
  }

  // ─── Menu exclusivity: only one menu open at a time ─────────────────────
  function closeAllMenus(exceptEl) {
    var vs = document.getElementById('vs-list');
    if (vs && vs !== exceptEl) vs.classList.remove('open');
    var mg = document.getElementById('mgmt-group');
    if (mg && mg !== exceptEl) {
      mg.classList.remove('open');
      var mb = document.getElementById('mgmt-menu-btn');
      if (mb) mb.setAttribute('aria-expanded', 'false');
    }
    var mn = document.getElementById('mobile-nav-menu');
    if (mn && mn !== exceptEl) {
      mn.classList.remove('open');
      var nb = document.getElementById('mobile-nav-btn');
      if (nb) nb.setAttribute('aria-expanded', 'false');
    }
    ['m-menu-popup', 'm-speed-popup'].forEach(function (id) {
      var pop = document.getElementById(id);
      if (pop && pop !== exceptEl) pop.hidden = true;
    });
  }
  window.closeAllMenus = closeAllMenus;

  // Playback menus are wired by the speech scripts; close other menus in
  // the capture phase so their openers cannot stack menus.
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('#m-menu-btn')) closeAllMenus(document.getElementById('m-menu-popup'));
    else if (t.closest('#m-speed-open-btn')) closeAllMenus(document.getElementById('m-speed-popup'));
    else if (t.closest('#m-voices-open-btn')) closeAllMenus(null);
  }, true);

  // ─── Mobile section dropdown ─────────────────────────────────────────────
  function mobileNavLabel(mode) {
    var keys = { lists: 'decks', notes: 'notes', analytics: 'dashboard', governance: 'aiGovernance' };
    var fallbacks = { lists: 'Decks', notes: 'Notes', analytics: 'Insights', governance: 'AI Governance' };
    var key = keys[mode] || 'decks';
    var v = (window.__i18n__ && window.__i18n__.t) ? window.__i18n__.t(key) : null;
    return (v && v !== key) ? v : (fallbacks[mode] || 'Decks');
  }

  function syncMobileNav() {
    var label = document.getElementById('mobile-nav-label');
    var btn = document.getElementById('mobile-nav-btn');
    var menu = document.getElementById('mobile-nav-menu');
    if (!label || !btn || !menu) return;
    var mode = window.getState ? (window.getState().viewMode || 'lists') : 'lists';
    label.textContent = mobileNavLabel(mode);
    var aria = (window.__i18n__ && window.__i18n__.t) ? window.__i18n__.t('govNavLabel') : null;
    btn.setAttribute('aria-label', (aria && aria !== 'govNavLabel') ? aria : 'Section menu');
    menu.querySelectorAll('.mobile-nav-item[data-mode]').forEach(function (item) {
      item.classList.toggle('active', item.dataset.mode === mode);
    });
  }

  function initMobileNav() {
    var btn = document.getElementById('mobile-nav-btn');
    var menu = document.getElementById('mobile-nav-menu');
    if (!btn || !menu) return;
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var willOpen = !menu.classList.contains('open');
      closeAllMenus(menu);
      menu.classList.toggle('open', willOpen);
      btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });
    menu.querySelectorAll('.mobile-nav-item').forEach(function (item) {
      item.addEventListener('click', function () {
        closeAllMenus(null);
        if (item.id === 'mobile-nav-qbank') {
          var qb = document.getElementById('qbank-open-btn');
          if (qb) qb.click();
        } else if (item.dataset.mode) {
          setMode(item.dataset.mode);
        }
      });
    });
    document.addEventListener('click', function (e) {
      if (!menu.contains(e.target) && e.target !== btn && !btn.contains(e.target)) {
        menu.classList.remove('open');
        btn.setAttribute('aria-expanded', 'false');
      }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        menu.classList.remove('open');
        btn.setAttribute('aria-expanded', 'false');
      }
    });
    syncMobileNav();
  }

  // ─── Desktop library sidebar ───────────────────────────────────────────
  var libraryQuery = '';
  var libraryFolderFilter = 'all';
  var libraryExpandedFolders = new Set();
  var libraryFoldersInitialized = false;
  var librarySelectMode = false;
  var librarySelected = new Set();
  var librarySort = 'recent';
  var librarySortDir = -1;
  try { librarySort = localStorage.getItem('vault-recall:librarySort') || 'recent'; } catch (e) {}

  function libraryText(key, fallback) {
    var v = (window.__i18n__ && window.__i18n__.t) ? window.__i18n__.t(key) : null;
    return (v && v !== key) ? v : fallback;
  }

  function lastOpenedMap() {
    try { return JSON.parse(localStorage.getItem('vault-recall:lastOpened') || '{}') || {}; }
    catch (e) { return {}; }
  }

  function markOpened(mode, name) {
    if (!name) return;
    var map = lastOpenedMap();
    map[mode + ':' + name] = Date.now();
    try { localStorage.setItem('vault-recall:lastOpened', JSON.stringify(map)); } catch (e) {}
  }

  function itemCount(mode, raw) {
    if (!raw) return 0;
    if (mode === 'notes') return String(raw).trim() ? String(raw).trim().split(/\s+/).length : 0;
    return String(raw).split(/\r?\n/).filter(function (line) {
      var parts = line.split('\t');
      return parts.length >= 2 && parts[0].trim() && parts[1].trim();
    }).length;
  }

  function snippetFor(raw, query) {
    var text = String(raw || '').replace(/\s+/g, ' ').trim();
    var idx = text.toLowerCase().indexOf(query);
    if (idx === -1) return '';
    var start = Math.max(0, idx - 36);
    var end = Math.min(text.length, idx + query.length + 54);
    return (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
  }

  function renderLibrary() {
    var list = document.getElementById('library-list');
    var title = document.getElementById('library-title');
    var sort = document.getElementById('library-sort');
    if (!list || !window.getState) return;
    var state = window.getState();
    var mode = state.viewMode === 'notes' ? 'notes' : 'lists';
    var source = mode === 'notes' ? (state.notes || {}) : (state.lists || {});
    var active = mode === 'notes' ? state.activeNote : state.activeList;
    var query = libraryQuery.trim().toLowerCase();
    var opened = lastOpenedMap();

    if (title) title.textContent = libraryText(mode === 'notes' ? 'notes' : 'decks', mode === 'notes' ? 'Notes' : 'Decks');
    var activeTitle = document.getElementById('active-item-title');
    if (activeTitle) {
      var orgForTitle = window.libraryOrg ? window.libraryOrg.load() : { folders: [] };
      var itemOrg = window.libraryOrg ? window.libraryOrg.getItem(mode === 'notes' ? 'note' : 'deck', active) : {};
      var folderForTitle = orgForTitle.folders.find(function (f) { return f.id === itemOrg.folder_id; });
      var displayTitle = window.getDisplayName ? window.getDisplayName(active, mode) : active;
      activeTitle.textContent = folderForTitle ? folderForTitle.name + '/' + displayTitle : displayTitle;
    }
    var org = window.libraryOrg ? window.libraryOrg.load() : { folders: [], decks: {}, notes: {} };
    var kind = mode === 'notes' ? 'note' : 'deck';
    if(!libraryFoldersInitialized){org.folders.filter(function(f){return f.kind===kind;}).forEach(function(f){libraryExpandedFolders.add(f.name.toLowerCase());});libraryFoldersInitialized=true;}
    var addSlot=document.getElementById('library-add-folder-slot');
    if(addSlot && !addSlot.firstChild){var add=document.createElement('button');add.type='button';add.className='library-add-folder';add.title='New folder';add.setAttribute('aria-label','New folder');var icon=document.createElement('span');icon.className='library-folder-icon';icon.textContent='📁';var plus=document.createElement('span');plus.className='library-folder-plus';plus.textContent='+';icon.appendChild(plus);add.appendChild(icon);add.addEventListener('click',function(){var nf=document.getElementById('library-new-folder');if(nf)nf.click();});addSlot.appendChild(add);}
    var moveChoices=document.getElementById('library-move-choices');
    if(moveChoices && !moveChoices.hidden){
      moveChoices.replaceChildren(); var heading=document.createElement('div');heading.className='library-move-heading';heading.textContent='Move '+librarySelected.size+' item'+(librarySelected.size===1?'':'s')+' to:';moveChoices.appendChild(heading);
      var dests=[['','Remove from folder']];
      org.folders.filter(function(f,idx,arr){return f.kind===kind&&arr.findIndex(function(x){return x.kind===f.kind&&x.name.toLowerCase()===f.name.toLowerCase();})===idx;}).forEach(function(f){dests.push([f.id,'📁 '+f.name]);});
      dests.forEach(function(pair){var b=document.createElement('button');b.type='button';b.className='library-folder-row';b.textContent=pair[1];b.addEventListener('click',function(){window.__bulkPatch && window.__bulkPatch({folder_id:pair[0]||null});moveChoices.hidden=true;});moveChoices.appendChild(b);}); var cancel=document.createElement('button');cancel.type='button';cancel.className='library-folder-row library-move-cancel';cancel.textContent='Cancel';cancel.addEventListener('click',function(){moveChoices.hidden=true;});moveChoices.appendChild(cancel);
    }
    if (sort && sort.value !== librarySort) sort.value = librarySort;

    var items = Object.keys(source).map(function (name) {
      var display = window.getDisplayName ? window.getDisplayName(name, mode) : name;
      var raw = source[name] || '';
      return {
        name: name,
        display: display,
        raw: raw,
        count: itemCount(mode, raw),
        opened: opened[mode + ':' + name] || 0,
        titleMatch: !query || display.toLowerCase().indexOf(query) !== -1,
        snippet: query ? snippetFor(raw, query) : ''
      };
    }).filter(function (item) {
      var metaOrg = window.libraryOrg ? window.libraryOrg.getItem(kind, item.name) : {};
      var folderOk = true ? !metaOrg.archived_at
        : libraryFolderFilter === 'unfiled' ? !metaOrg.folder_id && !metaOrg.archived_at
        : libraryFolderFilter === 'favorites' ? !!metaOrg.is_favorite && !metaOrg.archived_at
        : libraryFolderFilter === 'archived' ? !!metaOrg.archived_at
        : (function(){ var selectedFolder = org.folders.find(function(f){return f.id===libraryFolderFilter;}); var itemFolder = org.folders.find(function(f){return f.id===metaOrg.folder_id;}); return !!selectedFolder && !!itemFolder && selectedFolder.name.toLowerCase()===itemFolder.name.toLowerCase() && !metaOrg.archived_at; })();
      return folderOk && (!query || item.titleMatch || item.snippet);
    });

    org.folders.filter(function(f,idx,arr){return f.kind===kind&&arr.findIndex(function(x){return x.kind===f.kind&&x.name.toLowerCase()===f.name.toLowerCase();})===idx;}).forEach(function(f){if(!items.some(function(it){var o=window.libraryOrg?window.libraryOrg.getItem(kind,it.name):{};var ff=org.folders.find(function(x){return x.id===o.folder_id;});return ff&&ff.name.toLowerCase()===f.name.toLowerCase();}))items.push({name:'__empty_folder__'+f.id,display:f.name,raw:'',count:0,opened:0,titleMatch:true,snippet:'',folderOnly:f});});
    if(true){items.sort(function(a,b){var ao=window.libraryOrg?window.libraryOrg.getItem(kind,a.name):{};var bo=window.libraryOrg?window.libraryOrg.getItem(kind,b.name):{};var af=a.folderOnly||org.folders.find(function(f){return f.id===ao.folder_id;});var bf=b.folderOnly||org.folders.find(function(f){return f.id===bo.folder_id;});if(!!af!==!!bf)return af?-1:1;if(af&&bf&&af.name!==bf.name)return af.name.localeCompare(bf.name);return a.display.localeCompare(b.display);});}
    if(false) items.sort(function (a, b) {
      var result;
      if (query && a.titleMatch !== b.titleMatch) return a.titleMatch ? -1 : 1;
      if (librarySort === 'name') result = a.display.localeCompare(b.display);
      else if (librarySort === 'count') result = a.count - b.count || a.display.localeCompare(b.display);
      else result = a.opened - b.opened || a.display.localeCompare(b.display);
      return result * librarySortDir;
    });

    list.replaceChildren();
    if(false){var selected=org.folders.find(function(f){return f.id===libraryFolderFilter;});if(selected){var fh=document.createElement('div');fh.className='library-folder-heading';fh.textContent='📁 '+selected.name;list.appendChild(fh);}}
    if (!items.length) {
      var empty = document.createElement('p');
      empty.className = 'library-empty';
      empty.textContent = libraryText('libraryNoMatches', 'No matches.');
      list.appendChild(empty);
      return;
    }

    var lastFolder='';
    items.forEach(function (item) {
      var itemOrg2=window.libraryOrg?window.libraryOrg.getItem(kind,item.name):{};var itemFolder=item.folderOnly||org.folders.find(function(f){return f.id===itemOrg2.folder_id;});
      if(itemFolder&&itemFolder.name!==lastFolder){lastFolder=itemFolder.name;var gh=document.createElement('button');gh.type='button';gh.className='library-folder-heading';gh.textContent=(libraryExpandedFolders.has(itemFolder.name.toLowerCase())?'▾ ':'▸ ')+'📁 '+itemFolder.name;gh.addEventListener('click',function(){var key=itemFolder.name.toLowerCase();libraryExpandedFolders.has(key)?libraryExpandedFolders.delete(key):libraryExpandedFolders.add(key);renderLibrary();});list.appendChild(gh);} if(item.folderOnly) return; if(itemFolder&&!libraryExpandedFolders.has(itemFolder.name.toLowerCase())) return;
      var row = document.createElement('div');
      row.className = 'library-item' + (item.name === active ? ' active' : '') + (itemFolder ? ' library-item-indented' : '');

      var main = document.createElement('button');
      main.type = 'button';
      main.className = 'library-item-main';
      var nameEl = document.createElement('span');
      nameEl.className = 'library-item-name';
      nameEl.textContent = item.display;
      var meta = document.createElement('span');
      meta.className = 'library-item-meta';
      meta.textContent = mode === 'notes'
        ? item.count + ' ' + libraryText('libraryWords', 'words')
        : item.count + ' ' + libraryText('libraryCards', 'cards');
      main.appendChild(nameEl);
      main.appendChild(meta);
      if (item.snippet && !item.titleMatch) {
        var snip = document.createElement('span');
        snip.className = 'library-item-snippet';
        snip.textContent = item.snippet;
        main.appendChild(snip);
      }
      main.addEventListener('click', function () { pickLibraryItem(mode, item.name); });
      if (librarySelectMode) {
        var check = document.createElement('input');
        check.type = 'checkbox'; check.className = 'library-select-check'; check.checked = librarySelected.has(item.name);
        check.setAttribute('aria-label', 'Select ' + item.display);
        check.addEventListener('change', function () { check.checked ? librarySelected.add(item.name) : librarySelected.delete(item.name); });
        row.appendChild(check);
      }
      row.appendChild(main);

      if (LOCKED.indexOf(item.name) === -1) {
        var pen = document.createElement('button');
        pen.type = 'button';
        pen.className = 'library-rename';
        pen.title = libraryText('rename', 'Rename');
        pen.setAttribute('aria-label', libraryText('rename', 'Rename') + ' ' + item.display);
        pen.textContent = '✎';
        pen.addEventListener('click', function (e) {
          e.stopPropagation();
          pickLibraryItem(mode, item.name);
          var actions = mode === 'lists' ? window.listActions : window.noteActions;
          if (actions && typeof actions.rename === 'function') { var oldName=item.name; var oldOrg=window.libraryOrg?window.libraryOrg.getItem(kind,oldName):null; actions.rename(); var tries=0;var timer=setInterval(function(){tries++;var st=window.getState();var newName=mode==='notes'?st.activeNote:st.activeList;if(oldOrg&&newName&&newName!==oldName&&window.libraryOrg){window.libraryOrg.setItem(kind,newName,oldOrg);clearInterval(timer);renderLibrary();}else if(tries>120)clearInterval(timer);},250); }
        });
        row.appendChild(pen);
      }
      list.appendChild(row);
    });
  }

  function pickLibraryItem(mode, name) {
    if (window.getState().viewMode !== mode) setMode(mode);
    markOpened(mode, name);
    if (viewSelect) {
      viewSelect.value = name;
      viewSelect.dispatchEvent(new Event('change'));
    }
    renderLibrary();
  }

  function initLibrary() {
    var search = document.getElementById('library-search');
    var sort = document.getElementById('library-sort');
    if (search) search.addEventListener('input', function () {
      libraryQuery = search.value || '';
      renderLibrary();
    });
    if (sort) {
      sort.value = librarySort;
      sort.addEventListener('change', function () {
        librarySort = sort.value;
        librarySortDir = librarySort === 'name' ? 1 : -1;
        syncSortDir();
        try { localStorage.setItem('vault-recall:librarySort', librarySort); } catch (e) {}
        renderLibrary();
      });
    }
    document.addEventListener('change', function (event) { if (event.target && event.target.id === 'library-folder-filter') { libraryFolderFilter = event.target.value; renderLibrary(); } });
    var newFolder = document.getElementById('library-new-folder');
    if (newFolder) newFolder.addEventListener('click', async function () {
      var name = window.prompt('Folder name');
      if (!name || !name.trim()) return;
      var state = window.getState(); var kind = state.viewMode === 'notes' ? 'note' : 'deck';
      var existingOrg = window.libraryOrg ? window.libraryOrg.load() : { folders: [] };
      var folder = existingOrg.folders.find(function (f) { return f.kind === kind && f.name.toLowerCase() === name.trim().toLowerCase(); }) || null; if(folder){window.alert('Folder already exists');return;}
      if (!folder && window.cloudSync && window.cloudSync.isAuthenticated() && window.cloudSync.createFolder) folder = await window.cloudSync.createFolder(kind, name);
      if (!folder && window.libraryOrg) folder = window.libraryOrg.createFolder(kind, name);
      if (folder && window.libraryOrg) {
        var org = window.libraryOrg.load();
        if (!org.folders.some(function (f) { return f.id === folder.id; })) { org.folders.push(folder); window.libraryOrg.save(org); }
        libraryExpandedFolders.add(folder.name.toLowerCase());
      }
      renderLibrary();
    });
    var selectModeBtn = document.getElementById('library-select-mode');
    if (selectModeBtn) selectModeBtn.addEventListener('click', function () {
      librarySelectMode = !librarySelectMode;
      if (!librarySelectMode) librarySelected.clear();
      selectModeBtn.textContent = librarySelectMode ? 'Done' : 'Select';
      var tools = document.getElementById('library-bulk-tools'); if (tools) tools.hidden = !librarySelectMode;
      renderLibrary();
    });
    async function bulkPatch(patch) {
      var state = window.getState(); var kind = state.viewMode === 'notes' ? 'note' : 'deck';
      for (var name of Array.from(librarySelected)) {
        if (window.libraryOrg) window.libraryOrg.setItem(kind, name, patch);
        if (window.cloudSync && window.cloudSync.setItemOrganization) {
          var itemId = kind === 'deck' ? window.cloudSync.getDeckId(name) : window.cloudSync.getNoteId(name);
          if (itemId) await window.cloudSync.setItemOrganization(kind, itemId, patch);
        }
      }
      librarySelected.clear(); renderLibrary();
    }
    window.__bulkPatch = bulkPatch;
    var bulkMove = document.getElementById('library-bulk-move');
    if (bulkMove) bulkMove.addEventListener('click', function () { var choices=document.getElementById('library-move-choices'); if(choices){choices.hidden=!choices.hidden; renderLibrary();} });
    var bulkFav = document.getElementById('library-bulk-favorite');
    if (bulkFav) bulkFav.addEventListener('click', function () { bulkPatch({ is_favorite: true }); });
    var bulkArchive = document.getElementById('library-bulk-archive');
    if (bulkArchive) bulkArchive.addEventListener('click', function () { bulkPatch({ archived_at: new Date().toISOString() }); });
    var dir = document.getElementById('library-sort-dir');
    if (dir) dir.addEventListener('click', function () {
      librarySortDir *= -1;
      syncSortDir();
      renderLibrary();
    });
    syncSortDir();
    var state = window.getState();
    markOpened(state.viewMode === 'notes' ? 'notes' : 'lists', state.viewMode === 'notes' ? state.activeNote : state.activeList);
    renderLibrary();
  }

  function syncSortDir() {
    var dir = document.getElementById('library-sort-dir');
    if (dir) dir.textContent = librarySortDir === 1 ? '↑' : '↓';
  }

  // ─── Init ────────────────────────────────────────────────────────────────
  function initWorkspaceToggle() {
    toggle     = document.getElementById('seg-toggle');
    viewSelect = document.getElementById('view-select');
    if (!toggle || !viewSelect) return;

    ensureCustomDropdown();
    initMobileNav();
    initLibrary();

    if (vsBtn && vsList) {
      vsBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        var willOpen = !vsList.classList.contains('open');
        closeAllMenus(vsList);
        vsList.classList.toggle('open', willOpen);
      });
      document.addEventListener('click', function () { vsList.classList.remove('open'); });
    }

    // Wire toggle buttons
    document.querySelectorAll('.seg-btn[data-mode]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (btn.id === 'qbank-open-btn') return; // handled by qbank.js
        setMode(btn.dataset.mode);
      });
    });

    // Wire the (hidden) native dropdown
    viewSelect.addEventListener('change', onDropdownChange);

    // Wire privacy link
    var privacyLink = document.getElementById('privacy-link');
    if (privacyLink) {
      privacyLink.addEventListener('click', function (e) {
        e.preventDefault();
        setMode('privacy');
      });
    }

    // Wire privacy back button
    var privacyBackBtn = document.getElementById('privacy-back-btn');
    if (privacyBackBtn) {
      privacyBackBtn.addEventListener('click', function () {
        setMode(privacyReturnMode());
      });
    }

    // Wire management buttons
    var mgmtNew    = document.getElementById('mgmt-new-btn');
    var mgmtDelete = document.getElementById('mgmt-delete-btn');

    function runMgmt(action) {
      var mode = window.getState().viewMode;
      var actions = (mode === 'lists') ? window.listActions : window.noteActions;
      if (actions && typeof actions[action] === 'function') {
        actions[action]();
      }
    }

    if (mgmtNew)    mgmtNew.addEventListener('click',    function () { runMgmt('create'); });
    if (mgmtDelete) mgmtDelete.addEventListener('click', function () { runMgmt('remove'); });

    // Actions popup (⋯)
    var menuBtn = document.getElementById('mgmt-menu-btn');
    var menuGroup = document.getElementById('mgmt-group');

    function closeMenu() {
      if (!menuGroup) return;
      menuGroup.classList.remove('open');
      if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false');
    }

    if (menuBtn && menuGroup) {
      menuBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        var willOpen = !menuGroup.classList.contains('open');
        closeAllMenus(menuGroup);
        var open = menuGroup.classList.toggle('open', willOpen);
        menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
      menuGroup.addEventListener('click', closeMenu);
      document.addEventListener('click', function (e) {
        if (!menuGroup.contains(e.target) && e.target !== menuBtn) closeMenu();
      });
    }

    // React to state changes
    window.subscribe(function (state, prev) {
      if (state.viewMode !== prev.viewMode) {
        applyMode();
      }
      if (state.lists !== prev.lists
       || state.activeList !== prev.activeList
       || state.notes !== prev.notes
       || state.activeNote !== prev.activeNote
       || state.lang !== prev.lang) {
        refreshDropdown();
        renderLibrary();
      }
    });

    // Initial render
    applyMode();
  }

  // ─── Mode switching ──────────────────────────────────────────────────────
  function setMode(mode) {
    var state = window.getState();
    if (state.viewMode === mode) return;

    if (mode === 'privacy') rememberPrivacyReturnMode(state.viewMode);

    // Save the current grid into its list before leaving Lists mode
    if (state.viewMode === 'lists' && typeof window.serializeGrid === 'function') {
      var lists = Object.assign({}, state.lists);
      if (state.activeList) {
        lists[state.activeList] = window.serializeGrid();
        window.setState({ lists: lists });
      }
    }

    // Update state layout keys
    if (mode === 'notes') {
      var lastNote = state.activeNote;
      var noteExists = lastNote && lastNote in state.notes;
      var targetNote = noteExists ? lastNote : Object.keys(state.notes)[0];
      window.setState({
        viewMode: 'notes',
        noteActive: !!targetNote,
        activeNote: targetNote || null
      });
    } else {
      window.setState({
        viewMode: mode,
        noteActive: false
      });
    }

    applyMode();
  }

  function applyMode() {
    var state = window.getState();
    var mode = state.viewMode || 'lists';

    document.documentElement.setAttribute('data-view-mode', mode);
    document.body.setAttribute('data-view-mode', mode);

    document.querySelectorAll('.seg-btn[data-mode]').forEach(function (b) {
      if (b.dataset.mode) {
        b.classList.toggle('active', b.dataset.mode === mode);
      }
    });

    if (mode !== 'analytics' && mode !== 'governance') {
      refreshDropdown();
    }
    syncMobileNav();
    renderLibrary();

    if (typeof window.updateCharCount === 'function') window.updateCharCount();
  }

  // ─── Dropdown ────────────────────────────────────────────────────────────
  function refreshDropdown() {
    var state = window.getState();
    var mode = state.viewMode || 'lists';

    if (!viewSelect) return;
    viewSelect.replaceChildren();

    if (mode === 'lists') {
      var listNames = Object.keys(state.lists || {});
      listNames.forEach(function (name) {
        var op = document.createElement('option');
        op.value = name;
        op.textContent = (window.getDisplayName) ? window.getDisplayName(name, 'lists') : name;
        viewSelect.appendChild(op);
      });

      viewSelect.value = state.activeList && state.activeList in state.lists
        ? state.activeList
        : (listNames[0] || '');

    } else if (mode === 'notes') {
      var noteNames = Object.keys(state.notes || {});
      noteNames.forEach(function (name) {
        var op = document.createElement('option');
        op.value = name;
        op.textContent = (window.getDisplayName) ? window.getDisplayName(name, 'notes') : name;
        viewSelect.appendChild(op);
      });

      viewSelect.value = state.activeNote && state.activeNote in state.notes
        ? state.activeNote
        : (noteNames[0] || '');
    }

    buildCustom();
    renderLibrary();
  }

  function onDropdownChange() {
    var name = viewSelect.value;
    var state = window.getState();

    if (state.viewMode === 'lists') {
      if (!name || !(name in state.lists)) return;
      if (name === state.activeList) return;

      var lists = Object.assign({}, state.lists);
      if (state.activeList && typeof window.serializeGrid === 'function') {
        lists[state.activeList] = window.serializeGrid();
      }

      window.setState({
        lists: lists,
        activeList: name,
        rows: window.parseList ? window.parseList(lists[name]) : []
      });

      if (typeof window.__gridRerender__ === 'function') window.__gridRerender__();
      if (typeof window.updateCharCount === 'function') window.updateCharCount();
      if (typeof window.syncStartTestButton === 'function') window.syncStartTestButton();

    } else if (state.viewMode === 'notes') {
      if (!name || !(name in state.notes)) return;

      window.setState({
        noteActive: true,
        activeNote: name
      });
    }
  }

  // Force dropdown to update text when language changes
  window.addEventListener('language-changed', function() {
    refreshDropdown();
    syncMobileNav();
    renderLibrary();
  });

  window.initWorkspaceToggle = initWorkspaceToggle;
  window.setViewMode = setMode;
})();