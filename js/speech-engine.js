/**
 * speech-engine.js — classic script.
 * Text source, chunking, utterance playback and watchdog.
 * Shared namespace: window.__speech__ (S)
 */
(function () {
  'use strict';
  var S = window.__speech__ = window.__speech__ || {};

  var CHUNK_CHAR_LIMIT = 180;

  var speechChunks = [];
  var currentChunkIndex = 0;
  var chunkBaseIndex = 0;
  var chunkWatchdog = null;
  var speechHeartbeat = null;
  

  // Background keepalive: browsers throttle timers and speech on tab
  // switch / screen lock. A near-silent Web Audio loop keeps the page
  // treated as actively playing audio while reading. No network, no
  // audible sound (gain 0.0001), stops on pause/stop/finish.
  var keepaliveCtx = null;
  var keepaliveNodes = null;

  function setMediaSession(state) {
    try {
      if (!('mediaSession' in navigator)) return;
      if (state === 'playing' && window.MediaMetadata) {
        navigator.mediaSession.metadata = new MediaMetadata({ title: 'Vault Recall', artist: 'Read aloud' });
      }
      navigator.mediaSession.playbackState = state;
      if (state === 'playing') {
        navigator.mediaSession.setActionHandler('pause', function () {
          if (S.handleReadClick) S.handleReadClick();
        });
        navigator.mediaSession.setActionHandler('stop', function () {
          if (S.handleStop) S.handleStop();
        });
        navigator.mediaSession.setActionHandler('play', function () {
          if (S.handleReadClick) S.handleReadClick();
        });
      }
    } catch (err) {}
  }

  S.startKeepalive = function () {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!keepaliveCtx) keepaliveCtx = new AC();
      if (keepaliveCtx.state === 'suspended') keepaliveCtx.resume();
      if (!keepaliveNodes) {
        var osc = keepaliveCtx.createOscillator();
        var gain = keepaliveCtx.createGain();
        osc.frequency.value = 1;
        gain.gain.value = 0.0001;
        osc.connect(gain);
        gain.connect(keepaliveCtx.destination);
        osc.start();
        keepaliveNodes = { osc: osc, gain: gain };
      }
      setMediaSession('playing');
    } catch (err) {}
  };

  S.stopKeepalive = function (state) {
    try {
      if (keepaliveNodes) {
        keepaliveNodes.osc.stop();
        keepaliveNodes.osc.disconnect();
        keepaliveNodes.gain.disconnect();
        keepaliveNodes = null;
      }
      if (keepaliveCtx && keepaliveCtx.state === 'running') keepaliveCtx.suspend();
    } catch (err) {}
    setMediaSession(state || 'none');
  };

  // If the OS suspended audio while locked, revive it on return.
  document.addEventListener('visibilitychange', function () {
    var st = window.getState ? window.getState() : {};
    if (!document.hidden && st.isSpeaking && !st.isPaused) S.startKeepalive();
  });

  // Freezes text to what was viewed at playback start
  var activeTextSnapshot = '';

  // Shared with speech-controls.js
  S.currentUtterance = null;
  S.isChunkTransitionCancelled = false;

  S.getReadableText = function () {
    var st = window.getState();
    if (st.viewMode === 'notes') {
      var noteArea = document.getElementById('note-area');
      return noteArea ? noteArea.value.replace(/\t/g, ' ').replace(/\n/g, ' ') : '';
    }
    if (st.viewMode === 'privacy' || st.viewMode === 'analytics' || st.viewMode === 'governance') {
      var pageId = st.viewMode === 'privacy' ? 'privacy-workspace'
        : st.viewMode === 'analytics' ? 'analytics-workspace' : 'governance-workspace';
      var pageEl = document.getElementById(pageId);
      return pageEl ? pageEl.innerText.replace(/\s+/g, ' ').trim() : '';
    }
    var rows = st.rows || [];
    var parts = [];
    rows.forEach(function (r) {
      if (r.a) parts.push(r.a);
      if (r.b) parts.push(r.b);
    });
    return parts.join(' ').replace(/\t/g, ' ').replace(/\n/g, ' ');
  };

  S.getActiveTextSnapshot = function () { return activeTextSnapshot; };
  S.clearActiveTextSnapshot = function () { activeTextSnapshot = ''; };

  S.speakText = function (textOverride, isMidSentenceResume) {
    if (!isMidSentenceResume && !textOverride) {
      if (window.getState().isSpeaking) {
        S.isChunkTransitionCancelled = true;
        try { S.synth.cancel(); } catch (e) {}
        S.isChunkTransitionCancelled = false;
      }
      window.setState({ lastIndex: 0, isPaused: false });
      
      // FRESH START: Capture current text view into immutable snapshot
      activeTextSnapshot = S.getReadableText();
    }
    
    // Use override (like middle resume text) or fall back to frozen snapshot
    var textToRead = textOverride || activeTextSnapshot;
    if (!textToRead.trim()) return;

    window.setState({ isSpeaking: true });
    S.setPlayButtonState('playing');

    var utteranceBaseIndex = isMidSentenceResume ? (window.getState().lastIndex || 0) : 0;
    speechChunks = S.splitIntoChunks(textToRead, CHUNK_CHAR_LIMIT);
    currentChunkIndex = 0;
    chunkBaseIndex = utteranceBaseIndex;
    
    startHeartbeat();
    S.startKeepalive();
    playCurrentChunk();
  };

  function playCurrentChunk() {
    var chunkText = speechChunks[currentChunkIndex];
    var thisChunkBaseIndex = chunkBaseIndex;
    window.setState({ lastIndex: thisChunkBaseIndex });

    S.currentUtterance = new SpeechSynthesisUtterance(chunkText);

    var filtered = window.getState().filteredVoices || [];
    var selIdx = S.voiceSelect ? parseInt(S.voiceSelect.value, 10) : 0;
    if (filtered[selIdx]) S.currentUtterance.voice = filtered[selIdx];

    S.currentUtterance.rate = window.getState().speed || 0.75;

    S.currentUtterance.onboundary = function (e) {
      if (e.name === 'word') {
        window.setState({ lastIndex: thisChunkBaseIndex + e.charIndex });
      }
    };

    S.currentUtterance.onerror = function (e) {
      if (e.error === 'interrupted' || e.error === 'canceled') {
        S.isChunkTransitionCancelled = false;
        return;
      }
      console.warn('[speech] utterance error:', e.error);
      S.disarmWatchdog();
      currentChunkIndex++;
      chunkBaseIndex = thisChunkBaseIndex + chunkText.length;
      if (currentChunkIndex < speechChunks.length) playCurrentChunk();
      else S.finishReading();
    };

    S.currentUtterance.onend = function () {
      S.disarmWatchdog();
      if (S.isChunkTransitionCancelled) { S.isChunkTransitionCancelled = false; return; }
      currentChunkIndex++;
      chunkBaseIndex = thisChunkBaseIndex + chunkText.length;
      if (currentChunkIndex < speechChunks.length) {
        playCurrentChunk();
      } else {
        if (window.getState().isLooping) {
          window.setState({ lastIndex: 0 });
          S.speakText(activeTextSnapshot);
        } else {
          S.finishReading();
        }
      }
    };

    armWatchdog(chunkText);
    S.synth.speak(S.currentUtterance);
  }

  S.finishReading = function () {
    S.disarmWatchdog();
    stopHeartbeat();
    S.stopKeepalive('none');
    window.setState({ lastIndex: 0, isPaused: false, isSpeaking: false });
    S.setPlayButtonState('idle');
    activeTextSnapshot = ''; // Clear out frozen text allocation
  };

  S.splitIntoChunks = function (text, maxLen) {
    var chunks = [];
    var start = 0;
    while (start < text.length) {
      if (text.length - start <= maxLen) {
        chunks.push(text.slice(start));
        break;
      }
      var searchEnd = start + maxLen;
      var splitAt = -1;
      for (var i = searchEnd; i > start; i--) {
        if (/[.!?]/.test(text[i - 1])) { splitAt = i; break; }
      }
      if (splitAt === -1) {
        for (var j = searchEnd; j > start; j--) {
          if (/\s/.test(text[j])) { splitAt = j + 1; break; }
        }
      }
      if (splitAt === -1 || splitAt <= start) splitAt = searchEnd;
      chunks.push(text.slice(start, splitAt));
      start = splitAt;
    }
    return chunks;
  };

  function armWatchdog(chunkText) {
    clearTimeout(chunkWatchdog);
    var rate = window.getState().speed || 1;
    var estMs = Math.max(5000, (chunkText.length / 14) * (1000 / rate) + 4000);
    chunkWatchdog = setTimeout(function () {
      if (S.isChunkTransitionCancelled) return;
      console.warn('[speech] watchdog fired — forcing next chunk');
      try { S.synth.cancel(); } catch (e) {}
      setTimeout(function () {
        if (S.isChunkTransitionCancelled) return;
        currentChunkIndex++;
        chunkBaseIndex += chunkText.length;
        if (currentChunkIndex < speechChunks.length) playCurrentChunk();
        else S.finishReading();
      }, 60);
    }, estMs);
  }

  S.disarmWatchdog = function () {
    clearTimeout(chunkWatchdog);
    chunkWatchdog = null;
  };

  function startHeartbeat() {
    stopHeartbeat();
    speechHeartbeat = setInterval(function () {
      var st = window.getState();
      // Only poke if actively reading and NOT explicitly paused by user
      if (st.isSpeaking && !st.isPaused && S.synth && S.synth.speaking && !S.synth.paused) {
        try {
          S.synth.pause();
          S.synth.resume();
        } catch (e) {}
      }
    }, 10000);
  }

  function stopHeartbeat() {
    if (speechHeartbeat) {
      clearInterval(speechHeartbeat);
      speechHeartbeat = null;
    }
  }

})();
