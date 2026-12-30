(function () {
  var LISTEN_PROG_KEY = 'kmz-g1-listen-prog-v1';
  var INDEX_CACHE = null;
  var UNIT_CACHE = {};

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
    return (b && b.dataVer) ? b.dataVer() : 'v1';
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
      step1: { done: false, correct: 0, total: 0, answers: {}, wrongWords: [] },
      step2: { done: false, correct: 0, total: 0, results: {} },
      step3: { done: false, passed: false, bestRate: 0, freeBestRate: 0, lastRate: 0, sentDone: {}, missedWords: [] },
      step4: { done: false, passed: false, bestRate: 0, freeBestRate: 0, lastRate: 0, sentDone: {}, missedWords: [] },
      completed: false,
      startedAt: Date.now(),
      updatedAt: Date.now()
    };
  }

  function getUnitProg(unitId) {
    var map = loadProgMap();
    var p = map[unitId];
    if (!p || typeof p !== 'object') return emptyUnitProg();
    return Object.assign(emptyUnitProg(), p, {
      step1: Object.assign(emptyUnitProg().step1, p.step1 || {}),
      step2: Object.assign(emptyUnitProg().step2, p.step2 || {}),
      step3: Object.assign(emptyUnitProg().step3, p.step3 || {}),
      step4: Object.assign(emptyUnitProg().step4, p.step4 || {})
    });
  }

  function saveUnitProg(unitId, prog, syncCloud) {
    var map = loadProgMap();
    prog.updatedAt = Date.now();
    map[unitId] = prog;
    saveProgMap(map);
    if (syncCloud) syncUnitToCloud(unitId, prog);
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
    var revTotal = (Number(s1.total) || 0) + (Number(s2.total) || 0);
    var revHit = (Number(s1.correct) || 0) + (Number(s2.correct) || 0);
    var revAcc = revTotal > 0 ? Math.round((revHit / revTotal) * 100) : 0;
    var s3Best = Number(s3.bestRate) || 0;
    var s4Best = Number(s4.bestRate) || 0;
    var hasReadScore = s3Best > 0 || s4Best > 0;
    var mainScore = s4Best > 0 ? s4Best : (s3Best > 0 ? s3Best : null);
    var elapsedMin = Math.max(1, Math.round(((Date.now() - (prog.startedAt || Date.now())) / 60000)));
    if (elapsedMin > 45) elapsedMin = 12;

    var mergedUnknown = [];
    function pushUnique(arr) {
      (arr || []).forEach(function (w) {
        if (w && mergedUnknown.indexOf(w) === -1 && mergedUnknown.length < 25) mergedUnknown.push(w);
      });
    }
    pushUnique(s1.wrongWords);
    pushUnique(s3.missedWords);
    pushUnique(s4.missedWords);

    b.saveProgress(stu, unitId, {
      reviewDone: !!(s1.done && s2.done),
      reviewMin: elapsedMin,
      reviewAccuracy: revAcc,
      examDone: !!(s3.passed || s4.passed || hasReadScore),
      examScore: mainScore,
      correctCount: s4Best > 0 ? s4Best : s3Best,
      totalCount: 100,
      clearDone: !!prog.completed,
      answers: { shortBest: s3Best, fullBest: s4Best },
      wrongIds: (s4.missedWords && s4.missedWords.length) ? s4.missedWords.slice(0, 12) : (s3.missedWords || []).slice(0, 12),
      unknownVocab: mergedUnknown,
      errorReasons: {
        listening: {
          step1Done: !!s1.done,
          step2Done: !!s2.done,
          step3Passed: !!s3.passed,
          step3Best: s3Best,
          step4Passed: !!s4.passed,
          step4Best: s4Best
        }
      },
      takeaway: (s3Best > 0 || s4Best > 0) ? ('短文朗讀 ' + s3Best + '%｜全文朗讀 ' + s4Best + '%') : ''
    }).catch(function () {});
  }

  function hydrateRecord(missionId, rec) {
    if (!missionId || missionId.indexOf('G1-L') !== 0 || !rec) return;
    var prog = getUnitProg(missionId);
    var extra = rec.errorReasons && rec.errorReasons.listening;
    if (rec.reviewDone) {
      prog.step1.done = true;
      prog.step2.done = true;
    }
    if (extra) {
      if (extra.step1Done) prog.step1.done = true;
      if (extra.step2Done) prog.step2.done = true;
      if (extra.step3Passed) { prog.step3.passed = true; prog.step3.done = true; }
      if (extra.step3Best) prog.step3.bestRate = Math.max(prog.step3.bestRate || 0, Number(extra.step3Best) || 0);
      if (extra.step4Passed) { prog.step4.passed = true; prog.step4.done = true; }
      if (extra.step4Best) prog.step4.bestRate = Math.max(prog.step4.bestRate || 0, Number(extra.step4Best) || 0);
    }
    if (rec.clearDone) prog.completed = true;
    if (Array.isArray(rec.unknownVocab) && rec.unknownVocab.length) {
      prog.step1.wrongWords = rec.unknownVocab.slice();
    }
    saveUnitProg(missionId, prog, false);
  }

  function loadIndex() {
    if (INDEX_CACHE) return Promise.resolve(INDEX_CACHE);
    var url = baseUrl() + 'sail-listening/g1-listening-index.json?v=' + encodeURIComponent(dataVer());
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (json) {
      INDEX_CACHE = json;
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

  // === Shared Audio & Mic Manager ===
  var audioEl = null;
  var seqToken = 0;
  var seqTimers = [];
  var micState = {
    active: false,
    stream: null,
    ctx: null,
    analyser: null,
    rafId: null,
    levelCb: null,
    speakingCb: null,
    recorder: null,
    chunks: [],
    lastBlobUrl: null,
    recording: false
  };

  function ensureAudio() {
    if (!audioEl) {
      audioEl = new Audio();
      audioEl.preload = 'auto';
    }
    return audioEl;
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
        audioEl.pause();
        audioEl.currentTime = 0;
      } catch (e) {}
    }
    try {
      if (window.speechSynthesis) window.speechSynthesis.cancel();
    } catch (e) {}
  }

  function speakFallback(text, rate, onEnd) {
    try {
      if (!window.speechSynthesis || !text) {
        if (onEnd) onEnd();
        return;
      }
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      u.rate = rate || 1;
      u.onend = function () { if (onEnd) onEnd(); };
      u.onerror = function () { if (onEnd) onEnd(); };
      window.speechSynthesis.speak(u);
    } catch (e) {
      if (onEnd) onEnd();
    }
  }

  function playClip(relPath, opts) {
    opts = opts || {};
    stopAudio();
    var myToken = seqToken;
    var a = ensureAudio();
    var src = baseUrl() + relPath + '?v=' + encodeURIComponent(dataVer());
    var finished = false;
    function done() {
      if (finished || myToken !== seqToken) return;
      finished = true;
      if (opts.onEnd) opts.onEnd();
    }
    a.src = src;
    a.playbackRate = opts.rate || 1.0;
    a.onended = done;
    a.onerror = function () {
      if (myToken !== seqToken) return;
      if (opts.fallbackText) speakFallback(opts.fallbackText, opts.rate || 1.0, done);
      else done();
    };
    var p = a.play();
    if (p && typeof p.catch === 'function') {
      p.catch(function () {
        if (myToken !== seqToken) return;
        if (opts.fallbackText) speakFallback(opts.fallbackText, opts.rate || 1.0, done);
        else done();
      });
    }
  }

  function playSequence(items, opts) {
    opts = opts || {};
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
      var a = ensureAudio();
      var src = baseUrl() + item.audio + '?v=' + encodeURIComponent(dataVer());
      var advanced = false;
      function afterItem() {
        if (advanced || myToken !== seqToken) return;
        advanced = true;
        var pauseMs = typeof item.pauseAfter === 'number' ? item.pauseAfter : (opts.pauseMs || 380);
        if (opts.onItemPause) opts.onItemPause(curIdx, item, pauseMs);
        if (pauseMs > 0) {
          var t = window.setTimeout(next, pauseMs);
          seqTimers.push(t);
        } else {
          next();
        }
      }
      a.src = src;
      a.playbackRate = opts.rate || 1.0;
      a.onended = afterItem;
      a.onerror = function () {
        if (myToken !== seqToken) return;
        if (item.fallbackText) speakFallback(item.fallbackText, opts.rate || 1.0, afterItem);
        else afterItem();
      };
      var p = a.play();
      if (p && typeof p.catch === 'function') {
        p.catch(function () {
          if (myToken !== seqToken) return;
          if (item.fallbackText) speakFallback(item.fallbackText, opts.rate || 1.0, afterItem);
          else afterItem();
        });
      }
    }
    next();
  }

  function stopMic() {
    if (micState.rafId) {
      window.cancelAnimationFrame(micState.rafId);
      micState.rafId = null;
    }
    if (micState.recorder && micState.recording) {
      try { micState.recorder.stop(); } catch (e) {}
    }
    micState.recording = false;
    if (micState.stream) {
      try {
        micState.stream.getTracks().forEach(function (t) { t.stop(); });
      } catch (e) {}
      micState.stream = null;
    }
    if (micState.ctx) {
      try { micState.ctx.close(); } catch (e) {}
      micState.ctx = null;
    }
    micState.analyser = null;
    micState.active = false;
    micState.levelCb = null;
    micState.speakingCb = null;
    if (micState.lastBlobUrl) {
      try { URL.revokeObjectURL(micState.lastBlobUrl); } catch (e) {}
      micState.lastBlobUrl = null;
    }
  }

  function startMic(onLevel, onSpeakingTick) {
    if (micState.active) {
      micState.levelCb = onLevel;
      micState.speakingCb = onSpeakingTick;
      return Promise.resolve(true);
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return Promise.reject(new Error('此瀏覽器不支援麥克風錄音'));
    }
    return navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      micState.stream = stream;
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      var ctx = new AudioCtx();
      var src = ctx.createMediaStreamSource(stream);
      var analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      micState.ctx = ctx;
      micState.analyser = analyser;
      micState.active = true;
      micState.levelCb = onLevel;
      micState.speakingCb = onSpeakingTick;
      var buf = new Uint8Array(analyser.fftSize);
      var lastTs = performance.now();
      function loop(now) {
        if (!micState.active || !micState.analyser) return;
        micState.analyser.getByteTimeDomainData(buf);
        var sum = 0;
        for (var i = 0; i < buf.length; i++) {
          var v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        var rms = Math.sqrt(sum / buf.length);
        var pct = Math.min(100, Math.round(rms * 380));
        var dt = (now - lastTs) / 1000;
        lastTs = now;
        if (micState.levelCb) micState.levelCb(pct);
        if (pct >= 12 && dt > 0 && dt < 0.5 && micState.speakingCb) {
          micState.speakingCb(dt);
        }
        micState.rafId = window.requestAnimationFrame(loop);
      }
      micState.rafId = window.requestAnimationFrame(loop);
      return true;
    });
  }

  // === Free Browser Speech Recognition + Word Alignment Engine ($0) ===
  var SpeechRecCtor = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  var sttState = {
    rec: null,
    active: false,
    continuous: false,
    userStopped: false,
    restartTimer: null,
    finalParts: [],
    latestTranscript: '',
    onUpdate: null,
    onDone: null,
    onError: null
  };

  function stopSTT(invokeDone) {
    sttState.userStopped = true;
    if (sttState.restartTimer) {
      window.clearTimeout(sttState.restartTimer);
      sttState.restartTimer = null;
    }
    var rec = sttState.rec;
    sttState.rec = null;
    var wasActive = sttState.active;
    sttState.active = false;
    var doneCb = sttState.onDone;
    var finalTxt = sttState.latestTranscript || sttState.finalParts.join(' ').trim();
    sttState.onUpdate = null;
    sttState.onDone = null;
    sttState.onError = null;
    if (rec) {
      try {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.stop();
      } catch (e) {}
    }
    if (invokeDone && wasActive && doneCb) {
      doneCb(finalTxt);
    }
  }

  function startSTT(opts) {
    opts = opts || {};
    stopAudio();
    stopSTT(false);
    if (!SpeechRecCtor) {
      if (opts.onError) opts.onError('unsupported');
      return false;
    }
    sttState.active = true;
    sttState.continuous = !!opts.continuous;
    sttState.userStopped = false;
    sttState.finalParts = [];
    sttState.latestTranscript = '';
    sttState.onUpdate = opts.onUpdate || null;
    sttState.onDone = opts.onDone || null;
    sttState.onError = opts.onError || null;

    function launchSession() {
      if (!sttState.active || sttState.userStopped) return;
      var rec = new SpeechRecCtor();
      rec.lang = 'en-US';
      rec.interimResults = true;
      rec.continuous = sttState.continuous;
      rec.maxAlternatives = 3;
      sttState.rec = rec;
      var sessionFinal = '';

      rec.onresult = function (ev) {
        if (!sttState.active) return;
        var finals = '';
        var interim = '';
        for (var i = 0; i < ev.results.length; i++) {
          var res = ev.results[i];
          var txt = (res[0] && res[0].transcript) ? res[0].transcript : '';
          if (res.isFinal) finals += ' ' + txt;
          else interim += ' ' + txt;
        }
        sessionFinal = finals.trim();
        var combined = (sttState.finalParts.join(' ') + ' ' + sessionFinal + ' ' + interim).replace(/\s+/g, ' ').trim();
        sttState.latestTranscript = combined;
        if (sttState.onUpdate) sttState.onUpdate(combined, !!interim.trim());
      };

      rec.onerror = function (ev) {
        var code = (ev && ev.error) || 'unknown';
        if (code === 'no-speech' && sttState.continuous && !sttState.userStopped) {
          return;
        }
        if (code === 'aborted' && sttState.userStopped) return;
        var errCb = sttState.onError;
        stopSTT(false);
        if (errCb) errCb(code);
      };

      rec.onend = function () {
        if (sessionFinal) {
          sttState.finalParts.push(sessionFinal);
          sessionFinal = '';
        }
        if (sttState.active && sttState.continuous && !sttState.userStopped) {
          sttState.restartTimer = window.setTimeout(launchSession, 140);
          return;
        }
        if (sttState.active) {
          var finalTxt = (sttState.latestTranscript || sttState.finalParts.join(' ')).trim();
          var doneCb = sttState.onDone;
          sttState.active = false;
          sttState.rec = null;
          sttState.onUpdate = null;
          sttState.onDone = null;
          sttState.onError = null;
          if (doneCb) doneCb(finalTxt);
        }
      };

      try {
        rec.start();
      } catch (e) {
        var errCb = sttState.onError;
        stopSTT(false);
        if (errCb) errCb('start-failed');
      }
    }

    launchSession();
    return true;
  }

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

  var NUM_MAP = {
    '0': 'zero', '1': 'one', '2': 'two', '3': 'three', '4': 'four', '5': 'five',
    '6': 'six', '7': 'seven', '8': 'eight', '9': 'nine', '10': 'ten',
    '11': 'eleven', '12': 'twelve', '13': 'thirteen', '14': 'fourteen', '15': 'fifteen',
    '20': 'twenty', '30': 'thirty', '40': 'forty', '50': 'fifty', '100': 'one hundred',
    '400': 'four hundred', '108': 'one hundred eight'
  };

  var HOMOPHONE_GROUPS = [
    ['their', 'there', 'theyre'],
    ['to', 'too', 'two'],
    ['for', 'four'],
    ['our', 'hour'],
    ['where', 'wear'],
    ['hear', 'here'],
    ['no', 'know'],
    ['by', 'buy'],
    ['right', 'write'],
    ['soya', 'soy'],
    ['britons', 'britains', 'britain'],
    ['shakespeare', 'shakespeares'],
    ['cafe', 'cafes'],
    ['its', 'it'],
    ['a', 'uh'],
    ['an', 'and']
  ];
  var HOMOPHONE_ID = {};
  HOMOPHONE_GROUPS.forEach(function (grp, gi) {
    grp.forEach(function (w) { HOMOPHONE_ID[w] = gi + 1; });
  });

  var COMPOUND_MAP = {
    'soy bean': 'soybean', 'week day': 'weekday', 'week days': 'weekdays',
    'every day': 'everyday', 'some times': 'sometimes', 'text books': 'textbooks',
    'text book': 'textbook', 'pan cake': 'pancake', 'pan cakes': 'pancakes',
    'tea pot': 'teapot', 'break fast': 'breakfast', 'break fasts': 'breakfasts',
    'with out': 'without', 'how ever': 'however', 'when ever': 'whenever',
    'to day': 'today', 'some one': 'someone', 'every one': 'everyone',
    'any more': 'anymore', 'on to': 'onto', 'in to': 'into', 'in side': 'inside',
    'out side': 'outside', 'week end': 'weekend', 'week ends': 'weekends'
  };

  function normCleanWord(raw) {
    var s = String(raw || '').toLowerCase()
      .replace(/[’‘`]/g, "'")
      .replace(/[^a-z0-9']/g, '');
    if (s.endsWith("'s")) s = s.slice(0, -2);
    s = s.replace(/'/g, '');
    return s;
  }

  function normalizeSpokenWords(transcript) {
    var txt = String(transcript || '').toLowerCase()
      .replace(/[’‘`]/g, "'")
      .replace(/[—–-]/g, ' ');
    Object.keys(CONTRACTIONS).forEach(function (k) {
      txt = txt.replace(new RegExp('\\b' + k.replace("'", "'") + '\\b', 'g'), CONTRACTIONS[k]);
    });
    var rawArr = txt.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
    var expanded = [];
    rawArr.forEach(function (w) {
      if (NUM_MAP[w]) {
        NUM_MAP[w].split(' ').forEach(function (nw) { expanded.push(nw); });
      } else {
        expanded.push(normCleanWord(w));
      }
    });
    // Merge common split compounds (e.g., "soy bean" -> "soybean")
    var out = [];
    for (var i = 0; i < expanded.length; i++) {
      if (i + 1 < expanded.length) {
        var pair = expanded[i] + ' ' + expanded[i + 1];
        if (COMPOUND_MAP[pair]) {
          out.push(COMPOUND_MAP[pair]);
          i++;
          continue;
        }
      }
      if (expanded[i]) out.push(expanded[i]);
    }
    return out;
  }

  function tokenizeExpectedSentences(sentences) {
    var tokens = [];
    (sentences || []).forEach(function (sent, sIdx) {
      // Split on whitespace or em-dash while keeping readable display words
      var rawParts = String(sent.text || '').replace(/—/g, ' — ').split(/\s+/).filter(Boolean);
      rawParts.forEach(function (part) {
        if (part === '—' || /^[^A-Za-z0-9]+$/.test(part)) {
          tokens.push({ display: part, isPunct: true, sentIdx: sIdx, sentId: sent.id });
          return;
        }
        // Handle hyphenated words like brand-new by splitting into individual matchable words
        if (part.indexOf('-') !== -1 && /[A-Za-z]-[A-Za-z]/.test(part)) {
          var subs = part.split('-');
          subs.forEach(function (sub, subI) {
            var disp = subI < subs.length - 1 ? (sub + '-') : sub;
            var low = sub.toLowerCase().replace(/[’‘`]/g, "'");
            var norm = normCleanWord(low);
            tokens.push({
              display: disp,
              isPunct: !norm,
              norm: norm,
              sentIdx: sIdx,
              sentId: sent.id,
              noSpaceAfter: subI < subs.length - 1
            });
          });
          return;
        }
        var lowKey = part.toLowerCase().replace(/[’‘`]/g, "'").replace(/^[^a-z0-9]+|[^a-z0-9']+$/g, '');
        if (CONTRACTIONS[lowKey]) {
          tokens.push({
            display: part,
            isPunct: false,
            norm: normCleanWord(lowKey),
            altSeq: CONTRACTIONS[lowKey].split(' '),
            sentIdx: sIdx,
            sentId: sent.id
          });
          return;
        }
        var norm = normCleanWord(part);
        tokens.push({
          display: part,
          isPunct: !norm,
          norm: norm,
          sentIdx: sIdx,
          sentId: sent.id
        });
      });
    });
    return tokens;
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    if (Math.abs(a.length - b.length) > 2) return 3;
    var prev = [];
    for (var j = 0; j <= b.length; j++) prev[j] = j;
    for (var i = 1; i <= a.length; i++) {
      var cur = [i];
      for (var k = 1; k <= b.length; k++) {
        var cost = a[i - 1] === b[k - 1] ? 0 : 1;
        cur[k] = Math.min(cur[k - 1] + 1, prev[k] + 1, prev[k - 1] + cost);
      }
      prev = cur;
    }
    return prev[b.length];
  }

  function wordsMatch(expNorm, spkNorm) {
    if (!expNorm || !spkNorm) return false;
    if (expNorm === spkNorm) return true;
    if (HOMOPHONE_ID[expNorm] && HOMOPHONE_ID[expNorm] === HOMOPHONE_ID[spkNorm]) return true;
    // Allow minor possessive/plural or 1-char STT slip on longer words
    if (expNorm.length >= 4 && (expNorm + 's' === spkNorm || spkNorm + 's' === expNorm)) return true;
    if (expNorm.length >= 6 && spkNorm.length >= 6 && levenshtein(expNorm, spkNorm) <= 1) return true;
    return false;
  }

  function evaluateReadAloud(sentences, spokenTranscript) {
    var allTokens = tokenizeExpectedSentences(sentences);
    var wordIndices = [];
    allTokens.forEach(function (tk, i) {
      if (!tk.isPunct) wordIndices.push(i);
    });
    var expWords = wordIndices.map(function (i) { return allTokens[i]; });
    var spkWords = normalizeSpokenWords(spokenTranscript);

    var n = expWords.length;
    var m = spkWords.length;

    // Order-preserving LCS DP
    var dp = new Array(n + 1);
    for (var i = 0; i <= n; i++) dp[i] = new Uint16Array(m + 1);

    for (var r = 1; r <= n; r++) {
      var ew = expWords[r - 1].norm;
      var alt = expWords[r - 1].altSeq;
      for (var c = 1; c <= m; c++) {
        var sw = spkWords[c - 1];
        var matched = wordsMatch(ew, sw);
        if (!matched && alt && alt.length === 2 && c >= 2 && wordsMatch(alt[0], spkWords[c - 2]) && wordsMatch(alt[1], sw)) {
          matched = true;
        }
        if (matched) {
          dp[r][c] = dp[r - 1][c - 1] + 1;
        } else {
          dp[r][c] = dp[r - 1][c] >= dp[r][c - 1] ? dp[r - 1][c] : dp[r][c - 1];
        }
      }
    }

    // Backtrack matches
    var matchSpkPos = new Array(n).fill(-1);
    var ri = n;
    var ci = m;
    while (ri > 0 && ci > 0) {
      var ew2 = expWords[ri - 1].norm;
      var alt2 = expWords[ri - 1].altSeq;
      var sw2 = spkWords[ci - 1];
      var m2 = wordsMatch(ew2, sw2);
      if (!m2 && alt2 && alt2.length === 2 && ci >= 2 && wordsMatch(alt2[0], spkWords[ci - 2]) && wordsMatch(alt2[1], sw2)) {
        m2 = true;
      }
      if (m2 && dp[ri][ci] === dp[ri - 1][ci - 1] + 1) {
        matchSpkPos[ri - 1] = ci - 1;
        ri--;
        ci--;
      } else if (dp[ri - 1][ci] >= dp[ri][ci - 1]) {
        ri--;
      } else {
        ci--;
      }
    }

    var hitCount = 0;
    var missedUnique = [];
    for (var k = 0; k < n; k++) {
      var tk = expWords[k];
      if (matchSpkPos[k] !== -1) {
        tk.status = 'hit';
        hitCount++;
      } else {
        tk.status = 'miss';
        // Find nearby unmatched spoken word as possible "heard as" hint
        var prevSpk = -1;
        for (var p = k - 1; p >= 0; p--) { if (matchSpkPos[p] !== -1) { prevSpk = matchSpkPos[p]; break; } }
        var nextSpk = m;
        for (var q = k + 1; q < n; q++) { if (matchSpkPos[q] !== -1) { nextSpk = matchSpkPos[q]; break; } }
        var cand = [];
        for (var s = prevSpk + 1; s < nextSpk && cand.length < 2; s++) {
          cand.push(spkWords[s]);
        }
        tk.heard = cand.join(' ');
        var cleanDisplay = tk.display.replace(/^[^A-Za-z]+|[^A-Za-z'-]+$/g, '');
        if (cleanDisplay && missedUnique.indexOf(cleanDisplay) === -1) {
          missedUnique.push(cleanDisplay);
        }
      }
    }

    var ratePct = n > 0 ? Math.round((hitCount / n) * 100) : 0;
    return {
      tokens: allTokens,
      hitCount: hitCount,
      totalWords: n,
      ratePct: ratePct,
      missedWords: missedUnique,
      spokenCount: m
    };
  }

  // === 16kHz PCM WAV Recorder & Azure Prosody/Stress Client ===
  var AZURE_QUOTA_KEY = 'kmz-g1-azure-quota-v1';
  var AZURE_DAILY_LIMIT = 4; // per student per day on shared F0 free tier
  var AZURE_MAX_SEC = 55; // hard safety cap (< 60s Azure REST API limit)
  var azureStatusCache = null;

  var wavRecState = {
    active: false,
    stream: null,
    ctx: null,
    processor: null,
    source: null,
    chunks: [],
    sampleRate: 48000,
    startedAt: 0,
    timerId: null,
    onTick: null,
    onComplete: null,
    lastBlobUrl: null
  };

  function todayIsoLocal() {
    var d = new Date();
    var m = d.getMonth() + 1;
    var day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
  }

  function azureQuotaStorageKey() {
    var b = bridge();
    return (b && b.g1ScopedStorageKey) ? b.g1ScopedStorageKey(AZURE_QUOTA_KEY) : AZURE_QUOTA_KEY;
  }

  function getAzureDailyUsed() {
    try {
      var raw = localStorage.getItem(azureQuotaStorageKey());
      var parsed = raw ? JSON.parse(raw) : null;
      if (parsed && parsed.date === todayIsoLocal()) return Number(parsed.used) || 0;
    } catch (e) {}
    return 0;
  }

  function incAzureDailyUsed() {
    var used = getAzureDailyUsed() + 1;
    try {
      localStorage.setItem(azureQuotaStorageKey(), JSON.stringify({ date: todayIsoLocal(), used: used }));
    } catch (e) {}
    return used;
  }

  function checkAzureBackendStatus() {
    if (azureStatusCache) return Promise.resolve(azureStatusCache);
    return fetch('/api/pron-assess', { method: 'GET', cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      azureStatusCache = j && j.ok ? j : { ok: false, classConfigured: false, sonConfigured: false };
      return azureStatusCache;
    }).catch(function () {
      azureStatusCache = { ok: false, classConfigured: false, sonConfigured: false };
      return azureStatusCache;
    });
  }

  function encodeWav16k(floatChunks, inSampleRate) {
    var totalLen = 0;
    floatChunks.forEach(function (c) { totalLen += c.length; });
    var merged = new Float32Array(totalLen);
    var offset = 0;
    floatChunks.forEach(function (c) {
      merged.set(c, offset);
      offset += c.length;
    });

    var targetRate = 16000;
    var samples;
    if (inSampleRate === targetRate) {
      samples = merged;
    } else {
      var ratio = inSampleRate / targetRate;
      var newLen = Math.max(1, Math.round(merged.length / ratio));
      samples = new Float32Array(newLen);
      for (var i = 0; i < newLen; i++) {
        var pos = i * ratio;
        var idx = Math.floor(pos);
        var frac = pos - idx;
        var s0 = merged[idx] || 0;
        var s1 = merged[Math.min(idx + 1, merged.length - 1)] || 0;
        samples[i] = s0 + (s1 - s0) * frac;
      }
    }

    var buf = new ArrayBuffer(44 + samples.length * 2);
    var view = new DataView(buf);
    function writeStr(off, s) {
      for (var j = 0; j < s.length; j++) view.setUint8(off + j, s.charCodeAt(j));
    }
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true); // PCM
    view.setUint16(20, 1, true);  // linear PCM
    view.setUint16(22, 1, true);  // mono
    view.setUint32(24, targetRate, true);
    view.setUint32(28, targetRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, samples.length * 2, true);

    var pOff = 44;
    for (var k = 0; k < samples.length; k++) {
      var v = Math.max(-1, Math.min(1, samples[k]));
      view.setInt16(pOff, v < 0 ? v * 0x8000 : v * 0x7FFF, true);
      pOff += 2;
    }
    return new Blob([buf], { type: 'audio/wav' });
  }

  function stopWavRec(deliverBlob) {
    if (wavRecState.timerId) {
      window.clearInterval(wavRecState.timerId);
      wavRecState.timerId = null;
    }
    var wasActive = wavRecState.active;
    wavRecState.active = false;
    var chunks = wavRecState.chunks.slice();
    var sr = wavRecState.sampleRate || 48000;
    var cb = wavRecState.onComplete;
    wavRecState.chunks = [];
    wavRecState.onTick = null;
    wavRecState.onComplete = null;

    if (wavRecState.processor) {
      try { wavRecState.processor.disconnect(); } catch (e) {}
      wavRecState.processor.onaudioprocess = null;
      wavRecState.processor = null;
    }
    if (wavRecState.source) {
      try { wavRecState.source.disconnect(); } catch (e) {}
      wavRecState.source = null;
    }
    if (wavRecState.ctx) {
      try { wavRecState.ctx.close(); } catch (e) {}
      wavRecState.ctx = null;
    }
    if (wavRecState.stream) {
      try { wavRecState.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
      wavRecState.stream = null;
    }
    if (deliverBlob && wasActive && cb) {
      var wavBlob = encodeWav16k(chunks, sr);
      if (wavRecState.lastBlobUrl) {
        try { URL.revokeObjectURL(wavRecState.lastBlobUrl); } catch (e) {}
      }
      wavRecState.lastBlobUrl = URL.createObjectURL(wavBlob);
      cb(wavBlob, wavRecState.lastBlobUrl);
    }
  }

  function startWavRec(opts) {
    opts = opts || {};
    stopAudio();
    stopSTT(false);
    stopWavRec(false);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return Promise.reject(new Error('此瀏覽器不支援麥克風錄音'));
    }
    return navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      var ctx = new AudioCtx();
      var src = ctx.createMediaStreamSource(stream);
      var proc = ctx.createScriptProcessor(4096, 1, 1);
      wavRecState.stream = stream;
      wavRecState.ctx = ctx;
      wavRecState.source = src;
      wavRecState.processor = proc;
      wavRecState.chunks = [];
      wavRecState.sampleRate = ctx.sampleRate || 48000;
      wavRecState.active = true;
      wavRecState.startedAt = Date.now();
      wavRecState.onTick = opts.onTick || null;
      wavRecState.onComplete = opts.onComplete || null;

      proc.onaudioprocess = function (ev) {
        if (!wavRecState.active) return;
        var input = ev.inputBuffer.getChannelData(0);
        wavRecState.chunks.push(new Float32Array(input));
      };
      src.connect(proc);
      proc.connect(ctx.destination);

      wavRecState.timerId = window.setInterval(function () {
        if (!wavRecState.active) return;
        var sec = Math.floor((Date.now() - wavRecState.startedAt) / 1000);
        if (wavRecState.onTick) wavRecState.onTick(sec);
        if (sec >= AZURE_MAX_SEC) {
          stopWavRec(true);
        }
      }, 250);
      return true;
    });
  }

  function toBase64Utf8Browser(str) {
    var bytes = new TextEncoder().encode(str);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function sendAzureAssessment(wavBlob, referenceText, profile) {
    var url = '/api/pron-assess?profile=' + encodeURIComponent(profile || 'class');
    return fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'audio/wav',
        'X-Reference-Text-B64': toBase64Utf8Browser(referenceText)
      },
      body: wavBlob
    }).then(function (r) {
      return r.json();
    });
  }

  function cleanupAll() {
    stopAudio();
    stopSTT(false);
    stopWavRec(false);
    stopMic();
  }

  // === Render Listening Folder List (Inside 高一起航 -> 聽力練習) ===
  function renderUnitList(container, opts) {
    opts = opts || {};
    container.replaceChildren();
    var loading = el('p', 'kmzSGNotice', '正在載入高一聽力練習清單…');
    container.appendChild(loading);

    loadIndex().then(function (idx) {
      container.replaceChildren();

      var intro = el('div', 'kmzLIntroBox');
      var introTitle = el('div', 'kmzLIntroTitle', '🎧 高一聽力特訓｜4 步驟耳腦直連');
      var introSub = el('p', 'kmzLIntroSub', idx.subtitle || '專治「看得懂字卻聽不懂」：先聽音秒認字，再做連音挖空精聽、無字選項實戰與遮字覆誦。');
      intro.append(introTitle, introSub);
      container.appendChild(intro);

      var grid = el('div', 'unitTabs unitIndex kmzG1FolderGrid');
      (idx.units || []).forEach(function (unit) {
        var prog = getUnitProg(unit.id);
        var itemCls = 'kmzG1FolderItem kmzLUnitItem' + (unit.ready ? ' isReady' : ' isPending');
        var btn = el('button', itemCls);
        btn.type = 'button';

        var left = el('div', 'kmzLUnitMain');
        left.appendChild(el('span', 'kmzG1FolderLabel', unit.label));
        var meta = el('span', 'kmzLUnitMeta', unit.relatedReading + ' · 約 ' + (unit.estimatedMin || 12) + ' 分鐘');
        left.appendChild(meta);
        btn.appendChild(left);

        var right = el('div', 'kmzLUnitRight');
        if (prog.completed) {
          right.appendChild(el('span', 'kmzG1FolderPassTag', '✓ 已完成'));
        } else if (prog.step4 && prog.step4.bestRate > 0) {
          right.appendChild(el('span', 'kmzG1FolderPassTag isVocabOnly', '全文 ' + prog.step4.bestRate + '%'));
        } else if (prog.step3 && prog.step3.bestRate > 0) {
          right.appendChild(el('span', 'kmzG1FolderPassTag isVocabOnly', '短文 ' + prog.step3.bestRate + '%'));
        } else if (prog.step1.done || prog.step2.done) {
          right.appendChild(el('span', 'kmzG1FolderPassTag isVocabOnly', '進行中'));
        } else {
          right.appendChild(el('span', 'kmzLStartChip', '開始練習 →'));
        }
        btn.appendChild(right);

        if (unit.ready) {
          btn.addEventListener('click', function () {
            openListeningUnit(unit.id, 'push');
          });
        } else {
          btn.disabled = true;
        }
        grid.appendChild(btn);
      });
      container.appendChild(grid);

      var tipNote = el('p', 'kmzLBottomNote', '💡 建議戴耳機練習！目前先開放 2 回試跑，確認手感後會陸續補齊高一全系列聽力特訓包。');
      container.appendChild(tipNote);
    }).catch(function () {
      container.replaceChildren();
      container.appendChild(el('p', 'emptyFolderNote', '聽力清單載入失敗，請重新整理頁面。'));
    });
  }

  // === Main 4-Step Listening Practice Window ===
  function openListeningUnit(unitId, routeMode) {
    var b = bridge();
    if (!b || !b.openG1CleanWindow) return;
    cleanupAll();

    b.saveG1Route({ grade: 'g1', view: 'listening-unit', id: unitId }, routeMode || 'push');
    b.openG1CleanWindow('高一起航｜聽力練習', function (view) {
      var backBtn = el('button', 'kmzG1NavBtn', '← 回聽力清單');
      backBtn.type = 'button';
      backBtn.addEventListener('click', function () {
        cleanupAll();
        b.openG1CleanFolders('push', 'g1', 'listening');
      });
      view.bar.insertBefore(backBtn, view.bar.firstChild);

      view.body.replaceChildren();
      view.body.appendChild(el('p', 'kmzSGNotice', '正在載入聽力單元與音檔…'));

      loadUnit(unitId).then(function (unit) {
        if (view.heading) view.heading.textContent = unit.label;
        var prog = getUnitProg(unit.id);
        var activeStep = 1;
        if (prog.step1.done && !prog.step2.done) activeStep = 2;
        else if (prog.step1.done && prog.step2.done && !prog.step3.passed) activeStep = 3;
        else if (prog.step3.passed && !prog.completed) activeStep = 4;

        var rate = 1.0;
        var isTeacher = !!(b.isTeacherPreview && b.isTeacherPreview());

        // Step-local UI state
        var s1Idx = 0;
        var s1Picked = null;
        var s1Played = false;
        var s2Idx = 0;
        var s2TypingMode = false;
        var s2Selected = [];
        var s2SlotState = []; // '' | 'hit' | 'miss'
        var s2Status = 'idle'; // 'idle' | 'retry' | 'solved' | 'revealed'
        var s2Attempts = 0;

        // Read-aloud state for Step 3 (short 6-sent) & Step 4 (full 15-sent)
        var readUI = {
          3: { subMode: 'sentence', showZh: true, activeSentId: '', playingAll: false, sentResults: {}, fullEval: null, fullTranscript: '', isListeningSent: '', isListeningFull: false, statusMsg: '', errMsg: '', inspectMsg: '', azureParaIdx: 0, azureRec: false, azureSec: 0, azureBusy: false, azureRes: null, azureErr: '', azureAudioUrl: '', azureInspect: '' },
          4: { subMode: 'sentence', showZh: true, activeSentId: '', playingAll: false, sentResults: {}, fullEval: null, fullTranscript: '', isListeningSent: '', isListeningFull: false, statusMsg: '', errMsg: '', inspectMsg: '', azureParaIdx: 0, azureRec: false, azureSec: 0, azureBusy: false, azureRes: null, azureErr: '', azureAudioUrl: '', azureInspect: '' }
        };
        var azureBackend = { checked: false, classConfigured: false };
        checkAzureBackendStatus().then(function (st) {
          azureBackend = { checked: true, classConfigured: !!(st && st.classConfigured) };
          if (activeStep === 3 || activeStep === 4) renderAll();
        });

        function resetS2For(idx) {
          s2Idx = idx;
          s2Status = 'idle';
          s2Attempts = 0;
          var item = unit.step2_dictation[idx];
          var blankCount = 0;
          (item.tokens || []).forEach(function (tk) { if (typeof tk === 'object' && tk.blank) blankCount++; });
          s2Selected = new Array(blankCount).fill('');
          s2SlotState = new Array(blankCount).fill('');
        }
        resetS2For(0);

        function renderAll() {
          view.body.replaceChildren();
          var shell = el('div', 'kmzLShell');

          // Top 4-step bar + speed selector
          var topRow = el('div', 'kmzLTopRow');
          var stepBar = el('div', 'kmzLStepBar');
          var stepsMeta = [
            { n: 1, title: '1. 聽音秒認', done: !!prog.step1.done },
            { n: 2, title: '2. 挖空精聽', done: !!prog.step2.done },
            { n: 3, title: '3. 短文跟唸', done: !!prog.step3.passed },
            { n: 4, title: '4. 全文朗讀', done: !!prog.step4.passed || !!prog.completed }
          ];
          stepsMeta.forEach(function (sm) {
            var sb = el('button', 'kmzLStepBtn' + (activeStep === sm.n ? ' isActive' : '') + (sm.done ? ' isDone' : ''), (sm.done ? '✓ ' : '') + sm.title);
            sb.type = 'button';
            sb.addEventListener('click', function () {
              stopAudio();
              stopSTT(false);
              stopWavRec(false);
              readUI[3].azureRec = false;
              readUI[4].azureRec = false;
              readUI[3].playingAll = false;
              readUI[3].isListeningSent = '';
              readUI[3].isListeningFull = false;
              readUI[4].playingAll = false;
              readUI[4].isListeningSent = '';
              readUI[4].isListeningFull = false;
              activeStep = sm.n;
              renderAll();
            });
            stepBar.appendChild(sb);
          });
          topRow.appendChild(stepBar);

          var speedGroup = el('div', 'kmzLSpeedGroup');
          speedGroup.appendChild(el('span', 'kmzLSpeedLabel', '語速'));
          [0.85, 1.0, 1.1].forEach(function (r) {
            var spBtn = el('button', 'kmzLSpeedBtn' + (rate === r ? ' isActive' : ''), r === 1.0 ? '1.0x 原速' : (r + 'x'));
            spBtn.type = 'button';
            spBtn.addEventListener('click', function () {
              rate = r;
              if (audioEl) audioEl.playbackRate = rate;
              renderAll();
            });
            speedGroup.appendChild(spBtn);
          });
          topRow.appendChild(speedGroup);
          shell.appendChild(topRow);

          var content = el('div', 'kmzLCard');
          if (activeStep === 1) renderStep1(content);
          else if (activeStep === 2) renderStep2(content);
          else if (activeStep === 3) renderStep3(content);
          else renderStep4(content);

          shell.appendChild(content);
          view.body.appendChild(shell);
        }

        // === STEP 1: Ear Vocab ===
        function renderStep1(box) {
          var items = unit.step1_earVocab || [];
          var header = el('div', 'kmzLCardHead');
          header.appendChild(el('h3', 'kmzLCardTitle', '⚡ 第 1 關｜聽音秒認字（純耳朵、先不看英文拼字）'));
          header.appendChild(el('span', 'kmzLBadge', '第 ' + Math.min(s1Idx + 1, items.length) + ' / ' + items.length + ' 題'));
          box.appendChild(header);

          if (s1Idx >= items.length) {
            var hit = prog.step1.correct || 0;
            var acc = Math.round((hit / items.length) * 100);
            var doneBox = el('div', 'kmzLSummaryBox');
            doneBox.appendChild(el('h4', '', '🎉 第 1 關完成！聽音秒認正確率 ' + acc + '%（' + hit + ' / ' + items.length + ' 題）'));
            if (prog.step1.wrongWords && prog.step1.wrongWords.length) {
              doneBox.appendChild(el('p', 'kmzLWrongLine', '⚠️ 剛才聽錯、需要多聽兩遍的字：' + prog.step1.wrongWords.join('、')));
            } else {
              doneBox.appendChild(el('p', 'kmzLGoodLine', '✨ 太棒了！本回核心字用耳朵全部聽出來了！'));
            }
            var actRow = el('div', 'kmzLBtnRow');
            var retryBtn = el('button', 'kmzG1NavBtn', '再練一次第 1 關');
            retryBtn.type = 'button';
            retryBtn.addEventListener('click', function () {
              s1Idx = 0;
              s1Picked = null;
              s1Played = false;
              prog.step1.answers = {};
              renderAll();
            });
            var nextBtn = el('button', 'kmzG1EnterReadBtn', '進入第 2 關：挖空精聽 →');
            nextBtn.type = 'button';
            nextBtn.addEventListener('click', function () {
              stopAudio();
              activeStep = 2;
              renderAll();
            });
            actRow.append(retryBtn, nextBtn);
            doneBox.appendChild(actRow);
            box.appendChild(doneBox);
            return;
          }

          var cur = items[s1Idx];
          var mustPlayFirst = !isTeacher && !s1Played && !s1Picked;
          var audioBar = el('div', 'kmzLAudioHero');
          var playBtn = el('button', 'kmzLPlayBigBtn', '🔊 播放例句音檔');
          playBtn.type = 'button';
          playBtn.addEventListener('click', function () {
            var wasLocked = !s1Played;
            s1Played = true;
            if (wasLocked && !isTeacher) {
              box.querySelectorAll('.kmzLOptBtn').forEach(function (btnEl) {
                btnEl.disabled = false;
                btnEl.classList.remove('isLockedOpt');
              });
              var hintNode = box.querySelector('.kmzLHideHint');
              if (hintNode && !s1Picked) hintNode.textContent = '🎧 專心聽聲音，聽出答案直接點選（可重播）';
            }
            playBtn.classList.add('isPlaying');
            playClip(cur.audio, {
              rate: rate,
              fallbackText: cur.sentence,
              onEnd: function () { playBtn.classList.remove('isPlaying'); }
            });
          });
          audioBar.appendChild(playBtn);
          var hideText = s1Picked
            ? ('核心字：' + cur.word + ' (' + cur.pos + ')')
            : (mustPlayFirst ? '👆 請先點左側「播放例句音檔」，聽完才能選答案！' : '🎧 專心聽聲音，聽出答案直接點選（可重播）');
          audioBar.appendChild(el('span', 'kmzLHideHint', hideText));
          box.appendChild(audioBar);

          box.appendChild(el('p', 'kmzLPrompt', cur.prompt));

          var optGrid = el('div', 'kmzLOptGrid');
          cur.options.forEach(function (opt) {
            var cls = 'kmzLOptBtn' + (mustPlayFirst ? ' isLockedOpt' : '');
            if (s1Picked) {
              if (opt.key === cur.answer) cls += ' isHit';
              else if (opt.key === s1Picked) cls += ' isMiss';
            }
            var ob = el('button', cls);
            ob.type = 'button';
            ob.disabled = !!s1Picked || mustPlayFirst;
            ob.appendChild(el('span', 'kmzLOptKey', opt.key));
            ob.appendChild(el('span', 'kmzLOptTxt', opt.text));
            ob.addEventListener('click', function () {
              s1Picked = opt.key;
              prog.step1.answers[cur.id] = opt.key;
              var c = 0;
              var wrongs = [];
              items.forEach(function (it) {
                var a = prog.step1.answers[it.id];
                if (a === it.answer) c++;
                else if (a) wrongs.push(it.word);
              });
              prog.step1.correct = c;
              prog.step1.total = items.length;
              prog.step1.wrongWords = wrongs;
              if (Object.keys(prog.step1.answers).length >= items.length) {
                prog.step1.done = true;
                saveUnitProg(unit.id, prog, true);
              } else {
                saveUnitProg(unit.id, prog, false);
              }
              renderAll();
            });
            optGrid.appendChild(ob);
          });
          box.appendChild(optGrid);

          if (s1Picked) {
            var ok = s1Picked === cur.answer;
            var fb = el('div', 'kmzLFeedback ' + (ok ? 'isHit' : 'isMiss'));
            fb.appendChild(el('div', 'kmzLFeedbackTitle', ok ? '✅ 答對了！' : ('❌ 正確答案是 (' + cur.answer + ') ' + cur.zh)));
            fb.appendChild(el('p', 'kmzLRevealWord', cur.word + ' (' + cur.pos + ') — ' + cur.zh));
            fb.appendChild(el('p', 'kmzLRevealEn', cur.sentence));
            fb.appendChild(el('p', 'kmzLRevealZh', cur.sentenceZh));
            if (cur.phraseNote) fb.appendChild(el('p', 'kmzLPhraseNote', '🧩 片語解析：' + cur.phraseNote));
            if (cur.tip) fb.appendChild(el('p', 'kmzLTip', '💡 聽力提醒：' + cur.tip));

            var fbRow = el('div', 'kmzLBtnRow');
            var replayBtn = el('button', 'kmzG1NavBtn', '🔊 對照原句再聽一次');
            replayBtn.type = 'button';
            replayBtn.addEventListener('click', function () {
              playClip(cur.audio, { rate: rate, fallbackText: cur.sentence });
            });
            var nextQ = el('button', 'kmzG1EnterReadBtn', s1Idx + 1 < items.length ? '下一題 →' : '看第 1 關結果 →');
            nextQ.type = 'button';
            nextQ.addEventListener('click', function () {
              stopAudio();
              s1Idx++;
              s1Picked = null;
              s1Played = false;
              renderAll();
            });
            fbRow.append(replayBtn, nextQ);
            fb.appendChild(fbRow);
            box.appendChild(fb);
          }
        }

        // === STEP 2: Cloze Dictation ===
        function renderStep2(box) {
          var items = unit.step2_dictation || [];
          var header = el('div', 'kmzLCardHead');
          header.appendChild(el('h3', 'kmzLCardTitle', '🔍 第 2 關｜關鍵字與連音挖空精聽'));
          var headRight = el('div', 'kmzLHeadRight');
          var modeToggle = el('button', 'kmzLSpeedBtn' + (s2TypingMode ? ' isActive' : ''), s2TypingMode ? '⌨️ 打字模式（點此切回點選）' : '👆 點選字塊（點此切換打字）');
          modeToggle.type = 'button';
          modeToggle.addEventListener('click', function () {
            s2TypingMode = !s2TypingMode;
            renderAll();
          });
          headRight.append(modeToggle, el('span', 'kmzLBadge', '第 ' + Math.min(s2Idx + 1, items.length) + ' / ' + items.length + ' 句'));
          header.appendChild(headRight);
          box.appendChild(header);

          if (s2Idx >= items.length) {
            var hit = prog.step2.correct || 0;
            var acc = Math.round((hit / items.length) * 100);
            var doneBox = el('div', 'kmzLSummaryBox');
            doneBox.appendChild(el('h4', '', '🎉 第 2 關完成！精聽全對 ' + hit + ' / ' + items.length + ' 句（' + acc + '%）'));
            doneBox.appendChild(el('p', 'kmzLGoodLine', '你已經把本回最容易聽漏的連音、否定詞跟數字細節都抓過一輪了！'));
            var row = el('div', 'kmzLBtnRow');
            var retry = el('button', 'kmzG1NavBtn', '重練第 2 關');
            retry.type = 'button';
            retry.addEventListener('click', function () {
              resetS2For(0);
              renderAll();
            });
            var go3 = el('button', 'kmzG1EnterReadBtn', '進入第 3 關：6 句短文跟唸判讀 →');
            go3.type = 'button';
            go3.addEventListener('click', function () {
              stopAudio();
              activeStep = 3;
              renderAll();
            });
            row.append(retry, go3);
            doneBox.appendChild(row);
            box.appendChild(doneBox);
            return;
          }

          var cur = items[s2Idx];
          var blanks = [];
          (cur.tokens || []).forEach(function (tk) {
            if (typeof tk === 'object' && tk.blank) blanks.push(tk.blank);
          });
          var isDoneStep = s2Status === 'solved' || s2Status === 'revealed';

          var audioBar = el('div', 'kmzLAudioHero');
          var playBtn = el('button', 'kmzLPlayBigBtn', '🔊 播放本句');
          playBtn.type = 'button';
          playBtn.addEventListener('click', function () {
            playBtn.classList.add('isPlaying');
            playClip(cur.audio, {
              rate: rate,
              fallbackText: cur.text,
              onEnd: function () { playBtn.classList.remove('isPlaying'); }
            });
          });
          var slowBtn = el('button', 'kmzG1NavBtn', '🐢 慢速 0.85x');
          slowBtn.type = 'button';
          slowBtn.addEventListener('click', function () {
            playClip(cur.audio, { rate: 0.85, fallbackText: cur.text });
          });
          audioBar.append(playBtn, slowBtn);
          box.appendChild(audioBar);

          // Sentence with interactive drop-target blanks
          var sentWrap = el('div', 'kmzLDictSent');
          var slotNodes = [];
          var bIdx = 0;
          (cur.tokens || []).forEach(function (tk) {
            if (typeof tk === 'string') {
              sentWrap.appendChild(document.createTextNode(tk));
              return;
            }
            var slotIndex = bIdx++;
            var val = s2Selected[slotIndex] || '';
            var stFlag = s2SlotState[slotIndex] || '';
            if (s2TypingMode) {
              var inp = el('input', 'kmzLDictInput');
              inp.type = 'text';
              inp.value = val;
              inp.placeholder = '空格 ' + (slotIndex + 1);
              inp.autocomplete = 'off';
              inp.spellcheck = false;
              inp.disabled = isDoneStep;
              if (stFlag === 'hit') inp.classList.add('isHit');
              else if (stFlag === 'miss') inp.classList.add('isMiss');
              inp.addEventListener('input', function () {
                s2Selected[slotIndex] = inp.value;
                if (s2SlotState[slotIndex]) {
                  s2SlotState[slotIndex] = '';
                  inp.classList.remove('isHit', 'isMiss');
                }
              });
              sentWrap.appendChild(inp);
            } else {
              var slotBtn = el('button', 'kmzLDictSlot' + (val ? ' isFilled' : ''), val || ('拖到空格 ' + (slotIndex + 1)));
              slotBtn.type = 'button';
              slotBtn.dataset.slotIndex = String(slotIndex);
              if (stFlag === 'hit') slotBtn.classList.add('isHit');
              else if (stFlag === 'miss') slotBtn.classList.add('isMiss');
              if (isDoneStep) {
                slotBtn.disabled = true;
              } else {
                slotBtn.title = val ? '點一下可清空，或直接拖新字蓋掉' : '將下方字塊拖曳到此格';
                slotBtn.addEventListener('click', function () {
                  if (s2Selected[slotIndex]) {
                    s2Selected[slotIndex] = '';
                    s2SlotState[slotIndex] = '';
                    renderAll();
                  }
                });
              }
              slotNodes.push({ idx: slotIndex, el: slotBtn });
              sentWrap.appendChild(slotBtn);
            }
          });
          box.appendChild(sentWrap);

          function setSlotWord(targetIdx, word) {
            if (targetIdx < 0 || targetIdx >= blanks.length || isDoneStep) return;
            s2Selected[targetIdx] = word;
            s2SlotState[targetIdx] = '';
            renderAll();
          }

          if (!s2TypingMode && !isDoneStep) {
            var bankWrap = el('div', 'kmzLChoiceBank');
            bankWrap.appendChild(el('span', 'kmzLBankLabel', '✋ 把字塊「拖曳」進上方空格（重複拖新字可直接蓋掉；輕點字塊也可快填）：'));
            var bankRow = el('div', 'kmzLChipRow');
            (cur.choices || []).forEach(function (ch) {
              var used = s2Selected.indexOf(ch) !== -1;
              var cb = el('button', 'kmzLWordChip' + (used ? ' isUsed' : ''), ch);
              cb.type = 'button';

              cb.addEventListener('pointerdown', function (ev) {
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
                    ghost = el('div', 'kmzLDragGhost', ch);
                    document.body.appendChild(ghost);
                    cb.classList.add('isDraggingSrc');
                  }
                  if (!moved) return;
                  mv.preventDefault();
                  ghost.style.left = mv.clientX + 'px';
                  ghost.style.top = mv.clientY + 'px';
                  var hitSlot = findDropSlot(mv.clientX, mv.clientY);
                  if (hitSlot !== hoveredSlot) {
                    clearHover();
                    if (hitSlot) {
                      hoveredSlot = hitSlot;
                      hitSlot.el.classList.add('isDropTarget');
                    }
                  }
                }

                function finish(upEv, cancelled) {
                  window.removeEventListener('pointermove', onMove, { passive: false });
                  window.removeEventListener('pointerup', onUp);
                  window.removeEventListener('pointercancel', onCancel);
                  cb.classList.remove('isDraggingSrc');
                  if (ghost && ghost.parentNode) ghost.parentNode.removeChild(ghost);
                  var droppedOn = !cancelled && moved ? (findDropSlot(upEv.clientX, upEv.clientY) || hoveredSlot) : null;
                  clearHover();
                  if (cancelled) return;
                  if (moved) {
                    if (droppedOn) setSlotWord(droppedOn.idx, ch);
                  } else {
                    // Quick tap fallback: prefer first wrong slot, then first empty slot, else overwrite last slot
                    var missPos = s2SlotState.indexOf('miss');
                    var emptyPos = s2Selected.indexOf('');
                    var target = missPos !== -1 ? missPos : (emptyPos !== -1 ? emptyPos : (blanks.length - 1));
                    setSlotWord(target, ch);
                  }
                }

                function onUp(upEv) { finish(upEv, false); }
                function onCancel(upEv) { finish(upEv, true); }

                window.addEventListener('pointermove', onMove, { passive: false });
                window.addEventListener('pointerup', onUp);
                window.addEventListener('pointercancel', onCancel);
              });

              bankRow.appendChild(cb);
            });
            bankWrap.appendChild(bankRow);
            box.appendChild(bankWrap);
          }

          if (!isDoneStep) {
            if (s2Status === 'retry') {
              var retryHint = el('div', 'kmzLFeedback isMiss');
              retryHint.appendChild(el('div', 'kmzLFeedbackTitle', '🔄 還有紅框空格不對喔！先不公布答案，再重聽一次並把新字拖過去蓋掉試試看！'));
              retryHint.appendChild(el('p', 'kmzLTip', '💡 小技巧：點上方「🐢 慢速 0.85x」重聽一次，把紅框那格換成其他近音字再檢查。'));
              box.appendChild(retryHint);
            }
            var checkRow = el('div', 'kmzLBtnRow');
            var checkBtn = el('button', 'kmzG1EnterReadBtn', s2Status === 'retry' ? '✓ 再檢查一次' : '✓ 檢查本句');
            checkBtn.type = 'button';
            checkBtn.addEventListener('click', function () {
              var allOk = true;
              s2Attempts++;
              for (var k = 0; k < blanks.length; k++) {
                var okBlank = (s2Selected[k] || '').trim().toLowerCase() === blanks[k].toLowerCase();
                s2SlotState[k] = okBlank ? 'hit' : 'miss';
                if (!okBlank) allOk = false;
              }
              if (allOk) {
                s2Status = 'solved';
                prog.step2.results[cur.id] = true;
                var hitCount = 0;
                items.forEach(function (it) { if (prog.step2.results[it.id]) hitCount++; });
                prog.step2.correct = hitCount;
                prog.step2.total = items.length;
                if (Object.keys(prog.step2.results).length >= items.length) {
                  prog.step2.done = true;
                  saveUnitProg(unit.id, prog, true);
                } else {
                  saveUnitProg(unit.id, prog, false);
                }
              } else {
                s2Status = 'retry';
              }
              renderAll();
            });
            checkRow.appendChild(checkBtn);

            if (s2Status === 'retry' || isTeacher) {
              var revealBtn = el('button', 'kmzG1NavBtn', '👁️ 公布標準答案');
              revealBtn.type = 'button';
              revealBtn.addEventListener('click', function () {
                s2Status = 'revealed';
                for (var k = 0; k < blanks.length; k++) {
                  var wasOk = (s2Selected[k] || '').trim().toLowerCase() === blanks[k].toLowerCase();
                  s2Selected[k] = blanks[k];
                  s2SlotState[k] = wasOk ? 'hit' : 'miss';
                }
                if (prog.step2.results[cur.id] === undefined) {
                  prog.step2.results[cur.id] = false;
                }
                var hitCount = 0;
                items.forEach(function (it) { if (prog.step2.results[it.id]) hitCount++; });
                prog.step2.correct = hitCount;
                prog.step2.total = items.length;
                if (Object.keys(prog.step2.results).length >= items.length) {
                  prog.step2.done = true;
                  saveUnitProg(unit.id, prog, true);
                } else {
                  saveUnitProg(unit.id, prog, false);
                }
                renderAll();
              });
              checkRow.appendChild(revealBtn);
            }
            box.appendChild(checkRow);
          } else {
            var isPerfect = s2Status === 'solved';
            var fb = el('div', 'kmzLFeedback ' + (isPerfect ? 'isHit' : 'isInfo'));
            fb.appendChild(el('div', 'kmzLFeedbackTitle', isPerfect ? ('✅ 全部聽出來了！（嘗試 ' + Math.max(1, s2Attempts) + ' 次過關）') : ('📖 標準答案：' + blanks.join(' / '))));
            fb.appendChild(el('p', 'kmzLRevealEn', cur.text));
            fb.appendChild(el('p', 'kmzLRevealZh', cur.zh));
            if (cur.phraseNote) fb.appendChild(el('p', 'kmzLPhraseNote', '🧩 片語解析：' + cur.phraseNote));
            if (cur.tip) fb.appendChild(el('p', 'kmzLTip', '💡 ' + cur.tip));
            var nextRow = el('div', 'kmzLBtnRow');
            var reBtn = el('button', 'kmzG1NavBtn', '🔊 再聽一次原句');
            reBtn.type = 'button';
            reBtn.addEventListener('click', function () {
              playClip(cur.audio, { rate: rate, fallbackText: cur.text });
            });
            var nxt = el('button', 'kmzG1EnterReadBtn', s2Idx + 1 < items.length ? '下一句 →' : '看第 2 關結果 →');
            nxt.type = 'button';
            nxt.addEventListener('click', function () {
              stopAudio();
              if (s2Idx + 1 < items.length) resetS2For(s2Idx + 1);
              else s2Idx = items.length;
              renderAll();
            });
            nextRow.append(reBtn, nxt);
            fb.appendChild(nextRow);
            box.appendChild(fb);
          }
        }

        // === SHARED READ-ALOUD ENGINE FOR STEP 3 (6 sents) & STEP 4 (15 sents) ===
        function renderReadAloudStep(box, stepNum, dataObj) {
          if (!dataObj || !dataObj.paragraphs) {
            box.appendChild(el('p', 'emptyFolderNote', '本關文章資料尚未就緒。'));
            return;
          }
          var ui = readUI[stepNum];
          var stepProg = stepNum === 3 ? prog.step3 : prog.step4;
          var passRate = Number(dataObj.passRate) || 85;
          var paragraphs = dataObj.paragraphs || [];
          var allSents = [];
          paragraphs.forEach(function (para, pi) {
            para.forEach(function (s) {
              allSents.push(Object.assign({}, s, { paraIdx: pi }));
            });
          });

          var header = el('div', 'kmzLCardHead');
          var titleText = stepNum === 3
            ? ('🗣️ 第 3 關｜短文跟唸＋自己唸整篇（共 ' + allSents.length + ' 句，' + passRate + '% 過關）')
            : ('📖 第 4 關｜完整文章跟唸＋自己唸整篇（共 ' + allSents.length + ' 句，' + passRate + '% 過關）');
          header.appendChild(el('h3', 'kmzLCardTitle', titleText));
          var badgeTxt = stepProg.passed
            ? ('✓ 已過關（最佳 ' + (stepProg.bestRate || 0) + '%）')
            : (stepProg.bestRate > 0 ? ('目前最佳 ' + stepProg.bestRate + '% / 過關 ' + passRate + '%') : ('過關門檻 ' + passRate + '%'));
          header.appendChild(el('span', 'kmzLBadge' + (stepProg.passed ? ' isPassedBadge' : ''), badgeTxt));
          box.appendChild(header);

          // Article title strip
          var artStrip = el('div', 'kmzLRTitleStrip');
          artStrip.appendChild(el('div', 'kmzLREnTitle', dataObj.title || ''));
          if (dataObj.zhTitle) artStrip.appendChild(el('div', 'kmzLRZhTitle', dataObj.zhTitle));
          box.appendChild(artStrip);

          // Sub-mode switcher + Chinese toggle
          var subRow = el('div', 'kmzLRSubRow');
          var subTabs = el('div', 'kmzLRSubTabs');
          var tabSent = el('button', 'kmzLRSubBtn' + (ui.subMode === 'sentence' ? ' isActive' : ''), '① 看文章逐句跟唸');
          tabSent.type = 'button';
          tabSent.addEventListener('click', function () {
            if (ui.subMode === 'sentence') return;
            stopAudio();
            stopSTT(false);
            ui.playingAll = false;
            ui.isListeningSent = '';
            ui.isListeningFull = false;
            ui.subMode = 'sentence';
            renderAll();
          });
          var tabFull = el('button', 'kmzLRSubBtn' + (ui.subMode === 'full' ? ' isActive' : ''), '② 🎤 自己唸整篇（系統判讀）');
          tabFull.type = 'button';
          tabFull.addEventListener('click', function () {
            if (ui.subMode === 'full') return;
            stopAudio();
            stopSTT(false);
            ui.playingAll = false;
            ui.isListeningSent = '';
            ui.isListeningFull = false;
            ui.subMode = 'full';
            renderAll();
          });
          subTabs.append(tabSent, tabFull);

          var zhToggle = el('button', 'kmzLSpeedBtn' + (ui.showZh ? ' isActive' : ''), ui.showZh ? '🇹🇼 中文翻譯：開' : '🇹🇼 中文翻譯：關');
          zhToggle.type = 'button';
          zhToggle.addEventListener('click', function () {
            ui.showZh = !ui.showZh;
            renderAll();
          });
          subRow.append(subTabs, zhToggle);
          box.appendChild(subRow);

          if (!SpeechRecCtor) {
            box.appendChild(el('div', 'kmzLWarnBox', '⚠️ 目前的瀏覽器（例如 LINE 內建瀏覽器）不支援免費語音辨識。請改用 Chrome 或 Safari 開啟本網頁，即可啟用「自己唸、系統自動判讀對錯」功能！'));
          }
          if (ui.errMsg) {
            box.appendChild(el('div', 'kmzLWarnBox', '⚠️ ' + ui.errMsg));
          }

          function friendlySttErr(code) {
            if (code === 'not-allowed' || code === 'service-not-allowed') return '未取得麥克風權限，請在瀏覽器網址列允許麥克風後再試一次。';
            if (code === 'no-speech') return '剛才沒有收到聲音，請靠近麥克風、聲音大一點再唸一次！';
            if (code === 'network') return '語音辨識連線暫時不穩，請再按一次麥克風重試。';
            if (code === 'unsupported') return '目前瀏覽器不支援語音辨識，請改用 Chrome 或 Safari 開啟。';
            return '語音辨識中斷，請再按一次麥克風重試。';
          }

          function renderEvaluatedSentenceInline(sentObj, evalRes, onMissClick) {
            var wrap = el('span', 'kmzLRWordFlow');
            (evalRes.tokens || []).forEach(function (tk, ti) {
              if (tk.sentId && tk.sentId !== sentObj.id) return;
              if (tk.isPunct) {
                wrap.appendChild(document.createTextNode(tk.display + ' '));
                return;
              }
              if (tk.status === 'hit') {
                wrap.appendChild(el('span', 'kmzLWordHit', tk.display));
              } else {
                var mb = el('button', 'kmzLWordMiss', tk.display);
                mb.type = 'button';
                mb.title = tk.heard ? ('系統聽到：' + tk.heard + '（點一下聽原音）') : '漏唸或模糊（點一下聽原音）';
                mb.addEventListener('click', function () {
                  if (onMissClick) onMissClick(tk, sentObj);
                });
                wrap.appendChild(mb);
              }
              if (!tk.noSpaceAfter) wrap.appendChild(document.createTextNode(' '));
            });
            return wrap;
          }

          // ==========================================
          // SUB-MODE 1: Sentence-by-sentence Echo + Check
          // ==========================================
          if (ui.subMode === 'sentence') {
            var hero1 = el('div', 'kmzLAudioHero');
            var playAllBtn = el('button', 'kmzLPlayBigBtn', ui.playingAll ? '⏹ 停止整篇原音' : '▶ 連續聽整篇原音');
            playAllBtn.type = 'button';
            var sentCardNodes = {};
            var liveStatus1 = el('span', 'kmzLLiveTag', ui.statusMsg || '先點「🔊 聽這句」，再點「🎤 跟著唸這句」讓系統檢查發音！');

            playAllBtn.addEventListener('click', function () {
              stopSTT(false);
              ui.isListeningSent = '';
              if (ui.playingAll) {
                stopAudio();
                ui.playingAll = false;
                ui.activeSentId = '';
                ui.statusMsg = '已停止播放。';
                renderAll();
                return;
              }
              ui.playingAll = true;
              playAllBtn.textContent = '⏹ 停止整篇原音';
              var seq = allSents.map(function (s) {
                return { id: s.id, audio: s.audio, fallbackText: s.text, pauseAfter: 380 };
              });
              playSequence(seq, {
                rate: rate,
                onItemStart: function (i, item) {
                  ui.activeSentId = item.id;
                  Object.keys(sentCardNodes).forEach(function (k) {
                    sentCardNodes[k].classList.toggle('isSpeaking', k === item.id);
                  });
                  liveStatus1.textContent = '🔊 播放第 ' + (i + 1) + ' / ' + allSents.length + ' 句…';
                },
                onDone: function () {
                  ui.playingAll = false;
                  ui.activeSentId = '';
                  ui.statusMsg = '✓ 整篇播放完畢！可以開始逐句跟唸或直接挑戰「自己唸整篇」';
                  renderAll();
                }
              });
            });

            var jumpFullBtn = el('button', 'kmzG1EnterReadBtn', '練熟了 → 去自己唸整篇 🎤');
            jumpFullBtn.type = 'button';
            jumpFullBtn.addEventListener('click', function () {
              stopAudio();
              stopSTT(false);
              ui.playingAll = false;
              ui.isListeningSent = '';
              ui.subMode = 'full';
              renderAll();
            });
            hero1.append(playAllBtn, jumpFullBtn, liveStatus1);
            box.appendChild(hero1);

            if (ui.inspectMsg) {
              box.appendChild(el('div', 'kmzLInspectBar', ui.inspectMsg));
            }

            var sentGlobalNum = 0;
            paragraphs.forEach(function (para, pIdx) {
              if (paragraphs.length > 1) {
                box.appendChild(el('div', 'kmzLRParaLabel', '第 ' + (pIdx + 1) + ' 段'));
              }
              var pList = el('div', 'kmzLRSentList');
              para.forEach(function (s) {
                sentGlobalNum++;
                var numDisplay = sentGlobalNum;
                var sEval = ui.sentResults[s.id] || null;
                var savedRate = (stepProg.sentDone && stepProg.sentDone[s.id]) || 0;
                var isListeningThis = ui.isListeningSent === s.id;

                var card = el('div', 'kmzLRSentCard' + (ui.activeSentId === s.id ? ' isSpeaking' : '') + (savedRate >= passRate ? ' isDoneCard' : ''));
                sentCardNodes[s.id] = card;

                var topBar = el('div', 'kmzLRSentTop');
                topBar.appendChild(el('span', 'kmzLRSentNum', '第 ' + numDisplay + ' 句'));
                if (sEval) {
                  topBar.appendChild(el('span', 'kmzLRSentScore ' + (sEval.ratePct >= passRate ? 'isPass' : 'isRetry'), (sEval.ratePct >= passRate ? '✓ ' : '🔄 ') + sEval.ratePct + '%（' + sEval.hitCount + '/' + sEval.totalWords + '字）'));
                } else if (savedRate > 0) {
                  topBar.appendChild(el('span', 'kmzLRSentScore ' + (savedRate >= passRate ? 'isPass' : 'isRetry'), '上次 ' + savedRate + '%'));
                }
                card.appendChild(topBar);

                var enBox = el('div', 'kmzLRSentEn');
                if (sEval) {
                  enBox.appendChild(renderEvaluatedSentenceInline(s, sEval, function (tk) {
                    var cleanW = tk.display.replace(/^[^A-Za-z]+|[^A-Za-z'-]+$/g, '');
                    ui.inspectMsg = '🔎 單字「' + cleanW + '」' + (tk.heard ? ('（系統聽到：' + tk.heard + '）') : '（漏唸或模糊）') + ' — 已為你慢速唸一次！';
                    speakFallback(cleanW, 0.8);
                    renderAll();
                  }));
                } else {
                  enBox.textContent = s.text;
                }
                card.appendChild(enBox);

                if (ui.showZh && s.zh) {
                  card.appendChild(el('div', 'kmzLRevealZh', s.zh));
                }

                var livePreview = el('div', 'kmzLRLiveHeard');
                livePreview.style.display = isListeningThis ? 'block' : 'none';
                livePreview.textContent = isListeningThis ? '🔴 正在聽你唸這一句…（唸完停頓一下會自動判讀）' : '';
                card.appendChild(livePreview);

                var btnRow = el('div', 'kmzLBtnRow');
                var listenBtn = el('button', 'kmzG1NavBtn', '🔊 聽這句');
                listenBtn.type = 'button';
                listenBtn.addEventListener('click', function () {
                  stopSTT(false);
                  ui.playingAll = false;
                  ui.isListeningSent = '';
                  ui.activeSentId = s.id;
                  Object.keys(sentCardNodes).forEach(function (k) {
                    sentCardNodes[k].classList.toggle('isSpeaking', k === s.id);
                  });
                  playClip(s.audio, {
                    rate: rate,
                    fallbackText: s.text,
                    onEnd: function () {
                      ui.activeSentId = '';
                      card.classList.remove('isSpeaking');
                    }
                  });
                });

                var speakBtn = el('button', isListeningThis ? 'kmzLRecStopBtn' : 'kmzG1StartQuizBtn', isListeningThis ? '⏹ 唸完了，看判讀' : '🎤 跟著唸這句');
                speakBtn.type = 'button';
                speakBtn.disabled = !SpeechRecCtor;
                speakBtn.addEventListener('click', function () {
                  if (isListeningThis) {
                    stopSTT(true);
                    return;
                  }
                  stopAudio();
                  ui.playingAll = false;
                  ui.errMsg = '';
                  ui.inspectMsg = '';
                  ui.isListeningSent = s.id;
                  renderAll();
                  // Note: re-find live preview node in DOM after renderAll is not needed if we start STT right here and update via querySelector
                  startSTT({
                    continuous: false,
                    onUpdate: function (txt) {
                      var node = view.body.querySelector('.kmzLRLiveHeard[data-sid="' + s.id + '"]');
                      if (node) node.textContent = '🔴 聽到：' + txt;
                    },
                    onDone: function (finalTxt) {
                      ui.isListeningSent = '';
                      if (!finalTxt) {
                        ui.errMsg = '沒有收到聲音，請靠近麥克風再唸一次第 ' + numDisplay + ' 句！';
                        renderAll();
                        return;
                      }
                      var res = evaluateReadAloud([s], finalTxt);
                      ui.sentResults[s.id] = res;
                      stepProg.sentDone = stepProg.sentDone || {};
                      stepProg.sentDone[s.id] = Math.max(Number(stepProg.sentDone[s.id]) || 0, res.ratePct);
                      saveUnitProg(unit.id, prog, false);
                      renderAll();
                    },
                    onError: function (code) {
                      ui.isListeningSent = '';
                      ui.errMsg = friendlySttErr(code);
                      renderAll();
                    }
                  });
                });
                livePreview.setAttribute('data-sid', s.id);

                btnRow.append(listenBtn, speakBtn);
                card.appendChild(btnRow);
                pList.appendChild(card);
              });
              box.appendChild(pList);
            });
            return;
          }

          // ==========================================
          // SUB-MODE 2: Read Entire Passage Aloud + Word Diff Grading
          // ==========================================
          var hero2 = el('div', 'kmzLAudioHero');
          var fullRecBtn = el('button', ui.isListeningFull ? 'kmzLRecStopBtn' : 'kmzLPlayBigBtn', ui.isListeningFull ? '⏹ 唸完了，開始判讀！' : '🎤 開始自己唸整篇');
          fullRecBtn.type = 'button';
          fullRecBtn.disabled = !SpeechRecCtor;

          var refAudioBtn = el('button', 'kmzG1NavBtn', ui.playingAll ? '⏹ 停止原音' : '🔊 先聽整篇原音');
          refAudioBtn.type = 'button';
          var status2 = el('span', 'kmzLLiveTag', ui.isListeningFull
            ? '🔴 正在聽你唸整篇！請從第 1 句一路唸到最後，唸完按「唸完了，開始判讀！」'
            : (ui.statusMsg || '看著下方整篇文章自己唸完，系統會自動標出哪幾個字讀對或漏唸！'));

          var liveTicker = el('div', 'kmzLRFullTicker');
          liveTicker.style.display = ui.isListeningFull ? 'block' : 'none';
          liveTicker.textContent = ui.isListeningFull ? ('🔴 即時收音：' + (ui.fullTranscript || '請開始開口唸第一句…')) : '';

          refAudioBtn.addEventListener('click', function () {
            if (ui.isListeningFull) stopSTT(false);
            ui.isListeningFull = false;
            if (ui.playingAll) {
              stopAudio();
              ui.playingAll = false;
              renderAll();
              return;
            }
            ui.playingAll = true;
            refAudioBtn.textContent = '⏹ 停止原音';
            var seq = allSents.map(function (s) {
              return { id: s.id, audio: s.audio, fallbackText: s.text, pauseAfter: 360 };
            });
            playSequence(seq, {
              rate: rate,
              onItemStart: function (i) {
                status2.textContent = '🔊 播放原音第 ' + (i + 1) + ' / ' + allSents.length + ' 句…';
              },
              onDone: function () {
                ui.playingAll = false;
                ui.statusMsg = '✓ 整篇原音播放完畢，輪到你按「🎤 開始自己唸整篇」囉！';
                renderAll();
              }
            });
          });

          fullRecBtn.addEventListener('click', function () {
            if (ui.isListeningFull) {
              stopSTT(true);
              return;
            }
            stopAudio();
            ui.playingAll = false;
            ui.errMsg = '';
            ui.inspectMsg = '';
            ui.fullTranscript = '';
            ui.isListeningFull = true;
            renderAll();

            startSTT({
              continuous: true,
              onUpdate: function (txt) {
                ui.fullTranscript = txt;
                var tkNode = view.body.querySelector('.kmzLRFullTicker');
                if (tkNode) {
                  var wordsCnt = txt ? txt.split(/\s+/).filter(Boolean).length : 0;
                  var tail = txt.length > 110 ? ('…' + txt.slice(-110)) : txt;
                  tkNode.textContent = '🔴 即時收音（已辨識 ' + wordsCnt + ' 字）：' + tail;
                }
              },
              onDone: function (finalTxt) {
                ui.isListeningFull = false;
                ui.fullTranscript = finalTxt;
                if (!finalTxt) {
                  ui.errMsg = '沒有收到聲音，請確認麥克風已開啟，聲音清楚地再唸一次！';
                  renderAll();
                  return;
                }
                var res = evaluateReadAloud(allSents, finalTxt);
                ui.fullEval = res;
                stepProg.lastRate = res.ratePct;
                stepProg.freeBestRate = Math.max(Number(stepProg.freeBestRate) || 0, res.ratePct);
                stepProg.bestRate = Math.max(Number(stepProg.bestRate) || 0, res.ratePct);
                stepProg.missedWords = res.missedWords.slice(0, 20);
                if (res.ratePct >= passRate) {
                  stepProg.passed = true;
                  stepProg.done = true;
                  if (stepNum === 4) prog.completed = true;
                }
                saveUnitProg(unit.id, prog, true);
                ui.statusMsg = res.ratePct >= passRate
                  ? ('🎉 恭喜過關！正確率 ' + res.ratePct + '%，已解鎖下方「✨ AI 重音＋語調精評」並自動存檔！')
                  : (res.ratePct >= 80
                    ? ('🔓 免費逐字已達 ' + res.ratePct + '%，已解鎖下方「✨ AI 重音＋語調精評」！可繼續衝 85% 過關！')
                    : ('🔄 本次正確率 ' + res.ratePct + '%（達 80% 解鎖 AI 重音語調精評），點文章紅字重聽再唸一次！'));
                renderAll();
              },
              onError: function (code) {
                ui.isListeningFull = false;
                ui.errMsg = friendlySttErr(code);
                renderAll();
              }
            });
          });

          hero2.append(fullRecBtn, refAudioBtn, status2);
          box.appendChild(hero2);
          box.appendChild(liveTicker);

          // Full-passage grading result summary
          if (ui.fullEval && !ui.isListeningFull) {
            var ev = ui.fullEval;
            var passedNow = ev.ratePct >= passRate;
            var resBox = el('div', 'kmzLFeedback ' + (passedNow ? 'isHit' : 'isMiss'));
            resBox.appendChild(el('div', 'kmzLFeedbackTitle', passedNow
              ? ('🎉 恭喜過關！整篇唸讀正確率 ' + ev.ratePct + '%（' + ev.hitCount + ' / ' + ev.totalWords + ' 字讀對）')
              : ('🔄 本次正確率 ' + ev.ratePct + '%（' + ev.hitCount + ' / ' + ev.totalWords + ' 字讀對｜過關需達 ' + passRate + '%）')));

            if (ev.missedWords && ev.missedWords.length) {
              var missTitle = el('p', 'kmzLWrongLine', '⚠️ 本次漏唸或辨識模糊的字（點單字聽慢速發音；點下方文章紅字聽整句原音）：');
              resBox.appendChild(missTitle);
              var chipWrap = el('div', 'kmzLChipRow');
              ev.missedWords.slice(0, 18).forEach(function (mw) {
                var mc = el('button', 'kmzLMissChip', '🔊 ' + mw);
                mc.type = 'button';
                mc.addEventListener('click', function () {
                  speakFallback(mw, 0.8);
                });
                chipWrap.appendChild(mc);
              });
              resBox.appendChild(chipWrap);
            } else {
              resBox.appendChild(el('p', 'kmzLGoodLine', '✨ 太厲害了！每一個字都唸得清清楚楚！'));
            }

            var actRow = el('div', 'kmzLBtnRow');
            if (stepNum === 3) {
              var go4Btn = el('button', 'kmzG1EnterReadBtn', '進入第 4 關：挑戰 15 句完整精讀原文 →');
              go4Btn.type = 'button';
              go4Btn.addEventListener('click', function () {
                stopAudio();
                stopSTT(false);
                activeStep = 4;
                renderAll();
              });
              actRow.appendChild(go4Btn);
            } else {
              var finishBack = el('button', 'kmzG1EnterReadBtn', '🎉 完成本回！回高一聽力清單');
              finishBack.type = 'button';
              finishBack.addEventListener('click', function () {
                cleanupAll();
                if (!prog.completed) {
                  prog.completed = true;
                  saveUnitProg(unit.id, prog, true);
                }
                b.openG1CleanFolders('push', 'g1', 'listening');
              });
              actRow.appendChild(finishBack);
            }
            var backSentBtn = el('button', 'kmzG1NavBtn', '回「① 逐句跟唸」補強卡關句');
            backSentBtn.type = 'button';
            backSentBtn.addEventListener('click', function () {
              stopAudio();
              ui.subMode = 'sentence';
              renderAll();
            });
            actRow.appendChild(backSentBtn);
            resBox.appendChild(actRow);
            box.appendChild(resBox);
          }

          if (ui.inspectMsg) {
            box.appendChild(el('div', 'kmzLInspectBar', ui.inspectMsg));
          }

          // === Azure AI Stress & Prosody Assessment Panel (Class F0 with graceful fallback) ===
          var AZURE_UNLOCK_RATE = 80;
          var freeBest = Math.max(Number(stepProg.freeBestRate) || 0, Number(stepProg.bestRate) || 0);
          var azureUnlocked = isTeacher || freeBest >= AZURE_UNLOCK_RATE;
          var azureBox = el('div', 'kmzLAzureBox');
          var azHead = el('div', 'kmzLAzureHead');
          azHead.appendChild(el('div', 'kmzLAzureTitle', '✨ 進階：AI 重音＋語調精評（Azure 專業評分）'));
          var usedToday = getAzureDailyUsed();
          var remainToday = Math.max(0, AZURE_DAILY_LIMIT - usedToday);
          var azStatusTxt = !azureBackend.checked
            ? '檢查連線中…'
            : (azureBackend.classConfigured
              ? (isTeacher
                ? '👩‍🏫 教師預覽不限次（F0 已連線）'
                : (azureUnlocked
                  ? ('🔓 已解鎖｜今日剩餘 ' + remainToday + ' / ' + AZURE_DAILY_LIMIT + ' 次')
                  : ('🔒 免費逐字達 80% 解鎖（目前 ' + freeBest + '%）')))
              : '⚙️ 待老師於 Cloudflare 填入 Azure F0 金鑰即可啟用');
          azHead.appendChild(el('span', 'kmzLAzurePill' + (azureBackend.classConfigured && azureUnlocked ? ' isReady' : ''), azStatusTxt));
          azureBox.appendChild(azHead);

          if (!azureUnlocked) {
            azureBox.appendChild(el('div', 'kmzLAzLockHint', '💡 請先按上方「🎤 開始自己唸整篇（免費逐字判讀）」練到 80% 以上（目前最佳：' + freeBest + '%），確認每個字都唸熟後，就會自動解鎖 AI 重音＋語調精評！'));
          }

          var targetParaSents = paragraphs.length > 1 ? (paragraphs[ui.azureParaIdx] || paragraphs[0]) : allSents;
          var targetRefText = targetParaSents.map(function (s) { return s.text; }).join(' ');

          if (paragraphs.length > 1) {
            var pSelRow = el('div', 'kmzLBtnRow');
            pSelRow.appendChild(el('span', 'kmzLSpeedLabel', '選擇要精評的段落（每段約 30 秒，防超時）：'));
            paragraphs.forEach(function (para, pi) {
              var pb = el('button', 'kmzLSpeedBtn' + (ui.azureParaIdx === pi ? ' isActive' : ''), '第 ' + (pi + 1) + ' 段（' + para.length + ' 句）');
              pb.type = 'button';
              pb.disabled = !azureUnlocked || ui.azureRec || ui.azureBusy;
              pb.addEventListener('click', function () {
                ui.azureParaIdx = pi;
                ui.azureRes = null;
                ui.azureInspect = '';
                renderAll();
              });
              pSelRow.appendChild(pb);
            });
            azureBox.appendChild(pSelRow);
          }

          var azCtrlRow = el('div', 'kmzLBtnRow');
          var azBtnLabel = !azureUnlocked
            ? ('🔒 先用免費逐字練到 80% 解鎖（目前 ' + freeBest + '%）')
            : (ui.azureBusy
              ? '⏳ AI 正在分析重音與語調…'
              : (ui.azureRec
                ? ('⏹ 唸完了，送出 AI 精評（' + ui.azureSec + 's / ' + AZURE_MAX_SEC + 's）')
                : (paragraphs.length > 1 ? ('✨ 錄第 ' + (ui.azureParaIdx + 1) + ' 段做 AI 重音＋語調精評') : '✨ 錄整篇做 AI 重音＋語調精評')));
          var azBtn = el('button', ui.azureRec ? 'kmzLRecStopBtn' : 'kmzLAzureBtn', azBtnLabel);
          azBtn.type = 'button';
          azBtn.disabled = !azureUnlocked || ui.azureBusy || (!isTeacher && remainToday <= 0 && !ui.azureRec);
          azBtn.addEventListener('click', function () {
            if (ui.azureRec) {
              stopWavRec(true);
              return;
            }
            if (!isTeacher && getAzureDailyUsed() >= AZURE_DAILY_LIMIT) {
              ui.azureErr = '今天的免費 AI 精評次數已用完，請直接用上方的「🎤 免費逐字判讀」無限次練習！';
              renderAll();
              return;
            }
            ui.azureErr = '';
            ui.azureInspect = '';
            ui.azureSec = 0;
            ui.azureRec = true;
            ui.isListeningFull = false;
            ui.playingAll = false;
            renderAll();

            startWavRec({
              onTick: function (sec) {
                ui.azureSec = sec;
                var liveBtn = view.body.querySelector('.kmzLAzureBox .kmzLRecStopBtn');
                if (liveBtn) liveBtn.textContent = '⏹ 唸完了，送出 AI 精評（' + sec + 's / ' + AZURE_MAX_SEC + 's）';
              },
              onComplete: function (wavBlob, blobUrl) {
                ui.azureRec = false;
                ui.azureBusy = true;
                ui.azureAudioUrl = blobUrl;
                renderAll();

                sendAzureAssessment(wavBlob, targetRefText, 'class').then(function (res) {
                  ui.azureBusy = false;
                  if (!res || !res.ok) {
                    ui.azureErr = (res && res.message) || 'AI 精評暫時無法使用，請改用上方的「免費逐字判讀」繼續練習！';
                    renderAll();
                    return;
                  }
                  if (!isTeacher) incAzureDailyUsed();
                  ui.azureRes = res;
                  var sc = res.scores || {};
                  var mainRate = Number(sc.pronScore || sc.accuracy || 0);
                  if (mainRate > 0) {
                    stepProg.lastRate = mainRate;
                    stepProg.bestRate = Math.max(Number(stepProg.bestRate) || 0, mainRate);
                    if (mainRate >= 80 && (sc.completeness === null || sc.completeness >= 75)) {
                      stepProg.passed = true;
                      stepProg.done = true;
                      if (stepNum === 4) prog.completed = true;
                    }
                    saveUnitProg(unit.id, prog, true);
                  }
                  renderAll();
                }).catch(function () {
                  ui.azureBusy = false;
                  ui.azureErr = '無法連線至 AI 精評服務（請確認已部署至 Cloudflare Pages），可先使用上方「免費逐字判讀」！';
                  renderAll();
                });
              }
            }).catch(function () {
              ui.azureRec = false;
              ui.azureErr = '未取得麥克風權限，請允許麥克風後再試一次。';
              renderAll();
            });
          });
          azCtrlRow.appendChild(azBtn);

          if (ui.azureAudioUrl && !ui.azureRec) {
            var playSelfAz = el('button', 'kmzG1NavBtn', '▶ 聽我剛才的錄音');
            playSelfAz.type = 'button';
            playSelfAz.addEventListener('click', function () {
              stopAudio();
              var a = ensureAudio();
              a.src = ui.azureAudioUrl;
              a.playbackRate = 1.0;
              a.play().catch(function () {});
            });
            azCtrlRow.appendChild(playSelfAz);
          }
          azureBox.appendChild(azCtrlRow);

          if (ui.azureErr) {
            azureBox.appendChild(el('div', 'kmzLWarnBox', '⚠️ ' + ui.azureErr));
          }

          if (ui.azureRes && ui.azureRes.ok) {
            var ar = ui.azureRes;
            var sc = ar.scores || {};
            var metricGrid = el('div', 'kmzLAzMetrics');
            [
              { icon: '🎯', label: '發音準確', val: sc.accuracy },
              { icon: '🎵', label: '語調韻律', val: sc.prosody },
              { icon: '⚡', label: '流暢度', val: sc.fluency },
              { icon: '📋', label: '完整度', val: sc.completeness }
            ].forEach(function (m) {
              var mc = el('div', 'kmzLAzMetricCard');
              mc.appendChild(el('span', 'kmzLAzMetricLbl', m.icon + ' ' + m.label));
              var vNum = m.val !== null && m.val !== undefined ? m.val : '--';
              var clsV = 'kmzLAzMetricVal' + (typeof m.val === 'number' ? (m.val >= 80 ? ' isGood' : (m.val >= 65 ? ' isMid' : ' isLow')) : '');
              mc.appendChild(el('strong', clsV, typeof m.val === 'number' ? (vNum + ' 分') : '--'));
              metricGrid.appendChild(mc);
            });
            azureBox.appendChild(metricGrid);

            // Auto Prosody & Syllable Stress Diagnosis
            var diagNotes = [];
            var hasMonotone = false;
            var hasUnexpBreak = false;
            var hasMissBreak = false;
            var weakSyllWords = [];

            (ar.words || []).forEach(function (w) {
              if ((w.intonationErrors || []).indexOf('Monotone') !== -1) hasMonotone = true;
              if ((w.breakErrors || []).indexOf('UnexpectedBreak') !== -1) hasUnexpBreak = true;
              if ((w.breakErrors || []).indexOf('MissingBreak') !== -1) hasMissBreak = true;
              if (w.errorType !== 'Omission' && Array.isArray(w.syllables) && w.syllables.length >= 2) {
                var lowSy = w.syllables.some(function (sy) { return sy.score < 70; });
                if (lowSy && weakSyllWords.length < 5) {
                  var breakdown = w.syllables.map(function (sy) {
                    return sy.grapheme + '(' + sy.score + (sy.score < 70 ? '⚠️' : '') + ')';
                  }).join(' · ');
                  weakSyllWords.push(w.word + ' → ' + breakdown);
                }
              }
            });

            if (hasMonotone || (typeof sc.prosody === 'number' && sc.prosody < 75)) {
              diagNotes.push('🎵 語調提醒：語氣偏平淡，唸到重點字與問句時試著拉出高低起伏！');
            }
            if (hasUnexpBreak) {
              diagNotes.push('⏸️ 斷句提醒：標記 ⏸️ 的地方停頓太久，試著把前後字連起來唸順。');
            }
            if (hasMissBreak) {
              diagNotes.push('⏩ 停頓提醒：標記 ⏩ 的地方漏了標點停頓，遇到逗號句號記得換氣。');
            }
            if (weakSyllWords.length) {
              diagNotes.push('🔤 重音／音節補強：' + weakSyllWords.join(' ｜ '));
            }
            if (!diagNotes.length) {
              diagNotes.push('✨ 太棒了！發音、重音與語調起伏都非常自然！');
            }
            var diagBox = el('div', 'kmzLAzDiag');
            diagNotes.forEach(function (line) { diagBox.appendChild(el('div', '', line)); });
            azureBox.appendChild(diagBox);

            // Word-by-word clickable Azure stress/prosody flow
            var azWordsFlow = el('div', 'kmzLAzWordsFlow');
            (ar.words || []).forEach(function (w) {
              var isOmit = w.errorType === 'Omission';
              var isIns = w.errorType === 'Insertion';
              if (isIns) return;
              var hasProsodyFlag = (w.intonationErrors && w.intonationErrors.length) || (w.breakErrors && w.breakErrors.length);
              var isLow = !isOmit && w.accuracy < 65;
              var isWarn = !isOmit && !isLow && (w.accuracy < 80 || hasProsodyFlag);
              var tagIcon = '';
              if ((w.breakErrors || []).indexOf('UnexpectedBreak') !== -1) tagIcon = ' ⏸️';
              else if ((w.breakErrors || []).indexOf('MissingBreak') !== -1) tagIcon = ' ⏩';
              else if ((w.intonationErrors || []).indexOf('Monotone') !== -1) tagIcon = ' 🎵';

              var clsW = isOmit || isLow ? 'kmzLAzW isMiss' : (isWarn ? 'kmzLAzW isWarn' : 'kmzLAzW isHit');
              var wb = el('button', clsW, w.word + tagIcon);
              wb.type = 'button';
              wb.addEventListener('click', function () {
                var syInfo = (w.syllables && w.syllables.length)
                  ? ('｜音節：' + w.syllables.map(function (sy) { return sy.grapheme + '(' + sy.score + ')'; }).join('·'))
                  : '';
                var errTxt = isOmit ? '漏唸' : ('準確度 ' + w.accuracy + ' 分');
                ui.azureInspect = '🔎 「' + w.word + '」' + errTxt + syInfo + (tagIcon ? ('｜語調／停頓提醒' + tagIcon) : '') + ' — 已慢速唸一次！';
                speakFallback(w.word, 0.8);
                renderAll();
              });
              azWordsFlow.appendChild(wb);
            });
            azureBox.appendChild(azWordsFlow);

            if (ui.azureInspect) {
              azureBox.appendChild(el('div', 'kmzLInspectBar', ui.azureInspect));
            }
          }
          box.appendChild(azureBox);

          // Full Readable Passage (grouped by paragraphs)
          var passageBox = el('div', 'kmzLRFullPassage');
          paragraphs.forEach(function (para, pIdx) {
            var pBlock = el('div', 'kmzLRFullParaBlock');
            if (paragraphs.length > 1) {
              pBlock.appendChild(el('div', 'kmzLRParaLabel', '第 ' + (pIdx + 1) + ' 段'));
            }
            var pEn = el('p', 'kmzLRFullParaEn');
            para.forEach(function (s, si) {
              if (ui.fullEval && !ui.isListeningFull) {
                pEn.appendChild(renderEvaluatedSentenceInline(s, ui.fullEval, function (tk, sentObj) {
                  var cleanW = tk.display.replace(/^[^A-Za-z]+|[^A-Za-z'-]+$/g, '');
                  ui.inspectMsg = '🔎 「' + cleanW + '」' + (tk.heard ? ('→ 系統聽到：' + tk.heard) : '→ 漏唸或發音模糊') + '｜🔊 正在播放該句原音…';
                  renderAll();
                  playClip(sentObj.audio, { rate: rate, fallbackText: sentObj.text });
                }));
              } else {
                pEn.appendChild(document.createTextNode(s.text + (si + 1 < para.length ? ' ' : '')));
              }
            });
            pBlock.appendChild(pEn);

            if (ui.showZh) {
              var zhAll = para.map(function (s) { return s.zh || ''; }).join('');
              if (zhAll) pBlock.appendChild(el('p', 'kmzLRFullParaZh', zhAll));
            }
            passageBox.appendChild(pBlock);
          });
          box.appendChild(passageBox);
        }

        function renderStep3(box) {
          renderReadAloudStep(box, 3, unit.step3_shortRead);
        }

        function renderStep4(box) {
          renderReadAloudStep(box, 4, unit.step4_fullRead);
        }

        renderAll();
      }).catch(function () {
        view.body.replaceChildren();
        view.body.appendChild(el('p', 'emptyFolderNote', '聽力單元載入失敗，請確認網路連線後重試。'));
      });
    });
  }

  // === Inject Dedicated Styles ===
  var style = document.createElement('style');
  style.id = 'kmz-g1-listening-style';
  style.textContent = [
    '.kmzG1ModeTabs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;padding:6px;border-radius:12px;background:rgba(15,23,42,.62);border:1px solid var(--line,#4a6085)}',
    '.kmzG1ModeTabBtn{min-height:50px;padding:10px 14px;border-radius:9px;border:1px solid transparent;background:transparent;color:var(--muted,#cbd5e1);font:inherit;font-size:17px;font-weight:800;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;transition:all .15s}',
    '.kmzG1ModeTabBtn:hover{background:rgba(125,211,252,.1);color:var(--ink,#f4f7ff)}',
    '.kmzG1ModeTabBtn.isActive{background:rgba(56,189,248,.22);border-color:#7dd3fc;color:#f8fafc;box-shadow:0 2px 10px rgba(56,189,248,.18)}',
    '.kmzG1ModeTabCount{font-size:12px;font-weight:800;padding:2px 8px;border-radius:999px;background:rgba(15,23,42,.55);border:1px solid rgba(148,163,184,.35);color:#bae6fd}',
    '.kmzLIntroBox{padding:14px 16px;border-radius:12px;background:linear-gradient(135deg,rgba(14,165,233,.16),rgba(34,197,94,.1));border:1px solid rgba(125,211,252,.42);display:grid;gap:4px}',
    '.kmzLIntroTitle{font-size:17px;font-weight:900;color:#e0f2fe}',
    '.kmzLIntroSub{margin:0;font-size:14px;line-height:1.55;color:#cbd5e1}',
    '.kmzLUnitItem{padding:14px 18px!important}',
    '.kmzLUnitMain{display:grid;gap:4px;min-width:0}',
    '.kmzLUnitMeta{font-size:13px;font-weight:600;color:#94a3b8}',
    '.kmzLUnitRight{flex:0 0 auto;display:flex;align-items:center;gap:8px}',
    '.kmzLStartChip{font-size:13px;font-weight:800;color:#7dd3fc;padding:4px 10px;border-radius:999px;border:1px solid rgba(125,211,252,.45);background:rgba(56,189,248,.12);white-space:nowrap}',
    '.kmzLBottomNote{margin:2px 0 0;font-size:13px;color:#94a3b8;line-height:1.5}',
    '.kmzLShell{display:grid;gap:12px}',
    '.kmzLTopRow{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}',
    '.kmzLStepBar{display:flex;flex-wrap:wrap;gap:8px}',
    '.kmzLStepBtn{min-height:40px;padding:7px 13px;border-radius:9px;border:1px solid var(--line,#4a6085);background:var(--panel-2,#1a2740);color:#cbd5e1;font:inherit;font-size:14px;font-weight:800;cursor:pointer;transition:all .15s}',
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
    '.kmzLAudioHero{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:12px 14px;border-radius:12px;background:rgba(30,41,59,.8);border:1px solid rgba(125,211,252,.35)}',
    '.kmzLPlayBigBtn{min-height:46px;padding:10px 18px;border-radius:10px;border:1px solid #38bdf8;background:linear-gradient(135deg,#0284c7,#0ea5e9);color:#ffffff;font:inherit;font-size:16px;font-weight:900;cursor:pointer;transition:transform .12s,filter .15s}',
    '.kmzLPlayBigBtn:hover{filter:brightness(1.08)}',
    '.kmzLPlayBigBtn.isPlaying{box-shadow:0 0 0 3px rgba(56,189,248,.38)}',
    '.kmzLHideHint{margin:0;font-size:13.5px;font-weight:700;color:#fde68a}',
    '.kmzLLiveTag{font-size:13.5px;font-weight:700;color:#bae6fd}',
    '.kmzLPrompt{margin:0;font-size:16px;font-weight:800;color:#f8fafc;line-height:1.5}',
    '.kmzLOptGrid{display:grid;gap:9px}',
    '.kmzLOptBtn{width:100%;display:flex;align-items:flex-start;gap:10px;text-align:left;min-height:50px;padding:11px 14px;border-radius:10px;border:1px solid var(--line,#4a6085);background:var(--panel-2,#1a2740);color:#f4f7ff;font:inherit;font-size:15.5px;font-weight:700;cursor:pointer;transition:all .14s}',
    '.kmzLOptBtn:hover:not(:disabled){border-color:#7dd3fc;background:rgba(56,189,248,.16)}',
    '.kmzLOptBtn.isLockedOpt{opacity:.48;cursor:not-allowed}',
    '.kmzLOptBtn.isPicked{border-color:#7dd3fc;background:rgba(56,189,248,.24);box-shadow:0 0 0 2px rgba(125,211,252,.22)}',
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
    '.kmzLFeedback{padding:14px 16px;border-radius:12px;display:grid;gap:6px;border:1px solid rgba(148,163,184,.35);background:rgba(30,41,59,.85)}',
    '.kmzLFeedback.isHit{border-color:rgba(34,197,94,.6);background:rgba(20,83,45,.32)}',
    '.kmzLFeedback.isMiss{border-color:rgba(244,63,94,.6);background:rgba(136,19,55,.28)}',
    '.kmzLFeedback.isInfo{border-color:rgba(125,211,252,.55);background:rgba(12,74,110,.28)}',
    '.kmzLFeedbackTitle{font-size:16px;font-weight:900;color:#f8fafc}',
    '.kmzLRevealWord{margin:0;font-size:16px;font-weight:900;color:#7dd3fc}',
    '.kmzLRevealEn{margin:0;font-size:16px;font-weight:700;color:#f8fafc;line-height:1.55}',
    '.kmzLRevealZh{margin:0;font-size:14px;color:#cbd5e1;line-height:1.5}',
    '.kmzLParaLine{margin:0;font-size:14px;font-weight:800;color:#86efac;line-height:1.5}',
    '.kmzLPhraseNote{margin:2px 0;padding:8px 11px;border-radius:8px;background:rgba(139,92,246,.18);border:1px solid rgba(196,181,253,.45);font-size:14px;font-weight:700;color:#ede9fe;line-height:1.55}',
    '.kmzLTip{margin:0;font-size:14px;color:#fde68a;line-height:1.55}',
    '.kmzLBtnRow{display:flex;flex-wrap:wrap;align-items:center;gap:10px}',
    '.kmzLSummaryBox{padding:18px;border-radius:12px;background:rgba(30,41,59,.78);border:1px solid rgba(125,211,252,.4);display:grid;gap:12px}',
    '.kmzLSummaryBox h4{margin:0;font-size:18px;color:#f8fafc}',
    '.kmzLWrongLine{margin:0;color:#fda4af;font-weight:700;line-height:1.55}',
    '.kmzLGoodLine{margin:0;color:#86efac;font-weight:700;line-height:1.55}',
    '.kmzLDictSent{padding:16px;border-radius:12px;background:rgba(30,41,59,.85);border:1px solid var(--line,#4a6085);font-size:18px;font-weight:700;line-height:2.1;color:#f8fafc}',
    '.kmzLDictSlot{display:inline-flex;align-items:center;justify-content:center;min-width:110px;padding:3px 12px;margin:0 4px;border-radius:8px;border:2px dashed #7dd3fc;background:rgba(15,23,42,.85);color:#94a3b8;font:inherit;font-size:17px;font-weight:900;cursor:pointer;vertical-align:baseline;transition:transform .12s,border-color .12s,background .12s,box-shadow .12s}',
    '.kmzLDictSlot.isFilled{border-style:solid;color:#7dd3fc;background:rgba(56,189,248,.16)}',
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
    '.kmzLScoreBanner{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;border-radius:12px;background:rgba(34,197,94,.16);border:1px solid rgba(34,197,94,.5)}',
    '.kmzLScoreNum{font-size:17px;font-weight:900;color:#dcfce7}',
    '.kmzLQPanel{display:grid;gap:12px}',
    '.kmzLPartTag{font-size:13px;font-weight:900;color:#7dd3fc;letter-spacing:.03em}',
    '.kmzLScriptBox,.kmzLNoteBox{padding:12px 14px;border-radius:10px;background:rgba(30,41,59,.78);border:1px solid rgba(148,163,184,.3);display:grid;gap:8px}',
    '.kmzLScriptHead{font-size:13px;font-weight:900;color:#7dd3fc}',
    '.kmzLNoteList{margin:0;padding-left:20px;display:grid;gap:4px;font-size:14.5px;color:#e2e8f0;line-height:1.5}',
    '.kmzLTurnRow{width:100%;display:flex;align-items:flex-start;gap:10px;text-align:left;padding:8px 10px;border-radius:8px;border:1px solid transparent;background:rgba(15,23,42,.55);color:inherit;font:inherit;cursor:pointer}',
    '.kmzLTurnRow:hover{border-color:#7dd3fc}',
    '.kmzLTurnRow.isSpeaking{border-color:#fbbf24;background:rgba(251,191,36,.14)}',
    '.kmzLSpeakerChip{flex:0 0 auto;font-size:12px;font-weight:900;padding:3px 8px;border-radius:999px;white-space:nowrap}',
    '.kmzLSpeakerChip.isFemale{background:rgba(244,114,182,.2);color:#fbcfe8;border:1px solid rgba(244,114,182,.45)}',
    '.kmzLSpeakerChip.isMale{background:rgba(56,189,248,.2);color:#bae6fd;border:1px solid rgba(56,189,248,.45)}',
    '.kmzLTurnTxt{display:grid;gap:2px;min-width:0}',
    '.kmzLNavFooter{padding-top:8px;border-top:1px solid rgba(148,163,184,.2);justify-content:space-between}',
    '.kmzLCtrlGrid{display:grid;gap:8px}',
    '.kmzLMicBox{padding:12px 14px;border-radius:12px;background:rgba(30,41,59,.72);border:1px solid rgba(148,163,184,.32);display:grid;gap:8px}',
    '.kmzLMicMeter{height:10px;border-radius:999px;background:rgba(15,23,42,.85);overflow:hidden;border:1px solid rgba(148,163,184,.25)}',
    '.kmzLMicFill{height:100%;width:0%;background:linear-gradient(90deg,#22c55e,#38bdf8);transition:width .07s linear}',
    '.kmzLMicSec{font-size:13.5px;font-weight:800;color:#86efac}',
    '.kmzLEchoList{display:grid;gap:8px}',
    '.kmzLEchoCard{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:10px;padding:10px 12px;border-radius:10px;border:1px solid var(--line,#4a6085);background:var(--panel-2,#1a2740)}',
    '.kmzLEchoCard.isDoneCard{border-color:rgba(34,197,94,.55);background:rgba(20,83,45,.22)}',
    '.kmzLEchoCard.isSpeaking{border-color:#fbbf24;box-shadow:0 0 0 2px rgba(251,191,36,.3)}',
    '.kmzLEchoBody{display:grid;gap:3px;min-width:0}',
    '.kmzLEchoTop{font-size:12.5px;font-weight:900;color:#94a3b8}',
    '.kmzLFinishBar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding-top:10px;border-top:1px solid rgba(148,163,184,.25)}',
    '.kmzLBadge.isPassedBadge{background:rgba(34,197,94,.22);border-color:rgba(74,222,128,.6);color:#bbf7d0}',
    '.kmzLRTitleStrip{display:grid;gap:3px;padding:10px 14px;border-radius:10px;background:rgba(30,41,59,.65);border:1px solid rgba(148,163,184,.25)}',
    '.kmzLREnTitle{font-size:17px;font-weight:900;color:#e0f2fe;line-height:1.35}',
    '.kmzLRZhTitle{font-size:13.5px;font-weight:700;color:#94a3b8}',
    '.kmzLRSubRow{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}',
    '.kmzLRSubTabs{display:flex;flex-wrap:wrap;gap:8px}',
    '.kmzLRSubBtn{min-height:42px;padding:8px 16px;border-radius:10px;border:1px solid var(--line,#4a6085);background:rgba(15,23,42,.72);color:#cbd5e1;font:inherit;font-size:15px;font-weight:800;cursor:pointer;transition:all .14s}',
    '.kmzLRSubBtn.isActive{border-color:#7dd3fc;background:rgba(56,189,248,.22);color:#ffffff;box-shadow:0 0 0 2px rgba(125,211,252,.2)}',
    '.kmzLWarnBox{padding:11px 14px;border-radius:10px;border:1px solid rgba(251,191,36,.55);background:rgba(120,53,15,.35);color:#fef3c7;font-size:14px;font-weight:700;line-height:1.5}',
    '.kmzLInspectBar{padding:9px 13px;border-radius:9px;border:1px solid rgba(125,211,252,.5);background:rgba(12,74,110,.38);color:#e0f2fe;font-size:14px;font-weight:800;line-height:1.45}',
    '.kmzLRParaLabel{font-size:13px;font-weight:900;color:#7dd3fc;letter-spacing:.04em;margin-top:4px}',
    '.kmzLRSentList{display:grid;gap:10px}',
    '.kmzLRSentCard{padding:13px 15px;border-radius:12px;border:1px solid var(--line,#4a6085);background:var(--panel-2,#1a2740);display:grid;gap:8px;transition:border-color .15s,box-shadow .15s}',
    '.kmzLRSentCard.isDoneCard{border-color:rgba(34,197,94,.55);background:rgba(20,83,45,.2)}',
    '.kmzLRSentCard.isSpeaking{border-color:#fbbf24;box-shadow:0 0 0 2px rgba(251,191,36,.32)}',
    '.kmzLRSentTop{display:flex;align-items:center;justify-content:space-between;gap:8px}',
    '.kmzLRSentNum{font-size:12.5px;font-weight:900;color:#94a3b8}',
    '.kmzLRSentScore{font-size:13px;font-weight:900;padding:2px 9px;border-radius:999px}',
    '.kmzLRSentScore.isPass{background:rgba(34,197,94,.22);color:#86efac;border:1px solid rgba(74,222,128,.5)}',
    '.kmzLRSentScore.isRetry{background:rgba(244,63,94,.2);color:#fda4af;border:1px solid rgba(251,113,133,.5)}',
    '.kmzLRSentEn{font-size:17.5px;font-weight:700;line-height:1.75;color:#f8fafc}',
    '.kmzLRLiveHeard{padding:8px 11px;border-radius:8px;background:rgba(15,23,42,.82);border:1px solid rgba(244,63,94,.55);color:#fecdd3;font-size:14px;font-weight:700;line-height:1.45}',
    '.kmzLRecStopBtn{min-height:46px;padding:10px 18px;border-radius:10px;border:1px solid #fb7185;background:linear-gradient(135deg,#e11d48,#f43f5e);color:#ffffff;font:inherit;font-size:16px;font-weight:900;cursor:pointer;box-shadow:0 0 0 3px rgba(244,63,94,.28)}',
    '.kmzLRFullTicker{padding:10px 14px;border-radius:10px;background:rgba(15,23,42,.9);border:1px solid rgba(244,63,94,.55);color:#fecdd3;font-size:14.5px;font-weight:700;line-height:1.5}',
    '.kmzLRFullPassage{padding:16px 18px;border-radius:12px;background:rgba(30,41,59,.76);border:1px solid var(--line,#4a6085);display:grid;gap:14px}',
    '.kmzLRFullParaBlock{display:grid;gap:6px}',
    '.kmzLRFullParaEn{margin:0;font-size:18px;font-weight:700;line-height:1.95;color:#f8fafc}',
    '.kmzLRFullParaZh{margin:0;font-size:14px;line-height:1.65;color:#94a3b8;padding-left:10px;border-left:2px solid rgba(148,163,184,.35)}',
    '.kmzLWordHit{color:#86efac}',
    '.kmzLWordMiss{display:inline;padding:1px 4px;margin:0 1px;border:0;border-bottom:2px solid #fb7185;border-radius:4px;background:rgba(244,63,94,.24);color:#ffe4e6;font:inherit;font-weight:900;cursor:pointer;line-height:inherit}',
    '.kmzLWordMiss:hover{background:rgba(244,63,94,.42)}',
    '.kmzLMissChip{min-height:36px;padding:5px 12px;border-radius:999px;border:1px solid rgba(251,113,133,.6);background:rgba(244,63,94,.18);color:#ffe4e6;font:inherit;font-size:14.5px;font-weight:800;cursor:pointer}',
    '.kmzLMissChip:hover{background:rgba(244,63,94,.34)}',
    '.kmzLAzureBox{padding:14px 16px;border-radius:12px;background:linear-gradient(135deg,rgba(99,102,241,.16),rgba(14,165,233,.12));border:1px solid rgba(165,180,252,.45);display:grid;gap:10px}',
    '.kmzLAzureHead{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}',
    '.kmzLAzureTitle{font-size:15.5px;font-weight:900;color:#e0e7ff}',
    '.kmzLAzurePill{font-size:12.5px;font-weight:800;padding:3px 10px;border-radius:999px;background:rgba(15,23,42,.65);border:1px solid rgba(148,163,184,.4);color:#cbd5e1}',
    '.kmzLAzurePill.isReady{border-color:rgba(74,222,128,.55);color:#bbf7d0;background:rgba(20,83,45,.35)}',
    '.kmzLAzLockHint{padding:9px 12px;border-radius:9px;background:rgba(15,23,42,.68);border:1px dashed rgba(165,180,252,.5);color:#e0e7ff;font-size:13.5px;font-weight:700;line-height:1.5}',
    '.kmzLAzureBtn{min-height:44px;padding:9px 16px;border-radius:10px;border:1px solid #a5b4fc;background:linear-gradient(135deg,#4f46e5,#6366f1);color:#ffffff;font:inherit;font-size:15px;font-weight:900;cursor:pointer;transition:filter .14s}',
    '.kmzLAzureBtn:hover:not(:disabled){filter:brightness(1.1)}',
    '.kmzLAzureBtn:disabled{opacity:.5;cursor:not-allowed}',
    '.kmzLAzMetrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}',
    '.kmzLAzMetricCard{padding:10px;border-radius:10px;background:rgba(15,23,42,.78);border:1px solid rgba(148,163,184,.28);display:grid;gap:4px;text-align:center}',
    '.kmzLAzMetricLbl{font-size:12.5px;font-weight:800;color:#cbd5e1}',
    '.kmzLAzMetricVal{font-size:20px;font-weight:900;color:#f8fafc}',
    '.kmzLAzMetricVal.isGood{color:#4ade80}',
    '.kmzLAzMetricVal.isMid{color:#fbbf24}',
    '.kmzLAzMetricVal.isLow{color:#fb7185}',
    '.kmzLAzDiag{padding:10px 12px;border-radius:10px;background:rgba(15,23,42,.72);border:1px solid rgba(165,180,252,.35);display:grid;gap:5px;font-size:14px;font-weight:700;color:#e0e7ff;line-height:1.5}',
    '.kmzLAzWordsFlow{display:flex;flex-wrap:wrap;gap:6px;padding:10px 12px;border-radius:10px;background:rgba(15,23,42,.68);border:1px solid rgba(148,163,184,.25)}',
    '.kmzLAzW{padding:3px 8px;border-radius:7px;border:1px solid transparent;font:inherit;font-size:15px;font-weight:800;cursor:pointer}',
    '.kmzLAzW.isHit{background:rgba(34,197,94,.16);border-color:rgba(74,222,128,.35);color:#bbf7d0}',
    '.kmzLAzW.isWarn{background:rgba(245,158,11,.22);border-color:rgba(251,191,36,.6);color:#fef3c7}',
    '.kmzLAzW.isMiss{background:rgba(244,63,94,.24);border-color:rgba(251,113,133,.65);color:#ffe4e6}',
    '@media(max-width:680px){.kmzLAzMetrics{grid-template-columns:repeat(2,minmax(0,1fr))}}',
    '@media(max-width:680px){.kmzLCard{padding:12px}.kmzLDictSent{font-size:16px}.kmzLEchoCard{grid-template-columns:auto minmax(0,1fr)}.kmzLEchoCard .kmzLSpeedBtn{grid-column:1/-1;justify-self:end}}'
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
