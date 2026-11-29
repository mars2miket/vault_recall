/**
 * notes.js — classic script.
 * Manages note textarea, note mode, and note CRUD.
 */
(function () {
  'use strict';

  var RESULTS_KEY = '__TEST_RESULTS__';
  var noteArea, noteResizer, workspace;

  function t(key, fallback) {
    var v = (window.__i18n__ && window.__i18n__.t) ? window.__i18n__.t(key) : null;
    return (v && v !== key) ? v : fallback;
  }
  function say(msg) {
    if (typeof window.showAlert === 'function') window.showAlert('', msg); else alert(msg);
  }
  function ask(title, msg, def, cb) {
    if (typeof window.showPrompt === 'function') { window.showPrompt(title, msg, def, cb); return; }
    var raw = window.prompt(msg, def);
    if (raw !== null) cb(raw);
  }

  function initNotes() {
    noteArea    = document.getElementById('note-area');
    noteResizer = document.getElementById('note-resizer');
    workspace   = document.querySelector('.input-workspace');

    window.subscribe(function (state, prev) {
      if (state.notes !== prev.notes
       || state.activeNote !== prev.activeNote
       || state.noteActive !== prev.noteActive
       || state.viewMode !== prev.viewMode) {
        applyNoteMode();
      }
    });

    if (noteArea)    noteArea.addEventListener('input', onNoteInput);
    if (noteResizer) initResize();

    var savedH = window.storage.get('noteHeight', null);
    if (noteArea && savedH) noteArea.style.height = savedH + 'px';

    window.addEventListener('resize', clampNoteHeight);
    window.addEventListener('orientationchange', function () { setTimeout(clampNoteHeight, 200); });
    setTimeout(clampNoteHeight, 0);

    // Bootstrap: modeled exactly after the safe lists.js pattern (skip while cloud hydration is pending)
    var st = window.getState();
    var savedActiveNote = window.storage.get('activeNote', null);
    if (document.documentElement.classList.contains('cloud-loading')) {
      // Cloud hydration will populate notes and restore __bootActiveNote
    } else

    if (Object.keys(st.notes || {}).length === 0) {
      var defaultNote = '__DEFAULT_NOTE__';
      var seededNotes = {};
      seededNotes[defaultNote] = 'Click Play to hear your notes read aloud.';
      window.setState({
        notes: seededNotes,
        activeNote: defaultNote,
        noteActive: false
      });
    } else if (savedActiveNote && savedActiveNote in st.notes) {
      if (st.activeNote !== savedActiveNote) {
        window.setState({ activeNote: savedActiveNote });
      }
    } else if (!st.activeNote || !(st.activeNote in st.notes)) {
      var first = Object.keys(st.notes)[0];
      window.setState({ activeNote: first });
    }

    window.noteActions = {
      create: onNewNote,
      rename: onRenameNote,
      remove: onDeleteNote
    };

    applyNoteMode();
  }

  // Keep at least 12% of the viewport free below the note area (mobile + desktop)
  function maxNoteHeight() {
    var rect = noteArea.getBoundingClientRect();
    var bottomBuffer = window.innerHeight * 0.12;
    return Math.max(80, window.innerHeight - rect.top - bottomBuffer);
  }

  function clampNoteHeight() {
    if (!noteArea || !noteArea.offsetParent) return; // hidden (not in notes view)
    var max = maxNoteHeight();
    if (noteArea.getBoundingClientRect().height > max) {
      noteArea.style.height = Math.floor(max) + 'px';
    }
  }

  function applyNoteMode() {
    var state = window.getState();
    var inNotesView = state.viewMode === 'notes';
    if (inNotesView) setTimeout(clampNoteHeight, 0);

    if (noteArea) {
      noteArea.readOnly = (state.activeNote === RESULTS_KEY);
      if (state.activeNote && state.notes[state.activeNote] !== undefined) {
        if (noteArea.value !== state.notes[state.activeNote]) {
          noteArea.value = state.notes[state.activeNote] || '';
        }
      } else {
        noteArea.value = '';
      }
    }
  }

  // ─── New / Rename / Delete ───────────────────────────────────────────────
  function onNewNote() {
    ask(t('newNote', 'New note'), t('promptNewNote', 'New note name:'), '', function (raw) {
      var name = raw.trim();
      if (!name) return;

      var state = window.getState();
      if (name in state.notes) { say(t('errNoteExists', 'A note with that name already exists.')); return; }

      var notes = Object.assign({}, state.notes);
      notes[name] = '';

      window.setState({ notes: notes });
      if (typeof window.setViewMode === 'function') window.setViewMode('notes');
      window.setState({ activeNote: name, noteActive: true });
    });
  }

  function onRenameNote() {
    var state = window.getState();
    if (!state.activeNote) { say(t('errSelectNote', 'Select a note first.')); return; }
    if (state.activeNote === RESULTS_KEY) { say(t('errNoteLocked', 'This note is locked and cannot be edited, renamed, or deleted.')); return; }

    var current = state.activeNote;
    var shown = (typeof window.getDisplayName === 'function') ? window.getDisplayName(current, 'notes') : current;
    ask(t('renameNote', 'Rename note'), t('promptRenameNote', 'Rename note:'), shown, function (raw) {
      var name = raw.trim();
      var st = window.getState();
      if (!name || name === current) return;
      if (name in st.notes) { say(t('errNoteExists', 'A note with that name already exists.')); return; }

      var notes = {};
      Object.keys(st.notes).forEach(function (k) {
        notes[k === current ? name : k] = st.notes[k];
      });

      window.setState({ notes: notes, activeNote: name });
    });
  }


  function onDeleteNote() {
    var state = window.getState();
    if (!state.activeNote) { say(t('errSelectNote', 'Select a note first.')); return; }
    if (state.activeNote === RESULTS_KEY) { say(t('errNoteLocked', 'This note is locked and cannot be edited, renamed, or deleted.')); return; }

    var target = state.activeNote;
    var doDelete = function () {
      var notes = Object.assign({}, state.notes);
      delete notes[target];
      var nextActive = Object.keys(notes)[0] || null;

      window.setState({ notes: notes, activeNote: nextActive, noteActive: !!nextActive });
    };

    if (typeof window.showConfirm === 'function') {
      window.showConfirm(
        t('deleteNote', 'Delete note'),
                t('deleteConfirmMsg', 'Delete "{name}"? This cannot be undone.').replace('{name}', (typeof window.getDisplayName === 'function') ? window.getDisplayName(target, 'notes') : target),
        t('deleteBtn', 'Delete'),
        doDelete
      );
    } else if (window.confirm('Delete "' + target + '"?')) {
      doDelete();
    }
  }

  // ─── Input ───────────────────────────────────────────────────────────────
  function onNoteInput() {
    var state = window.getState();
    if (!state.activeNote || state.activeNote === RESULTS_KEY) return;

    var notes = Object.assign({}, state.notes);
    notes[state.activeNote] = noteArea.value;

    window.setState({ notes: notes });
    if (typeof window.updateCharCount === 'function') window.updateCharCount();
  }

  // ─── Resizer ─────────────────────────────────────────────────────────────
  function initResize() {
    noteResizer.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      noteResizer.setPointerCapture(e.pointerId);
      var startY = e.clientY;
      var startH = noteArea.getBoundingClientRect().height;
      noteResizer.classList.add('resizing');

      function onMove(e2) {
        var newHeight = Math.max(80, startH + (e2.clientY - startY));
        noteArea.style.height = Math.min(newHeight, maxNoteHeight()) + 'px';
      }

      function onUp(e2) {
        noteResizer.classList.remove('resizing');
        window.storage.set('noteHeight', Math.round(noteArea.getBoundingClientRect().height));
        noteResizer.releasePointerCapture(e2.pointerId);
        noteResizer.removeEventListener('pointermove', onMove);
        noteResizer.removeEventListener('pointerup', onUp);
      }
      noteResizer.addEventListener('pointermove', onMove);
      noteResizer.addEventListener('pointerup', onUp);
    });
  }

  window.initNotes = initNotes;
})();