(function () {
  var LISTEN_PROG_KEY = 'kmz-g1-listen-prog-v2';
  var INDEX_CACHE = null;
  var UNIT_CACHE = {};
  var BATCH_SIZE = 5;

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
      vocab: { reviewed: false, starred: [] },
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
      vocab: Object.assign(base.vocab, p.vocab || {}),
      step1: Object.assign(base.step1, p.step1 || {}),
      step2: Object.assign(base.step2, p.step2 || {}),
      step3: Object.assign(base.step3, p.step3 || {}),
      step4: Object.assign(base.step4, p.step4 || {})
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

    var passedAll = (s1.doneCount >= 5 && s2.doneCount >= 5 && s3.doneCount >= 5 && s4.doneCount >= 5);
    if (passedAll) prog.completed = true;

    b.saveProgress(stu, unitId, {
      reviewDone: !!(prog.vocab && prog.vocab.reviewed) || (s1.doneCount >= 5),
      reviewMin: elapsedMin,
      reviewAccuracy: overallAcc,
      examDone: totalDone >= 5,
      examScore: totalDone > 0 ? overallAcc : null,
      correctCount: totalHit,
      totalCount: totalDone,
      clearDone: !!prog.completed,
      answers: {
        s1: s1.doneCount || 0,
        s2: s2.doneCount || 0,
        s3: s3.doneCount || 0,
        s4: s4.doneCount || 0
      },
      wrongIds: [],
      unknownVocab: mergedUnknown,
      errorReasons: {
        listeningV2: {
          s1Done: s1.doneCount || 0, s1Hit: s1.hitCount || 0,
          s2Done: s2.doneCount || 0, s2Hit: s2.hitCount || 0,
          s3Done: s3.doneCount || 0, s3Hit: s3.hitCount || 0,
          s4Done: s4.doneCount || 0, s4Hit: s4.hitCount || 0
        }
      },
      takeaway: '挖空 ' + (s1.doneCount || 0) + '/20｜判意 ' + (s2.doneCount || 0) + '/20｜回答 ' + (s3.doneCount || 0) + '/20｜聽寫 ' + (s4.doneCount || 0) + '/20'
    }).catch(function () {});
  }

  function hydrateRecord(missionId, rec) {
    if (!missionId || missionId.indexOf('G1-L') !== 0 || !rec) return;
    var prog = getUnitProg(missionId);
    var v2 = rec.errorReasons && rec.errorReasons.listeningV2;
    if (v2) {
      prog.step1.doneCount = Math.max(prog.step1.doneCount || 0, Number(v2.s1Done) || 0);
      prog.step1.hitCount = Math.max(prog.step1.hitCount || 0, Number(v2.s1Hit) || 0);
      prog.step2.doneCount = Math.max(prog.step2.doneCount || 0, Number(v2.s2Done) || 0);
      prog.step2.hitCount = Math.max(prog.step2.hitCount || 0, Number(v2.s2Hit) || 0);
      prog.step3.doneCount = Math.max(prog.step3.doneCount || 0, Number(v2.s3Done) || 0);
      prog.step3.hitCount = Math.max(prog.step3.hitCount || 0, Number(v2.s3Hit) || 0);
      prog.step4.doneCount = Math.max(prog.step4.doneCount || 0, Number(v2.s4Done) || 0);
      prog.step4.hitCount = Math.max(prog.step4.hitCount || 0, Number(v2.s4Hit) || 0);
    }
    if (rec.clearDone) prog.completed = true;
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

  // === Shared Audio Engine ===
  var audioEl = null;
  var seqToken = 0;
  var seqTimers = [];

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

  function speakTTS(text, rate, onEnd) {
    try {
      if (!window.speechSynthesis || !text) {
        if (onEnd) onEnd();
        return;
      }
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      u.rate = rate || 0.95;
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
      if (opts.fallbackText) speakTTS(opts.fallbackText, opts.rate || 1.0, done);
      else done();
    };
    var p = a.play();
    if (p && typeof p.catch === 'function') {
      p.catch(function () {
        if (myToken !== seqToken) return;
        if (opts.fallbackText) speakTTS(opts.fallbackText, opts.rate || 1.0, done);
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
        if (pauseMs > 0) {
          seqTimers.push(window.setTimeout(next, pauseMs));
        } else {
          next();
        }
      }
      a.src = src;
      a.playbackRate = opts.rate || 1.0;
      a.onended = afterItem;
      a.onerror = function () {
        if (myToken !== seqToken) return;
        if (item.fallbackText) speakTTS(item.fallbackText, opts.rate || 1.0, afterItem);
        else afterItem();
      };
      var p = a.play();
      if (p && typeof p.catch === 'function') {
        p.catch(function () {
          if (myToken !== seqToken) return;
          if (item.fallbackText) speakTTS(item.fallbackText, opts.rate || 1.0, afterItem);
          else afterItem();
        });
      }
    }
    next();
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
    stopAudio();
  }

  // === Render Listening Folder List (Inside 高一起航 -> 聽力練習) ===
  function renderUnitList(container) {
    container.replaceChildren();
    container.appendChild(el('p', 'kmzSGNotice', '正在載入高一聽力練習清單…'));

    loadIndex().then(function (idx) {
      container.replaceChildren();

      var intro = el('div', 'kmzLIntroBox');
      intro.appendChild(el('div', 'kmzLIntroTitle', '🎧 高一純聽力特訓｜50 字片語先背 ＋ 4 大關卡各 20 題'));
      intro.appendChild(el('p', 'kmzLIntroSub', idx.subtitle || '每回先背 50 個單字與片語，再依序挑戰：1.拖曳挖空 → 2.聽句判立場 → 3.聽句找回答 → 4.整句聽寫抓漏（每做 5 題可自由決定是否續做！）'));
      container.appendChild(intro);

      var grid = el('div', 'unitTabs unitIndex kmzG1FolderGrid');
      (idx.units || []).forEach(function (unit) {
        var prog = getUnitProg(unit.id);
        var doneTotal = (prog.step1.doneCount || 0) + (prog.step2.doneCount || 0) + (prog.step3.doneCount || 0) + (prog.step4.doneCount || 0);
        var btn = el('button', 'kmzG1FolderItem kmzLUnitItem' + (unit.ready ? ' isReady' : ' isPending'));
        btn.type = 'button';

        var left = el('div', 'kmzLUnitMain');
        left.appendChild(el('span', 'kmzG1FolderLabel', unit.label));
        left.appendChild(el('span', 'kmzLUnitMeta', unit.relatedReading + ' · 50 字詞＋80 題聽力題庫'));
        btn.appendChild(left);

        var right = el('div', 'kmzLUnitRight');
        if (prog.completed) {
          right.appendChild(el('span', 'kmzG1FolderPassTag', '✓ 四關皆達標（' + doneTotal + '/80 題）'));
        } else if (doneTotal > 0) {
          right.appendChild(el('span', 'kmzG1FolderPassTag isVocabOnly', '已練 ' + doneTotal + ' / 80 題'));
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

      container.appendChild(el('p', 'kmzLBottomNote', '💡 戴耳機就能練，不需要開口！每關題庫 20 題，每完成 5 題就會問你「要不要再做 5 題」，照自己的節奏練最有效。'));
    }).catch(function () {
      container.replaceChildren();
      container.appendChild(el('p', 'emptyFolderNote', '聽力清單載入失敗，請重新整理頁面。'));
    });
  }

  // === Main 5-Stage Listening Window (0: 50 Vocab/Phrases, 1: Cloze, 2: Stance, 3: Response, 4: Full Dictation) ===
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
      view.body.appendChild(el('p', 'kmzSGNotice', '正在載入本回 50 個單字片語與 80 題聽力題庫…'));

      loadUnit(unitId).then(function (unit) {
        if (view.heading) view.heading.textContent = unit.label;
        var prog = getUnitProg(unit.id);
        var isTeacher = !!(b.isTeacherPreview && b.isTeacherPreview());
        var activeStep = 0; // Start at Step 0: 50 Vocab & Phrases warm-up!
        var rate = 1.0;

        // Warm-up vocab UI state
        var vFilter = 'all'; // 'all' | 'word' | 'phrase' | 'star'
        var vHideZh = false;
        var vAutoPlaying = false;
        var vActiveId = '';

        // Batch-5 state helper per step (1..4)
        function makeStepNav(initialIdx) {
          return { idx: initialIdx || 0, checkpoint: false };
        }
        var nav1 = makeStepNav(Math.min(prog.step1.doneCount || 0, 19));
        var nav2 = makeStepNav(Math.min(prog.step2.doneCount || 0, 19));
        var nav3 = makeStepNav(Math.min(prog.step3.doneCount || 0, 19));
        var nav4 = makeStepNav(Math.min(prog.step4.doneCount || 0, 19));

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
              stopAudio();
              activeStep = cfg.nextStepNum;
              renderAll();
            });
            row.appendChild(goNext);
          } else {
            var finishBtn = el('button', 'kmzG1EnterReadBtn', '🎉 完成存檔並回聽力清單');
            finishBtn.type = 'button';
            finishBtn.addEventListener('click', function () {
              stopAudio();
              prog.completed = true;
              saveUnitProg(unit.id, prog, true);
              b.openG1CleanFolders('push', 'g1', 'listening');
            });
            row.appendChild(finishBtn);
          }
          doneBox.appendChild(row);
          box.appendChild(doneBox);
        }

        function renderAll() {
          view.body.replaceChildren();
          var shell = el('div', 'kmzLShell');

          // Top 5-stage bar + speed selector
          var topRow = el('div', 'kmzLTopRow');
          var stepBar = el('div', 'kmzLStepBar');
          var stepsMeta = [
            { n: 0, title: '📚 50字詞預習', done: !!prog.vocab.reviewed },
            { n: 1, title: '1. 拖曳挖空 (' + (prog.step1.doneCount || 0) + '/20)', done: (prog.step1.doneCount || 0) >= 5 },
            { n: 2, title: '2. 聽句判意 (' + (prog.step2.doneCount || 0) + '/20)', done: (prog.step2.doneCount || 0) >= 5 },
            { n: 3, title: '3. 聽句找回答 (' + (prog.step3.doneCount || 0) + '/20)', done: (prog.step3.doneCount || 0) >= 5 },
            { n: 4, title: '4. 整句聽寫 (' + (prog.step4.doneCount || 0) + '/20)', done: (prog.step4.doneCount || 0) >= 5 }
          ];
          stepsMeta.forEach(function (sm) {
            var sb = el('button', 'kmzLStepBtn' + (activeStep === sm.n ? ' isActive' : '') + (sm.done ? ' isDone' : ''), (sm.done ? '✓ ' : '') + sm.title);
            sb.type = 'button';
            sb.addEventListener('click', function () {
              stopAudio();
              vAutoPlaying = false;
              activeStep = sm.n;
              renderAll();
            });
            stepBar.appendChild(sb);
          });
          topRow.appendChild(stepBar);

          var speedGroup = el('div', 'kmzLSpeedGroup');
          speedGroup.appendChild(el('span', 'kmzLSpeedLabel', '語速'));
          [0.75, 0.85, 1.0].forEach(function (r) {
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
          var bank = unit.vocabBank || [];
          var starred = prog.vocab.starred || [];
          var wordsCnt = bank.filter(function (x) { return x.type === 'word'; }).length;
          var phrCnt = bank.filter(function (x) { return x.type === 'phrase'; }).length;

          var header = el('div', 'kmzLCardHead');
          header.appendChild(el('h3', 'kmzLCardTitle', '📚 暖身背單字＋片語（共 ' + bank.length + ' 個：' + wordsCnt + ' 單字 ＋ ' + phrCnt + ' 片語）'));
          var startBtn = el('button', 'kmzG1EnterReadBtn', '背好了 → 進入第 1 關：拖曳挖空 →');
          startBtn.type = 'button';
          startBtn.addEventListener('click', function () {
            stopAudio();
            vAutoPlaying = false;
            prog.vocab.reviewed = true;
            saveUnitProg(unit.id, prog, false);
            activeStep = 1;
            renderAll();
          });
          header.appendChild(startBtn);
          box.appendChild(header);

          // Filter & controls bar
          var bar = el('div', 'kmzLVocabBar');
          var fRow = el('div', 'kmzLBtnRow');
          [
            { id: 'all', label: '全部 (' + bank.length + ')' },
            { id: 'word', label: '單字 (' + wordsCnt + ')' },
            { id: 'phrase', label: '片語 (' + phrCnt + ')' },
            { id: 'star', label: '⭐ 不熟標記 (' + starred.length + ')' }
          ].forEach(function (f) {
            var fb = el('button', 'kmzLSpeedBtn' + (vFilter === f.id ? ' isActive' : ''), f.label);
            fb.type = 'button';
            fb.addEventListener('click', function () {
              vFilter = f.id;
              renderAll();
            });
            fRow.appendChild(fb);
          });

          var cRow = el('div', 'kmzLBtnRow');
          var filtered = bank.filter(function (it) {
            if (vFilter === 'word') return it.type === 'word';
            if (vFilter === 'phrase') return it.type === 'phrase';
            if (vFilter === 'star') return starred.indexOf(it.w) !== -1;
            return true;
          });

          var autoBtn = el('button', 'kmzLPlayBigBtn', vAutoPlaying ? '⏹ 停止輪播' : ('▶ 輪播聽這 ' + filtered.length + ' 個字音'));
          autoBtn.type = 'button';
          autoBtn.addEventListener('click', function () {
            if (vAutoPlaying) {
              stopAudio();
              vAutoPlaying = false;
              vActiveId = '';
              renderAll();
              return;
            }
            if (!filtered.length) return;
            stopAudio();
            vAutoPlaying = true;
            var myTok = seqToken;
            var i = 0;
            function nextV() {
              if (!vAutoPlaying || myTok !== seqToken || i >= filtered.length) {
                vAutoPlaying = false;
                vActiveId = '';
                renderAll();
                return;
              }
              var curV = filtered[i++];
              vActiveId = curV.id;
              box.querySelectorAll('.kmzLVCard').forEach(function (n) {
                n.classList.toggle('isSpeaking', n.dataset.vid === curV.id);
              });
              speakTTS(curV.w + '. ' + curV.ex, rate, function () {
                if (!vAutoPlaying || myTok !== seqToken) return;
                seqTimers.push(window.setTimeout(nextV, 550));
              });
            }
            autoBtn.textContent = '⏹ 停止輪播';
            nextV();
          });

          var hideBtn = el('button', 'kmzLSpeedBtn' + (vHideZh ? ' isActive' : ''), vHideZh ? '👁️ 顯示中文解釋' : '🙈 遮住中文自我測驗');
          hideBtn.type = 'button';
          hideBtn.addEventListener('click', function () {
            vHideZh = !vHideZh;
            renderAll();
          });
          cRow.append(autoBtn, hideBtn);
          bar.append(fRow, cRow);
          box.appendChild(bar);

          if (!filtered.length) {
            box.appendChild(el('p', 'kmzSGNotice', '目前還沒有標記不熟的字詞，點卡片右上角 ☆ 就能收藏進來複習喔！'));
            return;
          }

          var grid = el('div', 'kmzLVGrid');
          filtered.forEach(function (it, idx) {
            var isStar = starred.indexOf(it.w) !== -1;
            var card = el('div', 'kmzLVCard' + (it.type === 'phrase' ? ' isPhrase' : '') + (vActiveId === it.id ? ' isSpeaking' : ''));
            card.dataset.vid = it.id;

            var top = el('div', 'kmzLVTop');
            var titleWrap = el('div', 'kmzLVWordRow');
            titleWrap.appendChild(el('span', 'kmzLVNum', String(idx + 1)));
            titleWrap.appendChild(el('strong', 'kmzLVWord', it.w));
            titleWrap.appendChild(el('span', 'kmzLVPos', it.pos));
            if (it.type === 'phrase') titleWrap.appendChild(el('span', 'kmzLVPhrTag', '片語'));

            var starBtn = el('button', 'kmzLVStarBtn' + (isStar ? ' isOn' : ''), isStar ? '★ 不熟' : '☆ 標記');
            starBtn.type = 'button';
            starBtn.addEventListener('click', function () {
              var posIdx = prog.vocab.starred.indexOf(it.w);
              if (posIdx === -1) prog.vocab.starred.push(it.w);
              else prog.vocab.starred.splice(posIdx, 1);
              saveUnitProg(unit.id, prog, false);
              renderAll();
            });
            top.append(titleWrap, starBtn);
            card.appendChild(top);

            var zhEl = el('div', 'kmzLVZh' + (vHideZh ? ' isMasked' : ''), vHideZh ? '（點此偷看中文解釋）' : it.zh);
            if (vHideZh) {
              zhEl.addEventListener('click', function () {
                zhEl.classList.remove('isMasked');
                zhEl.textContent = it.zh;
              });
            }
            card.appendChild(zhEl);

            if (it.colloc) card.appendChild(el('div', 'kmzLVColloc', '🔗 搭配：' + it.colloc));
            var exBox = el('div', 'kmzLVEx');
            exBox.appendChild(el('div', 'kmzLVExEn', it.ex));
            if (!vHideZh && it.exZh) exBox.appendChild(el('div', 'kmzLVExZh', it.exZh));
            card.appendChild(exBox);

            var act = el('div', 'kmzLBtnRow');
            var spW = el('button', 'kmzLSpeedBtn', '🔊 聽字詞');
            spW.type = 'button';
            spW.addEventListener('click', function () {
              vAutoPlaying = false;
              stopAudio();
              speakTTS(it.w, rate);
            });
            var spE = el('button', 'kmzLSpeedBtn', '🔊 聽例句');
            spE.type = 'button';
            spE.addEventListener('click', function () {
              vAutoPlaying = false;
              stopAudio();
              speakTTS(it.ex, rate);
            });
            act.append(spW, spE);
            card.appendChild(act);
            grid.appendChild(card);
          });
          box.appendChild(grid);
        }

        // ==========================================
        // STEP 1: Drag-and-Drop Cloze (20 Qs, 5-Q batches)
        // ==========================================
        function renderStep1Cloze(box) {
          var items = unit.step1_cloze || [];
          var header = el('div', 'kmzLCardHead');
          header.appendChild(el('h3', 'kmzLCardTitle', '🔍 第 1 關｜拖曳挖空精聽（題庫 20 題・每 5 題一組）'));
          var headRight = el('div', 'kmzLHeadRight');
          var modeToggle = el('button', 'kmzLSpeedBtn' + (s1Typing ? ' isActive' : ''), s1Typing ? '⌨️ 打字模式（切回拖曳）' : '✋ 拖曳字塊（切換打字）');
          modeToggle.type = 'button';
          modeToggle.addEventListener('click', function () {
            s1Typing = !s1Typing;
            renderAll();
          });
          var inBatch = (nav1.idx % BATCH_SIZE) + 1;
          headRight.append(modeToggle, el('span', 'kmzLBadge', '本組第 ' + inBatch + '/5 題｜總第 ' + Math.min(nav1.idx + 1, items.length) + '/' + items.length + ' 題'));
          header.appendChild(headRight);
          box.appendChild(header);

          if (nav1.checkpoint || nav1.idx >= items.length) {
            renderCheckpointCard(box, {
              stepName: '第 1 關（拖曳挖空）',
              completedInStep: Math.min(nav1.idx, items.length),
              total: items.length,
              hitCount: prog.step1.hitCount || 0,
              onMore: function (nextIdx) { resetS1For(nextIdx); renderAll(); },
              nextStepNum: 2,
              nextStepLabel: '進入第 2 關：聽句判立場與意思 →'
            });
            return;
          }

          var cur = items[nav1.idx];
          var blanks = [];
          (cur.tokens || []).forEach(function (tk) { if (typeof tk === 'object' && tk.blank) blanks.push(tk.blank); });
          var isDone = s1Status === 'solved' || s1Status === 'revealed';

          var audioBar = el('div', 'kmzLAudioHero');
          var playBtn = el('button', 'kmzLPlayBigBtn', '🔊 播放本句');
          playBtn.type = 'button';
          playBtn.addEventListener('click', function () {
            playBtn.classList.add('isPlaying');
            playClip(cur.audio, { rate: rate, fallbackText: cur.text, onEnd: function () { playBtn.classList.remove('isPlaying'); } });
          });
          var slowBtn = el('button', 'kmzG1NavBtn', '🐢 慢速 0.85x');
          slowBtn.type = 'button';
          slowBtn.addEventListener('click', function () {
            playClip(cur.audio, { rate: 0.85, fallbackText: cur.text });
          });
          audioBar.append(playBtn, slowBtn);
          box.appendChild(audioBar);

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
              var slotBtn = el('button', 'kmzLDictSlot' + (val ? ' isFilled' : ''), val || ('拖到空格 ' + (slotIndex + 1)));
              slotBtn.type = 'button';
              if (stFlag === 'hit') slotBtn.classList.add('isHit');
              else if (stFlag === 'miss') slotBtn.classList.add('isMiss');
              if (isDone) {
                slotBtn.disabled = true;
              } else {
                slotBtn.title = val ? '點一下可清空，或直接拖新字蓋掉' : '將下方字塊拖曳到此格';
                slotBtn.addEventListener('click', function () {
                  if (s1Sel[slotIndex]) {
                    s1Sel[slotIndex] = '';
                    s1SlotSt[slotIndex] = '';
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
            if (targetIdx < 0 || targetIdx >= blanks.length || isDone) return;
            s1Sel[targetIdx] = word;
            s1SlotSt[targetIdx] = '';
            renderAll();
          }

          if (!s1Typing && !isDone) {
            var bankWrap = el('div', 'kmzLChoiceBank');
            bankWrap.appendChild(el('span', 'kmzLBankLabel', '✋ 把字塊「拖曳」進上方空格（重複拖新字可直接蓋掉；輕點字塊也可快填）：'));
            var bankRow = el('div', 'kmzLChipRow');
            (cur.choices || []).forEach(function (ch) {
              var used = s1Sel.indexOf(ch) !== -1;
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
                    var missPos = s1SlotSt.indexOf('miss');
                    var emptyPos = s1Sel.indexOf('');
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

          function recordS1(didPass) {
            prog.step1.results[cur.id] = didPass;
            var dc = Object.keys(prog.step1.results).length;
            var hc = 0;
            Object.keys(prog.step1.results).forEach(function (k) { if (prog.step1.results[k]) hc++; });
            prog.step1.doneCount = dc;
            prog.step1.hitCount = hc;
            saveUnitProg(unit.id, prog, ((nav1.idx + 1) % BATCH_SIZE === 0));
          }

          if (!isDone) {
            if (s1Status === 'retry') {
              var retryHint = el('div', 'kmzLFeedback isMiss');
              retryHint.appendChild(el('div', 'kmzLFeedbackTitle', '🔄 還有紅框空格不對喔！先不公布答案，再重聽一次並拖新字蓋掉試試！'));
              retryHint.appendChild(el('p', 'kmzLTip', '💡 引導：點上方「🐢 慢速 0.85x」仔細辨別紅框那格的發音與尾音。'));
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
            var hitBatchEnd = (nextNum % BATCH_SIZE === 0) || (nextNum >= items.length);
            var nxtBtn = el('button', 'kmzG1EnterReadBtn', hitBatchEnd ? '看本組 5 題結果 →' : '下一題 →');
            nxtBtn.type = 'button';
            nxtBtn.addEventListener('click', function () {
              stopAudio();
              if (hitBatchEnd) {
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
          header.appendChild(el('h3', 'kmzLCardTitle', '🧠 第 2 關｜聽整句判立場與意思（題庫 20 題・每 5 題一組）'));
          var inBatch = (nav2.idx % BATCH_SIZE) + 1;
          header.appendChild(el('span', 'kmzLBadge', '本組第 ' + inBatch + '/5 題｜總第 ' + Math.min(nav2.idx + 1, items.length) + '/' + items.length + ' 題'));
          box.appendChild(header);

          if (nav2.checkpoint || nav2.idx >= items.length) {
            renderCheckpointCard(box, {
              stepName: '第 2 關（聽句判立場與意思）',
              completedInStep: Math.min(nav2.idx, items.length),
              total: items.length,
              hitCount: prog.step2.hitCount || 0,
              onMore: function (nextIdx) { resetS2For(nextIdx); renderAll(); },
              nextStepNum: 3,
              nextStepLabel: '進入第 3 關：聽一句找適當回答 →'
            });
            return;
          }

          var cur = items[nav2.idx];
          var locked = !isTeacher && !s2Played && !s2Picked;
          var audioBar = el('div', 'kmzLAudioHero');
          var playBtn = el('button', 'kmzLPlayBigBtn', '🔊 播放整句音檔');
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
              if (h && !s2Picked) h.textContent = '🎧 專心聽整句語氣與關鍵字，選出最符合的立場或意思（可重播）';
            }
            playBtn.classList.add('isPlaying');
            playClip(cur.audio, { rate: rate, fallbackText: cur.sentence, onEnd: function () { playBtn.classList.remove('isPlaying'); } });
          });
          var slowBtn = el('button', 'kmzG1NavBtn', '🐢 慢速 0.85x');
          slowBtn.type = 'button';
          slowBtn.addEventListener('click', function () {
            s2Played = true;
            box.querySelectorAll('.kmzLOptBtn').forEach(function (btnEl) {
              btnEl.disabled = false;
              btnEl.classList.remove('isLockedOpt');
            });
            playClip(cur.audio, { rate: 0.85, fallbackText: cur.sentence });
          });
          audioBar.append(playBtn, slowBtn, el('span', 'kmzLHideHint', s2Picked
            ? ('核心字詞：' + cur.targetWord)
            : (locked ? '👆 請先按播放音檔，聽完整句才能作答！' : '🎧 專心聽整句語氣與關鍵字，選出答案')));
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
              saveUnitProg(unit.id, prog, ((nav2.idx + 1) % BATCH_SIZE === 0));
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
            var hitBatchEnd = (nextNum % BATCH_SIZE === 0) || (nextNum >= items.length);
            var nxtBtn = el('button', 'kmzG1EnterReadBtn', hitBatchEnd ? '看本組 5 題結果 →' : '下一題 →');
            nxtBtn.type = 'button';
            nxtBtn.addEventListener('click', function () {
              stopAudio();
              if (hitBatchEnd) {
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
        // STEP 3: Listen & Respond (20 Qs, 5-Q batches, Blind/Visible Toggle)
        // ==========================================
        function renderStep3Response(box) {
          var items = unit.step3_response || [];
          var header = el('div', 'kmzLCardHead');
          header.appendChild(el('h3', 'kmzLCardTitle', '💬 第 3 關｜聽一句找適當回答（題庫 20 題・每 5 題一組）'));
          var headRight = el('div', 'kmzLHeadRight');
          var blindBtn = el('button', 'kmzLSpeedBtn' + (s3BlindOpts ? ' isActive' : ''), s3BlindOpts ? '🙈 無字選項（點此切換看選項）' : '👁️ 顯示選項文字（切回無字考場）');
          blindBtn.type = 'button';
          blindBtn.addEventListener('click', function () {
            s3BlindOpts = !s3BlindOpts;
            renderAll();
          });
          var inBatch = (nav3.idx % BATCH_SIZE) + 1;
          headRight.append(blindBtn, el('span', 'kmzLBadge', '本組第 ' + inBatch + '/5 題｜總第 ' + Math.min(nav3.idx + 1, items.length) + '/' + items.length + ' 題'));
          header.appendChild(headRight);
          box.appendChild(header);

          if (nav3.checkpoint || nav3.idx >= items.length) {
            renderCheckpointCard(box, {
              stepName: '第 3 關（聽句找適當回答）',
              completedInStep: Math.min(nav3.idx, items.length),
              total: items.length,
              hitCount: prog.step3.hitCount || 0,
              onMore: function (nextIdx) { resetS3For(nextIdx); renderAll(); },
              nextStepNum: 4,
              nextStepLabel: '進入第 4 關：整句聽寫抓漏 →'
            });
            return;
          }

          var cur = items[nav3.idx];
          var locked = !isTeacher && !s3Played && !s3Picked;
          var optNodes = {};
          var liveTag = el('span', 'kmzLLiveTag', s3Picked ? '可點題幹或各選項旁的 🔊 重聽對照！' : (locked ? '👆 先按左側播放本題，聽完再選出最自然的回答！' : '🎧 可點各選項右側 🔊 單獨重聽'));

          var hero = el('div', 'kmzLAudioHero');
          var playAllBtn = el('button', 'kmzLPlayBigBtn', '▶ 播放本題（題幹＋A～D）');
          playAllBtn.type = 'button';
          playAllBtn.addEventListener('click', function () {
            unlockS3();
            var seq = [{ key: 'STEM', audio: cur.stemAudio, fallbackText: cur.stem, pauseAfter: 500 }];
            cur.options.forEach(function (o) {
              seq.push({ key: o.key, audio: o.audio, fallbackText: o.key + '. ' + o.text, pauseAfter: 420 });
            });
            playSequence(seq, {
              rate: rate,
              onItemStart: function (i, it) {
                Object.keys(optNodes).forEach(function (k) { optNodes[k].classList.remove('isSpeaking'); });
                if (it.key === 'STEM') liveTag.textContent = '🔊 正在播放題幹…';
                else {
                  liveTag.textContent = '🔊 正在播放選項 (' + it.key + ')…';
                  if (optNodes[it.key]) optNodes[it.key].classList.add('isSpeaking');
                }
              },
              onDone: function () {
                Object.keys(optNodes).forEach(function (k) { optNodes[k].classList.remove('isSpeaking'); });
                liveTag.textContent = '✓ 播放完畢，請選出最適合的回答！';
              }
            });
          });
          var stemBtn = el('button', 'kmzG1NavBtn', '🔊 只重聽題幹');
          stemBtn.type = 'button';
          stemBtn.addEventListener('click', function () {
            unlockS3();
            liveTag.textContent = '🔊 重播題幹…';
            playClip(cur.stemAudio, { rate: rate, fallbackText: cur.stem, onEnd: function () { liveTag.textContent = '✓ 題幹播放完畢'; } });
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

          hero.append(playAllBtn, stemBtn, liveTag);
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
              bWrap.appendChild(el('div', 'kmzLOptTxt', '🎧 選項 (' + opt.key + ') — 專心聽音作答'));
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
              saveUnitProg(unit.id, prog, ((nav3.idx + 1) % BATCH_SIZE === 0));
              renderAll();
            });
            optNodes[opt.key] = ob;

            var earBtn = el('button', 'kmzLMiniEarBtn', '🔊');
            earBtn.type = 'button';
            earBtn.title = '單獨聽選項 ' + opt.key;
            earBtn.addEventListener('click', function (ev) {
              ev.stopPropagation();
              unlockS3();
              liveTag.textContent = '🔊 播放選項 (' + opt.key + ')…';
              playClip(opt.audio, { rate: rate, fallbackText: opt.key + '. ' + opt.text, onEnd: function () { liveTag.textContent = '✓ 選項 (' + opt.key + ') 播放完畢'; } });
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
            var hitBatchEnd = (nextNum % BATCH_SIZE === 0) || (nextNum >= items.length);
            var nxtBtn = el('button', 'kmzG1EnterReadBtn', hitBatchEnd ? '看本組 5 題結果 →' : '下一題 →');
            nxtBtn.type = 'button';
            nxtBtn.addEventListener('click', function () {
              stopAudio();
              if (hitBatchEnd) {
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
          header.appendChild(el('h3', 'kmzLCardTitle', '⌨️ 第 4 關｜整句聽寫抓漏（題庫 20 題・每 5 題一組）'));
          var inBatch = (nav4.idx % BATCH_SIZE) + 1;
          header.appendChild(el('span', 'kmzLBadge', '本組第 ' + inBatch + '/5 題｜總第 ' + Math.min(nav4.idx + 1, items.length) + '/' + items.length + ' 題'));
          box.appendChild(header);

          if (nav4.checkpoint || nav4.idx >= items.length) {
            renderCheckpointCard(box, {
              stepName: '第 4 關（整句聽寫抓漏）',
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
          var playBtn = el('button', 'kmzLPlayBigBtn', '🔊 播放整句（不限次重聽）');
          playBtn.type = 'button';
          playBtn.addEventListener('click', function () {
            s4Replays++;
            var rc = box.querySelector('.kmzLReplayCnt');
            if (rc) rc.textContent = '已聽 ' + s4Replays + ' 次｜可依自己節奏反覆重聽！';
            playBtn.classList.add('isPlaying');
            playClip(cur.audio, { rate: rate, fallbackText: cur.text, onEnd: function () { playBtn.classList.remove('isPlaying'); } });
          });
          var slow85 = el('button', 'kmzG1NavBtn', '🐢 0.85x');
          slow85.type = 'button';
          slow85.addEventListener('click', function () {
            s4Replays++;
            var rc = box.querySelector('.kmzLReplayCnt');
            if (rc) rc.textContent = '已聽 ' + s4Replays + ' 次｜可依自己節奏反覆重聽！';
            playClip(cur.audio, { rate: 0.85, fallbackText: cur.text });
          });
          var slow75 = el('button', 'kmzG1NavBtn', '🐌 0.75x 超慢');
          slow75.type = 'button';
          slow75.addEventListener('click', function () {
            s4Replays++;
            var rc = box.querySelector('.kmzLReplayCnt');
            if (rc) rc.textContent = '已聽 ' + s4Replays + ' 次｜可依自己節奏反覆重聽！';
            playClip(cur.audio, { rate: 0.75, fallbackText: cur.text });
          });
          var repSpan = el('span', 'kmzLLiveTag kmzLReplayCnt', '已聽 ' + s4Replays + ' 次｜可依自己節奏反覆重聽！');
          audioBar.append(playBtn, slow85, slow75, repSpan);
          box.appendChild(audioBar);

          // Input area
          var ta = el('textarea', 'kmzLFullInput');
          ta.rows = 3;
          ta.value = s4Typed;
          ta.placeholder = '把你聽到的整句英文打在這裡（不用在意大小寫與標點符號，漏掉的字檢查時系統會幫你標出位置）…';
          ta.autocomplete = 'off';
          ta.spellcheck = false;
          ta.disabled = isDone;
          ta.addEventListener('input', function () {
            s4Typed = ta.value;
          });
          box.appendChild(ta);

          // Non-spoiling visual clue strip when retrying!
          if (s4Status === 'retry' && s4Eval) {
            var clueBox = el('div', 'kmzLFeedback isMiss');
            var summaryParts = [];
            if (s4Eval.missCount > 0) summaryParts.push('漏聽 ' + s4Eval.missCount + ' 個字');
            if (s4Eval.wrongCount > 0) summaryParts.push('聽錯／拼錯 ' + s4Eval.wrongCount + ' 處');
            clueBox.appendChild(el('div', 'kmzLFeedbackTitle', '🔄 目前聽對 ' + s4Eval.hitCount + ' / ' + s4Eval.totalWords + ' 字（' + (summaryParts.join('、') || '還差一點') + '）— 先不公布答案，再重聽補齊！'));

            var flow = el('div', 'kmzLClueFlow');
            s4Eval.clues.forEach(function (cl) {
              if (cl.kind === 'hit') {
                flow.appendChild(el('span', 'kmzLClueHit', cl.word));
              } else if (cl.kind === 'missing') {
                var mask = s4ShowInitials
                  ? (cl.firstLetter + '_'.repeat(Math.max(1, cl.expectedLen - 1)))
                  : '漏了 1 字';
                flow.appendChild(el('span', 'kmzLClueMiss', mask));
              } else if (cl.kind === 'wrong') {
                var hintTail = s4ShowInitials
                  ? (' → ' + cl.firstLetter + '_'.repeat(Math.max(1, cl.expectedLen - 1)))
                  : '（再聽一次）';
                flow.appendChild(el('span', 'kmzLClueWrong', '❌ ' + cl.typed + hintTail));
              } else if (cl.kind === 'extra') {
                flow.appendChild(el('span', 'kmzLClueWrong', '多打了：' + cl.typed));
              }
            });
            clueBox.appendChild(flow);
            if (cur.hint) clueBox.appendChild(el('p', 'kmzLTip', '💡 不破梗引導：' + cur.hint));
            box.appendChild(clueBox);
          }

          function recordS4(didPass) {
            prog.step4.results[cur.id] = didPass;
            var dc = Object.keys(prog.step4.results).length;
            var hc = 0;
            Object.keys(prog.step4.results).forEach(function (k) { if (prog.step4.results[k]) hc++; });
            prog.step4.doneCount = dc;
            prog.step4.hitCount = hc;
            saveUnitProg(unit.id, prog, ((nav4.idx + 1) % BATCH_SIZE === 0));
          }

          if (!isDone) {
            var actRow = el('div', 'kmzLBtnRow');
            var chkBtn = el('button', 'kmzG1EnterReadBtn', s4Status === 'retry' ? '✓ 再檢查一次' : '✓ 檢查整句');
            chkBtn.type = 'button';
            chkBtn.addEventListener('click', function () {
              if (!s4Typed.trim()) return;
              s4Attempts++;
              s4Eval = evaluateDictation(cur.text, s4Typed);
              if (s4Eval.allPerfect) {
                s4Status = 'solved';
                recordS4(true);
              } else {
                s4Status = 'retry';
              }
              renderAll();
            });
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
            var hitBatchEnd = (nextNum % BATCH_SIZE === 0) || (nextNum >= items.length);
            var nxtBtn = el('button', 'kmzG1EnterReadBtn', hitBatchEnd ? '看本組 5 題結果 →' : '下一題 →');
            nxtBtn.type = 'button';
            nxtBtn.addEventListener('click', function () {
              stopAudio();
              if (hitBatchEnd) {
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
    '.kmzLAudioHero{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:12px 14px;border-radius:12px;background:rgba(30,41,59,.8);border:1px solid rgba(125,211,252,.35)}',
    '.kmzLPlayBigBtn{min-height:46px;padding:10px 18px;border-radius:10px;border:1px solid #38bdf8;background:linear-gradient(135deg,#0284c7,#0ea5e9);color:#ffffff;font:inherit;font-size:16px;font-weight:900;cursor:pointer;transition:transform .12s,filter .15s}',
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
    '.kmzLVocabBar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:10px;background:rgba(30,41,59,.72);border:1px solid rgba(148,163,184,.25)}',
    '.kmzLVGrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}',
    '.kmzLVCard{padding:12px 14px;border-radius:12px;border:1px solid var(--line,#4a6085);background:var(--panel-2,#1a2740);display:grid;gap:6px}',
    '.kmzLVCard.isPhrase{border-color:rgba(167,139,250,.5);background:linear-gradient(135deg,rgba(30,27,75,.72),rgba(26,39,64,.9))}',
    '.kmzLVCard.isSpeaking{border-color:#fbbf24!important;box-shadow:0 0 0 2px rgba(251,191,36,.35)}',
    '.kmzLVTop{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}',
    '.kmzLVWordRow{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}',
    '.kmzLVNum{font-size:11.5px;font-weight:900;color:#94a3b8;padding:1px 6px;border-radius:6px;background:rgba(15,23,42,.6)}',
    '.kmzLVWord{font-size:18px;font-weight:900;color:#7dd3fc}',
    '.kmzLVPos{font-size:12px;font-weight:800;color:#94a3b8}',
    '.kmzLVPhrTag{font-size:11.5px;font-weight:900;padding:2px 7px;border-radius:999px;background:rgba(139,92,246,.28);border:1px solid rgba(196,181,253,.5);color:#ede9fe}',
    '.kmzLVStarBtn{flex:0 0 auto;min-height:30px;padding:3px 9px;border-radius:999px;border:1px solid rgba(148,163,184,.4);background:rgba(15,23,42,.65);color:#cbd5e1;font:inherit;font-size:12px;font-weight:800;cursor:pointer}',
    '.kmzLVStarBtn.isOn{border-color:#fbbf24;background:rgba(245,158,11,.22);color:#fde68a}',
    '.kmzLVZh{font-size:15.5px;font-weight:800;color:#f8fafc}',
    '.kmzLVZh.isMasked{color:#fde68a;font-size:13.5px;cursor:pointer;text-decoration:underline dotted}',
    '.kmzLVColloc{font-size:13px;font-weight:700;color:#c4b5fd}',
    '.kmzLVEx{padding:8px 10px;border-radius:8px;background:rgba(15,23,42,.6);display:grid;gap:2px}',
    '.kmzLVExEn{font-size:14px;font-weight:700;color:#e2e8f0;line-height:1.45}',
    '.kmzLVExZh{font-size:13px;color:#94a3b8;line-height:1.45}',
    '.kmzLFullInput{width:100%;padding:14px;border-radius:12px;border:2px solid #7dd3fc;background:#0b1220;color:#f8fafc;font:inherit;font-size:17.5px;font-weight:700;line-height:1.6;resize:vertical}',
    '.kmzLFullInput:disabled{opacity:.65}',
    '.kmzLClueFlow{display:flex;flex-wrap:wrap;gap:6px;padding:10px 12px;border-radius:10px;background:rgba(15,23,42,.75);border:1px solid rgba(148,163,184,.25)}',
    '.kmzLClueHit{padding:3px 9px;border-radius:7px;background:rgba(34,197,94,.2);border:1px solid rgba(74,222,128,.45);color:#bbf7d0;font-size:15px;font-weight:800}',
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
