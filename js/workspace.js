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
      item.addEventListener('click', function (e) {
        // Nav items are links now: modified clicks open a new tab
        // untouched; plain clicks keep the in-place mode switch.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
        if (item.dataset.mode) e.preventDefault();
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
  // Collapsed-folder state is per account: a shared key let one
  // account's sign-out/guest render and another account's folders
  // overwrite each other, so folders came back open after sign-in.
  // Legacy shared key is migrated once into the current account.
  function collapsedStorageKey(){
    var u = window.cloudSync && window.cloudSync.getUser && window.cloudSync.getUser();
    return 'vault-recall:collapsedFolders:' + (u && u.id ? u.id : 'guest');
  }
  function collapsedFolderKeys(){
    try{
      var key = collapsedStorageKey();
      var raw = localStorage.getItem(key);
      if (raw === null) {
        var legacy = localStorage.getItem('vault-recall:collapsedFolders');
        if (legacy !== null) { localStorage.setItem(key, legacy); raw = legacy; }
      }
      return new Set(JSON.parse(raw || '[]'));
    }catch(e){return new Set();}
  }
  function saveCollapsedFolderKeys(s){try{localStorage.setItem(collapsedStorageKey(),JSON.stringify(Array.from(s)));}catch(e){}}
  function folderKey(kind,f){return kind+':'+String(f.name||'').toLowerCase();}
  function folderSvg(){var s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('class','library-folder-svg');s.setAttribute('aria-hidden','true');var path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d','M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z');path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');path.setAttribute('stroke-width','1.8');s.appendChild(path);return s;}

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

  function folderModal(title, bodyText, inputValue, confirmText, onConfirm, extraCheckboxText) {
    var old=document.getElementById('folder-modal'); if(old)old.remove();
    var overlay=document.createElement('div');overlay.id='folder-modal';overlay.className='folder-modal-overlay';
    var box=document.createElement('div');box.className='folder-modal';
    var h=document.createElement('h3');h.textContent=title;box.appendChild(h);
    if(bodyText){var p=document.createElement('p');p.textContent=bodyText;box.appendChild(p);}
    var input=null; if(inputValue!==null){input=document.createElement('input');input.value=inputValue||'';input.className='folder-modal-input';box.appendChild(input);}
    var extra=null; if(extraCheckboxText){var label=document.createElement('label');extra=document.createElement('input');extra.type='checkbox';label.appendChild(extra);label.appendChild(document.createTextNode(' '+extraCheckboxText));box.appendChild(label);}
    var actions=document.createElement('div');actions.className='folder-modal-actions';
    var cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancel';cancel.addEventListener('click',function(){overlay.remove();});
    var confirm=document.createElement('button');confirm.type='button';confirm.textContent=confirmText;confirm.addEventListener('click',async function(){var ok=await onConfirm(input?input.value:'',extra?extra.checked:false);if(ok!==false)overlay.remove();});
    actions.appendChild(cancel);actions.appendChild(confirm);box.appendChild(actions);overlay.appendChild(box);document.body.appendChild(overlay);
    if(input){input.focus();input.select();input.addEventListener('keydown',function(e){if(e.key==='Enter')confirm.click();if(e.key==='Escape')overlay.remove();});}
  }
  // AI deck-review badges (slice 2): own latest status per deck title via
  // security-definer RPC. No badge when unreviewed. Guests get nothing:
  // the RPC returns no rows without a signed-in user.
  var aiReviewStatuses = {}; // deck title -> {status, priority, created_at}
  var aiReviewFetchedAt = 0;
  var aiReviewFetching = false;
  function refreshAiReviewStatuses() {
    var now = Date.now();
    if (aiReviewFetching || now - aiReviewFetchedAt < 30000) return;
    var c = window.supabaseClient;
    if (!c || typeof c.rpc !== 'function') return;
    try { var _auth = JSON.parse(localStorage.getItem('vault-recall:supabase-auth') || 'null'); if (!_auth || !_auth.access_token) return; } catch (e) { return; }
    aiReviewFetching = true;
    c.rpc('get_my_ai_deck_review_statuses').then(function (res) {
      aiReviewFetching = false;
      aiReviewFetchedAt = Date.now();
      if (res.error || !Array.isArray(res.data)) return;
      var next = {};
      res.data.forEach(function (r) { if (r && r.deck_title) next[r.deck_title] = r; });
      aiReviewStatuses = next;
      renderLibrary();
    }).catch(function () { aiReviewFetching = false; aiReviewFetchedAt = Date.now(); });
  }
  window.addEventListener('ai-deck-review-submitted', function () {
    aiReviewFetchedAt = 0; refreshAiReviewStatuses();
  });
  function aiReviewBadge(item) {
    var r = aiReviewStatuses[item.display] || aiReviewStatuses[item.name];
    if (!r) return null;
    if (r.status === 'pending_human' && r.priority === 'high') {
      return { cls: 'ai-review-badge-priority', text: 'Priority review', sub: 'Wide gap in AI panel review' };
    }
    if (r.status === 'pending_human') {
      return { cls: 'ai-review-badge-pending', text: 'Pending human', sub: 'AI reviewed \u00b7 awaiting human' };
    }
    if (r.status === 'ai_consensus' || r.status === 'decided' || r.status === 'shadow') {
      var d = r.created_at ? new Date(r.created_at) : null;
      var when = d && !isNaN(d) ? ' \u00b7 ' + d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
      return { cls: 'ai-review-badge-reviewed', text: 'AI reviewed', sub: 'AI reviewed' + when };
    }
    return null; // blocked_deterministic / superseded: no badge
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
    if (mode === 'lists') refreshAiReviewStatuses();
    var org = window.libraryOrg ? window.libraryOrg.load() : { folders: [], decks: {}, notes: {} };
    var kind = mode === 'notes' ? 'note' : 'deck';
    {var collapsed=collapsedFolderKeys();org.folders.filter(function(f){return f.kind===kind;}).forEach(function(f){if(!collapsed.has(folderKey(kind,f)))libraryExpandedFolders.add(folderKey(kind,f));else libraryExpandedFolders.delete(folderKey(kind,f));});}
    var addSlot=document.getElementById('library-add-folder-slot');
    if(addSlot && !addSlot.firstChild){var add=document.createElement('button');add.type='button';add.className='library-add-folder';add.title='New folder';add.setAttribute('aria-label','New folder');var icon=document.createElement('span');icon.className='library-folder-icon';icon.appendChild(folderSvg());var plus=document.createElement('span');plus.className='library-folder-plus';plus.textContent='+';icon.appendChild(plus);add.appendChild(icon);add.addEventListener('click',function(){var nf=document.getElementById('library-new-folder');if(nf)nf.click();});addSlot.appendChild(add);}
    var selectRow=document.querySelector('.library-select-row');
    if(selectRow&&!document.getElementById('library-new-item')){var nb=document.createElement('button');nb.id='library-new-item';nb.type='button';nb.className='library-new-item';nb.addEventListener('click',function(){var b=document.getElementById('mgmt-new-btn');if(b)b.click();});selectRow.insertBefore(nb,addSlot);}
    var newItemBtn=document.getElementById('library-new-item');if(newItemBtn)newItemBtn.textContent=mode==='notes'?'+ New note':'+ New deck';
    var moveChoices=document.getElementById('library-move-choices');
    if(moveChoices && !moveChoices.hidden && librarySelected.size > 0){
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
    {var canonFolder=function(f){if(!f)return null;return org.folders.find(function(x){return x.kind===kind&&x.name.toLowerCase()===String(f.name||'').toLowerCase();})||f;};
    var folderOf=function(it){var o=window.libraryOrg?window.libraryOrg.getItem(kind,it.name):{};return canonFolder(it.folderOnly||org.folders.find(function(f){return f.id===o.folder_id;}));};
    var sortKey=function(it){var f=folderOf(it);if(!f)return [1,'','0','',it.display.toLowerCase()];var parent=f.parent_id?canonFolder(org.folders.find(function(x){return x.id===f.parent_id&&x.kind===kind;})):null;if(parent)return [0,parent.name.toLowerCase(),'1',f.name.toLowerCase(),it.folderOnly?'':it.display.toLowerCase()];return [0,f.name.toLowerCase(),'0','',it.folderOnly?'':it.display.toLowerCase()];};
    items.sort(function(a,b){var ka=sortKey(a),kb=sortKey(b);for(var i=0;i<ka.length;i++){var c=(typeof ka[i]==='number')?ka[i]-kb[i]:ka[i].localeCompare(kb[i]);if(c)return c;}return 0;});}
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
      var itemOrg2=window.libraryOrg?window.libraryOrg.getItem(kind,item.name):{};var _rawFolder=item.folderOnly||org.folders.find(function(f){return f.id===itemOrg2.folder_id;});var itemFolder=_rawFolder?(org.folders.find(function(f){return f.kind===kind&&f.name.toLowerCase()===String(_rawFolder.name||'').toLowerCase();})||_rawFolder):null;
      var parentFolder=itemFolder&&itemFolder.parent_id?org.folders.find(function(x){return x.id===itemFolder.parent_id&&x.kind===kind;}):null;var parentCollapsed=parentFolder&&!libraryExpandedFolders.has(folderKey(kind,parentFolder));if(itemFolder&&!parentCollapsed&&itemFolder.id!==lastFolder){lastFolder=itemFolder.id;var gh=document.createElement('button');gh.type='button';gh.className='library-folder-heading'+(itemFolder.parent_id?' library-folder-nested':'');var tri=document.createElement('span');tri.className='library-folder-triangle';tri.textContent=libraryExpandedFolders.has(folderKey(kind,itemFolder))?'▾':'▸';gh.appendChild(tri);gh.appendChild(folderSvg());var fname=document.createElement('span');fname.className='library-folder-name';fname.textContent=itemFolder.name;gh.appendChild(fname);gh.addEventListener('click',function(){var key=folderKey(kind,itemFolder);var collapsed=collapsedFolderKeys();if(libraryExpandedFolders.has(key)){libraryExpandedFolders.delete(key);collapsed.add(key);}else{libraryExpandedFolders.add(key);collapsed.delete(key);}saveCollapsedFolderKeys(collapsed);renderLibrary();});var wrap=document.createElement('div');wrap.className='library-folder-heading-row';wrap.appendChild(gh);var menu=document.createElement('button');menu.type='button';menu.className='library-folder-menu';menu.textContent='⋯';menu.setAttribute('aria-label','Folder options');menu.addEventListener('click',function(){folderModal(itemFolder.name,'',null,'Rename',async function(){return false;});var box=document.querySelector('#folder-modal .folder-modal');var actions=box.querySelector('.folder-modal-actions');var del=document.createElement('button');del.type='button';del.textContent='Delete';del.addEventListener('click',function(){document.getElementById('folder-modal').remove();var count=items.filter(function(it){var o=window.libraryOrg?window.libraryOrg.getItem(kind,it.name):{};var f=org.folders.find(function(x){return x.id===o.folder_id;});return f&&f.name.toLowerCase()===itemFolder.name.toLowerCase();}).length;folderModal('Delete folder?','Delete '+itemFolder.name+'? Its files will become unfiled, not deleted.',null,'Delete folder',async function(_v,deleteFiles){var org2=window.libraryOrg.load();var ids=org2.folders.filter(function(f){return f.kind===kind&&f.name.toLowerCase()===itemFolder.name.toLowerCase();}).map(function(f){return f.id;});for(var id of ids){if(window.cloudSync&&window.cloudSync.deleteFolder)await window.cloudSync.deleteFolder(kind,id,deleteFiles);}var bucket=kind==='deck'?org2.decks:org2.notes;Object.keys(bucket).forEach(function(name){if(ids.indexOf(bucket[name].folder_id)!==-1){if(deleteFiles){var st=window.getState();var src=kind==='deck'?Object.assign({},st.lists):Object.assign({},st.notes);delete src[name];window.setState(kind==='deck'?{lists:src}:{notes:src});delete bucket[name];}else bucket[name].folder_id=null;}});org2.folders=org2.folders.filter(function(f){return ids.indexOf(f.id)===-1;});window.libraryOrg.save(org2);renderLibrary();},'Also delete '+count+' files inside');});actions.insertBefore(del,actions.firstChild);var moveBtn=document.createElement('button');moveBtn.type='button';moveBtn.textContent='Move folder';moveBtn.addEventListener('click',function(){document.getElementById('folder-modal').remove();folderModal('Move folder','Move '+itemFolder.name+' into:',null,'Top level',async function(){var org2=window.libraryOrg.load();org2.folders.filter(function(f){return f.kind===kind&&f.name.toLowerCase()===itemFolder.name.toLowerCase();}).forEach(async function(f){f.parent_id=null;if(window.cloudSync&&window.cloudSync.moveFolder)await window.cloudSync.moveFolder(f.id,null);});window.libraryOrg.save(org2);renderLibrary();});var box2=document.querySelector('#folder-modal .folder-modal');var acts=box2.querySelector('.folder-modal-actions');org.folders.filter(function(f){return f.kind===kind&&f.name.toLowerCase()!==itemFolder.name.toLowerCase()&&!f.parent_id;}).forEach(function(dest){var b=document.createElement('button');b.type='button';b.textContent='📁 '+dest.name;b.addEventListener('click',async function(){var org2=window.libraryOrg.load();var targets=org2.folders.filter(function(f){return f.kind===kind&&f.name.toLowerCase()===itemFolder.name.toLowerCase();});await Promise.all(targets.map(async function(f){f.parent_id=dest.id;if(window.cloudSync&&window.cloudSync.moveFolder)await window.cloudSync.moveFolder(f.id,dest.id);}));window.libraryOrg.save(org2);document.getElementById('folder-modal').remove();renderLibrary();});acts.insertBefore(b,acts.firstChild);});});actions.insertBefore(moveBtn,actions.firstChild);var renameBtn=actions.lastChild;renameBtn.addEventListener('click',function(){document.getElementById('folder-modal').remove();folderModal('Rename folder','',itemFolder.name,'Rename',async function(value){var name=value.trim();if(!name)return false;var org2=window.libraryOrg.load();if(org2.folders.some(function(f){return f.kind===kind&&f.id!==itemFolder.id&&f.name.toLowerCase()===name.toLowerCase();})){window.alert('Folder already exists');return false;}var ids=org2.folders.filter(function(f){return f.kind===kind&&f.name.toLowerCase()===itemFolder.name.toLowerCase();});for(var f of ids){if(window.cloudSync&&window.cloudSync.renameFolder)await window.cloudSync.renameFolder(f.id,name);f.name=name;}window.libraryOrg.save(org2);libraryExpandedFolders.add(folderKey(kind,{name:name}));var _c=collapsedFolderKeys();_c.delete(folderKey(kind,{name:name}));saveCollapsedFolderKeys(_c);renderLibrary();});});});wrap.appendChild(menu);list.appendChild(wrap);} if(item.folderOnly) return; if(parentCollapsed) return; if(itemFolder&&!libraryExpandedFolders.has(folderKey(kind,itemFolder))) return;
      var row = document.createElement('div');
      row.className = 'library-item' + (item.name === active ? ' active' : '') + (itemFolder ? ' library-item-indented' : '') + (parentFolder ? ' library-item-nested' : '');

      // Deck/note tiles are real links (right-click / ctrl-click
      // opens that item in a new tab via its hash route); plain
      // clicks keep the in-place pick below.
      var main = document.createElement('a');
      main.href = (mode === 'notes' ? '#/notes/' : '#/decks/') +
        encodeURIComponent(item.name);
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
      var aiBadge = mode === 'lists' ? aiReviewBadge(item) : null;
      if (aiBadge) {
        var aiSub = document.createElement('span');
        aiSub.className = 'library-item-ai-sub';
        aiSub.textContent = aiBadge.sub;
        main.appendChild(aiSub);
      }
      if (item.snippet && !item.titleMatch) {
        var snip = document.createElement('span');
        snip.className = 'library-item-snippet';
        snip.textContent = item.snippet;
        main.appendChild(snip);
      }
      main.addEventListener('click', function (e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
        e.preventDefault();
        pickLibraryItem(mode, item.name);
      });
      if (librarySelectMode) {
        var check = document.createElement('input');
        check.type = 'checkbox'; check.className = 'library-select-check'; check.checked = librarySelected.has(item.name);
        check.setAttribute('aria-label', 'Select ' + item.display);
        check.addEventListener('change', function () { check.checked ? librarySelected.add(item.name) : librarySelected.delete(item.name); if (window.__syncBulkMove) window.__syncBulkMove(); });
        row.appendChild(check);
      }
      row.appendChild(main);
      if (aiBadge) {
        var badgeEl = document.createElement('span');
        badgeEl.className = 'ai-review-badge ' + aiBadge.cls;
        badgeEl.textContent = aiBadge.text;
        row.appendChild(badgeEl);
      }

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
    if(window.innerWidth<=700){var sb=document.getElementById('library-sidebar');if(sb)sb.classList.add('library-collapsed');}
    renderLibrary();
  }

  function initLibrary() {
    var head=document.querySelector('.library-head'); var mobileNav=document.getElementById('mobile-nav'); if(head&&mobileNav&&window.innerWidth<=700){head.appendChild(mobileNav);var sb0=document.getElementById('library-sidebar');if(sb0)sb0.classList.remove('library-collapsed');document.querySelectorAll('.mobile-nav-item').forEach(function(item){item.addEventListener('click',function(){var sb=document.getElementById('library-sidebar');if(sb)sb.classList.remove('library-collapsed');});});}
    {var vr=document.querySelector('.view-row');var at=document.getElementById('active-item-title');var mg=document.getElementById('mgmt-menu-btn');if(vr&&at&&mg)vr.insertBefore(at,mg);}
    var navBtn2=document.getElementById('mobile-nav-btn'); var mgmtBtn=document.getElementById('mgmt-menu-btn');
    if(navBtn2)navBtn2.addEventListener('click',function(){var g=document.getElementById('mgmt-group');if(g)g.classList.remove('open');});
    if(mgmtBtn)mgmtBtn.addEventListener('click',function(){var m=document.getElementById('mobile-nav-menu');if(m){m.classList.remove('open');m.style.display='';}});
    var mgmtGroup=document.getElementById('mgmt-group'); if(mgmtGroup&&!document.getElementById('mgmt-rename-btn')){var rb=document.createElement('button');rb.id='mgmt-rename-btn';rb.className='mgmt-btn';rb.type='button';rb.textContent='Rename';rb.addEventListener('click',function(){var pen=document.querySelector('.library-item.active .library-rename')||document.querySelector('.library-rename');if(pen)pen.click();});mgmtGroup.insertBefore(rb,mgmtGroup.firstChild);}
    setInterval(function(){var mode=window.getState().viewMode;var libraryMode=mode==='lists'||mode==='notes';var sb=document.getElementById('library-sidebar');if(sb)sb.classList.toggle('library-hidden-view',!libraryMode);var vr=document.querySelector('.view-row');if(vr)vr.style.display=libraryMode?'flex':'none';},250);
    var libTitle=document.getElementById('library-title'); if(libTitle)libTitle.addEventListener('click',function(){if(window.innerWidth<=700){var sb=document.getElementById('library-sidebar');if(sb)sb.classList.toggle('library-collapsed');}});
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
      var name = await new Promise(function(resolve){folderModal('New Folder','', '', 'Create', function(value){resolve(value);});});
      if (!name || !name.trim()) return;
      var state = window.getState(); var kind = state.viewMode === 'notes' ? 'note' : 'deck';
      var existingOrg = window.libraryOrg ? window.libraryOrg.load() : { folders: [] };
      var folder = existingOrg.folders.find(function (f) { return f.kind === kind && f.name.toLowerCase() === name.trim().toLowerCase(); }) || null; if(folder){window.alert('Folder already exists');return;}
      if (!folder && window.cloudSync && window.cloudSync.isAuthenticated() && window.cloudSync.createFolder) folder = await window.cloudSync.createFolder(kind, name);
      if (!folder && window.libraryOrg) folder = window.libraryOrg.createFolder(kind, name);
      if (folder && window.libraryOrg) {
        var org = window.libraryOrg.load();
        if (!org.folders.some(function (f) { return f.id === folder.id; })) { org.folders.push(folder); window.libraryOrg.save(org); }
        libraryExpandedFolders.add(folderKey(kind,folder));var _c2=collapsedFolderKeys();_c2.delete(folderKey(kind,folder));saveCollapsedFolderKeys(_c2);
      }
      renderLibrary();
    });
    var selectModeBtn = document.getElementById('library-select-mode');
    if (selectModeBtn) selectModeBtn.addEventListener('click', function () {
      librarySelectMode = !librarySelectMode;
      if (!librarySelectMode) librarySelected.clear();
      if (window.__syncBulkMove) window.__syncBulkMove();
      selectModeBtn.textContent = librarySelectMode ? 'Organize Off' : 'Organize';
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
      librarySelected.clear(); if (window.__syncBulkMove) window.__syncBulkMove(); renderLibrary();
    }
    window.__bulkPatch = bulkPatch;
    var bulkMove = document.getElementById('library-bulk-move');
    function syncBulkMove(){
      if (!bulkMove) return;
      bulkMove.disabled = librarySelected.size === 0;
      bulkMove.setAttribute('aria-disabled', String(librarySelected.size === 0));
      if (librarySelected.size === 0) {
        var choices = document.getElementById('library-move-choices');
        if (choices) choices.hidden = true;
      }
    }
    window.__syncBulkMove = syncBulkMove;
    if (bulkMove) bulkMove.addEventListener('click', function () {
      if (librarySelected.size === 0) { syncBulkMove(); return; }
      var choices=document.getElementById('library-move-choices');
      if(choices){choices.hidden=!choices.hidden; renderLibrary();}
    });
    syncBulkMove();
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
    window.addEventListener('cloud-hydrated', renderLibrary);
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
      btn.addEventListener('click', function (e) {
        if (btn.id === 'qbank-open-btn') return; // handled by qbank.js
        // Nav items are links now: modified clicks open a new tab
        // untouched; plain clicks keep the in-place mode switch
        // (main.js syncs the hash), so no anchor navigation.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
        e.preventDefault();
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