(function () {
  var LISTEN_PROG_KEY = 'kmz-g1-listen-prog-v2';
  var INDEX_CACHE = {};
  var UNIT_CACHE = {};
  var BATCH_SIZE = 5;

  function normGrade(g) {
    return g === 'g2' ? 'g2' : 'g1';
  }

  function unitGrade(unitId) {
    return String(unitId || '').indexOf('G2-L') === 0 ? 'g2' : 'g1';
  }

  function bridge() {
    return window.__KMZ_SAIL_BRIDGE || null;
  }

  function el(tag, cls, text) {
    var b = bridge();
    if (b && b.el) return b.el(tag, cls, text);
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function baseUrl() {
    var b = bridge();
    return (b && b.scriptBaseUrl) ? b.scriptBaseUrl() : '';
  }

  function dataVer() {
    var b = bridge();
    return (b && b.dataVer) ? b.dataVer() : 'v7';
  }

  function storageKey() {
    var b = bridge();
    if (b && b.g1ScopedStorageKey) return b.g1ScopedStorageKey(LISTEN_PROG_KEY);
    return LISTEN_PROG_KEY;
  }

  function loadProgMap() {
    try {
      var raw = localStorage.getItem(storageKey());
      var parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function saveProgMap(map) {
    try {
      localStorage.setItem(storageKey(), JSON.stringify(map || {}));
    } catch (e) {}
  }

  function emptyUnitProg() {
    return {
      vocab: { reviewed: false, starred: [], spoken: {}, touched: {} },
      step1: { results: {}, doneCount: 0, hitCount: 0 },
      step2: { answers: {}, doneCount: 0, hitCount: 0, wrongWords: [] },
      step3: { answers: {}, doneCount: 0, hitCount: 0 },
      step4: { results: {}, doneCount: 0, hitCount: 0 },
      completed: false,
      startedAt: Date.now(),
      updatedAt: Date.now()
    };
  }

  function getUnitProg(unitId) {
    var map = loadProgMap();
    var p = map[unitId];
    var base = emptyUnitProg();
    if (!p || typeof p !== 'object') return base;
    return Object.assign(base, p, {
      vocab: Object.assign(base.vocab, p.vocab || {}, {
        starred: Array.isArray(p.vocab && p.vocab.starred) ? p.vocab.starred.slice() : [],
        spoken: Object.assign({}, (p.vocab && p.vocab.spoken) || {}),
        touched: Object.assign({}, (p.vocab && p.vocab.touched) || {})
      }),
      step1: Object.assign(base.step1, p.step1 || {}),
      step2: Object.assign(base.step2, p.step2 || {}),
      step3: Object.assign(base.step3, p.step3 || {}),
      step4: Object.assign(base.step4, p.step4 || {})
    });
  }

  var cloudSyncTimers = {};

  function countVocabPassed(prog) {
    var spokenMap = (prog && prog.vocab && prog.vocab.spoken) || {};
    var keys = Object.keys(spokenMap);
    var seen = {};
    keys.forEach(function (k) {
      // Only example-sentence passes (:ex) count toward Part 1 progress (single words are warm-up only)
      if (spokenMap[k] && k.slice(-3) === ':ex') seen[k.split(':')[0]] = true;
    });
    var fromMap = Object.keys(seen).length;
    if (keys.length > 0) return Math.min(50, fromMap);
    var fromCloud = Number(prog && prog.vocab && prog.vocab.spokenCount) || 0;
    return Math.min(50, fromCloud);
  }

  function saveUnitProg(unitId, prog, syncCloud) {
    var map = loadProgMap();
    prog.updatedAt = Date.now();
    map[unitId] = prog;
    saveProgMap(map);
    if (syncCloud === 'now') {
      if (cloudSyncTimers[unitId]) {
        window.clearTimeout(cloudSyncTimers[unitId]);
        delete cloudSyncTimers[unitId];
      }
      syncUnitToCloud(unitId, prog);
    } else if (syncCloud) {
      if (cloudSyncTimers[unitId]) window.clearTimeout(cloudSyncTimers[unitId]);
      cloudSyncTimers[unitId] = window.setTimeout(function () {
        delete cloudSyncTimers[unitId];
        syncUnitToCloud(unitId, getUnitProg(unitId));
      }, 1200);
    }
  }

  function syncUnitToCloud(unitId, prog) {
    var b = bridge();
    if (!b || !b.saveProgress) return;
    if (b.isTeacherPreview && b.isTeacherPreview()) return;
    var stu = b.currentSailStudent && b.currentSailStudent();
    if (!stu || !stu.id || !stu.pin) return;

    var s1 = prog.step1 || {};
    var s2 = prog.step2 || {};
    var s3 = prog.step3 || {};
    var s4 = prog.step4 || {};
    var vSpoken = countVocabPassed(prog);
    var vReviewed = !!(prog.vocab && prog.vocab.reviewed);
    var totalDone = (s1.doneCount || 0) + (s2.doneCount || 0) + (s3.doneCount || 0) + (s4.doneCount || 0);
    var totalHit = (s1.hitCount || 0) + (s2.hitCount || 0) + (s3.hitCount || 0) + (s4.hitCount || 0);
    var overallAcc = totalDone > 0 ? Math.round((totalHit / totalDone) * 100) : 0;
    var elapsedMin = Math.max(1, Math.round((Date.now() - (prog.startedAt || Date.now())) / 60000));
    if (elapsedMin > 60) elapsedMin = 15;

    var mergedUnknown = [];
    function addU(arr) {
      (arr || []).forEach(function (w) {
        if (w && mergedUnknown.indexOf(w) === -1 && mergedUnknown.length < 30) mergedUnknown.push(w);
      });
    }
    addU(prog.vocab && prog.vocab.starred);
    addU(s2.wrongWords);

    var passedAll = (vSpoken >= 50 && (s1.hitCount || 0) >= 20 && (s2.hitCount || 0) >= 20 && (s3.hitCount || 0) >= 20 && (s4.hitCount || 0) >= 20);
    if (passedAll) prog.completed = true;

    var spokenKeys = Object.keys((prog.vocab && prog.vocab.spoken) || {}).filter(function (k) {
      return !!(prog.vocab && prog.vocab.spoken && prog.vocab.spoken[k]);
    });
    var vStarred = Array.isArray(prog.vocab && prog.vocab.starred) ? prog.vocab.starred.slice(0, 50) : [];

    b.saveProgress(stu, unitId, {
      reviewDone: vReviewed || vSpoken > 0 || (s1.hitCount || 0) >= 5,
      reviewMin: elapsedMin,
      reviewAccuracy: overallAcc,
      examDone: totalDone > 0,
      examScore: totalDone > 0 ? overallAcc : null,
      correctCount: totalHit,
      totalCount: totalDone,
      clearDone: !!prog.completed,
      answers: {
        v: vSpoken,
        s1: s1.hitCount || 0,
        s2: s2.hitCount || 0,
        s3: s3.hitCount || 0,
        s4: s4.hitCount || 0
      },
      wrongIds: [],
      unknownVocab: mergedUnknown,
      errorReasons: {
        listeningV2: {
          vReviewed: vReviewed,
          vSpoken: vSpoken,
          vSpokenKeys: spokenKeys,
          vStarred: vStarred,
          s1Done: s1.doneCount || 0, s1Hit: s1.hitCount || 0, s1Results: s1.results || {},
          s2Done: s2.doneCount || 0, s2Hit: s2.hitCount || 0, s2Answers: s2.answers || {},
          s3Done: s3.doneCount || 0, s3Hit: s3.hitCount || 0, s3Answers: s3.answers || {},
          s4Done: s4.doneCount || 0, s4Hit: s4.hitCount || 0, s4Results: s4.results || {}
        }
      },
      takeaway: '例句 ' + vSpoken + '/50｜挖空 ' + (s1.hitCount || 0) + '/20｜判意 ' + (s2.hitCount || 0) + '/20｜回答 ' + (s3.hitCount || 0) + '/20｜聽寫 ' + (s4.hitCount || 0) + '/20'
    }).catch(function () {});
  }

  function hydrateRecord(missionId, rec) {
    if (!missionId || (missionId.indexOf('G1-L') !== 0 && missionId.indexOf('G2-L') !== 0) || !rec) return;
    var prog = getUnitProg(missionId);
    var v2 = rec.errorReasons && rec.errorReasons.listeningV2;
    if (v2) {
      if (v2.vReviewed) prog.vocab.reviewed = true;
      if (Array.isArray(v2.vSpokenKeys)) {
        if (!prog.vocab.spoken) prog.vocab.spoken = {};
        v2.vSpokenKeys.forEach(function (k) {
          if (k) prog.vocab.spoken[k] = true;
        });
      }
      if (Array.isArray(v2.vStarred)) {
        if (!Array.isArray(prog.vocab.starred)) prog.vocab.starred = [];
        v2.vStarred.forEach(function (w) {
          if (w && prog.vocab.starred.indexOf(w) === -1) prog.vocab.starred.push(w);
        });
      }
      prog.vocab.spokenCount = Math.max(Number(prog.vocab.spokenCount) || 0, Number(v2.vSpoken) || 0, countVocabPassed(prog));
      if (v2.s1Results && typeof v2.s1Results === 'object') {
        Object.keys(v2.s1Results).forEach(function (k) {
          if (v2.s1Results[k] || prog.step1.results[k] === undefined) prog.step1.results[k] = !!v2.s1Results[k];
        });
      }
      if (v2.s2Answers && typeof v2.s2Answers === 'object') {
        Object.keys(v2.s2Answers).forEach(function (k) {
          if (prog.step2.answers[k] === undefined) prog.step2.answers[k] = v2.s2Answers[k];
        });
      }
      if (v2.s3Answers && typeof v2.s3Answers === 'object') {
        Object.keys(v2.s3Answers).forEach(function (k) {
          if (prog.step3.answers[k] === undefined) prog.step3.answers[k] = v2.s3Answers[k];
        });
      }
      if (v2.s4Results && typeof v2.s4Results === 'object') {
        Object.keys(v2.s4Results).forEach(function (k) {
          if (v2.s4Results[k] || prog.step4.results[k] === undefined) prog.step4.results[k] = !!v2.s4Results[k];
        });
      }
      var s1Keys = Object.keys(prog.step1.results || {});
      var s1HitLocal = s1Keys.filter(function (k) { return !!prog.step1.results[k]; }).length;
      var s4Keys = Object.keys(prog.step4.results || {});
      var s4HitLocal = s4Keys.filter(function (k) { return !!prog.step4.results[k]; }).length;
      prog.step1.doneCount = Math.max(prog.step1.doneCount || 0, Number(v2.s1Done) || 0, s1Keys.length);
      prog.step1.hitCount = Math.max(prog.step1.hitCount || 0, Number(v2.s1Hit) || 0, s1HitLocal);
      prog.step2.doneCount = Math.max(prog.step2.doneCount || 0, Number(v2.s2Done) || 0, Object.keys(prog.step2.answers || {}).length);
      prog.step2.hitCount = Math.max(prog.step2.hitCount || 0, Number(v2.s2Hit) || 0);
      prog.step3.doneCount = Math.max(prog.step3.doneCount || 0, Number(v2.s3Done) || 0, Object.keys(prog.step3.answers || {}).length);
      prog.step3.hitCount = Math.max(prog.step3.hitCount || 0, Number(v2.s3Hit) || 0);
      prog.step4.doneCount = Math.max(prog.step4.doneCount || 0, Number(v2.s4Done) || 0, s4Keys.length);
      prog.step4.hitCount = Math.max(prog.step4.hitCount || 0, Number(v2.s4Hit) || 0, s4HitLocal);
    }
    if (rec.clearDone) prog.completed = true;
    saveUnitProg(missionId, prog, false);
  }

  function loadIndex(grade) {
    var g = normGrade(grade);
    if (INDEX_CACHE[g]) return Promise.resolve(INDEX_CACHE[g]);
    var url = baseUrl() + 'sail-listening/' + g + '-listening-index.json?v=' + encodeURIComponent(dataVer());
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (json) {
      INDEX_CACHE[g] = json;
      return json;
    });
  }

  function loadUnit(unitId) {
    if (UNIT_CACHE[unitId]) return Promise.resolve(UNIT_CACHE[unitId]);
    var url = baseUrl() + 'sail-listening/' + encodeURIComponent(unitId) + '.json?v=' + encodeURIComponent(dataVer());
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (json) {
      UNIT_CACHE[unitId] = json;
      return json;
    });
  }

  // === Shared Audio Engine (Hardened for Android / OPPO / iOS Safari) ===
  var audioEl = null;
  var audioWasPlayed = false;
  var seqToken = 0;
  var seqTimers = [];

  function ensureAudio() {
    if (!audioEl) {
      audioEl = new Audio();
      audioEl.preload = 'auto';
      try { audioEl.setAttribute('playsinline', ''); } catch (e) {}
    }
    return audioEl;
  }

  function applyPlaybackRate(a, r) {
    var safeRate = Number(r) || 1.0;
    try {
      a.defaultPlaybackRate = safeRate;
      a.playbackRate = safeRate;
    } catch (e) {}
  }

  function clearSeqTimers() {
    seqTimers.forEach(function (t) { window.clearTimeout(t); });
    seqTimers = [];
  }

  function stopAudio() {
    seqToken++;
    clearSeqTimers();
    if (audioEl) {
      try {
        audioEl.onended = null;
        audioEl.onerror = null;
        audioEl.onloadedmetadata = null;
        audioEl.onplay = null;
        if (!audioEl.paused) {
          audioEl.pause();
          audioEl.currentTime = 0;
        }
      } catch (e) {}
    }
    try {
      if (window.speechSynthesis && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
        window.speechSynthesis.cancel();
      }
    } catch (e) {}
  }

  function speakTTS(text, rate, onEnd) {
    try {
      if (!window.speechSynthesis || !text) {
        if (onEnd) onEnd();
        return;
      }
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(String(text).replace(/\.\.\.|…/g, ' '));
      u.lang = 'en-US';
      u.rate = rate || 0.95;
      try {
        var voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
        if (voices && voices.length) {
          var preferred = voices.find(function (v) { return v.lang === 'en-US' && /Samantha|Ava|Alex|Google US English|Microsoft.*Natural/i.test(v.name || ''); })
            || voices.find(function (v) { return /^en[-_]US$/i.test(v.lang || ''); })
            || voices.find(function (v) { return /^en/i.test(v.lang || ''); });
          if (preferred) u.voice = preferred;
        }
      } catch (e2) {}
      u.onend = function () { if (onEnd) onEnd(); };
      u.onerror = function () { if (onEnd) onEnd(); };
      window.speechSynthesis.speak(u);
    } catch (e) {
      if (onEnd) onEnd();
    }
  }

  function playClip(relPath, opts) {
    opts = opts || {};
    stopSpeechCheck();
    stopAudio();
    var myToken = seqToken;
    var targetRate = opts.rate || 1.0;
    var finished = false;
    function done() {
      if (finished || myToken !== seqToken) return;
      finished = true;
      if (opts.onEnd) opts.onEnd();
    }
    if (!relPath) {
      if (opts.fallbackText) speakTTS(opts.fallbackText, targetRate, done);
      else done();
      return;
    }
    var a = ensureAudio();
    var src = baseUrl() + relPath + '?v=' + encodeURIComponent(dataVer());
    audioWasPlayed = true;
    a.src = src;
    applyPlaybackRate(a, targetRate);
    a.onloadedmetadata = function () { applyPlaybackRate(a, targetRate); };
    a.onplay = function () { applyPlaybackRate(a, targetRate); };
    a.onended = done;
    a.onerror = function () {
      if (myToken !== seqToken) return;
      if (opts.fallbackText) speakTTS(opts.fallbackText, targetRate, done);
      else done();
    };
    try { a.load(); } catch (e) {}
    var p = a.play();
    if (p && typeof p.catch === 'function') {
      p.catch(function () {
        if (myToken !== seqToken) return;
        if (opts.fallbackText) speakTTS(opts.fallbackText, targetRate, done);
        else done();
      });
    }
  }

  function playSequence(items, opts) {
    opts = opts || {};
    stopSpeechCheck();
    stopAudio();
    var myToken = seqToken;
    var idx = 0;
    function next() {
      if (myToken !== seqToken) return;
      if (idx >= items.length) {
        if (opts.onDone) opts.onDone();
        return;
      }
      var item = items[idx];
      var curIdx = idx;
      idx++;
      if (opts.onItemStart) opts.onItemStart(curIdx, item);
      var targetRate = (typeof opts.getRate === 'function' ? opts.getRate() : opts.rate) || 1.0;
      var advanced = false;
      function afterItem() {
        if (advanced || myToken !== seqToken) return;
        advanced = true;
        var pauseMs = typeof item.pauseAfter === 'number' ? item.pauseAfter : (opts.pauseMs || 380);
        if (pauseMs > 0) {
          seqTimers.push(window.setTimeout(next, pauseMs));
        } else {
          next();
        }
      }
      if (!item.audio) {
        if (item.fallbackText) speakTTS(item.fallbackText, targetRate, afterItem);
        else afterItem();
        return;
      }
      var a = ensureAudio();
      var src = baseUrl() + item.audio + '?v=' + encodeURIComponent(dataVer());
      audioWasPlayed = true;
      a.src = src;
      applyPlaybackRate(a, targetRate);
      a.onloadedmetadata = function () { applyPlaybackRate(a, targetRate); };
      a.onplay = function () { applyPlaybackRate(a, targetRate); };
      a.onended = afterItem;
      a.onerror = function () {
        if (myToken !== seqToken) return;
        if (item.fallbackText) speakTTS(item.fallbackText, targetRate, afterItem);
        else afterItem();
      };
      try { a.load(); } catch (e) {}
      var p = a.play();
      if (p && typeof p.catch === 'function') {
        p.catch(function () {
          if (myToken !== seqToken) return;
          if (item.fallbackText) speakTTS(item.fallbackText, targetRate, afterItem);
          else afterItem();
        });
      }
    }
    next();
  }

  // === 2-Tier Hybrid Pronunciation Checker ("認真的學生有糖吃，慢來的就是免費版") ===
  // - Tier 1 (Azure F0 Phoneme/Syllable/Prosody Assessment, 5 hrs/month): ALL devices record 16kHz PCM WAV -> /api/pron-assess
  // - Tier 2 (Auto-fallback once monthly F0 quota is full, or if not configured):
  //   * iPhone/iPad & browsers without SpeechRecognition: 16kHz PCM WAV -> /api/stt (Cloudflare Workers AI Whisper, 10,000 free Neurons/day)
  //   * Mac/Windows/Android with SpeechRecognition: $0 instant local Web Speech API
  var activeRec = null;
  var activeWavSession = null;
  var azureStatus = 'unknown'; // 'unknown' | 'ready' | 'fallback'
  var azureFallbackReason = ''; // 'quota' | 'unconfigured' | ''
  var azureProbePromise = null;
  var isIOSDevice = /iPad|iPhone|iPod/.test(navigator.userAgent || '') || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
  var activeRecKey = '';
  var activeRecTimer = null;
  var activeRecSilenceTimer = null;
  var activeRecStartGuard = null;
  var activeRecCancelCb = null;
  var activeRecFinishNowCb = null;
  var POSSESSIVES = ['my', 'your', 'his', 'her', 'its', 'our', 'their', 'ones', 'one'];

  function probeAzureStatus() {
    if (azureStatus !== 'unknown') return Promise.resolve(azureStatus);
    if (azureProbePromise) return azureProbePromise;
    azureProbePromise = fetch('/api/pron-assess', { method: 'GET', cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d && d.ok && d.classConfigured) {
          azureStatus = 'ready';
        } else {
          azureStatus = 'fallback';
          azureFallbackReason = 'unconfigured';
        }
        return azureStatus;
      })
      .catch(function () {
        azureStatus = 'fallback';
        return azureStatus;
      });
    return azureProbePromise;
  }

  function utf8ToBase64(str) {
    try {
      var bytes = new TextEncoder().encode(String(str || ''));
      var bin = '';
      for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin);
    } catch (e) {
      return btoa(unescape(encodeURIComponent(String(str || ''))));
    }
  }

  // Strictly true English homophones only (for Tier-2 free fallback)
  var HOMOPHONE_GROUPS = [
    ['plays', 'place'],
    ['flour', 'flower'],
    ['scene', 'seen'],
    ['plain', 'plane'],
    ['fare', 'fair'],
    ['pour', 'poor', 'pore'],
    ['peace', 'piece'],
    ['pair', 'pear'],
    ['bare', 'bear'],
    ['wear', 'where', 'ware'],
    ['hear', 'here'],
    ['right', 'write', 'rite'],
    ['know', 'no'],
    ['knew', 'new'],
    ['to', 'too', 'two'],
    ['for', 'four', 'fore'],
    ['their', 'there'],
    ['by', 'buy', 'bye'],
    ['one', 'won'],
    ['whole', 'hole'],
    ['meat', 'meet'],
    ['sweet', 'suite'],
    ['wood', 'would'],
    ['wait', 'weight'],
    ['week', 'weak'],
    ['see', 'sea'],
    ['read', 'red'],
    ['led', 'lead'],
    ['rode', 'road'],
    ['role', 'roll'],
    ['soul', 'sole'],
    ['tale', 'tail'],
    ['break', 'brake'],
    ['stake', 'steak'],
    ['grate', 'great'],
    ['idle', 'idol'],
    ['sauce', 'source']
  ];
  var HOMOPHONE_MAP = {};
  HOMOPHONE_GROUPS.forEach(function (grp, gi) {
    grp.forEach(function (w) { HOMOPHONE_MAP[w] = gi; });
  });

  function stopSpeechCheck(gradeIfSpoken) {
    if (activeRecTimer) {
      window.clearTimeout(activeRecTimer);
      activeRecTimer = null;
    }
    if (activeRecSilenceTimer) {
      window.clearTimeout(activeRecSilenceTimer);
      activeRecSilenceTimer = null;
    }
    if (activeRecStartGuard) {
      window.clearTimeout(activeRecStartGuard);
      activeRecStartGuard = null;
    }
    if (gradeIfSpoken && activeRecFinishNowCb) {
      var fin = activeRecFinishNowCb;
      activeRecFinishNowCb = null;
      try { fin(); } catch (e) {}
      return;
    }
    var rec = activeRec;
    var wavSess = activeWavSession;
    var cb = activeRecCancelCb;
    activeRec = null;
    activeWavSession = null;
    activeRecKey = '';
    activeRecCancelCb = null;
    activeRecFinishNowCb = null;
    if (rec) {
      try {
        rec.onstart = null;
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.abort();
      } catch (e) {}
    }
    if (wavSess && typeof wavSess.cleanup === 'function') {
      try { wavSess.cleanup(); } catch (e) {}
    }
    if (cb) {
      try { cb(); } catch (e) {}
    }
  }

  function normalizeForSpeech(str) {
    return String(str || '').replace(/\.\.\.|…/g, ' ').replace(/one['’]s/gi, 'ones');
  }

  function phoneticKey(word) {
    var w = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
    if (w.length < 3) return w;
    w = w
      .replace(/^kn/, 'n')
      .replace(/^wr/, 'r')
      .replace(/ph/g, 'f')
      .replace(/ck/g, 'k')
      .replace(/qu/g, 'kw')
      .replace(/c(?=[eiy])/g, 's')
      .replace(/c/g, 'k')
      .replace(/z/g, 's')
      .replace(/gh/g, '')
      .replace(/(ee|ea|ie)/g, 'i')
      .replace(/(ai|ay)/g, 'e')
      .replace(/(oa|ow)/g, 'o')
      .replace(/(oo|ou)/g, 'u')
      .replace(/(.)\1+/g, '$1');
    if (w.length > 3 && /e$/.test(w)) w = w.slice(0, -1);
    return w;
  }

  function editDistance(a, b) {
    var al = a.length;
    var bl = b.length;
    if (Math.abs(al - bl) > 2) return 99;
    var prev = new Uint16Array(bl + 1);
    var curr = new Uint16Array(bl + 1);
    for (var j = 0; j <= bl; j++) prev[j] = j;
    for (var i = 1; i <= al; i++) {
      curr[0] = i;
      for (var k = 1; k <= bl; k++) {
        var cost = a.charAt(i - 1) === b.charAt(k - 1) ? 0 : 1;
        var del = prev[k] + 1;
        var ins = curr[k - 1] + 1;
        var sub = prev[k - 1] + cost;
        curr[k] = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
      }
      var tmp = prev; prev = curr; curr = tmp;
    }
    return prev[bl];
  }

  function stemBasic(w) {
    if (w.length >= 5 && /es$/.test(w)) return w.slice(0, -2);
    if (w.length >= 5 && /ed$/.test(w)) return w.slice(0, -2);
    if (w.length >= 4 && /s$/.test(w)) return w.slice(0, -1);
    if (w.length >= 4 && /d$/.test(w)) return w.slice(0, -1);
    return w;
  }

  function speechWordEqual(expW, usrW) {
    if (!expW || !usrW) return false;
    if (expW === usrW) return true;
    if (expW === 'ones' && POSSESSIVES.indexOf(usrW) !== -1) return true;
    if (HOMOPHONE_MAP[expW] !== undefined && HOMOPHONE_MAP[expW] === HOMOPHONE_MAP[usrW]) return true;
    return false;
  }

  function mergeSplitCompounds(expWords, usrWords) {
    var expSet = {};
    var expPairs = {};
    for (var e = 0; e < expWords.length; e++) {
      expSet[expWords[e]] = true;
      if (e + 1 < expWords.length) {
        expPairs[expWords[e] + expWords[e + 1]] = [expWords[e], expWords[e + 1]];
      }
    }
    var out = [];
    for (var i = 0; i < usrWords.length; i++) {
      if (expPairs[usrWords[i]]) {
        out.push(expPairs[usrWords[i]][0], expPairs[usrWords[i]][1]);
        continue;
      }
      if (i + 1 < usrWords.length) {
        var joined = usrWords[i] + usrWords[i + 1];
        if (expSet[joined] || (joined.length >= 5 && expWords.some(function (ew) { return speechWordEqual(ew, joined); }))) {
          out.push(joined);
          i++;
          continue;
        }
      }
      out.push(usrWords[i]);
    }
    return out;
  }

  function evaluateSpokenCandidate(expectedText, spokenText, kind) {
    var expWords = expandTextToWords(normalizeForSpeech(expectedText));
    var rawUsr = expandTextToWords(normalizeForSpeech(spokenText));
    var usrWords = mergeSplitCompounds(expWords, rawUsr);
    var n = expWords.length;
    var m = usrWords.length;
    if (!n) return { pass: false, accuracy: 0, hitCount: 0, totalWords: 0, tokens: [] };

    var dp = new Array(n + 1);
    for (var i = 0; i <= n; i++) dp[i] = new Uint16Array(m + 1);
    for (var r = 1; r <= n; r++) {
      for (var c = 1; c <= m; c++) {
        if (speechWordEqual(expWords[r - 1], usrWords[c - 1])) {
          dp[r][c] = dp[r - 1][c - 1] + 1;
        } else {
          dp[r][c] = dp[r - 1][c] >= dp[r][c - 1] ? dp[r - 1][c] : dp[r][c - 1];
        }
      }
    }
    var matched = new Array(n).fill(false);
    var ri = n;
    var ci = m;
    while (ri > 0 && ci > 0) {
      if (speechWordEqual(expWords[ri - 1], usrWords[ci - 1]) && dp[ri][ci] === dp[ri - 1][ci - 1] + 1) {
        matched[ri - 1] = true;
        ri--;
        ci--;
      } else if (dp[ri - 1][ci] >= dp[ri][ci - 1]) {
        ri--;
      } else {
        ci--;
      }
    }
    var hitCount = 0;
    var tokens = [];
    for (var k = 0; k < n; k++) {
      if (matched[k]) hitCount++;
      tokens.push({ word: expWords[k] === 'ones' ? "one's" : expWords[k], hit: matched[k] });
    }
    var accuracy = Math.round((hitCount / n) * 100);
    var extraLimit = (kind === 'word') ? (n + 2) : (n + 4);
    var tooManyExtra = m > extraLimit;
    var pass = false;
    if (!tooManyExtra) {
      if (kind === 'word') {
        pass = (n <= 3) ? (hitCount === n) : (hitCount >= n - 1);
      } else {
        // Sentence free mode: allow at most 1 missed/misheard word regardless of length
        pass = (hitCount >= Math.max(1, n - 1));
      }
    }
    return {
      pass: pass,
      accuracy: accuracy,
      hitCount: hitCount,
      totalWords: n,
      tokens: tokens,
      heard: String(spokenText || '').trim()
    };
  }

  function calcSentenceLimitSec(text) {
    var clean = String(text || '').replace(/\s+/g, ' ').trim();
    var c = clean.length || 30;
    return Math.round(Math.max(4.5, Math.min(9.5, Math.ceil((c / 10.5 + 0.8) * 2) / 2)) * 10) / 10;
  }

  var TINY_FUNC_WORDS = {
    a: 1, an: 1, the: 1, to: 1, of: 1, in: 1, on: 1, at: 1, for: 1,
    by: 1, as: 1, is: 1, am: 1, are: 1, it: 1, its: 1, or: 1, so: 1, up: 1
  };
  var LIVE_ADJ_FOLLOWERS = {
    theater: 1, theatre: 1, entertainment: 1, music: 1, show: 1, shows: 1,
    concert: 1, concerts: 1, performance: 1, performances: 1, broadcast: 1,
    stage: 1, audience: 1, event: 1, events: 1, band: 1, bands: 1,
    stream: 1, video: 1, sports: 1, tv: 1, radio: 1, action: 1, drama: 1, play: 1
  };

  var FULL_VOWELS = {
    aa: 1, ae: 1, ao: 1, aw: 1, ay: 1, eh: 1, er: 1, ey: 1, iy: 1, ow: 1, oy: 1, uw: 1
  };
  var SCHWA_VOWELS = {
    ax: 1, ah: 1, ih: 1, ix: 1, uh: 1
  };

  function isEquivalentPhoneme(p, top) {
    if (!p || !top || p === top) return true;
    // Cot-caught merger in American English (e.g., wash /wɑʃ/ vs /wɔʃ/)
    if ((p === 'aa' && top === 'ao') || (p === 'ao' && top === 'aa')) return true;
    return false;
  }

  function evaluateAzureAssessment(data, kind, targetText) {
    var sc = (data && data.scores) || {};
    var rawWords = Array.isArray(data && data.words) ? data.words : [];
    var targetWords = rawWords.filter(function (w) { return w && w.errorType !== 'Insertion'; });
    var insertionCount = rawWords.length - targetWords.length;
    var n = targetWords.length;
    var heardRaw = String((data && data.display) || '').trim();

    // Cross-check Azure's raw recognized transcript (best.Display) against expected words for BOTH words AND sentences
    // so "work" -> "works", "camp" -> "came", "gives" -> "give/gi" are caught!
    var lexMatchByWordIdx = null;
    if (heardRaw && targetText) {
      var lexEvAll = evaluateSpokenCandidate(targetText, heardRaw, kind);
      if (lexEvAll && Array.isArray(lexEvAll.tokens) && lexEvAll.tokens.length) {
        lexMatchByWordIdx = lexEvAll.tokens;
      }
    }

    // Calibrated for Taiwanese EFL accents:
    // - Single words/phrases: strict >=68 + phoneme ending/inner checks + exact transcript match
    // - Sentences: exact transcript match (lexMiss) + full-vowel substitution check (catches washing->wishing even when LM auto-corrects "washing your hands")
    //   + unreleased-stop tolerance before consonants (so "noticed clear" & "widespread confusion" pass cleanly!)
    var wordPassCutoff = kind === 'word' ? 68 : 55;
    var hitCount = 0;
    var omissionCount = 0;
    var severeCount = 0;
    var droppedPhonemeCount = 0;
    var contentFailCount = 0;
    var formMismatchCount = 0;

    var tokens = targetWords.map(function (w, idx) {
      var wordStr = String(w.word || '');
      var wNorm = wordStr.toLowerCase().replace(/[^a-z']/g, '');
      var isTinyFunc = (kind === 'sentence' && (wNorm.length <= 2 || !!TINY_FUNC_WORDS[wNorm]));
      var isOmit = w.errorType === 'Omission';
      var acc = typeof w.accuracy === 'number' ? w.accuracy : 0;
      var minPh = typeof w.minPhoneme === 'number' ? w.minPhoneme : null;
      var lastPh = typeof w.lastPhoneme === 'number' ? w.lastPhoneme : null;

      // Cross-check word form from Azure's recognized transcript (catches work->works, camp->came, gives->gi, noticed->notice)
      var lexMiss = false;
      if (!isOmit && !isTinyFunc && lexMatchByWordIdx && lexMatchByWordIdx[idx] && !lexMatchByWordIdx[idx].hit) {
        // Verify normalized word aligns with token idx (handles punctuation differences safely)
        var lexW = String(lexMatchByWordIdx[idx].word || '').toLowerCase().replace(/[^a-z']/g, '');
        if (lexW === wNorm || speechWordEqual(lexW, wNorm)) {
          lexMiss = true;
        }
      }

      var nextW = targetWords[idx + 1] ? String(targetWords[idx + 1].word || '').toLowerCase().replace(/[^a-z]/g, '') : '';
      var phList = Array.isArray(w.phonemes) ? w.phonemes : [];
      var lastPhObj = phList.length ? phList[phList.length - 1] : null;
      var lastPhSym = lastPhObj ? String(lastPhObj.p || '').toLowerCase() : '';
      // Natural English connected speech: final stop /t, d, p, b, k, g/ before a consonant
      // (e.g., "noticed clear", "widespread confusion", "past plagues") is normally unreleased!
      var isUnreleasedStopLink = (
        kind === 'sentence' && !isOmit && !lexMiss &&
        (lastPhSym === 't' || lastPhSym === 'd' || lastPhSym === 'p' || lastPhSym === 'b' || lastPhSym === 'k' || lastPhSym === 'g') &&
        !!nextW && !/^[aeiou]/i.test(nextW)
      );
      var effectiveAcc = acc;
      var effectiveMinPh = minPh;
      if (isUnreleasedStopLink && phList.length >= 2) {
        var preSum = 0;
        var preMin = 100;
        for (var pi = 0; pi < phList.length - 1; pi++) {
          var ps = Number(phList[pi].s) || 0;
          preSum += ps;
          if (ps < preMin) preMin = ps;
        }
        effectiveAcc = Math.max(acc, Math.round(preSum / (phList.length - 1)));
        effectiveMinPh = preMin;
      }

      // Catch real full-vowel substitutions (e.g. "washing" -> "wishing": p='aa', top='ih', s<45)
      // even when Azure's language model auto-corrects the transcript from context ("___ your hands")!
      var wrongVowel = false;
      var severeNonSchwaDrop = false;
      if (!isOmit && !isTinyFunc && phList.length) {
        var checkLen = isUnreleasedStopLink ? (phList.length - 1) : phList.length;
        for (var pj = 0; pj < checkLen; pj++) {
          var phItem = phList[pj];
          var pSym = String(phItem.p || '').toLowerCase();
          var topSym = String(phItem.top || '').toLowerCase();
          var pScore = Number(phItem.s) || 0;
          // Ignore American medial /t/ <-> /d/ flap (e.g., noticed, water, better)
          var isMedialFlap = (pj > 0 && pj < phList.length - 1 && ((pSym === 't' && topSym === 'd') || (pSym === 'd' && topSym === 't')));
          if (isMedialFlap) continue;
          if (FULL_VOWELS[pSym] && !isEquivalentPhoneme(pSym, topSym) && pScore < 45) {
            wrongVowel = true;
            break;
          }
          if (!SCHWA_VOWELS[pSym] && pScore < 20 && !isEquivalentPhoneme(pSym, topSym)) {
            severeNonSchwaDrop = true;
          }
        }
      }

      // Catch dropped endings / phonemes:
      // - On single words/phrases: strict lastPhoneme < 40 or minPhoneme < 35
      // - On sentences: respect unreleased stop links & schwa reductions (like "noticed clear"),
      //   but ALWAYS catch wrong full vowels (washing->wishing), severe non-schwa drops, and low-scoring endings!
      var droppedEnding = !isOmit && !isTinyFunc && !isUnreleasedStopLink && lastPh !== null && (
        kind === 'word' ? lastPh < 40 : (lastPh < 30 && (effectiveAcc < 65 || lexMiss))
      );
      var droppedInner = !isOmit && !isTinyFunc && (
        kind === 'word'
          ? (effectiveMinPh !== null && effectiveMinPh < 35)
          : (wrongVowel || severeNonSchwaDrop || (effectiveMinPh !== null && effectiveMinPh < 20 && (effectiveAcc < 55 || lexMiss)))
      );
      var droppedPh = droppedEnding || droppedInner;

      // Heteronym check: adjective "live" (e.g. "Live theater", "live entertainment") MUST be pronounced /laɪv/ ("ay"), NOT /lɪv/ ("ih")!
      var heteronymTip = '';
      if (!isOmit && wNorm === 'live' && Array.isArray(w.phonemes) && w.phonemes.length) {
        if (LIVE_ADJ_FOLLOWERS[nextW]) {
          var heardAy = w.phonemes.some(function (ph) {
            var p = String(ph.p || '').toLowerCase();
            var t = String(ph.top || '').toLowerCase();
            return (p === 'ay' || p === 'aɪ') && t !== 'ih' && t !== 'iy' && t !== 'ɪ' && t !== 'i' && ph.s >= 45;
          });
          if (!heardAy) heteronymTip = '唸 /laɪv/';
        }
      }

      var ok = !isOmit && effectiveAcc >= wordPassCutoff && !droppedPh && !lexMiss && !heteronymTip;
      if (ok) hitCount++;
      if (isOmit) omissionCount++;
      if (!isOmit && effectiveAcc < 45) severeCount++;
      if (droppedPh) droppedPhonemeCount++;
      if (lexMiss) formMismatchCount++;
      if (!ok && !isTinyFunc) contentFailCount++;

      var tip = '';
      if (isOmit) tip = '漏唸';
      else if (heteronymTip) tip = heteronymTip;
      else if (lexMiss) tip = '字尾/字形不符';
      else if (wrongVowel) tip = '母音不準';
      else if (droppedEnding) tip = '漏尾音';
      else if (droppedInner) tip = '漏音';
      else if (effectiveAcc < wordPassCutoff) tip = effectiveAcc + '分';

      return {
        word: wordStr,
        hit: ok,
        score: acc,
        minPhoneme: minPh,
        lastPhoneme: lastPh,
        omitted: isOmit,
        droppedPh: droppedPh,
        lexMiss: lexMiss,
        tip: tip
      };
    });

    var accScore = typeof sc.accuracy === 'number' ? sc.accuracy : (n ? Math.round(targetWords.reduce(function (s, w) { return s + (w.accuracy || 0); }, 0) / n) : 0);
    var compScore = typeof sc.completeness === 'number' ? sc.completeness : (n ? Math.round(((n - omissionCount) / n) * 100) : 0);
    var fluScore = typeof sc.fluency === 'number' ? sc.fluency : null;
    var prosScore = typeof sc.prosody === 'number' ? sc.prosody : null;
    var pronScore = typeof sc.pronScore === 'number' ? sc.pronScore : accScore;

    // Extra strict word/phrase check (insertions or single-word mismatch)
    var formMismatch = formMismatchCount > 0;
    if (kind === 'word') {
      if (insertionCount > 0) {
        formMismatch = true;
      } else if (heardRaw && targetText) {
        var expList = expandTextToWords(normalizeForSpeech(targetText));
        var heardList = expandTextToWords(normalizeForSpeech(heardRaw));
        if (expList.length === 1) {
          if (heardList.length !== 1 || !speechWordEqual(expList[0], heardList[0])) {
            formMismatch = true;
          }
        } else if (expList.length >= 2 && heardList.length) {
          var lexEv = evaluateSpokenCandidate(targetText, heardRaw, 'word');
          if (!lexEv.pass || heardList.length > expList.length + 1) {
            formMismatch = true;
          }
        }
      }
      if (formMismatch && tokens.length === 1) {
        tokens[0].hit = false;
        tokens[0].tip = heardRaw ? ('聽到 ' + heardRaw.replace(/[.?!,]+$/, '')) : '字尾不符';
      }
    }

    // Live countdown already enforces overall sentence speed; Azure fluency <65 only catches big choppy mid-sentence gaps
    var choppyBreaks = (kind === 'sentence' && typeof fluScore === 'number' && fluScore < 65);

    var pronOk = false;
    var pass = false;
    if (kind === 'word') {
      if (n <= 1) {
        pronOk = omissionCount === 0 && accScore >= 68 && droppedPhonemeCount === 0 && !formMismatch;
      } else {
        pronOk = omissionCount === 0 && accScore >= 65 && severeCount === 0 && droppedPhonemeCount === 0 && !formMismatch;
      }
      pass = pronOk;
    } else {
      var compMin = n <= 6 ? 75 : 80;
      // Content words must not drop endings or mismatch word forms (like camp->came, gives->gi, work->works, love->樂)!
      pronOk = accScore >= 65 && compScore >= compMin && omissionCount <= 1 && contentFailCount === 0 && !formMismatch;
      pass = pronOk && !choppyBreaks;
    }

    return {
      state: pass ? 'pass' : 'retry',
      engine: 'azure',
      heard: heardRaw,
      accuracy: accScore,
      pronScore: pronScore,
      fluency: fluScore,
      completeness: compScore,
      prosody: prosScore,
      tooSlow: choppyBreaks,
      pronOk: pronOk,
      droppedPhoneme: droppedPhonemeCount > 0,
      formMismatch: formMismatch,
      hitCount: hitCount,
      totalWords: n,
      tokens: tokens
    };
  }

  function cleanReferenceForAzure(str) {
    return String(str || '')
      .replace(/\.{2,}|…/g, ' ')
      .replace(/[’‘]/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }

  function evaluateSpokenBest(expectedText, alternatives, kind) {
    var list = (alternatives || []).filter(function (s) { return s && String(s).trim(); });
    if (!list.length) return { pass: false, accuracy: 0, hitCount: 0, totalWords: expandTextToWords(normalizeForSpeech(expectedText)).length, tokens: [], heard: '' };
    var best = null;
    list.forEach(function (cand) {
      var res = evaluateSpokenCandidate(expectedText, cand, kind);
      if (!best || (res.pass && !best.pass) || (res.pass === best.pass && res.hitCount > best.hitCount)) {
        best = res;
      }
    });
    return best;
  }

  function encodePcmToWav16k(chunks, inputSampleRate) {
    var totalLen = 0;
    for (var i = 0; i < chunks.length; i++) totalLen += chunks[i].length;
    if (!totalLen) return null;

    var merged = new Float32Array(totalLen);
    var offset = 0;
    for (var j = 0; j < chunks.length; j++) {
      merged.set(chunks[j], offset);
      offset += chunks[j].length;
    }

    // Trim leading/trailing silence (tight 0.15s pre + 0.18s post padding to save F0 seconds without clipping consonants)
    var thresh = 0.012;
    var first = 0;
    while (first < totalLen && Math.abs(merged[first]) < thresh) first++;
    var last = totalLen - 1;
    while (last > first && Math.abs(merged[last]) < thresh) last--;
    var padPre = Math.round(inputSampleRate * 0.15);
    var padPost = Math.round(inputSampleRate * 0.18);
    var startIdx = first < last ? Math.max(0, first - padPre) : 0;
    var endIdx = first < last ? Math.min(totalLen, last + padPost) : totalLen;
    var trimmedLen = endIdx - startIdx;
    if (trimmedLen < Math.round(inputSampleRate * 0.15)) {
      startIdx = 0;
      endIdx = totalLen;
      trimmedLen = totalLen;
    }

    // Gentle gain normalization for soft voices (up to 4x, capped at 0.85 peak)
    var peakAbs = 0;
    for (var p = startIdx; p < endIdx; p++) {
      var a = Math.abs(merged[p]);
      if (a > peakAbs) peakAbs = a;
    }
    var gain = (peakAbs > 0.005 && peakAbs < 0.25) ? Math.min(4.0, 0.72 / peakAbs) : 1.0;

    // Downsample to 16,000 Hz mono via linear interpolation
    var targetRate = 16000;
    var ratio = inputSampleRate / targetRate;
    var outLen = Math.max(1, Math.round(trimmedLen / ratio));
    var buf = new ArrayBuffer(44 + outLen * 2);
    var view = new DataView(buf);

    function writeAscii(pos, str) {
      for (var k = 0; k < str.length; k++) view.setUint8(pos + k, str.charCodeAt(k));
    }

    writeAscii(0, 'RIFF');
    view.setUint32(4, 36 + outLen * 2, true);
    writeAscii(8, 'WAVE');
    writeAscii(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, targetRate, true);
    view.setUint32(28, targetRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeAscii(36, 'data');
    view.setUint32(40, outLen * 2, true);

    var writePos = 44;
    for (var n = 0; n < outLen; n++) {
      var srcPos = startIdx + n * ratio;
      var idx0 = Math.floor(srcPos);
      var idx1 = idx0 + 1 < endIdx ? idx0 + 1 : idx0;
      var frac = srcPos - idx0;
      var sample = (merged[idx0] + (merged[idx1] - merged[idx0]) * frac) * gain;
      if (sample > 1) sample = 1;
      else if (sample < -1) sample = -1;
      view.setInt16(writePos, sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff), true);
      writePos += 2;
    }

    return new Blob([buf], { type: 'audio/wav' });
  }

  function startWavSpeechCheck(checkKey, targetText, kind, onUpdate, opts) {
    opts = opts || {};
    var skipAzure = !!opts.skipAzure;
    var maxSpeakSec = kind === 'sentence' ? calcSentenceLimitSec(targetText) : 4.0;
    var maxSpeakMs = Math.round(maxSpeakSec * 1000);
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      onUpdate({
        state: 'unsupported',
        message: '⚠️ 此瀏覽器無法存取麥克風，請改用 Safari 或 Chrome 開啟。'
      });
      return;
    }
    var AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      onUpdate({
        state: 'unsupported',
        message: '⚠️ 此瀏覽器不支援錄音格式，請更新 Safari 或 Chrome。'
      });
      return;
    }

    var settled = false;
    var transcribing = false;
    var heardVoice = false;
    var peakRms = 0;
    var startedAt = Date.now();
    var firstVoiceAt = 0;
    var lastVoiceAt = 0;
    var lastUiTick = 0;
    var chunks = [];
    var sampleRate = 48000;
    var stream = null;
    var ctx = null;
    var sourceNode = null;
    var procNode = null;
    var silentGain = null;

    // Unlock AudioContext synchronously inside the user tap gesture (critical for iOS Safari & Chrome)
    try {
      ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        try { ctx.resume(); } catch (e) {}
      }
      sampleRate = ctx.sampleRate || 48000;
    } catch (e) {
      onUpdate({ state: 'error', message: '⚠️ 無法啟動錄音元件，請再點一次 🎤。' });
      return;
    }

    function releaseHardware() {
      if (activeRecTimer) { window.clearTimeout(activeRecTimer); activeRecTimer = null; }
      if (activeRecSilenceTimer) { window.clearTimeout(activeRecSilenceTimer); activeRecSilenceTimer = null; }
      if (procNode) {
        try { procNode.onaudioprocess = null; procNode.disconnect(); } catch (e) {}
        procNode = null;
      }
      if (sourceNode) {
        try { sourceNode.disconnect(); } catch (e) {}
        sourceNode = null;
      }
      if (silentGain) {
        try { silentGain.disconnect(); } catch (e) {}
        silentGain = null;
      }
      if (stream) {
        try {
          stream.getTracks().forEach(function (t) { t.stop(); });
        } catch (e) {}
        stream = null;
      }
      if (ctx) {
        try { ctx.close(); } catch (e) {}
        ctx = null;
      }
    }

    function finish(payload) {
      if (settled) return;
      settled = true;
      releaseHardware();
      if (activeWavSession === sess) activeWavSession = null;
      if (activeRecKey === checkKey) {
        activeRecKey = '';
        activeRecCancelCb = null;
        activeRecFinishNowCb = null;
      }
      onUpdate(payload);
    }

    function stopAndTranscribe(fromUserStop) {
      if (settled || transcribing) return;
      transcribing = true;
      releaseHardware();

      if (!chunks.length || (!heardVoice && peakRms < 0.010 && !fromUserStop)) {
        finish({ state: 'error', message: '🔇 沒有聽到聲音，請等看到「🟢 開始唸！」再開口。' });
        return;
      }
      if (!chunks.length || peakRms < 0.006) {
        finish({ state: 'error', message: '🔇 沒有收到聲音，請再點 🎤 靠近麥克風唸一次。' });
        return;
      }

      var wavBlob = encodePcmToWav16k(chunks, sampleRate);
      chunks = [];
      if (!wavBlob || wavBlob.size < 1600) {
        finish({ state: 'error', message: '🔇 錄音時間太短，請等看到「🟢 開始唸！」再開口。' });
        return;
      }

      var useAzureNow = !skipAzure && azureStatus !== 'fallback';
      onUpdate({
        state: 'processing',
        heard: '',
        message: useAzureNow ? '⏳ AI 發音精評中…' : '⏳ 辨識中…'
      });

      function runWhisperFallback(quotaJustHit) {
        fetch('/api/stt', {
          method: 'POST',
          headers: { 'Content-Type': 'audio/wav' },
          body: wavBlob
        })
          .then(function (r) { return r.json(); })
          .then(function (data) {
            if (settled) return;
            if (!data || !data.ok) {
              finish({
                state: 'error',
                message: (data && data.message) || '⚠️ 語音辨識失敗，請再點一次 🎤。'
              });
              return;
            }
            var text = String(data.text || '').trim();
            if (!text) {
              finish({ state: 'error', message: '🔇 沒有聽清楚英文，請再點 🎤 靠近麥克風唸一次。' });
              return;
            }
            var evRes = evaluateSpokenBest(targetText, [text], kind);
            finish({
              state: evRes.pass ? 'pass' : 'retry',
              engine: 'free',
              alreadyPassedFree: skipAzure,
              quotaFallback: !skipAzure && (!!quotaJustHit || azureFallbackReason === 'quota'),
              heard: evRes.heard,
              accuracy: evRes.accuracy,
              hitCount: evRes.hitCount,
              totalWords: evRes.totalWords,
              tokens: evRes.tokens
            });
          })
          .catch(function () {
            if (settled) return;
            finish({ state: 'error', message: '⚠️ 語音連線異常，請確認網路後再點 🎤。' });
          });
      }

      if (useAzureNow) {
        var cleanRef = cleanReferenceForAzure(targetText);
        fetch('/api/pron-assess?profile=class', {
          method: 'POST',
          headers: {
            'Content-Type': 'audio/wav',
            'X-Reference-Text-B64': utf8ToBase64(cleanRef)
          },
          body: wavBlob
        })
          .then(function (r) { return r.json(); })
          .then(function (data) {
            if (settled) return;
            if (data && data.ok) {
              azureStatus = 'ready';
              finish(evaluateAzureAssessment(data, kind, targetText));
              return;
            }
            var code = data && data.code ? String(data.code) : '';
            if (code === 'NO_SPEECH' || code === 'AUDIO_TOO_SHORT') {
              finish({ state: 'error', message: (data && data.message) || '🔇 沒有清楚收到英文語音，請靠近麥克風再唸一次。' });
              return;
            }
            var quotaHit = code === 'QUOTA_EXCEEDED';
            if (quotaHit || code === 'NOT_CONFIGURED' || code === 'INVALID_KEY') {
              azureStatus = 'fallback';
              azureFallbackReason = quotaHit ? 'quota' : 'unconfigured';
            }
            runWhisperFallback(quotaHit);
          })
          .catch(function () {
            if (settled) return;
            runWhisperFallback(false);
          });
      } else {
        runWhisperFallback(false);
      }
    }

    var sess = { cleanup: releaseHardware };
    activeWavSession = sess;
    activeRecKey = checkKey;
    activeRecCancelCb = function () {
      if (!settled) {
        settled = true;
        releaseHardware();
        onUpdate({ state: 'cancelled' });
      }
    };
    activeRecFinishNowCb = function () {
      if (!transcribing) stopAndTranscribe(true);
    };

    // Neutral waiting state (NOT red!) until the mic is actually capturing audio
    onUpdate({
      state: 'preparing',
      heard: '',
      message: '⏳ 麥克風準備中，請稍候再開口…'
    });

    var constraints = {
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    };

    navigator.mediaDevices.getUserMedia(constraints)
      .catch(function () {
        return navigator.mediaDevices.getUserMedia({ audio: true });
      })
      .then(function (mediaStream) {
        if (settled) {
          try { mediaStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
          return;
        }
        stream = mediaStream;
        if (!ctx) {
          finish({ state: 'error', message: '⚠️ 錄音中斷，請再點一次 🎤。' });
          return;
        }
        if (ctx.state === 'suspended') {
          try { ctx.resume(); } catch (e) {}
        }
        sampleRate = ctx.sampleRate || 48000;
        startedAt = Date.now();
        sourceNode = ctx.createMediaStreamSource(stream);
        procNode = ctx.createScriptProcessor(4096, 1, 1);
        silentGain = ctx.createGain();
        silentGain.gain.value = 0;

        var silenceLimitMs = kind === 'word' ? 1050 : 1200;

        procNode.onaudioprocess = function (ev) {
          if (settled || transcribing) return;
          var input = ev.inputBuffer.getChannelData(0);
          var copy = new Float32Array(input.length);
          var sumSq = 0;
          for (var i = 0; i < input.length; i++) {
            var v = input[i];
            copy[i] = v;
            sumSq += v * v;
          }
          chunks.push(copy);
          var rms = Math.sqrt(sumSq / input.length);
          if (rms > peakRms) peakRms = rms;

          var now = Date.now();
          if (rms >= 0.016) {
            if (!heardVoice) {
              heardVoice = true;
              firstVoiceAt = now;
            }
            lastVoiceAt = now;
          }

          if (heardVoice && firstVoiceAt) {
            var spokenSpanMs = lastVoiceAt - firstVoiceAt;
            // Live sentence time limit: if still actively speaking past limit, abort immediately without burning F0!
            if (kind === 'sentence' && spokenSpanMs > maxSpeakMs) {
              chunks = [];
              finish({
                state: 'timeout',
                message: '⏱️ 超過限時 ' + maxSpeakSec + ' 秒囉 — 請先練熟，再把整句連起來順順唸一次！'
              });
              return;
            }
            if ((now - lastVoiceAt) >= silenceLimitMs && (now - startedAt) >= 850) {
              stopAndTranscribe(false);
              return;
            }
            if (now - lastUiTick >= 200) {
              lastUiTick = now;
              if (kind === 'sentence') {
                var elapsedMs = now - firstVoiceAt;
                var remainSec = Math.max(0, (maxSpeakMs - elapsedMs) / 1000);
                var pct = Math.max(0, Math.min(100, Math.round((remainSec / maxSpeakSec) * 100)));
                onUpdate({
                  state: 'listening',
                  heard: '',
                  remainPct: pct,
                  message: '🔴 錄音中… 剩 ' + remainSec.toFixed(1) + ' 秒（唸完自動評分）'
                });
              } else {
                onUpdate({
                  state: 'listening',
                  heard: '',
                  message: '🔴 錄音中…（唸完自動評分，或點 ⏹）'
                });
              }
            }
          }
        };

        sourceNode.connect(procNode);
        procNode.connect(silentGain);
        silentGain.connect(ctx.destination);

        // NOW the mic is truly live and recording!
        onUpdate({
          state: 'listening',
          heard: '',
          remainPct: kind === 'sentence' ? 100 : null,
          message: kind === 'word'
            ? '🟢 開始唸！請唸出字詞'
            : ('🟢 開始唸！（限時 ' + maxSpeakSec + ' 秒，開口才開始倒數）')
        });

        // No-speech / safety timeout (if they never start speaking within 5.5s, stop cleanly)
        activeRecTimer = window.setTimeout(function () {
          if (settled || transcribing) return;
          if (!heardVoice) {
            chunks = [];
            finish({ state: 'error', message: '🔇 沒有聽到聲音，請看到「🟢 開始唸！」後再開口。' });
          } else {
            stopAndTranscribe(false);
          }
        }, kind === 'word' ? 6000 : Math.round((maxSpeakSec + 5.5) * 1000));
      })
      .catch(function (err) {
        if (settled) return;
        var name = (err && err.name) ? String(err.name) : '';
        var msg = '⚠️ 無法開啟麥克風，請再點一次 🎤。';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          msg = '⚠️ 請先允許瀏覽器存取麥克風權限，再點一次 🎤。';
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          msg = '⚠️ 找不到麥克風裝置。';
        }
        finish({ state: 'error', message: msg });
      });
  }

  function startSpeechCheck(checkKey, targetText, kind, onUpdate, opts) {
    opts = opts || {};
    var skipAzure = !!opts.skipAzure;
    if (activeRecKey === checkKey && (activeRec || activeWavSession)) {
      stopSpeechCheck(true);
      return;
    }
    stopAudio();
    stopSpeechCheck(false);

    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    // Tier 1: While Azure F0 has quota AND item is not already passed, ALL devices use 16kHz PCM WAV -> /api/pron-assess.
    // Tier 2 (already passed OR monthly F0 quota full): iOS & non-SR browsers use free Whisper; Mac/Windows/Android use $0 local SR.
    if ((!skipAzure && azureStatus !== 'fallback') || isIOSDevice || !SR) {
      startWavSpeechCheck(checkKey, targetText, kind, onUpdate, { skipAzure: skipAzure });
      return;
    }

    var settled = false;
    var started = false;
    var latestCandidates = [];
    var lastHeardText = '';
    var firstInterimAt = 0;
    var maxSpeakSec = kind === 'sentence' ? calcSentenceLimitSec(targetText) : 4.0;
    var maxSpeakMs = Math.round(maxSpeakSec * 1000);
    var currentRec = null;

    activeRecKey = checkKey;

    function clearTimers() {
      if (activeRecTimer) { window.clearTimeout(activeRecTimer); activeRecTimer = null; }
      if (activeRecSilenceTimer) { window.clearTimeout(activeRecSilenceTimer); activeRecSilenceTimer = null; }
      if (activeRecStartGuard) { window.clearTimeout(activeRecStartGuard); activeRecStartGuard = null; }
    }

    function teardownRec(r, forceAbort) {
      if (!r) return;
      try {
        r.onstart = null;
        r.onresult = null;
        r.onerror = null;
        r.onend = null;
        if (forceAbort) r.abort();
        else r.stop();
      } catch (e) {}
    }

    function finish(payload, forceAbort) {
      if (settled) return;
      settled = true;
      clearTimers();
      var r = currentRec;
      currentRec = null;
      if (activeRec === r) activeRec = null;
      if (activeRecKey === checkKey) {
        activeRecKey = '';
        activeRecCancelCb = null;
        activeRecFinishNowCb = null;
      }
      teardownRec(r, !!forceAbort);
      onUpdate(payload);
    }

    function gradeAndStop(fromUserStop) {
      if (settled) return;
      if (latestCandidates.length) {
        var evRes = evaluateSpokenBest(targetText, latestCandidates, kind);
        finish({
          state: evRes.pass ? 'pass' : 'retry',
          engine: 'free',
          alreadyPassedFree: skipAzure,
          quotaFallback: !skipAzure && azureFallbackReason === 'quota',
          heard: evRes.heard,
          accuracy: evRes.accuracy,
          hitCount: evRes.hitCount,
          totalWords: evRes.totalWords,
          tokens: evRes.tokens
        }, false);
      } else {
        finish({ state: 'error', message: '🔇 沒有收到聲音，請看到「🟢 開始唸！」後再開口。' }, !!fromUserStop);
      }
    }

    activeRecCancelCb = function () {
      if (!settled) {
        settled = true;
        clearTimers();
        teardownRec(currentRec, true);
        currentRec = null;
        onUpdate({ state: 'cancelled' });
      }
    };
    activeRecFinishNowCb = function () { gradeAndStop(true); };

    onUpdate({
      state: 'preparing',
      heard: '',
      message: '⏳ 麥克風準備中，請稍候再開口…'
    });

    function launchAttempt(attemptNum) {
      if (settled) return;
      clearTimers();
      var rec = new SR();
      rec.lang = 'en-US';
      rec.interimResults = true;
      rec.maxAlternatives = 5;
      rec.continuous = false;

      currentRec = rec;
      activeRec = rec;
      started = false;

      rec.onstart = function () {
        if (settled || currentRec !== rec) return;
        started = true;
        if (activeRecStartGuard) { window.clearTimeout(activeRecStartGuard); activeRecStartGuard = null; }
        onUpdate({
          state: 'listening',
          heard: '',
          remainPct: kind === 'sentence' ? 100 : null,
          message: kind === 'word'
            ? '🟢 開始唸！請唸出字詞'
            : ('🟢 開始唸！（限時 ' + maxSpeakSec + ' 秒，唸完自動評分）')
        });
      };

      rec.onresult = function (ev) {
        if (settled || currentRec !== rec) return;
        started = true;
        if (activeRecStartGuard) { window.clearTimeout(activeRecStartGuard); activeRecStartGuard = null; }
        var combined = [];
        var allFinal = ev.results.length > 0;
        for (var i = 0; i < ev.results.length; i++) {
          var r = ev.results[i];
          if (!r.isFinal) allFinal = false;
          var maxAlt = Math.min(r.length, 5);
          for (var j = 0; j < maxAlt; j++) {
            var t = (r[j] && r[j].transcript) ? String(r[j].transcript).trim() : '';
            if (t) combined[j] = ((combined[j] || '') + ' ' + t).trim();
          }
          var primary = (r[0] && r[0].transcript) ? String(r[0].transcript).trim() : '';
          if (primary) {
            for (var j2 = maxAlt; j2 < combined.length; j2++) {
              if (combined[j2]) combined[j2] = (combined[j2] + ' ' + primary).trim();
            }
          }
        }
        var cands = combined.filter(Boolean);
        if (cands.length) {
          latestCandidates = cands;
          var changed = cands[0] !== lastHeardText;
          lastHeardText = cands[0];
          var nowSr = Date.now();
          if (!firstInterimAt) firstInterimAt = nowSr;

          if (kind === 'sentence' && !allFinal && (nowSr - firstInterimAt) > maxSpeakMs) {
            finish({
              state: 'timeout',
              message: '⏱️ 超過限時 ' + maxSpeakSec + ' 秒囉 — 請先練熟，再把整句連起來順順唸一次！'
            }, true);
            return;
          }

          onUpdate({
            state: 'listening',
            heard: cands[0],
            message: '🔴 ' + cands[0]
          });

          if (allFinal) {
            var evRes = evaluateSpokenBest(targetText, cands, kind);
            finish({
              state: evRes.pass ? 'pass' : 'retry',
              engine: 'free',
              alreadyPassedFree: skipAzure,
              quotaFallback: !skipAzure && azureFallbackReason === 'quota',
              heard: evRes.heard,
              accuracy: evRes.accuracy,
              hitCount: evRes.hitCount,
              totalWords: evRes.totalWords,
              tokens: evRes.tokens
            }, false);
            return;
          }

          if (changed) {
            if (activeRecSilenceTimer) window.clearTimeout(activeRecSilenceTimer);
            activeRecSilenceTimer = window.setTimeout(function () {
              gradeAndStop(false);
            }, kind === 'word' ? 1200 : 1400);
          }
        }
      };

      rec.onerror = function (ev) {
        if (settled || currentRec !== rec) return;
        var code = ev && ev.error ? ev.error : '';
        if (latestCandidates.length && (code === 'no-speech' || code === 'aborted')) {
          gradeAndStop(false);
          return;
        }
        var msg = '⚠️ 語音辨識未成功，請再點一次 🎤。';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          msg = '⚠️ 請先允許瀏覽器使用麥克風權限，再點一次 🎤。';
        } else if (code === 'no-speech') {
          msg = '🔇 沒有聽到聲音，請看到「🟢 開始唸！」後再開口。';
        } else if (code === 'network') {
          msg = '⚠️ 語音檢測需要網路連線，請確認連線後再試。';
        }
        finish({ state: 'error', message: msg }, true);
      };

      rec.onend = function () {
        if (settled || currentRec !== rec) return;
        gradeAndStop(false);
      };

      activeRecTimer = window.setTimeout(function () {
        if (!settled && currentRec === rec) gradeAndStop(false);
      }, kind === 'word' ? 7000 : Math.round((maxSpeakSec + 5.5) * 1000));

      try {
        rec.start();
      } catch (e) {
        if (attemptNum === 0) {
          teardownRec(rec, true);
          window.setTimeout(function () { launchAttempt(1); }, 260);
        } else {
          finish({ state: 'error', message: '⚠️ 麥克風尚未就緒，請再點一次 🎤。' }, true);
        }
      }
    }

    launchAttempt(0);
  }

  // === Step 4 Full-Sentence Dictation Smart Diff Engine ===
  var CONTRACTIONS = {
    "don't": 'do not', "doesn't": 'does not', "didn't": 'did not',
    "can't": 'cannot', "won't": 'will not', "isn't": 'is not',
    "aren't": 'are not', "wasn't": 'was not', "weren't": 'were not',
    "haven't": 'have not', "hasn't": 'has not', "hadn't": 'had not',
    "it's": 'it is', "that's": 'that is', "what's": 'what is',
    "there's": 'there is', "he's": 'he is', "she's": 'she is',
    "i'm": 'i am', "you're": 'you are', "we're": 'we are', "they're": 'they are',
    "i've": 'i have', "you've": 'you have', "we've": 'we have', "they've": 'they have',
    "i'll": 'i will', "you'll": 'you will', "we'll": 'we will', "they'll": 'they will',
    "let's": 'let us', "wouldn't": 'would not', "couldn't": 'could not', "shouldn't": 'should not'
  };

  var NUM_WORDS = {
    '1': 'one', '2': 'two', '3': 'three', '4': 'four', '5': 'five',
    '6': 'six', '7': 'seven', '8': 'eight', '9': 'nine', '10': 'ten',
    '15': 'fifteen', '20': 'twenty', '30': 'thirty', '400': 'four hundred',
    '5:30': 'five thirty', '9:30': 'nine thirty', '8:15': 'eight fifteen', '9:15': 'nine fifteen'
  };

  function expandTextToWords(str) {
    var s = String(str || '').toLowerCase()
      .replace(/[’‘`]/g, "'")
      .replace(/[—–-]/g, ' ');
    Object.keys(NUM_WORDS).forEach(function (k) {
      if (k.indexOf(':') !== -1) {
        s = s.replace(new RegExp(k.replace(':', ':'), 'g'), NUM_WORDS[k]);
      }
    });
    Object.keys(CONTRACTIONS).forEach(function (k) {
      s = s.replace(new RegExp('\\b' + k + '\\b', 'g'), CONTRACTIONS[k]);
    });
    var arr = s.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
    var out = [];
    arr.forEach(function (w) {
      if (NUM_WORDS[w]) {
        NUM_WORDS[w].split(' ').forEach(function (nw) { out.push(nw); });
      } else {
        out.push(w);
      }
    });
    return out;
  }

  function evaluateDictation(expectedSentence, userTyped) {
    var expWords = expandTextToWords(expectedSentence);
    var usrWords = expandTextToWords(userTyped);
    var n = expWords.length;
    var m = usrWords.length;

    var dp = new Array(n + 1);
    for (var i = 0; i <= n; i++) dp[i] = new Uint16Array(m + 1);
    for (var r = 1; r <= n; r++) {
      for (var c = 1; c <= m; c++) {
        if (expWords[r - 1] === usrWords[c - 1]) {
          dp[r][c] = dp[r - 1][c - 1] + 1;
        } else {
          dp[r][c] = dp[r - 1][c] >= dp[r][c - 1] ? dp[r - 1][c] : dp[r][c - 1];
        }
      }
    }

    var matchUsr = new Array(n).fill(-1);
    var usedUsr = new Array(m).fill(false);
    var ri = n;
    var ci = m;
    while (ri > 0 && ci > 0) {
      if (expWords[ri - 1] === usrWords[ci - 1] && dp[ri][ci] === dp[ri - 1][ci - 1] + 1) {
        matchUsr[ri - 1] = ci - 1;
        usedUsr[ci - 1] = true;
        ri--;
        ci--;
      } else if (dp[ri - 1][ci] >= dp[ri][ci - 1]) {
        ri--;
      } else {
        ci--;
      }
    }

    // Build non-spoiling clue items: matched words, missing slots, or wrong-word replacements
    var clues = [];
    var hitCount = 0;
    var missCount = 0;
    var wrongCount = 0;

    var uCursor = 0;
    for (var k = 0; k < n; k++) {
      if (matchUsr[k] !== -1) {
        // Any extra unmatched user words before this match
        var extras = [];
        while (uCursor < matchUsr[k]) {
          if (!usedUsr[uCursor]) extras.push(usrWords[uCursor]);
          uCursor++;
        }
        if (extras.length) {
          // Attach extras to previous missing slot as "wrong typed" if adjacent
          if (clues.length && clues[clues.length - 1].kind === 'missing') {
            clues[clues.length - 1].kind = 'wrong';
            clues[clues.length - 1].typed = extras.join(' ');
            missCount--;
            wrongCount++;
          } else {
            clues.push({ kind: 'extra', typed: extras.join(' ') });
            wrongCount++;
          }
        }
        clues.push({ kind: 'hit', word: expWords[k] });
        hitCount++;
        uCursor = matchUsr[k] + 1;
      } else {
        clues.push({
          kind: 'missing',
          expectedLen: expWords[k].length,
          firstLetter: expWords[k].charAt(0),
          expectedWord: expWords[k]
        });
        missCount++;
      }
    }
    // Trailing extra user words
    var trail = [];
    while (uCursor < m) {
      if (!usedUsr[uCursor]) trail.push(usrWords[uCursor]);
      uCursor++;
    }
    if (trail.length) {
      if (clues.length && clues[clues.length - 1].kind === 'missing') {
        clues[clues.length - 1].kind = 'wrong';
        clues[clues.length - 1].typed = trail.join(' ');
        missCount--;
        wrongCount++;
      } else {
        clues.push({ kind: 'extra', typed: trail.join(' ') });
        wrongCount++;
      }
    }

    var allPerfect = (hitCount === n && wrongCount === 0 && missCount === 0);
    return {
      allPerfect: allPerfect,
      hitCount: hitCount,
      totalWords: n,
      missCount: missCount,
      wrongCount: wrongCount,
      clues: clues
    };
  }

  function cleanupAll() {
    stopSpeechCheck();
    stopAudio();
  }

  function buildMiniUnitEnergyStrip(prog) {
    var vPassed = countVocabPassed(prog);
    var vDone = vPassed >= 50;
    var vCells = vDone ? 4 : (vPassed > 0 ? Math.max(1, Math.min(4, Math.ceil((vPassed / 50) * 4))) : 0);
    var parts = [
      { label: '例句', filled: vCells, total: 4, done: vDone },
      { label: '挖空', filled: Math.min(4, Math.floor(((prog.step1 && prog.step1.hitCount) || 0) / 5)), total: 4, done: ((prog.step1 && prog.step1.hitCount) || 0) >= 20 },
      { label: '判意', filled: Math.min(4, Math.floor(((prog.step2 && prog.step2.hitCount) || 0) / 5)), total: 4, done: ((prog.step2 && prog.step2.hitCount) || 0) >= 20 },
      { label: '回答', filled: Math.min(4, Math.floor(((prog.step3 && prog.step3.hitCount) || 0) / 5)), total: 4, done: ((prog.step3 && prog.step3.hitCount) || 0) >= 20 },
      { label: '聽寫', filled: Math.min(4, Math.floor(((prog.step4 && prog.step4.hitCount) || 0) / 5)), total: 4, done: ((prog.step4 && prog.step4.hitCount) || 0) >= 20 }
    ];
    var wrap = el('div', 'kmzLUnitEnergyRow');
    parts.forEach(function (pt) {
      var seg = el('div', 'kmzLUnitSeg');
      seg.appendChild(el('span', 'kmzLUnitSegLbl' + (pt.done ? ' isDone' : ''), pt.label));
      var cells = el('div', 'kmzLUnitSegCells');
      for (var i = 0; i < pt.total; i++) {
        var lit = i < pt.filled;
        cells.appendChild(el('span', 'kmzLUnitSegCell' + (lit ? (pt.done ? ' isLitDone' : ' isLit') : ''), ''));
      }
      seg.appendChild(cells);
      wrap.appendChild(seg);
    });
    return wrap;
  }

  // === Render Listening Folder List (Inside 高一起航 / 高二破浪 -> 聽力練習) ===
  function renderUnitList(container, grade) {
    var g = normGrade(grade);
    container.replaceChildren();
    container.appendChild(el('p', 'kmzSGNotice', '正在載入聽力清單…'));

    loadIndex(g).then(function (idx) {
      container.replaceChildren();

      var grid = el('div', 'unitTabs unitIndex kmzG1FolderGrid');
      (idx.units || []).forEach(function (unit) {
        var prog = getUnitProg(unit.id);
        var hitTotal = (prog.step1.hitCount || 0) + (prog.step2.hitCount || 0) + (prog.step3.hitCount || 0) + (prog.step4.hitCount || 0);
        var vPassed = countVocabPassed(prog);
        var btn = el('button', 'kmzG1FolderItem kmzLUnitItem' + (unit.ready ? ' isReady' : ' isPending'));
        btn.type = 'button';

        var left = el('div', 'kmzLUnitMain');
        left.appendChild(el('span', 'kmzG1FolderLabel', unit.label));
        left.appendChild(buildMiniUnitEnergyStrip(prog));
        btn.appendChild(left);

        var right = el('div', 'kmzLUnitRight');
        if (prog.completed) {
          right.appendChild(el('span', 'kmzG1FolderPassTag', '✓ 通過 ' + hitTotal + '/80 題'));
        } else if (hitTotal > 0) {
          right.appendChild(el('span', 'kmzG1FolderPassTag isVocabOnly', '通過 ' + hitTotal + '/80 題'));
        } else if (vPassed > 0) {
          right.appendChild(el('span', 'kmzG1FolderPassTag isVocabOnly', '例句 ' + vPassed + '/50'));
        } else {
          right.appendChild(el('span', 'kmzLStartChip', '開始 →'));
        }
        btn.appendChild(right);

        if (unit.ready) {
          btn.addEventListener('click', function () {
            openListeningUnit(unit.id, 'push', g);
          });
        } else {
          btn.disabled = true;
        }
        grid.appendChild(btn);
      });
      container.appendChild(grid);
    }).catch(function () {
      container.replaceChildren();
      container.appendChild(el('p', 'emptyFolderNote', '聽力清單載入失敗，請重新整理頁面。'));
    });
  }

  // === Main 5-Stage Listening Window (0: 50 Vocab/Phrases, 1: Cloze, 2: Stance, 3: Response, 4: Full Dictation) ===
  function openListeningUnit(unitId, routeMode, grade) {
    var b = bridge();
    if (!b || !b.openG1CleanWindow) return;
    cleanupAll();

    var g = grade ? normGrade(grade) : unitGrade(unitId);
    var gTitle = g === 'g2' ? '高二破浪｜聽力練習' : '高一起航｜聽力練習';
    b.saveG1Route({ grade: g, view: 'listening-unit', id: unitId }, routeMode || 'push');
    b.openG1CleanWindow(gTitle, function (view) {
      var backBtn = el('button', 'kmzG1NavBtn', '← 回聽力清單');
      backBtn.type = 'button';
      backBtn.addEventListener('click', function () {
        cleanupAll();
        b.openG1CleanFolders('push', g, 'listening');
      });
      view.bar.insertBefore(backBtn, view.bar.firstChild);

      view.body.replaceChildren();
      view.body.appendChild(el('p', 'kmzSGNotice', '正在載入本回 50 個單字片語與 80 題聽力題庫…'));

      loadUnit(unitId).then(function (unit) {
        if (view.heading) view.heading.textContent = unit.label;
        var prog = getUnitProg(unit.id);
        var isTeacher = !!(b.isTeacherPreview && b.isTeacherPreview());
        var activeStep = -1; // Start on the clean 5-part flowchart roadmap!
        var rate = 1.0;

        // Warm-up vocab UI state
        var vFilter = 'all'; // 'all' | 'word' | 'phrase' | 'star'
        var vHideZh = false;
        var vAutoPlaying = false;
        var vActiveId = '';
        var vSpeechResults = {};
        var RATES = [1.0, 0.85, 0.75, 0.5];

        function rateShortLabel(r) {
          return r === 1.0 ? '1.0x' : (r + 'x');
        }

        function syncRateUI() {
          if (audioEl) applyPlaybackRate(audioEl, rate);
          view.body.querySelectorAll('.kmzLRatePill').forEach(function (ctrl) {
            if (ctrl.tagName === 'SELECT') {
              ctrl.value = String(rate);
            } else {
              ctrl.textContent = rateShortLabel(rate);
            }
            ctrl.classList.toggle('isSlow', rate < 1.0);
          });
          view.body.querySelectorAll('.kmzLInlineSpeedBtn').forEach(function (btn) {
            btn.classList.toggle('isActive', Number(btn.dataset.rate) === rate);
          });
        }

        function buildRateSelect() {
          var sel = document.createElement('select');
          sel.className = 'kmzLRatePill' + (rate < 1.0 ? ' isSlow' : '');
          sel.setAttribute('aria-label', '選擇播放語速');
          sel.title = '選擇播放語速（1.0x / 0.85x / 0.75x / 0.5x）';
          RATES.forEach(function (r) {
            var opt = document.createElement('option');
            opt.value = String(r);
            opt.textContent = rateShortLabel(r);
            if (r === rate) opt.selected = true;
            sel.appendChild(opt);
          });
          sel.addEventListener('change', function () {
            var nextR = Number(sel.value);
            if (!isNaN(nextR) && nextR > 0) {
              rate = nextR;
              syncRateUI();
            }
          });
          return sel;
        }

        function buildInlineSpeedControl() {
          var grp = el('div', 'kmzLInlineSpeed');
          grp.appendChild(el('span', 'kmzLSpeedLabel', '語速'));
          [0.5, 0.75, 0.85, 1.0].forEach(function (r) {
            var spBtn = el('button', 'kmzLSpeedBtn kmzLInlineSpeedBtn' + (rate === r ? ' isActive' : ''), r === 1.0 ? '1.0x' : (r + 'x'));
            spBtn.type = 'button';
            spBtn.dataset.rate = String(r);
            spBtn.addEventListener('click', function () {
              rate = r;
              syncRateUI();
            });
            grp.appendChild(spBtn);
          });
          return grp;
        }

        // Continuous 1..20 navigation helper per step (resumes at first unpassed question)
        function findFirstUnpassed(items, isPassedFn) {
          for (var i = 0; i < (items || []).length; i++) {
            if (!isPassedFn(items[i])) return i;
          }
          return 0;
        }
        function makeStepNav(initialIdx) {
          return { idx: initialIdx || 0, checkpoint: false };
        }
        var nav1 = makeStepNav(findFirstUnpassed(unit.step1_cloze, function (it) { return !!(prog.step1.results && prog.step1.results[it.id]); }));
        var nav2 = makeStepNav(findFirstUnpassed(unit.step2_stance, function (it) { return !!(prog.step2.answers && prog.step2.answers[it.id] === it.answer); }));
        var nav3 = makeStepNav(findFirstUnpassed(unit.step3_response, function (it) { return !!(prog.step3.answers && prog.step3.answers[it.id] === it.answer); }));
        var nav4 = makeStepNav(findFirstUnpassed(unit.step4_fullDict, function (it) { return !!(prog.step4.results && prog.step4.results[it.id]); }));

        function buildQuestionStrip(items, currentIdx, getStatusFn, onJump) {
          var strip = el('div', 'kmzLQStrip');
          var gSize = 5;
          var groups = Math.ceil(items.length / gSize);
          for (var g = 0; g < groups; g++) {
            var grp = el('div', 'kmzLQGroup');
            var start = g * gSize;
            var end = Math.min(items.length, start + gSize);
            for (var idx = start; idx < end; idx++) {
              (function (qIdx, item) {
                var st = getStatusFn(item); // 'hit' | 'miss' | 'todo'
                var cls = 'kmzLQDot';
                if (qIdx === currentIdx) cls += ' isCur';
                if (st === 'hit') cls += ' isHit';
                else if (st === 'miss') cls += ' isMiss';
                var btn = el('button', cls, String(qIdx + 1));
                btn.type = 'button';
                btn.title = '第 ' + (qIdx + 1) + ' 題' + (st === 'hit' ? '（已通過）' : (st === 'miss' ? '（待重練）' : ''));
                btn.addEventListener('click', function () {
                  stopAudio();
                  onJump(qIdx);
                });
                grp.appendChild(btn);
              })(idx, items[idx]);
            }
            strip.appendChild(grp);
          }
          return strip;
        }

        // Step 1 (Drag-and-drop cloze) local state
        var s1Typing = false;
        var s1Sel = [];
        var s1SlotSt = [];
        var s1Status = 'idle'; // 'idle' | 'retry' | 'solved' | 'revealed'
        var s1Attempts = 0;

        // Step 2 (Listen for stance/meaning) local state
        var s2Played = false;
        var s2Picked = null;

        // Step 3 (Listen & Respond Part B) local state
        var s3Played = false;
        var s3Picked = null;
        var s3BlindOpts = true;

        // Step 4 (Full-sentence dictation) local state
        var s4Typed = '';
        var s4Slots = [];
        var s4UseSlots = false;
        var s4Replays = 0;
        var s4Attempts = 0;
        var s4Eval = null;
        var s4ShowInitials = false;
        var s4Status = 'idle'; // 'idle' | 'retry' | 'solved' | 'revealed'

        function resetS1For(idx) {
          nav1.idx = idx;
          nav1.checkpoint = false;
          s1Status = 'idle';
          s1Attempts = 0;
          var item = (unit.step1_cloze || [])[idx];
          var cnt = 0;
          if (item) {
            (item.tokens || []).forEach(function (tk) { if (typeof tk === 'object' && tk.blank) cnt++; });
          }
          s1Sel = new Array(cnt).fill('');
          s1SlotSt = new Array(cnt).fill('');
        }
        function resetS2For(idx) {
          nav2.idx = idx;
          nav2.checkpoint = false;
          s2Played = false;
          s2Picked = null;
        }
        function resetS3For(idx) {
          nav3.idx = idx;
          nav3.checkpoint = false;
          s3Played = false;
          s3Picked = null;
        }
        function resetS4For(idx) {
          nav4.idx = idx;
          nav4.checkpoint = false;
          s4Typed = '';
          s4Slots = [];
          s4UseSlots = false;
          s4Replays = 0;
          s4Attempts = 0;
          s4Eval = null;
          s4ShowInitials = false;
          s4Status = 'idle';
        }
        resetS1For(nav1.idx);
        resetS2For(nav2.idx);
        resetS3For(nav3.idx);
        resetS4For(nav4.idx);

        function renderCheckpointCard(box, cfg) {
          var batchEnd = cfg.completedInStep; // 5, 10, 15, or 20
          var total = cfg.total;
          var isAllDone = batchEnd >= total;
          var batchStart = Math.max(1, batchEnd - BATCH_SIZE + 1);
          var doneBox = el('div', 'kmzLSummaryBox');
          doneBox.appendChild(el('h4', '', isAllDone
            ? ('🏆 太厲害了！' + cfg.stepName + ' 全部 ' + total + ' 題都完成了！')
            : ('🎉 已完成第 ' + batchStart + '～' + batchEnd + ' 題（累計 ' + batchEnd + ' / ' + total + ' 題）！')));
          doneBox.appendChild(el('p', 'kmzLGoodLine', '本關目前累計答對：' + cfg.hitCount + ' / ' + batchEnd + ' 題（' + Math.round((cfg.hitCount / Math.max(1, batchEnd)) * 100) + '%）' + (isAllDone ? '' : '。要不要趁手感正好，再多挑戰 5 題？')));

          var row = el('div', 'kmzLBtnRow');
          if (!isAllDone) {
            var nextEnd = Math.min(total, batchEnd + BATCH_SIZE);
            var moreBtn = el('button', 'kmzLPlayBigBtn', '🔥 再做 5 題（第 ' + (batchEnd + 1) + '～' + nextEnd + ' 題）');
            moreBtn.type = 'button';
            moreBtn.addEventListener('click', function () {
              stopAudio();
              cfg.onMore(batchEnd);
            });
            row.appendChild(moreBtn);
          } else {
            var redoBtn = el('button', 'kmzG1NavBtn', '從第 1 題再刷一次');
            redoBtn.type = 'button';
            redoBtn.addEventListener('click', function () {
              stopAudio();
              cfg.onMore(0);
            });
            row.appendChild(redoBtn);
          }

          if (cfg.nextStepNum) {
            var goNext = el('button', 'kmzG1EnterReadBtn', cfg.nextStepLabel);
            goNext.type = 'button';
            goNext.addEventListener('click', function () {
              stopSpeechCheck();
              stopAudio();
              activeStep = cfg.nextStepNum;
              renderAll();
            });
            row.appendChild(goNext);
          } else {
            var finishBtn = el('button', 'kmzG1EnterReadBtn', '🎉 完成本回並存檔');
            finishBtn.type = 'button';
            finishBtn.addEventListener('click', function () {
              stopSpeechCheck();
              stopAudio();
              prog.completed = true;
              saveUnitProg(unit.id, prog, true);
              activeStep = -1;
              renderAll();
            });
            row.appendChild(finishBtn);
          }

          var backMapBtn = el('button', 'kmzG1NavBtn', '🗺️ 回 5 關流程圖');
          backMapBtn.type = 'button';
          backMapBtn.addEventListener('click', function () {
            stopSpeechCheck();
            stopAudio();
            activeStep = -1;
            renderAll();
          });
          row.appendChild(backMapBtn);
          doneBox.appendChild(row);
          box.appendChild(doneBox);
        }

        function getStepsMeta() {
          var vocabTotal = (unit.vocabBank || []).length || 50;
          var vPassed = countVocabPassed(prog);
          var vCount = Math.min(vocabTotal, vPassed);
          var vCellsFilled = vCount >= vocabTotal ? 10 : (vCount > 0 ? Math.max(1, Math.min(10, Math.round((vCount / vocabTotal) * 10))) : 0);

          var s0Done = vPassed >= vocabTotal;
          var s1Hit = Math.min(20, prog.step1.hitCount || 0);
          var s2Hit = Math.min(20, prog.step2.hitCount || 0);
          var s3Hit = Math.min(20, prog.step3.hitCount || 0);
          var s4Hit = Math.min(20, prog.step4.hitCount || 0);
          var s1Done = s1Hit >= 20;
          var s2Done = s2Hit >= 20;
          var s3Done = s3Hit >= 20;
          var s4Done = s4Hit >= 20;
          return [
            {
              n: 0, num: 1, icon: '📚', shortTitle: '50字詞預習',
              title: '第 1 部分｜50 字詞預習',
              cellsTotal: 10, cellsFilled: vCellsFilled, groupSize: 5,
              countText: '通過 ' + vCount + ' / ' + vocabTotal + ' 句',
              done: s0Done
            },
            {
              n: 1, num: 2, icon: '✋', shortTitle: '拖曳挖空',
              title: '第 2 部分｜拖曳挖空',
              cellsTotal: 20, cellsFilled: s1Hit, groupSize: 5,
              countText: '通過 ' + s1Hit + ' / 20 題',
              done: s1Done
            },
            {
              n: 2, num: 3, icon: '🧠', shortTitle: '聽句判意',
              title: '第 3 部分｜聽句判意',
              cellsTotal: 20, cellsFilled: s2Hit, groupSize: 5,
              countText: '通過 ' + s2Hit + ' / 20 題',
              done: s2Done
            },
            {
              n: 3, num: 4, icon: '💬', shortTitle: '聽句找回答',
              title: '第 4 部分｜聽句找回答',
              cellsTotal: 20, cellsFilled: s3Hit, groupSize: 5,
              countText: '通過 ' + s3Hit + ' / 20 題',
              done: s3Done
            },
            {
              n: 4, num: 5, icon: '⌨️', shortTitle: '整句聽寫',
              title: '第 5 部分｜整句聽寫',
              cellsTotal: 20, cellsFilled: s4Hit, groupSize: 5,
              countText: '通過 ' + s4Hit + ' / 20 題',
              done: s4Done
            }
          ];
        }

        function buildEnergyBar(cellsTotal, cellsFilled, groupSize, isDone) {
          var bar = el('div', 'kmzLEnergyBar');
          var gSize = groupSize || 5;
          var groups = Math.ceil(cellsTotal / gSize);
          for (var g = 0; g < groups; g++) {
            var grp = el('div', 'kmzLEnergyGroup');
            var startIdx = g * gSize;
            var endIdx = Math.min(cellsTotal, startIdx + gSize);
            var groupFull = cellsFilled >= endIdx;
            for (var i = startIdx; i < endIdx; i++) {
              var lit = i < cellsFilled;
              var cls = 'kmzLEnergyCell';
              if (lit) cls += (groupFull || isDone ? ' isLitDone' : ' isLit');
              grp.appendChild(el('span', cls, ''));
            }
            bar.appendChild(grp);
          }
          return bar;
        }

        function renderUnitFlowMap(shell) {
          var stepsMeta = getStepsMeta();
          var doneCount = stepsMeta.filter(function (s) { return s.done; }).length;
          var nextMeta = null;
          for (var i = 0; i < stepsMeta.length; i++) {
            if (!stepsMeta[i].done) { nextMeta = stepsMeta[i]; break; }
          }

          var card = el('div', 'kmzLCard kmzLFlowCard');

          // Top progress summary + primary "continue" button
          var head = el('div', 'kmzLFlowHead');
          head.appendChild(el('h3', 'kmzLCardTitle', '🗺️ 學習流程（' + doneCount + ' / 5）'));

          var ctaBtn = el('button', 'kmzLPlayBigBtn', nextMeta
            ? ('▶ 第 ' + nextMeta.num + ' 部分：' + nextMeta.shortTitle)
            : '🎉 全部完成');
          ctaBtn.type = 'button';
          ctaBtn.addEventListener('click', function () {
            stopSpeechCheck();
            stopAudio();
            activeStep = nextMeta ? nextMeta.n : 1;
            renderAll();
          });
          head.appendChild(ctaBtn);
          card.appendChild(head);

          // Connected 5-step vertical flowchart with segmented energy bars
          var flow = el('div', 'kmzLFlowList');
          stepsMeta.forEach(function (sm, idx) {
            var isCurrent = !!(nextMeta && nextMeta.n === sm.n);
            var cls = 'kmzLFlowNode' + (sm.done ? ' isDone' : '') + (isCurrent ? ' isCurrent' : '');
            var nodeBtn = el('button', cls);
            nodeBtn.type = 'button';
            nodeBtn.addEventListener('click', function () {
              stopSpeechCheck();
              stopAudio();
              vAutoPlaying = false;
              activeStep = sm.n;
              renderAll();
            });

            var badge = el('div', 'kmzLFlowCircle', sm.done ? '✓' : String(sm.num));
            var info = el('div', 'kmzLFlowInfo');
            info.appendChild(el('div', 'kmzLFlowTitle', sm.icon + ' ' + sm.title));
            var energyRow = el('div', 'kmzLEnergyRow');
            energyRow.append(
              buildEnergyBar(sm.cellsTotal, sm.cellsFilled, sm.groupSize, sm.done),
              el('span', 'kmzLEnergyNum' + (sm.done ? ' isDone' : ''), sm.countText)
            );
            info.appendChild(energyRow);

            var right = el('div', 'kmzLFlowRight');
            right.appendChild(el('span', 'kmzLFlowGo', '→'));

            nodeBtn.append(badge, info, right);
            flow.appendChild(nodeBtn);

            if (idx < stepsMeta.length - 1) {
              var conn = el('div', 'kmzLFlowArrow' + (sm.done ? ' isDone' : ''), '↓');
              flow.appendChild(conn);
            }
          });
          card.appendChild(flow);
          shell.appendChild(card);
        }

        function renderAll() {
          view.body.replaceChildren();
          var shell = el('div', 'kmzLShell');

          if (activeStep === -1) {
            renderUnitFlowMap(shell);
            view.body.appendChild(shell);
            return;
          }

          // Clean focused header inside a single part: Back to Flowchart (auto-saved!) + clickable 1-5 stepper
          var stepsMeta = getStepsMeta();
          var focusBar = el('div', 'kmzLFocusBar');
          var toMapBtn = el('button', 'kmzG1NavBtn kmzLBackFlowBtn', '← 回流程圖（進度自動存）');
          toMapBtn.type = 'button';
          toMapBtn.title = '離開此大題，已做進度會自動保留';
          toMapBtn.addEventListener('click', function () {
            stopSpeechCheck();
            stopAudio();
            vAutoPlaying = false;
            activeStep = -1;
            renderAll();
          });
          focusBar.appendChild(toMapBtn);

          var stepperWrap = el('div', 'kmzLStepperWrap');
          stepperWrap.appendChild(el('span', 'kmzLSwitchHint', '隨時換大題（進度自動存）：'));
          var stepper = el('div', 'kmzLMiniStepper');
          stepsMeta.forEach(function (sm, idx) {
            var isAct = activeStep === sm.n;
            var dot = el('button', 'kmzLMiniDot' + (isAct ? ' isActive' : '') + (sm.done ? ' isDone' : ''));
            dot.type = 'button';
            dot.title = '切換到 ' + sm.title + '（目前進度自動保留）';
            dot.textContent = isAct ? (sm.num + '. ' + sm.shortTitle) : (sm.done ? '✓' : String(sm.num));
            dot.addEventListener('click', function () {
              stopSpeechCheck();
              stopAudio();
              vAutoPlaying = false;
              activeStep = sm.n;
              renderAll();
            });
            stepper.appendChild(dot);
            if (idx < stepsMeta.length - 1) {
              stepper.appendChild(el('span', 'kmzLMiniLine' + (sm.done ? ' isDone' : ''), ''));
            }
          });
          stepperWrap.appendChild(stepper);
          focusBar.appendChild(stepperWrap);
          shell.appendChild(focusBar);

          var content = el('div', 'kmzLCard');
          if (activeStep === 0) renderStep0Vocab(content);
          else if (activeStep === 1) renderStep1Cloze(content);
          else if (activeStep === 2) renderStep2Stance(content);
          else if (activeStep === 3) renderStep3Response(content);
          else renderStep4FullDict(content);

          shell.appendChild(content);
          view.body.appendChild(shell);
        }

        // ==========================================
        // STEP 0: 50 Words + Phrases Ear Warm-up
        // ==========================================
        function renderStep0Vocab(box) {
          probeAzureStatus();
          var bank = unit.vocabBank || [];
          var wordsCnt = bank.filter(function (x) { return x.type === 'word'; }).length;
          var phrCnt = bank.filter(function (x) { return x.type === 'phrase'; }).length;

          var header = el('div', 'kmzLCardHead');
          header.appendChild(el('h3', 'kmzLCardTitle', '📚 第 1 部分｜50 字詞預習（' + wordsCnt + ' 單字 ＋ ' + phrCnt + ' 片語）'));
          var startBtn = el('button', 'kmzG1EnterReadBtn', '背好了 → 前往第 2 部分：拖曳挖空 →');
          startBtn.type = 'button';
          startBtn.addEventListener('click', function () {
            stopSpeechCheck();
            stopAudio();
            vAutoPlaying = false;
            prog.vocab.reviewed = true;
            saveUnitProg(unit.id, prog, true);
            activeStep = 1;
            renderAll();
          });
          header.appendChild(startBtn);
          box.appendChild(header);

          var filtered = bank;

          var vocabAudioMap = {};
          bank.forEach(function (vb) {
            if (vb && vb.w && vb.audioW) {
              vocabAudioMap[String(vb.w).trim().toLowerCase()] = vb.audioW;
            }
          });

          function speakClickedWord(wordText, btnEl) {
            var cleanW = String(wordText || '').replace(/^[^A-Za-z0-9']+|[^A-Za-z0-9']+$/g, '').trim();
            if (!cleanW) return;
            var key = cleanW.toLowerCase();
            var relAudio = vocabAudioMap[key] || '';
            if (btnEl) btnEl.classList.add('isPlaying');
            var done = function () { if (btnEl) btnEl.classList.remove('isPlaying'); };
            if (relAudio) {
              playClip(relAudio, { rate: rate, fallbackText: cleanW, onEnd: done });
            } else {
              stopSpeechCheck();
              stopAudio();
              speakTTS(cleanW, rate, done);
            }
          }

          function buildClickableWordChips(tokens, showTip) {
            var wrap = el('div', 'kmzLSpkWords');
            tokens.forEach(function (tk) {
              var label = (showTip && tk.tip) ? (tk.word + ' (' + tk.tip + ')') : tk.word;
              var btn = el('button', 'kmzLSpkWordBtn ' + (tk.hit ? 'kmzLSpkHit' : 'kmzLSpkMiss'), (tk.hit ? '' : '🔊 ') + label);
              btn.type = 'button';
              btn.title = '點此聽「' + tk.word + '」發音';
              btn.addEventListener('click', function () {
                speakClickedWord(tk.word, btn);
              });
              wrap.appendChild(btn);
            });
            return wrap;
          }

          function renderSpeechFeedback(holder, kind, res) {
            holder.replaceChildren();
            if (!res || res.state === 'cancelled') {
              holder.className = 'kmzLSpkBox isEmpty';
              return;
            }
            if (res.state === 'preparing' || res.state === 'processing') {
              holder.className = 'kmzLSpkBox isPreparing';
              holder.appendChild(el('div', 'kmzLSpkMsg', res.message || '⏳ 請稍候…'));
              return;
            }
            if (res.state === 'listening') {
              holder.className = 'kmzLSpkBox isListening';
              holder.appendChild(el('div', 'kmzLSpkMsg', res.message || '🟢 開始唸！'));
              if (typeof res.remainPct === 'number') {
                var track = el('div', 'kmzLSpkTimerTrack');
                var fill = el('div', 'kmzLSpkTimerFill');
                fill.style.width = res.remainPct + '%';
                if (res.remainPct <= 30) fill.classList.add('isLow');
                track.appendChild(fill);
                holder.appendChild(track);
              }
              return;
            }
            if (res.state === 'timeout' || res.state === 'unsupported' || res.state === 'error') {
              holder.className = 'kmzLSpkBox isWarn';
              holder.appendChild(el('div', 'kmzLSpkMsg', res.message || '⚠️ 無法完成辨識，請再試一次。'));
              return;
            }
            var isPass = res.state === 'pass';
            holder.className = 'kmzLSpkBox ' + (isPass ? 'isPass' : 'isRetry');
            var isAzure = res.engine === 'azure';
            var modeTag = isAzure
              ? '🎯 AI 精評'
              : (res.alreadyPassedFree
                ? '🎙️ 複習模式'
                : (res.quotaFallback ? '🎙️ 免費辨識（本月精評額度已滿）' : '🎙️ 免費辨識'));

            if (isAzure) {
              var scoreParts = ['準確 ' + res.accuracy + ' 分'];
              if (kind !== 'word') {
                if (typeof res.fluency === 'number') scoreParts.push('流暢 ' + res.fluency);
                if (typeof res.prosody === 'number') scoreParts.push('語調 ' + res.prosody);
              }
              var headTxt = isPass
                ? ('✅ 通過！（' + scoreParts.join(' · ') + '）')
                : (res.formMismatch
                  ? ('🔁 字尾或單字不符（' + scoreParts.join(' · ') + '）點紅字可發音')
                  : (res.tooSlow && res.pronOk
                    ? ('🐢 句中停頓太久了（' + scoreParts.join(' · ') + '）— 請把整句連起來再唸一次！')
                    : (res.droppedPhoneme
                      ? ('🔁 有漏尾音／吃音（' + scoreParts.join(' · ') + '）點紅字可發音')
                      : ('🔁 再練一次（' + scoreParts.join(' · ') + '）點紅字可發音'))));
              var msgRow = el('div', 'kmzLSpkMsg');
              msgRow.append(el('span', 'kmzLSpkBadge isAzure', modeTag), ' ', headTxt);
              holder.appendChild(msgRow);
              if (res.tokens && res.tokens.length) {
                holder.appendChild(buildClickableWordChips(res.tokens, true));
              }
              if (!isPass && res.heard) {
                holder.appendChild(el('div', 'kmzLVExZh', '系統聽到：' + res.heard));
              }
            } else if (kind === 'word') {
              var msgW = isPass
                ? ('✅ 通過！（聽到：' + (res.heard || '✓') + '）')
                : ('🔁 再試一次（聽到：' + (res.heard || '未聽清楚') + '）點字可發音');
              var rowW = el('div', 'kmzLSpkMsg');
              rowW.append(el('span', 'kmzLSpkBadge', modeTag), ' ', msgW);
              holder.appendChild(rowW);
              if (!isPass && res.tokens && res.tokens.length) {
                holder.appendChild(buildClickableWordChips(res.tokens, false));
              }
            } else {
              var msgE = isPass
                ? ('✅ 通過！命中 ' + res.hitCount + '/' + res.totalWords + ' 字')
                : ('🔁 命中 ' + res.hitCount + '/' + res.totalWords + ' 字 — 點紅字可發音');
              var rowE = el('div', 'kmzLSpkMsg');
              rowE.append(el('span', 'kmzLSpkBadge', modeTag), ' ', msgE);
              holder.appendChild(rowE);
              if (res.tokens && res.tokens.length) {
                holder.appendChild(buildClickableWordChips(res.tokens, false));
              }
              if (res.heard) {
                holder.appendChild(el('div', 'kmzLVExZh', '系統聽到：' + res.heard));
              }
            }
          }

          var grid = el('div', 'kmzLVGrid');
          filtered.forEach(function (it, idx) {
            var wKey = it.id + ':w';
            var exKey = it.id + ':ex';
            var wPassed = !!(prog.vocab.spoken && prog.vocab.spoken[wKey]);
            var exPassed = !!(prog.vocab.spoken && prog.vocab.spoken[exKey]);

            var card = el('div', 'kmzLVCard' + (it.type === 'phrase' ? ' isPhrase' : '') + (vActiveId === it.id ? ' isSpeaking' : ''));
            card.dataset.vid = it.id;

            // --- Word row: word + pos on left; 🔊 + 🎤 + 1.0x right next to it ---
            var top = el('div', 'kmzLVTop');
            var titleWrap = el('div', 'kmzLVWordRow');
            titleWrap.appendChild(el('span', 'kmzLVNum', String(idx + 1)));
            titleWrap.appendChild(el('strong', 'kmzLVWord', it.w));
            titleWrap.appendChild(el('span', 'kmzLVPos', it.pos));
            if (it.type === 'phrase') titleWrap.appendChild(el('span', 'kmzLVPhrTag', '片語'));

            var wordActs = el('div', 'kmzLVActs');
            var spW = el('button', 'kmzLIconBtn', '🔊');
            spW.type = 'button';
            spW.title = '播放單字／片語發音';
            spW.setAttribute('aria-label', '播放 ' + it.w);
            spW.addEventListener('click', function () {
              vAutoPlaying = false;
              if (!prog.vocab.touched[it.id]) {
                prog.vocab.touched[it.id] = true;
                saveUnitProg(unit.id, prog, false);
              }
              spW.classList.add('isPlaying');
              playClip(it.audioW || '', {
                rate: rate,
                fallbackText: it.w,
                onEnd: function () { spW.classList.remove('isPlaying'); }
              });
            });

            var micW = el('button', 'kmzLIconBtn kmzLMicBtn' + (wPassed ? ' isPassed' : '') + (activeRecKey === wKey ? ' isRecording' : ''), activeRecKey === wKey ? '⏹' : (wPassed ? '🎤✓' : '🎤'));
            micW.type = 'button';
            micW.title = '唸出這個字詞，即時檢測發音';
            micW.setAttribute('aria-label', '口說檢測 ' + it.w);

            var rateW = buildRateSelect();

            wordActs.append(spW, micW, rateW);
            top.append(titleWrap, wordActs);
            card.appendChild(top);

            var wFbBox = el('div', 'kmzLSpkBox isEmpty');
            if (vSpeechResults[wKey]) renderSpeechFeedback(wFbBox, 'word', vSpeechResults[wKey]);
            card.appendChild(wFbBox);

            micW.addEventListener('click', function () {
              vAutoPlaying = false;
              var alreadyPassed = !!(prog.vocab.spoken && prog.vocab.spoken[wKey]);
              startSpeechCheck(wKey, it.w, 'word', function (res) {
                vSpeechResults[wKey] = res;
                var isRecNow = res.state === 'listening';
                var isWaitNow = res.state === 'preparing' || res.state === 'processing';
                if (res.state === 'pass') {
                  prog.vocab.spoken[wKey] = true;
                  saveUnitProg(unit.id, prog, true);
                }
                var passedNow = !!prog.vocab.spoken[wKey];
                micW.classList.toggle('isRecording', isRecNow);
                micW.classList.toggle('isPassed', passedNow && !isRecNow && !isWaitNow);
                micW.textContent = isRecNow ? '⏹' : (isWaitNow ? '⏳' : (passedNow ? '🎤✓' : '🎤'));
                renderSpeechFeedback(wFbBox, 'word', res);
              }, { skipAzure: alreadyPassed });
            });

            var zhEl = el('div', 'kmzLVZh' + (vHideZh ? ' isMasked' : ''), vHideZh ? '（點此偷看中文解釋）' : it.zh);
            if (vHideZh) {
              zhEl.addEventListener('click', function () {
                zhEl.classList.remove('isMasked');
                zhEl.textContent = it.zh;
              });
            }
            card.appendChild(zhEl);

            if (it.colloc) card.appendChild(el('div', 'kmzLVColloc', '🔗 搭配：' + it.colloc));

            // --- Example sentence box: sentence on left; 🔊 + 🎤 + 1.0x right beside it ---
            var exBox = el('div', 'kmzLVEx');
            var exRow = el('div', 'kmzLVExRow');
            var exText = el('div', 'kmzLVExText');
            exText.appendChild(el('div', 'kmzLVExEn', it.ex));
            if (!vHideZh && it.exZh) exText.appendChild(el('div', 'kmzLVExZh', it.exZh));

            var exActs = el('div', 'kmzLVExActs');
            var spE = el('button', 'kmzLIconBtn', '🔊');
            spE.type = 'button';
            spE.title = '播放例句音檔';
            spE.setAttribute('aria-label', '播放例句');
            spE.addEventListener('click', function () {
              vAutoPlaying = false;
              if (!prog.vocab.touched[it.id]) {
                prog.vocab.touched[it.id] = true;
                saveUnitProg(unit.id, prog, false);
              }
              spE.classList.add('isPlaying');
              playClip(it.audioEx || '', {
                rate: rate,
                fallbackText: it.ex,
                onEnd: function () { spE.classList.remove('isPlaying'); }
              });
            });

            var micE = el('button', 'kmzLIconBtn kmzLMicBtn' + (exPassed ? ' isPassed' : '') + (activeRecKey === exKey ? ' isRecording' : ''), activeRecKey === exKey ? '⏹' : (exPassed ? '🎤✓' : '🎤'));
            micE.type = 'button';
            micE.title = '跟著唸整句例句，即時逐字檢測';
            micE.setAttribute('aria-label', '口說檢測例句');

            var rateE = buildRateSelect();

            exActs.append(spE, micE, rateE);
            exRow.append(exText, exActs);
            exBox.appendChild(exRow);

            var exFbBox = el('div', 'kmzLSpkBox isEmpty');
            if (vSpeechResults[exKey]) renderSpeechFeedback(exFbBox, 'sentence', vSpeechResults[exKey]);
            exBox.appendChild(exFbBox);

            micE.addEventListener('click', function () {
              vAutoPlaying = false;
              var alreadyPassed = !!(prog.vocab.spoken && prog.vocab.spoken[exKey]);
              startSpeechCheck(exKey, it.ex, 'sentence', function (res) {
                vSpeechResults[exKey] = res;
                var isRecNow = res.state === 'listening';
                var isWaitNow = res.state === 'preparing' || res.state === 'processing';
                if (res.state === 'pass') {
                  prog.vocab.spoken[exKey] = true;
                  saveUnitProg(unit.id, prog, true);
                }
                var passedNow = !!prog.vocab.spoken[exKey];
                micE.classList.toggle('isRecording', isRecNow);
                micE.classList.toggle('isPassed', passedNow && !isRecNow && !isWaitNow);
                micE.textContent = isRecNow ? '⏹' : (isWaitNow ? '⏳' : (passedNow ? '🎤✓' : '🎤'));
                renderSpeechFeedback(exFbBox, 'sentence', res);
              }, { skipAzure: alreadyPassed });
            });

            card.appendChild(exBox);
            grid.appendChild(card);
          });
          box.appendChild(grid);

          var footRow = el('div', 'kmzLBtnRow kmzLVFootRow');
          var doneStep0Btn = el('button', 'kmzG1EnterReadBtn', '✅ 完成第 1 部分 → 前往第 2 部分：拖曳挖空 →');
          doneStep0Btn.type = 'button';
          doneStep0Btn.addEventListener('click', function () {
            stopSpeechCheck();
            stopAudio();
            vAutoPlaying = false;
            prog.vocab.reviewed = true;
            saveUnitProg(unit.id, prog, true);
            activeStep = 1;
            renderAll();
          });
          var footBackMap = el('button', 'kmzG1NavBtn', '🗺️ 標記完成並回流程圖');
          footBackMap.type = 'button';
          footBackMap.addEventListener('click', function () {
            stopSpeechCheck();
            stopAudio();
            vAutoPlaying = false;
            prog.vocab.reviewed = true;
            saveUnitProg(unit.id, prog, true);
            activeStep = -1;
            renderAll();
          });
          footRow.append(doneStep0Btn, footBackMap);
          box.appendChild(footRow);
        }

        // ==========================================
        // STEP 1 (Part 2): Drag-and-Drop Cloze (20 Qs, 5-Q batches)
        // ==========================================
        function renderStep1Cloze(box) {
          var items = unit.step1_cloze || [];
          var header = el('div', 'kmzLCardHead');
          header.appendChild(el('h3', 'kmzLCardTitle', '✋ 第 2 部分｜拖曳挖空'));
          var headRight = el('div', 'kmzLHeadRight');
          var modeToggle = el('button', 'kmzLSpeedBtn' + (s1Typing ? ' isActive' : ''), s1Typing ? '切回拖曳' : '改用打字');
          modeToggle.type = 'button';
          modeToggle.addEventListener('click', function () {
            s1Typing = !s1Typing;
            renderAll();
          });
          headRight.append(modeToggle, el('span', 'kmzLBadge', '第 ' + Math.min(nav1.idx + 1, items.length) + ' / ' + items.length + ' 題'));
          header.appendChild(headRight);
          box.appendChild(header);

          box.appendChild(buildQuestionStrip(items, nav1.checkpoint ? -1 : nav1.idx, function (it) {
            var v = prog.step1.results && prog.step1.results[it.id];
            return v === true ? 'hit' : (v === false ? 'miss' : 'todo');
          }, function (qIdx) { resetS1For(qIdx); renderAll(); }));

          if (nav1.checkpoint || nav1.idx >= items.length) {
            renderCheckpointCard(box, {
              stepName: '第 2 部分（拖曳挖空）',
              completedInStep: Math.min(nav1.idx, items.length),
              total: items.length,
              hitCount: prog.step1.hitCount || 0,
              onMore: function (nextIdx) { resetS1For(nextIdx); renderAll(); },
              nextStepNum: 2,
              nextStepLabel: '前往第 3 部分：聽句判立場與意思 →'
            });
            return;
          }

          var cur = items[nav1.idx];
          var blanks = [];
          (cur.tokens || []).forEach(function (tk) { if (typeof tk === 'object' && tk.blank) blanks.push(tk.blank); });
          var isDone = s1Status === 'solved' || s1Status === 'revealed';

          var audioBar = el('div', 'kmzLAudioHero');
          var playBtn = el('button', 'kmzLPlayBigBtn', '🔊 播放');
          playBtn.type = 'button';
          playBtn.addEventListener('click', function () {
            playBtn.classList.add('isPlaying');
            playClip(cur.audio, { rate: rate, fallbackText: cur.text, onEnd: function () { playBtn.classList.remove('isPlaying'); } });
          });
          audioBar.append(playBtn, buildInlineSpeedControl());
          box.appendChild(audioBar);

          function setSlotWord(targetIdx, word) {
            if (targetIdx < 0 || targetIdx >= blanks.length || isDone) return;
            s1Sel[targetIdx] = word;
            s1SlotSt[targetIdx] = '';
            renderAll();
          }

          function moveOrSwapSlot(fromIdx, toIdx) {
            if (isDone || fromIdx < 0 || fromIdx >= blanks.length) return;
            if (toIdx === null || toIdx === undefined) {
              // Dropped outside any slot: clear source slot back to word bank
              if (s1Sel[fromIdx]) {
                s1Sel[fromIdx] = '';
                s1SlotSt[fromIdx] = '';
                renderAll();
              }
              return;
            }
            if (toIdx === fromIdx || toIdx < 0 || toIdx >= blanks.length) return;
            var movedWord = s1Sel[fromIdx];
            var targetWord = s1Sel[toIdx];
            s1Sel[toIdx] = movedWord;
            s1Sel[fromIdx] = targetWord || '';
            s1SlotSt[fromIdx] = '';
            s1SlotSt[toIdx] = '';
            renderAll();
          }

          function bindDragPointer(srcEl, word, fromSlotIdx, onSimpleTap) {
            srcEl.addEventListener('pointerdown', function (ev) {
              if (isDone) return;
              if (ev.button !== undefined && ev.button !== 0) return;
              var startX = ev.clientX;
              var startY = ev.clientY;
              var moved = false;
              var ghost = null;
              var hoveredSlot = null;

              function findDropSlot(cx, cy) {
                var pad = 12;
                for (var si = 0; si < slotNodes.length; si++) {
                  var rect = slotNodes[si].el.getBoundingClientRect();
                  if (cx >= rect.left - pad && cx <= rect.right + pad && cy >= rect.top - pad && cy <= rect.bottom + pad) {
                    return slotNodes[si];
                  }
                }
                return null;
              }
              function clearHover() {
                slotNodes.forEach(function (sn) { sn.el.classList.remove('isDropTarget'); });
                hoveredSlot = null;
              }
              function onMove(mv) {
                var dx = mv.clientX - startX;
                var dy = mv.clientY - startY;
                if (!moved && (dx * dx + dy * dy) > 36) {
                  moved = true;
                  ghost = el('div', 'kmzLDragGhost', word);
                  document.body.appendChild(ghost);
                  srcEl.classList.add('isDraggingSrc');
                }
                if (!moved) return;
                mv.preventDefault();
                ghost.style.left = mv.clientX + 'px';
                ghost.style.top = mv.clientY + 'px';
                var hitSlot = findDropSlot(mv.clientX, mv.clientY);
                if (hitSlot !== hoveredSlot) {
                  clearHover();
                  if (hitSlot && hitSlot.idx !== fromSlotIdx) {
                    hoveredSlot = hitSlot;
                    hitSlot.el.classList.add('isDropTarget');
                  }
                }
              }
              function finish(upEv, cancelled) {
                window.removeEventListener('pointermove', onMove, { passive: false });
                window.removeEventListener('pointerup', onUp);
                window.removeEventListener('pointercancel', onCancel);
                srcEl.classList.remove('isDraggingSrc');
                if (ghost && ghost.parentNode) ghost.parentNode.removeChild(ghost);
                var droppedOn = !cancelled && moved ? (findDropSlot(upEv.clientX, upEv.clientY) || hoveredSlot) : null;
                clearHover();
                if (cancelled) return;
                if (moved) {
                  if (fromSlotIdx >= 0) {
                    moveOrSwapSlot(fromSlotIdx, droppedOn ? droppedOn.idx : null);
                  } else if (droppedOn) {
                    setSlotWord(droppedOn.idx, word);
                  }
                } else if (onSimpleTap) {
                  onSimpleTap();
                }
              }
              function onUp(upEv) { finish(upEv, false); }
              function onCancel(upEv) { finish(upEv, true); }
              window.addEventListener('pointermove', onMove, { passive: false });
              window.addEventListener('pointerup', onUp);
              window.addEventListener('pointercancel', onCancel);
            });
          }

          var sentWrap = el('div', 'kmzLDictSent');
          var slotNodes = [];
          var bIdx = 0;
          (cur.tokens || []).forEach(function (tk) {
            if (typeof tk === 'string') {
              sentWrap.appendChild(document.createTextNode(tk));
              return;
            }
            var slotIndex = bIdx++;
            var val = s1Sel[slotIndex] || '';
            var stFlag = s1SlotSt[slotIndex] || '';
            if (s1Typing) {
              var inp = el('input', 'kmzLDictInput');
              inp.type = 'text';
              inp.value = val;
              inp.placeholder = '空格 ' + (slotIndex + 1);
              inp.autocomplete = 'off';
              inp.spellcheck = false;
              inp.disabled = isDone;
              if (stFlag === 'hit') inp.classList.add('isHit');
              else if (stFlag === 'miss') inp.classList.add('isMiss');
              inp.addEventListener('input', function () {
                s1Sel[slotIndex] = inp.value;
                if (s1SlotSt[slotIndex]) {
                  s1SlotSt[slotIndex] = '';
                  inp.classList.remove('isHit', 'isMiss');
                }
              });
              sentWrap.appendChild(inp);
            } else {
              var slotBtn = el('button', 'kmzLDictSlot' + (val ? ' isFilled' : ''), val || ('空格 ' + (slotIndex + 1)));
              slotBtn.type = 'button';
              if (stFlag === 'hit') slotBtn.classList.add('isHit');
              else if (stFlag === 'miss') slotBtn.classList.add('isMiss');
              if (isDone) {
                slotBtn.disabled = true;
              } else {
                slotBtn.title = val ? '可拖到其他空格對調／移動，拖出空格或輕點可清空' : '將下方字塊拖曳到此格';
                if (val) {
                  bindDragPointer(slotBtn, val, slotIndex, function () {
                    s1Sel[slotIndex] = '';
                    s1SlotSt[slotIndex] = '';
                    renderAll();
                  });
                }
              }
              slotNodes.push({ idx: slotIndex, el: slotBtn });
              sentWrap.appendChild(slotBtn);
            }
          });
          box.appendChild(sentWrap);

          if (!s1Typing && !isDone) {
            var bankWrap = el('div', 'kmzLChoiceBank');
            var bankRow = el('div', 'kmzLChipRow');
            (cur.choices || []).forEach(function (ch) {
              var used = s1Sel.indexOf(ch) !== -1;
              var cb = el('button', 'kmzLWordChip' + (used ? ' isUsed' : ''), ch);
              cb.type = 'button';
              bindDragPointer(cb, ch, -1, function () {
                var missPos = s1SlotSt.indexOf('miss');
                var emptyPos = s1Sel.indexOf('');
                var target = missPos !== -1 ? missPos : (emptyPos !== -1 ? emptyPos : (blanks.length - 1));
                setSlotWord(target, ch);
              });
              bankRow.appendChild(cb);
            });
            bankWrap.appendChild(bankRow);
            box.appendChild(bankWrap);
          }

          function recordS1(didPass) {
            prog.step1.results[cur.id] = didPass;
            var dc = Object.keys(prog.step1.results).length;
            var hc = 0;
            Object.keys(prog.step1.results).forEach(function (k) { if (prog.step1.results[k]) hc++; });
            prog.step1.doneCount = dc;
            prog.step1.hitCount = hc;
            saveUnitProg(unit.id, prog, ((nav1.idx + 1) % BATCH_SIZE === 0) ? 'now' : true);
          }

          if (!isDone) {
            if (s1Status === 'retry') {
              var retryHint = el('div', 'kmzLFeedback isMiss');
              retryHint.appendChild(el('div', 'kmzLFeedbackTitle', '紅框尚未正確，可重聽後再拖曳修改。'));
              box.appendChild(retryHint);
            }
            var checkRow = el('div', 'kmzLBtnRow');
            var checkBtn = el('button', 'kmzG1EnterReadBtn', s1Status === 'retry' ? '✓ 再檢查一次' : '✓ 檢查本句');
            checkBtn.type = 'button';
            checkBtn.addEventListener('click', function () {
              var allOk = true;
              s1Attempts++;
              for (var k = 0; k < blanks.length; k++) {
                var okBlank = (s1Sel[k] || '').trim().toLowerCase() === blanks[k].toLowerCase();
                s1SlotSt[k] = okBlank ? 'hit' : 'miss';
                if (!okBlank) allOk = false;
              }
              if (allOk) {
                s1Status = 'solved';
                recordS1(true);
              } else {
                s1Status = 'retry';
              }
              renderAll();
            });
            checkRow.appendChild(checkBtn);

            if (s1Status === 'retry' || isTeacher) {
              var revealBtn = el('button', 'kmzG1NavBtn', '👁️ 公布標準答案');
              revealBtn.type = 'button';
              revealBtn.addEventListener('click', function () {
                s1Status = 'revealed';
                for (var k = 0; k < blanks.length; k++) {
                  var wasOk = (s1Sel[k] || '').trim().toLowerCase() === blanks[k].toLowerCase();
                  s1Sel[k] = blanks[k];
                  s1SlotSt[k] = wasOk ? 'hit' : 'miss';
                }
                if (prog.step1.results[cur.id] === undefined) recordS1(false);
                renderAll();
              });
              checkRow.appendChild(revealBtn);
            }
            box.appendChild(checkRow);
          } else {
            var isPerf = s1Status === 'solved';
            var fb = el('div', 'kmzLFeedback ' + (isPerf ? 'isHit' : 'isInfo'));
            fb.appendChild(el('div', 'kmzLFeedbackTitle', isPerf ? ('✅ 全部聽出來了！（嘗試 ' + Math.max(1, s1Attempts) + ' 次過關）') : ('📖 標準答案：' + blanks.join(' / '))));
            fb.appendChild(el('p', 'kmzLRevealEn', cur.text));
            fb.appendChild(el('p', 'kmzLRevealZh', cur.zh));
            if (cur.phraseNote) fb.appendChild(el('p', 'kmzLPhraseNote', '🧩 片語解析：' + cur.phraseNote));
            if (cur.tip) fb.appendChild(el('p', 'kmzLTip', '💡 聽力引導：' + cur.tip));

            var nRow = el('div', 'kmzLBtnRow');
            var reBtn = el('button', 'kmzG1NavBtn', '🔊 對照原句再聽一次');
            reBtn.type = 'button';
            reBtn.addEventListener('click', function () { playClip(cur.audio, { rate: rate, fallbackText: cur.text }); });
            var nextNum = nav1.idx + 1;
            var isLastQ = nextNum >= items.length;
            var nxtBtn = el('button', 'kmzG1EnterReadBtn', isLastQ ? '完成本關 20 題 →' : ('下一題（' + (nextNum + 1) + ' / ' + items.length + '）→'));
            nxtBtn.type = 'button';
            nxtBtn.addEventListener('click', function () {
              stopAudio();
              if (isLastQ) {
                nav1.idx = nextNum;
                nav1.checkpoint = true;
                renderAll();
              } else {
                resetS1For(nextNum);
                renderAll();
              }
            });
            nRow.append(reBtn, nxtBtn);
            fb.appendChild(nRow);
            box.appendChild(fb);
          }
        }

        // ==========================================
        // STEP 2: Listen for Stance & Meaning (20 Qs, 5-Q batches)
        // ==========================================
        function renderStep2Stance(box) {
          var items = unit.step2_stance || [];
          var header = el('div', 'kmzLCardHead');
          header.appendChild(el('h3', 'kmzLCardTitle', '🧠 第 3 部分｜聽句判意'));
          header.appendChild(el('span', 'kmzLBadge', '第 ' + Math.min(nav2.idx + 1, items.length) + ' / ' + items.length + ' 題'));
          box.appendChild(header);

          box.appendChild(buildQuestionStrip(items, nav2.checkpoint ? -1 : nav2.idx, function (it) {
            var a = prog.step2.answers && prog.step2.answers[it.id];
            if (!a) return 'todo';
            return a === it.answer ? 'hit' : 'miss';
          }, function (qIdx) { resetS2For(qIdx); renderAll(); }));

          if (nav2.checkpoint || nav2.idx >= items.length) {
            renderCheckpointCard(box, {
              stepName: '第 3 部分（聽句判立場與意思）',
              completedInStep: Math.min(nav2.idx, items.length),
              total: items.length,
              hitCount: prog.step2.hitCount || 0,
              onMore: function (nextIdx) { resetS2For(nextIdx); renderAll(); },
              nextStepNum: 3,
              nextStepLabel: '前往第 4 部分：聽一句找適當回答 →'
            });
            return;
          }

          var cur = items[nav2.idx];
          var locked = !isTeacher && !s2Played && !s2Picked;
          var audioBar = el('div', 'kmzLAudioHero');
          var playBtn = el('button', 'kmzLPlayBigBtn', '🔊 播放');
          playBtn.type = 'button';
          playBtn.addEventListener('click', function () {
            var wasLocked = !s2Played;
            s2Played = true;
            if (wasLocked && !isTeacher) {
              box.querySelectorAll('.kmzLOptBtn').forEach(function (btnEl) {
                btnEl.disabled = false;
                btnEl.classList.remove('isLockedOpt');
              });
              var h = box.querySelector('.kmzLHideHint');
              if (h && !s2Picked) h.textContent = '';
            }
            playBtn.classList.add('isPlaying');
            playClip(cur.audio, { rate: rate, fallbackText: cur.sentence, onEnd: function () { playBtn.classList.remove('isPlaying'); } });
          });
          audioBar.append(playBtn, buildInlineSpeedControl(), el('span', 'kmzLHideHint', s2Picked ? '' : (locked ? '請先播放' : '')));
          box.appendChild(audioBar);

          box.appendChild(el('p', 'kmzLPrompt', cur.prompt));

          var optGrid = el('div', 'kmzLOptGrid');
          cur.options.forEach(function (opt) {
            var cls = 'kmzLOptBtn' + (locked ? ' isLockedOpt' : '');
            if (s2Picked) {
              if (opt.key === cur.answer) cls += ' isHit';
              else if (opt.key === s2Picked) cls += ' isMiss';
            }
            var ob = el('button', cls);
            ob.type = 'button';
            ob.disabled = !!s2Picked || locked;
            ob.appendChild(el('span', 'kmzLOptKey', opt.key));
            ob.appendChild(el('span', 'kmzLOptTxt', opt.text));
            ob.addEventListener('click', function () {
              s2Picked = opt.key;
              prog.step2.answers[cur.id] = opt.key;
              var dc = 0;
              var hc = 0;
              var wrongs = [];
              items.forEach(function (it) {
                var a = prog.step2.answers[it.id];
                if (a) {
                  dc++;
                  if (a === it.answer) hc++;
                  else if (it.targetWord && wrongs.indexOf(it.targetWord) === -1) wrongs.push(it.targetWord);
                }
              });
              prog.step2.doneCount = dc;
              prog.step2.hitCount = hc;
              prog.step2.wrongWords = wrongs;
              saveUnitProg(unit.id, prog, ((nav2.idx + 1) % BATCH_SIZE === 0) ? 'now' : true);
              renderAll();
            });
            optGrid.appendChild(ob);
          });
          box.appendChild(optGrid);

          if (s2Picked) {
            var ok = s2Picked === cur.answer;
            var fb = el('div', 'kmzLFeedback ' + (ok ? 'isHit' : 'isMiss'));
            fb.appendChild(el('div', 'kmzLFeedbackTitle', ok ? '✅ 抓得超準！' : ('❌ 正確答案是 (' + cur.answer + ')')));
            fb.appendChild(el('p', 'kmzLRevealWord', '🎯 核心字詞：' + cur.targetWord));
            fb.appendChild(el('p', 'kmzLRevealEn', cur.sentence));
            fb.appendChild(el('p', 'kmzLRevealZh', cur.sentenceZh));
            if (cur.stanceNote) fb.appendChild(el('p', 'kmzLParaLine', '🧠 立場與語意線索：' + cur.stanceNote));
            if (cur.phraseNote) fb.appendChild(el('p', 'kmzLPhraseNote', '🧩 片語解析：' + cur.phraseNote));
            if (cur.tip) fb.appendChild(el('p', 'kmzLTip', '💡 聽力引導：' + cur.tip));

            var nRow = el('div', 'kmzLBtnRow');
            var reBtn = el('button', 'kmzG1NavBtn', '🔊 對照原句再聽一次');
            reBtn.type = 'button';
            reBtn.addEventListener('click', function () { playClip(cur.audio, { rate: rate, fallbackText: cur.sentence }); });
            var nextNum = nav2.idx + 1;
            var isLastQ = nextNum >= items.length;
            var nxtBtn = el('button', 'kmzG1EnterReadBtn', isLastQ ? '完成本關 20 題 →' : ('下一題（' + (nextNum + 1) + ' / ' + items.length + '）→'));
            nxtBtn.type = 'button';
            nxtBtn.addEventListener('click', function () {
              stopAudio();
              if (isLastQ) {
                nav2.idx = nextNum;
                nav2.checkpoint = true;
                renderAll();
              } else {
                resetS2For(nextNum);
                renderAll();
              }
            });
            nRow.append(reBtn, nxtBtn);
            fb.appendChild(nRow);
            box.appendChild(fb);
          }
        }

        // ==========================================
        // STEP 3 (Part 4): Listen & Respond (20 Qs, 5-Q batches, Single Toggle Button)
        // ==========================================
        function renderStep3Response(box) {
          var items = unit.step3_response || [];
          var header = el('div', 'kmzLCardHead');
          header.appendChild(el('h3', 'kmzLCardTitle', '💬 第 4 部分｜聽句找回答'));
          header.appendChild(el('span', 'kmzLBadge', '第 ' + Math.min(nav3.idx + 1, items.length) + ' / ' + items.length + ' 題'));
          box.appendChild(header);

          box.appendChild(buildQuestionStrip(items, nav3.checkpoint ? -1 : nav3.idx, function (it) {
            var a = prog.step3.answers && prog.step3.answers[it.id];
            if (!a) return 'todo';
            return a === it.answer ? 'hit' : 'miss';
          }, function (qIdx) { resetS3For(qIdx); renderAll(); }));

          if (nav3.checkpoint || nav3.idx >= items.length) {
            renderCheckpointCard(box, {
              stepName: '第 4 部分（聽句找回答）',
              completedInStep: Math.min(nav3.idx, items.length),
              total: items.length,
              hitCount: prog.step3.hitCount || 0,
              onMore: function (nextIdx) { resetS3For(nextIdx); renderAll(); },
              nextStepNum: 4,
              nextStepLabel: '前往第 5 部分：整句聽寫 →'
            });
            return;
          }

          var cur = items[nav3.idx];
          var locked = !isTeacher && !s3Played && !s3Picked;
          var optNodes = {};
          var liveTag = el('span', 'kmzLLiveTag', locked ? '請先播放' : '');

          var hero = el('div', 'kmzLAudioHero');
          var s3PlayingAll = false;
          var s3PlayingStem = false;
          var playAllBtn = el('button', 'kmzLPlayBigBtn', '▶ 播題目＋選項 A~D');
          playAllBtn.type = 'button';
          var stemBtn = el('button', s3BlindOpts ? 'kmzG1NavBtn' : 'kmzLPlayBigBtn', s3BlindOpts ? '🔊 只播題目' : '▶ 播題目');
          stemBtn.type = 'button';

          function clearS3PlayUI() {
            s3PlayingAll = false;
            s3PlayingStem = false;
            playAllBtn.textContent = '▶ 播題目＋選項 A~D';
            playAllBtn.classList.remove('isStopping');
            stemBtn.textContent = s3BlindOpts ? '🔊 只播題目' : '▶ 播題目';
            stemBtn.classList.remove('isStopping');
            Object.keys(optNodes).forEach(function (k) { optNodes[k].classList.remove('isSpeaking'); });
            liveTag.textContent = '';
          }

          function runPlayAll() {
            if (s3PlayingAll) {
              stopAudio();
              clearS3PlayUI();
              return;
            }
            unlockS3();
            clearS3PlayUI();
            s3PlayingAll = true;
            playAllBtn.textContent = '⏹ 停止播放';
            playAllBtn.classList.add('isStopping');
            var seq = [{ key: 'STEM', audio: cur.stemAudio, fallbackText: cur.stem, pauseAfter: 500 }];
            cur.options.forEach(function (o) {
              seq.push({ key: o.key, audio: o.audio, fallbackText: o.key + '. ' + o.text, pauseAfter: 420 });
            });
            playSequence(seq, {
              getRate: function () { return rate; },
              onItemStart: function (i, it) {
                if (!s3PlayingAll) return;
                Object.keys(optNodes).forEach(function (k) { optNodes[k].classList.remove('isSpeaking'); });
                if (it.key === 'STEM') liveTag.textContent = '🔊 題目…';
                else {
                  liveTag.textContent = '🔊 選項 (' + it.key + ')…';
                  if (optNodes[it.key]) optNodes[it.key].classList.add('isSpeaking');
                }
              },
              onDone: function () {
                clearS3PlayUI();
              }
            });
          }
          function runPlayStem() {
            if (s3PlayingStem) {
              stopAudio();
              clearS3PlayUI();
              return;
            }
            unlockS3();
            clearS3PlayUI();
            s3PlayingStem = true;
            stemBtn.textContent = '⏹ 停止播放';
            stemBtn.classList.add('isStopping');
            liveTag.textContent = '🔊 題目…';
            playClip(cur.stemAudio, { rate: rate, fallbackText: cur.stem, onEnd: clearS3PlayUI });
          }

          playAllBtn.addEventListener('click', runPlayAll);
          stemBtn.addEventListener('click', runPlayStem);

          var toggleOptBtn = el('button', 'kmzG1NavBtn kmzS3ToggleBtn' + (!s3BlindOpts ? ' isShown' : ''), s3BlindOpts ? '👁️ 顯示選項' : '🙈 隱藏選項');
          toggleOptBtn.type = 'button';
          toggleOptBtn.addEventListener('click', function () {
            stopAudio();
            clearS3PlayUI();
            s3BlindOpts = !s3BlindOpts;
            renderAll();
          });

          function unlockS3() {
            if (!s3Played) {
              s3Played = true;
              box.querySelectorAll('.kmzLOptBtn').forEach(function (n) {
                n.disabled = false;
                n.classList.remove('isLockedOpt');
              });
            }
          }

          // Put 顯示選項 / 隱藏選項 FIRST, followed by the exact matching playback button(s)
          if (s3BlindOpts) hero.append(toggleOptBtn, playAllBtn, stemBtn, buildInlineSpeedControl(), liveTag);
          else hero.append(toggleOptBtn, stemBtn, buildInlineSpeedControl(), liveTag);
          box.appendChild(hero);

          if (s3Picked) {
            var stemBox = el('div', 'kmzLScriptBox');
            stemBox.appendChild(el('p', 'kmzLRevealEn', '題幹：' + cur.stem));
            stemBox.appendChild(el('p', 'kmzLRevealZh', cur.stemZh));
            box.appendChild(stemBox);
          }

          var optGrid = el('div', 'kmzLOptGrid');
          cur.options.forEach(function (opt) {
            var row = el('div', 'kmzLBlindRow');
            var cls = 'kmzLOptBtn' + (locked ? ' isLockedOpt' : '');
            if (s3Picked) {
              if (opt.key === cur.answer) cls += ' isHit';
              else if (opt.key === s3Picked) cls += ' isMiss';
            }
            var ob = el('button', cls);
            ob.type = 'button';
            ob.disabled = !!s3Picked || locked;
            ob.appendChild(el('span', 'kmzLOptKey', opt.key));
            var bWrap = el('div', 'kmzLOptBody');
            if (s3Picked || !s3BlindOpts) {
              bWrap.appendChild(el('div', 'kmzLOptTxt', opt.text));
              if (s3Picked) {
                bWrap.appendChild(el('div', 'kmzLOptZh', opt.zh));
                if (opt.trap) bWrap.appendChild(el('div', 'kmzLTrapTag', '⚠️ ' + opt.trap));
              }
            } else {
              bWrap.appendChild(el('div', 'kmzLOptTxt', '選項 ' + opt.key));
            }
            ob.appendChild(bWrap);
            ob.addEventListener('click', function () {
              if (s3Picked || locked) return;
              stopAudio();
              s3Picked = opt.key;
              prog.step3.answers[cur.id] = opt.key;
              var dc = 0;
              var hc = 0;
              items.forEach(function (it) {
                var a = prog.step3.answers[it.id];
                if (a) {
                  dc++;
                  if (a === it.answer) hc++;
                }
              });
              prog.step3.doneCount = dc;
              prog.step3.hitCount = hc;
              saveUnitProg(unit.id, prog, ((nav3.idx + 1) % BATCH_SIZE === 0) ? 'now' : true);
              renderAll();
            });
            optNodes[opt.key] = ob;

            var earBtn = el('button', 'kmzLMiniEarBtn', '🔊');
            earBtn.type = 'button';
            earBtn.title = '單獨聽選項 ' + opt.key;
            earBtn.addEventListener('click', function (ev) {
              ev.stopPropagation();
              unlockS3();
              clearS3PlayUI();
              liveTag.textContent = '🔊 (' + opt.key + ')…';
              playClip(opt.audio, { rate: rate, fallbackText: opt.key + '. ' + opt.text, onEnd: function () { liveTag.textContent = ''; } });
            });
            row.append(ob, earBtn);
            optGrid.appendChild(row);
          });
          box.appendChild(optGrid);

          if (s3Picked) {
            var ok = s3Picked === cur.answer;
            var fb = el('div', 'kmzLFeedback ' + (ok ? 'isHit' : 'isMiss'));
            fb.appendChild(el('div', 'kmzLFeedbackTitle', ok ? '✅ 回答超自然！' : ('❌ 正確答案是 (' + cur.answer + ')')));
            if (cur.paraphrase) fb.appendChild(el('p', 'kmzLParaLine', '🎯 換句話說對應：' + cur.paraphrase));
            if (cur.explanation) fb.appendChild(el('p', 'kmzLTip', '💡 解題引導：' + cur.explanation));

            var nRow = el('div', 'kmzLBtnRow');
            var nextNum = nav3.idx + 1;
            var isLastQ = nextNum >= items.length;
            var nxtBtn = el('button', 'kmzG1EnterReadBtn', isLastQ ? '完成本關 20 題 →' : ('下一題（' + (nextNum + 1) + ' / ' + items.length + '）→'));
            nxtBtn.type = 'button';
            nxtBtn.addEventListener('click', function () {
              stopAudio();
              if (isLastQ) {
                nav3.idx = nextNum;
                nav3.checkpoint = true;
                renderAll();
              } else {
                resetS3For(nextNum);
                renderAll();
              }
            });
            nRow.appendChild(nxtBtn);
            fb.appendChild(nRow);
            box.appendChild(fb);
          }
        }

        // ==========================================
        // STEP 4: Full-Sentence Dictation (20 Qs, 5-Q batches, Non-spoiling Hints!)
        // ==========================================
        function renderStep4FullDict(box) {
          var items = unit.step4_fullDict || [];
          var header = el('div', 'kmzLCardHead');
          header.appendChild(el('h3', 'kmzLCardTitle', '⌨️ 第 5 部分｜整句聽寫'));
          header.appendChild(el('span', 'kmzLBadge', '第 ' + Math.min(nav4.idx + 1, items.length) + ' / ' + items.length + ' 題'));
          box.appendChild(header);

          box.appendChild(buildQuestionStrip(items, nav4.checkpoint ? -1 : nav4.idx, function (it) {
            var v = prog.step4.results && prog.step4.results[it.id];
            return v === true ? 'hit' : (v === false ? 'miss' : 'todo');
          }, function (qIdx) { resetS4For(qIdx); renderAll(); }));

          if (nav4.checkpoint || nav4.idx >= items.length) {
            renderCheckpointCard(box, {
              stepName: '第 5 部分（整句聽寫抓漏）',
              completedInStep: Math.min(nav4.idx, items.length),
              total: items.length,
              hitCount: prog.step4.hitCount || 0,
              onMore: function (nextIdx) { resetS4For(nextIdx); renderAll(); },
              nextStepNum: null
            });
            return;
          }

          var cur = items[nav4.idx];
          var isDone = s4Status === 'solved' || s4Status === 'revealed';

          var audioBar = el('div', 'kmzLAudioHero');
          var playBtn = el('button', 'kmzLPlayBigBtn', '🔊 播放');
          playBtn.type = 'button';
          playBtn.addEventListener('click', function () {
            s4Replays++;
            var rc = box.querySelector('.kmzLReplayCnt');
            if (rc) rc.textContent = '已聽 ' + s4Replays + ' 次';
            playBtn.classList.add('isPlaying');
            playClip(cur.audio, { rate: rate, fallbackText: cur.text, onEnd: function () { playBtn.classList.remove('isPlaying'); } });
          });
          var repSpan = el('span', 'kmzLLiveTag kmzLReplayCnt', '已聽 ' + s4Replays + ' 次');
          audioBar.append(playBtn, buildInlineSpeedControl(), repSpan);
          box.appendChild(audioBar);

          function recordS4(didPass) {
            prog.step4.results[cur.id] = didPass;
            var dc = Object.keys(prog.step4.results).length;
            var hc = 0;
            Object.keys(prog.step4.results).forEach(function (k) { if (prog.step4.results[k]) hc++; });
            prog.step4.doneCount = dc;
            prog.step4.hitCount = hc;
            saveUnitProg(unit.id, prog, ((nav4.idx + 1) % BATCH_SIZE === 0) ? 'now' : true);
          }

          function buildSlotsFromEval(evalRes) {
            var expWords = expandTextToWords(cur.text);
            var rawDisplay = String(cur.text || '').replace(/[,.?!;:"()]/g, ' ').trim().split(/\s+/).filter(Boolean);
            var slots = [];
            var slotIdx = 0;
            (evalRes.clues || []).forEach(function (cl) {
              if (cl.kind === 'extra') return;
              var exp = expWords[slotIdx] || cl.expectedWord || cl.word || '';
              var disp = (rawDisplay.length === expWords.length ? rawDisplay[slotIdx] : '') || exp;
              if (cl.kind === 'hit') {
                slots.push({ expected: exp, display: disp, locked: true, value: disp, isWrong: false });
              } else if (cl.kind === 'wrong') {
                slots.push({ expected: exp, display: disp, locked: false, value: cl.typed || '', isWrong: true });
              } else {
                slots.push({ expected: exp, display: disp, locked: false, value: '', isWrong: false });
              }
              slotIdx++;
            });
            while (slotIdx < expWords.length) {
              var exp2 = expWords[slotIdx];
              var disp2 = (rawDisplay.length === expWords.length ? rawDisplay[slotIdx] : '') || exp2;
              slots.push({ expected: exp2, display: disp2, locked: false, value: '', isWrong: false });
              slotIdx++;
            }
            return slots;
          }

          function runCheckS4() {
            if (isDone) return;
            if (!s4UseSlots) {
              if (!s4Typed.trim()) return;
              s4Attempts++;
              s4Eval = evaluateDictation(cur.text, s4Typed);
              if (s4Eval.allPerfect) {
                s4Status = 'solved';
                recordS4(true);
              } else {
                s4Slots = buildSlotsFromEval(s4Eval);
                s4UseSlots = true;
                s4Status = 'retry';
              }
              renderAll();
              if (s4Status === 'retry') {
                var firstInp = view.body.querySelector('.kmzLSlotBlank');
                if (firstInp) firstInp.focus();
              }
              return;
            }

            // Inline-blank check: lock exact slot matches + also run full-sentence LCS in case student typed 2 words in 1 blank
            s4Attempts++;
            s4Slots.forEach(function (sl) {
              if (sl.locked) return;
              var norm = expandTextToWords(sl.value);
              if (norm.length === 1 && norm[0] === sl.expected) {
                sl.locked = true;
                sl.value = sl.display;
                sl.isWrong = false;
              }
            });
            var combinedSentence = s4Slots.map(function (sl) {
              return sl.locked ? sl.expected : String(sl.value || '').trim();
            }).filter(Boolean).join(' ');
            var fullEval = evaluateDictation(cur.text, combinedSentence);
            var cluePos = 0;
            (fullEval.clues || []).forEach(function (cl) {
              if (cl.kind === 'extra') return;
              var sl = s4Slots[cluePos];
              if (sl && !sl.locked && cl.kind === 'hit') {
                sl.locked = true;
                sl.value = sl.display;
                sl.isWrong = false;
              }
              cluePos++;
            });

            var hitC = 0;
            var missC = 0;
            var wrongC = 0;
            s4Slots.forEach(function (sl) {
              if (sl.locked) {
                hitC++;
              } else if (String(sl.value || '').trim()) {
                sl.isWrong = true;
                wrongC++;
              } else {
                sl.isWrong = false;
                missC++;
              }
            });
            s4Eval = {
              allPerfect: hitC === s4Slots.length,
              hitCount: hitC,
              totalWords: s4Slots.length,
              missCount: missC,
              wrongCount: wrongC,
              clues: fullEval.clues
            };
            s4Typed = s4Slots.map(function (sl) { return sl.locked ? sl.display : String(sl.value || '').trim(); }).filter(Boolean).join(' ');

            if (s4Eval.allPerfect) {
              s4Status = 'solved';
              recordS4(true);
            } else {
              s4Status = 'retry';
            }
            renderAll();
            if (s4Status === 'retry') {
              var nextInp = view.body.querySelector('.kmzLSlotBlank');
              if (nextInp) nextInp.focus();
            }
          }

          // Input area: free textarea on first try; inline lock-and-fill sentence blanks after first check!
          if (!isDone && s4Status === 'retry' && s4UseSlots && s4Slots.length) {
            var clueBox = el('div', 'kmzLFeedback isInfo');
            clueBox.appendChild(el('div', 'kmzLFeedbackTitle', '已對 ' + (s4Eval ? s4Eval.hitCount : 0) + ' / ' + s4Slots.length + ' 字'));

            var flow = el('div', 'kmzLClueFlow kmzLSlotFillFlow');
            var blankInputs = [];
            s4Slots.forEach(function (sl, idxS) {
              if (sl.locked) {
                flow.appendChild(el('span', 'kmzLClueHit', sl.display));
              } else {
                var inp = el('input', 'kmzLSlotBlank' + (sl.isWrong ? ' isMiss' : ''));
                inp.type = 'text';
                inp.value = sl.value || '';
                inp.placeholder = s4ShowInitials
                  ? (sl.expected.charAt(0) + '_'.repeat(Math.max(1, sl.expected.length - 1)))
                  : '____';
                inp.autocomplete = 'off';
                inp.autocapitalize = 'none';
                inp.spellcheck = false;
                inp.setAttribute('aria-label', '第 ' + (idxS + 1) + ' 個字');
                var myPos = blankInputs.length;
                blankInputs.push(inp);
                inp.addEventListener('input', function () {
                  sl.value = inp.value;
                  if (sl.isWrong) {
                    sl.isWrong = false;
                    inp.classList.remove('isMiss');
                  }
                });
                inp.addEventListener('keydown', function (ev) {
                  if (ev.key === ' ' && inp.value.trim() && inp.selectionStart === inp.value.length) {
                    if (myPos + 1 < blankInputs.length) {
                      ev.preventDefault();
                      blankInputs[myPos + 1].focus();
                    }
                  } else if (ev.key === 'Enter') {
                    ev.preventDefault();
                    if (myPos + 1 < blankInputs.length) {
                      blankInputs[myPos + 1].focus();
                    } else {
                      runCheckS4();
                    }
                  } else if (ev.key === 'Backspace' && !inp.value && myPos > 0) {
                    ev.preventDefault();
                    blankInputs[myPos - 1].focus();
                  }
                });
                flow.appendChild(inp);
              }
            });
            clueBox.appendChild(flow);
            if (cur.hint) clueBox.appendChild(el('p', 'kmzLTip', '💡 不破梗引導：' + cur.hint));
            box.appendChild(clueBox);
          } else if (!isDone) {
            var ta = el('textarea', 'kmzLFullInput');
            ta.rows = 3;
            ta.value = s4Typed;
            ta.placeholder = '輸入聽到的英文句子…';
            ta.autocomplete = 'off';
            ta.spellcheck = false;
            ta.addEventListener('input', function () {
              s4Typed = ta.value;
            });
            ta.addEventListener('keydown', function (ev) {
              if (ev.key === 'Enter' && !ev.shiftKey) {
                ev.preventDefault();
                runCheckS4();
              }
            });
            box.appendChild(ta);
          }

          if (!isDone) {
            var actRow = el('div', 'kmzLBtnRow');
            var chkBtn = el('button', 'kmzG1EnterReadBtn', s4Status === 'retry' ? '✓ 再檢查一次' : '✓ 檢查整句');
            chkBtn.type = 'button';
            chkBtn.addEventListener('click', runCheckS4);
            actRow.appendChild(chkBtn);

            if (s4Status === 'retry' && !s4ShowInitials) {
              var initBtn = el('button', 'kmzG1StartQuizBtn', '🔤 提示首字母與字長');
              initBtn.type = 'button';
              initBtn.addEventListener('click', function () {
                s4ShowInitials = true;
                renderAll();
              });
              actRow.appendChild(initBtn);
            }
            if (s4Status === 'retry' || isTeacher) {
              var revBtn = el('button', 'kmzG1NavBtn', '👁️ 公布完整答案與解析');
              revBtn.type = 'button';
              revBtn.addEventListener('click', function () {
                s4Status = 'revealed';
                if (prog.step4.results[cur.id] === undefined) recordS4(false);
                renderAll();
              });
              actRow.appendChild(revBtn);
            }
            box.appendChild(actRow);
          } else {
            var isPerf = s4Status === 'solved';
            var fb = el('div', 'kmzLFeedback ' + (isPerf ? 'isHit' : 'isInfo'));
            fb.appendChild(el('div', 'kmzLFeedbackTitle', isPerf
              ? ('✅ 太強了！整句一字不漏聽寫成功！（重聽 ' + Math.max(1, s4Replays) + ' 次、嘗試 ' + Math.max(1, s4Attempts) + ' 次）')
              : '📖 完整標準句子與聽力解析'));
            fb.appendChild(el('p', 'kmzLRevealEn', cur.text));
            fb.appendChild(el('p', 'kmzLRevealZh', cur.zh));
            if (cur.phraseNote) fb.appendChild(el('p', 'kmzLPhraseNote', '🧩 片語解析：' + cur.phraseNote));
            if (cur.tip) fb.appendChild(el('p', 'kmzLTip', '💡 連音與抓漏引導：' + cur.tip));

            var nRow = el('div', 'kmzLBtnRow');
            var reBtn = el('button', 'kmzG1NavBtn', '🔊 對照原句再聽一次');
            reBtn.type = 'button';
            reBtn.addEventListener('click', function () { playClip(cur.audio, { rate: rate, fallbackText: cur.text }); });
            var nextNum = nav4.idx + 1;
            var isLastQ = nextNum >= items.length;
            var nxtBtn = el('button', 'kmzG1EnterReadBtn', isLastQ ? '完成本關 20 題 →' : ('下一題（' + (nextNum + 1) + ' / ' + items.length + '）→'));
            nxtBtn.type = 'button';
            nxtBtn.addEventListener('click', function () {
              stopAudio();
              if (isLastQ) {
                nav4.idx = nextNum;
                nav4.checkpoint = true;
                renderAll();
              } else {
                resetS4For(nextNum);
                renderAll();
              }
            });
            nRow.append(reBtn, nxtBtn);
            fb.appendChild(nRow);
            box.appendChild(fb);
          }
        }

        renderAll();
      }).catch(function () {
        view.body.replaceChildren();
        view.body.appendChild(el('p', 'emptyFolderNote', '聽力單元載入失敗，請確認網路連線後重試。'));
      });
    });
  }

  // === Dedicated Styles ===
  var oldStyle = document.getElementById('kmz-g1-listening-style');
  if (oldStyle) oldStyle.remove();
  var style = document.createElement('style');
  style.id = 'kmz-g1-listening-style';
  style.textContent = [
    '.kmzG1HubGrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;padding:12px 0}',
    '.kmzG1HubBtn{min-height:132px;padding:24px 20px;border-radius:16px;border:1px solid rgba(125,211,252,.42);background:linear-gradient(145deg,rgba(26,39,64,.92),rgba(15,23,42,.92));color:#f8fafc;font:inherit;cursor:pointer;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;text-align:center;transition:transform .15s,border-color .15s,box-shadow .15s,background .15s}',
    '.kmzG1HubBtn:hover{transform:translateY(-2px);border-color:#7dd3fc;background:linear-gradient(145deg,rgba(30,58,95,.95),rgba(15,23,42,.95));box-shadow:0 8px 24px rgba(56,189,248,.18)}',
    '.kmzG1HubIcon{font-size:34px;line-height:1}',
    '.kmzG1HubTitle{font-size:20px;font-weight:900;color:#f8fafc;line-height:1.35}',
    '.kmzG1HubCount{font-size:13px;font-weight:800;padding:3px 12px;border-radius:999px;background:rgba(56,189,248,.18);border:1px solid rgba(125,211,252,.45);color:#bae6fd}',
    '@media(max-width:640px){.kmzG1HubGrid{grid-template-columns:1fr}.kmzG1HubBtn{min-height:108px}}',
    '.kmzG1ModeTabs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;padding:6px;border-radius:12px;background:rgba(15,23,42,.62);border:1px solid var(--line,#4a6085)}',
    '.kmzG1ModeTabBtn{min-height:50px;padding:10px 14px;border-radius:9px;border:1px solid transparent;background:transparent;color:var(--muted,#cbd5e1);font:inherit;font-size:17px;font-weight:800;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;transition:all .15s}',
    '.kmzG1ModeTabBtn:hover{background:rgba(125,211,252,.1);color:var(--ink,#f4f7ff)}',
    '.kmzG1ModeTabBtn.isActive{background:rgba(56,189,248,.22);border-color:#7dd3fc;color:#f8fafc;box-shadow:0 2px 10px rgba(56,189,248,.18)}',
    '.kmzG1ModeTabCount{font-size:12px;font-weight:800;padding:2px 8px;border-radius:999px;background:rgba(15,23,42,.55);border:1px solid rgba(148,163,184,.35);color:#bae6fd}',
    '.kmzLIntroBox{padding:14px 16px;border-radius:12px;background:linear-gradient(135deg,rgba(14,165,233,.16),rgba(34,197,94,.1));border:1px solid rgba(125,211,252,.42);display:grid;gap:4px}',
    '.kmzLIntroTitle{font-size:17px;font-weight:900;color:#e0f2fe}',
    '.kmzLIntroSub{margin:0;font-size:14px;line-height:1.55;color:#cbd5e1}',
    '.kmzLUnitItem{padding:14px 18px!important}',
    '.kmzLUnitMain{display:grid;gap:8px;min-width:0;flex:1 1 auto}',
    '.kmzLUnitMeta{font-size:13px;font-weight:600;color:#94a3b8}',
    '.kmzLUnitEnergyRow{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
    '.kmzLUnitSeg{display:inline-flex;align-items:center;gap:5px;padding:3px 7px;border-radius:7px;background:rgba(11,18,32,.78);border:1px solid rgba(148,163,184,.25)}',
    '.kmzLUnitSegLbl{font-size:11.5px;font-weight:800;color:#94a3b8}',
    '.kmzLUnitSegLbl.isDone{color:#86efac}',
    '.kmzLUnitSegCells{display:inline-flex;gap:2.5px;align-items:center}',
    '.kmzLUnitSegCell{width:9px;height:10px;border-radius:2.5px;background:rgba(148,163,184,.2)}',
    '.kmzLUnitSegCell.isLit{background:linear-gradient(180deg,#7dd3fc,#0ea5e9);box-shadow:0 0 5px rgba(56,189,248,.6)}',
    '.kmzLUnitSegCell.isLitDone{background:linear-gradient(180deg,#86efac,#22c55e);box-shadow:0 0 5px rgba(34,197,94,.6)}',
    '.kmzLUnitRight{flex:0 0 auto;display:flex;align-items:center;gap:8px}',
    '.kmzLStartChip{font-size:13px;font-weight:800;color:#7dd3fc;padding:4px 10px;border-radius:999px;border:1px solid rgba(125,211,252,.45);background:rgba(56,189,248,.12);white-space:nowrap}',
    '.kmzLBottomNote{margin:2px 0 0;font-size:13px;color:#94a3b8;line-height:1.5}',
    '.kmzLShell{display:grid;gap:12px}',
    '.kmzLFlowCard{gap:14px}',
    '.kmzLFlowHead{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}',
    '.kmzLFlowHeadText{display:grid;gap:4px}',
    '.kmzLFlowSub{margin:0;font-size:14px;color:#cbd5e1;line-height:1.5}',
    '.kmzLFlowBarWrap{height:8px;border-radius:999px;background:rgba(15,23,42,.85);border:1px solid rgba(148,163,184,.25);overflow:hidden}',
    '.kmzLFlowBarFill{height:100%;border-radius:999px;background:linear-gradient(90deg,#38bdf8,#22c55e);transition:width .25s ease}',
    '.kmzLFlowList{display:grid;gap:4px;margin-top:4px}',
    '.kmzLFlowNode{width:100%;display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:14px;text-align:left;padding:15px 16px;border-radius:14px;border:1px solid rgba(148,163,184,.3);background:rgba(26,39,64,.82);color:#f4f7ff;font:inherit;cursor:pointer;transition:transform .14s,border-color .14s,background .14s,box-shadow .14s}',
    '.kmzLFlowNode:hover{border-color:#7dd3fc;background:rgba(30,58,95,.85);transform:translateY(-1px)}',
    '.kmzLFlowNode.isCurrent{border:2px solid #38bdf8;background:linear-gradient(135deg,rgba(14,165,233,.2),rgba(30,41,59,.92));box-shadow:0 4px 18px rgba(56,189,248,.18)}',
    '.kmzLFlowNode.isDone{border-color:rgba(74,222,128,.55);background:linear-gradient(135deg,rgba(20,83,45,.28),rgba(26,39,64,.88))}',
    '.kmzLFlowCircle{width:40px;height:40px;border-radius:999px;display:grid;place-items:center;font-size:17px;font-weight:900;background:rgba(15,23,42,.85);border:2px solid rgba(148,163,184,.5);color:#cbd5e1;flex:0 0 auto}',
    '.kmzLFlowNode.isCurrent .kmzLFlowCircle{background:#0284c7;border-color:#7dd3fc;color:#ffffff}',
    '.kmzLFlowNode.isDone .kmzLFlowCircle{background:rgba(34,197,94,.25);border-color:#4ade80;color:#bbf7d0}',
    '.kmzLFlowInfo{display:grid;gap:7px;min-width:0}',
    '.kmzLFlowTitle{font-size:17px;font-weight:900;color:#f8fafc}',
    '.kmzLEnergyRow{display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
    '.kmzLEnergyBar{display:flex;align-items:center;gap:6px;flex:1 1 220px;min-width:160px;max-width:440px}',
    '.kmzLEnergyGroup{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:3px;flex:1 1 0;padding:3px;border-radius:6px;background:rgba(11,18,32,.82);border:1px solid rgba(148,163,184,.25)}',
    '.kmzLEnergyCell{height:11px;border-radius:3px;background:rgba(148,163,184,.18);transition:background .2s,box-shadow .2s}',
    '.kmzLEnergyCell.isLit{background:linear-gradient(180deg,#7dd3fc,#0ea5e9);box-shadow:0 0 6px rgba(56,189,248,.65)}',
    '.kmzLEnergyCell.isLitDone{background:linear-gradient(180deg,#86efac,#22c55e);box-shadow:0 0 6px rgba(34,197,94,.65)}',
    '.kmzLEnergyNum{font-size:13px;font-weight:900;color:#94a3b8;white-space:nowrap}',
    '.kmzLEnergyNum.isDone{color:#86efac}',
    '.kmzLFlowDesc{font-size:13.5px;color:#cbd5e1;line-height:1.45}',
    '.kmzLFlowRight{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}',
    '.kmzLFlowPill{font-size:12.5px;font-weight:800;padding:4px 10px;border-radius:999px;background:rgba(15,23,42,.7);border:1px solid rgba(148,163,184,.35);color:#94a3b8;white-space:nowrap}',
    '.kmzLFlowPill.isCurrent{background:rgba(56,189,248,.22);border-color:#7dd3fc;color:#e0f2fe}',
    '.kmzLFlowPill.isDone{background:rgba(34,197,94,.2);border-color:#4ade80;color:#bbf7d0}',
    '.kmzLFlowGo{font-size:14px;font-weight:900;color:#7dd3fc;white-space:nowrap}',
    '.kmzLFlowArrow{text-align:center;font-size:18px;font-weight:900;line-height:1.1;color:rgba(148,163,184,.55);user-select:none}',
    '.kmzLFlowArrow.isDone{color:#4ade80}',
    '.kmzLFocusBar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}',
    '.kmzLStepperWrap{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
    '.kmzLSwitchHint{font-size:12px;font-weight:700;color:#94a3b8;white-space:nowrap}',
    '.kmzLQStrip{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:8px 10px;border-radius:10px;background:rgba(2,6,23,.45);border:1px solid rgba(148,163,184,.18)}',
    '.kmzLQGroup{display:inline-flex;gap:4px}',
    '.kmzLQDot{min-width:28px;height:28px;padding:0 5px;border-radius:7px;border:1px solid rgba(148,163,184,.3);background:rgba(15,23,42,.72);color:#94a3b8;font:inherit;font-size:12px;font-weight:800;cursor:pointer;transition:transform .1s,border-color .12s,background .12s}',
    '.kmzLQDot:hover{border-color:#7dd3fc;color:#e0f2fe}',
    '.kmzLQDot.isHit{border-color:rgba(74,222,128,.65);background:rgba(22,163,74,.28);color:#bbf7d0}',
    '.kmzLQDot.isMiss{border-color:rgba(251,113,133,.6);background:rgba(225,29,72,.22);color:#fecdd3}',
    '.kmzLQDot.isCur{border-color:#38bdf8;box-shadow:0 0 0 2px rgba(56,189,248,.45);color:#ffffff;background:rgba(14,165,233,.35)}',
    '.kmzLBackFlowBtn{min-height:38px!important;padding:6px 13px!important;font-size:14px!important}',
    '.kmzLMiniStepper{display:flex;align-items:center;gap:4px;flex-wrap:wrap}',
    '.kmzLMiniDot{min-width:30px;height:30px;padding:0 8px;border-radius:999px;border:1px solid rgba(148,163,184,.45);background:rgba(15,23,42,.78);color:#94a3b8;font:inherit;font-size:12.5px;font-weight:900;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;transition:all .14s}',
    '.kmzLMiniDot:hover{border-color:#7dd3fc;color:#f0f9ff}',
    '.kmzLMiniDot.isDone{border-color:#4ade80;background:rgba(34,197,94,.2);color:#bbf7d0}',
    '.kmzLMiniDot.isActive{background:#f8fafc;border-color:#ffffff;color:#0f172a;padding:0 12px}',
    '.kmzLMiniLine{width:14px;height:2px;border-radius:2px;background:rgba(148,163,184,.35)}',
    '.kmzLMiniLine.isDone{background:#4ade80}',
    '.kmzLVFootRow{justify-content:flex-end;padding-top:8px;border-top:1px solid rgba(148,163,184,.2)}',
    '@media(max-width:680px){.kmzLFlowNode{grid-template-columns:auto minmax(0,1fr);gap:10px}.kmzLFlowRight{grid-column:1/-1;justify-content:space-between;padding-left:50px}}',
    '.kmzLTopRow{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}',
    '.kmzLStepBar{display:flex;flex-wrap:wrap;gap:6px}',
    '.kmzLStepBtn{min-height:38px;padding:6px 12px;border-radius:9px;border:1px solid var(--line,#4a6085);background:var(--panel-2,#1a2740);color:#cbd5e1;font:inherit;font-size:13.5px;font-weight:800;cursor:pointer;transition:all .15s}',
    '.kmzLStepBtn.isDone{border-color:rgba(34,197,94,.55);color:#bbf7d0}',
    '.kmzLStepBtn.isActive{background:#f8fafc;color:#0f172a;border-color:#ffffff}',
    '.kmzLSpeedGroup{display:flex;flex-wrap:wrap;align-items:center;gap:6px}',
    '.kmzLSpeedLabel{font-size:13px;font-weight:800;color:#94a3b8}',
    '.kmzLSpeedBtn{min-height:34px;padding:5px 11px;border-radius:8px;border:1px solid var(--line,#4a6085);background:rgba(15,23,42,.72);color:#cbd5e1;font:inherit;font-size:13px;font-weight:800;cursor:pointer}',
    '.kmzLSpeedBtn.isActive{border-color:#7dd3fc;background:rgba(56,189,248,.22);color:#f0f9ff}',
    '.kmzLCard{padding:18px;border-radius:14px;border:1px solid var(--line,#4a6085);background:rgba(15,23,42,.78);display:grid;gap:14px}',
    '.kmzLCardHead{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;border-bottom:1px solid rgba(148,163,184,.2);padding-bottom:10px}',
    '.kmzLCardTitle{margin:0;font-size:18px;font-weight:900;color:#f8fafc}',
    '.kmzLHeadRight{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
    '.kmzLBadge{font-size:13px;font-weight:800;padding:4px 10px;border-radius:999px;background:rgba(56,189,248,.16);border:1px solid rgba(125,211,252,.45);color:#bae6fd}',
    '.kmzS3ToggleBtn.isShown{border-color:#7dd3fc!important;background:rgba(56,189,248,.22)!important;color:#f0f9ff!important}',
    '.kmzLAudioHero{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:12px 14px;border-radius:12px;background:rgba(30,41,59,.8);border:1px solid rgba(125,211,252,.35)}',
    '.kmzLPlayBigBtn{min-height:46px;padding:10px 18px;border-radius:10px;border:1px solid #38bdf8;background:linear-gradient(135deg,#0284c7,#0ea5e9);color:#ffffff;font:inherit;font-size:16px;font-weight:900;cursor:pointer;transition:transform .12s,filter .15s}',
    '.kmzLPlayBigBtn.isStopping,.kmzG1NavBtn.isStopping{background:linear-gradient(135deg,#be123c,#e11d48)!important;border-color:#fb7185!important;color:#ffffff!important;box-shadow:0 6px 16px rgba(225,29,72,.32)}',
    '.kmzLPlayBigBtn:hover{filter:brightness(1.08)}',
    '.kmzLPlayBigBtn.isPlaying{box-shadow:0 0 0 3px rgba(56,189,248,.38)}',
    '.kmzLHideHint{margin:0;font-size:13.5px;font-weight:700;color:#fde68a}',
    '.kmzLLiveTag{font-size:13.5px;font-weight:700;color:#bae6fd}',
    '.kmzLPrompt{margin:0;font-size:16.5px;font-weight:800;color:#f8fafc;line-height:1.55}',
    '.kmzLOptGrid{display:grid;gap:9px}',
    '.kmzLOptBtn{width:100%;display:flex;align-items:flex-start;gap:10px;text-align:left;min-height:50px;padding:11px 14px;border-radius:10px;border:1px solid var(--line,#4a6085);background:var(--panel-2,#1a2740);color:#f4f7ff;font:inherit;font-size:15.5px;font-weight:700;cursor:pointer;transition:all .14s}',
    '.kmzLOptBtn:hover:not(:disabled){border-color:#7dd3fc;background:rgba(56,189,248,.16)}',
    '.kmzLOptBtn.isLockedOpt{opacity:.48;cursor:not-allowed}',
    '.kmzLOptBtn.isSpeaking{border-color:#fbbf24!important;box-shadow:0 0 0 2px rgba(251,191,36,.35)}',
    '.kmzLOptBtn.isHit{border-color:#22c55e!important;background:rgba(34,197,94,.22)!important;color:#dcfce7}',
    '.kmzLOptBtn.isMiss{border-color:#f43f5e!important;background:rgba(244,63,94,.2)!important;color:#ffe4e6}',
    '.kmzLOptKey{flex:0 0 auto;width:28px;height:28px;border-radius:8px;background:rgba(15,23,42,.65);border:1px solid rgba(148,163,184,.4);display:grid;place-items:center;font-size:14px;font-weight:900;color:#bae6fd}',
    '.kmzLOptBody{display:grid;gap:3px;min-width:0}',
    '.kmzLOptTxt{line-height:1.45}',
    '.kmzLOptZh{font-size:13.5px;font-weight:600;color:#cbd5e1}',
    '.kmzLTrapTag{margin:2px 0 0;font-size:13px;font-weight:800;color:#fda4af}',
    '.kmzLBlindRow{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:stretch}',
    '.kmzLMiniEarBtn{min-width:46px;min-height:46px;border-radius:10px;border:1px solid var(--line,#4a6085);background:rgba(30,41,59,.88);color:#7dd3fc;font-size:18px;cursor:pointer}',
    '.kmzLMiniEarBtn:hover{border-color:#7dd3fc;background:rgba(56,189,248,.18)}',
    '.kmzLFeedback{padding:14px 16px;border-radius:12px;display:grid;gap:7px;border:1px solid rgba(148,163,184,.35);background:rgba(30,41,59,.85)}',
    '.kmzLFeedback.isHit{border-color:rgba(34,197,94,.6);background:rgba(20,83,45,.32)}',
    '.kmzLFeedback.isMiss{border-color:rgba(244,63,94,.6);background:rgba(136,19,55,.28)}',
    '.kmzLFeedback.isInfo{border-color:rgba(125,211,252,.55);background:rgba(12,74,110,.28)}',
    '.kmzLFeedbackTitle{font-size:16px;font-weight:900;color:#f8fafc}',
    '.kmzLRevealWord{margin:0;font-size:16px;font-weight:900;color:#7dd3fc}',
    '.kmzLRevealEn{margin:0;font-size:16.5px;font-weight:700;color:#f8fafc;line-height:1.55}',
    '.kmzLRevealZh{margin:0;font-size:14px;color:#cbd5e1;line-height:1.5}',
    '.kmzLParaLine{margin:0;font-size:14px;font-weight:800;color:#86efac;line-height:1.55}',
    '.kmzLPhraseNote{margin:2px 0;padding:8px 11px;border-radius:8px;background:rgba(139,92,246,.18);border:1px solid rgba(196,181,253,.45);font-size:14px;font-weight:700;color:#ede9fe;line-height:1.55}',
    '.kmzLTip{margin:0;font-size:14px;color:#fde68a;line-height:1.55}',
    '.kmzLBtnRow{display:flex;flex-wrap:wrap;align-items:center;gap:10px}',
    '.kmzLSummaryBox{padding:18px;border-radius:12px;background:rgba(30,41,59,.82);border:1px solid rgba(125,211,252,.45);display:grid;gap:12px}',
    '.kmzLSummaryBox h4{margin:0;font-size:19px;color:#f8fafc}',
    '.kmzLGoodLine{margin:0;color:#86efac;font-weight:700;line-height:1.55}',
    '.kmzLScriptBox{padding:12px 14px;border-radius:10px;background:rgba(30,41,59,.78);border:1px solid rgba(148,163,184,.3);display:grid;gap:6px}',
    '.kmzLDictSent{padding:16px;border-radius:12px;background:rgba(30,41,59,.85);border:1px solid var(--line,#4a6085);font-size:18px;font-weight:700;line-height:2.15;color:#f8fafc}',
    '.kmzLDictSlot{display:inline-flex;align-items:center;justify-content:center;min-width:86px;padding:3px 11px;margin:2px 4px;border-radius:8px;border:2px dashed #7dd3fc;background:rgba(15,23,42,.85);color:#94a3b8;font:inherit;font-size:17px;font-weight:900;cursor:pointer;vertical-align:baseline;transition:transform .12s,border-color .12s,background .12s,box-shadow .12s}',
    '.kmzLDictSlot.isFilled{border-style:solid;color:#7dd3fc;background:rgba(56,189,248,.16);cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none}',
    '.kmzLDictSlot.isFilled:active{cursor:grabbing}',
    '.kmzLDictSlot.isDraggingSrc{opacity:.38}',
    '.kmzLDictSlot.isDropTarget{border-style:solid!important;border-color:#fbbf24!important;background:rgba(251,191,36,.24)!important;color:#fef3c7!important;transform:scale(1.06);box-shadow:0 0 0 3px rgba(251,191,36,.32)}',
    '.kmzLDictSlot.isHit,.kmzLDictInput.isHit{border-color:#22c55e!important;background:rgba(34,197,94,.22)!important;color:#bbf7d0!important}',
    '.kmzLDictSlot.isMiss,.kmzLDictInput.isMiss{border-color:#f43f5e!important;background:rgba(244,63,94,.22)!important;color:#fecdd3!important}',
    '.kmzLDictInput{width:128px;padding:3px 10px;margin:0 4px;border-radius:8px;border:2px solid #7dd3fc;background:#0f172a;color:#f8fafc;font:inherit;font-size:17px;font-weight:800}',
    '.kmzLChoiceBank{display:grid;gap:8px}',
    '.kmzLBankLabel{font-size:13.5px;font-weight:700;color:#cbd5e1}',
    '.kmzLChipRow{display:flex;flex-wrap:wrap;gap:8px}',
    '.kmzLWordChip{min-height:42px;padding:8px 16px;border-radius:999px;border:1px solid #7dd3fc;background:rgba(56,189,248,.14);color:#e0f2fe;font:inherit;font-size:16px;font-weight:800;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none}',
    '.kmzLWordChip:active{cursor:grabbing}',
    '.kmzLWordChip:hover{background:rgba(56,189,248,.28)}',
    '.kmzLWordChip.isUsed{opacity:.52}',
    '.kmzLWordChip.isDraggingSrc{opacity:.35}',
    '.kmzLDragGhost{position:fixed;z-index:10100;pointer-events:none;transform:translate(-50%,-50%) scale(1.08);padding:9px 18px;border-radius:999px;border:2px solid #fbbf24;background:rgba(14,165,233,.95);color:#ffffff;font-size:17px;font-weight:900;box-shadow:0 10px 26px rgba(0,0,0,.48);white-space:nowrap}',
    '.kmzLVocabBar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:10px;background:rgba(30,41,59,.72);border:1px solid rgba(148,163,184,.25)}',
    '.kmzLVGrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}',
    '.kmzLVCard{padding:12px 14px;border-radius:12px;border:1px solid var(--line,#4a6085);background:var(--panel-2,#1a2740);display:grid;gap:6px}',
    '.kmzLVCard.isPhrase{border-color:rgba(167,139,250,.5);background:linear-gradient(135deg,rgba(30,27,75,.72),rgba(26,39,64,.9))}',
    '.kmzLVCard.isSpeaking{border-color:#fbbf24!important;box-shadow:0 0 0 2px rgba(251,191,36,.35)}',
    '.kmzLVTop{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
    '.kmzLVWordRow{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0;flex:1 1 auto}',
    '.kmzLVActs{display:flex;align-items:center;gap:5px;flex:0 0 auto}',
    '.kmzLInlineSpeed{display:inline-flex;align-items:center;gap:5px;padding:3px 7px;border-radius:9px;background:rgba(15,23,42,.55);border:1px solid rgba(148,163,184,.28)}',
    '.kmzLIconBtn{min-width:34px;min-height:32px;padding:3px 8px;border-radius:8px;border:1px solid rgba(125,211,252,.42);background:rgba(15,23,42,.78);color:#e0f2fe;font:inherit;font-size:14px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;transition:all .14s}',
    '.kmzLIconBtn:hover{border-color:#7dd3fc;background:rgba(56,189,248,.22)}',
    '.kmzLIconBtn.isPlaying{border-color:#fbbf24;box-shadow:0 0 0 2px rgba(251,191,36,.35)}',
    '.kmzLMicBtn{border-color:rgba(196,181,253,.45);color:#ede9fe}',
    '.kmzLMicBtn:hover{border-color:#c4b5fd;background:rgba(139,92,246,.22)}',
    '.kmzLMicBtn.isRecording{border-color:#fb7185!important;background:rgba(244,63,94,.28)!important;color:#ffe4e6!important;box-shadow:0 0 0 2px rgba(244,63,94,.4)}',
    '.kmzLMicBtn.isPassed{border-color:#4ade80!important;background:rgba(34,197,94,.22)!important;color:#bbf7d0!important}',
    '.kmzLRatePill{min-height:32px;padding:3px 22px 3px 8px;border-radius:8px;border:1px solid rgba(148,163,184,.38);background-color:rgba(15,23,42,.82);background-image:url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'10\' height=\'6\' viewBox=\'0 0 10 6\'%3E%3Cpath fill=\'%23cbd5e1\' d=\'M1 1l4 4 4-4\' stroke=\'%23cbd5e1\' stroke-width=\'1.4\' stroke-linecap=\'round\' stroke-linejoin=\'round\' fill-opacity=\'0\'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 7px center;color:#cbd5e1;font:inherit;font-size:12px;font-weight:900;cursor:pointer;white-space:nowrap;-webkit-appearance:none;appearance:none}',
    '.kmzLRatePill option{background:#0f172a;color:#f1f5f9}',
    '.kmzLRatePill:hover{border-color:#7dd3fc;color:#f0f9ff}',
    '.kmzLRatePill.isSlow{border-color:#fbbf24;background-color:rgba(245,158,11,.22);color:#fde68a}',
    '.kmzLVNum{font-size:11.5px;font-weight:900;color:#94a3b8;padding:1px 6px;border-radius:6px;background:rgba(15,23,42,.6)}',
    '.kmzLVWord{font-size:18px;font-weight:900;color:#7dd3fc}',
    '.kmzLVPos{font-size:12px;font-weight:800;color:#94a3b8}',
    '.kmzLVPhrTag{font-size:11.5px;font-weight:900;padding:2px 7px;border-radius:999px;background:rgba(139,92,246,.28);border:1px solid rgba(196,181,253,.5);color:#ede9fe}',
    '.kmzLVStarBtn{flex:0 0 auto;min-width:32px;min-height:32px;padding:3px 8px;border-radius:8px;border:1px solid rgba(148,163,184,.4);background:rgba(15,23,42,.65);color:#cbd5e1;font:inherit;font-size:14px;font-weight:800;cursor:pointer}',
    '.kmzLVStarBtn.isOn{border-color:#fbbf24;background:rgba(245,158,11,.22);color:#fde68a}',
    '.kmzLVZh{font-size:15.5px;font-weight:800;color:#f8fafc}',
    '.kmzLVZh.isMasked{color:#fde68a;font-size:13.5px;cursor:pointer;text-decoration:underline dotted}',
    '.kmzLVColloc{font-size:13px;font-weight:700;color:#c4b5fd}',
    '.kmzLVEx{padding:9px 10px;border-radius:8px;background:rgba(15,23,42,.62);display:grid;gap:6px}',
    '.kmzLVExRow{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}',
    '.kmzLVExText{display:grid;gap:2px;min-width:0;flex:1 1 auto}',
    '.kmzLVExActs{display:flex;align-items:center;gap:5px;flex:0 0 auto;flex-wrap:wrap;justify-content:flex-end}',
    '.kmzLVExEn{font-size:14px;font-weight:700;color:#e2e8f0;line-height:1.48}',
    '.kmzLVExZh{font-size:13px;color:#94a3b8;line-height:1.45}',
    '.kmzLSpkBox{padding:7px 10px;border-radius:8px;font-size:13px;font-weight:700;line-height:1.45;display:grid;gap:5px}',
    '.kmzLSpkBox.isEmpty{display:none}',
    '.kmzLSpkBox.isPreparing{background:rgba(51,65,85,.42);border:1px solid rgba(148,163,184,.45);color:#cbd5e1}',
    '.kmzLSpkBox.isListening{background:rgba(244,63,94,.16);border:1px solid rgba(251,113,133,.5);color:#ffe4e6}',
    '.kmzLSpkTimerTrack{height:5px;border-radius:999px;background:rgba(255,255,255,.12);overflow:hidden}',
    '.kmzLSpkTimerFill{height:100%;border-radius:999px;background:linear-gradient(90deg,#38bdf8,#4ade80);transition:width .18s linear}',
    '.kmzLSpkTimerFill.isLow{background:linear-gradient(90deg,#f97316,#ef4444)}',
    '.kmzLSpkBox.isPass{background:rgba(20,83,45,.36);border:1px solid rgba(74,222,128,.55);color:#bbf7d0}',
    '.kmzLSpkBox.isRetry{background:rgba(136,19,55,.28);border:1px solid rgba(251,113,133,.55);color:#fecdd3}',
    '.kmzLSpkBox.isWarn{background:rgba(120,53,15,.32);border:1px solid rgba(251,191,36,.5);color:#fde68a}',
    '.kmzLSpkMsg{margin:0;display:flex;flex-wrap:wrap;align-items:center;gap:6px}',
    '.kmzLSpkBadge{display:inline-flex;align-items:center;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:800;background:rgba(148,163,184,.2);border:1px solid rgba(148,163,184,.4);color:#e2e8f0}',
    '.kmzLSpkBadge.isAzure{background:rgba(56,189,248,.2);border-color:rgba(56,189,248,.55);color:#bae6fd}',
    '.kmzLSpkWords{display:flex;flex-wrap:wrap;gap:5px}',
    '.kmzLSpkWordBtn{border:1px solid transparent;cursor:pointer;font:inherit;font-size:13px;line-height:1.35;transition:transform .1s,box-shadow .12s}',
    '.kmzLSpkWordBtn:hover{transform:translateY(-1px);box-shadow:0 2px 6px rgba(0,0,0,.25)}',
    '.kmzLSpkWordBtn:active{transform:scale(.97)}',
    '.kmzLSpkWordBtn.isPlaying{box-shadow:0 0 0 2px #38bdf8}',
    '.kmzLSpkHit{padding:2px 7px;border-radius:6px;background:rgba(34,197,94,.22);border-color:rgba(74,222,128,.35);color:#bbf7d0;font-weight:800}',
    '.kmzLSpkMiss{padding:2px 7px;border-radius:6px;background:rgba(244,63,94,.26);border-color:rgba(251,113,133,.6);color:#fecdd3;text-decoration:underline wavy rgba(251,113,133,.9);font-weight:800}',
    '.kmzLFullInput{width:100%;padding:14px;border-radius:12px;border:2px solid #7dd3fc;background:#0b1220;color:#f8fafc;font:inherit;font-size:17.5px;font-weight:700;line-height:1.6;resize:vertical}',
    '.kmzLFullInput:disabled{opacity:.65}',
    '.kmzLClueFlow{display:flex;flex-wrap:wrap;align-items:center;gap:8px 7px;padding:14px 14px;border-radius:10px;background:rgba(15,23,42,.82);border:1px solid rgba(148,163,184,.3)}',
    '.kmzLClueHit{padding:5px 11px;border-radius:8px;background:rgba(34,197,94,.22);border:1px solid rgba(74,222,128,.5);color:#bbf7d0;font-size:16.5px;font-weight:900;line-height:1.35}',
    '.kmzLSlotBlank{width:96px;min-height:36px;padding:4px 9px;border-radius:8px;border:2px dashed #fbbf24;background:#0b1220;color:#f8fafc;font:inherit;font-size:16px;font-weight:800;text-align:center;outline:none;transition:border-color .14s,box-shadow .14s}',
    '.kmzLSlotBlank:focus{border-style:solid;border-color:#7dd3fc;box-shadow:0 0 0 3px rgba(56,189,248,.28)}',
    '.kmzLSlotBlank::placeholder{color:#fbbf24;opacity:.75;font-weight:800}',
    '.kmzLSlotBlank.isMiss{border-style:solid;border-color:#f43f5e;background:rgba(136,19,55,.28);color:#ffe4e6}',
    '.kmzLClueMiss{padding:3px 9px;border-radius:7px;background:rgba(245,158,11,.2);border:1px dashed #fbbf24;color:#fef3c7;font-size:15px;font-weight:900}',
    '.kmzLClueWrong{padding:3px 9px;border-radius:7px;background:rgba(244,63,94,.24);border:1px solid rgba(251,113,133,.6);color:#ffe4e6;font-size:15px;font-weight:800}',
    '@media(max-width:780px){.kmzLVGrid{grid-template-columns:1fr}.kmzLCard{padding:12px}.kmzLDictSent{font-size:16px}}'
  ].join('');
  document.head.appendChild(style);

  window.__KMZ_G1_LISTENING = {
    loadIndex: loadIndex,
    renderUnitList: renderUnitList,
    openUnit: openListeningUnit,
    getUnitProg: getUnitProg,
    hydrateRecord: hydrateRecord,
    cleanup: cleanupAll
  };
})();
