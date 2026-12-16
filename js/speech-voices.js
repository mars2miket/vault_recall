/**
 * speech-voices.js — classic script.
 * Voice list, search filter and selection.
 * Shared namespace: window.__speech__ (S)
 */
(function () {
  'use strict';
  var S = window.__speech__ = window.__speech__ || {};

  S.allVoices = [];
  S.filteredVoices = [];

  S.populateVoices = function () {
    if (!S.synth || typeof S.synth.getVoices !== 'function') return;
    S.allVoices = S.synth.getVoices() || [];
    if (S.allVoices.length === 0) {
      S.filteredVoices = [];
      if (S.voiceSelect) {
        S.voiceSelect.innerHTML = '';
        var defaultOption = document.createElement('option');
        defaultOption.value = '-1';
        defaultOption.textContent = 'Default voice';
        S.voiceSelect.appendChild(defaultOption);
      }
      window.setState({ voices: [], filteredVoices: [] });
      window.dispatchEvent(new Event('speech-voices-updated'));
      return;
    }

    S.allVoices.sort(function (a, b) { return a.name.localeCompare(b.name); });

    var query = (S.voiceSearch && S.voiceSearch.value || '').toLowerCase().trim();

    S.filteredVoices = S.allVoices.filter(function (v) {
      return ((v.name + ' ' + v.lang).toLowerCase().indexOf(query) !== -1);
    });

    if (!S.voiceSelect) return;
    S.voiceSelect.innerHTML = '';

    var savedName = window.getState().selectedVoiceName;
    var targetIdx = 0;

    S.filteredVoices.forEach(function (voice, i) {
      var op = document.createElement('option');
      op.value = i;
      op.textContent = voice.name + ' (' + voice.lang + ')';
      if (savedName === voice.name) targetIdx = i;
      S.voiceSelect.appendChild(op);
    });

    if (S.filteredVoices.length > 0) {
      S.voiceSelect.selectedIndex = targetIdx;
      window.setState({ selectedVoiceName: S.filteredVoices[targetIdx].name });
    } else {
      var empty = document.createElement('option');
      empty.textContent = 'No matches found';
      S.voiceSelect.appendChild(empty);
    }

    window.setState({ voices: S.allVoices, filteredVoices: S.filteredVoices });
    window.dispatchEvent(new Event('speech-voices-updated'));
  };

  S.onVoiceSelectChange = function () {
    var idx = parseInt(S.voiceSelect.value, 10);
    if (S.filteredVoices[idx]) {
      window.setState({ selectedVoiceName: S.filteredVoices[idx].name });
    }
  };

  S.initVoices = function () {
    S.populateVoices();
    if (S.synth && typeof S.synth.addEventListener === 'function') {
      S.synth.addEventListener('voiceschanged', S.populateVoices);
    } else if (S.synth && S.synth.onvoiceschanged !== undefined) {
      S.synth.onvoiceschanged = S.populateVoices;
    }
    // Edge can return an empty list for several seconds before its
    // local/online voices arrive, sometimes without voiceschanged.
    [250, 500, 1000, 2000, 4000].forEach(function (delay) {
      setTimeout(function () {
        if (!S.allVoices.length) S.populateVoices();
      }, delay);
    });
    if (S.voiceSearch) {
      var searchDebounce;
      S.voiceSearch.addEventListener('input', function () {
        clearTimeout(searchDebounce);
        searchDebounce = setTimeout(S.populateVoices, 150);
      });
    }
    if (S.voiceSelect) S.voiceSelect.addEventListener('change', S.onVoiceSelectChange);
  };

})();