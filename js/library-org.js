(function () {
  'use strict';
  var KEY = 'libraryOrganization';
  function empty() { return { folders: [], tags: [], decks: {}, notes: {} }; }
  function load() {
    var value = window.storage && window.storage.get(KEY, null);
    return value && typeof value === 'object' ? Object.assign(empty(), value) : empty();
  }
  function save(value) { if (window.storage) window.storage.set(KEY, value); return value; }
  function id() { return window.crypto && crypto.randomUUID ? crypto.randomUUID() : 'local-' + Date.now() + '-' + Math.random().toString(16).slice(2); }
  function createFolder(kind, name, parentId) {
    var state = load();
    var folder = { id: id(), kind: kind, name: String(name || '').trim().slice(0, 80), parent_id: parentId || null };
    if (!folder.name) return null;
    state.folders.push(folder); save(state); return folder;
  }
  function setItem(kind, name, patch) {
    var state = load(); var bucket = kind === 'deck' ? state.decks : state.notes;
    bucket[name] = Object.assign({ folder_id: null, tags: [], is_favorite: false, archived_at: null }, bucket[name] || {}, patch || {});
    save(state); return bucket[name];
  }
  function getItem(kind, name) {
    var state = load(); var bucket = kind === 'deck' ? state.decks : state.notes;
    return bucket[name] || { folder_id: null, tags: [], is_favorite: false, archived_at: null };
  }
  window.libraryOrg = { load: load, save: save, createFolder: createFolder, setItem: setItem, getItem: getItem };
})();
