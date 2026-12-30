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
      step3: { done: false, submitted: false, answers: {}, correct: 0, total: 7, wrongIds: [] },
      step4: { done: false, doneIds: [], speakSec: 0 },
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
    var examTotal = Number(s3.total) || 7;
    var examHit = Number(s3.correct) || 0;
    var examScore = s3.submitted ? Math.round((examHit / examTotal) * 100) : null;
    var elapsedMin = Math.max(1, Math.round(((Date.now() - (prog.startedAt || Date.now())) / 60000)));
    if (elapsedMin > 45) elapsedMin = 12;

    b.saveProgress(stu, unitId, {
      reviewDone: !!(s1.done && s2.done),
      reviewMin: elapsedMin,
      reviewAccuracy: revAcc,
      examDone: !!s3.submitted,
      examScore: examScore,
      correctCount: examHit,
      totalCount: examTotal,
      clearDone: !!prog.completed,
      answers: s3.answers || {},
      wrongIds: s3.wrongIds || [],
      unknownVocab: Array.isArray(s1.wrongWords) ? s1.wrongWords : [],
      errorReasons: {
        listening: {
          step1Done: !!s1.done,
          step2Done: !!s2.done,
          step4Done: !!s4.done,
          speakSec: Math.round(Number(s4.speakSec) || 0)
        }
      },
      takeaway: prog.completed ? ('聽力練習完成｜開口 ' + Math.round(Number(s4.speakSec) || 0) + ' 秒') : ''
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
      if (extra.step4Done) prog.step4.done = true;
      if (extra.speakSec) prog.step4.speakSec = Math.max(prog.step4.speakSec || 0, Number(extra.speakSec) || 0);
    }
    if (rec.examDone) {
      prog.step3.done = true;
      prog.step3.submitted = true;
      prog.step3.correct = Number(rec.correctCount) || 0;
      prog.step3.total = Number(rec.totalCount) || 7;
      if (rec.answers && Object.keys(rec.answers).length) prog.step3.answers = rec.answers;
      if (Array.isArray(rec.wrongIds)) prog.step3.wrongIds = rec.wrongIds.slice();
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

  function cleanupAll() {
    stopAudio();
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
        } else if (prog.step3 && prog.step3.submitted) {
          var sc = Math.round(((prog.step3.correct || 0) / (prog.step3.total || 7)) * 100);
          right.appendChild(el('span', 'kmzG1FolderPassTag isVocabOnly', '實戰 ' + sc + ' 分'));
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
        else if (prog.step1.done && prog.step2.done && !prog.step3.submitted) activeStep = 3;
        else if (prog.step3.submitted && !prog.completed) activeStep = 4;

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
        var s3TabIdx = 0;
        var s3RevealTeacher = false;
        var s4Mode = 'echo'; // 'echo' | 'shadow'
        var s4TextMode = 'blind'; // 'blind' | 'zh' | 'en'
        var s4ActiveIdx = -1;
        var s4StatusMsg = '';
        var s4MicErr = '';
        var s4MicLevel = 0;
        var s4AutoRunning = false;

        // Flatten Step 3 items into 7 navigable questions
        var s3Items = [];
        (unit.step3_quiz.partB || []).forEach(function (q, i) {
          s3Items.push({ kind: 'B', code: 'B' + (i + 1), q: q });
        });
        (unit.step3_quiz.partC || []).forEach(function (q, i) {
          s3Items.push({ kind: 'C', code: 'C' + (i + 1), q: q });
        });
        var pd = unit.step3_quiz.partD;
        if (pd && pd.questions) {
          pd.questions.forEach(function (q, i) {
            s3Items.push({ kind: 'D', code: 'D' + (i + 1), q: q, partD: pd });
          });
        }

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
            { n: 3, title: '3. 無字實戰', done: !!prog.step3.submitted },
            { n: 4, title: '4. 遮字覆誦', done: !!prog.completed }
          ];
          stepsMeta.forEach(function (sm) {
            var sb = el('button', 'kmzLStepBtn' + (activeStep === sm.n ? ' isActive' : '') + (sm.done ? ' isDone' : ''), (sm.done ? '✓ ' : '') + sm.title);
            sb.type = 'button';
            sb.addEventListener('click', function () {
              stopAudio();
              s4AutoRunning = false;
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
            var go3 = el('button', 'kmzG1EnterReadBtn', '進入第 3 關：無字實戰測驗 →');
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

        // === STEP 3: Blind Exam Simulation (Part B / C / D) ===
        function renderStep3(box) {
          var submitted = !!prog.step3.submitted;
          var showKey = submitted || s3RevealTeacher;

          var header = el('div', 'kmzLCardHead');
          header.appendChild(el('h3', 'kmzLCardTitle', '🎧 第 3 關｜高一英聽實戰（Part B 無字對答 ＋ Part C 男女對話 ＋ Part D 短講）'));
          if (isTeacher && !submitted) {
            var tBtn = el('button', 'kmzLSpeedBtn' + (s3RevealTeacher ? ' isActive' : ''), s3RevealTeacher ? '👁️ 隱藏解析（學生視角）' : '👩‍🏫 教師直接看原稿與解析');
            tBtn.type = 'button';
            tBtn.addEventListener('click', function () {
              s3RevealTeacher = !s3RevealTeacher;
              renderAll();
            });
            header.appendChild(tBtn);
          }
          box.appendChild(header);

          if (submitted) {
            var sc = Math.round(((prog.step3.correct || 0) / s3Items.length) * 100);
            var banner = el('div', 'kmzLScoreBanner');
            banner.appendChild(el('span', 'kmzLScoreNum', '實戰成績：' + sc + ' 分（' + prog.step3.correct + ' / ' + s3Items.length + ' 題）'));
            var go4 = el('button', 'kmzG1EnterReadBtn', '進入第 4 關：遮字覆誦收尾 →');
            go4.type = 'button';
            go4.addEventListener('click', function () {
              stopAudio();
              activeStep = 4;
              renderAll();
            });
            var redo3 = el('button', 'kmzG1NavBtn', '重做本關');
            redo3.type = 'button';
            redo3.addEventListener('click', function () {
              stopAudio();
              prog.step3.submitted = false;
              prog.step3.answers = {};
              prog.step3.correct = 0;
              prog.step3.wrongIds = [];
              s3TabIdx = 0;
              saveUnitProg(unit.id, prog, false);
              renderAll();
            });
            var bActs = el('div', 'kmzLBtnRow');
            bActs.append(redo3, go4);
            banner.appendChild(bActs);
            box.appendChild(banner);
          }

          // Question Tabs (B1 B2 B3 C1 C2 D1 D2)
          var tabs = el('div', 'kmzG1QTabs');
          s3Items.forEach(function (it, idx) {
            var picked = prog.step3.answers[it.q.id];
            var cls = 'kmzG1QTab';
            if (idx === s3TabIdx) cls += ' isActive';
            if (submitted) {
              cls += picked === it.q.answer ? ' isHit' : ' isMiss';
            } else if (picked) {
              cls += ' isAnswered';
            }
            var tb = el('button', cls, it.code);
            tb.type = 'button';
            tb.addEventListener('click', function () {
              stopAudio();
              s3TabIdx = idx;
              renderAll();
            });
            tabs.appendChild(tb);
          });
          box.appendChild(tabs);

          var curItem = s3Items[s3TabIdx];
          var q = curItem.q;
          var picked = prog.step3.answers[q.id] || '';

          var qCard = el('div', 'kmzLQPanel');
          qCard.appendChild(el('div', 'kmzLPartTag', q.partLabel || (curItem.partD && curItem.partD.partLabel) || ''));

          // --- PART B: Blind Options ---
          if (curItem.kind === 'B') {
            var liveStatus = el('span', 'kmzLLiveTag', '點擊播放會依序唸出：題幹 → (A) → (B) → (C) → (D)');
            var optBtnNodes = {};
            var playAllB = el('button', 'kmzLPlayBigBtn', '▶ 播放本題（題幹＋A～D）');
            playAllB.type = 'button';
            playAllB.addEventListener('click', function () {
              var seq = [{ key: 'STEM', audio: q.stemAudio, fallbackText: q.stem, pauseAfter: 500 }];
              q.options.forEach(function (o) {
                seq.push({ key: o.key, audio: o.audio, fallbackText: o.key + '. ' + o.text, pauseAfter: 420 });
              });
              playSequence(seq, {
                rate: rate,
                onItemStart: function (i, item) {
                  Object.keys(optBtnNodes).forEach(function (k) { optBtnNodes[k].classList.remove('isSpeaking'); });
                  if (item.key === 'STEM') {
                    liveStatus.textContent = '🔊 正在播放題幹…';
                  } else {
                    liveStatus.textContent = '🔊 正在播放選項 (' + item.key + ')…';
                    if (optBtnNodes[item.key]) optBtnNodes[item.key].classList.add('isSpeaking');
                  }
                },
                onDone: function () {
                  Object.keys(optBtnNodes).forEach(function (k) { optBtnNodes[k].classList.remove('isSpeaking'); });
                  liveStatus.textContent = '✓ 播放完畢，請點選答案（可點各選項 🔊 單獨重聽）';
                }
              });
            });
            var playStemBtn = el('button', 'kmzG1NavBtn', '🔊 只重聽題幹');
            playStemBtn.type = 'button';
            playStemBtn.addEventListener('click', function () {
              liveStatus.textContent = '🔊 重播題幹…';
              playClip(q.stemAudio, {
                rate: rate,
                fallbackText: q.stem,
                onEnd: function () { liveStatus.textContent = '✓ 題幹播放完畢'; }
              });
            });
            var hero = el('div', 'kmzLAudioHero');
            hero.append(playAllB, playStemBtn, liveStatus);
            qCard.appendChild(hero);

            if (showKey) {
              var stemBox = el('div', 'kmzLScriptBox');
              stemBox.appendChild(el('p', 'kmzLRevealEn', '題幹：' + q.stem));
              stemBox.appendChild(el('p', 'kmzLRevealZh', q.stemZh));
              qCard.appendChild(stemBox);
            } else {
              qCard.appendChild(el('p', 'kmzLHideHint', '🙈 模擬真實考場：交卷前不顯示題幹與四個選項文字，請純用耳朵選！'));
            }

            var optsWrap = el('div', 'kmzLOptGrid');
            q.options.forEach(function (opt) {
              var row = el('div', 'kmzLBlindRow');
              var cls = 'kmzLOptBtn';
              if (showKey) {
                if (opt.key === q.answer) cls += ' isHit';
                else if (picked === opt.key) cls += ' isMiss';
              } else if (picked === opt.key) {
                cls += ' isPicked';
              }
              var ob = el('button', cls);
              ob.type = 'button';
              ob.disabled = submitted;
              ob.appendChild(el('span', 'kmzLOptKey', opt.key));
              var txtWrap = el('div', 'kmzLOptBody');
              if (showKey) {
                txtWrap.appendChild(el('div', 'kmzLOptTxt', opt.text));
                txtWrap.appendChild(el('div', 'kmzLOptZh', opt.zh));
                if (opt.trap) txtWrap.appendChild(el('div', 'kmzLTrapTag', '⚠️ ' + opt.trap));
              } else {
                txtWrap.appendChild(el('div', 'kmzLOptTxt', '🎧 選項 (' + opt.key + ') — 聽音作答'));
              }
              ob.appendChild(txtWrap);
              ob.addEventListener('click', function () {
                if (submitted) return;
                prog.step3.answers[q.id] = opt.key;
                saveUnitProg(unit.id, prog, false);
                renderAll();
              });
              optBtnNodes[opt.key] = ob;

              var earBtn = el('button', 'kmzLMiniEarBtn', '🔊');
              earBtn.type = 'button';
              earBtn.title = '單獨重聽選項 ' + opt.key;
              earBtn.addEventListener('click', function (ev) {
                ev.stopPropagation();
                liveStatus.textContent = '🔊 重聽選項 (' + opt.key + ')…';
                playClip(opt.audio, {
                  rate: rate,
                  fallbackText: opt.key + '. ' + opt.text,
                  onEnd: function () { liveStatus.textContent = '✓ 選項 (' + opt.key + ') 播放完畢'; }
                });
              });

              row.append(ob, earBtn);
              optsWrap.appendChild(row);
            });
            qCard.appendChild(optsWrap);
          }

          // --- PART C: Dual-Voice Dialogue ---
          if (curItem.kind === 'C') {
            var spStatus = el('span', 'kmzLLiveTag', '👩 女聲 ＋ 👨 男聲雙聲道自然對話');
            var turnNodes = [];
            var playDlg = el('button', 'kmzLPlayBigBtn', '▶ 播放男女對話');
            playDlg.type = 'button';
            playDlg.addEventListener('click', function () {
              var seq = (q.turns || []).map(function (t) {
                return { speaker: t.speaker, audio: t.audio, fallbackText: t.text, pauseAfter: 360 };
              });
              if (q.questionAudio) {
                seq.push({ speaker: 'Q', audio: q.questionAudio, fallbackText: 'Question: ' + q.question, pauseAfter: 0 });
              }
              playSequence(seq, {
                rate: rate,
                onItemStart: function (i, item) {
                  turnNodes.forEach(function (n) { n.classList.remove('isSpeaking'); });
                  if (item.speaker === 'W') spStatus.textContent = '👩 女聲說話中…';
                  else if (item.speaker === 'M') spStatus.textContent = '👨 男聲說話中…';
                  else spStatus.textContent = '🎙️ 播放問題…';
                  if (turnNodes[i]) turnNodes[i].classList.add('isSpeaking');
                },
                onDone: function () {
                  turnNodes.forEach(function (n) { n.classList.remove('isSpeaking'); });
                  spStatus.textContent = '✓ 對話播放完畢，請選擇答案';
                }
              });
            });
            var playQBtn = el('button', 'kmzG1NavBtn', '🔊 重聽問題');
            playQBtn.type = 'button';
            playQBtn.addEventListener('click', function () {
              playClip(q.questionAudio, { rate: rate, fallbackText: q.question });
            });
            var heroC = el('div', 'kmzLAudioHero');
            heroC.append(playDlg, playQBtn, spStatus);
            qCard.appendChild(heroC);

            if (showKey) {
              var scriptC = el('div', 'kmzLScriptBox');
              scriptC.appendChild(el('div', 'kmzLScriptHead', '📜 對話原文（點任一句可單獨重聽）'));
              (q.turns || []).forEach(function (t) {
                var line = el('button', 'kmzLTurnRow');
                line.type = 'button';
                line.appendChild(el('span', 'kmzLSpeakerChip ' + (t.speaker === 'M' ? 'isMale' : 'isFemale'), t.speaker === 'M' ? '👨 M' : '👩 W'));
                var tx = el('div', 'kmzLTurnTxt');
                tx.appendChild(el('div', 'kmzLRevealEn', t.text));
                tx.appendChild(el('div', 'kmzLRevealZh', t.zh));
                line.appendChild(tx);
                line.addEventListener('click', function () {
                  playClip(t.audio, { rate: rate, fallbackText: t.text });
                });
                turnNodes.push(line);
                scriptC.appendChild(line);
              });
              qCard.appendChild(scriptC);
            } else {
              qCard.appendChild(el('p', 'kmzLHideHint', '🙈 作答時隱藏對話文字（注意轉折詞 Actually / Close / However），交卷後可逐句點聽！'));
            }

            qCard.appendChild(el('p', 'kmzLPrompt', 'Q: ' + q.question + (showKey && q.questionZh ? ('（' + q.questionZh + '）') : '')));
            var optsC = el('div', 'kmzLOptGrid');
            q.options.forEach(function (opt) {
              var cls = 'kmzLOptBtn';
              if (showKey) {
                if (opt.key === q.answer) cls += ' isHit';
                else if (picked === opt.key) cls += ' isMiss';
              } else if (picked === opt.key) {
                cls += ' isPicked';
              }
              var ob = el('button', cls);
              ob.type = 'button';
              ob.disabled = submitted;
              ob.appendChild(el('span', 'kmzLOptKey', opt.key));
              var body = el('div', 'kmzLOptBody');
              body.appendChild(el('div', 'kmzLOptTxt', opt.text));
              if (showKey && opt.trap) body.appendChild(el('div', 'kmzLTrapTag', '⚠️ ' + opt.trap));
              ob.appendChild(body);
              ob.addEventListener('click', function () {
                if (submitted) return;
                prog.step3.answers[q.id] = opt.key;
                saveUnitProg(unit.id, prog, false);
                renderAll();
              });
              optsC.appendChild(ob);
            });
            qCard.appendChild(optsC);
          }

          // --- PART D: Mini-Talk ---
          if (curItem.kind === 'D') {
            var pdObj = curItem.partD;
            var dStatus = el('span', 'kmzLLiveTag', '共 ' + pdObj.sentences.length + ' 句口語短講（共 2 題：D1、D2）');
            var sentNodes = [];
            var playTalk = el('button', 'kmzLPlayBigBtn', '▶ 播放口語短講（6 句）');
            playTalk.type = 'button';
            playTalk.addEventListener('click', function () {
              var seq = pdObj.sentences.map(function (s) {
                return { audio: s.audio, fallbackText: s.text, pauseAfter: 360 };
              });
              playSequence(seq, {
                rate: rate,
                onItemStart: function (i) {
                  sentNodes.forEach(function (n) { n.classList.remove('isSpeaking'); });
                  dStatus.textContent = '🔊 播放短講第 ' + (i + 1) + ' / ' + pdObj.sentences.length + ' 句…';
                  if (sentNodes[i]) sentNodes[i].classList.add('isSpeaking');
                },
                onDone: function () {
                  sentNodes.forEach(function (n) { n.classList.remove('isSpeaking'); });
                  dStatus.textContent = '✓ 短講播放完畢，請作答';
                }
              });
            });
            var playDQ = el('button', 'kmzG1NavBtn', '🔊 聽本題題目');
            playDQ.type = 'button';
            playDQ.addEventListener('click', function () {
              playClip(q.questionAudio, { rate: rate, fallbackText: q.question });
            });
            var heroD = el('div', 'kmzLAudioHero');
            heroD.append(playTalk, playDQ, dStatus);
            qCard.appendChild(heroD);

            if (pdObj.noteHints && pdObj.noteHints.length) {
              var noteBox = el('div', 'kmzLNoteBox');
              noteBox.appendChild(el('div', 'kmzLScriptHead', '📝 聽前抓重點筆記提示（先看提示再聽短講！）'));
              var ul = el('ul', 'kmzLNoteList');
              pdObj.noteHints.forEach(function (h) { ul.appendChild(el('li', '', h)); });
              noteBox.appendChild(ul);
              qCard.appendChild(noteBox);
            }

            if (showKey) {
              var scriptD = el('div', 'kmzLScriptBox');
              scriptD.appendChild(el('div', 'kmzLScriptHead', '📜 短講原文（點任一句可單獨重聽）'));
              pdObj.sentences.forEach(function (s, si) {
                var row = el('button', 'kmzLTurnRow');
                row.type = 'button';
                row.appendChild(el('span', 'kmzLSpeakerChip isFemale', 'S' + (si + 1)));
                var tx = el('div', 'kmzLTurnTxt');
                tx.appendChild(el('div', 'kmzLRevealEn', s.text));
                tx.appendChild(el('div', 'kmzLRevealZh', s.zh));
                row.appendChild(tx);
                row.addEventListener('click', function () {
                  playClip(s.audio, { rate: rate, fallbackText: s.text });
                });
                sentNodes.push(row);
                scriptD.appendChild(row);
              });
              qCard.appendChild(scriptD);
            }

            qCard.appendChild(el('p', 'kmzLPrompt', 'Q: ' + q.question + (showKey && q.questionZh ? ('（' + q.questionZh + '）') : '')));
            var optsD = el('div', 'kmzLOptGrid');
            q.options.forEach(function (opt) {
              var cls = 'kmzLOptBtn';
              if (showKey) {
                if (opt.key === q.answer) cls += ' isHit';
                else if (picked === opt.key) cls += ' isMiss';
              } else if (picked === opt.key) {
                cls += ' isPicked';
              }
              var ob = el('button', cls);
              ob.type = 'button';
              ob.disabled = submitted;
              ob.appendChild(el('span', 'kmzLOptKey', opt.key));
              var body = el('div', 'kmzLOptBody');
              body.appendChild(el('div', 'kmzLOptTxt', opt.text));
              if (showKey && opt.trap) body.appendChild(el('div', 'kmzLTrapTag', '⚠️ ' + opt.trap));
              ob.appendChild(body);
              ob.addEventListener('click', function () {
                if (submitted) return;
                prog.step3.answers[q.id] = opt.key;
                saveUnitProg(unit.id, prog, false);
                renderAll();
              });
              optsD.appendChild(ob);
            });
            qCard.appendChild(optsD);
          }

          if (showKey) {
            var exp = el('div', 'kmzLFeedback ' + (!submitted ? 'isInfo' : (picked === q.answer ? 'isHit' : 'isMiss')));
            var expTitle = !submitted
              ? ('👩‍🏫 正解：(' + q.answer + ')')
              : (picked === q.answer ? '✅ 答對了！' : ('❌ 正確答案是 (' + q.answer + ')'));
            exp.appendChild(el('div', 'kmzLFeedbackTitle', expTitle));
            if (q.paraphrase) exp.appendChild(el('p', 'kmzLParaLine', '🎯 換句話說對應：' + q.paraphrase));
            if (q.explanation) exp.appendChild(el('p', 'kmzLTip', q.explanation));
            qCard.appendChild(exp);
          }

          // Footer navigation & submit
          var navRow = el('div', 'kmzLBtnRow kmzLNavFooter');
          if (s3TabIdx > 0) {
            var prevQ = el('button', 'kmzG1NavBtn', '← 上一題');
            prevQ.type = 'button';
            prevQ.addEventListener('click', function () {
              stopAudio();
              s3TabIdx--;
              renderAll();
            });
            navRow.appendChild(prevQ);
          }
          if (s3TabIdx + 1 < s3Items.length) {
            var nextQ = el('button', 'kmzG1StartQuizBtn', '下一題（' + s3Items[s3TabIdx + 1].code + '）→');
            nextQ.type = 'button';
            nextQ.addEventListener('click', function () {
              stopAudio();
              s3TabIdx++;
              renderAll();
            });
            navRow.appendChild(nextQ);
          }
          if (!submitted) {
            var ansCount = 0;
            s3Items.forEach(function (it) { if (prog.step3.answers[it.q.id]) ansCount++; });
            var subBtn = el('button', 'kmzG1EnterReadBtn', '交卷看成績與解析（已答 ' + ansCount + '/' + s3Items.length + '）');
            subBtn.type = 'button';
            subBtn.disabled = ansCount < s3Items.length;
            subBtn.addEventListener('click', function () {
              stopAudio();
              var hit = 0;
              var wrongIds = [];
              s3Items.forEach(function (it) {
                if (prog.step3.answers[it.q.id] === it.q.answer) hit++;
                else wrongIds.push(it.code);
              });
              prog.step3.submitted = true;
              prog.step3.done = true;
              prog.step3.correct = hit;
              prog.step3.total = s3Items.length;
              prog.step3.wrongIds = wrongIds;
              saveUnitProg(unit.id, prog, true);
              s3TabIdx = 0;
              renderAll();
            });
            navRow.appendChild(subBtn);
          }
          qCard.appendChild(navRow);
          box.appendChild(qCard);
        }

        // === STEP 4: Echo / Shadowing + Local Mic Compare ===
        function renderStep4(box) {
          var sents = (unit.step3_quiz.partD && unit.step3_quiz.partD.sentences) || [];
          var header = el('div', 'kmzLCardHead');
          header.appendChild(el('h3', 'kmzLCardTitle', '🗣️ 第 4 關｜遮字覆誦＆跟讀收尾（把耳朵反應速度拉上來）'));
          header.appendChild(el('span', 'kmzLBadge', '已完成 ' + (prog.step4.doneIds || []).length + ' / ' + sents.length + ' 句'));
          box.appendChild(header);

          // Controls: Mode + Text Visibility
          var ctrlBar = el('div', 'kmzLCtrlGrid');
          var modeGrp = el('div', 'kmzLBtnRow');
          [
            { id: 'echo', label: '🔁 停頓覆誦 Echo（推薦：播完停 3.5 秒開口唸）' },
            { id: 'shadow', label: '⚡ 同步跟讀 Shadowing（連續播放）' }
          ].forEach(function (m) {
            var bM = el('button', 'kmzLSpeedBtn' + (s4Mode === m.id ? ' isActive' : ''), m.label);
            bM.type = 'button';
            bM.addEventListener('click', function () {
              stopAudio();
              s4AutoRunning = false;
              s4Mode = m.id;
              renderAll();
            });
            modeGrp.appendChild(bM);
          });
          ctrlBar.appendChild(modeGrp);

          var visGrp = el('div', 'kmzLBtnRow');
          [
            { id: 'blind', label: '🙈 全盲聽（最練耳朵）' },
            { id: 'zh', label: '🇹🇼 只看中文提示' },
            { id: 'en', label: '🔤 顯示英文字幕' }
          ].forEach(function (v) {
            var bV = el('button', 'kmzLSpeedBtn' + (s4TextMode === v.id ? ' isActive' : ''), v.label);
            bV.type = 'button';
            bV.addEventListener('click', function () {
              s4TextMode = v.id;
              renderAll();
            });
            visGrp.appendChild(bV);
          });
          ctrlBar.appendChild(visGrp);
          box.appendChild(ctrlBar);

          // Mic & Local Recording Compare Bar ($0 browser-local)
          var micBox = el('div', 'kmzLMicBox');
          var micBtn = el('button', 'kmzG1StartQuizBtn', micState.active ? '🎙️ 麥克風偵測中（點此關閉）' : '🎙️ 開啟麥克風偵測開口');
          micBtn.type = 'button';
          var meterFill = el('div', 'kmzLMicFill');
          meterFill.style.width = s4MicLevel + '%';
          var secLabel = el('span', 'kmzLMicSec', '有效開口：' + Math.round(prog.step4.speakSec || 0) + ' 秒');

          micBtn.addEventListener('click', function () {
            if (micState.active) {
              stopMic();
              s4MicLevel = 0;
              renderAll();
              return;
            }
            s4MicErr = '';
            startMic(function (pct) {
              s4MicLevel = pct;
              meterFill.style.width = pct + '%';
            }, function (dt) {
              prog.step4.speakSec = (prog.step4.speakSec || 0) + dt;
              secLabel.textContent = '有效開口：' + Math.round(prog.step4.speakSec) + ' 秒';
            }).then(function () {
              renderAll();
            }).catch(function () {
              s4MicErr = '未取得麥克風權限（沒關係，仍可直接跟唸並點選每句完成打卡！）';
              renderAll();
            });
          });

          var meterWrap = el('div', 'kmzLMicMeter');
          meterWrap.appendChild(meterFill);

          // Local record-and-compare button
          var recBtn = el('button', 'kmzG1NavBtn', micState.recording ? '⏹ 停止錄音' : '⏺ 錄一句對比原音');
          recBtn.type = 'button';
          recBtn.addEventListener('click', function () {
            if (micState.recording && micState.recorder) {
              try { micState.recorder.stop(); } catch (e) {}
              return;
            }
            startMic(function (pct) {
              s4MicLevel = pct;
              meterFill.style.width = pct + '%';
            }, function (dt) {
              prog.step4.speakSec = (prog.step4.speakSec || 0) + dt;
              secLabel.textContent = '有效開口：' + Math.round(prog.step4.speakSec) + ' 秒';
            }).then(function () {
              if (typeof MediaRecorder === 'undefined' || !micState.stream) {
                s4MicErr = '此裝置不支援瀏覽器本機錄音回放。';
                renderAll();
                return;
              }
              micState.chunks = [];
              var rec = new MediaRecorder(micState.stream);
              micState.recorder = rec;
              micState.recording = true;
              rec.ondataavailable = function (ev) {
                if (ev.data && ev.data.size > 0) micState.chunks.push(ev.data);
              };
              rec.onstop = function () {
                micState.recording = false;
                if (micState.lastBlobUrl) {
                  try { URL.revokeObjectURL(micState.lastBlobUrl); } catch (e) {}
                }
                if (micState.chunks.length) {
                  var blob = new Blob(micState.chunks, { type: rec.mimeType || 'audio/webm' });
                  micState.lastBlobUrl = URL.createObjectURL(blob);
                }
                renderAll();
              };
              rec.start();
              renderAll();
            }).catch(function () {
              s4MicErr = '需要開啟麥克風才能使用本機錄音對比功能。';
              renderAll();
            });
          });

          var micRow = el('div', 'kmzLBtnRow');
          micRow.append(micBtn, recBtn);
          if (micState.lastBlobUrl) {
            var playMine = el('button', 'kmzG1EnterReadBtn', '▶ 聽我剛才的錄音');
            playMine.type = 'button';
            playMine.addEventListener('click', function () {
              stopAudio();
              var a = ensureAudio();
              a.src = micState.lastBlobUrl;
              a.playbackRate = 1.0;
              a.play().catch(function () {});
            });
            micRow.appendChild(playMine);
          }
          micBox.append(micRow, meterWrap, secLabel);
          if (s4MicErr) micBox.appendChild(el('p', 'kmzLTrapTag', s4MicErr));
          box.appendChild(micBox);

          // Auto-play all sentences button
          var autoRow = el('div', 'kmzLAudioHero');
          var autoBtn = el('button', 'kmzLPlayBigBtn', s4AutoRunning ? '⏹ 停止連續播放' : (s4Mode === 'echo' ? '▶ 從第 1 句開始自動停頓覆誦' : '▶ 從第 1 句連續同步跟讀'));
          autoBtn.type = 'button';
          var statusSpan = el('span', 'kmzLLiveTag', s4StatusMsg || '點下方任一句可單獨練習，或按左側按鈕一次跑完 6 句！');
          var sentCards = [];

          function markSentDone(sid) {
            if (prog.step4.doneIds.indexOf(sid) === -1) {
              prog.step4.doneIds.push(sid);
              if (prog.step4.doneIds.length >= sents.length) prog.step4.done = true;
              saveUnitProg(unit.id, prog, false);
            }
          }

          autoBtn.addEventListener('click', function () {
            if (s4AutoRunning) {
              stopAudio();
              s4AutoRunning = false;
              s4ActiveIdx = -1;
              s4StatusMsg = '已停止播放。';
              renderAll();
              return;
            }
            s4AutoRunning = true;
            var seq = sents.map(function (s) {
              return {
                id: s.id,
                audio: s.audio,
                fallbackText: s.text,
                pauseAfter: s4Mode === 'echo' ? 3600 : 350
              };
            });
            playSequence(seq, {
              rate: rate,
              onItemStart: function (i) {
                s4ActiveIdx = i;
                sentCards.forEach(function (c, ci) { c.classList.toggle('isSpeaking', ci === i); });
                statusSpan.textContent = '🔊 播放第 ' + (i + 1) + ' 句（仔細聽語調）…';
              },
              onItemPause: function (i, item, ms) {
                markSentDone(item.id);
                if (sentCards[i]) sentCards[i].classList.add('isDoneCard');
                if (s4Mode === 'echo' && ms >= 1000) {
                  statusSpan.textContent = '🎤 換你開口覆誦第 ' + (i + 1) + ' 句！（停頓 ' + (ms / 1000).toFixed(1) + ' 秒）';
                }
              },
              onDone: function () {
                s4AutoRunning = false;
                s4ActiveIdx = -1;
                s4StatusMsg = '🎉 6 句全部跟完一輪了！覺得順了就按下方「完成打卡」吧！';
                saveUnitProg(unit.id, prog, false);
                renderAll();
              }
            });
          });
          autoRow.append(autoBtn, statusSpan);
          box.appendChild(autoRow);

          // 6 Sentence Cards
          var list = el('div', 'kmzLEchoList');
          sents.forEach(function (s, idx) {
            var isDone = prog.step4.doneIds.indexOf(s.id) !== -1;
            var card = el('div', 'kmzLEchoCard' + (isDone ? ' isDoneCard' : '') + (s4ActiveIdx === idx ? ' isSpeaking' : ''));
            var playOne = el('button', 'kmzLMiniEarBtn', '🔊');
            playOne.type = 'button';
            playOne.title = '播放第 ' + (idx + 1) + ' 句';
            playOne.addEventListener('click', function () {
              s4AutoRunning = false;
              s4ActiveIdx = idx;
              sentCards.forEach(function (c, ci) { c.classList.toggle('isSpeaking', ci === idx); });
              statusSpan.textContent = '🔊 播放第 ' + (idx + 1) + ' 句…';
              playClip(s.audio, {
                rate: rate,
                fallbackText: s.text,
                onEnd: function () {
                  markSentDone(s.id);
                  card.classList.add('isDoneCard');
                  statusSpan.textContent = '🎤 換你開口覆誦第 ' + (idx + 1) + ' 句！';
                }
              });
            });

            var body = el('div', 'kmzLEchoBody');
            var topLine = el('div', 'kmzLEchoTop', '第 ' + (idx + 1) + ' 句' + (isDone ? ' ✓ 已跟讀' : ''));
            body.appendChild(topLine);
            if (s4TextMode === 'blind') {
              body.appendChild(el('div', 'kmzLHideHint', '🙈 盲聽模式（專心靠耳朵覆誦，想核對可切「中文提示」或「顯示英文」）'));
            } else if (s4TextMode === 'zh') {
              body.appendChild(el('div', 'kmzLRevealZh', s.zh));
            } else {
              body.appendChild(el('div', 'kmzLRevealEn', s.text));
              body.appendChild(el('div', 'kmzLRevealZh', s.zh));
            }

            var checkOne = el('button', 'kmzLSpeedBtn' + (isDone ? ' isActive' : ''), isDone ? '✓ 已唸熟' : '標記唸熟');
            checkOne.type = 'button';
            checkOne.addEventListener('click', function () {
              markSentDone(s.id);
              renderAll();
            });

            card.append(playOne, body, checkOne);
            sentCards.push(card);
            list.appendChild(card);
          });
          box.appendChild(list);

          // Final Finish & Check-in CTA
          var finishBox = el('div', 'kmzLFinishBar');
          var finishBtn = el('button', 'kmzG1EnterReadBtn', prog.completed ? '✓ 本回已完成打卡（點此更新存檔）' : '🎉 完成本回聽力練習並存檔打卡');
          finishBtn.type = 'button';
          finishBtn.addEventListener('click', function () {
            stopAudio();
            s4AutoRunning = false;
            prog.step4.done = true;
            prog.completed = true;
            saveUnitProg(unit.id, prog, true);
            s4StatusMsg = isTeacher
              ? '👩‍🏫 教師模式預覽完成（不會寫入學生紀錄）。'
              : '✅ 已成功打卡並同步至雲端紀錄！太棒了！';
            renderAll();
          });
          var backListBtn = el('button', 'kmzG1NavBtn', '回高一聽力清單');
          backListBtn.type = 'button';
          backListBtn.addEventListener('click', function () {
            cleanupAll();
            b.openG1CleanFolders('push', 'g1', 'listening');
          });
          finishBox.append(finishBtn, backListBtn);
          box.appendChild(finishBox);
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
