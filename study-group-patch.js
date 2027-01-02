(function () {
  // === 老師部署 Google Apps Script 後，把「網頁應用程式 /exec 網址」貼在下方引號內，push 後全班 28 人即可自動雲端同步 ===
  var CONFIG_GAS_URL = 'https://script.google.com/macros/s/AKfycbyA2U7SUqvDfIJojd65hjVh086A-ufu6QVY0oeqq0Rnyd2XCKxXNQgufpvYkzCRM3VyLw/exec';
  var DEFAULT_TEACHER_PIN = '1153';

  var LOCAL_STATE_KEY = 'kmz-sail-demo-state-v1';
  var LOCAL_URL_KEY = 'kmz-sg-gas-url-v1';
  var SESSION_STUDENT_KEY = 'kmz-sail-student-session-v1';
  var DEVICE_STUDENT_KEY = 'kmz-sail-student-device-v1';
  var DEVICE_TEACHER_KEY = 'kmz-sail-teacher-device-v1';
  var WRONG_BOOK_KEY = 'kmz-exam3-wrongs-v1';
  var CUSTOM_FOLDERS_KEY = 'customVocabularyFolders';
  var CUSTOM_WORDS_KEY = 'customVocabularySavedWords';
  var CUSTOM_PHRASES_KEY = 'customVocabularySavedPhrases';
  var SAIL_FOLDER_PREF_KEY = 'kmz-sail-custom-folder-v1';
  var SAIL_EXTRA_GLOSS_KEY = 'kmz-sail-extra-gloss-v1';
  var SAIL_RESUME_KEY = 'kmz-sail-resume-v1';
  var PORTAL_CACHE_KEY = 'kmz-sail-portal-cache-v1';
  var DATA_VER = '20270102-g2-listen-u12';
  var TEACHER_PREVIEW_KEY = 'kmz-sail-teacher-preview-v1';
  var TEACHER_PREVIEW = false;
  var G1_ROUTE_KEY = 'kmz-g1-route-v1';
  var G1_VOCAB_PASS_KEY = 'kmz-g1-vocab-pass-v1';
  var G1_QUIZ_STATE_KEY = 'kmz-g1-quiz-progress-v1';
  var G1_READ_PROG_KEY = 'kmz-g1-read-progress-v1';
  var ACTIVE_G1_ROUTE = null;
  var ACTIVE_SAIL_STUDENT = null;
  var G1_BOOT_AT = Date.now();
  var G1_RESTORING = false;
  var G1_QUIZ_ADV_TIMER = null;
  var DEFAULT_SAIL_FOLDER = '啟航-115上三段';

  var DATA = null;
  var SAIL_CLEAN_DATA = {};
  var G1_CLEAN_DATA = null;
  var ARTICLE_CACHE = {};
  var activeTimer = null;
  var activePortalTag = null;

  function scriptBaseUrl() {
    var scripts = document.getElementsByTagName('script');
    for (var i = 0; i < scripts.length; i++) {
      var src = scripts[i].getAttribute('src') || '';
      if (src.indexOf('study-group-patch.js') !== -1) {
        return src.replace(/study-group-patch\.js.*$/, '');
      }
    }
    return '';
  }

  function dataUrl() {
    return scriptBaseUrl() + 'study-group-index.json?v=' + DATA_VER;
  }

  function isSingleArticleMission(m) {
    return !!(m && (m.mode === 'single-reading-v2' || m.articleUrl || (m.articles && m.articles.length === 1)));
  }

  function loadMissionContent(mission) {
    if (!mission) return Promise.resolve(mission);
    if (mission.articles && mission.articles.length) return Promise.resolve(mission);
    if (!mission.articleUrl) return Promise.resolve(mission);
    if (ARTICLE_CACHE[mission.id]) {
      mission.articles = [ARTICLE_CACHE[mission.id]];
      return Promise.resolve(mission);
    }
    var url = scriptBaseUrl() + mission.articleUrl + '?v=' + DATA_VER;
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (art) {
      ARTICLE_CACHE[mission.id] = art;
      mission.articles = [art];
      (art.vocab || []).forEach(function (v) { registerVocabObjIntoGloss(v, false); });
      return mission;
    });
  }

  function prefetchNextMission(gradeInfo, currentMission) {
    if (!gradeInfo || !gradeInfo.missions || !currentMission) return;
    var idx = gradeInfo.missions.findIndex(function (x) { return x.id === currentMission.id; });
    var nextM = idx >= 0 ? gradeInfo.missions[idx + 1] : null;
    if (nextM && nextM.ready && nextM.articleUrl && !ARTICLE_CACHE[nextM.id]) {
      window.setTimeout(function () {
        loadMissionContent(nextM).catch(function () {});
      }, 600);
    }
  }

  function loadPortalCache(grade) {
    try {
      var all = JSON.parse(localStorage.getItem(PORTAL_CACHE_KEY) || '{}');
      return (all && all[grade]) || null;
    } catch (e) { return null; }
  }

  function savePortalCache(grade, entry) {
    try {
      var all = JSON.parse(localStorage.getItem(PORTAL_CACHE_KEY) || '{}');
      if (!all || typeof all !== 'object') all = {};
      all[grade] = Object.assign({}, all[grade] || {}, entry, { updatedAt: Date.now() });
      localStorage.setItem(PORTAL_CACHE_KEY, JSON.stringify(all));
    } catch (e) {}
  }

  function getGasUrl() {
    var saved = '';
    try { saved = localStorage.getItem(LOCAL_URL_KEY) || ''; } catch (e) {}
    return (CONFIG_GAS_URL || saved || '').trim();
  }

  function setSavedGasUrl(url) {
    try {
      if (url) localStorage.setItem(LOCAL_URL_KEY, url.trim());
      else localStorage.removeItem(LOCAL_URL_KEY);
    } catch (e) {}
  }

  function isCloudMode() {
    return !!getGasUrl();
  }

  function clearActiveTimer() {
    if (activeTimer) {
      clearInterval(activeTimer);
      activeTimer = null;
    }
  }

  function formatSec(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }

  function formatDateTime(ts) {
    if (!ts) return '—';
    var d = new Date(ts);
    if (isNaN(d.getTime())) return String(ts);
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function speakText(text) {
    try {
      if (!window.speechSynthesis) return;
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      u.rate = 0.92;
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }

  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function uniqueStrings(arr) {
    var seen = {};
    var out = [];
    (arr || []).forEach(function (x) {
      var k = String(x || '').trim().toLowerCase();
      if (!k || seen[k]) return;
      seen[k] = true;
      out.push(String(x).trim());
    });
    return out;
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function allQuestionsOf(mission) {
    var list = [];
    if (!mission) return list;
    if (mission.articles && mission.articles.length) {
      mission.articles.forEach(function (art) {
        (art.questions || []).forEach(function (q) {
          list.push({ section: { type: 'reading', title: art.title }, q: q, article: art });
        });
      });
      return list;
    }
    if (!mission.exam || !mission.exam.sections) return list;
    mission.exam.sections.forEach(function (sec) {
      (sec.questions || []).forEach(function (q) {
        list.push({ section: sec, q: q });
      });
    });
    return list;
  }

  function isAnswerCorrect(section, q, userAns) {
    if (!userAns) return false;
    return String(userAns).trim().toUpperCase() === String(q.answer).trim().toUpperCase();
  }

  function getWrongBookMap() {
    var map = {};
    try {
      var existing = JSON.parse(localStorage.getItem(WRONG_BOOK_KEY) || '[]');
      if (Array.isArray(existing)) {
        existing.forEach(function (it) { map[String(it.en || '').toLowerCase()] = it; });
      }
    } catch (e) {}
    return map;
  }

  function addWordObjToWrongBook(setLabel, wordObj) {
    if (!wordObj || !wordObj.w || !wordObj.zh) return;
    try {
      var existing = JSON.parse(localStorage.getItem(WRONG_BOOK_KEY) || '[]');
      if (!Array.isArray(existing)) existing = [];
      var map = {};
      existing.forEach(function (it) { map[it.en + '\n' + it.zh] = it; });
      var k = wordObj.w + '\n' + wordObj.zh;
      var prev = map[k];
      map[k] = {
        en: wordObj.w,
        zh: wordObj.zh,
        pos: wordObj.pos || '',
        phr: /phr/i.test(wordObj.pos || '') || /\s/.test(wordObj.w),
        set: setLabel,
        misses: (prev ? prev.misses : 0) + 1,
        at: Date.now()
      };
      var next = Object.keys(map).map(function (key) { return map[key]; });
      next.sort(function (a, b) { return b.at - a.at; });
      localStorage.setItem(WRONG_BOOK_KEY, JSON.stringify(next));
    } catch (e) {}
  }

  function addWordsToWrongBook(setLabel, vocabList, vocabTags) {
    if (!vocabTags || !vocabTags.length) return;
    var byWord = {};
    (vocabList || []).forEach(function (v) { byWord[v.w.toLowerCase()] = v; });
    vocabTags.forEach(function (tag) {
      var found = byWord[String(tag || '').toLowerCase()];
      if (found) addWordObjToWrongBook(setLabel, found);
    });
  }

  // === Native「自訂單字區」直接串接橋接層 ===
  function readJsonArray(key) {
    try {
      var parsed = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) { return []; }
  }

  function hydrateExtraGloss() {
    var gloss = window.__KMZ_GLOSS;
    if (!gloss || typeof gloss !== 'object') return;
    try {
      var extra = JSON.parse(localStorage.getItem(SAIL_EXTRA_GLOSS_KEY) || '{}');
      if (extra && typeof extra === 'object') {
        Object.keys(extra).forEach(function (k) {
          if (!gloss[k] && extra[k] && extra[k].word) gloss[k] = extra[k];
        });
      }
    } catch (e) {}
  }

  function registerVocabObjIntoGloss(wordObj, persistCache) {
    if (!wordObj || !wordObj.w) return String(wordObj && wordObj.w || '').trim();
    var raw = String(wordObj.w).trim();
    var key = raw.toLowerCase();
    var gloss = window.__KMZ_GLOSS;
    if (gloss && typeof gloss === 'object') {
      if (gloss[raw] && gloss[raw].word) return gloss[raw].word;
      if (gloss[key] && gloss[key].word) return gloss[key].word;
      if (!/\s/.test(raw)) {
        var posClean = String(wordObj.pos || '').replace(/\.$/, '');
        var meanings = String(wordObj.zh || '').split(/[；;]/).map(function (s) { return s.trim(); }).filter(Boolean);
        var entry = {
          word: raw,
          level: 0,
          ipa: '',
          pos: wordObj.pos || '',
          meanings: meanings.length ? meanings : [wordObj.zh || ''],
          example: wordObj.ex ? { pos: posClean, en: wordObj.ex, zh: wordObj.zh || '' } : undefined,
          examples: wordObj.ex ? [{ pos: posClean, en: wordObj.ex, zh: wordObj.zh || '' }] : []
        };
        gloss[key] = entry;
        if (persistCache) {
          try {
            var cache = JSON.parse(localStorage.getItem(SAIL_EXTRA_GLOSS_KEY) || '{}');
            if (!cache || typeof cache !== 'object') cache = {};
            cache[key] = entry;
            localStorage.setItem(SAIL_EXTRA_GLOSS_KEY, JSON.stringify(cache));
          } catch (e) {}
        }
      }
    }
    return raw;
  }

  function registerDataVocabIntoGloss(data) {
    hydrateExtraGloss();
    if (!data || !data.grades || !window.__KMZ_GLOSS) return;
    Object.keys(data.grades).forEach(function (gKey) {
      var g = data.grades[gKey];
      ((g && g.missions) || []).forEach(function (m) {
        ((m.review && m.review.vocab) || []).forEach(function (v) {
          registerVocabObjIntoGloss(v, false);
        });
        (m.articles || []).forEach(function (art) {
          (art.vocab || []).forEach(function (v) {
            registerVocabObjIntoGloss(v, false);
          });
        });
      });
    });
  }

  // === 全程自動斷點記憶（離開再回來，直接回到原畫面與作答狀態） ===
  function loadResumeStore() {
    try {
      var raw = JSON.parse(localStorage.getItem(SAIL_RESUME_KEY) || '{}');
      if (raw && typeof raw === 'object') {
        if (!raw.missions || typeof raw.missions !== 'object') raw.missions = {};
        return raw;
      }
    } catch (e) {}
    return { last: null, missions: {} };
  }

  function saveResumeStore(store) {
    try { localStorage.setItem(SAIL_RESUME_KEY, JSON.stringify(store)); } catch (e) {}
  }

  function resumeKey(grade, studentId, missionId) {
    return grade + '|' + studentId + '|' + missionId;
  }

  function getMissionResume(grade, studentId, missionId) {
    var store = loadResumeStore();
    return store.missions[resumeKey(grade, studentId, missionId)] || null;
  }

  function saveMissionResume(grade, studentId, missionId, missionTitle, stateObj, stepLabel, completedAll) {
    var store = loadResumeStore();
    var k = resumeKey(grade, studentId, missionId);
    stateObj.updatedAt = Date.now();
    stateObj.stepLabel = stepLabel || '';
    stateObj.completedAll = !!completedAll;
    store.missions[k] = stateObj;
    store.last = {
      grade: grade,
      studentId: studentId,
      missionId: missionId,
      missionTitle: missionTitle,
      step: stateObj.step || 'a0-vocab',
      stepLabel: stepLabel || '',
      completedAll: !!completedAll,
      updatedAt: Date.now()
    };
    saveResumeStore(store);
    refreshHomepageResumeBanner();
  }

  function getLastUnfinishedResume() {
    var store = loadResumeStore();
    if (!store.last || store.last.completedAll) return null;
    return store.last;
  }

  function refreshHomepageResumeBanner() {
    var box = document.getElementById('kmz-sail-resume-banner');
    if (!box) return;
    var last = getLastUnfinishedResume();
    if (!last || !DATA || !DATA.grades || !DATA.grades[last.grade]) {
      box.style.display = 'none';
      box.replaceChildren();
      return;
    }
    var gInfo = DATA.grades[last.grade];
    box.style.display = 'flex';
    box.replaceChildren();
    var info = el('div', 'kmzSailResumeInfo');
    info.append(
      el('strong', '', '📌 上次讀到：' + gInfo.label + '｜' + (last.missionTitle || last.missionId)),
      el('span', 'kmzSGMuted', '斷點位置：' + (last.stepLabel || '進行中') + '（自動記憶，隨時接續）')
    );
    var go = el('button', 'kmzSGPrimaryBtn kmzSailResumeBtn', '▶ 回到上次畫面繼續');
    go.type = 'button';
    go.addEventListener('click', function () {
      openStudentPortal(last.grade, false, last.missionId);
    });
    box.append(info, go);
  }

  function getCustomFolders() {
    return readJsonArray(CUSTOM_FOLDERS_KEY).filter(function (f) { return typeof f === 'string' && f.trim(); });
  }

  function getSelectedSailFolder() {
    var pref = '';
    try { pref = (localStorage.getItem(SAIL_FOLDER_PREF_KEY) || '').trim(); } catch (e) {}
    return (pref || DEFAULT_SAIL_FOLDER).slice(0, 18);
  }

  function setSelectedSailFolder(name) {
    var clean = String(name || DEFAULT_SAIL_FOLDER).trim().slice(0, 18) || DEFAULT_SAIL_FOLDER;
    try { localStorage.setItem(SAIL_FOLDER_PREF_KEY, clean); } catch (e) {}
    return clean;
  }

  function ensureCustomFolder(folderName) {
    var target = String(folderName || getSelectedSailFolder()).trim().slice(0, 18) || DEFAULT_SAIL_FOLDER;
    var folders = getCustomFolders();
    if (folders.indexOf(target) !== -1) return { ok: true, folder: target, full: false };
    if (folders.length >= 21) {
      return { ok: false, folder: folders[0] || target, full: true };
    }
    folders.push(target);
    try {
      localStorage.setItem(CUSTOM_FOLDERS_KEY, JSON.stringify(folders));
      window.dispatchEvent(new Event('custom-folders-updated'));
    } catch (e) {}
    return { ok: true, folder: target, full: false };
  }

  function getCustomFolderCount(folderName) {
    var target = folderName || getSelectedSailFolder();
    var wCount = readJsonArray(CUSTOM_WORDS_KEY).filter(function (it) { return it && it.folder === target; }).length;
    var pCount = readJsonArray(CUSTOM_PHRASES_KEY).filter(function (it) { return it && it.folder === target; }).length;
    return wCount + pCount;
  }

  function getStarredInCustomMap(folderName) {
    var map = {};
    readJsonArray(CUSTOM_WORDS_KEY).forEach(function (it) {
      if (!it || !it.word) return;
      if (folderName && it.folder !== folderName) return;
      map[String(it.word).toLowerCase()] = it.folder || true;
    });
    readJsonArray(CUSTOM_PHRASES_KEY).forEach(function (it) {
      if (!it || !it.phrase) return;
      if (folderName && it.folder !== folderName) return;
      map[String(it.phrase).toLowerCase()] = it.folder || true;
    });
    return map;
  }

  function isWordStarredInCustom(wordStr, folderName) {
    var key = String(wordStr || '').trim().toLowerCase();
    if (!key) return false;
    return !!getStarredInCustomMap(folderName)[key];
  }

  function saveToCustomFolder(wordObj, folderName, setLabel) {
    if (!wordObj || !wordObj.w) return { ok: false };
    var raw = String(wordObj.w).trim();
    if (!raw) return { ok: false };
    var target = String(folderName || getSelectedSailFolder()).trim().slice(0, 18) || DEFAULT_SAIL_FOLDER;
    var folderRes = ensureCustomFolder(target);
    var actualFolder = folderRes.folder;
    addWordObjToWrongBook(setLabel || actualFolder, wordObj);

    if (/\s/.test(raw)) {
      var phrases = readJsonArray(CUSTOM_PHRASES_KEY);
      var existsP = phrases.some(function (it) {
        return it && String(it.phrase || '').toLowerCase() === raw.toLowerCase() && it.folder === actualFolder;
      });
      if (!existsP) {
        phrases.push({ phrase: raw, folder: actualFolder });
        try {
          localStorage.setItem(CUSTOM_PHRASES_KEY, JSON.stringify(phrases));
          window.dispatchEvent(new Event('custom-saved-phrases-updated'));
        } catch (e) {}
      }
    } else {
      var canonical = registerVocabObjIntoGloss(wordObj, true);
      var words = readJsonArray(CUSTOM_WORDS_KEY);
      var existsW = words.some(function (it) {
        return it && String(it.word || '').toLowerCase() === canonical.toLowerCase() && it.folder === actualFolder;
      });
      if (!existsW) {
        words.push({ word: canonical, folder: actualFolder });
        try {
          localStorage.setItem(CUSTOM_WORDS_KEY, JSON.stringify(words));
          window.dispatchEvent(new Event('custom-saved-words-updated'));
        } catch (e) {}
      }
    }
    return { ok: true, folder: actualFolder, full: folderRes.full };
  }

  function removeFromCustomFolder(wordStr, folderName) {
    var raw = String(wordStr || '').trim();
    if (!raw) return;
    var key = raw.toLowerCase();
    var target = folderName || getSelectedSailFolder();
    if (/\s/.test(raw)) {
      var phrases = readJsonArray(CUSTOM_PHRASES_KEY);
      var nextP = phrases.filter(function (it) {
        if (!it) return false;
        return !(String(it.phrase || '').toLowerCase() === key && (!target || it.folder === target));
      });
      if (nextP.length !== phrases.length) {
        try {
          localStorage.setItem(CUSTOM_PHRASES_KEY, JSON.stringify(nextP));
          window.dispatchEvent(new Event('custom-saved-phrases-updated'));
        } catch (e) {}
      }
    } else {
      var words = readJsonArray(CUSTOM_WORDS_KEY);
      var nextW = words.filter(function (it) {
        if (!it) return false;
        return !(String(it.word || '').toLowerCase() === key && (!target || it.folder === target));
      });
      if (nextW.length !== words.length) {
        try {
          localStorage.setItem(CUSTOM_WORDS_KEY, JSON.stringify(nextW));
          window.dispatchEvent(new Event('custom-saved-words-updated'));
        } catch (e) {}
      }
    }
  }

  function jumpToCustomFolder(folderName) {
    var target = folderName || getSelectedSailFolder();
    ensureCustomFolder(target);
    closeSGWindow();
    window.setTimeout(function () {
      var panel = document.querySelector('.customPanel.indexPanel');
      if (panel) {
        var btns = panel.querySelectorAll('.customHomeFolderButton');
        for (var i = 0; i < btns.length; i++) {
          if (btns[i].getAttribute('title') === target || btns[i].textContent.trim() === target) {
            btns[i].click();
            return;
          }
        }
        panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 90);
  }

  function buildSailFolderBar(onFolderChanged) {
    var bar = el('div', 'kmzSGFolderBar');
    var left = el('div', 'kmzSGFolderBarLeft');
    var label = el('span', 'kmzSGFolderBarLabel', '⭐ 星星同步資料夾：');
    var sel = el('select', 'kmzSGMiniSelect');
    var current = getSelectedSailFolder();
    var existing = getCustomFolders();
    var choices = [DEFAULT_SAIL_FOLDER];
    if (choices.indexOf(current) === -1) choices.push(current);
    existing.forEach(function (f) { if (choices.indexOf(f) === -1) choices.push(f); });
    choices.forEach(function (name) {
      var opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name + (existing.indexOf(name) === -1 ? '（自動建立）' : '');
      if (name === current) opt.selected = true;
      sel.appendChild(opt);
    });
    var countPill = el('span', 'kmzSGPill', '');
    var goBtn = el('button', 'kmzSGMiniBtn isDone', '前往自訂單字區練字 →');
    goBtn.type = 'button';

    function refreshMeta() {
      var f = getSelectedSailFolder();
      var cnt = getCustomFolderCount(f);
      var liveFolders = getCustomFolders();
      Array.from(sel.options).forEach(function (opt) {
        opt.textContent = opt.value + (liveFolders.indexOf(opt.value) === -1 ? '（自動建立）' : '');
      });
      countPill.textContent = '已存 ' + cnt + ' 字';
      goBtn.style.display = cnt > 0 ? 'inline-flex' : 'none';
    }

    sel.addEventListener('change', function () {
      setSelectedSailFolder(sel.value);
      refreshMeta();
      if (onFolderChanged) onFolderChanged(sel.value);
    });
    goBtn.addEventListener('click', function () {
      jumpToCustomFolder(getSelectedSailFolder());
    });

    left.append(label, sel, countPill);
    bar.append(left, goBtn);
    refreshMeta();
    bar._refreshMeta = refreshMeta;
    return bar;
  }

  var STOP_WORDS = {
    a: 1, an: 1, the: 1, to: 1, of: 1, in: 1, on: 1, at: 1, by: 1, for: 1,
    is: 1, am: 1, are: 1, was: 1, were: 1, be: 1, been: 1, being: 1,
    and: 1, or: 1, but: 1, if: 1, as: 1, it: 1, its: 1, this: 1, that: 1,
    these: 1, those: 1, they: 1, them: 1, their: 1, we: 1, our: 1, you: 1, your: 1,
    he: 1, she: 1, his: 1, her: 1, who: 1, which: 1, what: 1, how: 1, when: 1, where: 1,
    with: 1, from: 1, into: 1, than: 1, not: 1, no: 1, so: 1, do: 1, does: 1, did: 1,
    has: 1, have: 1, had: 1, can: 1, could: 1, will: 1, would: 1, may: 1, might: 1, must: 1,
    more: 1, most: 1, very: 1, just: 1, also: 1, only: 1, even: 1, such: 1, all: 1, some: 1,
    many: 1, much: 1, few: 1, one: 1, two: 1, out: 1, up: 1, off: 1, over: 1, about: 1
  };

  function lookupGlossWord(surface) {
    var gloss = window.__KMZ_GLOSS || {};
    var w = String(surface || '').toLowerCase();
    if (!w || w.length < 3 || STOP_WORDS[w]) return null;
    var candidates = [w];
    if (/ies$/.test(w) && w.length > 4) candidates.push(w.slice(0, -3) + 'y');
    if (/es$/.test(w) && w.length > 4) candidates.push(w.slice(0, -2));
    if (/s$/.test(w) && w.length > 3) candidates.push(w.slice(0, -1));
    if (/ied$/.test(w) && w.length > 4) candidates.push(w.slice(0, -3) + 'y');
    if (/ed$/.test(w) && w.length > 4) {
      var stemEd = w.slice(0, -2);
      candidates.push(stemEd, stemEd + 'e');
      if (stemEd.length >= 3 && stemEd[stemEd.length - 1] === stemEd[stemEd.length - 2]) {
        candidates.push(stemEd.slice(0, -1));
      }
    }
    if (/ing$/.test(w) && w.length > 5) {
      var stemIng = w.slice(0, -3);
      candidates.push(stemIng, stemIng + 'e');
      if (stemIng.length >= 3 && stemIng[stemIng.length - 1] === stemIng[stemIng.length - 2]) {
        candidates.push(stemIng.slice(0, -1));
      }
    }
    if (/ly$/.test(w) && w.length > 4) candidates.push(w.slice(0, -2));
    for (var i = 0; i < candidates.length; i++) {
      var entry = gloss[candidates[i]];
      if (entry && entry.meanings && entry.meanings.length) {
        return {
          w: entry.word || candidates[i],
          pos: entry.pos || '',
          zh: entry.meanings.join('；'),
          ex: '',
          src: '全站字庫',
          inScope: false
        };
      }
    }
    return null;
  }

  // Highlight clickable in-scope vocabulary words + allow clicking ANY unfamiliar word in passage
  function buildVocabMatcher(vocabList) {
    var items = (vocabList || []).slice().sort(function (a, b) { return b.w.length - a.w.length; });
    var entries = [];
    var phrasePatterns = [];
    items.forEach(function (v) {
      var w = v.w.trim();
      var esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      var pat;
      if (/\s/.test(w)) {
        pat = esc;
        phrasePatterns.push(pat);
      } else if (w.length >= 5) {
        var stem = w.replace(/e$/, '');
        var stemEsc = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        pat = '(?:' + esc + '(?:s|es|ed|ing|d)?|' + stemEsc + '(?:ed|ing|es|s))';
      } else {
        pat = esc + '(?:s|es|ed|ing)?';
      }
      entries.push({ vocab: Object.assign({ inScope: true }, v), re: new RegExp('^' + pat + '$', 'i') });
    });
    return {
      phraseRegex: phrasePatterns.length ? new RegExp('\\b(' + phrasePatterns.join('|') + ')\\b', 'gi') : null,
      lookupScope: function (surface) {
        for (var i = 0; i < entries.length; i++) {
          if (entries[i].re.test(surface)) return entries[i].vocab;
        }
        return null;
      },
      lookupAny: function (surface) {
        return this.lookupScope(surface) || lookupGlossWord(surface);
      }
    };
  }

  function appendClickableText(parent, text, matcher, clickedSet, onWordClick) {
    if (!text) return;
    function appendTokens(chunk) {
      var tokenRe = /([A-Za-z][A-Za-z'-]*)/g;
      var last = 0;
      var tm;
      while ((tm = tokenRe.exec(chunk)) !== null) {
        if (tm.index > last) parent.appendChild(document.createTextNode(chunk.slice(last, tm.index)));
        var surf = tm[0];
        var scopeHit = matcher ? matcher.lookupScope(surf) : null;
        var wordObj = scopeHit || lookupGlossWord(surf);
        if (wordObj) {
          var isSaved = !!clickedSet[wordObj.w.toLowerCase()];
          var cls = 'kmzSGClickWord' + (scopeHit ? ' isScope' : ' isAny') + (isSaved ? ' isSaved' : '');
          var btn = el('button', cls, surf);
          btn.type = 'button';
          btn.title = scopeHit ? '段考範圍字｜點一下彈出單字解釋' : '點一下查單字解釋';
          (function (vObj, bEl) {
            bEl.addEventListener('click', function (ev) {
              ev.stopPropagation();
              onWordClick(vObj, bEl);
            });
          })(wordObj, btn);
          parent.appendChild(btn);
        } else {
          parent.appendChild(document.createTextNode(surf));
        }
        last = tm.index + surf.length;
      }
      if (last < chunk.length) parent.appendChild(document.createTextNode(chunk.slice(last)));
    }

    if (matcher && matcher.phraseRegex) {
      var pre = new RegExp(matcher.phraseRegex.source, 'gi');
      var lastIdx = 0;
      var pm;
      while ((pm = pre.exec(text)) !== null) {
        if (pm.index > lastIdx) appendTokens(text.slice(lastIdx, pm.index));
        var phrText = pm[0];
        var pObj = matcher.lookupScope(phrText);
        if (pObj) {
          var isSavedP = !!clickedSet[pObj.w.toLowerCase()];
          var pBtn = el('button', 'kmzSGClickWord isScope' + (isSavedP ? ' isSaved' : ''), phrText);
          pBtn.type = 'button';
          pBtn.title = '段考範圍片語｜點一下彈出解釋';
          (function (vObj, bEl) {
            bEl.addEventListener('click', function (ev) {
              ev.stopPropagation();
              onWordClick(vObj, bEl);
            });
          })(pObj, pBtn);
          parent.appendChild(pBtn);
        } else {
          appendTokens(phrText);
        }
        lastIdx = pm.index + phrText.length;
      }
      if (lastIdx < text.length) appendTokens(text.slice(lastIdx));
    } else {
      appendTokens(text);
    }
  }

  function extractClozeContext(passage, blankNum) {
    var marker = '__(' + blankNum + ')__';
    var sentences = passage.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) || [passage];
    for (var i = 0; i < sentences.length; i++) {
      if (sentences[i].indexOf(marker) !== -1) {
        var prev = i > 0 ? sentences[i - 1].trim() : '';
        var curr = sentences[i].trim();
        var next = i + 1 < sentences.length ? sentences[i + 1].trim() : '';
        return { prev: prev, curr: curr, next: next };
      }
    }
    return { prev: '', curr: passage, next: '' };
  }

  // === Local Demo Store (v2: 14 questions = 10 banked cloze + 4 reading) ===
  function buildSeedLocalState() {
    var releases = { g1: {}, g2: {}, g3: {} };
    ['g1', 'g2', 'g3'].forEach(function (g) {
      if (!DATA.grades[g] || !DATA.grades[g].missions) return;
      DATA.grades[g].missions.forEach(function (m) {
        releases[g][m.id] = {
          mode: m.defaultRelease ? m.defaultRelease.mode : 'locked',
          unlockAt: m.defaultRelease ? m.defaultRelease.unlockAt : ''
        };
      });
    });
    var now = Date.now();
    var records = {
      'g1-01::G1-M01': {
        term: '115-1-3', grade: 'g1', studentId: 'g1-01', studentName: '高一起航 01', missionId: 'G1-M01',
        reviewDone: true, reviewMin: 18, reviewAccuracy: 100, unknownVocab: ['beneath', 'participate'],
        examDone: true, examScore: 93, examSeconds: 820, correctCount: 13, totalCount: 14,
        clearDone: true, clearAttempts: 1,
        wrongIds: ['G1-M01-Q14'],
        errorReasons: { 'G1-M01-Q14': 'context' },
        clickedVocab: ['beneath', 'threat'],
        takeaway: '閱讀測驗一定要回原文抓『證據句』，並留意換句話說（Paraphrase）',
        answers: { 'G1-M01-Q14': 'D' },
        updatedAt: now - 86400000
      },
      'g1-02::G1-M01': {
        term: '115-1-3', grade: 'g1', studentId: 'g1-02', studentName: '高一起航 02', missionId: 'G1-M01',
        reviewDone: true, reviewMin: 16, reviewAccuracy: 83, unknownVocab: ['participate', 'profit', 'sensitive'],
        examDone: true, examScore: 71, examSeconds: 890, correctCount: 10, totalCount: 14,
        clearDone: false, clearAttempts: 0,
        wrongIds: ['G1-M01-Q03', 'G1-M01-Q08', 'G1-M01-Q12', 'G1-M01-Q14'],
        errorReasons: { 'G1-M01-Q03': 'grammar', 'G1-M01-Q14': 'careless' },
        clickedVocab: ['participate', 'beneath', 'in the long run'],
        takeaway: '',
        answers: { 'G1-M01-Q03': 'E', 'G1-M01-Q08': 'J', 'G1-M01-Q12': 'D', 'G1-M01-Q14': 'D' },
        updatedAt: now - 43200000
      },
      'g1-03::G1-M01': {
        term: '115-1-3', grade: 'g1', studentId: 'g1-03', studentName: '高一起航 03', missionId: 'G1-M01',
        reviewDone: true, reviewMin: 3, reviewAccuracy: 83, unknownVocab: ['wasteful', 'profit'],
        examDone: true, examScore: 43, examSeconds: 46, correctCount: 6, totalCount: 14,
        clearDone: false, clearAttempts: 0,
        wrongIds: ['G1-M01-Q01', 'G1-M01-Q03', 'G1-M01-Q04', 'G1-M01-Q06', 'G1-M01-Q08', 'G1-M01-Q11', 'G1-M01-Q12', 'G1-M01-Q14'],
        errorReasons: {},
        clickedVocab: [],
        takeaway: '',
        answers: {},
        updatedAt: now - 21600000
      },
      'g1-04::G1-M01': {
        term: '115-1-3', grade: 'g1', studentId: 'g1-04', studentName: '高一起航 04', missionId: 'G1-M01',
        reviewDone: true, reviewMin: 19, reviewAccuracy: 100, unknownVocab: ['advantage', 'surface'],
        examDone: false, examScore: null, examSeconds: 0, correctCount: 0, totalCount: 14,
        clearDone: false, clearAttempts: 0, wrongIds: [], errorReasons: {}, clickedVocab: [], takeaway: '', answers: {},
        updatedAt: now - 7200000
      },
      'g2-01::G2-M01': {
        term: '115-1-3', grade: 'g2', studentId: 'g2-01', studentName: '高二破浪 01', missionId: 'G2-M01',
        reviewDone: true, reviewMin: 18, reviewAccuracy: 100, unknownVocab: ['compatible', 'outweigh'],
        examDone: true, examScore: 86, examSeconds: 910, correctCount: 12, totalCount: 14,
        clearDone: true, clearAttempts: 1,
        wrongIds: ['G2-M01-Q05', 'G2-M01-Q14'],
        errorReasons: { 'G2-M01-Q05': 'vocab', 'G2-M01-Q14': 'careless' },
        clickedVocab: ['compatible', 'outweigh', 'prolonged'],
        takeaway: '看到 all / never / only / completely 等極端字眼要先懷疑是誘答',
        answers: { 'G2-M01-Q05': 'C', 'G2-M01-Q14': 'D' },
        updatedAt: now - 64000000
      },
      'g2-02::G2-M01': {
        term: '115-1-3', grade: 'g2', studentId: 'g2-02', studentName: '高二破浪 02', missionId: 'G2-M01',
        reviewDone: true, reviewMin: 16, reviewAccuracy: 83, unknownVocab: ['prolonged', 'drought', 'assess'],
        examDone: true, examScore: 79, examSeconds: 860, correctCount: 11, totalCount: 14,
        clearDone: false, clearAttempts: 0,
        wrongIds: ['G2-M01-Q02', 'G2-M01-Q05', 'G2-M01-Q13'],
        errorReasons: { 'G2-M01-Q02': 'grammar', 'G2-M01-Q13': 'careless' },
        clickedVocab: ['outweigh', 'drought', 'compatible'],
        takeaway: '',
        answers: { 'G2-M01-Q02': 'I', 'G2-M01-Q05': 'G', 'G2-M01-Q13': 'A' },
        updatedAt: now - 36000000
      },
      'g2-03::G2-M01': {
        term: '115-1-3', grade: 'g2', studentId: 'g2-03', studentName: '高二破浪 03', missionId: 'G2-M01',
        reviewDone: true, reviewMin: 4, reviewAccuracy: 83, unknownVocab: ['disrupt'],
        examDone: true, examScore: 50, examSeconds: 51, correctCount: 7, totalCount: 14,
        clearDone: false, clearAttempts: 0,
        wrongIds: ['G2-M01-Q02', 'G2-M01-Q03', 'G2-M01-Q05', 'G2-M01-Q08', 'G2-M01-Q11', 'G2-M01-Q13', 'G2-M01-Q14'],
        errorReasons: {},
        clickedVocab: [],
        takeaway: '',
        answers: {},
        updatedAt: now - 14400000
      }
    };
    return {
      roster: DATA.defaultRoster,
      releases: releases,
      records: records,
      teacherPin: DEFAULT_TEACHER_PIN
    };
  }

  function loadLocalState() {
    try {
      var raw = localStorage.getItem(LOCAL_STATE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.releases && parsed.records) return parsed;
      }
    } catch (e) {}
    var seed = buildSeedLocalState();
    saveLocalState(seed);
    return seed;
  }

  function saveLocalState(state) {
    try { localStorage.setItem(LOCAL_STATE_KEY, JSON.stringify(state)); } catch (e) {}
  }

  function resetLocalState() {
    var seed = buildSeedLocalState();
    saveLocalState(seed);
    return seed;
  }

  // === Unified API (Cloud Google Apps Script OR Local Demo) ===
  function gasPost(payload, attempt) {
    var url = getGasUrl();
    var n = attempt || 0;
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    }).then(function (r) { return r.json(); }).catch(function (err) {
      if (n < 1) {
        return new Promise(function (resolve) { setTimeout(resolve, 1200); }).then(function () {
          return gasPost(payload, n + 1);
        });
      }
      throw err;
    });
  }

  function gasGet(params) {
    var url = getGasUrl();
    var qs = Object.keys(params).map(function (k) {
      return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]);
    }).join('&');
    var sep = url.indexOf('?') === -1 ? '?' : '&';
    return fetch(url + sep + qs).then(function (r) { return r.json(); });
  }

  function defaultTestPinFor(studentId) {
    var m = String(studentId || '').match(/^g([123])-(\d+)$/i);
    if (!m) return '';
    return String(Number(m[1]) * 1000 + Number(m[2]));
  }

  var api = {
    getRosterAndReleases: function (grade) {
      if (!isCloudMode()) {
        var st = loadLocalState();
        return Promise.resolve({
          ok: true,
          mode: 'local',
          requireStudentPin: false,
          roster: (st.roster && st.roster[grade]) || DATA.defaultRoster[grade],
          releases: (st.releases && st.releases[grade]) || {}
        });
      }
      return gasGet({ action: 'bootstrap', grade: grade });
    },
    loginStudent: function (grade, studentId, pin, requirePin) {
      var cleanPin = String(pin || '').trim();
      if (!isCloudMode()) {
        var st = loadLocalState();
        var list = (st.roster && st.roster[grade]) || DATA.defaultRoster[grade];
        var stu = list.filter(function (s) { return s.id === studentId; })[0];
        if (!stu) {
          return Promise.resolve({ ok: false, error: '找不到這位學生。' });
        }
        if (!String(stu.pin || '').trim()) {
          return Promise.resolve({ ok: false, needsPinSetup: true, error: '第一次登入請先設定自己的密碼。' });
        }
        if ((requirePin || cleanPin) && String(stu.pin) !== cleanPin) {
          return Promise.resolve({ ok: false, error: '密碼錯誤，請再試一次。' });
        }
        var myRecords = {};
        Object.keys(st.records).forEach(function (k) {
          if (k.indexOf(studentId + '::') === 0) {
            myRecords[st.records[k].missionId] = st.records[k];
          }
        });
        return Promise.resolve({
          ok: true,
          usedPin: cleanPin,
          student: { id: stu.id, seat: stu.seat, name: stu.name, grade: grade },
          releases: (st.releases && st.releases[grade]) || {},
          records: myRecords
        });
      }
      return gasPost({ action: 'loginStudent', grade: grade, studentId: studentId, pin: cleanPin }).then(function (res) {
        if (res && res.ok) {
          res.usedPin = cleanPin;
          return res;
        }
        // If testing password-free before Code.gs is redeployed, auto-fallback to default test PIN
        if (!requirePin && !cleanPin) {
          var fallbackPin = defaultTestPinFor(studentId);
          if (fallbackPin) {
            return gasPost({ action: 'loginStudent', grade: grade, studentId: studentId, pin: fallbackPin }).then(function (res2) {
              if (res2 && res2.ok) res2.usedPin = fallbackPin;
              return res2;
            });
          }
        }
        return res;
      });
    },
    saveProgress: function (student, missionId, patch) {
      if (!isCloudMode()) {
        var st = loadLocalState();
        var key = student.id + '::' + missionId;
        var prev = st.records[key] || {
          grade: student.grade,
          studentId: student.id,
          studentName: student.name,
          missionId: missionId,
          reviewDone: false, reviewMin: 0, reviewAccuracy: 0, unknownVocab: [],
          examDone: false, examScore: null, examSeconds: 0, correctCount: 0, totalCount: 0,
          clearDone: false, clearAttempts: 0,
          wrongIds: [], errorReasons: {}, clickedVocab: [], takeaway: '', answers: {}
        };
        Object.keys(patch).forEach(function (k) { prev[k] = patch[k]; });
        prev.updatedAt = Date.now();
        st.records[key] = prev;
        saveLocalState(st);
        return Promise.resolve({ ok: true, record: prev });
      }
      return gasPost({
        action: 'saveProgress',
        term: (DATA.grades[student.grade] && DATA.grades[student.grade].term) || DATA.currentTerm || '115-1-3',
        grade: student.grade,
        studentId: student.id,
        studentName: student.name,
        pin: String(student.pin || '').trim(),
        missionId: missionId,
        patch: patch
      });
    },
    adminFetch: function (pin, grade) {
      if (!isCloudMode()) {
        var st = loadLocalState();
        if (String(pin).trim() !== String(st.teacherPin || DEFAULT_TEACHER_PIN)) {
          return Promise.resolve({ ok: false, error: '教師密碼錯誤，請再試一次。' });
        }
        var gradeRecords = [];
        Object.keys(st.records).forEach(function (k) {
          if (st.records[k].grade === grade) gradeRecords.push(st.records[k]);
        });
        return Promise.resolve({
          ok: true,
          mode: 'local',
          roster: (st.roster && st.roster[grade]) || DATA.defaultRoster[grade],
          releases: (st.releases && st.releases[grade]) || {},
          records: gradeRecords
        });
      }
      return gasPost({ action: 'adminBootstrap', pin: String(pin).trim(), grade: grade });
    },
    adminSaveReleases: function (pin, grade, releasesMap) {
      if (!isCloudMode()) {
        var st = loadLocalState();
        if (String(pin).trim() !== String(st.teacherPin || DEFAULT_TEACHER_PIN)) {
          return Promise.resolve({ ok: false, error: '教師密碼錯誤。' });
        }
        st.releases[grade] = releasesMap;
        saveLocalState(st);
        return Promise.resolve({ ok: true });
      }
      return gasPost({ action: 'saveReleases', pin: String(pin).trim(), grade: grade, releases: releasesMap });
    },
    adminTestAndInit: function (url, pin) {
      return fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'initSheets', pin: String(pin).trim() })
      }).then(function (r) { return r.json(); });
    },
    setStudentPin: function (grade, studentId, pin) {
      var cleanPin = String(pin || '').trim();
      if (!isCloudMode()) {
        var st = loadLocalState();
        var list = (st.roster && st.roster[grade]) || DATA.defaultRoster[grade];
        var stu = list.filter(function (s) { return s.id === studentId; })[0];
        if (!stu) return Promise.resolve({ ok: false, error: '找不到這位學生。' });
        if (String(stu.pin || '').trim()) return Promise.resolve({ ok: false, error: '這位學生已經設定過密碼。' });
        stu.pin = cleanPin;
        stu.needsPin = false;
        if (!st.roster) st.roster = DATA.defaultRoster;
        st.roster[grade] = list;
        saveLocalState(st);
        return Promise.resolve({
          ok: true,
          student: { id: stu.id, seat: stu.seat, name: stu.name, grade: grade },
          records: {}
        });
      }
      return gasPost({ action: 'setStudentPin', grade: grade, studentId: studentId, pin: cleanPin });
    },
    adminSyncRoster: function (pin, grade, roster, clearPins) {
      if (!isCloudMode()) {
        var st = loadLocalState();
        if (String(pin).trim() !== String(st.teacherPin || DEFAULT_TEACHER_PIN)) {
          return Promise.resolve({ ok: false, error: '教師密碼錯誤。' });
        }
        if (!st.roster) st.roster = {};
        st.roster[grade] = (roster || []).map(function (s) {
          return {
            id: s.id,
            seat: s.seat,
            name: s.name,
            pin: clearPins ? '' : String(s.pin || ''),
            needsPin: !!clearPins || !String(s.pin || '').trim()
          };
        });
        saveLocalState(st);
        return Promise.resolve({ ok: true, roster: st.roster[grade] });
      }
      return gasPost({
        action: 'adminSyncRoster',
        pin: String(pin).trim(),
        grade: grade,
        roster: roster,
        clearPins: !!clearPins
      });
    },
    adminResetStudentPin: function (pin, grade, studentId) {
      if (!isCloudMode()) {
        var st = loadLocalState();
        if (String(pin).trim() !== String(st.teacherPin || DEFAULT_TEACHER_PIN)) {
          return Promise.resolve({ ok: false, error: '教師密碼錯誤。' });
        }
        var list = ((st.roster && st.roster[grade]) || DATA.defaultRoster[grade] || []).map(function (s) {
          if (s.id === studentId) return Object.assign({}, s, { pin: '', needsPin: true });
          return s;
        });
        if (!st.roster) st.roster = {};
        st.roster[grade] = list;
        saveLocalState(st);
        return Promise.resolve({ ok: true });
      }
      return gasPost({ action: 'adminResetStudentPin', pin: String(pin).trim(), grade: grade, studentId: studentId });
    }
  };

  function isMissionOpen(mission, releaseObj) {
    var rel = releaseObj || mission.defaultRelease || { mode: 'locked', unlockAt: '' };
    if (rel.mode === 'open') return { open: true, label: '已開放' };
    if (rel.mode === 'auto' && rel.unlockAt) {
      var parsed = new Date(rel.unlockAt.replace(' ', 'T'));
      if (!isNaN(parsed.getTime()) && Date.now() >= parsed.getTime()) {
        return { open: true, label: '已自動開放' };
      }
      return { open: false, label: '預計 ' + rel.unlockAt + ' 開放' };
    }
    return { open: false, label: '尚未開放' };
  }

  // === Inline Popup Modal (for in-passage explanations & dictionary) ===
  function closeSGPopup() {
    var pop = document.getElementById('kmz-sg-popup');
    if (pop) pop.remove();
  }

  function openSGPopup(title, renderBody) {
    closeSGPopup();
    var overlay = el('div', 'kmzSGPopupOverlay');
    overlay.id = 'kmz-sg-popup';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.addEventListener('click', function (ev) {
      if (ev.target === overlay) closeSGPopup();
    });

    var dialog = el('div', 'kmzSGPopupDialog');
    var head = el('div', 'kmzSGPopupHead');
    head.appendChild(el('h3', '', title));
    var closeBtn = el('button', 'kmzSGMiniBtn', '✕ 關閉');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeSGPopup);
    head.appendChild(closeBtn);

    var body = el('div', 'kmzSGPopupBody');
    dialog.append(head, body);
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    renderBody(body, closeSGPopup);
  }

  // === Fullscreen Modal Window ===
  function closeG1RelatedDialog() {
    var ov = document.getElementById('kmz-g1-related-overlay');
    if (ov) ov.remove();
  }

  function sailStudentLabel(stu) {
    if (!stu) return '';
    if (stu.klass) return stu.klass + ' ' + stu.seat + '｜' + stu.name;
    var seat = String(stu.seat || '');
    if (/[忠孝仁愛]/.test(seat)) return seat + '｜' + stu.name;
    return seat + '號｜' + stu.name;
  }

  function sailStudentNeedsPin(hit, fallback) {
    if (!hit || !hit.id) return !!fallback;
    if (typeof hit.needsPin === 'boolean') return hit.needsPin;
    if (Object.prototype.hasOwnProperty.call(hit, 'pin')) return !String(hit.pin || '').trim();
    return false;
  }

  function sailRosterForGrade(grade, cloudRoster) {
    var local = (DATA && DATA.defaultRoster && DATA.defaultRoster[grade]) || [];
    var cloud = cloudRoster || [];
    if ((grade === 'g1' || grade === 'g2') && local.length) {
      return local.map(function (s) {
        var hit = cloud.filter(function (c) { return c.id === s.id; })[0] || {};
        return {
          id: s.id,
          seat: s.seat,
          klass: s.klass || '',
          name: s.name,
          needsPin: sailStudentNeedsPin(hit, true)
        };
      });
    }
    var source = cloud.length ? cloud : local;
    return source.map(function (s) {
      return {
        id: s.id,
        seat: s.seat,
        klass: s.klass || '',
        name: s.name,
        pin: s.pin,
        needsPin: sailStudentNeedsPin(s, false)
      };
    });
  }

  function sailSyncRosterPayload(grade) {
    var local = (DATA && DATA.defaultRoster && DATA.defaultRoster[grade]) || [];
    return local.map(function (s) {
      return {
        id: s.id,
        seat: s.klass ? (s.klass + s.seat) : s.seat,
        name: s.name,
        pin: '',
        needsPin: true
      };
    });
  }

  function sailNormGrade(gradeOrFolder) {
    if (gradeOrFolder && typeof gradeOrFolder === 'object') {
      if (gradeOrFolder.grade === 'g2') return 'g2';
      if (String(gradeOrFolder.id || '').toUpperCase().indexOf('G2-') === 0) return 'g2';
      return 'g1';
    }
    return gradeOrFolder === 'g2' ? 'g2' : 'g1';
  }

  function sailGradeTitle(grade) {
    return sailNormGrade(grade) === 'g2' ? '高二破浪' : '高一起航';
  }

  function saveG1Route(routeObj, mode) {
    ACTIVE_G1_ROUTE = routeObj ? {
      grade: sailNormGrade(routeObj.grade || (routeObj.id && routeObj.id.indexOf('G2-') === 0 ? 'g2' : 'g1')),
      view: routeObj.view,
      id: routeObj.id || ''
    } : null;
    try {
      var prevState = (history.state && typeof history.state === 'object') ? history.state : {};
      if (!routeObj) {
        sessionStorage.removeItem(G1_ROUTE_KEY);
        if (location.hash && (location.hash.indexOf('#sail-g1') === 0 || location.hash.indexOf('#sail-g2') === 0)) {
          history.replaceState(prevState, '', location.pathname + location.search);
        }
        return;
      }
      sessionStorage.setItem(G1_ROUTE_KEY, JSON.stringify(ACTIVE_G1_ROUTE));
      var prefix = '#sail-' + ACTIVE_G1_ROUTE.grade;
      var targetHash = prefix;
      if (ACTIVE_G1_ROUTE.view === 'listening-unit' && ACTIVE_G1_ROUTE.id) {
        targetHash = prefix + '/listening/' + encodeURIComponent(ACTIVE_G1_ROUTE.id);
      } else if (ACTIVE_G1_ROUTE.view === 'listening') {
        targetHash = prefix + '/listening';
      } else if (ACTIVE_G1_ROUTE.view === 'reading-list') {
        targetHash = prefix + '/reading-list';
      } else if (ACTIVE_G1_ROUTE.view === 'quiz' && ACTIVE_G1_ROUTE.id) {
        targetHash = prefix + '/' + encodeURIComponent(ACTIVE_G1_ROUTE.id) + '/quiz';
      } else if (ACTIVE_G1_ROUTE.view === 'reading' && ACTIVE_G1_ROUTE.id) {
        targetHash = prefix + '/' + encodeURIComponent(ACTIVE_G1_ROUTE.id) + '/reading';
      } else if (ACTIVE_G1_ROUTE.view === 'article' && ACTIVE_G1_ROUTE.id) {
        targetHash = prefix + '/' + encodeURIComponent(ACTIVE_G1_ROUTE.id);
      }
      if (location.hash !== targetHash) {
        var nextState = Object.assign({}, prevState, { kmzG1: ACTIVE_G1_ROUTE });
        if (mode === 'push') history.pushState(nextState, '', location.pathname + location.search + targetHash);
        else history.replaceState(nextState, '', location.pathname + location.search + targetHash);
      }
    } catch (e) {}
  }

  function readSavedG1Route(allowSessionFallback) {
    var h = String(location.hash || '');
    var mHash = h.match(/^#sail-(g1|g2)(?:\/(.*))?$/);
    if (mHash) {
      var g = mHash[1];
      var rest = String(mHash[2] || '').split('/').filter(Boolean);
      var id = decodeURIComponent(rest[0] || '');
      if (id === 'listening' && rest[1]) return { grade: g, view: 'listening-unit', id: decodeURIComponent(rest[1]) };
      if (id === 'listening') return { grade: g, view: 'listening', id: '' };
      if (id === 'reading-list') return { grade: g, view: 'reading-list', id: '' };
      if (id && rest[1] === 'quiz') return { grade: g, view: 'quiz', id: id };
      if (id && rest[1] === 'reading') return { grade: g, view: 'reading', id: id };
      if (id) return { grade: g, view: 'article', id: id };
      return { grade: g, view: 'folders', id: '' };
    }
    if (!allowSessionFallback) return null;
    if (ACTIVE_G1_ROUTE) return ACTIVE_G1_ROUTE;
    try {
      var raw = sessionStorage.getItem(G1_ROUTE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && (parsed.view === 'folders' || parsed.view === 'reading-list' || parsed.view === 'listening' || ((parsed.view === 'article' || parsed.view === 'quiz' || parsed.view === 'reading' || parsed.view === 'listening-unit') && parsed.id))) {
          parsed.grade = sailNormGrade(parsed.grade || (parsed.id && parsed.id.indexOf('G2-') === 0 ? 'g2' : 'g1'));
          return parsed;
        }
      }
    } catch (e) {}
    return null;
  }

  function ensureG1WindowAlive() {
    if (!ACTIVE_G1_ROUTE || G1_RESTORING) return;
    if (!document.getElementById('kmz-g1-window')) {
      restoreG1RouteIfNeeded(true);
    }
  }

  function closeG1SentDialog() {
    var ov = document.getElementById('kmz-g1-sent-overlay');
    if (ov) ov.remove();
  }

  function closeSGWindow(keepRoute) {
    if (window.__KMZ_G1_LISTENING && window.__KMZ_G1_LISTENING.cleanup) {
      window.__KMZ_G1_LISTENING.cleanup();
    }
    if (G1_QUIZ_ADV_TIMER) {
      window.clearTimeout(G1_QUIZ_ADV_TIMER);
      G1_QUIZ_ADV_TIMER = null;
    }
    closeG1SentDialog();
    closeG1RelatedDialog();
    closeSGPopup();
    clearActiveTimer();
    var win = document.getElementById('kmz-sg-window');
    if (win) win.remove();
    var g1win = document.getElementById('kmz-g1-window');
    if (g1win) g1win.remove();
    document.body.classList.remove('kmzE3Lock');
    document.removeEventListener('keydown', onEsc);
    if (!keepRoute) saveG1Route(null);
    refreshStatusBadge();
  }

  function onEsc(e) {
    if (e.key === 'Escape') {
      if (document.getElementById('kmz-g1-sent-overlay')) closeG1SentDialog();
      else if (document.getElementById('kmz-g1-related-overlay')) closeG1RelatedDialog();
      else if (document.getElementById('kmz-sg-popup')) closeSGPopup();
      else { activePortalTag = null; closeSGWindow(); }
    }
  }

  function openSGWindow(title, render) {
    closeSGWindow();
    document.body.classList.add('kmzE3Lock');
    document.addEventListener('keydown', onEsc);
    var win = el('div', 'kmzE3Window kmzSGWindow');
    win.id = 'kmz-sg-window';
    win.setAttribute('role', 'dialog');
    win.setAttribute('aria-modal', 'true');
    var inner = el('div', 'kmzE3WindowInner kmzSGInner');
    var bar = el('div', 'kmzE3WindowBar kmzSGBar');
    var home = el('button', 'kmzE3Home', '回主頁');
    home.type = 'button';
    home.addEventListener('click', function () { activePortalTag = null; closeSGWindow(); });
    var heading = el('h2', '', title);
    bar.append(home, heading);
    var body = el('div', 'kmzE3WindowBody kmzSGBody');
    inner.append(bar, body);
    win.appendChild(inner);
    document.body.appendChild(win);
    render({ body: body, bar: bar, heading: heading, win: win });
  }

  // === 高一起航：極簡 1-30 資料夾＋綁定 1-13 回原生單字庫與自訂資料夾收藏 ===
  var G1_STOPWORDS = {
    a:1,an:1,and:1,are:1,as:1,at:1,be:1,been:1,being:1,but:1,by:1,can:1,could:1,did:1,do:1,does:1,
    for:1,from:1,had:1,has:1,have:1,he:1,her:1,him:1,his:1,i:1,if:1,in:1,is:1,it:1,its:1,me:1,my:1,
    no:1,not:1,of:1,on:1,or:1,our:1,she:1,so:1,than:1,that:1,the:1,their:1,them:1,they:1,this:1,
    to:1,us:1,was:1,we:1,were:1,when:1,while:1,with:1,you:1,your:1
  };

  function g1FoldersUrl(grade) {
    var g = sailNormGrade(grade);
    return scriptBaseUrl() + 'sail-' + g + '-folders.json?v=' + DATA_VER;
  }

  function loadG1CleanData(grade) {
    var g = sailNormGrade(grade);
    if (SAIL_CLEAN_DATA[g]) return Promise.resolve(SAIL_CLEAN_DATA[g]);
    return fetch(g1FoldersUrl(g)).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (json) {
      SAIL_CLEAN_DATA[g] = json;
      if (g === 'g1') G1_CLEAN_DATA = json;
      registerG1FallbacksIntoGloss(json, false);
      return json;
    });
  }

  function openG1CleanWindow(title, render) {
    closeSGWindow(true);
    document.body.classList.add('kmzE3Lock');
    document.addEventListener('keydown', onEsc);
    var win = el('div', 'kmzG1Window');
    win.id = 'kmz-g1-window';
    win.setAttribute('role', 'dialog');
    win.setAttribute('aria-modal', 'true');
    var inner = el('div', 'kmzG1Inner');
    var bar = el('div', 'kmzG1Bar');
    var home = el('button', 'kmzG1NavBtn', '回主頁');
    home.type = 'button';
    home.addEventListener('click', function () {
      activePortalTag = null;
      closeSGWindow(false);
    });
    var heading = el('h2', 'kmzG1Heading', title);
    bar.append(home, heading);
    var stu = currentSailStudent();
    var routeGrade = ACTIVE_G1_ROUTE && ACTIVE_G1_ROUTE.grade;
    if (TEACHER_PREVIEW) {
      var teacherChip = el('span', 'kmzG1StudentChip', '教師帳號');
      var switchTBtn = el('button', 'kmzG1NavBtn', '切換帳號');
      switchTBtn.type = 'button';
      switchTBtn.addEventListener('click', function () {
        var grade = routeGrade || 'g1';
        setTeacherPreview(false);
        saveTeacherPin('');
        openSailCleanLogin(grade);
      });
      bar.append(teacherChip, switchTBtn);
    } else if (stu && stu.name && (!routeGrade || stu.grade === routeGrade)) {
      var who = el('span', 'kmzG1StudentChip', sailStudentLabel(stu));
      var switchBtn = el('button', 'kmzG1NavBtn', '切換學生');
      switchBtn.type = 'button';
      switchBtn.addEventListener('click', function () {
        var grade = stu.grade;
        saveSailStudentSession(null);
        openSailCleanLogin(grade);
      });
      bar.append(who, switchBtn);
    }
    var body = el('div', 'kmzG1Body');
    inner.append(bar, body);
    win.appendChild(inner);
    document.body.appendChild(win);
    render({ body: body, bar: bar, heading: heading, win: win });
  }

  function registerG1FallbacksIntoGloss(data, persist) {
    hydrateExtraGloss();
    var gloss = window.__KMZ_GLOSS;
    if (!data || !data.folders) return;
    window.__KMZ_G1_ROUND_MAP = window.__KMZ_G1_ROUND_MAP || {};
    data.folders.forEach(function (f) {
      (f.words || []).forEach(function (it) {
        var fb = it && (it.entry || it.fallback);
        if (!fb || !fb.word) return;
        var k = fb.word.toLowerCase();
        window.__KMZ_G1_ROUND_MAP[k] = fb;
        if (gloss && !gloss[k]) {
          gloss[k] = fb;
          if (persist) {
            try {
              var cache = JSON.parse(localStorage.getItem(SAIL_EXTRA_GLOSS_KEY) || '{}');
              if (!cache || typeof cache !== 'object') cache = {};
              cache[k] = fb;
              localStorage.setItem(SAIL_EXTRA_GLOSS_KEY, JSON.stringify(cache));
            } catch (e) {}
          }
        }
      });
    });
  }

  function syncAllSailFallbacks() {
    hydrateExtraGloss();
    Object.keys(SAIL_CLEAN_DATA).forEach(function (gk) {
      if (SAIL_CLEAN_DATA[gk]) registerG1FallbacksIntoGloss(SAIL_CLEAN_DATA[gk], false);
    });
  }

  function waitForNativeGloss(cb) {
    if (window.__KMZ_GLOSS && Object.keys(window.__KMZ_GLOSS).length > 100) {
      syncAllSailFallbacks();
      cb();
      return;
    }
    var tries = 0;
    var timer = window.setInterval(function () {
      tries++;
      if ((window.__KMZ_GLOSS && Object.keys(window.__KMZ_GLOSS).length > 100) || tries >= 80) {
        window.clearInterval(timer);
        syncAllSailFallbacks();
        cb();
      }
    }, 100);
  }

  function g1ShortPos(pos) {
    var t = String(pos || '').trim().toLowerCase();
    if (t === 'noun') return 'n.';
    if (t === 'verb') return 'v.';
    if (t === 'adjective') return 'adj.';
    if (t === 'adverb') return 'adv.';
    if (t === 'preposition') return 'prep.';
    if (t === 'conjunction') return 'conj.';
    if (t === 'pronoun') return 'pron.';
    if (t === 'interjection') return 'int.';
    if (t === 'phrase') return 'phr.';
    return pos || '';
  }

  function g1ExamplesOf(entry) {
    if (!entry) return [];
    if (Array.isArray(entry.examples) && entry.examples.length) return entry.examples;
    if (entry.example) return [entry.example];
    return [];
  }

  function g1LevelClass(level) {
    return (level >= 1 && level <= 6) ? ('levelL' + level) : '';
  }

  function g1MakeLevelBadge(level, emptyLabel) {
    var lv = (level >= 1 && level <= 6) ? level : null;
    var cls = 'unitWordLevel' + (lv ? (' levelL' + lv) : '');
    var sp = el('span', cls, lv ? ('L' + lv) : (emptyLabel || '—'));
    sp.title = lv ? ('大考中心 7000 單 Level ' + lv) : '補充詞彙';
    return sp;
  }

  function g1SpeakWord(word) {
    if (!('speechSynthesis' in window) || !word) return;
    window.speechSynthesis.cancel();
    var u = new SpeechSynthesisUtterance(word);
    u.lang = 'en-US';
    window.speechSynthesis.speak(u);
  }

  function g1SavedFolderOf(word) {
    var list = readJsonArray(CUSTOM_WORDS_KEY);
    var low = String(word || '').toLowerCase();
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].word || '').toLowerCase() === low) return list[i].folder || '';
    }
    return '';
  }

  function g1SaveWordToFolder(entry, folderName) {
    if (!entry || !entry.word || !folderName) return;
    var gloss = window.__KMZ_GLOSS;
    var k = entry.word.toLowerCase();
    if (gloss && !gloss[k] && !gloss[entry.word]) {
      gloss[k] = entry;
      try {
        var cache = JSON.parse(localStorage.getItem(SAIL_EXTRA_GLOSS_KEY) || '{}');
        if (!cache || typeof cache !== 'object') cache = {};
        cache[k] = entry;
        localStorage.setItem(SAIL_EXTRA_GLOSS_KEY, JSON.stringify(cache));
      } catch (e) {}
    }
    var list = readJsonArray(CUSTOM_WORDS_KEY).filter(function (it) {
      return String(it.word || '').toLowerCase() !== k;
    });
    list.push({ word: entry.word, folder: folderName });
    localStorage.setItem(CUSTOM_WORDS_KEY, JSON.stringify(list));
    window.dispatchEvent(new Event('custom-saved-words-updated'));
  }

  function g1RemoveSavedWord(word) {
    var k = String(word || '').toLowerCase();
    var list = readJsonArray(CUSTOM_WORDS_KEY).filter(function (it) {
      return String(it.word || '').toLowerCase() !== k;
    });
    localStorage.setItem(CUSTOM_WORDS_KEY, JSON.stringify(list));
    window.dispatchEvent(new Event('custom-saved-words-updated'));
  }

  function g1AddCustomFolder(name) {
    var clean = String(name || '').trim().slice(0, 18);
    if (!clean) return false;
    var folders = readJsonArray(CUSTOM_FOLDERS_KEY);
    if (folders.indexOf(clean) !== -1 || folders.length >= 21) return false;
    folders.push(clean);
    localStorage.setItem(CUSTOM_FOLDERS_KEY, JSON.stringify(folders));
    window.dispatchEvent(new Event('custom-folders-updated'));
    return true;
  }

  function g1ResolveEntry(item) {
    var gloss = window.__KMZ_GLOSS || {};
    var raw = typeof item === 'string' ? item : (item && item.w) || '';
    var key = raw.toLowerCase();
    // Prefer exact Round 1-13 multi-example entry when attached; fall back to window.__KMZ_GLOSS
    if (item && item.entry && item.entry.word) {
      if (window.__KMZ_GLOSS && !window.__KMZ_GLOSS[key]) window.__KMZ_GLOSS[key] = item.entry;
      return item.entry;
    }
    if (gloss[raw]) return gloss[raw];
    if (gloss[key]) return gloss[key];
    if (item && item.fallback) {
      if (window.__KMZ_GLOSS) window.__KMZ_GLOSS[key] = item.fallback;
      return item.fallback;
    }
    return { word: raw, level: null, ipa: '', pos: '', meanings: [], examples: [] };
  }

  var G1_IRREG = {
    began:'begin',begun:'begin',broke:'break',broken:'break',brought:'bring',built:'build',bought:'buy',
    caught:'catch',chose:'choose',chosen:'choose',came:'come',dealt:'deal',drawn:'draw',drew:'draw',
    driven:'drive',drove:'drive',fallen:'fall',fell:'fall',fed:'feed',felt:'feel',fought:'fight',
    fled:'flee',flew:'fly',flown:'fly',forgot:'forget',forgotten:'forget',found:'find',froze:'freeze',
    frozen:'freeze',gave:'give',given:'give',went:'go',gone:'go',grew:'grow',grown:'grow',heard:'hear',
    held:'hold',hid:'hide',hidden:'hide',kept:'keep',knew:'know',known:'know',laid:'lay',led:'lead',
    left:'leave',lent:'lend',lost:'lose',made:'make',meant:'mean',met:'meet',paid:'pay',ran:'run',
    rose:'rise',risen:'rise',said:'say',saw:'see',seen:'see',sold:'sell',sent:'send',shook:'shake',
    shaken:'shake',shone:'shine',shot:'shoot',shown:'show',sang:'sing',sung:'sing',sank:'sink',
    sunk:'sink',sat:'sit',slept:'sleep',spoke:'speak',spoken:'speak',spent:'spend',stood:'stand',
    stole:'steal',stolen:'steal',struck:'strike',swam:'swim',swum:'swim',taken:'take',took:'take',
    taught:'teach',told:'tell',thought:'think',threw:'throw',thrown:'throw',understood:'understand',
    woke:'wake',woken:'wake',wore:'wear',worn:'wear',won:'win',wrote:'write',written:'write',
    better:'good',best:'good',worse:'bad',worst:'bad',children:'child',men:'man',women:'woman',
    people:'person',feet:'foot',teeth:'tooth',mice:'mouse',crises:'crisis'
  };

  function g1IsRichEntry(e) {
    if (!e || !e.word) return false;
    var hasLv = e.level >= 1 && e.level <= 6;
    var hasEx = g1ExamplesOf(e).length > 0;
    var hasIpa = !!String(e.ipa || '').trim();
    return (hasLv && (hasEx || hasIpa)) || (hasEx && hasIpa);
  }

  function g1LemmaCands(token) {
    var a = String(token || '').toLowerCase().replace(/^'+|'+$/g, '');
    var cands = [];
    function push(w) { if (w && cands.indexOf(w) === -1) cands.push(w); }
    push(a);
    if (G1_IRREG[a]) push(G1_IRREG[a]);
    if (a.endsWith('ies') && a.length > 4) push(a.slice(0, -3) + 'y');
    if (a.endsWith('es') && a.length > 3) { push(a.slice(0, -2)); push(a.slice(0, -1)); }
    if (a.endsWith('s') && a.length > 3) push(a.slice(0, -1));
    if (a.endsWith('ied') && a.length > 4) push(a.slice(0, -3) + 'y');
    if (a.endsWith('ed') && a.length > 4) {
      var st = a.slice(0, -2);
      push(st);
      push(st + 'e');
      if (st.length >= 3 && st[st.length - 1] === st[st.length - 2]) push(st.slice(0, -1));
    }
    if (a.endsWith('d') && a.length > 3) push(a.slice(0, -1));
    if (a.endsWith('ing') && a.length > 5) {
      var st2 = a.slice(0, -3);
      push(st2);
      push(st2 + 'e');
      if (st2.length >= 3 && st2[st2.length - 1] === st2[st2.length - 2]) push(st2.slice(0, -1));
    }
    if (a.endsWith('er') && a.length > 4) {
      var st3 = a.slice(0, -2);
      push(st3);
      push(st3 + 'e');
      if (st3.length >= 3 && st3[st3.length - 1] === st3[st3.length - 2]) push(st3.slice(0, -1));
    }
    if (a.endsWith('est') && a.length > 5) {
      var st4 = a.slice(0, -3);
      push(st4);
      push(st4 + 'e');
    }
    if (a.endsWith('ily') && a.length > 5) push(a.slice(0, -3) + 'y');
    if (a.endsWith('ly') && a.length > 4) push(a.slice(0, -2));
    return cands;
  }

  function g1FindEntryForToken(token) {
    var gloss = window.__KMZ_GLOSS || {};
    var cands = g1LemmaCands(token);
    var roundMap = window.__KMZ_G1_ROUND_MAP || {};
    // 1. Prefer exact Round 1-13 multi-example entry
    for (var r = 0; r < cands.length; r++) {
      if (roundMap[cands[r]] && g1IsRichEntry(roundMap[cands[r]])) return roundMap[cands[r]];
    }
    // 2. Prefer rich native 7000-word entry (with level + IPA/examples) over any bare stub (e.g. "shared" -> "share")
    for (var i = 0; i < cands.length; i++) {
      var e = gloss[cands[i]];
      if (g1IsRichEntry(e)) return e;
    }
    // 3. Fallback to any existing entry with meanings
    for (var j = 0; j < cands.length; j++) {
      var e2 = gloss[cands[j]];
      if (e2 && e2.word && (e2.meanings && e2.meanings.length)) return e2;
    }
    return null;
  }

  function g1RenderExampleSentence(sentence, skipSet, onLookupWord) {
    var p = document.createElement('p');
    var parts = String(sentence || '').split(/([A-Za-z][A-Za-z'-]*)/g).filter(Boolean);
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      if (!/^[A-Za-z]/.test(part)) {
        p.appendChild(document.createTextNode(part));
        continue;
      }
      var low = part.toLowerCase().replace(/^'+|'+$/g, '');
      var entry = G1_STOPWORDS[low] ? null : g1FindEntryForToken(part);
      var ek = entry ? entry.word.toLowerCase() : low;
      if (!entry || (skipSet && (skipSet[ek] || skipSet[low])) || G1_STOPWORDS[ek]) {
        p.appendChild(document.createTextNode(part));
        continue;
      }
      var savedIn = g1SavedFolderOf(entry.word);
      var wrap = el('span', 'relatedWordWrap');
      var btn = el('button', ['relatedWord', savedIn ? 'isSaved' : '', g1LevelClass(entry.level)].filter(Boolean).join(' '), part);
      btn.type = 'button';
      btn.title = savedIn
        ? ('已收藏在 ' + savedIn + (entry.level ? ' · L' + entry.level : ''))
        : ('查看 ' + entry.word + (entry.level ? ' · L' + entry.level : ''));
      (function (eRef) {
        btn.addEventListener('click', function (ev) {
          ev.stopPropagation();
          onLookupWord(eRef, false);
        });
      })(entry);
      wrap.appendChild(btn);
      // Keep immediately trailing punctuation (e.g. ," . ? ! ; :) attached to the word so Safari never wraps punctuation onto a new line
      if (i + 1 < parts.length && !/^[A-Za-z]/.test(parts[i + 1])) {
        var mTrail = parts[i + 1].match(/^([,.;:!?"”’')\]—–-]+)([\s\S]*)$/);
        if (mTrail) {
          wrap.appendChild(document.createTextNode(mTrail[1]));
          if (mTrail[2]) parts[i + 1] = mTrail[2];
          else i++;
        }
      }
      p.appendChild(wrap);
    }
    return p;
  }

  function g1BuildFolderPicker(entry, onChanged) {
    var box = el('div', 'folderPicker');
    box.appendChild(el('p', '', '選擇要存入的自訂資料夾：'));
    var folders = readJsonArray(CUSTOM_FOLDERS_KEY);
    if (folders.length) {
      folders.forEach(function (fname) {
        var b = el('button', '', fname);
        b.type = 'button';
        b.addEventListener('click', function (ev) {
          ev.stopPropagation();
          g1SaveWordToFolder(entry, fname);
          onChanged();
        });
        box.appendChild(b);
      });
    } else {
      box.appendChild(el('span', 'emptyFolderNote', '還沒有自訂資料夾，可以直接在下面新增。'));
    }
    var creator = el('div', 'dialogFolderCreator');
    var inp = document.createElement('input');
    inp.maxLength = 18;
    inp.placeholder = '新增資料夾名稱';
    var addBtn = el('button', '', '新增資料夾');
    addBtn.type = 'button';
    function doAdd() {
      var val = inp.value.trim();
      if (!val) return;
      if (g1AddCustomFolder(val)) {
        g1SaveWordToFolder(entry, val);
        onChanged();
      }
    }
    addBtn.addEventListener('click', function (ev) { ev.stopPropagation(); doAdd(); });
    inp.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); doAdd(); }
    });
    creator.append(inp, addBtn);
    box.appendChild(creator);
    return box;
  }

  function openG1RelatedDialog(entry, openPickerInitially, onSync, historyStack) {
    closeG1RelatedDialog();
    if (!entry || !entry.word) return;
    var showPicker = !!openPickerInitially;
    var stack = Array.isArray(historyStack) ? historyStack : [];

    var overlay = el('div', 'relatedOverlay kmzG1RelatedOverlay');
    overlay.id = 'kmz-g1-related-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', entry.word + ' 說明');
    overlay.addEventListener('click', function (ev) {
      if (ev.target === overlay) closeG1RelatedDialog();
    });

    var dialog = el('div', 'relatedDialog kmzG1RichDialog');
    dialog.addEventListener('click', function (ev) { ev.stopPropagation(); });
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    function renderDialog() {
      dialog.replaceChildren();
      var savedIn = g1SavedFolderOf(entry.word);

      var topActions = el('div', 'kmzG1DialogActions');
      if (stack.length) {
        var crumbBar = el('nav', 'kmzG1Breadcrumb');
        crumbBar.setAttribute('aria-label', '查字歷程');
        stack.forEach(function (prevEntry, idx) {
          if (idx > 0) crumbBar.appendChild(el('span', 'kmzG1CrumbSep', '›'));
          var crumbBtn = el('button', 'kmzG1CrumbBtn', prevEntry.word);
          crumbBtn.type = 'button';
          crumbBtn.title = '回到 ' + prevEntry.word;
          crumbBtn.addEventListener('click', function () {
            openG1RelatedDialog(prevEntry, false, onSync, stack.slice(0, idx));
          });
          crumbBar.appendChild(crumbBtn);
        });
        crumbBar.appendChild(el('span', 'kmzG1CrumbSep', '›'));
        crumbBar.appendChild(el('span', 'kmzG1CrumbCurrent', entry.word));
        topActions.appendChild(crumbBar);
        window.requestAnimationFrame(function () {
          crumbBar.scrollLeft = crumbBar.scrollWidth;
        });
      }
      var closeBtn = el('button', 'closeDialog kmzG1CloseBtn', '關閉');
      closeBtn.type = 'button';
      closeBtn.addEventListener('click', closeG1RelatedDialog);
      topActions.appendChild(closeBtn);
      dialog.appendChild(topActions);

      var panel = el('article', 'wordDetailPanel kmzG1DialogPanel');
      var info = el('div', 'wordInfo');

      var topLine = el('div', 'wordTopLine');
      var starBtn = el('button', savedIn ? 'largeStar isSaved' : 'largeStar', '★');
      starBtn.type = 'button';
      starBtn.title = savedIn ? ('取消收藏：' + savedIn) : '收藏到自訂資料夾';
      starBtn.addEventListener('click', function () {
        if (savedIn) {
          g1RemoveSavedWord(entry.word);
          showPicker = false;
          renderDialog();
          if (onSync) onSync();
        } else {
          showPicker = !showPicker;
          renderDialog();
        }
      });

      var spk = el('button', 'speakButton');
      spk.type = 'button';
      spk.setAttribute('aria-label', '播放 ' + entry.word + ' 發音');
      var ico = el('span', 'speakerIcon');
      ico.setAttribute('aria-hidden', 'true');
      ico.appendChild(el('span', ''));
      spk.appendChild(ico);
      spk.addEventListener('click', function () { g1SpeakWord(entry.word); });

      topLine.append(
        starBtn,
        el('strong', '', entry.word),
        el('span', '', entry.ipa ? ('/' + entry.ipa + '/') : ''),
        spk
      );

      var secLine = el('div', 'wordSecondLine');
      if (entry.level >= 1 && entry.level <= 6) secLine.appendChild(g1MakeLevelBadge(entry.level));
      if (entry.pos) secLine.appendChild(el('span', '', entry.pos));
      secLine.appendChild(el('span', '', (entry.meanings || []).join('；')));

      info.append(topLine, secLine);

      if (savedIn) {
        info.appendChild(el('div', 'savedNotice', '已收藏在「' + savedIn + '」。再點紅色星星可以取消收藏。'));
      } else if (showPicker) {
        info.appendChild(g1BuildFolderPicker(entry, function () {
          showPicker = false;
          renderDialog();
          if (onSync) onSync();
        }));
      }

      panel.appendChild(info);

      var exs = g1ExamplesOf(entry);
      if (exs.length) {
        var exBox = el('div', 'wordExamples');
        var skip = {};
        skip[entry.word.toLowerCase()] = true;
        exs.forEach(function (ex) {
          var row = el('div', '');
          if (ex.pos) row.appendChild(el('span', 'examplePosTag', g1ShortPos(ex.pos)));
          row.appendChild(g1RenderExampleSentence(ex.en, skip, function (nextEntry, openP) {
            openG1RelatedDialog(nextEntry, openP, onSync, stack.concat([entry]));
          }));
          if (ex.zh) row.appendChild(el('span', '', ex.zh));
          exBox.appendChild(row);
        });
        panel.appendChild(exBox);
      }

      dialog.appendChild(panel);
    }

    renderDialog();
  }

  window.__KMZ_G1_WORD_POPUP = function (wordOrEntry, openPicker, onSync) {
    var entry = (typeof wordOrEntry === 'string') ? g1FindEntryForToken(wordOrEntry) : wordOrEntry;
    if (entry) openG1RelatedDialog(entry, !!openPicker, onSync);
  };

  function parseSailStudentSession(raw) {
    try {
      var parsed = typeof raw === 'string' ? JSON.parse(raw || 'null') : raw;
      if (parsed && parsed.id && parsed.grade && parsed.pin) return parsed;
    } catch (e) {}
    return null;
  }

  function loadSailStudentSession() {
    try {
      var deviceSaved = parseSailStudentSession(localStorage.getItem(DEVICE_STUDENT_KEY));
      if (deviceSaved) return deviceSaved;
    } catch (e) {}
    try {
      var tabSaved = parseSailStudentSession(sessionStorage.getItem(SESSION_STUDENT_KEY));
      if (tabSaved) {
        try { localStorage.setItem(DEVICE_STUDENT_KEY, JSON.stringify(tabSaved)); } catch (e2) {}
        return tabSaved;
      }
    } catch (e) {}
    return null;
  }

  function saveSailStudentSession(stu) {
    ACTIVE_SAIL_STUDENT = stu || null;
    try {
      if (stu) {
        var raw = JSON.stringify(stu);
        localStorage.setItem(DEVICE_STUDENT_KEY, raw);
        sessionStorage.setItem(SESSION_STUDENT_KEY, raw);
      } else {
        localStorage.removeItem(DEVICE_STUDENT_KEY);
        sessionStorage.removeItem(SESSION_STUDENT_KEY);
      }
    } catch (e) {}
  }

  function currentSailStudent() {
    if (ACTIVE_SAIL_STUDENT && ACTIVE_SAIL_STUDENT.id) return ACTIVE_SAIL_STUDENT;
    var saved = loadSailStudentSession();
    if (saved) ACTIVE_SAIL_STUDENT = saved;
    return ACTIVE_SAIL_STUDENT;
  }

  function g1ScopedStorageKey(baseKey) {
    if (TEACHER_PREVIEW) return baseKey + '::teacher-preview';
    var stu = currentSailStudent();
    return stu && stu.id ? (baseKey + '::' + stu.id) : (baseKey + '::guest');
  }

  function setTeacherPreview(on) {
    TEACHER_PREVIEW = !!on;
    try {
      if (TEACHER_PREVIEW) {
        sessionStorage.setItem(TEACHER_PREVIEW_KEY, '1');
        localStorage.setItem(TEACHER_PREVIEW_KEY, '1');
      } else {
        sessionStorage.removeItem(TEACHER_PREVIEW_KEY);
        localStorage.removeItem(TEACHER_PREVIEW_KEY);
      }
    } catch (e) {}
  }

  function teacherPreviewSaved() {
    try {
      return sessionStorage.getItem(TEACHER_PREVIEW_KEY) === '1' || localStorage.getItem(TEACHER_PREVIEW_KEY) === '1';
    } catch (e) { return false; }
  }

  function returnToTeacherAdmin() {
    setTeacherPreview(false);
    var pin = (typeof ADMIN_STATE !== 'undefined' && ADMIN_STATE.pin) || loadSavedTeacherPin();
    var grade = (typeof ADMIN_STATE !== 'undefined' && ADMIN_STATE.grade) || 'g1';
    if (!pin) {
      openTeacherAdmin();
      return;
    }
    var cached = ADMIN_STATE.cache[grade];
    if (cached && cached.ok) {
      renderAdminDashboard(pin, grade, 'matrix', cached);
      return;
    }
    openTeacherAdmin();
  }

  function sailHydrateCleanProgress(records) {
    var passMap = g1LoadVocabPassMap();
    var readMap = g1LoadReadProgMap();
    Object.keys(records || {}).forEach(function (missionId) {
      var rec = records[missionId];
      if (!rec || !missionId) return;
      if (missionId.indexOf('G1-L') === 0 || missionId.indexOf('G2-L') === 0) {
        if (window.__KMZ_G1_LISTENING && window.__KMZ_G1_LISTENING.hydrateRecord) {
          window.__KMZ_G1_LISTENING.hydrateRecord(missionId, rec);
        }
        return;
      }
      if (rec.reviewDone) {
        var prevPass = passMap[missionId] || {};
        passMap[missionId] = {
          passed: true,
          bestScore: Math.max(Number(prevPass.bestScore) || 0, Number(rec.reviewAccuracy) || 0),
          bestCorrect: Number(prevPass.bestCorrect) || 0,
          lastScore: Number(rec.reviewAccuracy) || Number(prevPass.lastScore) || 0,
          lastCorrect: Number(prevPass.lastCorrect) || 0,
          total: Number(prevPass.total) || 0,
          attempts: Number(prevPass.attempts) || 1,
          passedAt: prevPass.passedAt || Date.now(),
          lastWrongWords: Array.isArray(rec.unknownVocab) ? rec.unknownVocab.slice() : (prevPass.lastWrongWords || [])
        };
      }
      if (rec.examDone || rec.clearDone || (rec.answers && Object.keys(rec.answers).length)) {
        var prevRead = readMap[missionId] || {};
        var cloudCheck = rec.errorReasons && rec.errorReasons.selfCheck;
        readMap[missionId] = {
          answers: rec.answers && Object.keys(rec.answers).length ? rec.answers : (prevRead.answers || {}),
          submitted: !!(rec.examDone || prevRead.submitted),
          correctCount: rec.examDone ? (Number(rec.correctCount) || 0) : (Number(prevRead.correctCount) || 0),
          total: Number(rec.totalCount) || Number(prevRead.total) || 5,
          completedReview: !!(rec.clearDone || prevRead.completedReview),
          selfCheck: cloudCheck || prevRead.selfCheck || null,
          wrongIds: Array.isArray(rec.wrongIds) && rec.wrongIds.length ? rec.wrongIds.slice() : (prevRead.wrongIds || []),
          updatedAt: Date.now()
        };
      }
    });
    try { localStorage.setItem(g1ScopedStorageKey(G1_VOCAB_PASS_KEY), JSON.stringify(passMap)); } catch (e) {}
    try { localStorage.setItem(g1ScopedStorageKey(G1_READ_PROG_KEY), JSON.stringify(readMap)); } catch (e) {}
  }

  function sailSyncFolderProgress(folderId) {
    if (TEACHER_PREVIEW) return;
    var stu = currentSailStudent();
    if (!stu || !folderId) return;
    var pass = g1LoadVocabPassMap()[folderId] || {};
    var read = g1LoadReadProgMap()[folderId] || {};
    var total = Number(read.total) || 5;
    var correct = Number(read.correctCount) || 0;
    api.saveProgress({
      id: stu.id,
      name: stu.name,
      grade: stu.grade,
      pin: stu.pin
    }, folderId, {
      reviewDone: !!pass.passed,
      reviewAccuracy: Number(pass.bestScore) || 0,
      examDone: !!read.submitted,
      examScore: read.submitted ? g1CalcScore(correct, total) : null,
      correctCount: correct,
      totalCount: total,
      clearDone: !!read.completedReview,
      answers: read.answers || {},
      wrongIds: read.wrongIds || [],
      unknownVocab: Array.isArray(pass.lastWrongWords) ? pass.lastWrongWords : [],
      errorReasons: { selfCheck: read.selfCheck || null }
    }).catch(function () {});
  }

  function sailWrongReadingIds(folder, answers) {
    var ids = [];
    (folder && folder.questions || []).forEach(function (q, i) {
      var picked = answers ? (answers[i] || answers[String(i)] || '') : '';
      if (picked && picked !== q.answer) ids.push(String(i));
    });
    return ids;
  }

  function sailSelfCheckOf(rec) {
    var reasons = rec && rec.errorReasons;
    if (reasons && reasons.selfCheck) return reasons.selfCheck;
    if (rec && rec.selfCheck) return rec.selfCheck;
    return null;
  }

  function sailReadingCheckItem(selfCheck, index) {
    var reading = selfCheck && selfCheck.reading;
    if (!reading) return null;
    return reading[index] || reading[String(index)] || null;
  }

  function sailSelfCheckItemDone(item) {
    return !!(item && typeof item.know === 'boolean' && typeof item.needExplain === 'boolean');
  }

  function sailSelfCheckReady(folder, answers, selfCheck, wrongWords) {
    var ids = sailWrongReadingIds(folder, answers);
    for (var i = 0; i < ids.length; i++) {
      if (!sailSelfCheckItemDone(sailReadingCheckItem(selfCheck, ids[i]))) return false;
    }
    if (wrongWords && wrongWords.length && !sailSelfCheckItemDone(selfCheck && selfCheck.vocab)) return false;
    return true;
  }

  function sailRecordNeedsHelp(rec) {
    var selfCheck = sailSelfCheckOf(rec);
    if (!selfCheck) return false;
    var reading = selfCheck.reading || {};
    var keys = Object.keys(reading);
    for (var i = 0; i < keys.length; i++) {
      var item = reading[keys[i]];
      if (item && (item.know === false || item.needExplain === true)) return true;
    }
    return !!(selfCheck.vocab && (selfCheck.vocab.know === false || selfCheck.vocab.needExplain === true));
  }

  function sailSessionRejected(res) {
    if (!res) return false;
    if (res.needsPinSetup) return true;
    return /密碼|找不到這位學生/.test(String(res.error || ''));
  }

  function sailRefreshStudentProgress(stu) {
    if (!stu || !stu.id) return Promise.resolve(false);
    return api.loginStudent(stu.grade, stu.id, stu.pin, true).then(function (res) {
      if (res && res.ok) {
        sailHydrateCleanProgress(res.records || {});
        return true;
      }
      if (sailSessionRejected(res)) {
        saveSailStudentSession(null);
        return false;
      }
      return true;
    }).catch(function () {
      return true;
    });
  }

  function g1LoadVocabPassMap() {
    try {
      var parsed = JSON.parse(localStorage.getItem(g1ScopedStorageKey(G1_VOCAB_PASS_KEY)) || '{}');
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch (e) { return {}; }
  }

  var G1_QUIZ_TARGET_COUNT = 50;
  var G1_QUIZ_PASS_CORRECT = 45;

  function g1PassThresholdOf(total) {
    return total >= G1_QUIZ_TARGET_COUNT ? G1_QUIZ_PASS_CORRECT : Math.ceil(total * 0.9);
  }

  function g1RecordVocabAttempt(folderId, score, correct, total, wrongWords) {
    var map = g1LoadVocabPassMap();
    var prev = map[folderId] || {};
    var passNeed = g1PassThresholdOf(total);
    var passedNow = correct >= passNeed;
    var best = Math.max(Number(prev.bestScore) || 0, score);
    var bestCorrect = Math.max(Number(prev.bestCorrect) || 0, correct);
    map[folderId] = {
      passed: !!(prev.passed || passedNow),
      bestScore: best,
      bestCorrect: bestCorrect,
      lastScore: score,
      lastCorrect: correct,
      total: total,
      attempts: (Number(prev.attempts) || 0) + 1,
      passedAt: (prev.passed ? prev.passedAt : (passedNow ? Date.now() : 0)),
      lastWrongWords: Array.isArray(wrongWords) ? wrongWords.slice() : (prev.lastWrongWords || [])
    };
    try { localStorage.setItem(g1ScopedStorageKey(G1_VOCAB_PASS_KEY), JSON.stringify(map)); } catch (e) {}
    sailSyncFolderProgress(folderId);
    return map[folderId];
  }

  function g1FormatScore(score) {
    var r = Math.round(score * 10) / 10;
    if (Math.abs(r - Math.round(r)) < 0.05) return String(Math.round(r));
    return r.toFixed(1);
  }

  function g1CalcScore(correct, total) {
    if (!total || correct <= 0) return 0;
    if (correct >= total) return 100;
    return Math.round((correct * 1000) / total) / 10;
  }

  function g1Shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = a[i];
      a[i] = a[j];
      a[j] = tmp;
    }
    return a;
  }

  function g1MeaningTokens(zh) {
    return String(zh || '')
      .split(/[；;、,，。／/（）()\s]+/)
      .map(function (s) { return s.replace(/[的地得著了]$/, '').trim(); })
      .filter(function (s) { return s.length >= 2; });
  }

  function g1IsConfusablePair(a, b) {
    if (!a || !b) return true;
    var wa = String(a.word || '').toLowerCase();
    var wb = String(b.word || '').toLowerCase();
    if (wa === wb) return true;
    if (a.zh === b.zh) return true;
    // Avoid pairing same word family (e.g., decorate/decoration, economic/economy, survive/survival)
    if (wa.indexOf(' ') === -1 && wb.indexOf(' ') === -1 && wa.length >= 4 && wb.length >= 4) {
      var minLen = Math.min(wa.length, wb.length);
      var prefixLen = minLen >= 6 ? 5 : 4;
      if (wa.slice(0, prefixLen) === wb.slice(0, prefixLen)) return true;
    }
    var ta = g1MeaningTokens(a.zh);
    var tb = g1MeaningTokens(b.zh);
    for (var i = 0; i < ta.length; i++) {
      for (var j = 0; j < tb.length; j++) {
        if (ta[i] === tb[j]) return true;
      }
    }
    return false;
  }

  function g1PosTagsOf(item) {
    var raw = String((item && item.pos) || '').toLowerCase();
    var tags = [];
    if (/\bphr/.test(raw) || /\s/.test(String((item && item.word) || ''))) tags.push('phr');
    if (/\badj/.test(raw)) tags.push('adj');
    if (/\badv/.test(raw)) tags.push('adv');
    if (/(^|[^a-z])v(\.|\/|$)/.test(raw) || /\bvt\b|\bvi\b|\bverb/.test(raw)) tags.push('v');
    if (/(^|[^a-z])n(\.|\/|$)/.test(raw) || /\bnoun/.test(raw)) tags.push('n');
    return tags;
  }

  function g1PrimaryPos(item) {
    var raw = String((item && item.pos) || '').toLowerCase().trim();
    if (/\s/.test(String((item && item.word) || '')) || raw.indexOf('phr') === 0) return 'phr';
    var first = raw.split(/[\/,;\s]+/)[0] || '';
    if (first.indexOf('adj') === 0) return 'adj';
    if (first.indexOf('adv') === 0) return 'adv';
    if (first === 'v.' || first === 'v' || first === 'vt.' || first === 'vi.' || first === 'verb') return 'v';
    if (first === 'n.' || first === 'n' || first === 'noun') return 'n';
    var tags = g1PosTagsOf(item);
    return tags[0] || '';
  }

  function g1SharesPos(a, b) {
    var ta = g1PosTagsOf(a);
    var tb = g1PosTagsOf(b);
    for (var i = 0; i < ta.length; i++) {
      if (tb.indexOf(ta[i]) !== -1) return true;
    }
    return false;
  }

  function g1SortByLowestUsage(list, usageMap, targetZhLen) {
    // Shuffle first so equal-usage candidates are randomized, then sort by lowest distractor reuse count
    // (tie-break gently toward similar Chinese gloss length so 1-word concrete nouns don't dominate)
    var shuffled = g1Shuffle(list);
    return shuffled.sort(function (a, b) {
      var ua = usageMap[a.word] || 0;
      var ub = usageMap[b.word] || 0;
      if (ua !== ub) return ua - ub;
      var da = Math.abs((a.zh || '').length - targetZhLen);
      var db = Math.abs((b.zh || '').length - targetZhLen);
      if (Math.abs(da - db) >= 4) return da - db;
      return 0;
    });
  }

  function g1PickDistractors(target, pool, usageMap) {
    var strict = pool.filter(function (cand) { return !g1IsConfusablePair(target, cand); });
    var tPrim = g1PrimaryPos(target);
    var tLen = (target.zh || '').length;

    // Tier 1: Exact primary POS match (e.g., adj <-> adj, v <-> v, n <-> n, phr <-> phr)
    var tier1 = strict.filter(function (c) { return tPrim && g1PrimaryPos(c) === tPrim; });
    // Tier 2: Any shared POS tag (e.g., v./n. matches v. or n.)
    var tier2 = strict.filter(function (c) { return g1SharesPos(target, c); });
    // Tier 3: Compatible modifier fallback for adv/phr (adv <-> adj/phr, never random concrete nouns first)
    var tier3 = (tPrim === 'adv' || tPrim === 'phr')
      ? strict.filter(function (c) {
          var p = g1PrimaryPos(c);
          return p === 'adv' || p === 'adj' || p === 'phr';
        })
      : [];

    var chosen = [];
    function tryAddFrom(list) {
      if (chosen.length >= 3 || !list.length) return;
      var ranked = g1SortByLowestUsage(list, usageMap, tLen);
      for (var r = 0; r < ranked.length && chosen.length < 3; r++) {
        var cand = ranked[r];
        var clash = false;
        for (var i = 0; i < chosen.length; i++) {
          if (chosen[i].word === cand.word || g1IsConfusablePair(chosen[i], cand)) {
            clash = true; break;
          }
        }
        if (!clash) chosen.push(cand);
      }
    }

    tryAddFrom(tier1);
    if (chosen.length < 3) tryAddFrom(tier2);
    if (chosen.length < 3) tryAddFrom(tier3);
    if (chosen.length < 3) tryAddFrom(strict);
    if (chosen.length < 3) {
      tryAddFrom(pool.filter(function (c) { return c.word !== target.word && c.zh !== target.zh; }));
    }
    chosen.forEach(function (c) {
      usageMap[c.word] = (usageMap[c.word] || 0) + 1;
    });
    return chosen.slice(0, 3);
  }

  function g1BuildVocabQuiz(folder) {
    var pool = [];
    (folder.words || []).forEach(function (item) {
      var entry = g1ResolveEntry(item);
      var zh = (entry.meanings || []).join('；').trim();
      if (!entry.word || !zh) return;
      pool.push({
        word: entry.word,
        pos: entry.pos || '',
        zh: zh
      });
    });
    var ordered = g1Shuffle(pool).slice(0, Math.min(G1_QUIZ_TARGET_COUNT, pool.length));
    var usageMap = {};
    return ordered.map(function (target, idx) {
      var wrong = g1PickDistractors(target, pool, usageMap);
      var opts = g1Shuffle([
        { word: target.word, zh: target.zh, ok: true }
      ].concat(wrong.map(function (w) {
        return { word: w.word, zh: w.zh, ok: false };
      })));
      var ansIdx = 0;
      for (var i = 0; i < opts.length; i++) {
        if (opts[i].ok) { ansIdx = i; break; }
      }
      return {
        idx: idx,
        word: target.word,
        pos: target.pos,
        zh: target.zh,
        options: opts,
        answer: 'ABCD'[ansIdx]
      };
    });
  }

  function g1ReadQuizProgressMap() {
    try {
      var parsed = JSON.parse(localStorage.getItem(g1ScopedStorageKey(G1_QUIZ_STATE_KEY)) || '{}');
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch (e) { return {}; }
  }

  function g1SaveQuizSession(stateObj) {
    try {
      if (!stateObj || !stateObj.folderId) return;
      var map = g1ReadQuizProgressMap();
      map[stateObj.folderId] = stateObj;
      localStorage.setItem(g1ScopedStorageKey(G1_QUIZ_STATE_KEY), JSON.stringify(map));
    } catch (e) {}
  }

  function g1LoadQuizSession(folderId) {
    try {
      var map = g1ReadQuizProgressMap();
      var parsed = map[folderId];
      if (parsed && parsed.folderId === folderId && Array.isArray(parsed.questions) && parsed.questions.length) {
        return parsed;
      }
    } catch (e) {}
    return null;
  }

  function g1ClearQuizSession(folderId) {
    try {
      var map = g1ReadQuizProgressMap();
      if (map[folderId]) {
        delete map[folderId];
        localStorage.setItem(g1ScopedStorageKey(G1_QUIZ_STATE_KEY), JSON.stringify(map));
      }
    } catch (e) {}
  }

  function g1LoadReadProgMap() {
    try {
      var parsed = JSON.parse(localStorage.getItem(g1ScopedStorageKey(G1_READ_PROG_KEY)) || '{}');
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch (e) { return {}; }
  }

  function g1SaveReadProg(folderId, rec) {
    try {
      var map = g1LoadReadProgMap();
      map[folderId] = rec;
      localStorage.setItem(g1ScopedStorageKey(G1_READ_PROG_KEY), JSON.stringify(map));
    } catch (e) {}
    sailSyncFolderProgress(folderId);
  }

  function g1RenderSentenceNodesInto(container, text, skipSet, onLookupWord) {
    var parts = String(text || '').split(/([A-Za-z][A-Za-z'-]*)/g).filter(Boolean);
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      if (!/^[A-Za-z]/.test(part)) {
        container.appendChild(document.createTextNode(part));
        continue;
      }
      var low = part.toLowerCase().replace(/^'+|'+$/g, '');
      var entry = G1_STOPWORDS[low] ? null : g1FindEntryForToken(part);
      var ek = entry ? entry.word.toLowerCase() : low;
      if (!entry || (skipSet && (skipSet[ek] || skipSet[low])) || G1_STOPWORDS[ek]) {
        container.appendChild(document.createTextNode(part));
        continue;
      }
      var savedIn = g1SavedFolderOf(entry.word);
      var wrap = el('span', 'relatedWordWrap');
      var btn = el('button', ['relatedWord', savedIn ? 'isSaved' : '', g1LevelClass(entry.level)].filter(Boolean).join(' '), part);
      btn.type = 'button';
      btn.title = savedIn
        ? ('已收藏在 ' + savedIn + (entry.level ? ' · L' + entry.level : ''))
        : ('查看 ' + entry.word + (entry.level ? ' · L' + entry.level : ''));
      (function (eRef) {
        btn.addEventListener('click', function (ev) {
          ev.stopPropagation();
          onLookupWord(eRef, false);
        });
      })(entry);
      wrap.appendChild(btn);
      if (i + 1 < parts.length && !/^[A-Za-z]/.test(parts[i + 1])) {
        var mTrail = parts[i + 1].match(/^([,.;:!?"”’')\]—–-]+)([\s\S]*)$/);
        if (mTrail) {
          wrap.appendChild(document.createTextNode(mTrail[1]));
          if (mTrail[2]) parts[i + 1] = mTrail[2];
          else i++;
        }
      }
      container.appendChild(wrap);
    }
  }

  function openG1SentenceZhModal(sentObj) {
    closeG1SentDialog();
    if (!sentObj) return;
    var overlay = el('div', 'relatedOverlay kmzG1SentOverlay');
    overlay.id = 'kmz-g1-sent-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', '單句結構與翻譯');
    overlay.addEventListener('click', function (ev) {
      if (ev.target === overlay) closeG1SentDialog();
    });

    var dialog = el('div', 'relatedDialog kmzG1SentDialog');
    dialog.addEventListener('click', function (ev) { ev.stopPropagation(); });

    var head = el('div', 'kmzG1DialogActions');
    head.appendChild(el('span', 'kmzG1SentDialogTag', '單句結構與翻譯'));
    var closeBtn = el('button', 'closeDialog kmzG1CloseBtn', '關閉');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeG1SentDialog);
    head.appendChild(closeBtn);
    dialog.appendChild(head);

    var enTree = Array.isArray(sentObj.enTree) && sentObj.enTree.length ? sentObj.enTree : null;
    var zhTree = Array.isArray(sentObj.zhTree) && sentObj.zhTree.length ? sentObj.zhTree : null;
    var tipsMap = (sentObj.tips && typeof sentObj.tips === 'object') ? sentObj.tips : {};
    var hasTips = Object.keys(tipsMap).length > 0;

    if (enTree) {
      var activeTipId = null;
      var skelTargets = [];

      var toolbar = el('div', 'kmzG1SentToolbar');
      var legend = el('div', 'kmzG1SentLegend');
      [
        { cls: 'is-s', label: 'S 主詞' },
        { cls: 'is-v', label: 'V 動詞' },
        { cls: 'is-noun', label: '名(不可省)' },
        { cls: 'is-adj', label: '形(修飾)' },
        { cls: 'is-adv', label: '副(背景)' }
      ].forEach(function (lg) {
        var item = el('span', 'kmzG1SentLegendItem');
        item.appendChild(el('span', 'kmzG1SentLegendDot ' + lg.cls));
        item.appendChild(document.createTextNode(lg.label));
        legend.appendChild(item);
      });
      toolbar.appendChild(legend);

      function treeHasDimmable(nodes) {
        if (!Array.isArray(nodes)) return false;
        for (var i = 0; i < nodes.length; i++) {
          var nd = nodes[i];
          if (!nd) continue;
          if (nd.r === 'mod' || nd.r === 'adj' || nd.r === 'adv') return true;
          if (nd.c && treeHasDimmable(nd.c)) return true;
        }
        return false;
      }

      if (treeHasDimmable(enTree) || treeHasDimmable(zhTree)) {
        var skelBtn = el('button', 'kmzG1SkelToggle', '只看骨幹');
        skelBtn.type = 'button';
        skelBtn.setAttribute('aria-pressed', 'false');
        skelBtn.addEventListener('click', function () {
          var nextActive = !skelBtn.classList.contains('isActive');
          skelTargets.forEach(function (node) {
            node.classList.toggle('isSkeletonOnly', nextActive);
          });
          skelBtn.classList.toggle('isActive', nextActive);
          skelBtn.setAttribute('aria-pressed', nextActive ? 'true' : 'false');
          skelBtn.textContent = nextActive ? '顯示完整句' : '只看骨幹';
        });
        toolbar.appendChild(skelBtn);
      }
      dialog.appendChild(toolbar);

      var enBox = el('div', 'kmzG1SentDialogEn isAnnotated');
      skelTargets.push(enBox);

      var tipCard = el('div', 'kmzG1GrammarTipCard isHidden');

      var zhWrap = null;
      var zhBox = null;
      if (zhTree || sentObj.zh) {
        zhWrap = el('div', 'kmzG1SentDialogBlock');
        var zhLabelRow = el('div', 'kmzG1SentLabelRow');
        zhLabelRow.appendChild(el('div', 'kmzG1SentDialogLabel', '中文翻譯'));
        if (hasTips) {
          zhLabelRow.appendChild(el('span', 'kmzG1TapHint', '點彩色區塊看文法提醒'));
        }
        zhWrap.appendChild(zhLabelRow);
        if (zhTree) {
          zhBox = el('p', 'kmzG1SentDialogZh isAnnotatedZh');
          skelTargets.push(zhBox);
          zhWrap.appendChild(zhBox);
        } else {
          zhWrap.appendChild(el('p', 'kmzG1SentDialogZh', sentObj.zh));
        }
      }

      function syncSelectionUI() {
        var allFams = dialog.querySelectorAll('[data-tip-id]');
        for (var i = 0; i < allFams.length; i++) {
          var fn = allFams[i];
          fn.classList.toggle('isSelected', !!activeTipId && fn.getAttribute('data-tip-id') === activeTipId);
        }
        var allHosts = dialog.querySelectorAll('[data-host]');
        var activeFam = (activeTipId && tipsMap[activeTipId]) ? tipsMap[activeTipId].fam : '';
        for (var j = 0; j < allHosts.length; j++) {
          var hn = allHosts[j];
          hn.classList.remove('isHostLit-noun', 'isHostLit-adj', 'isHostLit-adv');
          if (activeTipId && activeFam) {
            var hList = (hn.getAttribute('data-host') || '').split(',');
            if (hList.indexOf(activeTipId) >= 0) {
              hn.classList.add('isHostLit-' + activeFam);
            }
          }
        }
        if (activeTipId && tipsMap[activeTipId]) {
          var tInfo = tipsMap[activeTipId];
          tipCard.className = 'kmzG1GrammarTipCard is-' + (tInfo.fam || 'noun');
          tipCard.replaceChildren();
          tipCard.appendChild(el('div', 'kmzG1GrammarTipTitle', tInfo.title || ''));
          tipCard.appendChild(el('div', 'kmzG1GrammarTipBody', tInfo.body || ''));
        } else {
          tipCard.className = 'kmzG1GrammarTipCard isHidden';
          tipCard.replaceChildren();
        }
      }

      function toggleTip(tid, ev) {
        if (ev) ev.stopPropagation();
        if (!tid || !tipsMap[tid]) return;
        activeTipId = (activeTipId === tid) ? null : tid;
        syncSelectionUI();
      }

      function renderTreeNodes(nodes, isZh, parentEl) {
        if (!Array.isArray(nodes)) return;
        nodes.forEach(function (nd) {
          if (!nd) return;
          var r = nd.r || '';
          var hostAttr = Array.isArray(nd.host) && nd.host.length ? nd.host.join(',') : '';

          if (r === 'gap') {
            var gb = el('span', 'kmzG1GapBadge is-' + (nd.fam || 'adj'), nd.t || '');
            if (nd.id && tipsMap[nd.id]) {
              gb.classList.add('isClickable');
              gb.addEventListener('click', function (ev) { toggleTip(nd.id, ev); });
            }
            parentEl.appendChild(gb);
            return;
          }

          if (r === 'noun' || r === 'adj' || r === 'adv') {
            var famCls = 'kmzG1Fam kmzG1Fam' + (r === 'noun' ? 'Noun' : r === 'adj' ? 'Adj' : 'Adv') + (isZh ? ' isZh' : '');
            var wrap = el('span', famCls);
            if (nd.id) {
              wrap.setAttribute('data-tip-id', nd.id);
              if (tipsMap[nd.id]) {
                wrap.setAttribute('role', 'button');
                wrap.setAttribute('tabindex', '0');
                wrap.addEventListener('click', function (ev) { toggleTip(nd.id, ev); });
                wrap.addEventListener('keydown', function (ev) {
                  if (ev.key === 'Enter' || ev.key === ' ') {
                    ev.preventDefault();
                    toggleTip(nd.id, ev);
                  }
                });
              }
            }
            if (!isZh && nd.pill) {
              var pillCls = 'kmzG1MiniPill is-' + r + (nd.pill === 'S 主詞' ? ' is-subj' : '');
              wrap.appendChild(el('span', pillCls, nd.pill));
            }
            if (Array.isArray(nd.c)) {
              renderTreeNodes(nd.c, isZh, wrap);
            } else if (nd.t) {
              wrap.appendChild(document.createTextNode(nd.t));
            }
            parentEl.appendChild(wrap);
            return;
          }

          if (r === 's' || r === 'v') {
            if (!isZh) {
              var chip = el('span', 'kmzG1RubyChip');
              chip.appendChild(el('span', 'kmzG1RubyTag is-' + r, r === 's' ? 'S' : 'V'));
              var inner = el('span', 'kmzG1Chunk is-' + r, nd.t || '');
              if (hostAttr) inner.setAttribute('data-host', hostAttr);
              chip.appendChild(inner);
              parentEl.appendChild(chip);
            } else {
              var zm = el('span', 'kmzG1ZhMark is-' + r, nd.t || '');
              if (hostAttr) zm.setAttribute('data-host', hostAttr);
              parentEl.appendChild(zm);
            }
            return;
          }

          if (r === 'conn') {
            var cn = el('span', isZh ? 'kmzG1ZhMark is-conn' : 'kmzG1Chunk is-conn', nd.t || '');
            if (hostAttr) cn.setAttribute('data-host', hostAttr);
            parentEl.appendChild(cn);
            return;
          }

          if (r === 'mod') {
            var md = el('span', 'kmzG1ChunkMod', nd.t || '');
            if (hostAttr) md.setAttribute('data-host', hostAttr);
            parentEl.appendChild(md);
            return;
          }

          if (hostAttr) {
            var ht = el('span', 'kmzG1HostTarget', nd.t || '');
            ht.setAttribute('data-host', hostAttr);
            parentEl.appendChild(ht);
          } else if (Array.isArray(nd.c)) {
            renderTreeNodes(nd.c, isZh, parentEl);
          } else if (nd.t) {
            parentEl.appendChild(document.createTextNode(nd.t));
          }
        });
      }

      renderTreeNodes(enTree, false, enBox);
      if (zhBox && zhTree) renderTreeNodes(zhTree, true, zhBox);

      dialog.appendChild(enBox);
      dialog.appendChild(tipCard);
      if (zhWrap) dialog.appendChild(zhWrap);
    } else {
      dialog.appendChild(el('p', 'kmzG1SentDialogEn', sentObj.text || ''));
      if (sentObj.zh) {
        var zhFallback = el('div', 'kmzG1SentDialogBlock');
        zhFallback.appendChild(el('div', 'kmzG1SentDialogLabel', '中文翻譯'));
        zhFallback.appendChild(el('p', 'kmzG1SentDialogZh', sentObj.zh));
        dialog.appendChild(zhFallback);
      }
      if (sentObj.syntax) {
        var synWrap = el('div', 'kmzG1SentDialogBlock isSyntax');
        synWrap.appendChild(el('div', 'kmzG1SentDialogLabel', '句子骨架切塊'));
        synWrap.appendChild(el('p', 'kmzG1SentDialogSyn', sentObj.syntax));
        dialog.appendChild(synWrap);
      }
    }

    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
  }

  function openSailCleanLogin(grade, afterLogin) {
    var g = sailNormGrade(grade);
    var gTitle = sailGradeTitle(g);
    saveG1Route({ grade: g, view: 'login', id: '' }, 'replace');
    openG1CleanWindow(gTitle + '｜學生登入', function (view) {
      view.body.replaceChildren();
      var card = el('div', 'kmzSGCard');
      card.appendChild(el('h3', '', '請先登入再開始閱讀'));
      var intro = el('p', 'kmzSGMuted', '正在準備登入說明...');
      card.appendChild(intro);
      var loading = el('p', 'kmzSGMuted', '正在載入名單...');
      card.appendChild(loading);
      view.body.appendChild(card);

      api.getRosterAndReleases(g).then(function (res) {
        loading.remove();
        if (!res || !res.ok) {
          card.appendChild(el('p', 'kmzSGError', '名單載入失敗，請重新整理後再試。'));
          return;
        }
        var roster = sailRosterForGrade(g, res.roster || []);
        var anyNeedPin = roster.some(function (s) { return s.needsPin; });
        intro.textContent = anyNeedPin
          ? '選擇自己的班級座號與姓名。第一次登入請自己設定 4 到 8 位數字密碼；之後用同一組密碼進入。同一台裝置會記得你已登入，下次打開就不用再輸入。若要換成別人，請按「切換學生」。'
          : '選擇自己的座號與姓名，並輸入密碼。同一台裝置會記得你已登入，下次打開就不用再輸入。若要換成別人，請按「切換學生」。';
        var form = el('form', 'kmzSGLoginForm');
        var stuLabel = el('label', 'kmzSGField');
        stuLabel.appendChild(el('span', '', '選擇班級座號與姓名'));
        var sel = el('select', 'kmzSGSelect');
        roster.forEach(function (s) {
          var opt = document.createElement('option');
          opt.value = s.id;
          opt.textContent = sailStudentLabel(s);
          sel.appendChild(opt);
        });
        stuLabel.appendChild(sel);

        var pinLabel = el('label', 'kmzSGField');
        var pinCaption = el('span', '', '輸入密碼');
        pinLabel.appendChild(pinCaption);
        var pinInput = el('input', 'kmzSGInput');
        pinInput.type = 'password';
        pinInput.inputMode = 'numeric';
        pinInput.maxLength = 8;
        pinInput.placeholder = '請輸入密碼';
        pinInput.autocomplete = 'current-password';
        pinLabel.appendChild(pinInput);

        var pin2Label = el('label', 'kmzSGField');
        pin2Label.appendChild(el('span', '', '再輸入一次密碼'));
        var pin2Input = el('input', 'kmzSGInput');
        pin2Input.type = 'password';
        pin2Input.inputMode = 'numeric';
        pin2Input.maxLength = 8;
        pin2Input.placeholder = '請再輸入一次';
        pin2Label.appendChild(pin2Input);
        pin2Label.style.display = 'none';

        var err = el('p', 'kmzSGError', '');
        var submit = el('button', 'kmzSGPrimaryBtn', '登入並進入' + gTitle);
        submit.type = 'submit';
        form.append(stuLabel, pinLabel, pin2Label, err, submit);

        function selectedStudent() {
          return roster.filter(function (s) { return s.id === sel.value; })[0] || {};
        }
        function refreshPinMode() {
          var picked = selectedStudent();
          var setup = !!picked.needsPin;
          pinCaption.textContent = setup ? '設定自己的密碼（4 到 8 位數字）' : '輸入密碼';
          pinInput.placeholder = setup ? '請設定密碼' : '請輸入密碼';
          pinInput.autocomplete = setup ? 'new-password' : 'current-password';
          pin2Label.style.display = setup ? '' : 'none';
          submit.textContent = setup ? ('設定密碼並進入' + gTitle) : ('登入並進入' + gTitle);
        }
        sel.addEventListener('change', refreshPinMode);
        refreshPinMode();

        function finishLogin(loginRes, enteredPin) {
          setTeacherPreview(false);
          var picked = selectedStudent();
          saveSailStudentSession({
            grade: g,
            id: (loginRes.student && loginRes.student.id) || sel.value,
            seat: picked.seat || (loginRes.student && loginRes.student.seat) || '',
            klass: picked.klass || '',
            name: picked.name || (loginRes.student && loginRes.student.name) || '',
            pin: loginRes.usedPin || enteredPin
          });
          sailHydrateCleanProgress(loginRes.records || {});
          if (typeof afterLogin === 'function') afterLogin();
          else openG1CleanFolders('push', g);
        }

        form.addEventListener('submit', function (e) {
          e.preventDefault();
          err.textContent = '';
          var picked = selectedStudent();
          var enteredPin = pinInput.value.trim();
          var setup = !!picked.needsPin;
          if (!/^\d{4,8}$/.test(enteredPin)) {
            err.textContent = '密碼請使用 4 到 8 位數字。';
            return;
          }
          if (setup && enteredPin !== pin2Input.value.trim()) {
            err.textContent = '兩次輸入的密碼不一樣，請再確認。';
            return;
          }
          submit.disabled = true;
          submit.textContent = setup ? '設定中...' : '登入中...';
          var req = setup
            ? api.setStudentPin(g, sel.value, enteredPin)
            : api.loginStudent(g, sel.value, enteredPin, true);
          req.then(function (loginRes) {
            submit.disabled = false;
            refreshPinMode();
            if (loginRes && loginRes.needsPinSetup) {
              picked.needsPin = true;
              refreshPinMode();
              err.textContent = '第一次登入請先設定自己的密碼。';
              return;
            }
            if (!loginRes || !loginRes.ok) {
              err.textContent = (loginRes && loginRes.error) || '登入失敗，請確認姓名與密碼。';
              return;
            }
            finishLogin(loginRes, enteredPin);
          }).catch(function () {
            submit.disabled = false;
            refreshPinMode();
            err.textContent = '連線失敗，請稍後再試。';
          });
        });
        card.appendChild(form);

        var tWrap = el('div', 'kmzSGTeacherDirectWrap');
        var tToggle = el('button', 'kmzSGSubBtn', '👩‍🏫 我是老師（教師帳號直接登入）');
        tToggle.type = 'button';
        var tForm = el('form', 'kmzSGLoginForm');
        tForm.style.display = 'none';
        var tField = el('label', 'kmzSGField');
        tField.appendChild(el('span', '', '輸入教師密碼（登入後可直接開閱讀，不必考完 50 題）'));
        var tPinInp = el('input', 'kmzSGInput');
        tPinInp.type = 'password';
        tPinInp.placeholder = '請輸入教師密碼';
        tPinInp.autocomplete = 'current-password';
        tField.appendChild(tPinInp);
        var tErr = el('p', 'kmzSGError', '');
        var tSubmit = el('button', 'kmzSGPrimaryBtn', '以教師身分進入' + gTitle);
        tSubmit.type = 'submit';
        tForm.append(tField, tErr, tSubmit);
        tToggle.addEventListener('click', function () {
          var show = tForm.style.display === 'none';
          tForm.style.display = show ? 'grid' : 'none';
          if (show) tPinInp.focus();
        });
        tForm.addEventListener('submit', function (ev) {
          ev.preventDefault();
          tErr.textContent = '';
          var tPin = tPinInp.value.trim();
          if (!tPin) {
            tErr.textContent = '請輸入教師密碼。';
            return;
          }
          tSubmit.disabled = true;
          tSubmit.textContent = '驗證中...';
          api.adminFetch(tPin, g).then(function (tRes) {
            tSubmit.disabled = false;
            tSubmit.textContent = '以教師身分進入' + gTitle;
            if (!tRes || !tRes.ok) {
              tErr.textContent = (tRes && tRes.error) || '教師密碼錯誤。';
              return;
            }
            saveTeacherPin(tPin);
            saveSailStudentSession(null);
            setTeacherPreview(true);
            rememberAdminData(g, tRes);
            if (typeof afterLogin === 'function') afterLogin();
            else openG1CleanFolders('push', g);
          }).catch(function () {
            tSubmit.disabled = false;
            tSubmit.textContent = '以教師身分進入' + gTitle;
            tErr.textContent = '連線失敗，請稍後再試。';
          });
        });
        tWrap.append(tToggle, tForm);
        card.appendChild(tWrap);
      }).catch(function () {
        loading.textContent = '無法連線，請檢查網路後再試。';
      });
    });
  }

  function ensureSailCleanLogin(grade, afterLogin) {
    var g = sailNormGrade(grade);
    var sess = currentSailStudent();
    if (sess && sess.grade === g && sess.id && sess.pin) {
      if (typeof afterLogin === 'function') afterLogin();
      return;
    }
    openSailCleanLogin(g, afterLogin);
  }

  function folderOpenForViewer(folder) {
    if (!folder) return false;
    if (folder.ready) return true;
    return !!(TEACHER_PREVIEW && folder.teacherReady);
  }

  function findPendingReviewFolders(gData) {
    if (TEACHER_PREVIEW || !gData) return [];
    var readMap = g1LoadReadProgMap();
    return (gData.folders || []).filter(function (f) {
      if (!f || !f.ready) return false;
      var rp = readMap[f.id];
      return !!(rp && rp.submitted && !rp.completedReview);
    });
  }

  function openG1CleanFolders(routeMode, grade, subTab) {
    var g = sailNormGrade(grade);
    var sess = currentSailStudent();
    if (!TEACHER_PREVIEW && (!sess || sess.grade !== g || !sess.pin)) {
      openSailCleanLogin(g, function () { openG1CleanFolders(routeMode, g, subTab); });
      return;
    }
    var gTitle = sailGradeTitle(g);
    var hasListenHub = (g === 'g1' || g === 'g2');

    // G1 / G2 entry hub: only two clean entry buttons (Reading / Listening); click into one to see its list
    if (hasListenHub && subTab !== 'reading' && subTab !== 'listening') {
      saveG1Route({ grade: g, view: 'folders', id: '' }, routeMode || 'push');
      openG1CleanWindow(gTitle, function (view) {
        view.body.replaceChildren();
        var hub = el('div', 'kmzG1HubGrid');

        var readCard = el('button', 'kmzG1HubBtn isReading');
        readCard.type = 'button';
        readCard.append(
          el('span', 'kmzG1HubIcon', '📖'),
          el('span', 'kmzG1HubTitle', '115-1第三次段考範圍閱讀'),
          el('span', 'kmzG1HubCount', '30 篇')
        );
        readCard.addEventListener('click', function () {
          openG1CleanFolders('push', g, 'reading');
        });

        var listenCard = el('button', 'kmzG1HubBtn isListening');
        listenCard.type = 'button';
        var listenCountEl = el('span', 'kmzG1HubCount', g === 'g2' ? '2 篇' : '30 篇');
        listenCard.append(
          el('span', 'kmzG1HubIcon', '🎧'),
          el('span', 'kmzG1HubTitle', '115-1第三次段考範圍聽力'),
          listenCountEl
        );
        listenCard.addEventListener('click', function () {
          openG1CleanFolders('push', g, 'listening');
        });
        if (window.__KMZ_G1_LISTENING && window.__KMZ_G1_LISTENING.loadIndex) {
          window.__KMZ_G1_LISTENING.loadIndex(g).then(function (idx) {
            if (idx && Array.isArray(idx.units) && idx.units.length) {
              listenCountEl.textContent = idx.units.length + ' 篇';
            }
          }).catch(function () {});
        }

        hub.append(readCard, listenCard);
        view.body.appendChild(hub);
      });
      return;
    }

    var activeSub = (hasListenHub && subTab === 'listening') ? 'listening' : 'reading';
    var routeView = hasListenHub
      ? (activeSub === 'listening' ? 'listening' : 'reading-list')
      : 'folders';
    var winTitle = hasListenHub
      ? (activeSub === 'listening' ? '115-1第三次段考範圍聽力' : '115-1第三次段考範圍閱讀')
      : gTitle;
    saveG1Route({ grade: g, view: routeView, id: '' }, routeMode || 'push');
    openG1CleanWindow(winTitle, function (view) {
      view.body.replaceChildren();
      if (hasListenHub) {
        var backHubBtn = el('button', 'kmzG1NavBtn', '← 回' + gTitle);
        backHubBtn.type = 'button';
        backHubBtn.addEventListener('click', function () {
          openG1CleanFolders('push', g, 'hub');
        });
        view.bar.insertBefore(backHubBtn, view.bar.firstChild);
      }
      var contentHost = el('div', 'kmzG1Body');
      view.body.appendChild(contentHost);

      function renderListeningPane() {
        contentHost.replaceChildren();
        var listenWrap = el('div', 'kmzG1Body');
        contentHost.appendChild(listenWrap);
        if (window.__KMZ_G1_LISTENING && window.__KMZ_G1_LISTENING.renderUnitList) {
          window.__KMZ_G1_LISTENING.renderUnitList(listenWrap, g);
        } else {
          listenWrap.appendChild(el('p', 'emptyFolderNote', '聽力模組尚未載入，請重新整理頁面。'));
        }
      }

      function renderReadingPane() {
        contentHost.replaceChildren();
        loadG1CleanData(g).then(function (gData) {
          if (hasListenHub && activeSub !== 'reading') return;
          contentHost.replaceChildren();
          var pendingList = findPendingReviewFolders(gData);
          var pendingMap = {};
          pendingList.forEach(function (pf) { pendingMap[pf.id] = true; });
          if (TEACHER_PREVIEW) {
            contentHost.appendChild(el('p', 'kmzSGNotice', '👩‍🏫 教師帳號模式：可直接點進任何已開放與教師測試（第 3～10 篇）文章的閱讀、解析與自評，不必強制考完 50 題單字；操作不會寫進學生紀錄。'));
          } else if (pendingList.length) {
            var firstPending = pendingList[0];
            var numsText = pendingList.map(function (pf) { return '第' + pf.num + '篇'; }).join('、');
            var warnBox = el('div', 'kmzG1PendingBanner');
            warnBox.appendChild(el('span', '', '💡 提醒：' + numsText + '還沒完成檢討與自評，確實檢討才能真正進步！'));
            var goPendingBtn = el('button', 'kmzG1EnterReadBtn kmzG1PendingGoBtn', '回第' + firstPending.num + '篇檢討 →');
            goPendingBtn.type = 'button';
            goPendingBtn.addEventListener('click', function () {
              openG1CleanReading(firstPending, 'push', g);
            });
            warnBox.appendChild(goPendingBtn);
            contentHost.appendChild(warnBox);
          }
          var passMap = g1LoadVocabPassMap();
          var readMap = g1LoadReadProgMap();
          var grid = el('div', 'unitTabs unitIndex kmzG1FolderGrid');
          (gData.folders || []).forEach(function (folder) {
            var open = folderOpenForViewer(folder);
            var teacherOnly = !!(TEACHER_PREVIEW && folder.teacherReady && !folder.ready);
            var rp = readMap[folder.id];
            var st = passMap[folder.id];
            var isThisPending = !!pendingMap[folder.id];
            var itemCls = 'kmzG1FolderItem'
              + (isThisPending ? ' isReviewPending' : (folder.ready ? ' isReady' : (teacherOnly ? ' isTeacherReady' : ' isPending')));
            var btn = el('button', itemCls);
            btn.type = 'button';
            btn.appendChild(el('span', 'kmzG1FolderLabel', folder.label));
            if (teacherOnly) {
              btn.appendChild(el('span', 'kmzG1FolderPassTag isVocabOnly', '教師測試'));
            } else if (isThisPending) {
              btn.appendChild(el('span', 'kmzG1FolderPassTag isNeedReview', '待檢討自評'));
            } else if (folder.ready && rp && rp.completedReview) {
              btn.appendChild(el('span', 'kmzG1FolderPassTag', '✓ 已完成'));
            } else if (folder.ready && st && st.passed) {
              btn.appendChild(el('span', 'kmzG1FolderPassTag isVocabOnly', '✓ 單字已通過'));
            }
            if (isThisPending) {
              btn.addEventListener('click', function () {
                openG1CleanReading(folder, 'push', g);
              });
            } else if (open) {
              btn.addEventListener('click', function () {
                openG1CleanArticleVocab(folder, 'push', g);
              });
            } else {
              btn.disabled = true;
            }
            grid.appendChild(btn);
          });
          contentHost.appendChild(grid);
        }).catch(function () {
          contentHost.appendChild(el('p', 'emptyFolderNote', '載入失敗，請重新整理頁面。'));
        });
      }

      if (activeSub === 'listening') renderListeningPane();
      else renderReadingPane();
    });
  }

  function openG1CleanArticleVocab(folder, routeMode, grade) {
    var g = sailNormGrade(grade || folder);
    if (!folderOpenForViewer(folder)) {
      openG1CleanFolders(routeMode || 'replace', g);
      return;
    }
    var gTitle = sailGradeTitle(g);
    saveG1Route({ grade: g, view: 'article', id: folder.id }, routeMode || 'push');
    openG1CleanWindow(folder.label, function (view) {
      var backBtn = el('button', 'kmzG1NavBtn', (g === 'g1' || g === 'g2') ? '← 回閱讀清單' : ('回' + gTitle));
      backBtn.type = 'button';
      backBtn.addEventListener('click', function () { openG1CleanFolders('push', g, (g === 'g1' || g === 'g2') ? 'reading' : ''); });
      view.bar.insertBefore(backBtn, view.bar.firstChild);

      function renderVocabList() {
        view.body.replaceChildren();
        var passInfo = g1LoadVocabPassMap()[folder.id];
        var wordItems = folder.words || [];

        var actionRow = el('div', 'kmzG1QuizActionBar');
        var quizCount = Math.min(G1_QUIZ_TARGET_COUNT, wordItems.length);
        var passNeed = g1PassThresholdOf(quizCount);
        var savedQuiz = g1LoadQuizSession(folder.id);
        var answeredAny = !!(savedQuiz && Array.isArray(savedQuiz.answers) && savedQuiz.answers.some(Boolean));
        var hasInProgress = !!(savedQuiz && !savedQuiz.done && (savedQuiz.cursor > 0 || answeredAny) && savedQuiz.cursor < savedQuiz.questions.length);

        if (hasInProgress) {
          var resumeBtn = el('button', 'kmzG1StartQuizBtn', '繼續單字測驗（第 ' + (savedQuiz.cursor + 1) + ' / ' + savedQuiz.questions.length + ' 題）');
          resumeBtn.type = 'button';
          resumeBtn.addEventListener('click', function () {
            openG1CleanVocabQuiz(folder, 'push', false, g);
          });
          actionRow.appendChild(resumeBtn);
          var restartBtn = el('button', 'kmzG1NavBtn', '重新開始');
          restartBtn.type = 'button';
          restartBtn.addEventListener('click', function () {
            openG1CleanVocabQuiz(folder, 'push', true, g);
          });
          actionRow.appendChild(restartBtn);
        } else {
          var quizBtn = el('button', 'kmzG1StartQuizBtn', '單字四選一測驗（隨機 ' + quizCount + ' 題）');
          quizBtn.type = 'button';
          quizBtn.addEventListener('click', function () {
            openG1CleanVocabQuiz(folder, 'push', true, g);
          });
          actionRow.appendChild(quizBtn);
        }

        if (TEACHER_PREVIEW || (passInfo && passInfo.passed)) {
          var goReadBtn = el('button', 'kmzG1EnterReadBtn', '進入閱讀測驗 →');
          goReadBtn.type = 'button';
          goReadBtn.addEventListener('click', function () {
            openG1CleanReading(folder, 'push', g);
          });
          actionRow.appendChild(goReadBtn);
        } else {
          actionRow.appendChild(el('span', 'kmzG1QuizRuleNote', '答對 ' + passNeed + ' 題可以進入閱讀測驗'));
        }
        view.body.appendChild(actionRow);

        var viewer = el('section', 'vocabularyViewer kmzG1VocabViewer');
        var shell = el('div', 'unitWordShell');
        var grid = el('div', 'unitWordGrid');

        wordItems.forEach(function (item) {
          var entry = g1ResolveEntry(item);
          var itemBox = el('div', 'unitWordItem');

          var btn = el('button', 'unitPracticeWordButton');
          btn.type = 'button';
          btn.appendChild(el('strong', '', entry.word));
          btn.appendChild(g1MakeLevelBadge(entry.level, '—'));
          btn.appendChild(el('small', '', entry.pos || ''));
          btn.appendChild(el('small', '', (entry.meanings || []).join('；')));
          btn.addEventListener('click', function () {
            openG1RelatedDialog(entry, false, renderVocabList);
          });

          itemBox.appendChild(btn);
          grid.appendChild(itemBox);
        });

        shell.appendChild(grid);
        viewer.appendChild(shell);
        view.body.appendChild(viewer);
      }

      waitForNativeGloss(renderVocabList);
    });
  }

  function openG1CleanVocabQuiz(folder, routeMode, forceFresh, grade) {
    var g = sailNormGrade(grade || folder);
    if (!folderOpenForViewer(folder)) {
      openG1CleanFolders(routeMode || 'replace', g);
      return;
    }
    var gTitle = sailGradeTitle(g);
    saveG1Route({ grade: g, view: 'quiz', id: folder.id }, routeMode || 'push');
    openG1CleanWindow(folder.label + '｜單字四選一', function (view) {
      var vocabBackBtn = el('button', 'kmzG1NavBtn', '回單字表');
      vocabBackBtn.type = 'button';
      vocabBackBtn.addEventListener('click', function () {
        if (G1_QUIZ_ADV_TIMER) { window.clearTimeout(G1_QUIZ_ADV_TIMER); G1_QUIZ_ADV_TIMER = null; }
        openG1CleanArticleVocab(folder, 'push', g);
      });
      var listBackBtn = el('button', 'kmzG1NavBtn', (g === 'g1' || g === 'g2') ? '← 回閱讀清單' : ('回' + gTitle));
      listBackBtn.type = 'button';
      listBackBtn.addEventListener('click', function () {
        if (G1_QUIZ_ADV_TIMER) { window.clearTimeout(G1_QUIZ_ADV_TIMER); G1_QUIZ_ADV_TIMER = null; }
        openG1CleanFolders('push', g, (g === 'g1' || g === 'g2') ? 'reading' : '');
      });
      view.bar.insertBefore(listBackBtn, view.bar.firstChild);
      view.bar.insertBefore(vocabBackBtn, view.bar.firstChild);

      var priorPass = TEACHER_PREVIEW || !!(g1LoadVocabPassMap()[folder.id] && g1LoadVocabPassMap()[folder.id].passed);
      if (priorPass) {
        var skipToReadBtn = el('button', 'kmzG1EnterReadBtn kmzG1BarReadBtn', '進入閱讀測驗 →');
        skipToReadBtn.type = 'button';
        skipToReadBtn.addEventListener('click', function () {
          if (G1_QUIZ_ADV_TIMER) { window.clearTimeout(G1_QUIZ_ADV_TIMER); G1_QUIZ_ADV_TIMER = null; }
          openG1CleanReading(folder, 'push', g);
        });
        view.bar.appendChild(skipToReadBtn);
      }

      var entryByWord = {};

      function startOrRestore() {
        entryByWord = {};
        (folder.words || []).forEach(function (it) {
          var e = g1ResolveEntry(it);
          if (e && e.word) entryByWord[e.word.toLowerCase()] = e;
        });

        var state = !forceFresh ? g1LoadQuizSession(folder.id) : null;
        if (!state) {
          state = {
            folderId: folder.id,
            questions: g1BuildVocabQuiz(folder),
            cursor: 0,
            answers: [],
            done: false,
            recorded: false
          };
          g1SaveQuizSession(state);
        } else if (!state.done && state.cursor < state.questions.length) {
          // If tab closed right after a correct click before 420ms auto-advance finished, advance cleanly
          var curQ = state.questions[state.cursor];
          if (curQ && state.answers[state.cursor] === curQ.answer) {
            state.cursor += 1;
            if (state.cursor >= state.questions.length) state.done = true;
            g1SaveQuizSession(state);
          }
        }

        function renderQuiz() {
          if (G1_QUIZ_ADV_TIMER) {
            window.clearTimeout(G1_QUIZ_ADV_TIMER);
            G1_QUIZ_ADV_TIMER = null;
          }
          if (document.activeElement && typeof document.activeElement.blur === 'function') {
            document.activeElement.blur();
          }
          view.body.replaceChildren();
          var qs = state.questions;
          var total = qs.length;

          if (state.done || state.cursor >= total) {
            state.done = true;
            var correctCount = 0;
            var wrongItems = [];
            qs.forEach(function (q, i) {
              if (state.answers[i] === q.answer) correctCount++;
              else wrongItems.push({ q: q, picked: state.answers[i] || '' });
            });
            var score = g1CalcScore(correctCount, total);
            var passNeed = g1PassThresholdOf(total);
            var passed = correctCount >= passNeed;
            if (!state.recorded) {
              g1RecordVocabAttempt(folder.id, score, correctCount, total, wrongItems.map(function (wi) { return wi.q.word; }));
              state.recorded = true;
              g1SaveQuizSession(state);
            }

            var resCard = el('section', 'vocabularyViewer kmzG1QuizCard');
            var resTop = el('div', 'kmzG1QuizResultHead');
            resTop.appendChild(el('div', 'kmzG1QuizScoreNum ' + (passed ? 'isPass' : 'isFail'), correctCount + ' / ' + total + ' 題'));
            resTop.appendChild(el('div', 'kmzG1QuizScoreSub', g1FormatScore(score) + ' 分（標準：答對 ' + passNeed + ' 題可以進入閱讀測驗）'));
            resTop.appendChild(el('div', 'kmzG1QuizVerdict ' + (passed ? 'isPass' : 'isFail'), passed ? '✓ 已通過，可以進入閱讀測驗' : '未達 ' + passNeed + ' 題標準，請全部重考'));

            var resBtns = el('div', 'kmzG1QuizResultBtns');
            var canEnterReading = TEACHER_PREVIEW || passed || !!(g1LoadVocabPassMap()[folder.id] && g1LoadVocabPassMap()[folder.id].passed);
            if (canEnterReading) {
              var enterReadBtn = el('button', 'kmzG1EnterReadBtn', '進入閱讀測驗 →');
              enterReadBtn.type = 'button';
              enterReadBtn.addEventListener('click', function () {
                openG1CleanReading(folder, 'push');
              });
              resBtns.appendChild(enterReadBtn);
            }
            var retakeBtn = el('button', 'kmzG1StartQuizBtn', canEnterReading ? '再考一次（隨機 ' + total + ' 題）' : '全部重考（隨機 ' + total + ' 題）');
            retakeBtn.type = 'button';
            retakeBtn.addEventListener('click', function () {
              openG1CleanVocabQuiz(folder, 'replace', true);
            });
            var backToListBtn = el('button', 'kmzG1NavBtn', '回單字表');
            backToListBtn.type = 'button';
            backToListBtn.addEventListener('click', function () {
              openG1CleanArticleVocab(folder, 'push');
            });
            resBtns.append(retakeBtn, backToListBtn);
            resCard.append(resTop, resBtns);

            if (wrongItems.length) {
              resCard.appendChild(el('h3', 'kmzG1WrongHeading', '答錯單字（共 ' + wrongItems.length + ' 題，點字可看完整解釋與收藏）'));
              var wGrid = el('div', 'unitWordGrid');
              wrongItems.forEach(function (wi) {
                var e = entryByWord[wi.q.word.toLowerCase()] || g1FindEntryForToken(wi.q.word) || {
                  word: wi.q.word, level: null, ipa: '', pos: wi.q.pos, meanings: [wi.q.zh], examples: []
                };
                var itemBox = el('div', 'unitWordItem');
                var wBtn = el('button', 'unitPracticeWordButton kmzG1WrongWordBtn');
                wBtn.type = 'button';
                wBtn.appendChild(el('strong', '', e.word));
                wBtn.appendChild(g1MakeLevelBadge(e.level, '—'));
                wBtn.appendChild(el('small', '', e.pos || ''));
                wBtn.appendChild(el('small', '', (e.meanings || []).join('；')));
                wBtn.addEventListener('click', function () {
                  openG1RelatedDialog(e, false);
                });
                itemBox.appendChild(wBtn);
                wGrid.appendChild(itemBox);
              });
              resCard.appendChild(wGrid);
            }

            view.body.appendChild(resCard);
            return;
          }

          var curIdx = state.cursor;
          var q = qs[curIdx];
          var chosenLetter = state.answers[curIdx] || '';
          var answered = !!chosenLetter;
          var isRight = answered && chosenLetter === q.answer;
          var answeredCorrectSoFar = 0;
          for (var k = 0; k < total; k++) {
            if (state.answers[k] && state.answers[k] === qs[k].answer) answeredCorrectSoFar++;
          }

          var card = el('section', 'vocabularyViewer kmzG1QuizCard');

          var progRow = el('div', 'kmzG1QuizProgRow');
          progRow.appendChild(el('span', 'kmzG1QuizProgText', '第 ' + (curIdx + 1) + ' / ' + total + ' 題'));
          if (!priorPass) {
            progRow.appendChild(el('span', 'kmzG1QuizRuleInline', '答對 ' + g1PassThresholdOf(total) + ' 題可以進入閱讀測驗'));
          }
          progRow.appendChild(el('span', 'kmzG1QuizProgRight', '已答對 ' + answeredCorrectSoFar + ' 題'));
          var barWrap = el('div', 'kmzG1QuizBarWrap');
          var barFill = el('div', 'kmzG1QuizBarFill');
          barFill.style.width = Math.round(((curIdx + (answered ? 1 : 0)) / total) * 100) + '%';
          barWrap.appendChild(barFill);

          var promptBox = el('div', 'kmzG1QuizPrompt');
          var wordTitle = el(answered ? 'button' : 'strong', 'kmzG1QuizWord' + (answered ? ' isLookupable' : ''), q.word);
          if (answered) {
            wordTitle.type = 'button';
            wordTitle.title = '查看完整例句與收藏';
            wordTitle.addEventListener('click', function () {
              var e = entryByWord[q.word.toLowerCase()] || g1FindEntryForToken(q.word);
              if (e) openG1RelatedDialog(e, false);
            });
          }
          var spk = el('button', 'speakButton');
          spk.type = 'button';
          spk.setAttribute('aria-label', '播放 ' + q.word + ' 發音');
          var ico = el('span', 'speakerIcon');
          ico.setAttribute('aria-hidden', 'true');
          ico.appendChild(el('span', ''));
          spk.appendChild(ico);
          spk.addEventListener('click', function () { g1SpeakWord(q.word); });

          var promptMain = el('div', 'kmzG1QuizPromptLine');
          promptMain.appendChild(wordTitle);
          if (q.pos) promptMain.appendChild(el('span', 'kmzG1QuizPos', q.pos));
          promptMain.appendChild(spk);
          promptBox.appendChild(promptMain);

          var optList = el('div', 'kmzG1QuizOpts' + (answered ? '' : ' isFreshQ'));
          if (!answered) {
            var unlockHover = function () {
              optList.classList.remove('isFreshQ');
            };
            optList.addEventListener('pointermove', function (ev) {
              if (ev.pointerType === 'mouse' || ev.pointerType === 'pen') unlockHover();
            }, { once: true });
          }
          q.options.forEach(function (opt, oi) {
            var letter = 'ABCD'[oi];
            var cls = 'kmzG1QuizOpt';
            if (answered) {
              if (opt.ok) cls += ' isCorrect';
              else if (letter === chosenLetter) cls += ' isWrong';
            }
            var ob = el('button', cls);
            ob.type = 'button';
            ob.disabled = answered;
            var left = el('span', 'kmzG1QuizOptText');
            left.appendChild(el('strong', 'kmzG1QuizOptKey', letter + '.'));
            left.appendChild(document.createTextNode(' ' + opt.zh));
            ob.appendChild(left);
            if (answered) {
              ob.appendChild(el('span', 'kmzG1QuizOptEn', opt.word));
            }
            ob.addEventListener('click', function () {
              if (state.answers[curIdx]) return;
              state.answers[curIdx] = letter;
              g1SaveQuizSession(state);
              renderQuiz();
              if (letter === q.answer) {
                G1_QUIZ_ADV_TIMER = window.setTimeout(function () {
                  state.cursor = curIdx + 1;
                  if (state.cursor >= total) state.done = true;
                  g1SaveQuizSession(state);
                  renderQuiz();
                }, 420);
              }
            });
            optList.appendChild(ob);
          });

          card.append(progRow, barWrap, promptBox, optList);

          if (answered && !isRight) {
            var nextRow = el('div', 'kmzG1QuizNextRow');
            var lookupBtn = el('button', 'kmzG1NavBtn', '看「' + q.word + '」例句與收藏');
            lookupBtn.type = 'button';
            lookupBtn.addEventListener('click', function () {
              var e = entryByWord[q.word.toLowerCase()] || g1FindEntryForToken(q.word);
              if (e) openG1RelatedDialog(e, false);
            });
            var nextBtn = el('button', 'kmzG1StartQuizBtn', curIdx + 1 < total ? '下一題 →' : '看成績 →');
            nextBtn.type = 'button';
            nextBtn.addEventListener('click', function () {
              state.cursor = curIdx + 1;
              if (state.cursor >= total) state.done = true;
              g1SaveQuizSession(state);
              renderQuiz();
            });
            nextRow.append(lookupBtn, nextBtn);
            card.appendChild(nextRow);
          }

          view.body.appendChild(card);
        }

        renderQuiz();
      }

      waitForNativeGloss(startOrRestore);
    });
  }

  function openG1CleanReading(folder, routeMode, grade) {
    var g = sailNormGrade(grade || folder);
    if (!folderOpenForViewer(folder)) {
      openG1CleanFolders(routeMode || 'replace', g);
      return;
    }
    var gTitle = sailGradeTitle(g);
    saveG1Route({ grade: g, view: 'reading', id: folder.id }, routeMode || 'push');
    openG1CleanWindow('', function (view) {
      view.win.classList.add('isReadingMode');
      // Slim single-line top bar: remove truncated long title; show clean short article number (tap to peek full title if needed)
      if (view.heading) view.heading.remove();
      var homeBtn = view.bar.querySelector('.kmzG1NavBtn');
      if (homeBtn) homeBtn.textContent = '主頁';
      var vocabBackBtn = el('button', 'kmzG1NavBtn', '← 單字表');
      vocabBackBtn.type = 'button';
      vocabBackBtn.addEventListener('click', function () { openG1CleanArticleVocab(folder, 'push', g); });
      var listBackBtn = el('button', 'kmzG1NavBtn', (g === 'g1' || g === 'g2') ? '閱讀清單' : gTitle);
      listBackBtn.type = 'button';
      listBackBtn.addEventListener('click', function () { openG1CleanFolders('push', g, (g === 'g1' || g === 'g2') ? 'reading' : ''); });
      view.bar.insertBefore(listBackBtn, view.bar.firstChild);
      view.bar.insertBefore(vocabBackBtn, view.bar.firstChild);

      var shortNum = '第' + (folder.num < 10 ? '0' : '') + folder.num + '篇';
      var numChip = el('button', 'kmzG1ReadNumChip', shortNum);
      numChip.type = 'button';
      numChip.title = folder.label;
      var titlePop = el('div', 'kmzG1TitlePop', folder.label);
      titlePop.style.display = 'none';
      numChip.addEventListener('click', function (ev) {
        ev.stopPropagation();
        titlePop.style.display = titlePop.style.display === 'none' ? 'block' : 'none';
      });
      view.win.addEventListener('click', function () {
        if (titlePop.style.display !== 'none') titlePop.style.display = 'none';
      });
      view.bar.appendChild(numChip);
      view.bar.appendChild(titlePop);

      var savedRead = g1LoadReadProgMap()[folder.id];
      var userAnswers = (savedRead && savedRead.answers && typeof savedRead.answers === 'object') ? Object.assign({}, savedRead.answers) : {};
      var submitted = !!(savedRead && savedRead.submitted);
      var completedReview = !!(savedRead && savedRead.completedReview);
      var selfCheck = (savedRead && savedRead.selfCheck && typeof savedRead.selfCheck === 'object')
        ? JSON.parse(JSON.stringify(savedRead.selfCheck))
        : { reading: {}, vocab: null };
      if (!selfCheck.reading) selfCheck.reading = {};
      var activeInspect = null; // { qi, letter } — starts collapsed until student taps an option
      var activeQIdx = 0; // single-question tab index (0..qs.length-1 or 'vocab')
      var resetQScroll = false;

      function currentWrongWords() {
        var pass = g1LoadVocabPassMap()[folder.id] || {};
        return Array.isArray(pass.lastWrongWords) ? pass.lastWrongWords : [];
      }

      function persistReadState() {
        var qs = folder.questions || [];
        var cc = 0;
        qs.forEach(function (q, i) { if (userAnswers[i] === q.answer) cc++; });
        g1SaveReadProg(folder.id, {
          answers: userAnswers,
          submitted: submitted,
          correctCount: cc,
          total: qs.length,
          completedReview: completedReview,
          selfCheck: selfCheck,
          wrongIds: submitted ? sailWrongReadingIds(folder, userAnswers) : [],
          updatedAt: Date.now()
        });
      }

      function makeSelfChoice(label, on, clsExtra, onPick) {
        var btn = el('button', 'kmzG1SelfBtn' + (clsExtra ? (' ' + clsExtra) : '') + (on ? ' isOn' : ''), label);
        btn.type = 'button';
        btn.addEventListener('click', onPick);
        return btn;
      }

      function renderSelfCheckBlock(title, subHint, item, onChange) {
        var box = el('div', 'kmzG1SelfCheck');
        var headRow = el('div', 'kmzG1SelfCheckHead');
        headRow.appendChild(el('span', 'kmzG1SelfCheckTitle', title));
        if (subHint) headRow.appendChild(el('span', 'kmzG1SelfCheckHint', subHint));
        box.appendChild(headRow);
        var pickedSelf = !!(item && item.know === true && item.needExplain === false);
        var pickedHelp = !!(item && (item.needExplain === true || item.know === false));
        var row = el('div', 'kmzG1SelfCheckRow');
        row.appendChild(makeSelfChoice('✓ 我自己了解了，不需老師解釋', pickedSelf, 'isOkChoice', function () {
          onChange({ know: true, needExplain: false });
        }));
        row.appendChild(makeSelfChoice('🙋 還不太懂，需要老師解釋', pickedHelp, 'isHelpChoice', function () {
          onChange({ know: false, needExplain: true });
        }));
        box.appendChild(row);
        return box;
      }

      function renderReading() {
        var prevPass = view.body.querySelector('.kmzG1ReadPassage');
        var prevQ = view.body.querySelector('.kmzG1ReadQuestions');
        var passTop = prevPass ? prevPass.scrollTop : 0;
        var qTop = prevQ ? prevQ.scrollTop : 0;

        view.body.replaceChildren();
        var wrap = el('div', 'kmzG1ReadLayout');

        var passageCard = el('article', 'vocabularyViewer kmzG1ReadPassage');
        if (folder.enTitle) passageCard.appendChild(el('h3', 'kmzG1ReadEnTitle', folder.enTitle));

        var sentElById = {};
        if (Array.isArray(folder.sentences) && folder.sentences.length) {
          folder.sentences.forEach(function (paraSents) {
            var pNode = el('p', 'kmzG1ReadPara');
            paraSents.forEach(function (sentObj, si) {
              if (si > 0) pNode.appendChild(document.createTextNode(' '));
              var span = el('span', 'kmzG1SentSpan');
              span.setAttribute('data-sid', sentObj.id);
              g1RenderSentenceNodesInto(span, sentObj.text, null, function (entry, openP) {
                openG1RelatedDialog(entry, openP);
              });
              if (submitted && (sentObj.zh || sentObj.syntax)) {
                var zhBtn = el('button', 'kmzG1SentZhBtn', '譯');
                zhBtn.type = 'button';
                zhBtn.title = '查看這一句的中文與句構';
                zhBtn.setAttribute('aria-label', '查看單句中文');
                (function (sRef) {
                  zhBtn.addEventListener('click', function (ev) {
                    ev.stopPropagation();
                    openG1SentenceZhModal(sRef);
                  });
                })(sentObj);
                span.appendChild(zhBtn);
              }
              sentElById[sentObj.id] = span;
              pNode.appendChild(span);
            });
            passageCard.appendChild(pNode);
          });
        } else {
          (folder.paragraphs || []).forEach(function (paraText) {
            var pNode = g1RenderExampleSentence(paraText, null, function (entry, openP) {
              openG1RelatedDialog(entry, openP);
            });
            pNode.className = 'kmzG1ReadPara';
            passageCard.appendChild(pNode);
          });
        }

        function applyPassageHighlight(analysis) {
          Object.keys(sentElById).forEach(function (sid) {
            var sp = sentElById[sid];
            sp.classList.remove('isHlCorrect', 'isHlConflict', 'isHlTrueFact');
            var oldBadge = sp.querySelector('.kmzG1StepBadge');
            if (oldBadge) oldBadge.remove();
          });
          var evList = (analysis && Array.isArray(analysis.evidence) && analysis.evidence.length)
            ? analysis.evidence
            : ((analysis && Array.isArray(analysis.sids) && analysis.sids.length) ? analysis.sids : []);
          if (!evList.length) return;
          var hlCls = analysis.kind === 'correct'
            ? 'isHlCorrect'
            : (analysis.kind === 'true_fact' ? 'isHlTrueFact' : 'isHlConflict');
          var circled = ['①', '②', '③', '④', '⑤', '⑥'];
          var firstEl = null;
          evList.forEach(function (sid, idx) {
            var sp = sentElById[sid];
            if (!sp) return;
            sp.classList.add(hlCls);
            var stepLbl = (analysis.steps && analysis.steps[sid])
              ? analysis.steps[sid]
              : (analysis.ordered ? (circled[idx] || String(idx + 1)) : '');
            if (stepLbl) {
              var badge = el('span', 'kmzG1StepBadge', stepLbl);
              sp.insertBefore(badge, sp.firstChild);
            }
            if (!firstEl) firstEl = sp;
          });
          if (firstEl) {
            var pRect = passageCard.getBoundingClientRect();
            var eRect = firstEl.getBoundingClientRect();
            var targetTop = passageCard.scrollTop + (eRect.top - pRect.top) - Math.max(16, pRect.height * 0.24);
            passageCard.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
          }
        }

        var qCard = el('section', 'vocabularyViewer kmzG1ReadQuestions');
        var qs = folder.questions || [];
        var wrongWords = currentWrongWords();
        var answeredCount = 0;
        var correctCount = 0;
        qs.forEach(function (q, qi) {
          if (userAnswers[qi]) answeredCount++;
          if (submitted && userAnswers[qi] === q.answer) correctCount++;
        });

        var tabKeys = [];
        qs.forEach(function (_q, qi) { tabKeys.push(qi); });
        if (submitted && wrongWords.length) tabKeys.push('vocab');
        if (tabKeys.indexOf(activeQIdx) === -1) activeQIdx = tabKeys.length ? tabKeys[0] : 0;

        var submitBtnRef = null;
        var reviewOptNodes = [];
        var tabBtnByKey = {};

        if (submitted) {
          var reviewTop = el('div', 'kmzG1ReviewBanner');
          reviewTop.appendChild(el('strong', '', '答對 ' + correctCount + ' / ' + qs.length + ' 題'));
          reviewTop.appendChild(el('span', '', '點任一選項看解析並亮原文 · 點句末「譯」看結構'));
          qCard.appendChild(reviewTop);
        }

        // Single-question tab bar (keeps passage always visible alongside one clean question)
        var tabsBar = el('div', 'kmzG1QTabs');
        tabKeys.forEach(function (tKey) {
          var isAct = activeQIdx === tKey;
          var btnCls = 'kmzG1QTab';
          var label = '';
          if (tKey === 'vocab') {
            var vDone = sailSelfCheckItemDone(selfCheck.vocab);
            label = vDone ? '單字 ✓' : '單字';
            btnCls += ' isVocabTab' + (vDone ? ' isHit' : ' isNeedSelf');
          } else {
            var qRef = qs[tKey];
            if (!submitted) {
              label = String(tKey + 1);
              if (userAnswers[tKey]) btnCls += ' isAnswered';
            } else {
              var hitT = userAnswers[tKey] === qRef.answer;
              var needSelfT = !hitT && !sailSelfCheckItemDone(sailReadingCheckItem(selfCheck, tKey));
              label = (tKey + 1) + (hitT ? ' ✓' : ' ✗');
              btnCls += hitT ? ' isHit' : ' isMiss';
              if (needSelfT) btnCls += ' isNeedSelf';
            }
          }
          if (isAct) btnCls += ' isActive';
          var tBtn = el('button', btnCls, label);
          tBtn.type = 'button';
          tBtn.addEventListener('click', function () {
            if (activeQIdx === tKey) return;
            activeQIdx = tKey;
            activeInspect = null;
            resetQScroll = true;
            renderReading();
          });
          tabBtnByKey[String(tKey)] = tBtn;
          tabsBar.appendChild(tBtn);
        });
        qCard.appendChild(tabsBar);

        function syncReviewExpansion() {
          var activeAnalysis = null;
          var openedBox = null;
          reviewOptNodes.forEach(function (item) {
            var isAct = !!(activeInspect && activeInspect.qi === item.qi && activeInspect.letter === item.letter);
            item.btn.classList.toggle('isInspecting', isAct);
            item.box.style.display = isAct ? 'grid' : 'none';
            if (isAct) {
              activeAnalysis = item.analysis;
              openedBox = item.box;
            }
          });
          applyPassageHighlight(activeAnalysis);
          if (openedBox && typeof openedBox.scrollIntoView === 'function') {
            try { openedBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (_e) {}
          }
        }

        if (activeQIdx === 'vocab' && submitted && wrongWords.length) {
          var vocabBox = el('div', 'kmzG1SelfCheck isVocab');
          vocabBox.appendChild(el('div', 'kmzG1SelfCheckTitle', '這次沒過的單字（點單字可再複習並點星收藏）'));
          var chipsRow = el('div', 'kmzG1WrongChipRow');
          wrongWords.forEach(function (ww) {
            var chip = el('button', 'kmzG1WrongChip', ww);
            chip.type = 'button';
            chip.addEventListener('click', function () {
              var ent = g1FindEntryForToken(ww);
              if (ent) openG1RelatedDialog(ent, null);
            });
            chipsRow.appendChild(chip);
          });
          vocabBox.appendChild(chipsRow);
          vocabBox.appendChild(renderSelfCheckBlock('單字自評', '', selfCheck.vocab, function (next) {
            selfCheck.vocab = next;
            persistReadState();
            renderReading();
          }));
          qCard.appendChild(vocabBox);
        } else if (qs[activeQIdx]) {
          var qi = activeQIdx;
          var q = qs[qi];
          var chosen = userAnswers[qi] || '';

          var qBox = el('div', 'kmzG1ReadQItem');
          var stemRow = el('div', 'kmzG1ReadQStemRow');
          stemRow.appendChild(el('p', 'kmzG1ReadQStem', (qi + 1) + '. ' + q.prompt));
          if (submitted) {
            var hit = chosen === q.answer;
            stemRow.appendChild(el('span', 'kmzG1QMark ' + (hit ? 'isHit' : 'isMiss'), hit ? '✓' : '✗'));
          }
          qBox.appendChild(stemRow);

          var optsWrap = el('div', 'kmzG1ReadQOpts');
          var rowBtns = [];
          (q.options || []).forEach(function (optText, oi) {
            var letter = 'ABCD'[oi];
            var cls = 'kmzG1ReadQOpt';
            if (!submitted && chosen === letter) cls += ' isSelected';
            if (submitted) {
              cls += ' isReviewOpt';
              if (letter === q.answer) cls += ' isCorrect';
              else if (letter === chosen) cls += ' isWrong';
            }
            var optWrap = el('div', 'kmzG1ReadQOptWrap');
            var b = el('button', cls);
            b.type = 'button';
            b.appendChild(el('span', 'kmzG1ReadQOptBody', optText));
            if (submitted) {
              if (letter === chosen && letter !== q.answer) b.appendChild(el('span', 'kmzG1OptUserTag isWrong', '你選'));
              else if (letter === chosen && letter === q.answer) b.appendChild(el('span', 'kmzG1OptUserTag isRight', '你選 ✓'));
            }

            if (!submitted) {
              b.addEventListener('click', function () {
                userAnswers[qi] = letter;
                persistReadState();
                rowBtns.forEach(function (btnEl, idx) {
                  btnEl.classList.toggle('isSelected', idx === oi);
                });
                if (tabBtnByKey[String(qi)]) tabBtnByKey[String(qi)].classList.add('isAnswered');
                if (submitBtnRef) {
                  var cnt = Object.keys(userAnswers).filter(function (k) { return !!userAnswers[k]; }).length;
                  submitBtnRef.textContent = '交卷（' + cnt + ' / ' + qs.length + '）';
                  submitBtnRef.disabled = cnt < qs.length;
                }
              });
              optWrap.appendChild(b);
            } else {
              var analysis = (q.optionAnalysis && q.optionAnalysis[letter]) || {
                kind: letter === q.answer ? 'correct' : 'unmentioned',
                evidence: [],
                reason: letter === q.answer ? '此為正確答案。' : '此選項不符合原文。'
              };
              var expBox = el('div', 'kmzG1OptExplain is-' + (analysis.kind || 'conflict'));
              expBox.style.display = 'none';
              var badgeText = analysis.kind === 'correct'
                ? '✓ 正確答案'
                : (analysis.kind === 'true_fact'
                  ? '✗ 原文為真（題目問不符合／未提及）'
                  : (analysis.kind === 'unmentioned' ? '✗ 原文未提及' : '✗ 與原文不符'));
              expBox.appendChild(el('div', 'kmzG1OptExpTag', badgeText));
              var clueText = analysis.locateTip || analysis.tip || '';
              if (clueText) {
                expBox.appendChild(el('div', 'kmzG1OptExpTip', '🔎 找線索：' + clueText));
              }
              if (analysis.reason) {
                expBox.appendChild(el('div', 'kmzG1OptExpReason', analysis.reason));
              }

              b.addEventListener('click', function () {
                if (activeInspect && activeInspect.qi === qi && activeInspect.letter === letter) {
                  activeInspect = null;
                } else {
                  activeInspect = { qi: qi, letter: letter };
                }
                syncReviewExpansion();
              });
              optWrap.append(b, expBox);
              reviewOptNodes.push({ qi: qi, letter: letter, btn: b, box: expBox, analysis: analysis });
            }

            rowBtns.push(b);
            optsWrap.appendChild(optWrap);
          });
          qBox.appendChild(optsWrap);
          if (submitted && userAnswers[qi] && userAnswers[qi] !== q.answer) {
            qBox.appendChild(renderSelfCheckBlock(
              '第 ' + (qi + 1) + ' 題自評',
              '先點上面選項看解析，再勾選',
              sailReadingCheckItem(selfCheck, qi),
              function (next) {
                selfCheck.reading[String(qi)] = next;
                persistReadState();
                renderReading();
              }
            ));
          }
          qCard.appendChild(qBox);
        }

        var footer = el('div', 'kmzG1ReadFooter');
        var curTabPos = tabKeys.indexOf(activeQIdx);
        var navGroup = el('div', 'kmzG1ReadNavGroup');
        var prevQBtn = el('button', 'kmzG1NavBtn', '← 上一題');
        prevQBtn.type = 'button';
        prevQBtn.disabled = curTabPos <= 0;
        prevQBtn.addEventListener('click', function () {
          if (curTabPos <= 0) return;
          activeQIdx = tabKeys[curTabPos - 1];
          activeInspect = null;
          resetQScroll = true;
          renderReading();
        });
        var nextQBtn = el('button', 'kmzG1NavBtn', (curTabPos + 1 < tabKeys.length && tabKeys[curTabPos + 1] === 'vocab') ? '看單字 →' : '下一題 →');
        nextQBtn.type = 'button';
        nextQBtn.disabled = curTabPos < 0 || curTabPos >= tabKeys.length - 1;
        nextQBtn.addEventListener('click', function () {
          if (curTabPos < 0 || curTabPos >= tabKeys.length - 1) return;
          activeQIdx = tabKeys[curTabPos + 1];
          activeInspect = null;
          resetQScroll = true;
          renderReading();
        });
        navGroup.append(prevQBtn, nextQBtn);
        footer.appendChild(navGroup);

        if (!submitted) {
          submitBtnRef = el('button', 'kmzG1EnterReadBtn kmzG1ReadSubmitBtn', '交卷（' + answeredCount + ' / ' + qs.length + '）');
          submitBtnRef.type = 'button';
          submitBtnRef.disabled = answeredCount < qs.length;
          submitBtnRef.addEventListener('click', function () {
            submitted = true;
            activeInspect = null;
            activeQIdx = 0;
            resetQScroll = true;
            persistReadState();
            renderReading();
          });
          footer.appendChild(submitBtnRef);
        } else {
          var selfReady = completedReview || sailSelfCheckReady(folder, userAnswers, selfCheck, wrongWords);
          var doneBtn = el('button', completedReview ? 'kmzG1EnterReadBtn kmzG1ReadSubmitBtn isDone' : 'kmzG1EnterReadBtn kmzG1ReadSubmitBtn', completedReview ? '✓ 已完成本篇檢討' : (selfReady ? '完成本篇檢討' : '請先完成自評'));
          doneBtn.type = 'button';
          doneBtn.disabled = !completedReview && !selfReady;
          doneBtn.addEventListener('click', function () {
            if (!sailSelfCheckReady(folder, userAnswers, selfCheck, currentWrongWords()) && !completedReview) return;
            completedReview = true;
            persistReadState();
            doneBtn.disabled = false;
            doneBtn.textContent = '✓ 已完成本篇檢討';
            doneBtn.classList.add('isDone');
          });
          footer.appendChild(doneBtn);
        }
        qCard.appendChild(footer);

        wrap.append(passageCard, qCard);
        view.body.appendChild(wrap);

        passageCard.scrollTop = passTop;
        qCard.scrollTop = resetQScroll ? 0 : qTop;
        resetQScroll = false;
        if (submitted && activeInspect) syncReviewExpansion();
      }

      waitForNativeGloss(renderReading);
    });
  }

  // === Student Login (快取秒開＋背景同步 Google 試算表) ===
  function openStudentPortal(grade, forcePicker, autoOpenMissionId) {
    if (grade === 'g1' || grade === 'g2') {
      var sess = currentSailStudent();
      var savedTPin = loadSavedTeacherPin();
      if (!forcePicker && savedTPin && (!sess || TEACHER_PREVIEW || teacherPreviewSaved())) {
        setTeacherPreview(true);
        openG1CleanFolders('push', grade);
        return;
      }
      if (!forcePicker && sess && sess.grade === grade && sess.pin) {
        setTeacherPreview(false);
        sailRefreshStudentProgress(sess).then(function (stillIn) {
          if (!stillIn || !currentSailStudent()) {
            openSailCleanLogin(grade);
            return;
          }
          openG1CleanFolders('push', grade);
        });
        return;
      }
      if (forcePicker) {
        setTeacherPreview(false);
        saveSailStudentSession(null);
      }
      openSailCleanLogin(grade);
      return;
    }
    if (!DATA) return;
    var gradeInfo = DATA.grades[grade];
    if (!gradeInfo) return;
    if (gradeInfo.comingSoon || !(gradeInfo.missions && gradeInfo.missions.length)) {
      openSGWindow('英文啟航計劃｜' + (gradeInfo.icon || '') + ' ' + gradeInfo.label, function (view) {
        var card = el('div', 'kmzSGCard');
        card.appendChild(el('h3', '', (gradeInfo.icon || '🏝️') + ' ' + gradeInfo.label + '（學測總衝刺航道）'));
        card.appendChild(el('p', 'kmzSGMuted', gradeInfo.examScope || '高三學測衝刺航道籌備中。'));
        card.appendChild(el('div', 'kmzSGNotice', '✨ 本資料夾為「英文啟航計劃」最終航段：現在的高一起航、高二破浪成員升上高三後，所有歷年單字錯題與成長紀錄都會在同一份試算表無縫銜接，一路陪你登岸畢業！'));
        view.body.appendChild(card);
      });
      return;
    }

    function enterWithSession(stu, rels, recs, activePin, syncState) {
      if (activePin) stu.pin = activePin;
      if (autoOpenMissionId) {
        var targetM = (gradeInfo.missions || []).filter(function (m) { return m.id === autoOpenMissionId; })[0];
        if (targetM && targetM.ready && isMissionOpen(targetM, rels[targetM.id]).open) {
          activePortalTag = null;
          openMission(stu, targetM, recs[targetM.id] || {}, false, function (updatedRec, nextMissionId) {
            if (updatedRec) recs[targetM.id] = updatedRec;
            if (nextMissionId) {
              var nextM = (gradeInfo.missions || []).filter(function (x) { return x.id === nextMissionId; })[0];
              if (nextM && nextM.ready && isMissionOpen(nextM, rels[nextM.id]).open) {
                openMission(stu, nextM, recs[nextM.id] || {}, false, arguments.callee, { gradeInfo: gradeInfo, releases: rels });
                return;
              }
            }
            showMissionMap(stu, rels, recs, activePin, syncState);
          }, { gradeInfo: gradeInfo, releases: rels });
          return;
        }
      }
      showMissionMap(stu, rels, recs, activePin, syncState);
    }

    // Fast path: 0ms instant render from cache / default roster when !forcePicker & passwordless (or saved PIN)
    var cached = loadPortalCache(grade);
    var savedSess = currentSailStudent();
    var hasSavedPin = !!(savedSess && savedSess.grade === grade && savedSess.id && savedSess.pin);
    var canInstant = !forcePicker && (!(cached && cached.requireStudentPin === true) || hasSavedPin);

    if (canInstant) {
      var initRoster = (cached && cached.roster && cached.roster.length) ? cached.roster : (DATA.defaultRoster[grade] || []);
      var initStu = (cached && cached.student) || (savedSess && savedSess.grade === grade && initRoster.filter(function (x) { return x.id === savedSess.id; })[0]) || initRoster[0];
      if (initStu) {
        var initRels = (cached && cached.releases) || {};
        var initRecs = (cached && cached.records) || {};
        var initPin = (savedSess && savedSess.pin) || (cached && cached.usedPin) || '';
        var portalToken = 'map-' + grade + '-' + Date.now();
        activePortalTag = portalToken;
        var syncObj = { status: isCloudMode() ? 'syncing' : 'local', token: portalToken };
        enterWithSession(Object.assign({ grade: grade }, initStu), initRels, initRecs, initPin, syncObj);

        // Background sync with Google Sheets (zero UI blocking!)
        if (isCloudMode()) {
          api.getRosterAndReleases(grade).then(function (res) {
            if (!res || !res.ok) {
              var b = document.getElementById('kmz-sg-sync-pill');
              if (b) b.textContent = '💾 本機快取模式（離線仍可作答）';
              return;
            }
            var reqPin = res.requireStudentPin === true;
            var freshRoster = (res.roster && res.roster.length) ? res.roster : initRoster;
            savePortalCache(grade, { requireStudentPin: reqPin, roster: freshRoster, releases: res.releases || {} });
            if (reqPin && !hasSavedPin) {
              if (activePortalTag === portalToken) {
                openStudentPortal(grade, true);
              }
              return;
            }
            var targetId = (savedSess && savedSess.grade === grade && savedSess.id) || initStu.id || (freshRoster[0] && freshRoster[0].id);
            api.loginStudent(grade, targetId, initPin, reqPin).then(function (loginRes) {
              if (!loginRes || !loginRes.ok) return;
              var freshPin = loginRes.usedPin || initPin || '';
              var freshStu = loginRes.student;
              var freshRels = loginRes.releases || res.releases || {};
              var freshRecs = loginRes.records || {};
              saveSailStudentSession({
                grade: grade,
                id: freshStu.id,
                seat: freshStu.seat || '',
                name: freshStu.name || '',
                pin: freshPin
              });
              savePortalCache(grade, {
                requireStudentPin: reqPin,
                roster: freshRoster,
                student: freshStu,
                releases: freshRels,
                records: freshRecs,
                usedPin: freshPin
              });
              // Quietly update sync pill (and refresh map ONLY if still on map and records/releases changed)
              if (activePortalTag === portalToken) {
                var changed = JSON.stringify(initRecs) !== JSON.stringify(freshRecs) || JSON.stringify(initRels) !== JSON.stringify(freshRels);
                if (changed) {
                  showMissionMap(freshStu, freshRels, freshRecs, freshPin, { status: 'synced', token: portalToken });
                } else {
                  var pill = document.getElementById('kmz-sg-sync-pill');
                  if (pill) { pill.textContent = '☁️ 雲端已同步'; pill.className = 'kmzSGPill isSynced'; }
                }
              }
            }).catch(function () {});
          }).catch(function () {
            var b = document.getElementById('kmz-sg-sync-pill');
            if (b) b.textContent = '💾 本機快取模式';
          });
        }
        return;
      }
    }

    openSGWindow('英文啟航計劃｜' + (gradeInfo.icon || '') + ' ' + gradeInfo.label, function (view) {
      var loading = el('p', 'kmzSGMuted', '正在載入名單與設定...');
      view.body.appendChild(loading);
      api.getRosterAndReleases(grade).then(function (res) {
        if (!res || !res.ok) {
          loading.textContent = '連線失敗：' + ((res && res.error) || '請稍後再試');
          return;
        }
        var requirePin = res.requireStudentPin === true;
        var roster = (res.roster && res.roster.length) ? res.roster : DATA.defaultRoster[grade];
        savePortalCache(grade, { requireStudentPin: requirePin, roster: roster, releases: res.releases || {} });
        paintLogin(view, grade, roster, requirePin);
      }).catch(function () {
        loading.textContent = '無法連線至 Google 試算表，請檢查 Apps Script 網址或網路狀態。';
      });
    });
  }

  function paintLogin(view, grade, roster, requirePin) {
    var gradeInfo = DATA.grades[grade];
    view.body.replaceChildren();
    var card = el('div', 'kmzSGCard');
    card.appendChild(el('h3', '', gradeInfo.label + '（專屬任務區）'));
    card.appendChild(el('p', 'kmzSGMuted', gradeInfo.examScope));

    var form = el('form', 'kmzSGLoginForm');
    var stuLabel = el('label', 'kmzSGField');
    stuLabel.appendChild(el('span', '', '選擇座號與姓名'));
    var sel = el('select', 'kmzSGSelect');
    roster.forEach(function (s) {
      var opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.seat + '號｜' + s.name;
      sel.appendChild(opt);
    });
    stuLabel.appendChild(sel);

    var pinInput = null;
    if (requirePin) {
      var pinLabel = el('label', 'kmzSGField');
      pinLabel.appendChild(el('span', '', '輸入 4 碼專屬密碼'));
      pinInput = el('input', 'kmzSGInput');
      pinInput.type = 'password';
      pinInput.inputMode = 'numeric';
      pinInput.maxLength = 8;
      pinInput.placeholder = '請輸入 4 碼密碼';
      pinLabel.appendChild(pinInput);
      form.append(stuLabel, pinLabel);
    } else {
      form.append(stuLabel);
    }

    var err = el('p', 'kmzSGError', '');
    var submit = el('button', 'kmzSGPrimaryBtn', '進入 15 回任務區');
    submit.type = 'submit';

    form.append(err, submit);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      err.textContent = '';
      submit.disabled = true;
      submit.textContent = '進入中...';
      var enteredPin = pinInput ? pinInput.value.trim() : '';
      api.loginStudent(grade, sel.value, enteredPin, requirePin).then(function (res) {
        submit.disabled = false;
        submit.textContent = '進入 15 回任務區';
        if (!res || !res.ok) {
          err.textContent = (res && res.error) || '登入失敗，請稍後再試。';
          return;
        }
        var activePin = res.usedPin || enteredPin;
        saveSailStudentSession({
          grade: grade,
          id: res.student.id,
          seat: res.student.seat || '',
          name: res.student.name || '',
          pin: activePin
        });
        savePortalCache(grade, {
          requireStudentPin: requirePin,
          roster: roster,
          student: res.student,
          releases: res.releases || {},
          records: res.records || {},
          usedPin: activePin
        });
        showMissionMap(res.student, res.releases || {}, res.records || {}, activePin, { status: 'synced' });
      }).catch(function () {
        submit.disabled = false;
        submit.textContent = '進入 15 回任務區';
        err.textContent = '連線失敗，請稍後再試。';
      });
    });

    card.appendChild(form);
    view.body.appendChild(card);
  }

  // === Student Mission Map ===
  function showMissionMap(student, releases, records, pin, syncInfo) {
    if (pin) student.pin = pin;
    var gradeInfo = DATA.grades[student.grade];
    if (syncInfo && syncInfo.token) activePortalTag = syncInfo.token;
    openSGWindow('英文啟航計劃・' + (gradeInfo.icon || '') + ' ' + gradeInfo.label + '｜' + student.name, function (view) {
      var switchBtn = el('button', 'kmzSGSubBtn', '切換學生');
      switchBtn.type = 'button';
      switchBtn.addEventListener('click', function () {
        activePortalTag = null;
        saveSailStudentSession(null);
        openStudentPortal(student.grade, true);
      });
      view.bar.appendChild(switchBtn);

      var allDone = 0;
      gradeInfo.missions.forEach(function (m) {
        var r = records[m.id];
        if (r && r.reviewDone && r.examDone && r.clearDone) allDone += 1;
      });

      var isArticleSeries = gradeInfo.missions.length > 0 && isSingleArticleMission(gradeInfo.missions[0]);
      var unitWord = isArticleSeries ? '篇' : '回';
      var banner = el('div', 'kmzSGBanner');
      var bHead = el('div', 'kmzSGCardHead');
      bHead.appendChild(el('div', 'kmzSGBannerTitle', '👋 ' + student.seat + '號 ' + student.name + '｜' + (gradeInfo.termLabel || '115上 第三次段考') + '（已完成 ' + allDone + ' / ' + gradeInfo.missions.length + ' ' + unitWord + '）'));
      if (isCloudMode()) {
        var sPill = el('span', 'kmzSGPill' + (syncInfo && syncInfo.status === 'synced' ? ' isSynced' : ''),
          syncInfo && syncInfo.status === 'synced' ? '☁️ 雲端已同步' : '☁️ 背景同步中…');
        sPill.id = 'kmz-sg-sync-pill';
        bHead.appendChild(sPill);
      }
      banner.appendChild(bHead);
      banner.appendChild(el('div', 'kmzSGMuted', isArticleSeries
        ? '共 ' + gradeInfo.missions.length + ' 篇自主進度精讀（不分週，照自己的步調往前走）：① 📖 背本篇單字＋四選一自測 → ② ✍️ 5 題閱讀測驗（讀中不會就點字查中文＋存自訂單字區） → ③ 🔍 原句同步對照檢討'
        : '每回三關：① 📖 背誦本回文章段考單字並驗收 → ② ✍️ 文意選填（10格）＋ 閱讀測驗（4題） → ③ 🔍 原文底線彈跳解析・點星同步進首頁「自訂單字區」'));
      var sailFolder = getSelectedSailFolder();
      var starCount = getCustomFolderCount(sailFolder);
      var starRow = el('div', 'kmzSGActionRow');
      var starGo = el('button', 'kmzSGMiniBtn isDone', '⭐ 打開自訂單字區「' + sailFolder + '」（目前 ' + starCount + ' 字・5 種模式練習）→');
      starGo.type = 'button';
      starGo.addEventListener('click', function () { jumpToCustomFolder(sailFolder); });
      starRow.appendChild(starGo);
      banner.appendChild(starRow);
      view.body.appendChild(banner);

      var grid = el('div', 'kmzSGMissionGrid');
      gradeInfo.missions.forEach(function (m) {
        var openInfo = isMissionOpen(m, releases[m.id]);
        var rec = records[m.id] || {};
        var canEnter = openInfo.open && m.ready;

        var card = el('div', 'kmzSGMissionCard' + (canEnter ? ' isOpen' : ' isLocked'));
        var top = el('div', 'kmzSGMissionTop');
        top.appendChild(el('span', 'kmzSGPill', m.week ? ('W' + m.week + ' · ' + m.dayTag) : m.dayTag));
        top.appendChild(el('span', 'kmzSGStatusTag ' + (canEnter ? 'isOpen' : 'isLocked'),
          !openInfo.open ? ('🔒 ' + openInfo.label) : (m.ready ? '🔓 開放作答' : '📝 題目建置中')));
        card.appendChild(top);

        card.appendChild(el('h4', '', m.title));
        card.appendChild(el('p', 'kmzSGMissionScope', m.scope));

        var tags = el('div', 'kmzSGTypeRow');
        (m.questionTypes || []).forEach(function (t) {
          tags.appendChild(el('span', 'kmzSGTypeTag', t));
        });
        card.appendChild(tags);

        var savedResume = getMissionResume(student.grade, student.id, m.id);
        var lights = el('div', 'kmzSGLights');
        var singleMode = isSingleArticleMission(m);
        if (singleMode) {
          var a0s = savedResume && savedResume.articles && savedResume.articles['0'];
          lights.appendChild(el('span', 'kmzSGLight' + ((a0s && a0s.quizTotal > 0) || rec.reviewDone ? ' isDone' : ''),
            '📖 單字 ' + ((a0s && a0s.quizTotal > 0) ? (a0s.quizHits + '/' + a0s.quizTotal) : (rec.reviewDone ? '✅' : '⬜'))));
          lights.appendChild(el('span', 'kmzSGLight' + ((a0s && a0s.submitted) || rec.examDone ? ' isDone' : ''),
            '✍️ 閱測 ' + ((a0s && a0s.submitted) ? (a0s.correctCount + '/5題') : (rec.examDone ? (rec.examScore + '分') : '⬜'))));
          lights.appendChild(el('span', 'kmzSGLight' + ((a0s && a0s.reviewDone) || rec.clearDone ? ' isDone' : ''),
            '🔍 檢討 ' + (((a0s && a0s.reviewDone) || rec.clearDone) ? '✅' : '⬜')));
        } else if (m.articles && m.articles.length > 1) {
          var a0 = savedResume && savedResume.articles && savedResume.articles['0'];
          var a1 = savedResume && savedResume.articles && savedResume.articles['1'];
          lights.appendChild(el('span', 'kmzSGLight' + ((a0 && a0.submitted) || rec.examDone ? ' isDone' : ''),
            '① 第一篇 ' + ((a0 && a0.submitted) ? (a0.correctCount + '/5題') : (rec.clearDone ? '✅' : '⬜'))));
          lights.appendChild(el('span', 'kmzSGLight' + ((a1 && a1.submitted) || rec.clearDone ? ' isDone' : ''),
            '② 第二篇 ' + ((a1 && a1.submitted) ? (a1.correctCount + '/5題') : (rec.clearDone ? '✅' : '⬜'))));
        } else {
          lights.appendChild(el('span', 'kmzSGLight' + (rec.reviewDone ? ' isDone' : ''),
            '📖 單字 ' + (rec.reviewDone ? '✅' : '⬜')));
          lights.appendChild(el('span', 'kmzSGLight' + (rec.examDone ? ' isDone' : ''),
            '✍️ 實戰 ' + (rec.examDone ? (rec.examScore + '分') : '⬜')));
          lights.appendChild(el('span', 'kmzSGLight' + (rec.clearDone ? ' isDone' : ''),
            '🔍 檢討 ' + (rec.clearDone ? '✅' : '⬜')));
        }
        card.appendChild(lights);
        if (savedResume && savedResume.stepLabel && !savedResume.completedAll && canEnter) {
          card.appendChild(el('div', 'kmzSGResumeTag', '📌 上次停在：' + savedResume.stepLabel));
        }

        var btnText = !openInfo.open ? '尚未開放'
          : (!m.ready ? '題目建置中（敬請期待）'
            : (savedResume && !savedResume.completedAll && savedResume.stepLabel ? '▶ 繼續上次進度'
              : (rec.clearDone ? (singleMode ? '查看／複習本篇' : '查看／複習本回')
                : (singleMode ? '開始本篇：背單字＋四選一'
                  : (m.articles && m.articles.length > 1 ? '開始第一篇：背單字＋四選一'
                    : (rec.examDone ? '繼續第 3 關：深度檢討' : (rec.reviewDone ? '進入第 2 關：文意選填＋閱測' : '開始第 1 關：背誦單字')))))));
        var btn = el('button', canEnter ? 'kmzSGPrimaryBtn' : 'kmzSGDisabledBtn', btnText);
        btn.type = 'button';
        btn.disabled = !canEnter;
        if (canEnter) {
          btn.addEventListener('click', function () {
            activePortalTag = null;
            openMission(student, m, rec, false, function (updatedRec, nextMissionId) {
              if (updatedRec) {
                records[m.id] = updatedRec;
                savePortalCache(student.grade, { records: records });
              }
              if (nextMissionId) {
                var nextM = (gradeInfo.missions || []).filter(function (x) { return x.id === nextMissionId; })[0];
                if (nextM && nextM.ready && isMissionOpen(nextM, releases[nextM.id]).open) {
                  openMission(student, nextM, records[nextM.id] || {}, false, arguments.callee, { gradeInfo: gradeInfo, releases: releases });
                  return;
                }
              }
              showMissionMap(student, releases, records, pin, { status: 'synced' });
            }, { gradeInfo: gradeInfo, releases: releases });
          });
        }
        card.appendChild(btn);
        grid.appendChild(card);
      });
      view.body.appendChild(grid);
    });
  }

  // === Standalone / Dual-Article Intensive Reading Mission Runner (含全程自動斷點記憶) ===
  function openDualReadingMission(student, mission, initialRecord, isTeacherPreview, onBack, navCtx) {
    var articles = mission.articles || [];
    var isSingle = articles.length === 1;
    var rec = Object.assign({
      reviewDone: false, reviewMin: 0, reviewAccuracy: 0, unknownVocab: [],
      examDone: false, examScore: null, examSeconds: 0, correctCount: 0, totalCount: allQuestionsOf(mission).length,
      clearDone: false, clearAttempts: 0,
      wrongIds: [], errorReasons: {}, clickedVocab: [], takeaway: '', answers: {}
    }, initialRecord || {});

    function defaultArtState() {
      return {
        vocabMode: 'card',
        vocabIdx: 0,
        quizDir: 'enToZh',
        quizTotal: 0,
        quizHits: 0,
        quizMissed: [],
        answers: {},
        submitted: false,
        correctCount: 0,
        lookedUp: [],
        errorReasons: {},
        showZh: false,
        activeQId: null,
        reviewDone: false
      };
    }

    var saved = !isTeacherPreview ? getMissionResume(student.grade, student.id, mission.id) : null;
    var state = {
      step: (saved && saved.step) || 'a0-vocab',
      articles: {}
    };
    articles.forEach(function (art, i) {
      var prev = saved && saved.articles && saved.articles[String(i)];
      var st = Object.assign(defaultArtState(), prev || {});
      // Hydrate from cloud rec.answers if local state didn't have it
      if (!st.submitted && rec.answers) {
        var matched = 0;
        (art.questions || []).forEach(function (q) {
          if (rec.answers[q.id]) { st.answers[q.id] = rec.answers[q.id]; matched += 1; }
        });
        if (matched === (art.questions || []).length && rec.examDone) {
          st.submitted = true;
          st.correctCount = (art.questions || []).filter(function (q) { return st.answers[q.id] === q.answer; }).length;
        }
      }
      state.articles[String(i)] = st;
    });

    function computeStepLabel(stepId) {
      var m = stepId.match(/^a(\d+)-(vocab|read|review)$/);
      if (!m) return '進行中';
      var idx = Number(m[1]);
      var kind = m[2];
      var prefix = isSingle ? '' : ((idx === 0 ? '第一篇' : '第二篇') + '・');
      var st = state.articles[String(idx)] || defaultArtState();
      if (kind === 'vocab') {
        return prefix + '背單字與四選一（已測 ' + st.quizTotal + ' 題）';
      }
      if (kind === 'read') {
        var ansCnt = Object.keys(st.answers || {}).length;
        return prefix + '閱讀測驗（已答 ' + ansCnt + '/5 題）';
      }
      return prefix + '對答案與原句檢討（' + st.correctCount + '/5 題）';
    }

    function saveLocalCheckpoint(completedAll) {
      if (isTeacherPreview) return;
      saveMissionResume(
        student.grade, student.id, mission.id, mission.title,
        state, computeStepLabel(state.step), !!completedAll
      );
    }

    function syncCloudProgress(extraPatch) {
      var allAnswers = {};
      var allWrong = [];
      var allReasons = {};
      var allLooked = [];
      var allHits = 0;
      var totalQs = 0;
      var totalQuizHits = 0;
      var totalQuizCnt = 0;
      articles.forEach(function (art, idx) {
        var st = state.articles[String(idx)];
        Object.assign(allAnswers, st.answers || {});
        Object.assign(allReasons, st.errorReasons || {});
        allLooked = allLooked.concat(st.lookedUp || []);
        totalQuizHits += st.quizHits || 0;
        totalQuizCnt += st.quizTotal || 0;
        (art.questions || []).forEach(function (q) {
          totalQs += 1;
          if (st.submitted) {
            if (st.answers[q.id] === q.answer) allHits += 1;
            else allWrong.push(q.id);
          }
        });
      });
      var a0 = state.articles['0'] || defaultArtState();
      var a1 = state.articles['1'] || defaultArtState();
      var bothSubmitted = !!(a0.submitted && (articles.length < 2 || a1.submitted));
      var bothReviewed = !!(a0.reviewDone && (articles.length < 2 || a1.reviewDone));
      var patch = Object.assign({
        reviewDone: !!(a0.quizTotal > 0 || a0.submitted || a1.quizTotal > 0),
        reviewAccuracy: totalQuizCnt ? Math.round(totalQuizHits * 100 / totalQuizCnt) : 0,
        examDone: bothSubmitted,
        examScore: bothSubmitted && totalQs ? Math.round(allHits * 100 / totalQs) : rec.examScore,
        correctCount: allHits,
        totalCount: totalQs,
        clearDone: bothReviewed,
        wrongIds: allWrong,
        errorReasons: allReasons,
        clickedVocab: uniqueStrings(allLooked),
        answers: allAnswers
      }, extraPatch || {});
      Object.keys(patch).forEach(function (k) { rec[k] = patch[k]; });
      if (isTeacherPreview) return Promise.resolve({ ok: true, record: rec });
      return api.saveProgress(student, mission.id, patch).then(function (r) {
        if (r && r.record) rec = Object.assign(rec, r.record);
        return r;
      }).catch(function () { return { ok: false }; });
    }

    openSGWindow(mission.title, function (view) {
      var backBtn = el('button', 'kmzSGSubBtn', isTeacherPreview ? '回教師後台' : (isSingle ? '回 30 篇總覽（進度自動存）' : '回任務列表（進度自動存）'));
      backBtn.type = 'button';
      backBtn.addEventListener('click', function () {
        saveLocalCheckpoint(false);
        clearActiveTimer();
        onBack(rec);
      });
      view.bar.appendChild(backBtn);

      if (isTeacherPreview) {
        view.body.appendChild(el('div', 'kmzSGNotice', '👁️ 教師預覽模式：可自由切換所有關卡檢視單字、5 題閱測與原句對照詳解，不會寫入學生紀錄。'));
      } else {
        var memTip = el('div', 'kmzSGMemStrip', '💾 已開啟全程斷點記憶：中途離開或關掉網頁，下次點進來會直接回到現在這個畫面與已勾選的答案！');
        view.body.appendChild(memTip);
      }

      var stepper = el('div', isSingle ? 'kmzSGStepper' : 'kmzSGDualStepper');
      var stageWrap = el('div', 'kmzSGStageWrap');
      view.body.append(stepper, stageWrap);

      function goStep(stepId) {
        state.step = stepId;
        saveLocalCheckpoint(false);
        paintStep();
        if (view.win) view.win.scrollTop = 0;
      }

      function paintStepper() {
        stepper.replaceChildren();
        var a0 = state.articles['0'] || defaultArtState();
        var a1 = state.articles['1'] || defaultArtState();
        var defs = [
          { id: 'a0-vocab', grp: isSingle ? '' : '第一篇', label: '① 背單字＋四選一', status: a0.quizTotal ? ('自測 ' + a0.quizHits + '/' + a0.quizTotal) : '隨時自評前進', unlocked: true },
          { id: 'a0-read', grp: isSingle ? '' : '第一篇', label: '② 閱讀測驗（5題）', status: a0.submitted ? ('已交卷 ' + a0.correctCount + '/5') : ('已答 ' + Object.keys(a0.answers || {}).length + '/5'), unlocked: true },
          { id: 'a0-review', grp: isSingle ? '' : '第一篇', label: '③ 原句對照檢討', status: a0.reviewDone ? '✅ 已檢討' : (a0.submitted ? '可檢討' : '交卷後開啟'), unlocked: isTeacherPreview || a0.submitted }
        ];
        if (articles.length > 1) {
          var a1Unlocked = isTeacherPreview || a0.submitted || a1.quizTotal > 0 || Object.keys(a1.answers || {}).length > 0;
          defs.push(
            { id: 'a1-vocab', grp: '第二篇', label: '④ 背單字＋四選一', status: a1.quizTotal ? ('自測 ' + a1.quizHits + '/' + a1.quizTotal) : (a1Unlocked ? '隨時自評前進' : '完成第一篇開啟'), unlocked: a1Unlocked },
            { id: 'a1-read', grp: '第二篇', label: '⑤ 閱讀測驗（5題）', status: a1.submitted ? ('已交卷 ' + a1.correctCount + '/5') : ('已答 ' + Object.keys(a1.answers || {}).length + '/5'), unlocked: a1Unlocked },
            { id: 'a1-review', grp: '第二篇', label: '⑥ 原句對照檢討', status: a1.reviewDone ? '✅ 已檢討' : (a1.submitted ? '可檢討' : '交卷後開啟'), unlocked: isTeacherPreview || a1.submitted }
          );
        }
        defs.forEach(function (d) {
          var b = el('button', 'kmzSGStepBtn' + (isSingle ? '' : ' kmzSGDualStepBtn') + (state.step === d.id ? ' isActive' : '') + (!d.unlocked ? ' isLocked' : ''));
          b.type = 'button';
          b.disabled = !d.unlocked;
          if (d.grp) b.appendChild(el('small', 'kmzSGDualGrp', d.grp));
          b.append(el('strong', '', d.label), el('span', '', d.status));
          b.addEventListener('click', function () {
            if (!d.unlocked) return;
            goStep(d.id);
          });
          stepper.appendChild(b);
        });
      }

      // Reusable word popup (works BOTH during reading AND during review!)
      function openDualWordPopup(art, st, vObj, triggerEl, onChanged) {
        openSGPopup('📘 單字即時查詢｜' + vObj.w, function (body) {
          var top = el('div', 'kmzSGVocabTitle');
          top.append(
            el('strong', '', vObj.w),
            vObj.pos ? el('span', 'kmzSGPosTag', vObj.pos) : el('span', '', ''),
            el('span', 'kmzSGPill', vObj.src || '全站字庫')
          );
          body.appendChild(top);
          body.appendChild(el('div', 'kmzSGPopupZh', vObj.zh));
          if (vObj.colloc) body.appendChild(el('div', 'kmzSGCollocTag', '🔗 常用搭配：' + vObj.colloc));
          if (vObj.ex) body.appendChild(el('div', 'kmzSGContextBox', '例句：' + vObj.ex));

          // Always record lookup for review summary
          st.lookedUp = uniqueStrings((st.lookedUp || []).concat([vObj.w]));
          saveLocalCheckpoint(false);
          if (onChanged) onChanged();

          var acts = el('div', 'kmzSGActionRow');
          var spk = el('button', 'kmzSGSubBtn', '🔊 聽發音');
          spk.type = 'button';
          spk.addEventListener('click', function () { speakText(vObj.w); });

          var folder = getSelectedSailFolder();
          var isStarred = isWordStarredInCustom(vObj.w, folder);
          var starBtn = el('button', isStarred ? 'kmzSGMiniBtn isWarn' : 'kmzSGPrimaryBtn',
            isStarred ? ('★ 已存進自訂單字「' + folder + '」（再點可移除）') : ('⭐ 存進自訂單字區「' + folder + '」'));
          starBtn.type = 'button';
          starBtn.addEventListener('click', function () {
            var f = getSelectedSailFolder();
            if (isWordStarredInCustom(vObj.w, f)) {
              removeFromCustomFolder(vObj.w, f);
              starBtn.className = 'kmzSGPrimaryBtn';
              starBtn.textContent = '⭐ 存進自訂單字區「' + f + '」';
              if (triggerEl) triggerEl.classList.remove('isSaved');
            } else {
              saveToCustomFolder(vObj, f, art.title);
              starBtn.className = 'kmzSGMiniBtn isWarn';
              starBtn.textContent = '★ 已存進自訂單字「' + f + '」（再點可移除）';
              if (triggerEl) triggerEl.classList.add('isSaved');
            }
            saveLocalCheckpoint(false);
            if (onChanged) onChanged();
          });
          acts.append(spk, starBtn);
          body.appendChild(acts);
        });
      }

      // === STEP A: 背單字＋同時四選一自測 ===
      function renderDualVocabStep(artIdx) {
        var art = articles[artIdx];
        var st = state.articles[String(artIdx)];
        var vocab = art.vocab || [];
        var prefix = isSingle ? (art.label || ('第 ' + mission.num + ' 篇')) : (artIdx === 0 ? '第一篇' : '第二篇');

        var topBanner = el('div', 'kmzSGBanner');
        topBanner.appendChild(el('div', 'kmzSGBannerTitle',
          '📖 ' + prefix + '｜先背本篇單字，同時用四選一測自己：' + art.title));
        topBanner.appendChild(el('div', 'kmzSGMuted',
          '共 ' + vocab.length + ' 個本篇必背核心單字／片語。左邊背單字卡（不熟就點星存進「自訂單字區」），右邊隨時做四選一自測；覺得準備好了，自己按下方按鈕進入閱讀測驗！'));
        var folderBar = buildSailFolderBar(function () { paintVocabCard(); });
        topBanner.appendChild(folderBar);
        stageWrap.appendChild(topBanner);

        var split = el('div', 'kmzSGDualGrid');
        stageWrap.appendChild(split);

        // Left: Vocab Study Card / List
        var studyCard = el('div', 'kmzSGCard');
        var sHead = el('div', 'kmzSGCardHead');
        sHead.appendChild(el('h3', '', '📇 本篇單字學習（' + vocab.length + ' 項）'));
        var modeSeg = el('div', 'kmzSGSeg');
        var btnCard = el('button', st.vocabMode === 'card' ? 'isOn' : '', '⚡ 單字卡');
        var btnList = el('button', st.vocabMode === 'list' ? 'isOn' : '', '📋 全部總覽');
        btnCard.type = btnList.type = 'button';
        modeSeg.append(btnCard, btnList);
        sHead.appendChild(modeSeg);
        studyCard.appendChild(sHead);
        var studyBody = el('div', '');
        studyCard.appendChild(studyBody);

        var flipped = false;
        function paintVocabCard() {
          studyBody.replaceChildren();
          if (folderBar && folderBar._refreshMeta) folderBar._refreshMeta();
          var curFolder = getSelectedSailFolder();
          if (st.vocabMode === 'card') {
            if (st.vocabIdx >= vocab.length) st.vocabIdx = 0;
            var item = vocab[st.vocabIdx];
            var fc = el('div', 'kmzSGFlashcard');
            var topMeta = el('div', 'kmzSGFlashTop');
            var tags = el('div', 'kmzSGTypeRow');
            tags.append(
              el('span', 'kmzSGPill', (st.vocabIdx + 1) + ' / ' + vocab.length),
              el('span', 'kmzSGPill', item.src || '段考核心')
            );
            var spk = el('button', 'kmzSGMiniBtn', '🔊 發音');
            spk.type = 'button';
            spk.addEventListener('click', function () { speakText(item.w); });
            topMeta.append(tags, spk);
            fc.appendChild(topMeta);

            fc.appendChild(el('div', 'kmzSGFlashWord', item.w));
            fc.appendChild(el('div', 'kmzSGFlashPos', item.pos || ''));
            if (item.colloc) fc.appendChild(el('div', 'kmzSGCollocTag', '🔗 ' + item.colloc));

            if (flipped) {
              fc.appendChild(el('div', 'kmzSGFlashZh', item.zh));
              if (item.ex) fc.appendChild(el('div', 'kmzSGFlashEx', '例句：' + item.ex));
            } else {
              var revBtn = el('button', 'kmzSGSubBtn', '👀 翻開中文與例句');
              revBtn.type = 'button';
              revBtn.addEventListener('click', function () { flipped = true; paintVocabCard(); });
              fc.appendChild(revBtn);
            }

            var isStar = isWordStarredInCustom(item.w, curFolder);
            var starToggle = el('button', 'kmzSGMiniBtn' + (isStar ? ' isWarn' : ''),
              isStar ? '★ 已存進自訂單字區' : '☆ 不熟，存進自訂單字區');
            starToggle.type = 'button';
            starToggle.addEventListener('click', function () {
              if (isWordStarredInCustom(item.w, curFolder)) removeFromCustomFolder(item.w, curFolder);
              else saveToCustomFolder(item, curFolder, art.title);
              saveLocalCheckpoint(false);
              paintVocabCard();
            });
            fc.appendChild(starToggle);

            var nav = el('div', 'kmzSGFlashActs');
            var prevB = el('button', 'kmzSGSubBtn', '← 上一個');
            var nextB = el('button', 'kmzSGYesBtn', st.vocabIdx === vocab.length - 1 ? '🔁 從頭再看一次' : '下一個 →');
            prevB.type = nextB.type = 'button';
            prevB.disabled = st.vocabIdx === 0;
            prevB.addEventListener('click', function () {
              st.vocabIdx = Math.max(0, st.vocabIdx - 1);
              flipped = false;
              saveLocalCheckpoint(false);
              paintVocabCard();
            });
            nextB.addEventListener('click', function () {
              st.vocabIdx = (st.vocabIdx + 1) % vocab.length;
              flipped = false;
              saveLocalCheckpoint(false);
              paintVocabCard();
            });
            nav.append(prevB, nextB);
            fc.appendChild(nav);
            studyBody.appendChild(fc);
          } else {
            vocab.forEach(function (v) {
              var isStar = isWordStarredInCustom(v.w, curFolder);
              var row = el('div', 'kmzSGVocabRow' + (isStar ? ' isMarked' : ''));
              var left = el('div', 'kmzSGVocabMain');
              var l1 = el('div', 'kmzSGVocabTitle');
              l1.append(el('strong', '', v.w), el('span', 'kmzSGPosTag', v.pos || ''), el('span', 'kmzSGPill', v.src || ''));
              left.append(l1, el('div', 'kmzSGVocabZh', v.zh));
              if (v.colloc) left.appendChild(el('div', 'kmzSGVocabColloc', '🔗 ' + v.colloc));
              if (v.ex) left.appendChild(el('div', 'kmzSGVocabEx', v.ex));

              var right = el('div', 'kmzSGVocabBtns');
              var spk = el('button', 'kmzSGMiniBtn', '🔊');
              spk.type = 'button';
              spk.addEventListener('click', function () { speakText(v.w); });
              var star = el('button', 'kmzSGMiniBtn' + (isStar ? ' isWarn' : ''), isStar ? '★ 已存自訂' : '☆ 存進自訂');
              star.type = 'button';
              star.addEventListener('click', function () {
                if (isWordStarredInCustom(v.w, curFolder)) removeFromCustomFolder(v.w, curFolder);
                else saveToCustomFolder(v, curFolder, art.title);
                saveLocalCheckpoint(false);
                paintVocabCard();
              });
              right.append(spk, star);
              row.append(left, right);
              studyBody.appendChild(row);
            });
          }
        }
        btnCard.addEventListener('click', function () {
          st.vocabMode = 'card'; btnCard.classList.add('isOn'); btnList.classList.remove('isOn');
          saveLocalCheckpoint(false); paintVocabCard();
        });
        btnList.addEventListener('click', function () {
          st.vocabMode = 'list'; btnList.classList.add('isOn'); btnCard.classList.remove('isOn');
          saveLocalCheckpoint(false); paintVocabCard();
        });
        paintVocabCard();

        // Right: Simultaneous 4-Choice Multiple-Choice Drill
        var quizCard = el('div', 'kmzSGCard kmzSGQuizPanel');
        var qHead = el('div', 'kmzSGCardHead');
        qHead.appendChild(el('h3', '', '🎯 單字四選一即時自測'));
        var dirSeg = el('div', 'kmzSGSeg');
        var dEn = el('button', st.quizDir === 'enToZh' ? 'isOn' : '', '英選中');
        var dZh = el('button', st.quizDir === 'zhToEn' ? 'isOn' : '', '中選英');
        dEn.type = dZh.type = 'button';
        dirSeg.append(dEn, dZh);
        qHead.appendChild(dirSeg);
        quizCard.appendChild(qHead);

        var quizStats = el('div', 'kmzSGMuted', '');
        var quizBody = el('div', 'kmzSGQuizBody');
        quizCard.append(quizStats, quizBody);

        var lastWord = '';
        function nextQuizItem() {
          quizBody.replaceChildren();
          var acc = st.quizTotal ? Math.round(st.quizHits * 100 / st.quizTotal) : 0;
          quizStats.textContent = st.quizTotal
            ? ('累計自測：答對 ' + st.quizHits + ' / ' + st.quizTotal + ' 題（正確率 ' + acc + '%）｜答錯的字會優先再出一次')
            : '一邊背左邊單字，隨時在這裡點四選一驗收自己！';

          var curFolder = getSelectedSailFolder();
          var starredMap = getStarredInCustomMap(curFolder);
          // Prioritize missed or starred words 50% of the time
          var priorityPool = vocab.filter(function (v) {
            return v.w !== lastWord && (starredMap[v.w.toLowerCase()] || (st.quizMissed || []).indexOf(v.w) !== -1);
          });
          var pool = (priorityPool.length && Math.random() < 0.55)
            ? priorityPool
            : vocab.filter(function (v) { return v.w !== lastWord; });
          if (!pool.length) pool = vocab;
          var ans = pool[Math.floor(Math.random() * pool.length)];
          lastWord = ans.w;

          var distractors = shuffle(vocab.filter(function (v) { return v.w !== ans.w && v.zh !== ans.zh; })).slice(0, 3);
          var opts = shuffle([ans].concat(distractors));

          var qBox = el('div', 'kmzSGQuizPromptBox');
          var qMain = el('div', 'kmzSGQuizPromptWord', st.quizDir === 'enToZh' ? ans.w : ans.zh);
          var qSub = el('div', 'kmzSGMuted', st.quizDir === 'enToZh' ? (ans.pos + '　' + (ans.src || '')) : ('請選出對應的英文單字（' + (ans.pos || '') + '）'));
          if (st.quizDir === 'enToZh') {
            var spkQ = el('button', 'kmzSGMiniBtn', '🔊');
            spkQ.type = 'button';
            spkQ.addEventListener('click', function () { speakText(ans.w); });
            qBox.append(qMain, spkQ);
          } else {
            qBox.append(qMain);
          }
          quizBody.append(qBox, qSub);

          var feedback = el('div', '');
          var optList = el('div', 'kmzSGOptGrid isSingleCol');
          opts.forEach(function (o, oi) {
            var label = 'ABCD'[oi] + '. ' + (st.quizDir === 'enToZh' ? o.zh : (o.w + ' ' + (o.pos || '')));
            var ob = el('button', 'kmzSGOptBtn', label);
            ob.type = 'button';
            ob.addEventListener('click', function () {
              Array.from(optList.children).forEach(function (c) { c.disabled = true; });
              var ok = o.w === ans.w;
              st.quizTotal = (st.quizTotal || 0) + 1;
              if (ok) {
                st.quizHits = (st.quizHits || 0) + 1;
                ob.classList.add('isHitOpt');
                st.quizMissed = (st.quizMissed || []).filter(function (x) { return x !== ans.w; });
                feedback.className = 'kmzSGSuccessBox';
                feedback.textContent = '✅ 答對！' + ans.w + ' (' + (ans.pos || '') + ') ＝ ' + ans.zh + (ans.colloc ? ('｜搭配：' + ans.colloc) : '');
              } else {
                ob.classList.add('isMissOpt');
                st.quizMissed = uniqueStrings((st.quizMissed || []).concat([ans.w]));
                feedback.className = 'kmzSGTrapBadge';
                feedback.textContent = '❌ 正解是：' + ans.w + ' (' + (ans.pos || '') + ') ＝ ' + ans.zh;
                var saveMiss = el('button', 'kmzSGMiniBtn isWarn', '⭐ 存進自訂單字區');
                saveMiss.type = 'button';
                saveMiss.style.marginLeft = '8px';
                saveMiss.addEventListener('click', function () {
                  saveToCustomFolder(ans, getSelectedSailFolder(), art.title);
                  saveMiss.textContent = '★ 已存自訂單字區';
                  saveMiss.disabled = true;
                  paintVocabCard();
                });
                feedback.appendChild(saveMiss);
              }
              saveLocalCheckpoint(false);
              paintStepper();
              var nextQ = el('button', 'kmzSGPrimaryBtn', '下一題四選一 →');
              nextQ.type = 'button';
              nextQ.addEventListener('click', nextQuizItem);
              quizBody.appendChild(nextQ);
            });
            optList.appendChild(ob);
          });
          quizBody.append(optList, feedback);
        }

        dEn.addEventListener('click', function () {
          st.quizDir = 'enToZh'; dEn.classList.add('isOn'); dZh.classList.remove('isOn');
          saveLocalCheckpoint(false); nextQuizItem();
        });
        dZh.addEventListener('click', function () {
          st.quizDir = 'zhToEn'; dZh.classList.add('isOn'); dEn.classList.remove('isOn');
          saveLocalCheckpoint(false); nextQuizItem();
        });
        nextQuizItem();

        split.append(studyCard, quizCard);

        // Student-controlled Ready CTA (學生認為好了就前往閱讀測驗)
        var readyCard = el('div', 'kmzSGCard kmzSGReadyBar');
        var readyHint = el('p', 'kmzSGMuted',
          '💡 覺得這篇單字已經大致熟悉了嗎？（不用背到 100% 完美也沒關係——讀文章時遇到忘記的字，點一下就能查中文＋存進自訂單字區！）');
        var goReadBtn = el('button', 'kmzSGPrimaryBtn',
          '✅ 我準備好了，進入' + prefix + '閱讀測驗（5 題）→');
        goReadBtn.type = 'button';
        goReadBtn.addEventListener('click', function () {
          syncCloudProgress();
          goStep('a' + artIdx + '-read');
        });
        readyCard.append(readyHint, goReadBtn);
        stageWrap.appendChild(readyCard);
      }

      // === STEP B: 閱讀測驗 5 題（看文章過程中點任何單字查中文＋存自訂單字區） ===
      function renderDualReadStep(artIdx) {
        var art = articles[artIdx];
        var st = state.articles[String(artIdx)];
        var prefix = isSingle ? (art.label || ('第 ' + mission.num + ' 篇')) : (artIdx === 0 ? '第一篇' : '第二篇');
        var matcher = buildVocabMatcher(art.vocab || []);
        var qs = art.questions || [];

        var topBanner = el('div', 'kmzSGBanner');
        topBanner.appendChild(el('div', 'kmzSGBannerTitle', '✍️ ' + prefix + '｜閱讀測驗（5 題）：' + art.title));
        topBanner.appendChild(el('div', 'kmzSGMuted',
          '💡 看文章過程中，只要有不會的英文單字，直接「點那個字」就能立刻看中文意思，並一鍵存進首頁「自訂單字區」！答案勾選會自動記憶。'));
        var liveMeta = el('div', 'kmzSGActionRow');
        var ansPill = el('span', 'kmzSGPill', '');
        var lookPill = el('span', 'kmzSGPill', '');
        liveMeta.append(ansPill, lookPill);
        var folderBar = buildSailFolderBar();
        topBanner.append(liveMeta, folderBar);
        stageWrap.appendChild(topBanner);

        function refreshReadMeta() {
          var answered = qs.filter(function (q) { return !!st.answers[q.id]; }).length;
          ansPill.textContent = '📝 作答進度：' + answered + ' / ' + qs.length + ' 題';
          lookPill.textContent = '📘 本篇已點查單字：' + (st.lookedUp || []).length + ' 個';
          if (folderBar && folderBar._refreshMeta) folderBar._refreshMeta();
          submitBtn.disabled = answered < qs.length;
          submitBtn.className = answered < qs.length ? 'kmzSGDisabledBtn' : 'kmzSGPrimaryBtn';
          submitBtn.textContent = answered < qs.length
            ? ('請完成全部 ' + qs.length + ' 題再交卷（還差 ' + (qs.length - answered) + ' 題）')
            : ('📩 交卷對答案，進入' + prefix + '原句對照檢討 →');
          paintStepper();
        }

        var split = el('div', 'kmzSGReadSplit');
        stageWrap.appendChild(split);

        // Left: Interactive Passage with click-to-lookup + star
        var artCard = el('div', 'kmzSGCard kmzSGStickyPane');
        artCard.appendChild(el('h3', '', '📖 ' + (art.enTitle || art.title)));
        artCard.appendChild(el('div', 'kmzSGMuted', '🔵 藍色虛線＝本篇核心字，其他英文單字也全部可點查＋存進自訂單字區'));
        var pWrap = el('div', 'kmzSGPassage kmzSGInteractivePassage kmzSGReadingParas');
        var savedStarMap = getStarredInCustomMap(getSelectedSailFolder());
        (art.paragraphs || []).forEach(function (para) {
          var p = el('p', '');
          para.forEach(function (sent, sIdx) {
            if (sIdx > 0) p.appendChild(document.createTextNode(' '));
            appendClickableText(p, sent.text, matcher, savedStarMap, function (vObj, triggerEl) {
              openDualWordPopup(art, st, vObj, triggerEl, refreshReadMeta);
            });
          });
          pWrap.appendChild(p);
        });
        artCard.appendChild(pWrap);

        // Right: 5 Reading Comprehension Questions
        var qCard = el('div', 'kmzSGCard');
        qCard.appendChild(el('h3', '', '❓ 閱讀測驗（共 ' + qs.length + ' 題）'));
        qs.forEach(function (q) {
          var qBox = el('div', 'kmzSGQBox');
          if (q.qType) qBox.appendChild(el('span', 'kmzSGTypeTag', q.qType));
          qBox.appendChild(el('div', 'kmzSGQPrompt', q.prompt));
          var grid = el('div', 'kmzSGOptGrid isSingleCol');
          (q.options || []).forEach(function (o) {
            var ob = el('button', 'kmzSGOptBtn' + (st.answers[q.id] === o.key ? ' isSelected' : ''), '(' + o.key + ') ' + o.text);
            ob.type = 'button';
            ob.addEventListener('click', function () {
              st.answers[q.id] = o.key;
              Array.from(grid.children).forEach(function (c) { c.classList.remove('isSelected'); });
              ob.classList.add('isSelected');
              saveLocalCheckpoint(false);
              refreshReadMeta();
            });
            grid.appendChild(ob);
          });
          qBox.appendChild(grid);
          qCard.appendChild(qBox);
        });

        var submitBtn = el('button', 'kmzSGDisabledBtn', '');
        submitBtn.type = 'button';
        submitBtn.addEventListener('click', function () {
          var hits = qs.filter(function (q) { return st.answers[q.id] === q.answer; }).length;
          st.submitted = true;
          st.correctCount = hits;
          st.activeQId = (qs.filter(function (q) { return st.answers[q.id] !== q.answer; })[0] || qs[0]).id;
          saveLocalCheckpoint(false);
          syncCloudProgress();
          goStep('a' + artIdx + '-review');
        });
        qCard.appendChild(submitBtn);

        split.append(artCard, qCard);
        refreshReadMeta();
      }

      // === STEP C: 對答案＋題目與原句同步對照檢討 ===
      function renderDualReviewStep(artIdx) {
        var art = articles[artIdx];
        var st = state.articles[String(artIdx)];
        var prefix = isSingle ? (art.label || ('第 ' + mission.num + ' 篇')) : (artIdx === 0 ? '第一篇' : '第二篇');
        var matcher = buildVocabMatcher(art.vocab || []);
        var qs = art.questions || [];
        var hits = qs.filter(function (q) { return st.answers[q.id] === q.answer; }).length;
        st.correctCount = hits;
        var score100 = qs.length ? Math.round(hits * 100 / qs.length) : 0;

        // Build sentence lookup map
        var sentMap = {};
        (art.paragraphs || []).forEach(function (para) {
          para.forEach(function (s) { sentMap[s.id] = s; });
        });

        if (!st.activeQId && qs.length) {
          var firstWrong = qs.filter(function (q) { return st.answers[q.id] !== q.answer; })[0];
          st.activeQId = (firstWrong || qs[0]).id;
        }

        // Top score & looked-up vocab banner
        var banner = el('div', 'kmzSGBanner');
        banner.appendChild(el('div', 'kmzSGBannerTitle',
          '🔍 ' + prefix + '｜對答案與原句檢討（答對 ' + hits + ' / ' + qs.length + ' 題・' + score100 + ' 分）'));
        banner.appendChild(el('div', 'kmzSGMuted',
          '💡 點右側任何一題的「📍 對照原文」，左側原文就會立刻螢光標示對應原句並自動捲動對位；每題內也同步列出原句、中文句意與長難句骨架！'));
        var folderBar = buildSailFolderBar();
        banner.appendChild(folderBar);

        if ((st.lookedUp || []).length) {
          var lookRow = el('div', 'kmzSGActionRow');
          lookRow.appendChild(el('span', 'kmzSGPill', '📘 剛剛看文章時你點查了 ' + st.lookedUp.length + ' 個字：' + st.lookedUp.slice(0, 6).join(', ') + (st.lookedUp.length > 6 ? '…' : '')));
          var batchStar = el('button', 'kmzSGMiniBtn isWarn', '⭐ 把這 ' + st.lookedUp.length + ' 個查過的字全部存進自訂單字區');
          batchStar.type = 'button';
          batchStar.addEventListener('click', function () {
            var f = getSelectedSailFolder();
            st.lookedUp.forEach(function (w) {
              var obj = matcher.lookupAny(w);
              if (obj) saveToCustomFolder(obj, f, art.title);
            });
            batchStar.className = 'kmzSGMiniBtn isDone';
            batchStar.textContent = '✅ 已全部存入「' + f + '」';
            batchStar.disabled = true;
            if (folderBar && folderBar._refreshMeta) folderBar._refreshMeta();
          });
          lookRow.appendChild(batchStar);
          banner.appendChild(lookRow);
        }
        stageWrap.appendChild(banner);

        var split = el('div', 'kmzSGReadSplit');
        stageWrap.appendChild(split);

        // Left: Synchronized Sticky Passage with Yellow Evidence Highlight + Toggleable Chinese/Syntax
        var passCard = el('div', 'kmzSGCard kmzSGStickyPane');
        var pHead = el('div', 'kmzSGCardHead');
        pHead.appendChild(el('h3', '', '📖 原文對照（點任何字仍可查＋點星）'));
        var zhToggle = el('button', 'kmzSGMiniBtn' + (st.showZh ? ' isDone' : ''),
          st.showZh ? '🈳 隱藏逐句中文與句構' : '🈳 顯示逐句中文與句構');
        zhToggle.type = 'button';
        pHead.appendChild(zhToggle);
        passCard.appendChild(pHead);

        var passBox = el('div', 'kmzSGPassage kmzSGInteractivePassage kmzSGReadingParas kmzSGDualPassScroll');
        passCard.appendChild(passBox);

        var sentNodes = {};
        function paintPassage() {
          passBox.replaceChildren();
          sentNodes = {};
          var activeQ = qs.filter(function (q) { return q.id === st.activeQId; })[0];
          var evIds = (activeQ && activeQ.evidenceSentenceIds) || [];
          var starMap = getStarredInCustomMap(getSelectedSailFolder());

          (art.paragraphs || []).forEach(function (para) {
            var p = el('p', '');
            para.forEach(function (s, idx) {
              if (idx > 0) p.appendChild(document.createTextNode(' '));
              var isEv = evIds.indexOf(s.id) !== -1;
              var span = el('span', 'kmzSGRefSent' + (isEv ? ' isEvHighlight' : ''));
              span.appendChild(el('span', 'kmzSGSentId', '[' + s.id + ']'));
              appendClickableText(span, s.text, matcher, starMap, function (vObj, triggerEl) {
                openDualWordPopup(art, st, vObj, triggerEl, function () {
                  if (folderBar && folderBar._refreshMeta) folderBar._refreshMeta();
                });
              });
              if (st.showZh) {
                var zhSub = el('span', 'kmzSGSentZhBlock', s.zh + (s.syntax ? ('　🦴 ' + s.syntax) : ''));
                span.appendChild(zhSub);
              }
              sentNodes[s.id] = span;
              p.appendChild(span);
            });
            passBox.appendChild(p);
          });
        }

        function focusQuestionEvidence(q) {
          st.activeQId = q.id;
          saveLocalCheckpoint(false);
          paintPassage();
          Array.from(qWrap.children).forEach(function (card) {
            card.classList.toggle('isFocusedQ', card.getAttribute('data-qid') === q.id);
          });
          var firstId = (q.evidenceSentenceIds && q.evidenceSentenceIds[0]);
          if (firstId && sentNodes[firstId]) {
            try { sentNodes[firstId].scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) {}
          }
        }

        zhToggle.addEventListener('click', function () {
          st.showZh = !st.showZh;
          zhToggle.className = 'kmzSGMiniBtn' + (st.showZh ? ' isDone' : '');
          zhToggle.textContent = st.showZh ? '🈳 隱藏逐句中文與句構' : '🈳 顯示逐句中文與句構';
          saveLocalCheckpoint(false);
          paintPassage();
        });

        // Right: 5 Question Detailed Side-by-Side Explanation Cards
        var rightCol = el('div', 'kmzSGCard');
        rightCol.appendChild(el('h3', '', '✅ 逐題詳解與原句對照（點題目同步亮出左邊原句）'));
        var qWrap = el('div', 'kmzSGDualQList');
        rightCol.appendChild(qWrap);

        qs.forEach(function (q) {
          var userAns = st.answers[q.id] || '';
          var isHit = userAns === q.answer;
          var ansOpt = (q.options || []).filter(function (o) { return o.key === q.answer; })[0];
          var userOpt = (q.options || []).filter(function (o) { return o.key === userAns; })[0];

          var qCard = el('div', 'kmzSGReviewQCard' + (isHit ? ' isHit' : ' isMiss') + (st.activeQId === q.id ? ' isFocusedQ' : ''));
          qCard.setAttribute('data-qid', q.id);

          var qTop = el('div', 'kmzSGCardHead');
          var badgeRow = el('div', 'kmzSGTypeRow');
          badgeRow.append(
            el('span', 'kmzSGStatusTag ' + (isHit ? 'isOpen' : 'isLocked'), isHit ? '✅ 答對' : '❌ 答錯'),
            q.qType ? el('span', 'kmzSGTypeTag', q.qType) : el('span', '', '')
          );
          var locBtn = el('button', 'kmzSGMiniBtn isDone', '📍 對照原文 ' + (q.evidenceSentenceIds || []).map(function (id) { return '[' + id + ']'; }).join(''));
          locBtn.type = 'button';
          locBtn.addEventListener('click', function (ev) {
            ev.stopPropagation();
            focusQuestionEvidence(q);
          });
          qTop.append(badgeRow, locBtn);
          qCard.appendChild(qTop);

          qCard.appendChild(el('div', 'kmzSGQPrompt', q.prompt));

          // Answer comparison
          var ansLine = el('div', 'kmzSGAnsLine', '✅ 正確答案：(' + q.answer + ') ' + (ansOpt ? ansOpt.text : ''));
          qCard.appendChild(ansLine);
          if (!isHit) {
            var trapText = '你原本選了：' + (userAns ? ('(' + userAns + ') ' + (userOpt ? userOpt.text : '')) : '未作答');
            if (userOpt && userOpt.trapType) trapText += '　⚠️ 陷阱診斷：' + userOpt.trapType;
            qCard.appendChild(el('div', 'kmzSGTrapBadge', trapText));
          }

          // Inline Quoted Original Evidence Sentence + Chinese + Syntax (so question & original sentence are ALWAYS side-by-side!)
          var evBox = el('div', 'kmzSGContextBox');
          evBox.appendChild(el('div', 'kmzSGContextLabel', '📄 原文對應句（可直接點字查中文／存自訂單字區）'));
          var starMap = getStarredInCustomMap(getSelectedSailFolder());
          (q.evidenceSentenceIds || []).forEach(function (sid) {
            var sObj = sentMap[sid];
            if (!sObj) return;
            var lineP = el('p', 'kmzSGContextText');
            lineP.appendChild(el('span', 'kmzSGSentId', '[' + sid + '] '));
            appendClickableText(lineP, sObj.text, matcher, starMap, function (vObj, triggerEl) {
              openDualWordPopup(art, st, vObj, triggerEl, function () {
                if (folderBar && folderBar._refreshMeta) folderBar._refreshMeta();
              });
            });
            evBox.appendChild(lineP);
            if (sObj.zh) evBox.appendChild(el('div', 'kmzSGQuoteZh', '中文：' + sObj.zh));
            if (sObj.syntax) evBox.appendChild(el('div', 'kmzSGQuoteSyntax', '🦴 句構拆解：' + sObj.syntax));
          });
          qCard.appendChild(evBox);

          // Paraphrase Bridge + 3-sec locate tip + explanation
          if (q.paraphrase) {
            var pBox = el('div', 'kmzSGParaBox');
            pBox.append(
              el('div', 'kmzSGParaCol', '📄 原文寫：' + q.paraphrase.passage),
              el('div', 'kmzSGParaArrow', '⇄ 換句話說'),
              el('div', 'kmzSGParaCol isOpt', '✅ 選項寫：' + q.paraphrase.option)
            );
            qCard.appendChild(pBox);
          }
          if (q.locateTip) qCard.appendChild(el('div', 'kmzSGExplainLine', '🧭 3 秒找句法：' + q.locateTip));
          if (q.explanation) qCard.appendChild(el('div', 'kmzSGExplainLine', '🧠 題目解析：' + q.explanation));

          // Optional 1-sec error reason tag for wrong questions
          if (!isHit) {
            var rWrap = el('div', 'kmzSGReasonWrap');
            rWrap.appendChild(el('div', 'kmzSGReasonTitle', '🏷️ 幫自己標記這題為什麼錯（1 秒記錄盲點）：'));
            var rRow = el('div', 'kmzSGReasonRow');
            (DATA.errorReasons || []).forEach(function (er) {
              var rb = el('button', 'kmzSGReasonBtn' + (st.errorReasons[q.id] === er.id ? ' isOn' : ''), er.icon + ' ' + er.label);
              rb.type = 'button';
              rb.addEventListener('click', function (ev) {
                ev.stopPropagation();
                st.errorReasons[q.id] = er.id;
                Array.from(rRow.children).forEach(function (c) { c.classList.remove('isOn'); });
                rb.classList.add('isOn');
                saveLocalCheckpoint(false);
                syncCloudProgress();
              });
              rRow.appendChild(rb);
            });
            rWrap.appendChild(rRow);
            qCard.appendChild(rWrap);
          }

          qCard.addEventListener('click', function () { focusQuestionEvidence(q); });
          qWrap.appendChild(qCard);
        });

        // Next Article OR Finish Week Action
        var nextBox = el('div', 'kmzSGCard kmzSGClearCard');
        if (artIdx === 0 && articles.length > 1) {
          nextBox.appendChild(el('h3', '', '🎉 第一篇檢討完成！準備進入第二篇'));
          nextBox.appendChild(el('p', 'kmzSGMuted', '接下來先背第二篇的單字＋四選一自測，準備好再看第二篇閱讀測驗。現在如果想休息一下，直接離開也沒關係，系統已經記住你的進度！'));
          var nextArtBtn = el('button', 'kmzSGPrimaryBtn', '➡️ 進入第二篇：背單字＋四選一（' + articles[1].title + '）→');
          nextArtBtn.type = 'button';
          nextArtBtn.addEventListener('click', function () {
            st.reviewDone = true;
            syncCloudProgress();
            goStep('a1-vocab');
          });
          nextBox.appendChild(nextArtBtn);
        } else {
          var a0Hits = (state.articles['0'] && state.articles['0'].correctCount) || 0;
          nextBox.appendChild(el('h3', '', isSingle ? ('🏆 ' + prefix + '完成！（答對 ' + hits + ' / ' + qs.length + ' 題）') : '🏆 本回兩篇閱讀測驗全部完成！'));
          nextBox.appendChild(el('p', 'kmzSGMuted', isSingle
            ? '照自己的步調往前走就好！別忘了把剛剛點星的不熟字拿去首頁「自訂單字區」反覆刷，也可以直接往下一篇前進。'
            : ('第一篇答對 ' + a0Hits + '/5 題 ＋ 第二篇答對 ' + hits + '/5 題（合計 ' + (a0Hits + hits) + ' / 10 題）。記得把點星的不熟字拿去「自訂單字區」反覆刷！')));
          var doneBtn = el('button', 'kmzSGPrimaryBtn', isSingle ? '💾 完成本篇並同步進度到雲端' : '💾 完成本回並同步進度到雲端');
          doneBtn.type = 'button';
          doneBtn.addEventListener('click', function () {
            st.reviewDone = true;
            if (state.articles['0']) state.articles['0'].reviewDone = true;
            saveLocalCheckpoint(true);
            doneBtn.disabled = true;
            doneBtn.textContent = '同步中...';
            syncCloudProgress({ clearDone: true }).then(function () {
              doneBtn.textContent = '✅ 已完成並同步！';
              paintStepper();
            });
          });
          nextBox.appendChild(doneBtn);

          if (isSingle && navCtx && navCtx.gradeInfo && !isTeacherPreview) {
            var listM = navCtx.gradeInfo.missions || [];
            var curPos = listM.findIndex(function (x) { return x.id === mission.id; });
            var nextM = curPos >= 0 ? listM[curPos + 1] : null;
            if (nextM && nextM.ready && isMissionOpen(nextM, (navCtx.releases || {})[nextM.id]).open) {
              var goNextBtn = el('button', 'kmzSGPrimaryBtn', '➡️ 繼續下一篇：' + nextM.title + ' →');
              goNextBtn.type = 'button';
              goNextBtn.addEventListener('click', function () {
                st.reviewDone = true;
                saveLocalCheckpoint(true);
                syncCloudProgress({ clearDone: true });
                onBack(rec, nextM.id);
              });
              nextBox.appendChild(goNextBtn);
            }
          }

          var curF = getSelectedSailFolder();
          var goCustom = el('button', 'kmzSGSubBtn', '⭐ 前往首頁「自訂單字區 → ' + curF + '」練星星單字（目前 ' + getCustomFolderCount(curF) + ' 字）→');
          goCustom.type = 'button';
          goCustom.addEventListener('click', function () {
            st.reviewDone = true;
            if (state.articles['0']) state.articles['0'].reviewDone = true;
            saveLocalCheckpoint(true);
            syncCloudProgress({ clearDone: true });
            jumpToCustomFolder(curF);
          });
          nextBox.appendChild(goCustom);
        }
        rightCol.appendChild(nextBox);

        split.append(passCard, rightCol);
        paintPassage();
      }

      function paintStep() {
        clearActiveTimer();
        paintStepper();
        stageWrap.replaceChildren();
        var m = (state.step || 'a0-vocab').match(/^a(\d+)-(vocab|read|review)$/);
        var artIdx = m ? Math.min(articles.length - 1, Number(m[1])) : 0;
        var kind = m ? m[2] : 'vocab';
        if (kind === 'vocab') renderDualVocabStep(artIdx);
        else if (kind === 'read') renderDualReadStep(artIdx);
        else renderDualReviewStep(artIdx);
      }

      saveLocalCheckpoint(false);
      paintStep();
    });
  }

  // === Mission Runner (支援按需懶載入單篇 JSON) ===
  function openMission(student, mission, initialRecord, isTeacherPreview, onBack, navCtx) {
    if (mission && mission.articleUrl && !(mission.articles && mission.articles.length)) {
      openSGWindow(mission.title, function (view) {
        var msg = el('p', 'kmzSGMuted', '正在載入本篇文章與單字卡（約 18 KB）...');
        view.body.appendChild(msg);
        loadMissionContent(mission).then(function (loaded) {
          if (navCtx && navCtx.gradeInfo) prefetchNextMission(navCtx.gradeInfo, loaded);
          openDualReadingMission(student, loaded, initialRecord, isTeacherPreview, onBack, navCtx);
        }).catch(function () {
          msg.textContent = '❌ 載入文章失敗，請檢查網路後重試。';
        });
      });
      return;
    }
    if (mission && mission.articles && mission.articles.length) {
      if (navCtx && navCtx.gradeInfo) prefetchNextMission(navCtx.gradeInfo, mission);
      openDualReadingMission(student, mission, initialRecord, isTeacherPreview, onBack, navCtx);
      return;
    }
    var rec = Object.assign({
      reviewDone: false, reviewMin: 0, reviewAccuracy: 0, unknownVocab: [],
      examDone: false, examScore: null, examSeconds: 0, correctCount: 0, totalCount: allQuestionsOf(mission).length,
      clearDone: false, clearAttempts: 0,
      wrongIds: [], errorReasons: {}, clickedVocab: [], takeaway: '', answers: {}
    }, initialRecord || {});

    var currentStage = isTeacherPreview ? 'review' : (rec.examDone ? 'debrief' : (rec.reviewDone ? 'exam' : 'review'));

    openSGWindow(mission.title, function (view) {
      var backBtn = el('button', 'kmzSGSubBtn', isTeacherPreview ? '回教師後台' : '回 15 回列表');
      backBtn.type = 'button';
      backBtn.addEventListener('click', function () {
        clearActiveTimer();
        onBack(rec);
      });
      view.bar.appendChild(backBtn);

      if (isTeacherPreview) {
        view.body.appendChild(el('div', 'kmzSGNotice', '👁️ 教師預覽模式：可自由切換「1. 單字背誦 / 2. 雙篇章實戰 / 3. 四維檢討」三關檢視題目與詳解，不會寫入學生紀錄。'));
      }

      var stepper = el('div', 'kmzSGStepper');
      var stageWrap = el('div', 'kmzSGStageWrap');
      view.body.append(stepper, stageWrap);

      function persist(patch) {
        Object.keys(patch).forEach(function (k) { rec[k] = patch[k]; });
        if (isTeacherPreview) return Promise.resolve({ ok: true, record: rec });
        return api.saveProgress(student, mission.id, patch).then(function (r) {
          if (r && r.record) rec = Object.assign(rec, r.record);
          return r;
        });
      }

      function paintStepper() {
        stepper.replaceChildren();
        var defs = [
          { id: 'review', label: '1. 📖 讀前單字背誦', status: rec.reviewDone ? '✅ 已通過驗收' : '20分鐘備戰', unlocked: true },
          { id: 'exam', label: '2. ✍️ 文意選填＋閱測', status: rec.examDone ? (rec.examScore + ' 分') : '14題雙篇章', unlocked: isTeacherPreview || rec.reviewDone },
          { id: 'debrief', label: '3. 🔍 原文互動檢討', status: rec.clearDone ? '✅ 已完成檢討' : (rec.examDone ? '點原文底線檢討' : '交卷後解鎖'), unlocked: isTeacherPreview || rec.examDone }
        ];
        defs.forEach(function (d) {
          var b = el('button', 'kmzSGStepBtn' + (currentStage === d.id ? ' isActive' : '') + (!d.unlocked ? ' isLocked' : ''));
          b.type = 'button';
          b.disabled = !d.unlocked;
          b.append(el('strong', '', d.label), el('span', '', d.status));
          b.addEventListener('click', function () {
            if (!d.unlocked) return;
            clearActiveTimer();
            currentStage = d.id;
            paintStage();
          });
          stepper.appendChild(b);
        });
      }

      function paintStage() {
        clearActiveTimer();
        paintStepper();
        stageWrap.replaceChildren();
        if (currentStage === 'review') renderReviewStage(stageWrap, mission, rec, isTeacherPreview, persist, function () {
          currentStage = 'exam';
          paintStage();
        });
        else if (currentStage === 'exam') renderExamStage(stageWrap, mission, rec, isTeacherPreview, persist, function () {
          currentStage = 'debrief';
          paintStage();
        });
        else renderDebriefStage(stageWrap, mission, rec, isTeacherPreview, persist, function () {
          paintStepper();
        });
      }

      paintStage();
    });
  }

  // --- STAGE 1: 讀前單字背誦與 6 題驗收 ---
  function renderReviewStage(container, mission, rec, isTeacherPreview, persist, onNext) {
    var rev = mission.review;
    var vocab = rev.vocab || [];
    var unknownMap = {};
    (rec.unknownVocab || []).forEach(function (w) { unknownMap[w] = true; });
    var initialCustomMap = getStarredInCustomMap(getSelectedSailFolder());
    vocab.forEach(function (v) {
      if (initialCustomMap[v.w.toLowerCase()]) unknownMap[v.w] = true;
    });
    var knownMap = {};
    var prepElapsed = (rec.reviewMin || 0) * 60;
    var timerRunning = true;

    var timerBar = el('div', 'kmzSGTimerBar');
    var timerText = el('strong', '', '⏱️ 背誦計時：' + formatSec(prepElapsed) + '（建議 ' + rev.durationMin + ' 分鐘）');
    var pauseBtn = el('button', 'kmzSGMiniBtn', '暫停計時');
    pauseBtn.type = 'button';
    pauseBtn.addEventListener('click', function () {
      timerRunning = !timerRunning;
      pauseBtn.textContent = timerRunning ? '暫停計時' : '繼續計時';
    });
    timerBar.append(timerText, pauseBtn);
    container.appendChild(timerBar);

    activeTimer = setInterval(function () {
      if (!timerRunning) return;
      prepElapsed += 1;
      timerText.textContent = '⏱️ 背誦計時：' + formatSec(prepElapsed) + '（建議 ' + rev.durationMin + ' 分鐘）';
    }, 1000);

    container.appendChild(el('div', 'kmzSGNotice', '📌 ' + rev.goal));

    // Sub-section 1A: Vocab Screening / Filtered List
    var vocabCard = el('div', 'kmzSGCard');
    var vHead = el('div', 'kmzSGCardHead');
    vHead.appendChild(el('h3', '', 'Step 1A｜本回兩篇文章必背單字（共 ' + vocab.length + ' 字｜全段考範圍打散）'));
    var modeSwitch = el('div', 'kmzSGSeg');
    var mode = 'scan';
    var partFilter = 'all';
    var btnScan = el('button', 'isOn', '⚡ 互動快篩卡');
    var btnAll = el('button', '', '📋 單字總覽');
    btnScan.type = btnAll.type = 'button';
    modeSwitch.append(btnScan, btnAll);
    vHead.appendChild(modeSwitch);
    vocabCard.appendChild(vHead);

    var vocabBody = el('div', '');
    var folderBar = buildSailFolderBar(function () {
      var curMap = getStarredInCustomMap(getSelectedSailFolder());
      vocab.forEach(function (v) {
        if (curMap[v.w.toLowerCase()]) unknownMap[v.w] = true;
      });
      paintVocab();
    });
    vocabCard.appendChild(folderBar);
    vocabCard.appendChild(vocabBody);
    var scanIdx = 0;
    var flipped = false;

    function partLabel(part) {
      return part === 'banked_cloze' ? '📝 文意選填必背' : '📖 閱讀測驗必背';
    }

    function paintVocab() {
      vocabBody.replaceChildren();
      var activeFolder = getSelectedSailFolder();
      if (folderBar && folderBar._refreshMeta) folderBar._refreshMeta();
      var unknownList = vocab.filter(function (v) { return unknownMap[v.w]; });
      var stats = el('p', 'kmzSGMuted',
        '已標記熟練 ' + Object.keys(knownMap).length + ' 字 · ⭐ 已標記不熟並存進「' + activeFolder + '」 ' + unknownList.length + ' 字（點星字會優先出在下方驗收考，也能回首頁「自訂單字區」用 5 種模式反覆練！）');
      vocabBody.appendChild(stats);

      if (mode === 'scan') {
        if (scanIdx >= vocab.length) {
          var doneBox = el('div', 'kmzSGSuccessBox');
          doneBox.appendChild(el('p', '', '🎉 全部 ' + vocab.length + ' 個單字快篩完成！待背不熟清單共 ' + unknownList.length + ' 字。'));
          var restart = el('button', 'kmzSGSubBtn', unknownList.length ? '檢視待背不熟的 ' + unknownList.length + ' 字' : '再瀏覽一次全部單字');
          restart.type = 'button';
          restart.addEventListener('click', function () {
            mode = 'all';
            partFilter = unknownList.length ? 'unknown' : 'all';
            btnScan.classList.remove('isOn');
            btnAll.classList.add('isOn');
            paintVocab();
          });
          doneBox.appendChild(restart);
          vocabBody.appendChild(doneBox);
        } else {
          var item = vocab[scanIdx];
          var fc = el('div', 'kmzSGFlashcard');
          var topMeta = el('div', 'kmzSGFlashTop');
          var badgeGroup = el('div', 'kmzSGTypeRow');
          badgeGroup.append(
            el('span', 'kmzSGPill', (scanIdx + 1) + ' / ' + vocab.length),
            el('span', 'kmzSGTypeTag', partLabel(item.part)),
            el('span', 'kmzSGPill', item.src)
          );
          var audioBtn = el('button', 'kmzSGMiniBtn', '🔊 發音');
          audioBtn.type = 'button';
          audioBtn.addEventListener('click', function () { speakText(item.w); });
          topMeta.append(badgeGroup, audioBtn);
          fc.appendChild(topMeta);

          fc.appendChild(el('div', 'kmzSGFlashWord', item.w));
          fc.appendChild(el('div', 'kmzSGFlashPos', item.pos));

          if (flipped) {
            fc.appendChild(el('div', 'kmzSGFlashZh', item.zh));
            fc.appendChild(el('div', 'kmzSGFlashEx', '例句：' + item.ex));
          } else {
            var revealBtn = el('button', 'kmzSGSubBtn', '👀 翻開中文與例句');
            revealBtn.type = 'button';
            revealBtn.addEventListener('click', function () { flipped = true; paintVocab(); });
            fc.appendChild(revealBtn);
          }

          var acts = el('div', 'kmzSGFlashActs');
          var yesBtn = el('button', 'kmzSGYesBtn', '✅ 我背會了，下一個');
          var noBtn = el('button', 'kmzSGNoBtn', '⭐ 不熟，存進自訂單字區');
          yesBtn.type = noBtn.type = 'button';
          yesBtn.addEventListener('click', function () {
            knownMap[item.w] = true; delete unknownMap[item.w];
            scanIdx += 1; flipped = false; paintVocab();
          });
          noBtn.addEventListener('click', function () {
            unknownMap[item.w] = true; delete knownMap[item.w];
            saveToCustomFolder(item, getSelectedSailFolder(), mission.title);
            scanIdx += 1; flipped = false; paintVocab();
          });
          acts.append(yesBtn, noBtn);
          fc.appendChild(acts);
          vocabBody.appendChild(fc);
        }
      } else {
        var fBar = el('div', 'kmzSGBankFilter');
        [
          { id: 'all', t: '全部 (' + vocab.length + ')' },
          { id: 'banked_cloze', t: '📝 文意選填字 (' + vocab.filter(function (v) { return v.part === 'banked_cloze'; }).length + ')' },
          { id: 'reading', t: '📖 閱讀測驗字 (' + vocab.filter(function (v) { return v.part === 'reading'; }).length + ')' },
          { id: 'unknown', t: '★ 待背不熟 (' + unknownList.length + ')' }
        ].forEach(function (f) {
          var fb = el('button', 'kmzSGMiniBtn' + (partFilter === f.id ? ' isDone' : ''), f.t);
          fb.type = 'button';
          fb.addEventListener('click', function () { partFilter = f.id; paintVocab(); });
          fBar.appendChild(fb);
        });
        vocabBody.appendChild(fBar);

        var shown = vocab.filter(function (v) {
          if (partFilter === 'all') return true;
          if (partFilter === 'unknown') return !!unknownMap[v.w];
          return v.part === partFilter;
        });
        if (!shown.length) {
          vocabBody.appendChild(el('p', 'kmzSGMuted', '這個分類目前沒有項目。'));
        }
        shown.forEach(function (v) {
          var row = el('div', 'kmzSGVocabRow' + (unknownMap[v.w] ? ' isMarked' : ''));
          var left = el('div', 'kmzSGVocabMain');
          var line1 = el('div', 'kmzSGVocabTitle');
          line1.append(
            el('strong', '', v.w),
            el('span', 'kmzSGPosTag', v.pos),
            el('span', 'kmzSGTypeTag', partLabel(v.part)),
            el('span', 'kmzSGPill', v.src)
          );
          left.append(line1, el('div', 'kmzSGVocabZh', v.zh), el('div', 'kmzSGVocabEx', v.ex));

          var right = el('div', 'kmzSGVocabBtns');
          var spk = el('button', 'kmzSGMiniBtn', '🔊');
          spk.type = 'button';
          spk.addEventListener('click', function () { speakText(v.w); });
          var isStarred = !!unknownMap[v.w];
          var mark = el('button', 'kmzSGMiniBtn' + (isStarred ? ' isWarn' : ''), isStarred ? '★ 已存自訂' : '☆ 存進自訂');
          mark.type = 'button';
          mark.addEventListener('click', function () {
            var folder = getSelectedSailFolder();
            if (unknownMap[v.w]) {
              delete unknownMap[v.w];
              removeFromCustomFolder(v.w, folder);
            } else {
              unknownMap[v.w] = true;
              delete knownMap[v.w];
              saveToCustomFolder(v, folder, mission.title);
            }
            paintVocab();
          });
          right.append(spk, mark);
          row.append(left, right);
          vocabBody.appendChild(row);
        });
      }
    }

    btnScan.addEventListener('click', function () {
      mode = 'scan'; btnScan.classList.add('isOn'); btnAll.classList.remove('isOn'); paintVocab();
    });
    btnAll.addEventListener('click', function () {
      mode = 'all'; btnAll.classList.add('isOn'); btnScan.classList.remove('isOn'); paintVocab();
    });
    paintVocab();
    container.appendChild(vocabCard);

    // Sub-section 1B: Strategy Radars
    if (rev.radars && rev.radars.length) {
      var radarCard = el('div', 'kmzSGCard');
      radarCard.appendChild(el('h3', '', 'Step 1B｜進考場前 2 分鐘「解題雷達」'));
      rev.radars.forEach(function (r) {
        var box = el('div', 'kmzSGRadar');
        box.appendChild(el('h4', '', r.title));
        box.appendChild(el('div', 'kmzSGRadarPattern', r.pattern));
        box.appendChild(el('p', 'kmzSGRadarTip', '💡 ' + r.tip));
        radarCard.appendChild(box);
      });
      container.appendChild(radarCard);
    }

    // Sub-section 1C: 6-Question Warmup Verification Gate
    var gateCard = el('div', 'kmzSGCard');
    gateCard.appendChild(el('h3', '', 'Step 1C｜背誦確認小驗收（6 題答對 ≥ 5 題即確認背完，解鎖文意選填＋閱讀測驗）'));
    var gateBody = el('div', '');
    gateCard.appendChild(gateBody);

    function startWarmup() {
      gateBody.replaceChildren();
      var unknownList = vocab.filter(function (v) { return unknownMap[v.w]; });
      var rest = shuffle(vocab.filter(function (v) { return !unknownMap[v.w]; }));
      var picked = shuffle(unknownList).concat(rest).slice(0, 6);
      var qs = picked.map(function (ans) {
        var dist = shuffle(vocab.filter(function (v) { return v.w !== ans.w && v.zh !== ans.zh; })).slice(0, 3);
        var opts = shuffle([ans].concat(dist));
        return { ans: ans, opts: opts, chosen: null };
      });

      var form = el('div', 'kmzSGWarmupList');
      qs.forEach(function (q, i) {
        var qBox = el('div', 'kmzSGWarmupQ');
        qBox.appendChild(el('div', 'kmzSGWarmupPrompt', (i + 1) + '. ' + q.ans.w + '  (' + q.ans.pos + ')'));
        var optRow = el('div', 'kmzSGOptGrid');
        q.opts.forEach(function (o, oi) {
          var b = el('button', 'kmzSGOptBtn', 'ABCD'[oi] + '. ' + o.zh);
          b.type = 'button';
          b.addEventListener('click', function () {
            q.chosen = o.w;
            Array.from(optRow.children).forEach(function (c) { c.classList.remove('isSelected'); });
            b.classList.add('isSelected');
          });
          optRow.appendChild(b);
        });
        qBox.appendChild(optRow);
        form.appendChild(qBox);
      });

      var msg = el('p', 'kmzSGError', '');
      var checkBtn = el('button', 'kmzSGPrimaryBtn', '送出背誦驗收');
      checkBtn.type = 'button';
      checkBtn.addEventListener('click', function () {
        var unanswered = qs.filter(function (q) { return !q.chosen; }).length;
        if (unanswered) { msg.textContent = '還有 ' + unanswered + ' 題還沒選喔！'; return; }
        var hits = qs.filter(function (q) { return q.chosen === q.ans.w; }).length;
        var acc = Math.round(hits / qs.length * 100);
        qs.forEach(function (q) {
          if (q.chosen !== q.ans.w) unknownMap[q.ans.w] = true;
        });
        if (hits < 5) {
          var wrongNames = qs.filter(function (q) { return q.chosen !== q.ans.w; }).map(function (q) {
            return q.ans.w + '（' + q.ans.zh + '）';
          });
          msg.textContent = '這次答對 ' + hits + ' / 6 題（' + acc + '%），請先記住這幾個字再測一次（需 ≥ 5 題）：' + wrongNames.join('、');
          return;
        }
        var mins = Math.max(1, Math.round(prepElapsed / 60));
        checkBtn.disabled = true;
        checkBtn.textContent = '正在儲存背誦紀錄...';
        persist({
          reviewDone: true,
          reviewMin: mins,
          reviewAccuracy: acc,
          unknownVocab: Object.keys(unknownMap)
        }).then(function () {
          gateBody.replaceChildren();
          var ok = el('div', 'kmzSGSuccessBox');
          ok.appendChild(el('p', '', '✅ 單字背誦驗收通過（' + hits + ' / 6 題，' + acc + '%）！已記錄「📖 單字背誦完成」。'));
          var goExam = el('button', 'kmzSGPrimaryBtn', '立即進入第 2 關：✍️ 文意選填 ＋ 閱讀測驗 →');
          goExam.type = 'button';
          goExam.addEventListener('click', onNext);
          ok.appendChild(goExam);
          gateBody.appendChild(ok);
        });
      });
      gateBody.append(form, msg, checkBtn);
    }

    if (rec.reviewDone) {
      var already = el('div', 'kmzSGSuccessBox');
      already.appendChild(el('p', '', '✅ 你已通過本回讀前單字驗收（正確率 ' + (rec.reviewAccuracy || 100) + '%）。可隨時回顧單字，或直接進入雙篇章實戰！'));
      var row = el('div', 'kmzSGActionRow');
      var reWarm = el('button', 'kmzSGSubBtn', '再做一次 6 題驗收');
      reWarm.type = 'button';
      reWarm.addEventListener('click', startWarmup);
      var go = el('button', 'kmzSGPrimaryBtn', '前往第 2 關：✍️ 文意選填 ＋ 閱讀測驗 →');
      go.type = 'button';
      go.addEventListener('click', onNext);
      row.append(reWarm, go);
      already.appendChild(row);
      gateBody.appendChild(already);
    } else {
      var startBtn = el('button', 'kmzSGPrimaryBtn', '⚡ 我背好了，開始 6 題驗收解鎖題目');
      startBtn.type = 'button';
      startBtn.addEventListener('click', startWarmup);
      gateBody.appendChild(startBtn);
    }
    container.appendChild(gateCard);
  }

  // --- STAGE 2: 考試（10 格文意選填 ＋ 4 題閱讀測驗）---
  function renderExamStage(container, mission, rec, isTeacherPreview, persist, onSubmitted) {
    var exam = mission.exam;
    var allQs = allQuestionsOf(mission);
    var userAnswers = Object.assign({}, rec.answers || {});
    var elapsed = 0;

    if (rec.examDone && !isTeacherPreview) {
      var doneBanner = el('div', 'kmzSGSuccessBox');
      doneBanner.appendChild(el('p', '', '✍️ 你已完成本回實戰：得分 ' + rec.examScore + ' / 100（答對 ' + rec.correctCount + ' / ' + rec.totalCount + ' 題，用時 ' + formatSec(rec.examSeconds) + '）。'));
      var goDebrief = el('button', 'kmzSGPrimaryBtn', '前往第 3 關：🔍 四維深度檢討 →');
      goDebrief.type = 'button';
      goDebrief.addEventListener('click', onSubmitted);
      doneBanner.appendChild(goDebrief);
      container.appendChild(doneBanner);
    }

    var timerBar = el('div', 'kmzSGTimerBar');
    var timerTxt = el('strong', '', '⏱️ 作答計時：00:00（建議 ' + (exam.recommendedMin || 15) + ' 分鐘，交卷將記錄用時）');
    var countTxt = el('span', 'kmzSGPill', '');
    timerBar.append(timerTxt, countTxt);
    container.appendChild(timerBar);

    activeTimer = setInterval(function () {
      elapsed += 1;
      timerTxt.textContent = '⏱️ 作答計時：' + formatSec(elapsed) + '（建議 ' + (exam.recommendedMin || 15) + ' 分鐘，交卷將記錄用時）';
    }, 1000);

    function updateProgress() {
      var done = allQs.filter(function (x) { return !!(userAnswers[x.q.id] && String(userAnswers[x.q.id]).trim()); }).length;
      countTxt.textContent = '已作答 ' + done + ' / ' + allQs.length + ' 題';
    }

    (exam.sections || []).forEach(function (sec) {
      var card = el('div', 'kmzSGCard');
      var head = el('div', 'kmzSGCardHead');
      head.appendChild(el('h3', '', sec.title));
      if (sec.topic) head.appendChild(el('span', 'kmzSGTypeTag', sec.topic));
      card.appendChild(head);
      card.appendChild(el('p', 'kmzSGMuted', sec.instruction));

      // Banked Cloze Word Bank with POS filter & used strikethrough
      var bankEl = null;
      var posFilter = 'ALL';
      function paintWordBank() {
        if (!bankEl || !sec.wordBank) return;
        bankEl.replaceChildren();
        var usedKeys = {};
        sec.questions.forEach(function (q) {
          if (userAnswers[q.id]) usedKeys[userAnswers[q.id]] = true;
        });
        var fBar = el('div', 'kmzSGBankFilter');
        fBar.appendChild(el('span', 'kmzSGMuted', '技巧工具（依詞性篩選）：'));
        ['ALL', 'n.', 'v.', 'adj.', 'adv.'].forEach(function (pf) {
          var hasAny = pf === 'ALL' || sec.wordBank.some(function (wb) { return wb.pos.indexOf(pf) !== -1; });
          if (!hasAny) return;
          var fb = el('button', 'kmzSGMiniBtn' + (posFilter === pf ? ' isDone' : ''), pf === 'ALL' ? '全部' : pf);
          fb.type = 'button';
          fb.addEventListener('click', function () { posFilter = pf; paintWordBank(); });
          fBar.appendChild(fb);
        });
        bankEl.appendChild(fBar);

        var grid = el('div', 'kmzSGBankGrid isFive');
        sec.wordBank.forEach(function (wb) {
          var dim = posFilter !== 'ALL' && wb.pos.indexOf(posFilter) === -1;
          var used = !!usedKeys[wb.key];
          var chip = el('div', 'kmzSGBankChip' + (used ? ' isUsed' : '') + (dim ? ' isDim' : ''));
          chip.append(el('strong', '', '(' + wb.key + ') ' + wb.word), el('small', '', wb.pos + (used ? ' ✓' : '')));
          grid.appendChild(chip);
        });
        bankEl.appendChild(grid);
      }

      if (sec.wordBank) {
        bankEl = el('div', 'kmzSGBankWrap');
        paintWordBank();
        card.appendChild(bankEl);
      }

      // Render passage (either string with __(n)__ blanks OR structured paragraphs from sentences[])
      if (sec.passage) {
        var pBox = el('div', 'kmzSGPassage');
        var parts = sec.passage.split(/(__\(\d+\)__)/g);
        parts.forEach(function (part) {
          var m = part.match(/^__\((\d+)\)__$/);
          if (m) pBox.appendChild(el('span', 'kmzSGBlankMark', ' (' + m[1] + ') '));
          else pBox.appendChild(document.createTextNode(part));
        });
        card.appendChild(pBox);
      } else if (sec.sentences && sec.sentences.length) {
        var rBox = el('div', 'kmzSGPassage kmzSGReadingParas');
        var byPara = {};
        var paraOrder = [];
        sec.sentences.forEach(function (s) {
          var pKey = s.p || 1;
          if (!byPara[pKey]) { byPara[pKey] = []; paraOrder.push(pKey); }
          byPara[pKey].push(s.text);
        });
        paraOrder.forEach(function (pKey) {
          rBox.appendChild(el('p', '', byPara[pKey].join(' ')));
        });
        card.appendChild(rBox);
      }

      // Render questions
      if (sec.type === 'banked_cloze') {
        var qGrid = el('div', 'kmzSGClozeQGrid');
        sec.questions.forEach(function (q) {
          var qBox = el('div', 'kmzSGQBox');
          qBox.appendChild(el('div', 'kmzSGQPrompt', q.prompt));
          var row = el('div', 'kmzSGBankMiniBtns');
          sec.wordBank.forEach(function (wb) {
            var b = el('button', 'kmzSGOptBtn kmzSGLetterBtn' + (userAnswers[q.id] === wb.key ? ' isSelected' : ''), wb.key);
            b.type = 'button';
            b.title = '(' + wb.key + ') ' + wb.word + ' ' + wb.pos;
            b.addEventListener('click', function () {
              userAnswers[q.id] = wb.key;
              Array.from(row.children).forEach(function (c) { c.classList.remove('isSelected'); });
              b.classList.add('isSelected');
              paintWordBank();
              updateProgress();
            });
            row.appendChild(b);
          });
          qBox.appendChild(row);
          qGrid.appendChild(qBox);
        });
        card.appendChild(qGrid);
      } else {
        (sec.questions || []).forEach(function (q) {
          var qBox = el('div', 'kmzSGQBox');
          qBox.appendChild(el('div', 'kmzSGQPrompt', q.prompt));
          var optWrap = el('div', 'kmzSGOptGrid isSingleCol');
          (q.options || []).forEach(function (opt) {
            var b = el('button', 'kmzSGOptBtn' + (userAnswers[q.id] === opt.key ? ' isSelected' : ''), '(' + opt.key + ') ' + opt.text);
            b.type = 'button';
            b.addEventListener('click', function () {
              userAnswers[q.id] = opt.key;
              Array.from(optWrap.children).forEach(function (c) { c.classList.remove('isSelected'); });
              b.classList.add('isSelected');
              updateProgress();
            });
            optWrap.appendChild(b);
          });
          qBox.appendChild(optWrap);
          card.appendChild(qBox);
        });
      }
      container.appendChild(card);
    });

    updateProgress();

    var submitBtn = el('button', 'kmzSGPrimaryBtn', '交卷批改 → 進入第 3 關：🔍 原文互動檢討');
    submitBtn.type = 'button';
    submitBtn.addEventListener('click', function () {
      var missing = allQs.filter(function (x) { return !(userAnswers[x.q.id] && String(userAnswers[x.q.id]).trim()); });
      if (missing.length && !window.confirm('還有 ' + missing.length + ' 題尚未作答，確定要直接交卷嗎？')) return;
      var correct = 0;
      var wrongIds = [];
      allQs.forEach(function (x) {
        if (isAnswerCorrect(x.section, x.q, userAnswers[x.q.id])) correct += 1;
        else wrongIds.push(x.q.id);
      });
      var score = Math.round(correct / allQs.length * 100);
      var patch = {
        examDone: true,
        examScore: score,
        examSeconds: Math.max(1, elapsed),
        correctCount: correct,
        totalCount: allQs.length,
        wrongIds: wrongIds,
        answers: userAnswers,
        clearDone: false,
        errorReasons: {}
      };
      submitBtn.disabled = true;
      submitBtn.textContent = '正在批改與同步成績...';
      persist(patch).then(function () {
        onSubmitted();
      });
    });
    container.appendChild(submitBtn);
  }

  // --- STAGE 3: 原文互動檢討（解答、前後文解析、詞性X光、證據句換句話說、單字查詢全部直接嵌在原文底線 → 彈跳視窗）---
  function renderDebriefStage(container, mission, rec, isTeacherPreview, persist, onUpdated) {
    var vocabList = (mission.review && mission.review.vocab) || [];
    var allQs = allQuestionsOf(mission);
    var qMap = {};
    allQs.forEach(function (x) { qMap[x.q.id] = x; });

    var wrongIds = (rec.wrongIds || []).filter(function (id) { return !!qMap[id]; });
    var revealed = {};
    var errorReasons = Object.assign({}, rec.errorReasons || {});
    var clickedVocab = uniqueStrings(rec.clickedVocab || []);
    var clickedSet = {};
    clickedVocab.forEach(function (w) { clickedSet[w.toLowerCase()] = true; });
    var wrongBookMap = getWrongBookMap();
    Object.keys(wrongBookMap).forEach(function (k) { clickedSet[k] = true; });
    var customStarMap = getStarredInCustomMap(getSelectedSailFolder());
    Object.keys(customStarMap).forEach(function (k) { clickedSet[k] = true; });

    var matcher = buildVocabMatcher(vocabList);
    var clozeSec = mission.exam.sections.filter(function (s) { return s.type === 'banked_cloze'; })[0];
    var readingSec = mission.exam.sections.filter(function (s) { return s.type === 'reading'; })[0];
    var activeArticle = 'cloze';

    // 1. Score Banner + Unreviewed Wrong-Question Quick-Jump Strip
    var summary = el('div', 'kmzSGBanner');
    summary.appendChild(el('div', 'kmzSGBannerTitle',
      '📊 實戰成績：' + (rec.examScore !== null ? rec.examScore : '—') + ' / 100 分（答對 ' + (rec.correctCount || 0) + ' / ' + allQs.length + ' 題・用時 ' + formatSec(rec.examSeconds) + '）'));
    summary.appendChild(el('div', 'kmzSGMuted',
      '💡 直接在下方「原文」裡檢討：點擊紅／綠底線空格或證據句，會直接彈出互動解析視窗；點任何不認識的英文單字，也能一鍵點星存入首頁「自訂單字區」！'));
    var debriefFolderBar = buildSailFolderBar(function () {
      paintFinishCard();
    });
    summary.appendChild(debriefFolderBar);
    container.appendChild(summary);

    var quickNav = el('div', 'kmzSGQuickNav');
    container.appendChild(quickNav);

    // 2. Main Interactive Passage Reader Card
    var readerCard = el('div', 'kmzSGCard');
    var rHead = el('div', 'kmzSGCardHead');
    rHead.appendChild(el('h3', '', '📖 原文互動檢討（點底線看前後文解析・點單字查中文）'));
    var rSeg = el('div', 'kmzSGSeg');
    var btnArt1 = el('button', 'isOn', '📝 文意選填原文');
    var btnArt2 = el('button', '', '📖 閱讀測驗原文');
    btnArt1.type = btnArt2.type = 'button';
    rSeg.append(btnArt1, btnArt2);
    rHead.appendChild(rSeg);
    readerCard.appendChild(rHead);

    var legend = el('div', 'kmzSGLegend');
    legend.append(
      el('span', 'kmzSGLegItem isHit', '🟢 綠底線＝答對（點開可複習解析）'),
      el('span', 'kmzSGLegItem isMiss', '🔴 紅底線＝答錯（點開互動檢討＋標錯因）'),
      el('span', 'kmzSGLegItem isWord', '🔵 虛線單字／任意單字＝點開查中文＋收錯題本')
    );
    readerCard.appendChild(legend);

    var articleBox = el('div', 'kmzSGPassage kmzSGInteractivePassage');
    readerCard.appendChild(articleBox);
    container.appendChild(readerCard);

    // 3. Bottom Completion & Optional Vocab Flash Card (No pointless reading/cloze redo!)
    var finishWrap = el('div', '');
    container.appendChild(finishWrap);

    function nextUnreviewedId(currentId) {
      var pending = wrongIds.filter(function (id) { return id !== currentId && !errorReasons[id]; });
      return pending[0] || null;
    }

    function openQuestionById(qid) {
      var entry = qMap[qid];
      if (!entry) return;
      if (entry.section.type === 'banked_cloze') {
        activeArticle = 'cloze';
        btnArt1.classList.add('isOn');
        btnArt2.classList.remove('isOn');
        paintArticleReader();
        openClozeBlankPopup(entry.section, entry.q);
      } else {
        activeArticle = 'reading';
        btnArt2.classList.add('isOn');
        btnArt1.classList.remove('isOn');
        paintArticleReader();
        openReadingQuestionPopup(entry.section, entry.q);
      }
    }

    // === POPUP C: Universal Dictionary Popup for ANY clicked word ===
    function openWordPopup(vObj, triggerEl) {
      openSGPopup('📘 單字解釋｜' + vObj.w, function (body) {
        var top = el('div', 'kmzSGVocabTitle');
        top.append(
          el('strong', '', vObj.w),
          vObj.pos ? el('span', 'kmzSGPosTag', vObj.pos) : el('span', '', ''),
          el('span', 'kmzSGPill', vObj.src || '全站字庫')
        );
        body.appendChild(top);
        body.appendChild(el('div', 'kmzSGPopupZh', vObj.zh));
        if (vObj.ex) body.appendChild(el('div', 'kmzSGContextBox', '例句：' + vObj.ex));

        var acts = el('div', 'kmzSGActionRow');
        var spk = el('button', 'kmzSGSubBtn', '🔊 聽發音');
        spk.type = 'button';
        spk.addEventListener('click', function () { speakText(vObj.w); });

        var folder = getSelectedSailFolder();
        var alreadySaved = isWordStarredInCustom(vObj.w, folder);
        var saveBtn = el('button', alreadySaved ? 'kmzSGMiniBtn isWarn' : 'kmzSGPrimaryBtn',
          alreadySaved ? ('★ 已存進「' + folder + '」（再點可移除）') : ('⭐ 存進自訂單字區「' + folder + '」'));
        saveBtn.type = 'button';
        saveBtn.addEventListener('click', function () {
          var curFolder = getSelectedSailFolder();
          if (isWordStarredInCustom(vObj.w, curFolder)) {
            removeFromCustomFolder(vObj.w, curFolder);
            delete clickedSet[vObj.w.toLowerCase()];
            saveBtn.className = 'kmzSGPrimaryBtn';
            saveBtn.textContent = '⭐ 存進自訂單字區「' + curFolder + '」';
            if (triggerEl) triggerEl.classList.remove('isSaved');
          } else {
            clickedSet[vObj.w.toLowerCase()] = true;
            clickedVocab = uniqueStrings(clickedVocab.concat([vObj.w]));
            saveToCustomFolder(vObj, curFolder, mission.title);
            saveBtn.className = 'kmzSGMiniBtn isWarn';
            saveBtn.textContent = '★ 已存進「' + curFolder + '」（再點可移除）';
            if (triggerEl) triggerEl.classList.add('isSaved');
            persist({ clickedVocab: clickedVocab });
          }
          if (debriefFolderBar && debriefFolderBar._refreshMeta) debriefFolderBar._refreshMeta();
          paintFinishCard();
        });
        acts.append(spk, saveBtn);
        body.appendChild(acts);
      });
    }

    // === POPUP A: Banked Cloze Blank Interactive Popup ===
    function openClozeBlankPopup(sec, q) {
      var wasWrong = wrongIds.indexOf(q.id) !== -1;
      var bankByKey = {};
      (sec.wordBank || []).forEach(function (wb) { bankByKey[wb.key] = wb; });
      var ansWb = bankByKey[q.answer] || { key: q.answer, word: q.answer, pos: '' };
      var userKey = rec.answers && rec.answers[q.id];
      var userWb = userKey && bankByKey[userKey];

      openSGPopup('📝 文意選填 第 (' + q.blank + ') 格｜' + (wasWrong ? '❌ 答錯檢討' : '✅ 答對複習'), function (body, closePop) {
        // Context Box with surrounding sentences
        var ctx = extractClozeContext(sec.passage, q.blank);
        var ctxBox = el('div', 'kmzSGContextBox');
        ctxBox.appendChild(el('div', 'kmzSGContextLabel', '📄 原文前後文'));
        var ctxP = el('p', 'kmzSGContextText');
        if (ctx.prev) ctxP.appendChild(document.createTextNode(ctx.prev + ' '));
        var currParts = ctx.curr.split(new RegExp('(__\\(' + q.blank + '\\)__)', 'g'));
        currParts.forEach(function (part) {
          if (part === '__(' + q.blank + ')__') {
            ctxP.appendChild(el('span', 'kmzSGBlankMark',
              (wasWrong && !revealed[q.id] && !errorReasons[q.id])
                ? (' (' + q.blank + ') ______ ')
                : (' (' + q.blank + ') ' + ansWb.word + ' ')));
          } else {
            ctxP.appendChild(document.createTextNode(part));
          }
        });
        if (ctx.next) ctxP.appendChild(document.createTextNode(' ' + ctx.next));
        ctxBox.appendChild(ctxP);
        body.appendChild(ctxBox);

        if (wasWrong) {
          body.appendChild(el('div', 'kmzSGTrapBadge',
            '你原本選了：' + (userWb ? ('(' + userWb.key + ') ' + userWb.word + ' ' + userWb.pos) : (userKey || '未作答'))));
        }

        var detailBox = el('div', 'kmzSGDetailBox');
        var shouldShowNow = !wasWrong || !!revealed[q.id] || !!errorReasons[q.id];
        detailBox.style.display = shouldShowNow ? 'flex' : 'none';

        // Interactive X-Ray + Second Try for wrong items
        if (wasWrong) {
          var xrayBox = el('div', 'kmzSGXrayBox');
          xrayBox.appendChild(el('div', 'kmzSGXrayTitle', '🦴 詞性骨架 X 光（先抓結構再重想一次）'));
          xrayBox.appendChild(el('div', 'kmzSGXrayFormula', q.xray || q.clue));
          xrayBox.appendChild(el('p', 'kmzSGMuted', q.hint));
          var retryMsg = el('p', 'kmzSGMuted', '');
          if (!shouldShowNow) {
            var optRow = el('div', 'kmzSGBankMiniBtns');
            (sec.wordBank || []).forEach(function (wb) {
              var ob = el('button', 'kmzSGMiniBtn', '(' + wb.key + ') ' + wb.word + ' ' + wb.pos);
              ob.type = 'button';
              ob.addEventListener('click', function () {
                var ok = wb.key === q.answer;
                retryMsg.textContent = ok
                  ? '✅ 看完詞性 X 光馬上選對了！請看下方解析並點 1 個錯因標籤。'
                  : '❌ 還差一點！請直接對照下方詳解並標記錯因。';
                revealed[q.id] = true;
                detailBox.style.display = 'flex';
              });
              optRow.appendChild(ob);
            });
            var skip = el('button', 'kmzSGLinkBtn', '直接展開解答與詳解 ↓');
            skip.type = 'button';
            skip.addEventListener('click', function () {
              revealed[q.id] = true;
              detailBox.style.display = 'flex';
            });
            xrayBox.append(optRow, retryMsg, skip);
          }
          body.appendChild(xrayBox);
        }

        // Answer + Vocab Add + 3-line explanation
        var ansRow = el('div', 'kmzSGCardHead');
        ansRow.appendChild(el('div', 'kmzSGAnsLine', '✅ 正確答案：(' + ansWb.key + ') ' + ansWb.word + ' ' + ansWb.pos));
        var vMatch = matcher.lookupAny(ansWb.word);
        if (vMatch) {
          var vBtns = el('div', 'kmzSGVocabBtns');
          var spk = el('button', 'kmzSGMiniBtn', '🔊');
          spk.type = 'button';
          spk.addEventListener('click', function () { speakText(vMatch.w); });
          var curF = getSelectedSailFolder();
          var saved = isWordStarredInCustom(vMatch.w, curF);
          var addB = el('button', 'kmzSGMiniBtn' + (saved ? ' isDone' : ' isWarn'), saved ? '★ 已存自訂單字區' : '⭐ 存進自訂單字區');
          addB.type = 'button';
          addB.addEventListener('click', function () {
            var f = getSelectedSailFolder();
            if (isWordStarredInCustom(vMatch.w, f)) {
              removeFromCustomFolder(vMatch.w, f);
              delete clickedSet[vMatch.w.toLowerCase()];
              addB.className = 'kmzSGMiniBtn isWarn';
              addB.textContent = '⭐ 存進自訂單字區';
            } else {
              clickedSet[vMatch.w.toLowerCase()] = true;
              clickedVocab = uniqueStrings(clickedVocab.concat([vMatch.w]));
              saveToCustomFolder(vMatch, f, mission.title);
              addB.className = 'kmzSGMiniBtn isDone';
              addB.textContent = '★ 已存自訂單字區';
              persist({ clickedVocab: clickedVocab });
            }
            if (debriefFolderBar && debriefFolderBar._refreshMeta) debriefFolderBar._refreshMeta();
            paintFinishCard();
          });
          vBtns.append(spk, addB);
          ansRow.appendChild(vBtns);
        }
        detailBox.appendChild(ansRow);
        if (vMatch) detailBox.appendChild(el('div', 'kmzSGMuted', '中文意思：' + vMatch.zh));
        detailBox.appendChild(el('div', 'kmzSGExplainLine', '🎯 關鍵線索：' + q.clue));
        detailBox.appendChild(el('div', 'kmzSGExplainLine', '🧠 解題秒殺步：' + q.step));
        detailBox.appendChild(el('div', 'kmzSGExplainLine isTrap', '⚠️ 避坑提醒：' + q.trap));

        // Mandatory Error Reason Tag inside popup for wrong questions
        if (wasWrong) {
          var reasonWrap = el('div', 'kmzSGReasonWrap');
          reasonWrap.appendChild(el('div', 'kmzSGReasonTitle', '🏷️ 必點 1 秒錯因標籤（點完即完成本題檢討）'));
          var rBtns = el('div', 'kmzSGReasonRow');
          var nextBtnWrap = el('div', 'kmzSGActionRow');

          function paintNextAction() {
            nextBtnWrap.replaceChildren();
            if (!errorReasons[q.id]) return;
            var nextId = nextUnreviewedId(q.id);
            if (nextId) {
              var nb = el('button', 'kmzSGPrimaryBtn', '下一題待檢討錯題 →');
              nb.type = 'button';
              nb.addEventListener('click', function () { openQuestionById(nextId); });
              nextBtnWrap.appendChild(nb);
            } else {
              var doneB = el('button', 'kmzSGPrimaryBtn', '🎉 全部錯題皆已檢討完成（關閉視窗）');
              doneB.type = 'button';
              doneB.addEventListener('click', closePop);
              nextBtnWrap.appendChild(doneB);
            }
          }

          (DATA.errorReasons || []).forEach(function (er) {
            var rb = el('button', 'kmzSGReasonBtn' + (errorReasons[q.id] === er.id ? ' isOn' : ''), er.icon + ' ' + er.label);
            rb.type = 'button';
            rb.addEventListener('click', function () {
              errorReasons[q.id] = er.id;
              Array.from(rBtns.children).forEach(function (c) { c.classList.remove('isOn'); });
              rb.classList.add('isOn');
              persist({ errorReasons: errorReasons });
              paintQuickNav();
              paintArticleReader();
              paintFinishCard();
              paintNextAction();
            });
            rBtns.appendChild(rb);
          });
          paintNextAction();
          reasonWrap.append(rBtns, nextBtnWrap);
          detailBox.appendChild(reasonWrap);
        }

        body.appendChild(detailBox);
      });
    }

    // === POPUP B: Reading Evidence Sentence Interactive Popup ===
    function openReadingQuestionPopup(sec, q) {
      var wasWrong = wrongIds.indexOf(q.id) !== -1;
      var sents = sec.sentences || [];
      var evIdx = -1;
      sents.forEach(function (s, i) { if (s.id === q.evidenceSentenceId) evIdx = i; });
      var ansOpt = (q.options || []).filter(function (o) { return o.key === q.answer; })[0];
      var userKey = rec.answers && rec.answers[q.id];
      var userOpt = (q.options || []).filter(function (o) { return o.key === userKey; })[0];

      openSGPopup('📖 閱讀測驗解析｜' + (wasWrong ? '❌ 答錯檢討' : '✅ 答對複習'), function (body, closePop) {
        body.appendChild(el('div', 'kmzSGQPrompt', q.prompt));

        // Evidence sentence + surrounding context box
        if (evIdx !== -1) {
          var ctxBox = el('div', 'kmzSGContextBox');
          ctxBox.appendChild(el('div', 'kmzSGContextLabel', '📄 原文證據句（螢光黃）與前後文'));
          var p = el('p', 'kmzSGContextText');
          if (evIdx > 0) p.appendChild(document.createTextNode(sents[evIdx - 1].text + ' '));
          p.appendChild(el('span', 'kmzSGEvInlineMark', sents[evIdx].text));
          if (evIdx + 1 < sents.length) p.appendChild(document.createTextNode(' ' + sents[evIdx + 1].text));
          ctxBox.appendChild(p);
          body.appendChild(ctxBox);
        }

        // Paraphrase comparison
        body.appendChild(el('div', 'kmzSGAnsLine', '✅ 正確答案：' + (ansOpt ? ('(' + ansOpt.key + ') ' + ansOpt.text) : q.answer)));
        if (q.paraphrase) {
          var paraBox = el('div', 'kmzSGParaBox');
          paraBox.appendChild(el('div', 'kmzSGParaCol', '📄 原文寫法：' + q.paraphrase.original));
          paraBox.appendChild(el('div', 'kmzSGParaArrow', '⟷ 換句話說'));
          paraBox.appendChild(el('div', 'kmzSGParaCol isOpt', '✨ 正確選項：' + q.paraphrase.option));
          body.appendChild(paraBox);
        }

        if (wasWrong && userOpt) {
          body.appendChild(el('div', 'kmzSGTrapBadge',
            '🚫 你誤選了 (' + userOpt.key + ') ' + userOpt.text + (userOpt.trapType ? ('　｜誘答類型：' + userOpt.trapType) : '')));
        }

        body.appendChild(el('div', 'kmzSGExplainLine', '🎯 關鍵線索：' + q.clue));
        body.appendChild(el('div', 'kmzSGExplainLine', '🧠 解題秒殺步：' + q.step));
        body.appendChild(el('div', 'kmzSGExplainLine isTrap', '⚠️ 避坑提醒：' + q.trap));

        // Mandatory Error Reason Tag inside popup for wrong reading questions
        if (wasWrong) {
          var reasonWrap = el('div', 'kmzSGReasonWrap');
          reasonWrap.appendChild(el('div', 'kmzSGReasonTitle', '🏷️ 必點 1 秒錯因標籤（點完即完成本題檢討）'));
          var rBtns = el('div', 'kmzSGReasonRow');
          var nextBtnWrap = el('div', 'kmzSGActionRow');

          function paintNextAction() {
            nextBtnWrap.replaceChildren();
            if (!errorReasons[q.id]) return;
            var nextId = nextUnreviewedId(q.id);
            if (nextId) {
              var nb = el('button', 'kmzSGPrimaryBtn', '下一題待檢討錯題 →');
              nb.type = 'button';
              nb.addEventListener('click', function () { openQuestionById(nextId); });
              nextBtnWrap.appendChild(nb);
            } else {
              var doneB = el('button', 'kmzSGPrimaryBtn', '🎉 全部錯題皆已檢討完成（關閉視窗）');
              doneB.type = 'button';
              doneB.addEventListener('click', closePop);
              nextBtnWrap.appendChild(doneB);
            }
          }

          (DATA.errorReasons || []).forEach(function (er) {
            var rb = el('button', 'kmzSGReasonBtn' + (errorReasons[q.id] === er.id ? ' isOn' : ''), er.icon + ' ' + er.label);
            rb.type = 'button';
            rb.addEventListener('click', function () {
              errorReasons[q.id] = er.id;
              Array.from(rBtns.children).forEach(function (c) { c.classList.remove('isOn'); });
              rb.classList.add('isOn');
              persist({ errorReasons: errorReasons });
              paintQuickNav();
              paintArticleReader();
              paintFinishCard();
              paintNextAction();
            });
            rBtns.appendChild(rb);
          });
          paintNextAction();
          reasonWrap.append(rBtns, nextBtnWrap);
          body.appendChild(reasonWrap);
        }
      });
    }

    // Paint Quick-Jump Strip for Wrong Questions
    function paintQuickNav() {
      quickNav.replaceChildren();
      if (!wrongIds.length) {
        quickNav.appendChild(el('div', 'kmzSGSuccessBox', '🎉 雙篇章 14 題全對滿分！您可以點擊原文任何底線複習解析，或點擊不熟的單字加入錯題本。'));
        return;
      }
      var doneCnt = wrongIds.filter(function (id) { return !!errorReasons[id]; }).length;
      quickNav.appendChild(el('div', 'kmzSGQuickTitle',
        '📌 本回錯題快捷跳轉（已檢討 ' + doneCnt + ' / ' + wrongIds.length + ' 題｜點一下直接開原文彈跳解析）：'));
      var row = el('div', 'kmzSGTypeRow');
      wrongIds.forEach(function (qid) {
        var entry = qMap[qid];
        var isTagged = !!errorReasons[qid];
        var label = entry.section.type === 'banked_cloze'
          ? ('文意選填 (' + entry.q.blank + ')')
          : ('閱讀 ' + entry.q.prompt.slice(0, 8));
        var chip = el('button', 'kmzSGJumpChip' + (isTagged ? ' isDone' : ' isPending'),
          (isTagged ? '✓ ' : '❌ ') + label);
        chip.type = 'button';
        chip.addEventListener('click', function () { openQuestionById(qid); });
        row.appendChild(chip);
      });
      quickNav.appendChild(row);
    }

    // Paint Main Interactive Passage (Cloze OR Reading)
    function paintArticleReader() {
      articleBox.replaceChildren();
      if (activeArticle === 'cloze' && clozeSec) {
        if (clozeSec.topic) articleBox.appendChild(el('div', 'kmzSGTopicLine', '📝 ' + clozeSec.topic));
        var qByBlank = {};
        var bankByKey = {};
        (clozeSec.wordBank || []).forEach(function (wb) { bankByKey[wb.key] = wb.word; });
        (clozeSec.questions || []).forEach(function (q) { qByBlank[String(q.blank)] = q; });

        var pWrap = document.createElement('div');
        var parts = clozeSec.passage.split(/(__\(\d+\)__)/g);
        parts.forEach(function (part) {
          var m = part.match(/^__\((\d+)\)__$/);
          if (m && qByBlank[m[1]]) {
            var qObj = qByBlank[m[1]];
            var ansWord = bankByKey[qObj.answer] || qObj.answer;
            var wasWrong = wrongIds.indexOf(qObj.id) !== -1;
            var isTagged = !!errorReasons[qObj.id];
            var cls = 'kmzSGFillWord' + (wasWrong ? (isTagged ? ' isReviewed' : ' isMiss') : ' isHit');
            var label = '(' + m[1] + ') ' + ansWord + (wasWrong ? (isTagged ? ' ✓' : ' ?') : '');
            var badge = el('button', cls, label);
            badge.type = 'button';
            badge.title = '點開「第 (' + m[1] + ') 格」前後文互動解析視窗';
            (function (qRef) {
              badge.addEventListener('click', function () { openClozeBlankPopup(clozeSec, qRef); });
            })(qObj);
            pWrap.appendChild(badge);
          } else {
            appendClickableText(pWrap, part, matcher, clickedSet, openWordPopup);
          }
        });
        articleBox.appendChild(pWrap);
      } else if (readingSec && readingSec.sentences) {
        if (readingSec.topic) articleBox.appendChild(el('div', 'kmzSGTopicLine', '📖 ' + readingSec.topic));
        // Map evidenceSentenceId -> array of questions
        var qsBySent = {};
        (readingSec.questions || []).forEach(function (q) {
          if (!q.evidenceSentenceId) return;
          qsBySent[q.evidenceSentenceId] = (qsBySent[q.evidenceSentenceId] || []).concat([q]);
        });

        var byPara = {};
        var order = [];
        readingSec.sentences.forEach(function (s) {
          var pk = s.p || 1;
          if (!byPara[pk]) { byPara[pk] = []; order.push(pk); }
          byPara[pk].push(s);
        });

        order.forEach(function (pk) {
          var p = document.createElement('p');
          p.style.margin = '0 0 14px';
          byPara[pk].forEach(function (s, idx) {
            if (idx > 0) p.appendChild(document.createTextNode(' '));
            var linkedQs = qsBySent[s.id] || [];
            if (linkedQs.length) {
              var hasWrong = linkedQs.some(function (q) { return wrongIds.indexOf(q.id) !== -1; });
              var allWrongTagged = linkedQs.every(function (q) { return wrongIds.indexOf(q.id) === -1 || !!errorReasons[q.id]; });
              var span = el('span', 'kmzSGEvUnderline' + (hasWrong ? (allWrongTagged ? ' isReviewed' : ' isMiss') : ' isHit'));
              appendClickableText(span, s.text, matcher, clickedSet, openWordPopup);
              p.appendChild(span);
              // Inline clickable question badge(s) right at the end of the evidence sentence
              linkedQs.forEach(function (q) {
                var qWrong = wrongIds.indexOf(q.id) !== -1;
                var qTagged = !!errorReasons[q.id];
                var qNum = (q.prompt.match(/^\d+/) || [''])[0];
                var qBadge = el('button', 'kmzSGInlineQBadge' + (qWrong ? (qTagged ? ' isReviewed' : ' isMiss') : ' isHit'),
                  'Q' + qNum + (qWrong ? (qTagged ? ' ✓已檢討' : ' ❌點看解析') : ' ✅解析'));
                qBadge.type = 'button';
                qBadge.title = '點開第 ' + qNum + ' 題閱讀測驗換句話說與誘答解析';
                (function (qRef) {
                  qBadge.addEventListener('click', function (ev) {
                    ev.stopPropagation();
                    openReadingQuestionPopup(readingSec, qRef);
                  });
                })(q);
                p.appendChild(qBadge);
              });
            } else {
              appendClickableText(p, s.text, matcher, clickedSet, openWordPopup);
            }
          });
          articleBox.appendChild(p);
        });
      }
    }

    function computePersonalWords() {
      var wrongTags = wrongIds.map(function (id) { return qMap[id].q.vocabTag; }).filter(Boolean);
      var combined = uniqueStrings((rec.unknownVocab || []).concat(wrongTags).concat(clickedVocab));
      return combined.map(function (w) { return matcher.lookupAny(w); }).filter(Boolean);
    }

    // Bottom Completion Box (NO pointless reading/cloze redo!)
    function paintFinishCard() {
      finishWrap.replaceChildren();
      var taggedCount = wrongIds.filter(function (id) { return !!errorReasons[id]; }).length;
      var allTagged = taggedCount === wrongIds.length;
      var personalWords = computePersonalWords();

      var card = el('div', 'kmzSGCard kmzSGClearCard');
      card.appendChild(el('h3', '', '✅ 檢討收尾｜本回不熟單字統整與帶走筆記'));
      card.appendChild(el('p', 'kmzSGMuted',
        '原文錯題解析進度：' + taggedCount + ' / ' + wrongIds.length + ' 題　｜　本回不熟單字（讀前不熟＋錯題字＋原文點查）：' + personalWords.length + ' 字'));

      if (personalWords.length) {
        var pills = el('div', 'kmzSGTypeRow');
        personalWords.forEach(function (v) {
          var b = el('button', 'kmzSGMiniBtn', '📘 ' + v.w + ' (' + v.zh.split(/[；，]/)[0] + ')');
          b.type = 'button';
          b.addEventListener('click', function () { openWordPopup(v, null); });
          pills.appendChild(b);
        });
        card.appendChild(pills);

        // Optional quick vocab flash ONLY (no reading/cloze redo!)
        var optVocabBtn = el('button', 'kmzSGSubBtn', '⚡ 選用：20 秒快刷這 ' + Math.min(6, personalWords.length) + ' 個不熟單字（只練單字）');
        optVocabBtn.type = 'button';
        optVocabBtn.addEventListener('click', function () {
          openQuickVocabPopup(personalWords.slice(0, 6), vocabList);
        });
        card.appendChild(optVocabBtn);
      }

      // 10-second takeaway note
      var noteTitle = el('div', 'kmzSGReasonTitle', '📝 這回我帶走最重要的一句提醒：');
      var selectedNote = rec.takeaway || (DATA.takeawayPresets && DATA.takeawayPresets[0]) || '';
      var presetsWrap = el('div', 'kmzSGReasonRow');
      var customInp = el('input', 'kmzSGInput');
      customInp.type = 'text';
      customInp.placeholder = '或自己寫一句 15 字以內的提醒...';
      customInp.value = selectedNote;

      (DATA.takeawayPresets || []).forEach(function (preset) {
        var pb = el('button', 'kmzSGReasonBtn' + (selectedNote === preset ? ' isOn' : ''), '💡 ' + preset);
        pb.type = 'button';
        pb.addEventListener('click', function () {
          selectedNote = preset;
          customInp.value = preset;
          Array.from(presetsWrap.children).forEach(function (c) { c.classList.remove('isOn'); });
          pb.classList.add('isOn');
        });
        presetsWrap.appendChild(pb);
      });
      customInp.addEventListener('input', function () { selectedNote = customInp.value.trim(); });

      var finishBtn = el('button', allTagged ? 'kmzSGPrimaryBtn' : 'kmzSGDisabledBtn',
        !allTagged
          ? ('請先點擊原文中所有紅底線錯題並標記錯因（剩 ' + (wrongIds.length - taggedCount) + ' 題）')
          : (rec.clearDone ? '💾 更新帶走筆記並同步自訂單字區' : '🎉 完成本回檢討（點亮 🔍 ✅ 並同步自訂單字區）'));
      finishBtn.type = 'button';
      finishBtn.disabled = !allTagged;
      finishBtn.addEventListener('click', function () {
        var f = getSelectedSailFolder();
        personalWords.forEach(function (v) { saveToCustomFolder(v, f, mission.title); });
        if (debriefFolderBar && debriefFolderBar._refreshMeta) debriefFolderBar._refreshMeta();
        finishBtn.disabled = true;
        finishBtn.textContent = '正在同步檢討紀錄...';
        persist({
          clearDone: true,
          clearAttempts: (rec.clearAttempts || 0) + 1,
          errorReasons: errorReasons,
          clickedVocab: clickedVocab,
          takeaway: selectedNote
        }).then(function () {
          onUpdated();
          paintFinishCard();
          card.insertBefore(el('div', 'kmzSGSuccessBox',
            '🏆 本回「📖 讀前單字 → ✍️ 文意選填＋閱測 → 🔍 原文互動檢討」全部完成！不熟單字皆已自動存進首頁「自訂單字區 → ' + f + '」，隨時可用 5 種模式反覆刷！'), card.firstChild);
        });
      });

      var curFolderName = getSelectedSailFolder();
      var curFolderCnt = getCustomFolderCount(curFolderName);
      var goCustomBtn = el('button', 'kmzSGSubBtn',
        '⭐ 前往首頁「自訂單字區 → ' + curFolderName + '」練星星單字（目前 ' + curFolderCnt + ' 字・拼字／5秒選／發音／單字卡）→');
      goCustomBtn.type = 'button';
      goCustomBtn.addEventListener('click', function () {
        jumpToCustomFolder(curFolderName);
      });

      card.append(noteTitle, presetsWrap, customInp, finishBtn, goCustomBtn);
      finishWrap.appendChild(card);
    }

    function openQuickVocabPopup(targetWords, poolWords) {
      openSGPopup('⚡ 不熟單字快刷（共 ' + targetWords.length + ' 字）', function (body, closePop) {
        var idx = 0;
        var hits = 0;
        function paintQ() {
          body.replaceChildren();
          if (idx >= targetWords.length) {
            body.appendChild(el('div', 'kmzSGSuccessBox', '🎉 單字快刷完成！答對 ' + hits + ' / ' + targetWords.length + ' 字。'));
            var ok = el('button', 'kmzSGPrimaryBtn', '回到檢討頁');
            ok.type = 'button';
            ok.addEventListener('click', closePop);
            body.appendChild(ok);
            return;
          }
          var ans = targetWords[idx];
          var dist = shuffle(poolWords.filter(function (v) { return v.w !== ans.w && v.zh !== ans.zh; })).slice(0, 3);
          var opts = shuffle([ans].concat(dist));
          body.appendChild(el('p', 'kmzSGMuted', '進度 ' + (idx + 1) + ' / ' + targetWords.length));
          body.appendChild(el('div', 'kmzSGFlashWord', ans.w));
          body.appendChild(el('div', 'kmzSGFlashPos', ans.pos || ''));
          var msg = el('p', 'kmzSGMuted', '');
          var grid = el('div', 'kmzSGOptGrid');
          opts.forEach(function (o, oi) {
            var b = el('button', 'kmzSGOptBtn', 'ABCD'[oi] + '. ' + o.zh);
            b.type = 'button';
            b.addEventListener('click', function () {
              Array.from(grid.children).forEach(function (c) { c.disabled = true; });
              if (o.w === ans.w) { hits += 1; msg.textContent = '✅ 答對！'; }
              else msg.textContent = '❌ 正解：' + ans.zh;
              var nxt = el('button', 'kmzSGPrimaryBtn', idx + 1 === targetWords.length ? '看結果' : '下一字 →');
              nxt.type = 'button';
              nxt.addEventListener('click', function () { idx += 1; paintQ(); });
              body.appendChild(nxt);
            });
            grid.appendChild(b);
          });
          body.append(grid, msg);
        }
        paintQ();
      });
    }

    btnArt1.addEventListener('click', function () {
      activeArticle = 'cloze'; btnArt1.classList.add('isOn'); btnArt2.classList.remove('isOn'); paintArticleReader();
    });
    btnArt2.addEventListener('click', function () {
      activeArticle = 'reading'; btnArt2.classList.add('isOn'); btnArt1.classList.remove('isOn'); paintArticleReader();
    });

    paintQuickNav();
    paintArticleReader();
    paintFinishCard();
  }

  // === Teacher Admin Dashboard ===
  function loadSavedTeacherPin() {
    try { return String(localStorage.getItem(DEVICE_TEACHER_KEY) || '').trim(); } catch (e) { return ''; }
  }

  function saveTeacherPin(pin) {
    try {
      if (pin) localStorage.setItem(DEVICE_TEACHER_KEY, String(pin).trim());
      else localStorage.removeItem(DEVICE_TEACHER_KEY);
    } catch (e) {}
  }

  function finishTeacherLogin(pin, res) {
    saveTeacherPin(pin);
    setTeacherPreview(true);
    rememberAdminData('g1', res);
    renderAdminDashboard(pin, 'g1', 'matrix', res);
    prefetchAdminGrades(pin, 'g1');
  }

  function paintTeacherLogin(view, message) {
    view.body.replaceChildren();
    var card = el('div', 'kmzSGCard');
    card.appendChild(el('h3', '', '🔐 教師身分驗證'));
    card.appendChild(el('p', 'kmzSGMuted', '請輸入教師密碼以進入後台管理進度與任務開放。同一台裝置會記得這組密碼，下次打開就不用再輸入。若要清除，請在後台按「登出後台」。'));
    var form = el('form', 'kmzSGLoginForm');
    var inp = el('input', 'kmzSGInput');
    inp.type = 'password';
    inp.placeholder = '請輸入教師密碼';
    inp.autocomplete = 'current-password';
    inp.name = 'teacher-pin';
    var err = el('p', 'kmzSGError', message || '');
    var btn = el('button', 'kmzSGPrimaryBtn', '進入教師後台');
    btn.type = 'submit';
    form.append(inp, err, btn);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      err.textContent = '';
      btn.disabled = true;
      btn.textContent = '驗證並載入後台...';
      var pin = inp.value.trim();
      api.adminFetch(pin, 'g1').then(function (res) {
        btn.disabled = false;
        btn.textContent = '進入教師後台';
        if (!res || !res.ok) {
          err.textContent = (res && res.error) || '密碼錯誤。';
          return;
        }
        finishTeacherLogin(pin, res);
      }).catch(function () {
        btn.disabled = false;
        btn.textContent = '進入教師後台';
        err.textContent = '連線失敗，請確認試算表網址是否正確。';
      });
    });
    card.appendChild(form);
    view.body.appendChild(card);
    inp.focus();
  }

  function openTeacherAdmin() {
    if (!DATA) return;
    var savedPin = loadSavedTeacherPin();
    openSGWindow('教師後台｜進度監控與開放控制', function (view) {
      if (!savedPin) {
        paintTeacherLogin(view);
        return;
      }
      view.body.appendChild(el('p', 'kmzSGMuted', '正在用這台裝置記住的教師密碼進入後台...'));
      api.adminFetch(savedPin, 'g1').then(function (res) {
        if (res && res.ok) {
          finishTeacherLogin(savedPin, res);
          return;
        }
        saveTeacherPin('');
        paintTeacherLogin(view, (res && res.error) || '教師密碼已變更，請重新輸入。');
      }).catch(function () {
        paintTeacherLogin(view, '連線失敗，請確認試算表網址是否正確。');
      });
    });
  }

  var ADMIN_STATE = { pin: '', grade: 'g1', tab: 'matrix', cache: {}, cacheAt: {}, inflight: {} };

  function rememberAdminData(grade, res, fresh) {
    if (res && res.ok) {
      ADMIN_STATE.cache[grade] = res;
      if (fresh || !ADMIN_STATE.cacheAt[grade]) ADMIN_STATE.cacheAt[grade] = Date.now();
    }
  }

  function fetchAdminGrade(pin, grade) {
    if (ADMIN_STATE.inflight[grade]) return ADMIN_STATE.inflight[grade];
    ADMIN_STATE.inflight[grade] = api.adminFetch(pin, grade).then(function (res) {
      rememberAdminData(grade, res, true);
      return res;
    }).then(function (res) {
      delete ADMIN_STATE.inflight[grade];
      return res;
    }, function (err) {
      delete ADMIN_STATE.inflight[grade];
      throw err;
    });
    return ADMIN_STATE.inflight[grade];
  }

  function prefetchAdminGrades(pin, exceptGrade) {
    var queue = ['g1', 'g2', 'g3'].filter(function (g) {
      return g !== exceptGrade && !ADMIN_STATE.cache[g];
    });
    function next() {
      var g = queue.shift();
      if (!g) return;
      fetchAdminGrade(pin, g).catch(function () {}).then(next);
    }
    window.setTimeout(next, 900);
  }

  function setAdminBusy(text) {
    var win = document.getElementById('kmz-sg-window');
    if (!win) return;
    var note = win.querySelector('.kmzSGAdminBusy');
    if (!text) {
      if (note) note.remove();
      return;
    }
    if (!note) {
      note = el('p', 'kmzSGMuted kmzSGAdminBusy', text);
      var body = win.querySelector('.kmzSGBody');
      if (body) body.insertBefore(note, body.firstChild);
    } else {
      note.textContent = text;
    }
  }

  function renderAdminDashboard(pin, grade, activeTab, stateData) {
    var gradeInfo = DATA.grades[grade];
    ADMIN_STATE.pin = pin;
    ADMIN_STATE.grade = grade;
    ADMIN_STATE.tab = activeTab;
    if (stateData && stateData.ok) rememberAdminData(grade, stateData);

    function paint(view) {
      view.win.setAttribute('data-admin', '1');
      if (view.heading) view.heading.textContent = '英文啟航計劃・教師後台｜' + (gradeInfo.icon || '') + ' ' + gradeInfo.label;
      Array.prototype.slice.call(view.bar.querySelectorAll('.kmzSGSubBtn')).forEach(function (btn) { btn.remove(); });
      view.body.replaceChildren();

      var g1Btn = el('button', 'kmzSGSubBtn' + (grade === 'g1' ? ' isOn' : ''), '⛵ 高一起航');
      var g2Btn = el('button', 'kmzSGSubBtn' + (grade === 'g2' ? ' isOn' : ''), '🌊 高二破浪');
      var g3Btn = el('button', 'kmzSGSubBtn' + (grade === 'g3' ? ' isOn' : ''), '🏝️ 高三登岸');
      var refBtn = el('button', 'kmzSGSubBtn', '🔄 重新同步');
      var outBtn = el('button', 'kmzSGSubBtn', '登出後台');
      g1Btn.type = g2Btn.type = g3Btn.type = refBtn.type = outBtn.type = 'button';

      function reload(nextGrade, nextTab, force) {
        var tab = nextTab || activeTab;
        var cached = ADMIN_STATE.cache[nextGrade];
        if (cached && !force) {
          var age = Date.now() - (ADMIN_STATE.cacheAt[nextGrade] || 0);
          renderAdminDashboard(pin, nextGrade, tab, cached);
          if (age < 45000) return;
          fetchAdminGrade(pin, nextGrade).then(function (res) {
            if (!res || !res.ok) return;
            if (ADMIN_STATE.grade === nextGrade && ADMIN_STATE.tab !== 'release') {
              renderAdminDashboard(pin, nextGrade, ADMIN_STATE.tab, res);
            }
          }).catch(function () {});
          return;
        }
        setAdminBusy(force ? '正在重新同步試算表...' : '正在載入這個年級的資料...');
        fetchAdminGrade(pin, nextGrade).then(function (res) {
          setAdminBusy('');
          if (res && res.ok) renderAdminDashboard(pin, nextGrade, tab, res);
          else setAdminBusy((res && res.error) || '同步失敗，請再試一次。');
        }).catch(function () {
          setAdminBusy('連線失敗，請稍後再試。');
        });
      }
      g1Btn.addEventListener('click', function () { reload('g1', activeTab, false); });
      g2Btn.addEventListener('click', function () { reload('g2', activeTab, false); });
      g3Btn.addEventListener('click', function () { reload('g3', activeTab, false); });
      refBtn.addEventListener('click', function () { reload(grade, activeTab, true); });
      outBtn.addEventListener('click', function () {
        setTeacherPreview(false);
        saveTeacherPin('');
        ADMIN_STATE.pin = '';
        ADMIN_STATE.cache = {};
        ADMIN_STATE.cacheAt = {};
        closeSGWindow();
      });
      var previewBtn = el('button', 'kmzSGSubBtn', '👀 學生頁面');
      previewBtn.type = 'button';
      previewBtn.addEventListener('click', function () {
        if (grade !== 'g1' && grade !== 'g2') {
          setAdminBusy('請先選高一或高二，再進入學生頁面。');
          return;
        }
        setTeacherPreview(true);
        openG1CleanFolders('push', grade);
      });
      view.bar.append(g1Btn, g2Btn, g3Btn, previewBtn, refBtn, outBtn);

      var tabs = el('div', 'kmzSGAdminTabs');
      var hasListenTab = (grade === 'g1' || grade === 'g2');
      var tabDefs = [
        { id: 'matrix', label: hasListenTab ? '📖 閱讀進度總表' : '📊 全組進度總表' }
      ];
      if (hasListenTab) {
        tabDefs.push({ id: 'listening', label: '🎧 聽力進度總表' });
      }
      tabDefs.push(
        { id: 'roster', label: '👤 名單與密碼' },
        { id: 'analytics', label: '🔥 錯題・不熟字・講評' },
        { id: 'release', label: '🔓 任務開放控制' },
        { id: 'sheets', label: '☁️ Google 試算表連線' }
      );
      tabDefs.forEach(function (t) {
        var b = el('button', 'kmzSGTabBtn' + (activeTab === t.id ? ' isOn' : ''), t.label);
        b.type = 'button';
        b.addEventListener('click', function () {
          renderAdminDashboard(pin, grade, t.id, ADMIN_STATE.cache[grade] || stateData);
        });
        tabs.appendChild(b);
      });
      view.body.appendChild(tabs);

      var content = el('div', '');
      view.body.appendChild(content);

      var effectiveTab = (activeTab === 'listening' && !hasListenTab) ? 'matrix' : activeTab;
      if (effectiveTab === 'matrix') {
        if (grade === 'g1' || grade === 'g2') renderAdminCleanMatrix(content, grade, stateData);
        else renderAdminMatrix(content, grade, stateData);
      }
      else if (effectiveTab === 'listening' && hasListenTab) renderAdminListeningMatrix(content, grade, stateData);
      else if (effectiveTab === 'roster') renderAdminRoster(content, pin, grade, stateData, function () { reload(grade, 'roster', true); });
      else if (effectiveTab === 'analytics') renderAdminAnalytics(content, grade, stateData);
      else if (effectiveTab === 'release') renderAdminRelease(content, pin, grade, stateData, function () { reload(grade, 'release', true); });
      else renderAdminSheets(content, pin, function () { reload(grade, 'sheets', true); });
    }

    var existing = document.getElementById('kmz-sg-window');
    if (existing && existing.getAttribute('data-admin') === '1') {
      paint({
        win: existing,
        bar: existing.querySelector('.kmzSGBar'),
        body: existing.querySelector('.kmzSGBody'),
        heading: existing.querySelector('.kmzSGBar h2')
      });
      return;
    }

    openSGWindow('英文啟航計劃・教師後台｜' + (gradeInfo.icon || '') + ' ' + gradeInfo.label, paint);
  }

  function renderAdminRoster(container, pin, grade, stateData, onChanged) {
    var roster = sailRosterForGrade(grade, stateData.roster || []);
    var card = el('div', 'kmzSGCard');
    card.appendChild(el('h3', '', '名單與密碼'));
    var realRoster = grade === 'g1' || grade === 'g2';
    var gradeLabel = grade === 'g2' ? '高二破浪' : (grade === 'g1' ? '高一起航' : '此航道');
    card.appendChild(el('p', 'kmzSGMuted', realRoster
      ? gradeLabel + '已使用真實班級座號與姓名。點下方按鈕可同步新增或更新名單到試算表（會保留現有學生的密碼，只讓新加入的學生自己設定密碼）。若學生忘記密碼，可在下方個別重設。'
      : '學生若忘記密碼，可在這裡重設。重設後，該生下次登入要重新設定密碼。'));
    var msg = el('p', 'kmzSGMuted', '');
    var syncBtn = el('button', 'kmzSGPrimaryBtn', realRoster ? ('同步' + gradeLabel + '名單到試算表（保留現有密碼）') : '同步目前名單');
    syncBtn.type = 'button';
    syncBtn.addEventListener('click', function () {
      var payload = sailSyncRosterPayload(grade);
      if (!payload.length) {
        msg.textContent = '目前沒有可同步的名單。';
        return;
      }
      var ok = window.confirm(realRoster
        ? ('要把' + gradeLabel + '最新 ' + payload.length + ' 位學生名單同步到試算表嗎？（現有學生密碼會完整保留，新加入學生首次登入時會自行設定密碼）')
        : '要同步目前名單嗎？');
      if (!ok) return;
      syncBtn.disabled = true;
      msg.textContent = '同步中...';
      api.adminSyncRoster(pin, grade, payload, false).then(function (res) {
        syncBtn.disabled = false;
        if (!res || !res.ok) {
          msg.textContent = (res && res.error) || '同步失敗。若剛更新過程式，請先重新部署 Google Apps Script。';
          return;
        }
        msg.textContent = '名單已同步。';
        if (typeof onChanged === 'function') onChanged();
      }).catch(function () {
        syncBtn.disabled = false;
        msg.textContent = '連線失敗，請稍後再試。';
      });
    });
    card.append(syncBtn, msg);
    container.appendChild(card);

    var tableWrap = el('div', 'kmzSGTableWrap');
    var table = el('table', 'kmzSGMatrix');
    var thead = document.createElement('thead');
    var hr = document.createElement('tr');
    ['學生', '密碼狀態', '操作'].forEach(function (h) { hr.appendChild(el('th', '', h)); });
    thead.appendChild(hr);
    table.appendChild(thead);
    var tbody = document.createElement('tbody');
    roster.forEach(function (stu) {
      var tr = document.createElement('tr');
      tr.appendChild(el('th', 'isSticky', sailStudentLabel(stu)));
      tr.appendChild(el('td', '', stu.needsPin ? '尚未設定，第一次登入時自己設定' : '已設定'));
      var td = document.createElement('td');
      var resetBtn = el('button', 'kmzSGMiniBtn isWarn', '重設密碼');
      resetBtn.type = 'button';
      resetBtn.addEventListener('click', function () {
        if (!window.confirm('要重設「' + sailStudentLabel(stu) + '」的密碼，讓他下次登入時重新設定嗎？')) return;
        resetBtn.disabled = true;
        api.adminResetStudentPin(pin, grade, stu.id).then(function (res) {
          resetBtn.disabled = false;
          if (!res || !res.ok) {
            msg.textContent = (res && res.error) || '重設失敗。若剛更新過程式，請先重新部署 Google Apps Script。';
            return;
          }
          msg.textContent = sailStudentLabel(stu) + ' 的密碼已重設。';
          if (typeof onChanged === 'function') onChanged();
        }).catch(function () {
          resetBtn.disabled = false;
          msg.textContent = '連線失敗，請稍後再試。';
        });
      });
      td.appendChild(resetBtn);
      tr.appendChild(td);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    container.appendChild(tableWrap);
  }

  function renderAdminListeningMatrix(container, grade, stateData) {
    var g = grade === 'g2' ? 'g2' : 'g1';
    var prefix = g === 'g2' ? 'G2-L' : 'G1-L';
    var gLabel = g === 'g2' ? '高二破浪' : '高一起航';
    var roster = sailRosterForGrade(g, stateData.roster || []);
    var records = stateData.records || [];
    var recMap = {};
    records.forEach(function (r) {
      if (!r || !r.missionId || String(r.missionId).indexOf(prefix) !== 0) return;
      var key = r.studentId + '::' + r.missionId;
      var prev = recMap[key];
      if (!prev || String(r.updatedAt || '') >= String(prev.updatedAt || '')) {
        recMap[key] = r;
      }
    });

    container.appendChild(el('p', 'kmzSGMuted', '顯示' + gLabel + '學生在各回「115-1第三次段考範圍聽力」的通過題數（點任一格可查看 5 個部分詳細進度與不熟單字）。'));
    var detailBox = el('div', '');
    var host = el('div', '');
    host.appendChild(el('p', 'kmzSGMuted', '正在載入聽力單元清單…'));
    container.append(detailBox, host);

    function parseListeningStats(r) {
      var v2 = (r && r.errorReasons && r.errorReasons.listeningV2) || {};
      var vReviewed = !!(v2.vReviewed || (r && r.reviewDone && !(v2.s1Done || v2.s2Done || v2.s3Done || v2.s4Done)));
      var vSpoken = Number(v2.vSpoken) || 0;
      var s1Hit = Number(v2.s1Hit) || 0, s1Done = Number(v2.s1Done) || 0;
      var s2Hit = Number(v2.s2Hit) || 0, s2Done = Number(v2.s2Done) || 0;
      var s3Hit = Number(v2.s3Hit) || 0, s3Done = Number(v2.s3Done) || 0;
      var s4Hit = Number(v2.s4Hit) || 0, s4Done = Number(v2.s4Done) || 0;
      var totalHit = s1Hit + s2Hit + s3Hit + s4Hit;
      var totalDone = s1Done + s2Done + s3Done + s4Done;
      var partsPassed = (vSpoken >= 50 ? 1 : 0)
        + (s1Hit >= 20 ? 1 : 0)
        + (s2Hit >= 20 ? 1 : 0)
        + (s3Hit >= 20 ? 1 : 0)
        + (s4Hit >= 20 ? 1 : 0);
      return {
        vReviewed: vReviewed, vSpoken: vSpoken,
        s1Hit: s1Hit, s1Done: s1Done,
        s2Hit: s2Hit, s2Done: s2Done,
        s3Hit: s3Hit, s3Done: s3Done,
        s4Hit: s4Hit, s4Done: s4Done,
        totalHit: totalHit, totalDone: totalDone,
        partsPassed: partsPassed,
        started: vSpoken > 0 || totalDone > 0 || totalHit > 0
      };
    }

    function makeAdminEnergyCells(filled, total, done) {
      var cells = el('span', 'kmzLUnitSegCells');
      for (var i = 0; i < total; i++) {
        var lit = i < filled;
        cells.appendChild(el('span', 'kmzLUnitSegCell' + (lit ? (done ? ' isLitDone' : ' isLit') : ''), ''));
      }
      return cells;
    }

    function paintDetail(stu, unit, rec) {
      detailBox.replaceChildren();
      var st = parseListeningStats(rec);
      var card = el('div', 'kmzSGCard kmzSGDetailCard');
      var closeBtn = el('button', 'kmzSGMiniBtn', '關閉詳細');
      closeBtn.type = 'button';
      closeBtn.addEventListener('click', function () { detailBox.replaceChildren(); });
      card.appendChild(closeBtn);
      card.appendChild(el('h3', '', sailStudentLabel(stu) + '｜' + unit.label));

      var rows = [
        { name: '第 1 部分｜50 字詞預習', val: '例句通過 ' + st.vSpoken + ' / 50 句', filled: Math.min(10, Math.round((st.vSpoken / 50) * 10)), total: 10, done: st.vSpoken >= 50 },
        { name: '第 2 部分｜拖曳挖空', val: '通過 ' + st.s1Hit + ' / 20 題（已做 ' + st.s1Done + ' 題）', filled: Math.min(20, st.s1Hit), total: 20, done: st.s1Hit >= 20 },
        { name: '第 3 部分｜聽句判意', val: '通過 ' + st.s2Hit + ' / 20 題（已做 ' + st.s2Done + ' 題）', filled: Math.min(20, st.s2Hit), total: 20, done: st.s2Hit >= 20 },
        { name: '第 4 部分｜聽句找回答', val: '通過 ' + st.s3Hit + ' / 20 題（已做 ' + st.s3Done + ' 題）', filled: Math.min(20, st.s3Hit), total: 20, done: st.s3Hit >= 20 },
        { name: '第 5 部分｜整句聽寫', val: '通過 ' + st.s4Hit + ' / 20 題（已做 ' + st.s4Done + ' 題）', filled: Math.min(20, st.s4Hit), total: 20, done: st.s4Hit >= 20 }
      ];
      rows.forEach(function (rw) {
        var line = el('div', 'kmzLEnergyRow');
        line.style.margin = '6px 0';
        line.append(
          el('strong', '', rw.name + '：'),
          makeAdminEnergyCells(rw.filled, rw.total, rw.done),
          el('span', 'kmzLEnergyNum' + (rw.done ? ' isDone' : ''), rw.val)
        );
        card.appendChild(line);
      });
      var unknowns = (rec && Array.isArray(rec.unknownVocab) ? rec.unknownVocab : []).filter(Boolean);
      if (unknowns.length) {
        card.appendChild(el('p', '', '⭐ 標記不熟／易錯字詞：' + unknowns.join('、')));
      }
      if (rec && rec.updatedAt) {
        card.appendChild(el('p', 'kmzSGMuted', '最後更新：' + String(rec.updatedAt).replace('T', ' ').slice(0, 19)));
      }
      detailBox.appendChild(card);
    }

    var idxLoader = (window.__KMZ_G1_LISTENING && window.__KMZ_G1_LISTENING.loadIndex)
      ? window.__KMZ_G1_LISTENING.loadIndex(g)
      : fetch(scriptBaseUrl() + 'sail-listening/' + g + '-listening-index.json?v=' + DATA_VER).then(function (r) { return r.json(); });

    idxLoader.then(function (idx) {
      host.replaceChildren();
      var units = (idx && idx.units) || [];
      var startedSessions = 0;
      var allPassedSessions = 0;
      roster.forEach(function (stu) {
        units.forEach(function (u) {
          var st = parseListeningStats(recMap[stu.id + '::' + u.id]);
          if (st.started) startedSessions++;
          if (st.partsPassed >= 5 || (st.s1Hit >= 5 && st.s2Hit >= 5 && st.s3Hit >= 5 && st.s4Hit >= 5)) allPassedSessions++;
        });
      });

      var kpis = el('div', 'kmzSGKpiGrid');
      [
        { label: '已開放聽力回數', val: units.length + ' 回' },
        { label: '已開始練習人次', val: startedSessions + ' 人次' },
        { label: '四關達標人次', val: allPassedSessions + ' 人次' },
        { label: '全組人數', val: roster.length + ' 人' }
      ].forEach(function (k) {
        var box = el('div', 'kmzSGKpi');
        box.append(el('span', '', k.label), el('strong', '', k.val));
        kpis.appendChild(box);
      });
      host.appendChild(kpis);

      var tableWrap = el('div', 'kmzSGTableWrap');
      var table = el('table', 'kmzSGMatrix');
      var thead = document.createElement('thead');
      var hr = document.createElement('tr');
      hr.appendChild(el('th', 'isSticky', '學生（共 ' + roster.length + ' 人）'));
      units.forEach(function (u, ui) {
        hr.appendChild(el('th', '', '聽力第 ' + (ui + 1 < 10 ? '0' : '') + (ui + 1) + ' 回'));
      });
      thead.appendChild(hr);
      table.appendChild(thead);

      var tbody = document.createElement('tbody');
      roster.forEach(function (stu) {
        var tr = document.createElement('tr');
        tr.appendChild(el('th', 'isSticky', sailStudentLabel(stu)));
        units.forEach(function (u) {
          var td = document.createElement('td');
          var r = recMap[stu.id + '::' + u.id];
          var st = parseListeningStats(r);
          if (!st.started) {
            td.appendChild(el('span', 'kmzSGMuted', '⬜ 未開始'));
          } else {
            var allDone = st.s1Hit >= 5 && st.s2Hit >= 5 && st.s3Hit >= 5 && st.s4Hit >= 5;
            var btn = el('button', 'kmzSGCellBtn' + (allDone ? ' isAllDone' : ''));
            btn.type = 'button';
            btn.style.display = 'grid';
            btn.style.gap = '4px';
            btn.style.justifyItems = 'start';
            var summary = (allDone ? '✅ ' : '🎧 ') + '通過 ' + st.totalHit + '/80 題（' + st.partsPassed + '/5 關）';
            btn.appendChild(el('span', '', summary));
            btn.appendChild(makeAdminEnergyCells(st.partsPassed, 5, allDone));
            btn.addEventListener('click', function () {
              paintDetail(stu, u, r);
            });
            td.appendChild(btn);
          }
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      tableWrap.appendChild(table);
      host.appendChild(tableWrap);
    }).catch(function () {
      host.replaceChildren();
      host.appendChild(el('p', 'kmzSGMuted', '聽力清單載入失敗，請重新整理。'));
    });
  }

  function renderAdminCleanMatrix(container, grade, stateData) {
    var gradeInfo = DATA.grades[grade] || {};
    var roster = sailRosterForGrade(grade, stateData.roster || []);
    var records = stateData.records || [];
    var recMap = {};
    function recRank(r) {
      return (r && r.clearDone ? 4 : 0) + (r && r.examDone ? 2 : 0) + (r && r.reviewDone ? 1 : 0);
    }
    records.forEach(function (r) {
      var key = r.studentId + '::' + r.missionId;
      var prev = recMap[key];
      if (!prev || recRank(r) > recRank(prev) || (recRank(r) === recRank(prev) && String(r.updatedAt || '') >= String(prev.updatedAt || ''))) {
        recMap[key] = r;
      }
    });

    container.appendChild(el('p', 'kmzSGMuted', '這裡顯示目前「' + (gradeInfo.label || '') + '」學生登入後的完成狀況。點一位學生的一篇，可看單字分數、閱讀分數、檢討、錯題和自評。'));

    var needHelpOnly = false;
    var filterRow = el('div', 'kmzSGActionRow');
    var filterBtn = el('button', 'kmzSGMiniBtn', '只看需要老師解釋');
    filterBtn.type = 'button';
    filterRow.appendChild(filterBtn);
    container.appendChild(filterRow);
    var detailBox = el('div', '');
    container.appendChild(detailBox);

    function sailAnswerOf(answers, index) {
      if (!answers) return '';
      return answers[index] || answers[String(index)] || '';
    }

    function sailOptionText(question, letter) {
      var opts = (question && question.options) || [];
      for (var i = 0; i < opts.length; i++) {
        if (String(opts[i]).indexOf('(' + letter + ')') === 0) return opts[i];
      }
      return letter || '未作答';
    }

    function sailCheckLabel(item) {
      if (!sailSelfCheckItemDone(item)) return '尚未自評';
      if (item.needExplain === true) return '🙋 還不太懂，需要老師解釋';
      if (item.know === true && item.needExplain === false) return '✓ 自己了解了，不需老師解釋';
      return (item.know ? '知道自己錯在哪裡' : '還不知道自己錯在哪裡') + '；' + (item.needExplain ? '需要老師再解釋' : '自己看懂了');
    }

    function paintStudentArticleDetail(stu, folder, rec) {
      detailBox.replaceChildren();
      var card = el('div', 'kmzSGCard kmzSGDetailCard');
      var backBtn = el('button', 'kmzSGMiniBtn', '回全組進度總表');
      backBtn.type = 'button';
      backBtn.addEventListener('click', function () { detailBox.replaceChildren(); });
      card.appendChild(backBtn);
      card.appendChild(el('h3', '', sailStudentLabel(stu) + '｜第' + folder.num + '篇 ' + (folder.title || folder.label || '')));

      var vocabScore = rec && rec.reviewDone ? ((Number(rec.reviewAccuracy) || 0) + ' 分') : '尚未完成';
      var readScore = rec && rec.examDone ? ((rec.examScore != null ? rec.examScore : 0) + ' 分（答對 ' + (rec.correctCount || 0) + '/' + (rec.totalCount || 0) + '）') : '尚未交卷';
      var reviewText = rec && rec.clearDone ? '已完成' : '未完成';
      card.appendChild(el('p', '', '單字：' + vocabScore));
      card.appendChild(el('p', '', '閱讀：' + readScore));
      card.appendChild(el('p', '', '檢討：' + reviewText));

      var selfCheck = sailSelfCheckOf(rec);
      var wrongWords = rec && Array.isArray(rec.unknownVocab) ? rec.unknownVocab : [];
      var needLines = [];
      var answers = (rec && rec.answers) || {};
      var questions = folder.questions || [];
      var wrongCount = 0;
      questions.forEach(function (q, i) {
        var picked = sailAnswerOf(answers, i);
        if (!picked || picked === q.answer) return;
        wrongCount += 1;
        var item = sailReadingCheckItem(selfCheck, i);
        if (item && (item.know === false || item.needExplain === true)) {
          needLines.push('第 ' + (i + 1) + ' 題');
        }
      });
      if (selfCheck && selfCheck.vocab && (selfCheck.vocab.know === false || selfCheck.vocab.needExplain === true)) {
        needLines.push('沒過的單字');
      }
      if (!rec || (!rec.reviewDone && !rec.examDone)) {
        card.appendChild(el('p', 'kmzSGMuted', '這一篇還沒有作答紀錄。'));
      } else if (!selfCheck) {
        card.appendChild(el('p', 'kmzSGNotice', rec.clearDone ? '這篇已完成檢討，但還沒有自評。' : '學生還沒完成自評。'));
      } else if (needLines.length) {
        card.appendChild(el('p', 'kmzSGNotice', '需要老師再看：' + needLines.join('、') + '。'));
      } else {
        card.appendChild(el('p', 'kmzSGNotice', '學生表示已看懂，不需要額外解釋。'));
      }

      card.appendChild(el('h3', '', '閱讀錯題'));
      if (!rec || !rec.examDone) {
        card.appendChild(el('p', 'kmzSGMuted', '尚未交卷，還沒有閱讀錯題。'));
      } else if (!wrongCount) {
        card.appendChild(el('p', '', '閱讀 5 題都答對。'));
      } else {
        questions.forEach(function (q, i) {
          var picked = sailAnswerOf(answers, i);
          if (!picked || picked === q.answer) return;
          var block = el('div', 'kmzSGWrongBlock');
          block.appendChild(el('p', '', '第 ' + (i + 1) + ' 題：' + (q.prompt || '')));
          block.appendChild(el('p', '', '學生選：' + sailOptionText(q, picked)));
          block.appendChild(el('p', '', '正解：' + sailOptionText(q, q.answer)));
          var analysis = q.optionAnalysis && q.optionAnalysis[picked];
          block.appendChild(el('p', 'kmzSGMuted', '錯在哪裡：' + ((analysis && analysis.reason) || '這個選項不符合原文。')));
          block.appendChild(el('p', '', '自評：' + sailCheckLabel(sailReadingCheckItem(selfCheck, i))));
          card.appendChild(block);
        });
      }

      card.appendChild(el('h3', '', '單字錯字'));
      if (!rec || !rec.reviewDone) {
        card.appendChild(el('p', 'kmzSGMuted', '單字關尚未完成。'));
      } else if (!wrongWords.length) {
        card.appendChild(el('p', '', '最近一次單字測驗沒有留下錯字。舊紀錄若只有分數，這裡也會是空的。'));
      } else {
        card.appendChild(el('p', '', wrongWords.join('、')));
        card.appendChild(el('p', '', '自評：' + sailCheckLabel(selfCheck && selfCheck.vocab)));
      }
      detailBox.appendChild(card);
      detailBox.scrollIntoView({ block: 'nearest' });
    }

    function paintCleanMatrix(gData) {
      Array.prototype.slice.call(container.querySelectorAll('.kmzSGKpiGrid, .kmzSGTableWrap')).forEach(function (node) {
        node.remove();
      });
      var folders = gData.folders || [];
      var readyFolders = folders.filter(function (f) { return f.ready; });
      var folderIds = {};
      folders.forEach(function (f) { folderIds[f.id] = true; });
      var doneCount = 0;
      var vocabCount = 0;
      Object.keys(recMap).forEach(function (key) {
        var r = recMap[key];
        if (!r || !folderIds[r.missionId]) return;
        if (r.clearDone) doneCount += 1;
        if (r.reviewDone) vocabCount += 1;
      });

      var kpis = el('div', 'kmzSGKpiGrid');
      [
        { label: '目前開放篇數', val: readyFolders.length + ' / ' + folders.length + ' 篇' },
        { label: '單字關通過人次', val: vocabCount + ' 人次' },
        { label: '整篇完成人次', val: doneCount + ' 人次' },
        { label: '全組人數', val: roster.length + ' 人' }
      ].forEach(function (k) {
        var box = el('div', 'kmzSGKpi');
        box.append(el('span', '', k.label), el('strong', '', k.val));
        kpis.appendChild(box);
      });
      container.appendChild(kpis);

      var tableWrap = el('div', 'kmzSGTableWrap');
      var table = el('table', 'kmzSGMatrix');
      var thead = document.createElement('thead');
      var hr = document.createElement('tr');
      hr.appendChild(el('th', 'isSticky', '學生（共 ' + roster.length + ' 人）'));
      folders.forEach(function (folder) {
        hr.appendChild(el('th', '', '第' + folder.num + '篇 ' + (folder.ready ? '🔓' : '🔒')));
      });
      thead.appendChild(hr);
      table.appendChild(thead);

      var tbody = document.createElement('tbody');
      roster.forEach(function (stu) {
        var tr = document.createElement('tr');
        tr.appendChild(el('th', 'isSticky', sailStudentLabel(stu)));
        folders.forEach(function (folder) {
          var td = document.createElement('td');
          if (!folder.ready) {
            td.appendChild(el('span', 'kmzSGMuted', '尚未開放'));
          } else {
            var r = recMap[stu.id + '::' + folder.id];
            var needsHelp = sailRecordNeedsHelp(r);
            if (needHelpOnly && !needsHelp) {
              td.appendChild(el('span', 'kmzSGMuted', '—'));
            } else if (!r || (!r.reviewDone && !r.examDone && !r.clearDone)) {
              td.appendChild(el('span', 'kmzSGMuted', '⬜ 未開始'));
            } else {
              var label = '';
              if (r.clearDone) label = '✅ 已完成' + (r.examDone && r.examScore != null ? ('｜閱測 ' + r.examScore + ' 分') : '');
              else if (r.examDone) label = '✍️ 已交卷 ' + (r.examScore != null ? (r.examScore + ' 分') : '') + '｜檢討未完成';
              else if (r.reviewDone) label = '📖 單字已通過｜尚未交卷';
              else label = '進行中';
              if (needsHelp) label += '｜需老師解釋';
              var openBtn = el('button', 'kmzSGCellBtn' + (needsHelp ? ' isRush' : (r.clearDone ? ' isAllDone' : '')), label);
              openBtn.type = 'button';
              openBtn.addEventListener('click', function () {
                paintStudentArticleDetail(stu, folder, r);
              });
              td.appendChild(openBtn);
            }
          }
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      tableWrap.appendChild(table);
      container.appendChild(tableWrap);
    }

    var cachedFolders = SAIL_CLEAN_DATA[sailNormGrade(grade)];
    function startMatrix(gData) {
      filterBtn.addEventListener('click', function () {
        needHelpOnly = !needHelpOnly;
        filterBtn.textContent = needHelpOnly ? '顯示全部進度' : '只看需要老師解釋';
        detailBox.replaceChildren();
        paintCleanMatrix(gData);
      });
      paintCleanMatrix(gData);
    }
    if (cachedFolders) startMatrix(cachedFolders);
    else loadG1CleanData(grade).then(startMatrix).catch(function () {
      container.appendChild(el('p', 'kmzSGError', '篇目資料載入失敗，請重新整理後再試。'));
    });
  }

  function renderAdminMatrix(container, grade, stateData) {
    var gradeInfo = DATA.grades[grade];
    if (!gradeInfo.missions || !gradeInfo.missions.length) {
      var emptyCard = el('div', 'kmzSGCard');
      emptyCard.appendChild(el('h3', '', (gradeInfo.icon || '🏝️') + ' ' + gradeInfo.label + '（預留航道）'));
      emptyCard.appendChild(el('p', 'kmzSGMuted', '此航道尚未排入回次；單一 Google 試算表已預留 14 位高三登岸席次，待日後啟用即可直接追蹤。'));
      container.appendChild(emptyCard);
      return;
    }
    var roster = stateData.roster || DATA.defaultRoster[grade];
    var releases = stateData.releases || {};
    var records = stateData.records || [];
    var recMap = {};
    records.forEach(function (r) { recMap[r.studentId + '::' + r.missionId] = r; });

    var openMissions = gradeInfo.missions.filter(function (m) { return isMissionOpen(m, releases[m.id]).open; });
    var examScores = records.filter(function (r) { return r.examDone && typeof r.examScore === 'number'; }).map(function (r) { return r.examScore; });
    var avgScore = examScores.length ? Math.round(examScores.reduce(function (a, b) { return a + b; }, 0) / examScores.length) : 0;
    var fullyDone = records.filter(function (r) { return r.reviewDone && r.examDone && r.clearDone; }).length;
    var rushAlerts = records.filter(function (r) { return r.examDone && r.examSeconds > 0 && r.examSeconds < 60 && r.examScore < 60; }).length;

    var totalM = gradeInfo.missions.length;
    var unitLbl = (totalM > 0 && gradeInfo.missions[0].mode === 'single-reading-v2') ? '篇' : '回';
    var kpis = el('div', 'kmzSGKpiGrid');
    [
      { label: '目前開放' + unitLbl + '數', val: openMissions.length + ' / ' + totalM + ' ' + unitLbl },
      { label: '三關全過人次', val: fullyDone + ' 人次' },
      { label: '已考平均分數', val: examScores.length ? (avgScore + ' 分') : '尚無' },
      { label: '疑快猜警示 (<60秒)', val: rushAlerts + ' 件' }
    ].forEach(function (k) {
      var box = el('div', 'kmzSGKpi');
      box.append(el('span', '', k.label), el('strong', '', k.val));
      kpis.appendChild(box);
    });
    container.appendChild(kpis);

    var showAll = false;
    var filterRow = el('div', 'kmzSGActionRow');
    var toggleBtn = el('button', 'kmzSGMiniBtn', '目前僅顯示已開放項目（點此切換顯示全部 ' + totalM + ' ' + unitLbl + '）');
    toggleBtn.type = 'button';
    filterRow.appendChild(toggleBtn);
    container.appendChild(filterRow);

    var tableWrap = el('div', 'kmzSGTableWrap');
    var detailBox = el('div', '');
    container.append(tableWrap, detailBox);

    function paintTable() {
      tableWrap.replaceChildren();
      var cols = showAll ? gradeInfo.missions : (openMissions.length ? openMissions : gradeInfo.missions.slice(0, 3));
      var table = el('table', 'kmzSGMatrix');
      var thead = document.createElement('thead');
      var hr = document.createElement('tr');
      hr.appendChild(el('th', 'isSticky', '學生（共 ' + roster.length + ' 人）'));
      cols.forEach(function (m) {
        var open = isMissionOpen(m, releases[m.id]).open;
        hr.appendChild(el('th', '', '第' + m.num + unitLbl + ' ' + (open ? '🔓' : '🔒')));
      });
      thead.appendChild(hr);
      table.appendChild(thead);

      var tbody = document.createElement('tbody');
      roster.forEach(function (stu) {
        var tr = document.createElement('tr');
        tr.appendChild(el('th', 'isSticky', sailStudentLabel(stu)));
        cols.forEach(function (m) {
          var td = document.createElement('td');
          var r = recMap[stu.id + '::' + m.id];
          if (!r || (!r.reviewDone && !r.examDone)) {
            td.appendChild(el('span', 'kmzSGMuted', '⬜ 未開始'));
          } else {
            var isRush = r.examDone && r.examSeconds > 0 && r.examSeconds < 60 && r.examScore < 60;
            var btn = el('button', 'kmzSGCellBtn' + (r.clearDone ? ' isAllDone' : (isRush ? ' isRush' : '')),
              (r.reviewDone ? '📖✅ ' : '📖⬜ ') +
              (r.examDone ? ('✍️' + r.examScore + ' ') : '✍️⬜ ') +
              (r.clearDone ? '🔍✅' : '🔍⬜') +
              (isRush ? ' ⚠️快猜' : ''));
            btn.type = 'button';
            btn.addEventListener('click', function () {
              detailBox.replaceChildren();
              var dc = el('div', 'kmzSGCard');
              dc.appendChild(el('h3', '', '🔎 作答明細｜' + stu.seat + '號 ' + stu.name + ' · ' + m.title));
              dc.appendChild(el('p', '', '📖 讀前背誦：' + (r.reviewDone ? ('已完成（約 ' + (r.reviewMin || 0) + ' 分鐘，驗收 ' + (r.reviewAccuracy || 0) + '%）') : '尚未完成')));
              dc.appendChild(el('p', '', '✍️ 雙篇實戰：' + (r.examDone ? (r.examScore + ' 分（答對 ' + r.correctCount + '/' + r.totalCount + '，用時 ' + formatSec(r.examSeconds) + '）') : '尚未作答')));
              dc.appendChild(el('p', '', '🔍 檢討清倉：' + (r.clearDone ? ('已完成（清倉 ' + (r.clearAttempts || 1) + ' 輪）') : '尚未完成')));
              if (r.wrongIds && r.wrongIds.length) {
                var reasonText = r.wrongIds.map(function (wid) {
                  var rId = r.errorReasons && r.errorReasons[wid];
                  var er = (DATA.errorReasons || []).filter(function (x) { return x.id === rId; })[0];
                  return wid.replace(m.id + '-', '') + (er ? ('(' + er.icon + er.label + ')') : '(未標記)');
                }).join('、');
                dc.appendChild(el('p', 'kmzSGMuted', '錯題與自評錯因：' + reasonText));
              }
              if (r.clickedVocab && r.clickedVocab.length) {
                dc.appendChild(el('p', 'kmzSGMuted', '✨ 文章點查收入錯題本：' + r.clickedVocab.join('、')));
              }
              if (r.takeaway) {
                dc.appendChild(el('p', '', '📝 學生帶走筆記：「' + r.takeaway + '」'));
              }
              dc.appendChild(el('p', 'kmzSGMuted', '最後更新：' + formatDateTime(r.updatedAt)));
              detailBox.appendChild(dc);
              dc.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            });
            td.appendChild(btn);
          }
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      tableWrap.appendChild(table);
    }

    toggleBtn.addEventListener('click', function () {
      showAll = !showAll;
      toggleBtn.textContent = showAll ? ('目前顯示全部 ' + totalM + ' ' + unitLbl + '（點此只看已開放）') : ('目前僅顯示已開放項目（點此切換顯示全部 ' + totalM + ' ' + unitLbl + '）');
      paintTable();
    });
    paintTable();
  }

  function renderAdminAnalytics(container, grade, stateData) {
    var gradeInfo = DATA.grades[grade];
    var readyMissions = (gradeInfo.missions || []).filter(function (m) { return m.ready; });
    if (!readyMissions.length) {
      var ec = el('div', 'kmzSGCard');
      ec.appendChild(el('p', 'kmzSGMuted', gradeInfo.label + ' 目前尚無已上線的回次可統計。'));
      container.appendChild(ec);
      return;
    }
    var selectedId = readyMissions[0].id;

    var selRow = el('div', 'kmzSGActionRow');
    var sel = el('select', 'kmzSGSelect');
    readyMissions.forEach(function (m) {
      var o = document.createElement('option');
      o.value = m.id;
      o.textContent = m.title;
      sel.appendChild(o);
    });
    selRow.appendChild(sel);
    container.appendChild(selRow);

    var body = el('div', '');
    container.appendChild(body);

    function paint() {
      body.replaceChildren();
      var m = gradeInfo.missions.filter(function (x) { return x.id === selectedId; })[0];
      if (!m) return;
      var recs = (stateData.records || []).filter(function (r) { return r.missionId === m.id && r.examDone; });
      var allQs = allQuestionsOf(m);
      var qMap = {};
      allQs.forEach(function (x) { qMap[x.q.id] = x; });

      var wrongCounts = {};
      var wrongNames = {};
      var vocabHot = {};
      var reasonTotals = { vocab: 0, grammar: 0, context: 0, careless: 0 };

      recs.forEach(function (r) {
        (r.wrongIds || []).forEach(function (wid) {
          wrongCounts[wid] = (wrongCounts[wid] || 0) + 1;
          wrongNames[wid] = (wrongNames[wid] || []).concat(r.studentName || r.studentId);
        });
        uniqueStrings((r.clickedVocab || []).concat(r.unknownVocab || [])).forEach(function (w) {
          vocabHot[w] = (vocabHot[w] || 0) + 1;
        });
        var erMap = r.errorReasons || {};
        Object.keys(erMap).forEach(function (wid) {
          var rid = erMap[wid];
          if (reasonTotals[rid] !== undefined) reasonTotals[rid] += 1;
        });
      });

      var sortedWrong = Object.keys(wrongCounts).sort(function (a, b) { return wrongCounts[b] - wrongCounts[a]; });
      var top3 = sortedWrong.slice(0, 3);
      var hotWords = Object.keys(vocabHot).sort(function (a, b) { return vocabHot[b] - vocabHot[a]; }).slice(0, 8);

      var card1 = el('div', 'kmzSGCard');
      card1.appendChild(el('h3', '', '🔥 本回 Top 3 魔王題（已交卷 ' + recs.length + ' 人）'));
      if (!top3.length) {
        card1.appendChild(el('p', 'kmzSGMuted', '目前還沒有錯題紀錄。'));
      } else {
        top3.forEach(function (qid, i) {
          var entry = qMap[qid];
          if (!entry) return;
          var box = el('div', 'kmzSGTopQ');
          box.appendChild(el('strong', '', 'Top ' + (i + 1) + '｜' + entry.section.title + ' · ' + entry.q.prompt + '（錯 ' + wrongCounts[qid] + ' 人）'));
          box.appendChild(el('div', 'kmzSGMuted', '答錯同學：' + wrongNames[qid].join('、')));
          if (entry.q.xray) box.appendChild(el('div', '', '🦴 詞性骨架：' + entry.q.xray));
          if (entry.q.paraphrase) box.appendChild(el('div', '', '🔄 換句話說：' + entry.q.paraphrase.original + ' ⟷ ' + entry.q.paraphrase.option));
          box.appendChild(el('div', '', '🧠 解題秒殺步：' + entry.q.step));
          card1.appendChild(box);
        });
      }

      var copyBtn = el('button', 'kmzSGPrimaryBtn', '📋 一鍵複製「本週 5 分鐘講評稿」（可直接貼 LINE 群組）');
      copyBtn.type = 'button';
      copyBtn.addEventListener('click', function () {
        var lines = [
          '【' + gradeInfo.label + '｜' + m.title + ' 講評重點】',
          '✅ 本回已交卷：' + recs.length + ' / ' + ((stateData.roster && stateData.roster.length) || 14) + ' 人',
          ''
        ];
        top3.forEach(function (qid, i) {
          var entry = qMap[qid];
          if (!entry) return;
          lines.push('🔥 魔王題 ' + (i + 1) + '（' + wrongCounts[qid] + '人答錯）答案：' + entry.q.answer);
          if (entry.q.xray) lines.push('  🦴 X光骨架：' + entry.q.xray);
          if (entry.q.paraphrase) lines.push('  🔄 換句話說：' + entry.q.paraphrase.original + ' ⟷ ' + entry.q.paraphrase.option);
          lines.push('  🧠 秒殺步：' + entry.q.step);
        });
        if (hotWords.length) {
          lines.push('', '📚 全組最常點查不熟字：' + hotWords.slice(0, 5).join('、'));
        }
        lines.push('', '📌 還沒完成「🔍 雙重清倉」的同學記得把錯題和急救單字清掉喔！');
        var text = lines.join('\n');
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () {
            copyBtn.textContent = '✅ 已複製講評稿，直接到 LINE 貼上即可！';
          });
        } else {
          window.prompt('請複製以下講評稿：', text);
        }
      });
      card1.appendChild(copyBtn);
      body.appendChild(card1);

      // Hot unfamiliar words clicked in articles
      var cardHot = el('div', 'kmzSGCard');
      cardHot.appendChild(el('h3', '', '📚 全組最常標記／文章點查的「隱性不熟單字」'));
      if (!hotWords.length) {
        cardHot.appendChild(el('p', 'kmzSGMuted', '目前尚無學生點查紀錄。'));
      } else {
        var row = el('div', 'kmzSGTypeRow');
        hotWords.forEach(function (w) {
          row.appendChild(el('span', 'kmzSGTypeTag', w + '（' + vocabHot[w] + ' 人）'));
        });
        cardHot.appendChild(row);
      }
      body.appendChild(cardHot);

      // Error reason distribution
      var card2 = el('div', 'kmzSGCard');
      card2.appendChild(el('h3', '', '📊 學生自評錯因分布'));
      var totalTags = Object.keys(reasonTotals).reduce(function (a, k) { return a + reasonTotals[k]; }, 0);
      (DATA.errorReasons || []).forEach(function (er) {
        var cnt = reasonTotals[er.id] || 0;
        var pct = totalTags ? Math.round(cnt / totalTags * 100) : 0;
        var row = el('div', 'kmzSGBarRow');
        row.appendChild(el('span', '', er.icon + ' ' + er.label + '（' + cnt + ' 次 · ' + pct + '%）'));
        var track = el('div', 'kmzSGBarTrack');
        var fill = el('div', 'kmzSGBarFill');
        fill.style.width = pct + '%';
        track.appendChild(fill);
        row.appendChild(track);
        card2.appendChild(row);
      });
      body.appendChild(card2);
    }

    sel.addEventListener('change', function () { selectedId = sel.value; paint(); });
    paint();
  }

  function renderAdminRelease(container, pin, grade, stateData, onSaved) {
    var gradeInfo = DATA.grades[grade];
    if (!gradeInfo.missions || !gradeInfo.missions.length) {
      var ec = el('div', 'kmzSGCard');
      ec.appendChild(el('h3', '', '🔓 任務開放控制（' + gradeInfo.label + '）'));
      ec.appendChild(el('p', 'kmzSGMuted', '高三登岸航道目前尚未建立回次，之後新增題庫即會出現在這裡供一鍵開放。'));
      container.appendChild(ec);
      return;
    }
    var releases = Object.assign({}, stateData.releases || {});
    var draft = {};

    var totalCnt = gradeInfo.missions.length;
    var unitW = (totalCnt > 0 && gradeInfo.missions[0].mode === 'single-reading-v2') ? '篇' : '回';
    var card = el('div', 'kmzSGCard');
    card.appendChild(el('h3', '', '🔓 ' + totalCnt + ' ' + unitW + '任務開放控制（' + gradeInfo.label + '）'));
    card.appendChild(el('p', 'kmzSGMuted', '可設定「立即開放」、「鎖定」或「定時自動開放」，改完按下方「儲存開放設定」即會同步至 Google 試算表。'));

    gradeInfo.missions.forEach(function (m) {
      var cur = Object.assign({}, m.defaultRelease || { mode: 'locked', unlockAt: '' }, releases[m.id] || {});
      draft[m.id] = cur;

      var row = el('div', 'kmzSGReleaseRow');
      var info = el('div', 'kmzSGReleaseInfo');
      info.append(
        el('strong', '', m.title + (m.ready ? ' ✅' : ' （待補題目）')),
        el('small', 'kmzSGMuted', m.week ? ('W' + m.week + ' · ' + m.dayTag) : m.dayTag)
      );

      var ctrl = el('div', 'kmzSGReleaseCtrl');
      var modeSel = el('select', 'kmzSGMiniSelect');
      [
        { v: 'locked', t: '🔒 鎖定' },
        { v: 'open', t: '🔓 立即開放' },
        { v: 'auto', t: '⏰ 定時開放' }
      ].forEach(function (opt) {
        var o = document.createElement('option');
        o.value = opt.v; o.textContent = opt.t;
        if (cur.mode === opt.v) o.selected = true;
        modeSel.appendChild(o);
      });

      var dtInp = el('input', 'kmzSGMiniInput');
      dtInp.type = 'text';
      dtInp.placeholder = 'YYYY-MM-DD HH:mm';
      dtInp.value = cur.unlockAt || '';
      dtInp.style.display = cur.mode === 'auto' ? 'inline-block' : 'none';

      modeSel.addEventListener('change', function () {
        draft[m.id].mode = modeSel.value;
        dtInp.style.display = modeSel.value === 'auto' ? 'inline-block' : 'none';
      });
      dtInp.addEventListener('input', function () {
        draft[m.id].unlockAt = dtInp.value.trim();
      });

      ctrl.append(modeSel, dtInp);
      if (m.ready) {
        var prevBtn = el('button', 'kmzSGMiniBtn', '👁️ 老師預覽');
        prevBtn.type = 'button';
        prevBtn.addEventListener('click', function () {
          openMission({ id: 'teacher', seat: '老師', name: '教師預覽', grade: grade }, m, {}, true, function () {
            renderAdminDashboard(pin, grade, 'release', stateData);
          });
        });
        ctrl.appendChild(prevBtn);
      }

      row.append(info, ctrl);
      card.appendChild(row);
    });

    var msg = el('p', 'kmzSGMuted', '');
    var saveBtn = el('button', 'kmzSGPrimaryBtn', '💾 儲存所有開放設定');
    saveBtn.type = 'button';
    saveBtn.addEventListener('click', function () {
      saveBtn.disabled = true;
      saveBtn.textContent = '儲存中...';
      api.adminSaveReleases(pin, grade, draft).then(function (res) {
        saveBtn.disabled = false;
        saveBtn.textContent = '💾 儲存所有開放設定';
        if (res && res.ok) {
          msg.textContent = '✅ 已成功儲存開放設定！';
          onSaved();
        } else {
          msg.textContent = '❌ 儲存失敗：' + ((res && res.error) || '');
        }
      });
    });
    card.append(msg, saveBtn);
    container.appendChild(card);
  }

  function renderAdminSheets(container, pin, onConnected) {
    var card = el('div', 'kmzSGCard');
    card.appendChild(el('h3', '', '☁️ Google 試算表後端連線設定'));
    card.appendChild(el('p', 'kmzSGMuted',
      isCloudMode()
        ? '目前狀態：✅ 已連線 Google 試算表（' + getGasUrl() + '）'
        : '目前狀態：💻 本機展示模式（所有進度僅存於這台電腦瀏覽器）。完成 google-apps-script/設定步驟.md 後，把部署好的 /exec 網址貼到下方即可啟用全班雲端同步！'));

    var urlInp = el('input', 'kmzSGInput');
    urlInp.type = 'url';
    urlInp.placeholder = '貼上 Google Apps Script 網頁應用程式網址（https://script.google.com/macros/s/.../exec）';
    urlInp.value = getGasUrl();

    var msg = el('p', 'kmzSGMuted', '');
    var row = el('div', 'kmzSGActionRow');

    var testBtn = el('button', 'kmzSGPrimaryBtn', '🔗 測試連線並自動初始化試算表 4 個分頁');
    testBtn.type = 'button';
    testBtn.addEventListener('click', function () {
      var u = urlInp.value.trim();
      if (!u) { msg.textContent = '請先貼上 /exec 網址。'; return; }
      testBtn.disabled = true;
      testBtn.textContent = '連線與建立試算表分頁中...';
      api.adminTestAndInit(u, pin).then(function (res) {
        testBtn.disabled = false;
        testBtn.textContent = '🔗 測試連線並自動初始化試算表 4 個分頁';
        if (res && res.ok) {
          setSavedGasUrl(u);
          msg.textContent = '✅ 連線成功！試算表已自動建好「名單、任務開放、作答紀錄、系統設定」4 個分頁。若要讓全班 28 人自動連上，請把下方這行貼到 study-group-patch.js 第 3 行後 git push：';
          var code = el('pre', 'kmzSGCode', "var CONFIG_GAS_URL = '" + u + "';");
          card.appendChild(code);
          refreshStatusBadge();
          onConnected();
        } else {
          msg.textContent = '❌ 驗證失敗：' + ((res && res.error) || '請確認部署權限為「所有人」且教師密碼正確。');
        }
      }).catch(function () {
        testBtn.disabled = false;
        testBtn.textContent = '🔗 測試連線並自動初始化試算表 4 個分頁';
        msg.textContent = '❌ 無法連線，請確認網址結尾為 /exec 且已允許「所有人」存取。';
      });
    });

    var localBtn = el('button', 'kmzSGSubBtn', '切回本機展示模式');
    localBtn.type = 'button';
    localBtn.addEventListener('click', function () {
      setSavedGasUrl('');
      urlInp.value = '';
      msg.textContent = '已切回本機展示模式。';
      refreshStatusBadge();
    });

    var resetBtn = el('button', 'kmzSGSubBtn', '重設展示資料');
    resetBtn.type = 'button';
    resetBtn.addEventListener('click', function () {
      resetLocalState();
      msg.textContent = '✅ 本機展示資料已重設為初始範例。';
    });

    row.append(testBtn, localBtn, resetBtn);
    card.append(urlInp, row, msg);
    container.appendChild(card);
  }

  // === Mount as standalone homepage panel: ⛵ 英文啟航計劃 ===
  function refreshStatusBadge() {
    var badge = document.getElementById('kmz-sg-mode-badge');
    if (!badge) return;
    if (isCloudMode()) {
      badge.style.display = 'inline-block';
      badge.textContent = '☁️ 雲端同步中';
      badge.className = 'kmzSGModeBadge isCloud';
    } else {
      badge.style.display = 'none';
    }
  }

  function mountStudyGroup() {
    if (!window.__KMZ_RETAKE_READY) return;
    var anchor = document.getElementById('retake-zone') || document.getElementById('vocabulary');
    if (!anchor) return;

    var existing = document.getElementById('sail-zone');
    if (existing) {
      // Ensure #sail-zone sits right after #retake-zone once #retake-zone mounts
      var retake = document.getElementById('retake-zone');
      if (retake && retake.nextElementSibling !== existing) {
        retake.insertAdjacentElement('afterend', existing);
      }
      return;
    }

    var panel = el('article', 'entryPanel indexPanel');
    panel.id = 'sail-zone';

    var header = el('div', 'entryHeader kmzSailHeader');
    var titleWrap = el('div', 'inlineTitle');
    titleWrap.append(el('h2', '', '⛵ 英文啟航計劃'));

    var headRight = el('div', 'kmzSailHeadRight');
    var badge = el('span', 'kmzSGModeBadge isCloud', '');
    badge.id = 'kmz-sg-mode-badge';
    badge.style.display = 'none';
    var adminBtn = el('button', 'kmzSailAdminBtn', '🛠️ 教師後台');
    adminBtn.type = 'button';
    adminBtn.addEventListener('click', openTeacherAdmin);
    headRight.append(badge, adminBtn);
    header.append(titleWrap, headRight);

    var folders = el('div', 'kmzSailFolders');
    [
      { grade: 'g1', icon: '⛵', title: '高一起航', sub: '同步 115上 第三次段考・30篇自主精讀', cls: 'isG1' },
      { grade: 'g2', icon: '🌊', title: '高二破浪', sub: '同步 115上 第三次段考・30篇自主精讀', cls: 'isG2' },
      { grade: 'g3', icon: '🏝️', title: '高三登岸', sub: '學測衝刺航道・預留啟用', cls: 'isG3' }
    ].forEach(function (f) {
      var btn = el('button', 'kmzSailFolderBtn ' + f.cls);
      btn.type = 'button';
      btn.append(
        el('div', 'kmzSailFolderIcon', f.icon),
        el('strong', 'kmzSailFolderTitle', f.title),
        el('small', 'kmzSailFolderSub', f.sub)
      );
      btn.addEventListener('click', function () { openStudentPortal(f.grade); });
      folders.appendChild(btn);
    });

    var resumeBanner = el('div', 'kmzSailResumeBanner');
    resumeBanner.id = 'kmz-sail-resume-banner';
    resumeBanner.style.display = 'none';

    panel.append(header, folders, resumeBanner);
    anchor.insertAdjacentElement('afterend', panel);
    refreshStatusBadge();
    refreshHomepageResumeBanner();
  }

  fetch(dataUrl()).then(function (r) { return r.json(); }).then(function (json) {
    DATA = json;
    registerDataVocabIntoGloss(DATA);
    mountStudyGroup();
    refreshHomepageResumeBanner();
  }).catch(function () {});

  var style = document.createElement('style');
  style.textContent = [
    '#sail-zone{grid-column:1/-1}',
    '#sail-zone .kmzSailHeader{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;margin-bottom:14px}',
    '#sail-zone .kmzSailHeadRight{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
    '#sail-zone .kmzSailAdminBtn{font:inherit;cursor:pointer;min-height:42px;padding:8px 14px;border-radius:10px;border:1px solid #d99f45;background:#fff5dc;color:#533b20;font-weight:800;font-size:15px}',
    '#sail-zone .kmzSailFolders{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}',
    '@media(max-width:760px){#sail-zone .kmzSailFolders{grid-template-columns:1fr}}',
    '#sail-zone .kmzSailFolderBtn{font:inherit;cursor:pointer;display:flex;flex-direction:column;align-items:flex-start;gap:6px;padding:18px 16px;border-radius:14px;text-align:left;transition:transform .12s,box-shadow .12s}',
    '#sail-zone .kmzSailFolderBtn:hover{transform:translateY(-2px);box-shadow:0 8px 22px rgba(0,0,0,.28)}',
    '#sail-zone .kmzSailFolderBtn.isG1{background:linear-gradient(135deg,#132c52,#1a3d70);color:#f3f6ff;border:1px solid #4b79b8}',
    '#sail-zone .kmzSailFolderBtn.isG2{background:linear-gradient(135deg,#123930,#175245);color:#ecfdf5;border:1px solid #34a085}',
    '#sail-zone .kmzSailFolderBtn.isG3{background:linear-gradient(135deg,#2c233f,#3b2d54);color:#f5f3ff;border:1px solid #8b74b8}',
    '#sail-zone .kmzSailFolderIcon{font-size:28px;line-height:1}',
    '#sail-zone .kmzSailFolderTitle{font-size:22px;font-weight:900;color:#ffe2a0}',
    '#sail-zone .kmzSailFolderSub{font-size:13px;opacity:.88;line-height:1.45}',
    '.kmzSGModeBadge{font-size:12px;font-weight:800;padding:4px 10px;border-radius:999px;border:1px solid #d99f45}',
    '.kmzSGModeBadge.isLocal{background:#fff5dc;color:#7a4f12}',
    '.kmzSGModeBadge.isCloud{background:#dcfce7;color:#14532d;border-color:#22c55e}',

    '.kmzSGInner{max-width:1160px!important}',
    '.kmzSGBody{gap:16px!important}',
    '.kmzSGCard{background:#131d31;border:1px solid #35476a;border-radius:14px;padding:18px;display:flex;flex-direction:column;gap:12px}',
    '.kmzSGCard h3{margin:0;font-size:20px;color:#ffe2a0}',
    '.kmzSGCardHead{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between}',
    '.kmzSGMuted{color:#b0bdd6;font-size:14px;line-height:1.6;margin:0}',
    '.kmzSGError{color:#ff7b7b;font-weight:700;font-size:15px;margin:0}',
    '.kmzSGNotice{background:#2a2210;border:1px solid #d99f45;color:#ffe7b3;padding:12px 14px;border-radius:10px;font-size:14px;line-height:1.6}',
    '.kmzSGSuccessBox{background:#102a1d;border:1px solid #22c55e;color:#bbf7d0;padding:14px;border-radius:12px;display:flex;flex-direction:column;gap:10px;line-height:1.6}',
    '.kmzSGBanner{background:linear-gradient(135deg,#182742,#1f2d4d);border:1px solid #4c6494;border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:6px}',
    '.kmzSGBannerTitle{font-size:20px;font-weight:900;color:#fff}',

    '.kmzSGLoginForm{display:flex;flex-direction:column;gap:12px;max-width:460px}',
    '.kmzSGField{display:flex;flex-direction:column;gap:6px;font-weight:700;font-size:15px}',
    '.kmzSGSelect,.kmzSGInput{width:100%;box-sizing:border-box;font:inherit;font-size:16px;min-height:48px;padding:10px 14px;border-radius:10px;border:1px solid #556b96;background:#0b1220;color:#f3f6ff}',
    '.kmzSGPrimaryBtn{background:#ffe2a0!important;color:#452c0c!important;border:1px solid #d99f45!important;min-height:50px;padding:10px 18px;font-size:17px;font-weight:900;border-radius:12px}',
    '.kmzSGSubBtn{background:#1b2944!important;color:#f3f6ff!important;border:1px solid #6078a8!important;min-height:44px;padding:8px 14px;font-size:15px;font-weight:700;border-radius:10px}',
    '.kmzSGSubBtn.isOn{background:#ffe2a0!important;color:#452c0c!important;border-color:#d99f45!important}',
    '.kmzSGDisabledBtn{background:#1e2636!important;color:#7a88a3!important;border:1px solid #323e56!important;min-height:46px;padding:8px 14px;font-size:15px;cursor:not-allowed!important}',
    '.kmzSGMiniBtn{background:#1b2944!important;color:#f3f6ff!important;border:1px solid #556b96!important;padding:6px 12px;font-size:14px;border-radius:8px;min-height:36px!important}',
    '.kmzSGMiniBtn.isDone{background:#14532d!important;color:#bbf7d0!important;border-color:#22c55e!important}',
    '.kmzSGMiniBtn.isWarn{background:#522510!important;color:#fed7aa!important;border-color:#f97316!important}',
    '.kmzSGLinkBtn{background:transparent!important;border:none!important;color:#93c5fd!important;text-decoration:underline;padding:4px 0!important;font-size:14px;align-self:flex-start;min-height:auto!important}',

    '.kmzSGMissionGrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}',
    '@media(max-width:820px){.kmzSGMissionGrid{grid-template-columns:repeat(2,minmax(0,1fr))}}',
    '@media(max-width:540px){.kmzSGMissionGrid{grid-template-columns:1fr}}',
    '.kmzSGMissionCard{background:#131d31;border:1px solid #35476a;border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:8px}',
    '.kmzSGMissionCard.isOpen{border-color:#d99f45}',
    '.kmzSGMissionCard.isLocked{opacity:.72}',
    '.kmzSGMissionCard h4{margin:0;font-size:16px;color:#fff;line-height:1.4}',
    '.kmzSGMissionTop{display:flex;justify-content:space-between;gap:6px;align-items:center;flex-wrap:wrap}',
    '.kmzSGMissionScope{margin:0;font-size:13px;color:#b0bdd6;line-height:1.45;flex:1}',
    '.kmzSGPill{display:inline-block;font-size:12px;font-weight:700;padding:3px 8px;border-radius:999px;background:#1e2e4d;color:#cbd5e1}',
    '.kmzSGPill.isSynced{background:#14532d;color:#86efac}',
    '.kmzSGPill.isMiss{background:#4c1d1d;color:#fecaca}',
    '.kmzSGStatusTag{font-size:12px;font-weight:800;padding:3px 8px;border-radius:999px}',
    '.kmzSGStatusTag.isOpen{background:#14532d;color:#86efac}',
    '.kmzSGStatusTag.isLocked{background:#263043;color:#94a3b8}',
    '.kmzSGTypeRow{display:flex;flex-wrap:wrap;gap:6px}',
    '.kmzSGTypeTag{font-size:12px;padding:2px 8px;border-radius:6px;background:#263654;color:#ffe2a0;font-weight:700}',
    '.kmzSGPosTag{font-size:12px;padding:2px 8px;border-radius:6px;background:#3b1f36;color:#ffb6c8;font-weight:700}',
    '.kmzSGLights{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0}',
    '.kmzSGLight{font-size:12px;padding:4px 8px;border-radius:8px;background:#0f172a;border:1px solid #334155;color:#cbd5e1}',
    '.kmzSGLight.isDone{background:#102a1d;border-color:#22c55e;color:#86efac;font-weight:700}',

    '.kmzSGStepper{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}',
    '.kmzSGStepBtn{display:flex;flex-direction:column;align-items:center;gap:4px;padding:12px 8px!important;background:#131d31!important;color:#cbd5e1!important;border:2px solid #334155!important;min-height:66px!important}',
    '.kmzSGStepBtn.isActive{background:#233554!important;border-color:#ffe2a0!important;color:#fff!important}',
    '.kmzSGStepBtn.isLocked{opacity:.45;cursor:not-allowed!important}',
    '.kmzSGStepBtn strong{font-size:15px}.kmzSGStepBtn span{font-size:12px;opacity:.9}',
    '.kmzSGTimerBar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;background:#1a253d;border:1px solid #445578;padding:10px 14px;border-radius:10px}',
    '.kmzSGSeg{display:flex;gap:6px}.kmzSGSeg button{padding:6px 12px;font-size:14px;border-radius:8px;background:#1b2944!important;color:#cbd5e1!important;border:1px solid #445578!important}',
    '.kmzSGSeg button.isOn{background:#ffe2a0!important;color:#452c0c!important;border-color:#d99f45!important}',

    '.kmzSGFlashcard{background:#0d1526;border:1px solid #4c6494;border-radius:14px;padding:20px;display:flex;flex-direction:column;gap:10px;align-items:center;text-align:center}',
    '.kmzSGFlashTop{width:100%;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}',
    '.kmzSGFlashWord{font-size:34px;font-weight:900;color:#fff;margin-top:4px}',
    '.kmzSGFlashPos{font-size:16px;color:#ffb6c8;font-weight:700}',
    '.kmzSGFlashZh{font-size:22px;font-weight:800;color:#ffe2a0}',
    '.kmzSGFlashEx{font-size:15px;color:#cbd5e1;line-height:1.6;max-width:640px}',
    '.kmzSGFlashActs{display:grid;grid-template-columns:1fr 1fr;gap:10px;width:100%;max-width:460px;margin-top:8px}',
    '.kmzSGYesBtn{background:#14532d!important;color:#dcfce7!important;border-color:#22c55e!important;min-height:48px}',
    '.kmzSGNoBtn{background:#522020!important;color:#fecaca!important;border-color:#ef4444!important;min-height:48px}',

    '.kmzSGVocabRow{display:flex;justify-content:space-between;gap:12px;padding:10px 12px;border-bottom:1px solid #2b3a57;align-items:flex-start}',
    '.kmzSGVocabRow.isMarked{background:#2a1f10;border-radius:8px}',
    '.kmzSGVocabTitle{display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:18px;color:#fff}',
    '.kmzSGVocabZh{color:#ffe2a0;font-weight:700;margin-top:4px}',
    '.kmzSGVocabEx{color:#b0bdd6;font-size:13px;margin-top:4px;line-height:1.5}',
    '.kmzSGVocabBtns{display:flex;gap:6px;flex-shrink:0}',

    '.kmzSGRadar{background:#0e172a;border-left:4px solid #d99f45;padding:12px 14px;border-radius:8px;display:flex;flex-direction:column;gap:8px}',
    '.kmzSGRadar h4{margin:0;font-size:16px;color:#ffe2a0}',
    '.kmzSGRadarPattern{background:#192642;padding:8px 12px;border-radius:8px;font-family:ui-monospace,monospace;font-size:14px;color:#fff;line-height:1.5}',
    '.kmzSGRadarTip{margin:0;font-size:14px;color:#cbd5e1;line-height:1.5}',

    '.kmzSGWarmupList{display:flex;flex-direction:column;gap:14px}',
    '.kmzSGWarmupQ{background:#0d1526;padding:12px;border-radius:10px;border:1px solid #334155}',
    '.kmzSGWarmupPrompt{font-size:18px;font-weight:800;margin-bottom:8px;color:#fff}',
    '.kmzSGOptGrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}',
    '.kmzSGOptGrid.isSingleCol{grid-template-columns:1fr}',
    '@media(max-width:620px){.kmzSGOptGrid{grid-template-columns:1fr}}',
    '.kmzSGOptBtn{text-align:left!important;padding:12px 14px!important;min-height:48px!important;font-size:15px!important;line-height:1.45;background:#162238!important;color:#f3f6ff!important;border:1px solid #445578!important}',
    '.kmzSGOptBtn.isSelected{background:#ffe2a0!important;color:#452c0c!important;border-color:#d99f45!important;font-weight:900}',

    '.kmzSGPassage{background:#0b1220;border:1px solid #445578;border-radius:12px;padding:16px;font-size:16px;line-height:1.9;color:#f1f5f9}',
    '.kmzSGReadingParas p{margin:0 0 12px}.kmzSGReadingParas p:last-child{margin:0}',
    '.kmzSGBlankMark{display:inline-block;padding:0 6px;margin:0 2px;border-radius:6px;background:#3a2d12;color:#ffe2a0;font-weight:900;border:1px solid #d99f45}',
    '.kmzSGBankWrap{position:sticky;top:64px;z-index:2;background:#17233b;border:1px solid #d99f45;border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px}',
    '.kmzSGBankFilter{display:flex;flex-wrap:wrap;gap:6px;align-items:center}',
    '.kmzSGBankGrid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px}',
    '@media(max-width:760px){.kmzSGBankGrid{grid-template-columns:repeat(2,minmax(0,1fr))}}',
    '.kmzSGBankChip{background:#0d1526;border:1px solid #445578;border-radius:8px;padding:7px 8px;display:flex;justify-content:space-between;align-items:center;gap:4px;font-size:13px}',
    '.kmzSGBankChip small{color:#ffb6c8}.kmzSGBankChip.isUsed{opacity:.42;text-decoration:line-through}.kmzSGBankChip.isDim{opacity:.22}',
    '.kmzSGClozeQGrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}',
    '@media(max-width:720px){.kmzSGClozeQGrid{grid-template-columns:1fr}}',
    '.kmzSGBankMiniBtns{display:flex;flex-wrap:wrap;gap:6px}',
    '.kmzSGLetterBtn{min-width:42px!important;min-height:40px!important;padding:6px 10px!important;text-align:center!important;font-weight:800}',
    '.kmzSGQBox{background:#0e172a;border:1px solid #2f4062;border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:10px}',
    '.kmzSGQPrompt{font-size:16px;line-height:1.65;color:#fff;font-weight:700}',
    '.kmzSGActionRow{display:flex;flex-wrap:wrap;gap:10px;align-items:center}',

    /* Interactive In-Passage Review & Popup Modal styles */
    '.kmzSGPopupOverlay{position:fixed;inset:0;z-index:1200;background:rgba(4,9,20,.78);backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;padding:16px}',
    '.kmzSGPopupDialog{width:100%;max-width:720px;max-height:88vh;overflow-y:auto;background:#111b30;border:2px solid #d99f45;border-radius:16px;padding:18px;box-shadow:0 20px 60px rgba(0,0,0,.6);display:flex;flex-direction:column;gap:12px}',
    '.kmzSGPopupHead{display:flex;justify-content:space-between;align-items:center;gap:10px;border-bottom:1px solid #35476a;padding-bottom:10px}',
    '.kmzSGPopupHead h3{margin:0;font-size:19px;color:#ffe2a0}',
    '.kmzSGPopupBody{display:flex;flex-direction:column;gap:12px}',
    '.kmzSGPopupZh{font-size:22px;font-weight:900;color:#ffe2a0;line-height:1.5}',
    '.kmzSGContextBox{background:#0a1220;border:1px solid #3d5480;border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:6px}',
    '.kmzSGContextLabel{font-size:12px;font-weight:800;color:#93c5fd}',
    '.kmzSGContextText{margin:0;font-size:15px;line-height:1.8;color:#e2e8f0}',
    '.kmzSGEvInlineMark{background:#fef08a;color:#0f172a;font-weight:800;padding:2px 4px;border-radius:4px}',

    '.kmzSGQuickNav{background:#131d31;border:1px solid #35476a;border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:8px}',
    '.kmzSGQuickTitle{font-size:14px;font-weight:800;color:#ffe2a0}',
    '.kmzSGJumpChip{padding:6px 12px!important;min-height:36px!important;font-size:13px!important;font-weight:800;border-radius:999px!important}',
    '.kmzSGJumpChip.isPending{background:#5c1d1d!important;color:#fecaca!important;border:1px solid #ef4444!important}',
    '.kmzSGJumpChip.isDone{background:#14532d!important;color:#bbf7d0!important;border:1px solid #22c55e!important}',
    '.kmzSGLegend{display:flex;flex-wrap:wrap;gap:8px;font-size:12px}',
    '.kmzSGLegItem{padding:4px 8px;border-radius:6px;background:#0e172a;color:#cbd5e1;border:1px solid #334155}',
    '.kmzSGTopicLine{font-size:15px;font-weight:900;color:#ffe2a0;margin-bottom:10px}',
    '.kmzSGInteractivePassage{line-height:2.15!important;font-size:17px!important}',

    '.kmzSGClickWord{display:inline!important;background:transparent!important;border:none!important;border-radius:3px!important;padding:0 1px!important;margin:0!important;min-height:auto!important;font:inherit!important;cursor:pointer}',
    '.kmzSGClickWord.isScope{border-bottom:2px dotted #7dd3fc!important;color:#e0f2fe!important;font-weight:700!important}',
    '.kmzSGClickWord.isAny{color:#f1f5f9!important;font-weight:400!important}',
    '.kmzSGClickWord.isAny:hover{background:#1e3a5f!important;border-bottom:1px dashed #93c5fd!important}',
    '.kmzSGClickWord.isScope:hover{background:#1e3a5f!important}',
    '.kmzSGClickWord.isSaved{border-bottom:2px solid #f59e0b!important;background:#3b260b!important;color:#fde68a!important}',
    '.kmzSGFillWord{display:inline-block!important;padding:1px 9px!important;margin:0 3px!important;min-height:auto!important;font-size:15px!important;font-weight:900!important;border-radius:7px!important;text-decoration:underline;text-underline-offset:3px}',
    '.kmzSGFillWord.isHit{background:#14532d!important;color:#bbf7d0!important;border:1px solid #22c55e!important}',
    '.kmzSGFillWord.isMiss{background:#6b1d1d!important;color:#fecaca!important;border:2px solid #f87171!important}',
    '.kmzSGFillWord.isReviewed{background:#1c3d2e!important;color:#fde68a!important;border:1px solid #eab308!important}',

    '.kmzSGEvUnderline{border-radius:4px;padding:1px 2px}',
    '.kmzSGEvUnderline.isHit{border-bottom:2px solid #22c55e;background:rgba(34,197,94,.08)}',
    '.kmzSGEvUnderline.isMiss{border-bottom:3px solid #f87171;background:rgba(248,113,113,.16)}',
    '.kmzSGEvUnderline.isReviewed{border-bottom:2px solid #eab308;background:rgba(234,179,8,.14)}',
    '.kmzSGInlineQBadge{display:inline-block!important;margin:0 4px!important;padding:1px 8px!important;min-height:auto!important;font-size:12px!important;font-weight:900!important;border-radius:999px!important;vertical-align:middle}',
    '.kmzSGInlineQBadge.isHit{background:#14532d!important;color:#86efac!important;border:1px solid #22c55e!important}',
    '.kmzSGInlineQBadge.isMiss{background:#7f1d1d!important;color:#fecaca!important;border:1px solid #f87171!important}',
    '.kmzSGInlineQBadge.isReviewed{background:#3b2d0b!important;color:#fde68a!important;border:1px solid #eab308!important}',

    '.kmzSGSectionTitle{margin:8px 0 0;font-size:20px;color:#ffe2a0}',
    '.kmzSGWrongCard{border-color:#7f2d2d}',
    '.kmzSGXrayBox{background:#0e2235;border:1px solid #38bdf8;border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:8px}',
    '.kmzSGXrayTitle{font-weight:900;color:#7dd3fc;font-size:15px}',
    '.kmzSGXrayFormula{background:#081624;border:1px dashed #38bdf8;padding:10px 12px;border-radius:8px;font-family:ui-monospace,monospace;font-size:15px;font-weight:800;color:#ffe2a0;line-height:1.5}',
    '.kmzSGEvidenceBox{background:#171d32;border:1px solid #a78bfa;border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:8px}',
    '.kmzSGEvPassage{background:#0b1220;border:1px solid #3d4f73;border-radius:8px;padding:12px;font-size:14px;line-height:1.8;max-height:220px;overflow-y:auto}',
    '.kmzSGEvSentence{cursor:pointer;border-radius:4px;padding:1px 2px;transition:background .15s}',
    '.kmzSGEvSentence:hover{background:#233554}',
    '.kmzSGEvSentence.isTriedWrong{background:#3b1b1b;color:#fca5a5}',
    '.kmzSGEvSentence.isEvidence{background:#fef08a!important;color:#1e293b!important;font-weight:900;padding:2px 4px}',

    '.kmzSGParaBox{display:grid;grid-template-columns:1fr auto 1fr;gap:8px;align-items:center;background:#102138;border:1px solid #38bdf8;border-radius:10px;padding:10px}',
    '@media(max-width:680px){.kmzSGParaBox{grid-template-columns:1fr}}',
    '.kmzSGParaCol{font-size:14px;line-height:1.5;color:#e0f2fe}',
    '.kmzSGParaCol.isOpt{color:#bbf7d0;font-weight:700}',
    '.kmzSGParaArrow{font-size:12px;font-weight:900;color:#ffe2a0;text-align:center;padding:2px 6px;background:#2a2210;border-radius:999px}',
    '.kmzSGTrapBadge{background:#4c1d1d;border:1px solid #ef4444;color:#fecaca;padding:8px 12px;border-radius:8px;font-size:14px;font-weight:800}',

    '.kmzSGDetailBox{background:#0d1728;border:1px solid #3d5480;border-radius:10px;padding:14px;display:flex;flex-direction:column;gap:8px}',
    '.kmzSGAnsLine{font-size:17px;font-weight:900;color:#86efac}',
    '.kmzSGExplainLine{font-size:15px;line-height:1.6;color:#f1f5f9}',
    '.kmzSGExplainLine.isTrap{color:#fecaca}',
    '.kmzSGReasonWrap{margin-top:6px;padding-top:10px;border-top:1px dashed #445578;display:flex;flex-direction:column;gap:8px}',
    '.kmzSGReasonTitle{font-size:14px;font-weight:800;color:#ffe2a0}',
    '.kmzSGReasonRow{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}',
    '@media(max-width:600px){.kmzSGReasonRow{grid-template-columns:1fr}}',
    '.kmzSGReasonBtn{background:#18243c!important;color:#e2e8f0!important;border:1px solid #475d87!important;padding:10px!important;font-size:14px!important;min-height:42px!important;text-align:left!important}',
    '.kmzSGReasonBtn.isOn{background:#ffe2a0!important;color:#452c0c!important;border-color:#d99f45!important;font-weight:900}',
    '.kmzSGClearCard{border:2px solid #22c55e}',
    '.kmzSGAllExplain{background:#111a2e;border:1px solid #334155;border-radius:12px;padding:12px 14px}',
    '.kmzSGAllExplain summary{cursor:pointer;font-weight:800;font-size:16px;color:#cbd5e1}',
    '.kmzSGMiniExplain{padding:10px 0;border-bottom:1px solid #263450;display:flex;flex-direction:column;gap:4px;font-size:14px;line-height:1.55}',

    '.kmzSGAdminTabs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}',
    '@media(max-width:720px){.kmzSGAdminTabs{grid-template-columns:repeat(2,minmax(0,1fr))}}',
    '.kmzSGTabBtn{background:#162238!important;color:#cbd5e1!important;border:1px solid #445578!important;min-height:48px!important;font-size:15px!important}',
    '.kmzSGTabBtn.isOn{background:#ffe2a0!important;color:#452c0c!important;border-color:#d99f45!important;font-weight:900}',
    '.kmzSGKpiGrid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:12px}',
    '@media(max-width:720px){.kmzSGKpiGrid{grid-template-columns:repeat(2,minmax(0,1fr))}}',
    '.kmzSGKpi{background:#131d31;border:1px solid #35476a;border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:4px;text-align:center}',
    '.kmzSGKpi span{font-size:13px;color:#b0bdd6}.kmzSGKpi strong{font-size:22px;color:#ffe2a0}',
    '.kmzSGTableWrap{overflow-x:auto;border:1px solid #35476a;border-radius:12px;margin:10px 0}',
    '.kmzSGMatrix{width:100%;border-collapse:collapse;font-size:13px;white-space:nowrap}',
    '.kmzSGMatrix th,.kmzSGMatrix td{padding:8px 10px;border-bottom:1px solid #263450;border-right:1px solid #263450;text-align:center}',
    '.kmzSGMatrix thead th{background:#182640;color:#ffe2a0}',
    '.kmzSGMatrix .isSticky{position:sticky;left:0;background:#131d31;text-align:left;font-weight:800;z-index:1}',
    '.kmzSGCellBtn{background:#1b2944!important;color:#f1f5f9!important;border:1px solid #4c6494!important;padding:5px 8px!important;font-size:12px!important;border-radius:8px;min-height:auto!important}',
    '.kmzSGCellBtn.isAllDone{background:#102a1d!important;border-color:#22c55e!important;color:#86efac!important}',
    '.kmzSGCellBtn.isRush{background:#4c1d1d!important;border-color:#ef4444!important;color:#fecaca!important}',
    '.kmzSGTopQ{background:#0e172a;border:1px solid #445578;border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:6px;font-size:14px;line-height:1.55}',
    '.kmzSGBarRow{display:flex;flex-direction:column;gap:4px;font-size:14px}',
    '.kmzSGBarTrack{height:12px;background:#0b1220;border-radius:999px;overflow:hidden;border:1px solid #334155}',
    '.kmzSGBarFill{height:100%;background:linear-gradient(90deg,#d99f45,#ffe2a0)}',
    '.kmzSGReleaseRow{display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px;padding:10px 0;border-bottom:1px solid #263450;align-items:center}',
    '.kmzSGReleaseInfo{display:flex;flex-direction:column;gap:2px;flex:1 1 280px}',
    '.kmzSGReleaseCtrl{display:flex;flex-wrap:wrap;gap:8px;align-items:center}',
    '.kmzSGMiniSelect,.kmzSGMiniInput{font:inherit;font-size:14px;padding:6px 10px;border-radius:8px;border:1px solid #556b96;background:#0b1220;color:#f3f6ff;min-height:36px}',
    '.kmzSGFolderBar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;background:#101c33;border:1px solid #d99f45;border-radius:10px;padding:8px 12px}',
    '.kmzSGFolderBarLeft{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
    '.kmzSGFolderBarLabel{font-size:13px;font-weight:800;color:#ffe2a0}',
    '.kmzSailResumeBanner{margin-top:12px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;background:linear-gradient(135deg,#2a210e,#1d273f);border:1px solid #d99f45;border-radius:12px;padding:12px 14px}',
    '.kmzSailResumeInfo{display:flex;flex-direction:column;gap:3px;color:#ffe7b3;font-size:14px}',
    '.kmzSailResumeBtn{min-height:42px!important;padding:8px 14px!important;font-size:15px!important}',
    '.kmzSGResumeTag{font-size:12px;font-weight:800;color:#fde68a;background:#3a2b0d;border:1px solid #d99f45;border-radius:8px;padding:5px 8px}',
    '.kmzSGMemStrip{background:#102235;border:1px solid #38bdf8;color:#bae6fd;padding:9px 12px;border-radius:10px;font-size:13px;line-height:1.5}',
    '.kmzSGDualStepper{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:6px}',
    '@media(max-width:860px){.kmzSGDualStepper{grid-template-columns:repeat(3,minmax(0,1fr))}}',
    '@media(max-width:520px){.kmzSGDualStepper{grid-template-columns:repeat(2,minmax(0,1fr))}}',
    '.kmzSGDualStepBtn{padding:8px 6px!important;min-height:66px!important;gap:2px!important}',
    '.kmzSGDualStepBtn strong{font-size:13px!important}',
    '.kmzSGDualStepBtn span{font-size:11px!important}',
    '.kmzSGDualGrp{font-size:10px;font-weight:900;color:#ffe2a0;letter-spacing:.05em}',
    '.kmzSGDualGrid{display:grid;grid-template-columns:1.1fr .9fr;gap:14px;align-items:start}',
    '@media(max-width:860px){.kmzSGDualGrid{grid-template-columns:1fr}}',
    '.kmzSGQuizPanel{position:sticky;top:12px}',
    '.kmzSGQuizBody{display:flex;flex-direction:column;gap:10px}',
    '.kmzSGQuizPromptBox{display:flex;align-items:center;justify-content:space-between;gap:10px;background:#0d1526;border:1px solid #4c6494;border-radius:12px;padding:14px}',
    '.kmzSGQuizPromptWord{font-size:24px;font-weight:900;color:#fff;line-height:1.35}',
    '.kmzSGOptBtn.isHitOpt{background:#14532d!important;color:#bbf7d0!important;border-color:#22c55e!important;font-weight:900}',
    '.kmzSGOptBtn.isMissOpt{background:#5c1d1d!important;color:#fecaca!important;border-color:#ef4444!important;font-weight:900}',
    '.kmzSGCollocTag{display:inline-block;background:#1e2f4d;border:1px solid #60a5fa;color:#bfdbfe;font-size:13px;font-weight:700;padding:4px 10px;border-radius:8px}',
    '.kmzSGVocabColloc{color:#93c5fd;font-size:13px;font-weight:700;margin-top:3px}',
    '.kmzSGReadyBar{border:2px solid #22c55e;background:#0f211b}',
    '.kmzSGReadSplit{display:grid;grid-template-columns:1.05fr .95fr;gap:14px;align-items:start}',
    '@media(max-width:900px){.kmzSGReadSplit{grid-template-columns:1fr}}',
    '.kmzSGStickyPane{position:sticky;top:10px}',
    '@media(max-width:900px){.kmzSGStickyPane{position:static}}',
    '.kmzSGDualPassScroll{max-height:72vh;overflow-y:auto}',
    '@media(max-width:900px){.kmzSGDualPassScroll{max-height:none}}',
    '.kmzSGRefSent{border-radius:6px;padding:2px 3px;transition:background .2s}',
    '.kmzSGRefSent.isEvHighlight{background:#fef08a!important;color:#0f172a!important;font-weight:700;box-shadow:0 0 0 2px #eab308}',
    '.kmzSGRefSent.isEvHighlight .kmzSGClickWord{color:#0f172a!important}',
    '.kmzSGRefSent.isEvHighlight .kmzSGClickWord.isScope{color:#1e3a8a!important;border-bottom-color:#2563eb!important}',
    '.kmzSGRefSent.isEvHighlight .kmzSGSentId{background:#0f172a;color:#fef08a}',
    '.kmzSGSentId{display:inline-block;font-size:11px;font-weight:900;background:#1e2e4d;color:#93c5fd;padding:0 5px;border-radius:5px;margin-right:4px;vertical-align:middle}',
    '.kmzSGSentZhBlock{display:block;font-size:13px;font-weight:400;line-height:1.55;color:#cbd5e1;background:#0e1a2e;border-left:3px solid #60a5fa;padding:4px 8px;margin:4px 0 8px;border-radius:4px}',
    '.kmzSGDualQList{display:flex;flex-direction:column;gap:12px}',
    '.kmzSGReviewQCard{background:#0d1628;border:2px solid #334155;border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:10px;cursor:pointer;transition:border-color .15s}',
    '.kmzSGReviewQCard.isMiss{border-color:#7f2d2d}',
    '.kmzSGReviewQCard.isHit{border-color:#1f4e37}',
    '.kmzSGReviewQCard.isFocusedQ{border-color:#ffe2a0!important;box-shadow:0 0 0 2px rgba(255,226,160,.25)}',
    '.kmzSGQuoteZh{font-size:13px;color:#cbd5e1;line-height:1.55}',
    '.kmzSGQuoteSyntax{font-size:13px;color:#7dd3fc;background:#0a1c2e;border:1px dashed #38bdf8;padding:6px 8px;border-radius:6px;line-height:1.5}',
    '.kmzSGCode{background:#0b1220;border:1px solid #22c55e;color:#86efac;padding:10px 12px;border-radius:8px;overflow-x:auto;font-size:13px;margin:0}',
    '.kmzG1Window{position:fixed;inset:0;z-index:9999;background:var(--bg,#0d1526);color:var(--ink,#f4f7ff);overflow:auto;padding:18px}',
    '.kmzG1Inner{max-width:1180px;margin:0 auto;display:grid;gap:16px}',
    '.kmzG1Bar{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding-bottom:6px;border-bottom:1px solid var(--line,rgba(148,163,184,.25))}',
    '.kmzG1NavBtn{min-height:42px;padding:8px 16px;border-radius:8px;border:1px solid var(--line,#4a6085);background:var(--panel-2,#1a2740);color:var(--ink,#f4f7ff);font:inherit;font-size:15px;font-weight:700;cursor:pointer}',
    '.kmzG1NavBtn:hover{border-color:var(--teal,#7dd3fc);background:var(--teal-soft,rgba(125,211,252,.12))}',
    '.kmzG1Heading{margin:0;font-size:22px;font-weight:800;color:var(--ink,#f4f7ff);line-height:1.35}',
    '.kmzG1StudentChip{margin-left:auto;font-size:14px;font-weight:800;color:#ffe2a0}',
    '.kmzG1Body{display:grid;gap:14px}',
    '.kmzG1FolderGrid{display:grid;grid-template-columns:1fr;gap:10px}',
    '.kmzG1FolderItem{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:54px;padding:12px 18px;text-align:left!important;font-size:17px;font-weight:800;border-radius:8px;border:1px solid var(--line,#4a6085);background:var(--panel-2,#1a2740);color:var(--ink,#f4f7ff);cursor:pointer;transition:border-color .15s,background .15s}',
    '.kmzG1FolderLabel{min-width:0}',
    '.kmzG1FolderPassTag{flex:0 0 auto;font-size:13px;font-weight:800;color:#86efac;background:rgba(34,197,94,.14);border:1px solid rgba(34,197,94,.45);border-radius:999px;padding:3px 10px;white-space:nowrap}',
    '.kmzG1FolderPassTag.isVocabOnly{color:#7dd3fc;background:rgba(125,211,252,.12);border-color:rgba(125,211,252,.4)}',
    '.kmzG1QuizActionBar{display:flex;flex-wrap:wrap;align-items:center;gap:10px}',
    '.kmzG1StartQuizBtn{min-height:46px;padding:10px 20px;border-radius:8px;border:1px solid var(--teal,#7dd3fc);background:var(--teal-soft,rgba(125,211,252,.16));color:var(--ink,#f4f7ff);font:inherit;font-size:16px;font-weight:800;cursor:pointer;transition:background .15s,border-color .15s}',
    '.kmzG1StartQuizBtn:hover{background:rgba(125,211,252,.26)}',
    '.kmzG1EnterReadBtn{min-height:46px;padding:10px 20px;border-radius:8px;border:1px solid #22c55e;background:rgba(34,197,94,.2);color:#dcfce7;font:inherit;font-size:16px;font-weight:800;cursor:pointer;transition:background .15s}',
    '.kmzG1EnterReadBtn:hover:not(:disabled){background:rgba(34,197,94,.32)}',
    '.kmzG1EnterReadBtn:disabled{opacity:.45;cursor:not-allowed}',
    '.kmzG1BarReadBtn{margin-left:auto;min-height:40px;padding:6px 14px;font-size:15px}',
    '.kmzG1Window,.kmzG1Window *{box-sizing:border-box}',
    '.kmzG1Window.isReadingMode{height:100vh;height:100dvh;overflow:hidden;display:flex;flex-direction:column;padding:8px 12px 10px}',
    '.kmzG1Window.isReadingMode .kmzG1Inner{flex:1 1 auto;min-height:0;min-width:0;display:flex;flex-direction:column;gap:8px;max-width:1240px;width:100%}',
    '.kmzG1Window.isReadingMode .kmzG1Bar{position:relative;flex:0 0 auto;flex-wrap:wrap;gap:6px;padding-bottom:6px;min-width:0;width:100%}',
    '.kmzG1Window.isReadingMode .kmzG1NavBtn{flex:0 0 auto;white-space:nowrap;min-height:32px;padding:4px 10px;font-size:13px}',
    '.kmzG1ReadNumChip{margin-left:auto;flex:0 0 auto;white-space:nowrap;min-height:32px;padding:4px 10px;border-radius:8px;border:1px solid transparent;background:transparent;color:var(--muted,#cbd5e1);font:inherit;font-size:14px;font-weight:800;cursor:pointer}',
    '.kmzG1ReadNumChip:hover{color:var(--ink,#f4f7ff);border-color:var(--line,#4a6085)}',
    '.kmzG1TitlePop{position:absolute;top:calc(100% + 4px);right:0;z-index:20;max-width:min(92vw,460px);padding:8px 12px;border-radius:8px;border:1px solid var(--line,#4a6085);background:var(--panel-2,#1a2740);color:var(--ink,#f4f7ff);font-size:14px;font-weight:700;line-height:1.45;box-shadow:0 10px 28px rgba(0,0,0,.45)}',
    '.kmzG1ReadPassage .relatedWordWrap{white-space:nowrap}',
    '.kmzG1Window.isReadingMode .kmzG1Body{flex:1 1 auto;min-height:0;min-width:0;display:flex;flex-direction:column;overflow:hidden}',
    '.kmzG1ReadLayout{flex:1 1 auto;min-height:0;min-width:0;width:100%;display:grid;grid-template-columns:minmax(0,1.12fr) minmax(0,.88fr);grid-template-rows:minmax(0,1fr);gap:12px}',
    '.kmzG1ReadPassage{height:100%;min-height:0;min-width:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;display:grid;gap:12px;align-content:start;padding:14px 16px!important}',
    '.kmzG1ReadPassage .relatedWord{border-bottom:0!important;text-decoration:none!important;color:inherit!important;background:transparent!important;box-shadow:none!important;padding:0!important;font:inherit!important;line-height:inherit!important}',
    '.kmzG1ReadPassage .relatedWord:hover,.kmzG1ReadPassage .relatedWord:focus{border-bottom:0!important;background:transparent!important;color:inherit!important;box-shadow:none!important;outline:none!important}',
    '@media(hover:hover) and (pointer:fine){.kmzG1ReadPassage .relatedWord:hover{background:rgba(125,211,252,.16)!important;border-radius:3px}}',
    '.kmzG1ReadEnTitle{margin:0;font-size:19px;font-weight:900;color:var(--ink,#f4f7ff);line-height:1.35}',
    '.kmzG1ReadPara{margin:0;font-size:17px;line-height:1.8;color:var(--ink,#f4f7ff)}',
    '.kmzG1ReadQuestions{height:100%;min-height:0;min-width:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;display:grid;gap:10px;align-content:start;padding:10px 12px!important}',
    '.kmzG1QTabs{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding-bottom:6px;border-bottom:1px solid rgba(148,163,184,.22)}',
    '.kmzG1QTab{position:relative;min-height:32px!important;min-width:40px;padding:4px 11px!important;border-radius:8px!important;border:1px solid var(--line,#4a6085)!important;background:rgba(15,23,42,.72)!important;color:#cbd5e1!important;font:inherit;font-size:13.5px!important;font-weight:800!important;line-height:1.2!important;cursor:pointer;box-shadow:none!important;-webkit-tap-highlight-color:transparent;transition:background .15s,border-color .15s,color .15s}',
    '.kmzG1QTab.isAnswered{border-color:rgba(125,211,252,.55)!important;background:rgba(56,189,248,.16)!important;color:#e0f2fe!important}',
    '.kmzG1QTab.isHit{border-color:rgba(34,197,94,.55)!important;background:rgba(34,197,94,.16)!important;color:#bbf7d0!important}',
    '.kmzG1QTab.isMiss{border-color:rgba(244,63,94,.55)!important;background:rgba(244,63,94,.16)!important;color:#fecdd3!important}',
    '.kmzG1QTab.isVocabTab{padding:4px 12px!important}',
    '.kmzG1QTab.isNeedSelf::after{content:"";position:absolute;top:-3px;right:-3px;width:9px;height:9px;border-radius:999px;background:#fbbf24;border:1.5px solid #0d1526}',
    '.kmzG1QTab.isActive,.kmzG1QTab.isActive:hover{border-color:#ffffff!important;background:#f8fafc!important;color:#0f172a!important;box-shadow:0 0 0 2px rgba(255,255,255,.28)!important}',
    '.kmzG1ReadQItem{min-width:0;display:grid;gap:7px}',
    '.kmzG1ReadQStem{margin:0;font-size:15px;font-weight:800;line-height:1.4;color:var(--ink,#f4f7ff)}',
    '.kmzG1ReadQOpts{display:grid;gap:5px}',
    '.kmzG1SentSpan{border-radius:5px;padding:1px 2px;transition:background .2s,box-shadow .2s}',
    '.kmzG1SentSpan.isHlCorrect{background:rgba(34,197,94,.28)!important;box-shadow:0 0 0 1px rgba(74,222,128,.6)}',
    '.kmzG1SentSpan.isHlConflict{background:rgba(244,63,94,.28)!important;box-shadow:0 0 0 1px rgba(251,113,133,.6)}',
    '.kmzG1SentSpan.isHlTrueFact{background:rgba(56,189,248,.26)!important;box-shadow:0 0 0 1px rgba(125,211,252,.6)}',
    '.kmzG1StepBadge{display:inline-block;margin-right:4px;padding:0 5px;border-radius:999px;background:#22c55e;color:#052e16;font-size:12px;font-weight:900;line-height:1.45;vertical-align:1px}',
    '.kmzG1SentZhBtn{display:inline-flex;align-items:center;justify-content:center;margin-left:4px;min-height:0!important;height:20px;padding:0 5px!important;border-radius:4px!important;border:1px solid rgba(148,163,184,.45)!important;background:rgba(30,41,59,.8)!important;color:#93c5fd!important;font:inherit;font-size:11px!important;font-weight:800!important;line-height:1!important;vertical-align:2px;cursor:pointer;box-shadow:none!important}',
    '.kmzG1SentZhBtn:hover{border-color:#7dd3fc!important;color:#e0f2fe!important;background:rgba(56,189,248,.22)!important}',
    '.kmzG1SentOverlay{z-index:10060!important}',
    '.kmzG1SentDialog{width:min(660px,100%)!important;max-height:86dvh;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:15px 16px!important;gap:10px!important}',
    '.kmzG1SentDialogTag{margin-right:auto;font-size:13px;font-weight:800;color:var(--teal,#7dd3fc)}',
    '.kmzG1SentToolbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}',
    '.kmzG1SentLegend{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:12px;font-weight:700;color:#cbd5e1}',
    '.kmzG1SentLegendItem{display:inline-flex;align-items:center;gap:4px}',
    '.kmzG1SentLegendDot{display:inline-block;width:9px;height:9px;border-radius:2px}',
    '.kmzG1SentLegendDot.is-s{background:#38bdf8}',
    '.kmzG1SentLegendDot.is-v{background:#facc15}',
    '.kmzG1SentLegendDot.is-noun{background:#c084fc}',
    '.kmzG1SentLegendDot.is-adj{background:#4ade80}',
    '.kmzG1SentLegendDot.is-adv{background:#94a3b8}',
    '.kmzG1SkelToggle{min-height:0!important;padding:4px 11px!important;border-radius:999px!important;border:1px solid rgba(148,163,184,.55)!important;background:rgba(30,41,59,.85)!important;color:#e2e8f0!important;font:inherit;font-size:12px!important;font-weight:800!important;line-height:1.3!important;cursor:pointer;box-shadow:none!important;-webkit-tap-highlight-color:transparent}',
    '.kmzG1SkelToggle:hover,.kmzG1SkelToggle:focus{border-color:#cbd5e1!important;background:rgba(148,163,184,.2)!important;color:#ffffff!important;outline:none!important}',
    '.kmzG1SkelToggle.isActive,.kmzG1SkelToggle.isActive:hover,.kmzG1SkelToggle.isActive:focus{border-color:#ffffff!important;background:rgba(255,255,255,.18)!important;color:#ffffff!important}',
    '.kmzG1SentDialogEn{margin:0;font-size:16px;line-height:1.65;color:var(--ink,#f4f7ff);font-weight:600;padding:10px 12px;border-radius:10px;background:rgba(15,23,42,.62);border:1px solid var(--line,#4a6085)}',
    '.kmzG1SentDialogEn.isAnnotated{font-size:16px;line-height:2.15;font-weight:500;word-break:normal;overflow-wrap:break-word}',
    '.kmzG1ChunkMod{color:#cbd5e1;transition:opacity .2s ease}',
    '.kmzG1SentDialogEn.isSkeletonOnly .kmzG1ChunkMod,.kmzG1SentDialogZh.isSkeletonOnly .kmzG1ChunkMod,.kmzG1SentDialogEn.isSkeletonOnly .kmzG1FamAdj,.kmzG1SentDialogZh.isSkeletonOnly .kmzG1FamAdj,.kmzG1SentDialogEn.isSkeletonOnly .kmzG1FamAdv,.kmzG1SentDialogZh.isSkeletonOnly .kmzG1FamAdv{opacity:.18}',
    '.kmzG1SentDialogEn.isSkeletonOnly .kmzG1Fam.isSelected,.kmzG1SentDialogZh.isSkeletonOnly .kmzG1Fam.isSelected{opacity:1!important}',
    '.kmzG1SentDialogZh.isAnnotatedZh{line-height:1.9}',
    '.kmzG1RubyChip{display:inline-flex;flex-direction:column;align-items:flex-start;vertical-align:bottom;line-height:1.2;margin:1px 1px}',
    '.kmzG1RubyTag{font-size:11px;font-weight:900;line-height:1.05;margin-bottom:2px;white-space:nowrap}',
    '.kmzG1RubyTag.is-s{color:#38bdf8}',
    '.kmzG1RubyTag.is-v{color:#facc15}',
    '.kmzG1Chunk{font-weight:700;border-radius:4px;padding:1px 4px;line-height:1.35;transition:box-shadow .18s ease,background .18s ease}',
    '.kmzG1Chunk.is-s{color:#e0f2fe;background:rgba(56,189,248,.18);border-bottom:2px solid #38bdf8}',
    '.kmzG1Chunk.is-v{color:#fef9c3;background:rgba(250,204,21,.18);border-bottom:2px solid #facc15}',
    '.kmzG1Chunk.is-conn{color:#f8fafc;background:transparent;border:1.5px solid rgba(226,232,240,.75);border-radius:999px;padding:0 7px;font-weight:800}',
    '.kmzG1ZhMark{border-radius:4px;padding:1px 3px;margin:0 1px;box-decoration-break:clone;-webkit-box-decoration-break:clone;transition:box-shadow .18s ease,background .18s ease}',
    '.kmzG1ZhMark.is-s{color:#e0f2fe;background:rgba(56,189,248,.18);border-bottom:2px solid #38bdf8;font-weight:700}',
    '.kmzG1ZhMark.is-v{color:#fef9c3;background:rgba(250,204,21,.18);border-bottom:2px solid #facc15;font-weight:700}',
    '.kmzG1ZhMark.is-conn{color:#f8fafc;background:transparent;border:1.5px solid rgba(226,232,240,.72);border-radius:999px;padding:0 5px;font-weight:800}',
    '.kmzG1Fam{display:inline;border-radius:5px;padding:1px 4px;cursor:pointer;box-decoration-break:clone;-webkit-box-decoration-break:clone;transition:opacity .2s ease,background .18s ease,box-shadow .18s ease;-webkit-tap-highlight-color:transparent}',
    '.kmzG1FamNoun{background:rgba(192,132,252,.17);border-bottom:2px solid #c084fc;color:#f5f3ff}',
    '.kmzG1FamAdj{background:rgba(74,222,128,.14);border-bottom:1.5px dashed #4ade80;color:#ecfdf5}',
    '.kmzG1FamAdv{background:rgba(148,163,184,.15);border-bottom:1.5px dotted #94a3b8;color:#e2e8f0}',
    '.kmzG1FamNoun.isSelected{background:rgba(192,132,252,.3);box-shadow:0 0 0 1.5px #c084fc}',
    '.kmzG1FamAdj.isSelected{background:rgba(74,222,128,.26);box-shadow:0 0 0 1.5px #4ade80}',
    '.kmzG1FamAdv.isSelected{background:rgba(148,163,184,.28);box-shadow:0 0 0 1.5px #cbd5e1}',
    '.kmzG1MiniPill{display:inline-block;font-size:11px;font-weight:900;line-height:1.25;padding:0 5px;margin-right:4px;border-radius:4px;vertical-align:1px;letter-spacing:.01em}',
    '.kmzG1MiniPill.is-noun{background:#c084fc;color:#2e1065}',
    '.kmzG1MiniPill.is-noun.is-subj{background:#38bdf8;color:#082f49}',
    '.kmzG1MiniPill.is-adj{background:#4ade80;color:#052e16}',
    '.kmzG1MiniPill.is-adv{background:#94a3b8;color:#0f172a}',
    '.kmzG1GapBadge{display:inline-block;font-size:11px;font-weight:800;line-height:1.2;padding:0 4px;margin:0 3px;border-radius:4px;vertical-align:1px;border:1px dashed #ef4444;color:#fecaca;background:rgba(239,68,68,.24)}',
    '.kmzG1GapBadge.isClickable{cursor:pointer}',
    '.kmzG1HostTarget{border-radius:4px;padding:0 3px;transition:box-shadow .18s ease,background .18s ease,color .18s ease}',
    '.isHostLit-noun,.isHostLit-adj,.isHostLit-adv{box-shadow:0 0 0 2px #ffffff,0 0 12px rgba(255,255,255,.5)!important;background:#ffffff!important;color:#0b1324!important;border-color:#ffffff!important;border-radius:5px;padding:0 5px!important;font-weight:900!important}',
    '.kmzG1GrammarTipCard{display:grid;gap:4px;padding:9px 11px;border-radius:8px;border:1px solid var(--line,#4a6085);background:#0f192d;font-size:13.5px;line-height:1.55;color:#f1f5f9}',
    '.kmzG1GrammarTipCard.isHidden{display:none}',
    '.kmzG1GrammarTipCard.is-noun{border-color:rgba(192,132,252,.65);background:rgba(88,28,135,.22)}',
    '.kmzG1GrammarTipCard.is-adj{border-color:rgba(74,222,128,.65);background:rgba(6,78,59,.24)}',
    '.kmzG1GrammarTipCard.is-adv{border-color:rgba(148,163,184,.65);background:rgba(51,65,85,.35)}',
    '.kmzG1GrammarTipTitle{font-size:13px;font-weight:900;color:#fff}',
    '.kmzG1GrammarTipCard.is-noun .kmzG1GrammarTipTitle{color:#e9d5ff}',
    '.kmzG1GrammarTipCard.is-adj .kmzG1GrammarTipTitle{color:#bbf7d0}',
    '.kmzG1GrammarTipCard.is-adv .kmzG1GrammarTipTitle{color:#e2e8f0}',
    '.kmzG1GrammarTipBody{font-size:13.5px;color:#e2e8f0}',
    '.kmzG1SentDialogBlock{display:grid;gap:4px;padding:8px 10px;border-radius:8px;background:rgba(30,41,59,.55);border-left:3px solid #7dd3fc}',
    '.kmzG1SentDialogBlock.isSyntax{border-left-color:#fbbf24}',
    '.kmzG1SentLabelRow{display:flex;align-items:center;justify-content:space-between;gap:8px}',
    '.kmzG1TapHint{font-size:11.5px;font-weight:700;color:#94a3b8}',
    '.kmzG1SentDialogLabel{font-size:12px;font-weight:800;color:var(--muted,#94a3b8)}',
    '.kmzG1SentDialogZh,.kmzG1SentDialogSyn{margin:0;font-size:15px;line-height:1.6;color:var(--ink,#f4f7ff)}',
    '.kmzG1ReviewBanner{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px;padding:7px 10px;border-radius:8px;background:rgba(30,41,59,.75);border:1px solid var(--line,#4a6085);font-size:13px;color:var(--muted,#cbd5e1)}',
    '.kmzG1ReviewBanner strong{font-size:15px;color:#86efac}',
    '.kmzG1ReadQStemRow{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}',
    '.kmzG1QMark{flex:0 0 auto;font-size:14px;font-weight:900;padding:1px 7px;border-radius:999px}',
    '.kmzG1QMark.isHit{color:#86efac;background:rgba(34,197,94,.16)}',
    '.kmzG1QMark.isMiss{color:#fda4af;background:rgba(244,63,94,.16)}',
    '.kmzG1ReadQOptWrap{display:grid;gap:4px}',
    '.kmzG1ReadQOpt{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;text-align:left;min-height:0!important;padding:6px 10px!important;font:inherit;font-size:15px!important;font-weight:600!important;line-height:1.35!important;border-radius:6px!important;border:1px solid var(--line,#4a6085);background:var(--panel-2,#1a2740);color:var(--ink,#f4f7ff);cursor:pointer;box-shadow:none;-webkit-tap-highlight-color:transparent}',
    '.kmzG1ReadQOptBody{flex:1 1 auto;min-width:0}',
    '.kmzG1OptUserTag{flex:0 0 auto;font-size:11px;font-weight:800;padding:1px 6px;border-radius:999px;white-space:nowrap}',
    '.kmzG1OptUserTag.isWrong{background:rgba(244,63,94,.28);color:#fecdd3}',
    '.kmzG1OptUserTag.isRight{background:rgba(34,197,94,.28);color:#bbf7d0}',
    '.kmzG1ReadQOpt.isInspecting,.kmzG1ReadQOpt.isInspecting:hover,.kmzG1ReadQOpt.isInspecting:focus{box-shadow:0 0 0 2px #ffe08a!important}',
    '.kmzG1OptExplain{display:grid;gap:6px;margin:2px 0 4px;padding:10px 12px;border-radius:8px;background:#f8fafc;border:1px solid #cbd5e1;border-left:4px solid #64748b;box-shadow:0 6px 16px rgba(0,0,0,.32);font-size:14px;line-height:1.6;color:#0f172a}',
    '.kmzG1OptExplain.is-correct{background:#f0fdf4;border-color:#86efac;border-left-color:#16a34a}',
    '.kmzG1OptExplain.is-conflict{background:#fff1f2;border-color:#fda4af;border-left-color:#e11d48}',
    '.kmzG1OptExplain.is-true_fact{background:#f0f9ff;border-color:#7dd3fc;border-left-color:#0284c7}',
    '.kmzG1OptExplain.is-unmentioned{background:#f8fafc;border-color:#cbd5e1;border-left-color:#64748b}',
    '.kmzG1OptExpTag{font-size:12.5px;font-weight:900;color:#475569}',
    '.kmzG1OptExplain.is-correct .kmzG1OptExpTag{color:#15803d}',
    '.kmzG1OptExplain.is-conflict .kmzG1OptExpTag{color:#be123c}',
    '.kmzG1OptExplain.is-true_fact .kmzG1OptExpTag{color:#0369a1}',
    '.kmzG1OptExpTip{font-size:13px;font-weight:800;color:#92400e;background:#fef3c7;border-radius:6px;padding:4px 8px}',
    '.kmzG1OptExpReason{font-size:14px;font-weight:600;color:#0f172a}',
    '.kmzG1ReadSubmitBtn.isDone{background:rgba(34,197,94,.32)!important;border-color:#4ade80!important}',
    '.kmzG1ReadQOpt:hover:not(.isSelected):not(.isCorrect):not(.isWrong),.kmzG1ReadQOpt:focus:not(.isSelected):not(.isCorrect):not(.isWrong){border-color:var(--line,#4a6085)!important;background:var(--panel-2,#1a2740)!important;color:var(--ink,#f4f7ff)!important;box-shadow:none!important;outline:none!important}',
    '.kmzG1ReadQOpt.isSelected,.kmzG1ReadQOpt.isSelected:hover,.kmzG1ReadQOpt.isSelected:focus{border-color:#7dd3fc!important;background:rgba(125,211,252,.24)!important;color:#f8fafc!important;box-shadow:inset 0 0 0 1px rgba(125,211,252,.55)!important;outline:none!important}',
    '.kmzG1ReadQOpt.isCorrect,.kmzG1ReadQOpt.isCorrect:hover{border-color:#22c55e!important;background:rgba(34,197,94,.2)!important;color:#dcfce7!important;box-shadow:none!important}',
    '.kmzG1ReadQOpt.isWrong,.kmzG1ReadQOpt.isWrong:hover{border-color:#f43f5e!important;background:rgba(244,63,94,.2)!important;color:#ffe4e6!important;box-shadow:none!important}',
    '.kmzG1ReadQOpt:disabled{cursor:default}',
    '.kmzG1ReadFooter{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding-top:8px;border-top:1px solid rgba(148,163,184,.2)}',
    '.kmzG1ReadNavGroup{display:flex;align-items:center;gap:6px}',
    '.kmzG1ReadNavGroup .kmzG1NavBtn:disabled{opacity:.38;cursor:not-allowed}',
    '.kmzG1SelfCheck{display:grid;gap:7px;margin-top:8px;padding:9px 10px;border:1px solid #4c6494;border-radius:10px;background:rgba(15,23,42,.48)}',
    '.kmzG1SelfCheck.isVocab{margin:8px 0}',
    '.kmzG1SelfCheckHead{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:6px}',
    '.kmzG1SelfCheckTitle{font-size:13.5px;font-weight:800;color:#fde68a}',
    '.kmzG1SelfCheckHint{font-size:12px;font-weight:600;color:#94a3b8}',
    '.kmzG1SelfCheckRow{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
    '.kmzG1SelfBtn{min-height:34px!important;padding:5px 11px!important;border-radius:8px!important;border:1px solid #64748b!important;background:#1b2944!important;color:#f8fafc!important;font-size:13.5px!important;font-weight:700!important;cursor:pointer}',
    '.kmzG1SelfBtn.isOkChoice.isOn{border-color:#4ade80!important;background:rgba(34,197,94,.24)!important;color:#dcfce7!important}',
    '.kmzG1SelfBtn.isHelpChoice.isOn{border-color:#fb7185!important;background:rgba(244,63,94,.24)!important;color:#ffe4e6!important}',
    '.kmzG1WrongChipRow{display:flex;flex-wrap:wrap;gap:6px}',
    '.kmzG1WrongChip{min-height:0!important;padding:3px 9px!important;border-radius:999px!important;border:1px solid rgba(251,113,133,.55)!important;background:rgba(244,63,94,.14)!important;color:#fecdd3!important;font:inherit;font-size:13px!important;font-weight:700!important;cursor:pointer}',
    '.kmzG1PendingBanner{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:10px;border:1px solid rgba(251,191,36,.55);background:rgba(251,191,36,.12);color:#fef3c7;font-size:14px;font-weight:700}',
    '.kmzG1PendingGoBtn{min-height:32px!important;padding:4px 12px!important;font-size:13px!important}',
    '.kmzG1FolderItem.isReviewPending{border-color:#fbbf24;background:rgba(251,191,36,.10)}',
    '.kmzG1FolderPassTag.isNeedReview{background:rgba(251,191,36,.2);border-color:rgba(251,191,36,.6);color:#fde68a}',
    '.kmzSGDetailCard{display:grid;gap:8px}',
    '.kmzSGTeacherDirectWrap{display:grid;gap:10px;margin-top:12px;padding-top:12px;border-top:1px solid rgba(148,163,184,.28)}',
    '.kmzSGWrongBlock{display:grid;gap:4px;padding:8px 10px;border:1px solid #4c6494;border-radius:10px}',
    '.kmzG1ReadSubmitBtn{min-height:38px!important;padding:7px 16px!important;font-size:15px!important}',
    '@media(max-width:900px){.kmzG1Window.isReadingMode{padding:6px 8px 8px}.kmzG1Window.isReadingMode .kmzG1Inner{gap:6px}.kmzG1ReadLayout{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,3fr) minmax(0,2fr);gap:8px}.kmzG1ReadPassage{padding:10px 12px!important;gap:10px}.kmzG1ReadEnTitle{font-size:17px}.kmzG1ReadPara{font-size:16px;line-height:1.72}.kmzG1ReadQuestions{padding:8px 10px!important;gap:8px}.kmzG1ReviewBanner{padding:5px 8px;font-size:12px;gap:6px}.kmzG1QTabs{gap:5px;padding-bottom:5px}.kmzG1QTab{min-height:28px!important;min-width:34px;padding:3px 9px!important;font-size:13px!important}.kmzG1ReadQOpt{padding:5px 9px!important;font-size:15px!important;line-height:1.3!important}.kmzG1OptExplain{padding:8px 10px;font-size:13.5px}}',
    '.kmzG1QuizRuleNote{font-size:15px;font-weight:700;color:var(--ink,#f4f7ff);opacity:.9}',
    '.kmzG1QuizRuleInline{font-size:13px;font-weight:700;color:var(--teal,#7dd3fc)}',
    '.kmzG1PassBadge{font-size:14px;font-weight:800;color:#86efac;background:rgba(34,197,94,.14);border:1px solid rgba(34,197,94,.45);border-radius:999px;padding:5px 12px}',
    '.kmzG1FailBadge{font-size:14px;font-weight:700;color:#fda4af;background:rgba(244,63,94,.12);border:1px solid rgba(244,63,94,.4);border-radius:999px;padding:5px 12px}',
    '.kmzG1QuizCard{display:grid;gap:14px;max-width:760px;width:100%;margin:0 auto}',
    '.kmzG1QuizProgRow{display:flex;justify-content:space-between;align-items:center;font-size:14px;font-weight:700;color:var(--muted,#94a3b8)}',
    '.kmzG1QuizBarWrap{height:8px;border-radius:999px;background:rgba(148,163,184,.18);overflow:hidden}',
    '.kmzG1QuizBarFill{height:100%;background:var(--teal,#7dd3fc);transition:width .25s ease}',
    '.kmzG1QuizPrompt{padding:18px 16px;border-radius:8px;border:1px solid var(--line,#4a6085);background:var(--panel-2,#1a2740)}',
    '.kmzG1QuizPromptLine{display:flex;flex-wrap:wrap;align-items:center;gap:12px}',
    '.kmzG1QuizWord{font-size:30px;font-weight:900;color:var(--ink,#f4f7ff);letter-spacing:.01em;background:transparent;border:0;padding:0;font-family:inherit}',
    '.kmzG1QuizWord.isLookupable{cursor:pointer;text-decoration:underline;text-underline-offset:4px;text-decoration-color:var(--teal,#7dd3fc)}',
    '.kmzG1QuizPos{font-size:15px;font-weight:700;color:var(--muted,#94a3b8)}',
    '.kmzG1QuizOpts{display:grid;gap:10px}',
    '.kmzG1QuizOpt{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;min-height:54px;padding:12px 16px;text-align:left;border-radius:8px;border:1px solid var(--line,#4a6085);background:var(--panel-2,#1a2740);color:var(--ink,#f4f7ff);font:inherit;font-size:17px;font-weight:700;cursor:pointer;transition:border-color .15s,background .15s;box-shadow:none;-webkit-tap-highlight-color:transparent}',
    '.kmzG1QuizOpt:hover:not(.isCorrect):not(.isWrong):not(.isSelected),.kmzG1QuizOpt:focus:not(.isCorrect):not(.isWrong):not(.isSelected),.kmzG1QuizOpt:focus-visible:not(.isCorrect):not(.isWrong):not(.isSelected){border-color:var(--line,#4a6085)!important;background:var(--panel-2,#1a2740)!important;color:var(--ink,#f4f7ff)!important;box-shadow:none!important;outline:none!important}',
    '@media(hover:hover) and (pointer:fine){.kmzG1QuizOpts:not(.isFreshQ) .kmzG1QuizOpt:hover:not(:disabled){border-color:var(--teal,#7dd3fc)!important;background:var(--teal-soft,rgba(125,211,252,.12))!important}}',
    '.kmzG1QuizOpt:disabled{cursor:default}',
    '.kmzG1QuizOpt.isCorrect{border-color:#22c55e!important;background:rgba(34,197,94,.18)!important;color:#dcfce7!important}',
    '.kmzG1QuizOpt.isWrong{border-color:#f43f5e!important;background:rgba(244,63,94,.18)!important;color:#ffe4e6!important}',
    '.kmzG1QuizOptKey{color:var(--teal,#7dd3fc);margin-right:4px}',
    '.kmzG1QuizOptEn{flex:0 0 auto;font-size:14px;font-weight:800;color:var(--muted,#cbd5e1)}',
    '.kmzG1QuizNextRow{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:10px;padding-top:4px}',
    '.kmzG1QuizResultHead{display:grid;gap:6px;text-align:center;padding:16px;border-radius:8px;border:1px solid var(--line,#4a6085);background:var(--panel-2,#1a2740)}',
    '.kmzG1QuizScoreNum{font-size:42px;font-weight:900;line-height:1.1}',
    '.kmzG1QuizScoreNum.isPass{color:#86efac}',
    '.kmzG1QuizScoreNum.isFail{color:#fda4af}',
    '.kmzG1QuizScoreSub{font-size:16px;font-weight:700;color:var(--muted,#cbd5e1)}',
    '.kmzG1QuizVerdict{font-size:17px;font-weight:800;margin-top:4px}',
    '.kmzG1QuizVerdict.isPass{color:#86efac}',
    '.kmzG1QuizVerdict.isFail{color:#fda4af}',
    '.kmzG1QuizResultBtns{display:flex;flex-wrap:wrap;justify-content:center;gap:10px}',
    '.kmzG1WrongHeading{margin:6px 0 0;font-size:16px;font-weight:800;color:#fda4af}',
    '.kmzG1WrongWordBtn{border-color:rgba(244,63,94,.55)!important}',
    '.kmzG1FolderItem.isReady:hover,.kmzG1FolderItem.isReady:focus-visible{border-color:var(--teal,#7dd3fc);background:var(--teal-soft,rgba(125,211,252,.12))}',
    '.kmzG1FolderItem.isTeacherReady{border-color:#fbbf24;background:rgba(251,191,36,.10)}',
    '.kmzG1FolderItem.isTeacherReady:hover,.kmzG1FolderItem.isTeacherReady:focus-visible{border-color:#fcd34d;background:rgba(251,191,36,.18)}',
    '.kmzG1FolderItem.isPending{opacity:.42;cursor:not-allowed}',
    '.kmzG1VocabViewer{padding:16px!important}',
    '.kmzG1RelatedOverlay{z-index:10050!important}',
    '.kmzG1RichDialog{width:min(860px,100%)!important;padding:16px 18px 18px!important;gap:10px!important}',
    '.kmzG1DialogActions{display:flex;align-items:center;flex-wrap:nowrap;justify-content:flex-end;gap:10px;min-width:0}',
    '.kmzG1Breadcrumb{display:flex;align-items:center;flex-wrap:nowrap;gap:4px;flex:1 1 auto;min-width:0;overflow-x:auto;white-space:nowrap;scrollbar-width:none;-ms-overflow-style:none;padding:2px 0}',
    '.kmzG1Breadcrumb::-webkit-scrollbar{display:none}',
    '.kmzG1CrumbBtn{flex:0 0 auto;white-space:nowrap;min-height:28px;padding:2px 9px;border-radius:6px;border:1px solid var(--line,#4a6085);background:var(--panel,#142038);color:var(--teal,#7dd3fc);font:inherit;font-size:13px;font-weight:700;line-height:1.2;cursor:pointer}',
    '.kmzG1CrumbBtn:hover{border-color:var(--teal,#7dd3fc);background:var(--teal-soft,rgba(125,211,252,.12))}',
    '.kmzG1CrumbSep{flex:0 0 auto;color:var(--muted,#94a3b8);font-size:14px;line-height:1;user-select:none;padding:0 1px}',
    '.kmzG1CrumbCurrent{flex:0 0 auto;white-space:nowrap;font-size:13px;font-weight:800;color:var(--ink,#f4f7ff);padding:2px 4px}',
    '.kmzG1CloseBtn{position:static!important;flex:0 0 auto;white-space:nowrap;min-height:34px;padding:4px 14px}',
    '.kmzG1DialogPanel{border:0!important;padding:4px 2px!important;background:transparent!important}',
    '.kmzG1DialogPanel .wordTopLine .largeStar{font-size:32px;margin-right:2px}',
    '@media(max-width:720px){.kmzG1DialogPanel{grid-template-columns:1fr!important}}'
  ].join('');
  document.head.appendChild(style);

  function restoreG1RouteIfNeeded(isInitialLoad) {
    var saved = readSavedG1Route(isInitialLoad === true);
    if (!saved) {
      if (!isInitialLoad && Date.now() - G1_BOOT_AT < 1500 && ACTIVE_G1_ROUTE) {
        ensureG1WindowAlive();
        return;
      }
      if (document.getElementById('kmz-g1-window')) closeSGWindow(false);
      return;
    }
    var g = sailNormGrade(saved.grade || (saved.id && saved.id.indexOf('G2-') === 0 ? 'g2' : 'g1'));
    var sess = currentSailStudent();
    if (loadSavedTeacherPin() && (!sess || TEACHER_PREVIEW || teacherPreviewSaved())) {
      setTeacherPreview(true);
      ACTIVE_G1_ROUTE = { grade: g, view: saved.view, id: saved.id || '' };
      G1_RESTORING = true;
      restoreG1RouteAfterProgress(saved, g);
      return;
    }
    if (!sess || sess.grade !== g || !sess.pin) {
      openSailCleanLogin(g, function () { restoreG1RouteIfNeeded(isInitialLoad); });
      return;
    }
    ACTIVE_G1_ROUTE = { grade: g, view: saved.view, id: saved.id || '' };
    G1_RESTORING = true;
    sailRefreshStudentProgress(sess).then(function (stillIn) {
      if (!stillIn || !currentSailStudent()) {
        G1_RESTORING = false;
        openSailCleanLogin(g, function () { restoreG1RouteIfNeeded(isInitialLoad); });
        return;
      }
      restoreG1RouteAfterProgress(saved, g);
    }).catch(function () {
      restoreG1RouteAfterProgress(saved, g);
    });
  }

  function restoreG1RouteAfterProgress(saved, g) {
    if (!ACTIVE_G1_ROUTE) {
      G1_RESTORING = false;
      return;
    }
    if ((g === 'g1' || g === 'g2') && saved.view === 'listening-unit' && saved.id) {
      G1_RESTORING = false;
      if (window.__KMZ_G1_LISTENING && window.__KMZ_G1_LISTENING.openUnit) {
        window.__KMZ_G1_LISTENING.openUnit(saved.id, 'replace', g);
      } else {
        openG1CleanFolders('replace', g, 'listening');
      }
      return;
    }
    if ((g === 'g1' || g === 'g2') && saved.view === 'listening') {
      G1_RESTORING = false;
      openG1CleanFolders('replace', g, 'listening');
      return;
    }
    if ((g === 'g1' || g === 'g2') && saved.view === 'reading-list') {
      G1_RESTORING = false;
      openG1CleanFolders('replace', g, 'reading');
      return;
    }
    if ((saved.view === 'article' || saved.view === 'quiz' || saved.view === 'reading') && saved.id) {
      loadG1CleanData(g).then(function (gData) {
        G1_RESTORING = false;
        if (!ACTIVE_G1_ROUTE) return;
        var found = (gData.folders || []).filter(function (f) { return f.id === saved.id && folderOpenForViewer(f); })[0];
        if (found) {
          if (saved.view === 'quiz') openG1CleanVocabQuiz(found, 'replace', false, g);
          else if (saved.view === 'reading') openG1CleanReading(found, 'replace', g);
          else openG1CleanArticleVocab(found, 'replace', g);
        } else {
          openG1CleanFolders('replace', g);
        }
      }).catch(function () { G1_RESTORING = false; });
    } else {
      G1_RESTORING = false;
      openG1CleanFolders('replace', g);
    }
  }

  window.__KMZ_SAIL_BRIDGE = {
    el: el,
    scriptBaseUrl: scriptBaseUrl,
    dataVer: function () { return DATA_VER; },
    openG1CleanWindow: openG1CleanWindow,
    openG1CleanFolders: openG1CleanFolders,
    saveG1Route: saveG1Route,
    currentSailStudent: currentSailStudent,
    isTeacherPreview: function () { return !!TEACHER_PREVIEW; },
    saveProgress: function (student, missionId, patch) { return api.saveProgress(student, missionId, patch); },
    g1ScopedStorageKey: g1ScopedStorageKey
  };

  function onGlossReady() {
    hydrateExtraGloss();
    if (DATA) registerDataVocabIntoGloss(DATA);
    Object.keys(SAIL_CLEAN_DATA).forEach(function (gk) {
      if (SAIL_CLEAN_DATA[gk]) registerG1FallbacksIntoGloss(SAIL_CLEAN_DATA[gk], false);
    });
    mountStudyGroup();
    ensureG1WindowAlive();
  }
  loadG1CleanData('g1').catch(function () {});
  loadG1CleanData('g2').catch(function () {});
  // Capture route synchronously before Next.js hydration runs
  ACTIVE_G1_ROUTE = readSavedG1Route(true);
  new MutationObserver(function () {
    mountStudyGroup();
    ensureG1WindowAlive();
  }).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('kmz-retake-ready', onGlossReady);
  window.addEventListener('popstate', function () { restoreG1RouteIfNeeded(false); });
  window.addEventListener('hashchange', function () { restoreG1RouteIfNeeded(false); });
  onGlossReady();
  if (ACTIVE_G1_ROUTE) {
    restoreG1RouteIfNeeded(true);
    window.setTimeout(ensureG1WindowAlive, 350);
    window.setTimeout(ensureG1WindowAlive, 1000);
  }
})();
