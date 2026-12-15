/**
 * grid.js — classic script.
 * Editable spreadsheet grid: contenteditable cells, masking, paste, delete.
 */
(function () {
  'use strict';

  var MASK_CLASS = 'recall-word';
  var HIDDEN_CLASS = 'col-hidden';
  var HIDDEN_ACTIVE_HEADER = 'col-hidden-active';

  var container = null;

  function t(key, fb) {
    var v = (window.__i18n__ && window.__i18n__.t) ? window.__i18n__.t(key) : null;
    return (v && v !== key) ? v : fb;
  }

  function initGrid() {
    container = document.getElementById('spreadsheet-container');
    if (!container) return;

    renderAll();

    container.addEventListener('input', onInput);
    container.addEventListener('paste', onPaste);
    container.addEventListener('focusin', onFocusIn);
    container.addEventListener('focusout', onFocusOut);

    container.querySelectorAll('.header-cell .header-label').forEach(function (label) {
      label.addEventListener('click', function () {
        toggleColumnHide(label.dataset.col);
      });
    });

    initRowDelete();

    var externalRowChange = false;

    window.subscribe(function (state, prev) {
      if (state.rows !== prev.rows && externalRowChange) renderAll();
      if (state.rows !== prev.rows) {
        updateCharCount();
        syncStartTestButton();
      }
      if (state.colHidden !== prev.colHidden) applyMaskAll();
      if (state.lang !== prev.lang) syncStartTestButton();
      if (state.examReverse !== prev.examReverse) syncStartTestButton();
    });

    window.addEventListener('language-changed', syncStartTestButton);

    window.__gridRerender__ = function () {
      externalRowChange = true;
      renderAll();
      externalRowChange = false;
    };

    updateCharCount();
    syncStartTestButton();

    window.updateCharCount = updateCharCount;
    window.syncStartTestButton = syncStartTestButton;
  }

  // ─── Rendering ───────────────────────────────────────────────────────────
  function renderAll() {
    if (!container) return;

    container.querySelectorAll('.data-cell').forEach(function (c) { c.remove(); });

    var rows = (window.getState().rows || []).slice();

    while (rows.length > 0) {
      var last = rows[rows.length - 1];
      if (!last.a.trim() && !last.b.trim()) rows.pop();
      else break;
    }

    rows.push({ a: '', b: '' });

    rows.forEach(function (row, i) {
      createRowCells(i + 1, row.a || '', row.b || '');
    });

    applyMaskAll();
  }

  function createRowCells(rowNum, valA, valB) {
    var cellA = document.createElement('div');
    cellA.className = 'cell data-cell';
    cellA.contentEditable = 'true';
    cellA.dataset.row = rowNum;
    cellA.dataset.col = 'A';
    cellA.textContent = valA;

    var cellB = document.createElement('div');
    cellB.className = 'cell data-cell';
    cellB.contentEditable = 'true';
    cellB.dataset.row = rowNum;
    cellB.dataset.col = 'B';
    cellB.textContent = valB;

    container.appendChild(cellA);
    container.appendChild(cellB);
  }

  // ─── Input handling ──────────────────────────────────────────────────────
  function onInput(e) {
    var cell = e.target;
    if (!cell.classList.contains('data-cell')) return;

    var rowNum = parseInt(cell.dataset.row, 10);
    var maxRow = getMaxRow();
    if (rowNum === maxRow) {
      appendEmptyRow();
    }

    commitToState();
  }

  function onPaste(e) {
    var cell = e.target.closest ? e.target.closest('.data-cell') : e.target;
    if (!cell || !cell.classList.contains('data-cell')) return;
    if (cell.querySelector('.' + MASK_CLASS)) unmaskCell(cell);

    var data = e.clipboardData || window.clipboardData;
    var text = extractClipboardText(data);
    if (!text) return;

    e.preventDefault();
    distributePastedText(cell, text);
  }

  function onFocusIn(e) {
    var cell = e.target;
    if (!cell.classList.contains('data-cell')) return;
    if (cell.querySelector('.' + MASK_CLASS)) {
      unmaskCell(cell);
    }
  }

  function onFocusOut(e) {
    var cell = e.target;
    if (!cell.classList.contains('data-cell')) return;
    if (window.getState().colHidden[cell.dataset.col]) {
      maskCell(cell);
    }
  }

  // ─── Row helpers ─────────────────────────────────────────────────────────
  function getMaxRow() {
    var max = 0;
    container.querySelectorAll('.data-cell[data-col="A"]').forEach(function (c) {
      var n = parseInt(c.dataset.row, 10) || 0;
      if (n > max) max = n;
    });
    return max;
  }

  function appendEmptyRow() {
    var next = getMaxRow() + 1;
    createRowCells(next, '', '');
  }

  // ─── Paste handling ──────────────────────────────────────────────────────
  function extractClipboardText(dataSource) {
    if (!dataSource) return '';
    return (dataSource.getData && (dataSource.getData('text/plain') || dataSource.getData('text'))) || '';
  }

  function selectionOffsetsInCell(cell) {
    var sel = window.getSelection ? window.getSelection() : null;
    var text = cell.textContent || '';
    if (!sel || sel.rangeCount === 0) return { start: text.length, end: text.length };

    var range = sel.getRangeAt(0);
    if (!cell.contains(range.startContainer) || !cell.contains(range.endContainer)) {
      return { start: text.length, end: text.length };
    }

    var preStart = range.cloneRange();
    preStart.selectNodeContents(cell);
    preStart.setEnd(range.startContainer, range.startOffset);

    var preEnd = range.cloneRange();
    preEnd.selectNodeContents(cell);
    preEnd.setEnd(range.endContainer, range.endOffset);

    return { start: preStart.toString().length, end: preEnd.toString().length };
  }

  function setCaretOffset(cell, offset) {
    var sel = window.getSelection ? window.getSelection() : null;
    if (!sel) return;
    var node = cell.firstChild;
    if (!node) {
      node = document.createTextNode('');
      cell.appendChild(node);
    }
    var range = document.createRange();
    range.setStart(node, Math.min(offset, node.length));
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function insertPastedTextAtCaret(targetCell, text) {
    var offsets = selectionOffsetsInCell(targetCell);
    var current = targetCell.textContent || '';
    var next = current.slice(0, offsets.start) + text + current.slice(offsets.end);
    targetCell.textContent = next;
    setCaretOffset(targetCell, offsets.start + text.length);
    if (parseInt(targetCell.dataset.row, 10) === getMaxRow()) appendEmptyRow();
    commitToState();
  }

  function distributePastedText(targetCell, pastedText) {
    if (!targetCell.classList.contains('data-cell')) return;

    var startRow = parseInt(targetCell.dataset.row, 10);
    var startColIndex = targetCell.dataset.col === 'B' ? 1 : 0;
    var lines = pastedText.replace(/\r\n/g, '\n').split('\n');

    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    if (!lines.length) return;

    var isBlockPaste = lines.length > 1 || lines.some(function (line) { return line.indexOf('\t') !== -1; });
    if (!isBlockPaste) {
      insertPastedTextAtCaret(targetCell, lines[0]);
      return;
    }

    var planned = [];
    var overwrites = 0;

    lines.forEach(function (line, i) {
      var rowNum = startRow + i;
      line.split('\t').forEach(function (val, j) {
        var colIndex = startColIndex + j;
        if (colIndex > 1) return;
        var targetLetter = colIndex === 0 ? 'A' : 'B';
        var dest = container.querySelector(
          '.data-cell[data-row="' + rowNum + '"][data-col="' + targetLetter + '"]'
        );
        var nextVal = val.trim();
        planned.push({ rowNum: rowNum, targetLetter: targetLetter, dest: dest, nextVal: nextVal });
        if (dest && dest.textContent.trim() && dest.textContent.trim() !== nextVal) overwrites++;
      });
    });

    if (overwrites > 0) {
      var msg = t('gridPasteOverwriteConfirm', 'Pasting here will replace existing cell text. Continue?');
      if (typeof window.confirm === 'function' && !window.confirm(msg)) return;
    }

    planned.forEach(function (item) {
      var dest = item.dest;
      if (!dest) {
        createRowCells(item.rowNum, '', '');
        dest = container.querySelector(
          '.data-cell[data-row="' + item.rowNum + '"][data-col="' + item.targetLetter + '"]'
        );
      }
      if (dest) dest.textContent = item.nextVal;
    });

    if (getMaxRow() <= startRow + lines.length - 1) appendEmptyRow();
    commitToState();
    var last = planned[planned.length - 1];
    var lastCell = last && container.querySelector(
      '.data-cell[data-row="' + last.rowNum + '"][data-col="' + last.targetLetter + '"]'
    );
    if (lastCell) {
      lastCell.focus();
      setCaretOffset(lastCell, (lastCell.textContent || '').length);
    }
  }

  // ─── Masking ─────────────────────────────────────────────────────────────
  function toggleColumnHide(letter) {
    var state = window.getState();
    var next = Object.assign({}, state.colHidden);
    next[letter] = !next[letter];
    window.setState({ colHidden: next });

    var headerEl = container.querySelector('.header-cell[data-col="' + letter + '"]');
    if (headerEl) {
      headerEl.classList.toggle(HIDDEN_ACTIVE_HEADER, next[letter]);
      var label = headerEl.querySelector('.header-label');
      if (label) {
        var newKey = next[letter] ? ('showCol' + letter) : ('hideCol' + letter);
        label.dataset.i18n = newKey;
        if (window.__i18n__ && typeof window.__i18n__.t === 'function') {
          label.textContent = window.__i18n__.t(newKey);
        }
      }
    }
    applyMaskAll();
  }

  function applyMaskAll() {
    var hidden = window.getState().colHidden;
    ['A', 'B'].forEach(function (letter) {
      var cells = container.querySelectorAll('.data-cell[data-col="' + letter + '"]');
      cells.forEach(function (cell) {
        if (cell === document.activeElement) return;
        if (hidden[letter]) maskCell(cell);
        else unmaskCell(cell);
      });
    });
  }

  function maskCell(cell) {
    var text = cell.textContent || '';
    if (!text) return;

    cell.replaceChildren();
    var tokens = text.split(/(\s+)/);
    tokens.forEach(function (token) {
      if (token === '') return;
      if (/^\s+$/.test(token)) {
        cell.appendChild(document.createTextNode(token));
      } else {
        var span = document.createElement('span');
        span.className = MASK_CLASS + ' ' + HIDDEN_CLASS;
        span.textContent = token;
        cell.appendChild(span);
      }
    });
  }

  function unmaskCell(cell) {
    cell.textContent = cell.textContent;
  }

  // ─── State commit ────────────────────────────────────────────────────────
  function commitToState() {
    var rows = [];
    var maxRow = getMaxRow();

    for (var i = 1; i <= maxRow; i++) {
      var cellA = container.querySelector('.data-cell[data-row="' + i + '"][data-col="A"]');
      var cellB = container.querySelector('.data-cell[data-row="' + i + '"][data-col="B"]');
      rows.push({
        a: cellA ? cellA.textContent : '',
        b: cellB ? cellB.textContent : ''
      });
    }

    while (rows.length > 0) {
      var last = rows[rows.length - 1];
      if (!last.a.trim() && !last.b.trim()) rows.pop();
      else break;
    }
    rows.push({ a: '', b: '' });

    window.setState({ rows: rows });
    updateCharCount();
    syncStartTestButton();
  }

  // ─── Char count + Start Test ─────────────────────────────────────────────
  function updateCharCount() {
    var total = 0;
    var st = window.getState();
    if (st.viewMode === 'notes') {
      var noteArea = document.getElementById('note-area');
      total = noteArea ? noteArea.value.length : 0;
    } else {
      container.querySelectorAll('.data-cell').forEach(function (c) {
        total += (c.textContent || '').length;
      });
    }

    var charEl = document.getElementById('char-count');
    if (charEl) charEl.textContent = total;

    var estEl = document.getElementById('time-estimate');
    if (estEl) {
      var totalMinutes = total / 1000;
      var minutes = Math.floor(totalMinutes);
      var seconds = Math.floor((totalMinutes - minutes) * 60);
      estEl.textContent = minutes + 'm ' + seconds + 's';
    }
  }

  function ensureStartTestHint(btn) {
    var hint = document.getElementById('start-test-disabled-hint');
    if (!hint && btn && btn.parentNode) {
      hint = document.createElement('p');
      hint.id = 'start-test-disabled-hint';
      hint.className = 'start-test-hint';
      hint.setAttribute('aria-live', 'polite');
      btn.parentNode.insertBefore(hint, btn.nextSibling);
    }
    return hint;
  }

  function syncStartTestButton() {
    var btn = document.getElementById('start-test-btn');
    if (!btn) return;
    var state = window.getState();
    var rows = state.rows || [];

    // Count complete pairs and unique answers (answer column follows the
    // current exam direction). Duplicates don't add quiz options.
    var answerKey = state.examReverse ? 'a' : 'b';
    var completePairs = 0;
    var uniqueAnswers = {};
    rows.forEach(function (r) {
      var a = String((r && r.a) || '').trim();
      var b = String((r && r.b) || '').trim();
      if (!a || !b) return;
      completePairs++;
      uniqueAnswers[String(r[answerKey] || '').trim().toLowerCase()] = true;
    });
    var uniqueCount = Object.keys(uniqueAnswers).length;
    var hasCompletePair = completePairs > 0;

    btn.disabled = !hasCompletePair;

    var msg = '';
    if (!hasCompletePair) {
      msg = t('startTestDisabledHint', 'Add at least one complete pair (Col A and Col B) to start a test.');
    } else if (uniqueCount < 4) {
      msg = t('startTestChoiceHint', 'Multiple choice needs 4 different answers — True/False will be used.');
    }
    btn.title = hasCompletePair ? '' : msg;

    var hint = ensureStartTestHint(btn);
    if (hint) {
      hint.textContent = msg;
      hint.hidden = !msg;
      hint.classList.toggle('is-soft', hasCompletePair && uniqueCount < 4);
      if (msg) btn.setAttribute('aria-describedby', hint.id);
      else btn.removeAttribute('aria-describedby');
    }
  }

  // ─── Delete row ──────────────────────────────────────────────────────────
  function initRowDelete() {
    var delBtn = document.createElement('button');
    delBtn.id = 'row-delete-btn';
    delBtn.type = 'button';
    delBtn.title = 'Delete row';
    delBtn.textContent = '🗑';
    delBtn.setAttribute('aria-label', 'Delete row');
    container.appendChild(delBtn);

    var targetRow = null;

    function showFor(cell) {
      var c = container.getBoundingClientRect();
      var r = cell.getBoundingClientRect();
      delBtn.style.top  = (r.top - c.top + container.scrollTop + (r.height - 36) / 2) + 'px';
      delBtn.style.left = (r.right - c.left + container.scrollLeft - 44) + 'px';
      delBtn.classList.add('visible');
      targetRow = cell.dataset.row;
    }

    function hide() {
      delBtn.classList.remove('visible');
      targetRow = null;
    }

    container.addEventListener('mousemove', function (e) {
      if (e.target === delBtn) return;
      var cell = e.target.closest('.data-cell[data-col="B"]');
      if (!cell) { hide(); return; }
      var rect = cell.getBoundingClientRect();
      if (e.clientX >= rect.right - 56) showFor(cell);
      else hide();
    });

    container.addEventListener('mouseleave', hide);

    container.addEventListener('focusin', function (e) {
      if (e.target.matches('.data-cell[data-col="B"]') && window.matchMedia('(hover: none)').matches) {
        showFor(e.target);
      }
    });

    container.addEventListener('focusout', function (e) {
      if (e.relatedTarget !== delBtn) hide();
    });

    delBtn.addEventListener('mousedown', function (e) { e.preventDefault(); });
    delBtn.addEventListener('click', function () {
      if (targetRow) deleteRowAt(targetRow);
      hide();
    });

    container.addEventListener('scroll', hide);
  }

  function deleteRowAt(rowNum) {
    var state = window.getState();
    var rows = (state.rows || []).slice();
    var idx = parseInt(rowNum, 10) - 1;

    if (idx < 0 || idx >= rows.length) return;

    rows.splice(idx, 1);

    while (rows.length > 0) {
      var last = rows[rows.length - 1];
      if (!last.a.trim() && !last.b.trim()) rows.pop();
      else break;
    }
    rows.push({ a: '', b: '' });

    window.setState({ rows: rows });
    if (typeof window.__gridRerender__ === 'function') window.__gridRerender__();
    if (typeof window.updateCharCount === 'function') window.updateCharCount();
    if (typeof window.syncStartTestButton === 'function') window.syncStartTestButton();
  }

  window.initGrid = initGrid;
})();
