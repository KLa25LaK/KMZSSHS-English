(function () {
  // === 老師部署 Google Apps Script 後，把「網頁應用程式 /exec 網址」貼在下方引號內，push 後全班 28 人即可自動雲端同步 ===
  var CONFIG_GAS_URL = 'https://script.google.com/macros/s/AKfycbyA2U7SUqvDfIJojd65hjVh086A-ufu6QVY0oeqq0Rnyd2XCKxXNQgufpvYkzCRM3VyLw/exec';
  var DEFAULT_TEACHER_PIN = '1153';

  var LOCAL_STATE_KEY = 'kmz-sail-demo-state-v1';
  var LOCAL_URL_KEY = 'kmz-sg-gas-url-v1';
  var SESSION_STUDENT_KEY = 'kmz-sail-student-session-v1';
  var WRONG_BOOK_KEY = 'kmz-exam3-wrongs-v1';
  var CUSTOM_FOLDERS_KEY = 'customVocabularyFolders';
  var CUSTOM_WORDS_KEY = 'customVocabularySavedWords';
  var CUSTOM_PHRASES_KEY = 'customVocabularySavedPhrases';
  var SAIL_FOLDER_PREF_KEY = 'kmz-sail-custom-folder-v1';
  var SAIL_EXTRA_GLOSS_KEY = 'kmz-sail-extra-gloss-v1';
  var DEFAULT_SAIL_FOLDER = '啟航-115上三段';

  var DATA = null;
  var activeTimer = null;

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
    return scriptBaseUrl() + 'study-group-data.json?v=20261216-sail-1';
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
    if (!mission || !mission.exam || !mission.exam.sections) return list;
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
      });
    });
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
        if (!stu || (requirePin && String(stu.pin) !== cleanPin)) {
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
  function closeSGWindow() {
    closeSGPopup();
    clearActiveTimer();
    var win = document.getElementById('kmz-sg-window');
    if (win) win.remove();
    document.body.classList.remove('kmzE3Lock');
    document.removeEventListener('keydown', onEsc);
    refreshStatusBadge();
  }

  function onEsc(e) {
    if (e.key === 'Escape') {
      if (document.getElementById('kmz-sg-popup')) closeSGPopup();
      else closeSGWindow();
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
    home.addEventListener('click', closeSGWindow);
    var heading = el('h2', '', title);
    bar.append(home, heading);
    var body = el('div', 'kmzE3WindowBody kmzSGBody');
    inner.append(bar, body);
    win.appendChild(inner);
    document.body.appendChild(win);
    render({ body: body, bar: bar, heading: heading, win: win });
  }

  // === Student Login ===
  function openStudentPortal(grade, forcePicker) {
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
    openSGWindow('英文啟航計劃｜' + (gradeInfo.icon || '') + ' ' + gradeInfo.label, function (view) {
      var loading = el('p', 'kmzSGMuted', '正在載入任務與進度...');
      view.body.appendChild(loading);
      api.getRosterAndReleases(grade).then(function (res) {
        if (!res || !res.ok) {
          loading.textContent = '連線失敗：' + ((res && res.error) || '請稍後再試');
          return;
        }
        var requirePin = res.requireStudentPin === true;
        var roster = (res.roster && res.roster.length) ? res.roster : DATA.defaultRoster[grade];
        if (!forcePicker) {
          try {
            var saved = JSON.parse(sessionStorage.getItem(SESSION_STUDENT_KEY) || 'null');
            if (saved && saved.grade === grade && saved.id && (!requirePin || saved.pin)) {
              api.loginStudent(grade, saved.id, saved.pin || '', requirePin).then(function (loginRes) {
                if (loginRes && loginRes.ok) {
                  showMissionMap(loginRes.student, loginRes.releases, loginRes.records, loginRes.usedPin || saved.pin || '');
                } else {
                  paintLogin(view, grade, roster, requirePin);
                }
              });
              return;
            }
          } catch (e) {}
          // 測試免登入模式：直接以第一位同學自動進入 15 回任務，免選座號姓名與密碼
          if (!requirePin && roster.length) {
            api.loginStudent(grade, roster[0].id, '', false).then(function (loginRes) {
              if (loginRes && loginRes.ok) {
                var activePin = loginRes.usedPin || '';
                try {
                  sessionStorage.setItem(SESSION_STUDENT_KEY, JSON.stringify({
                    grade: grade, id: loginRes.student.id, pin: activePin
                  }));
                } catch (ex) {}
                showMissionMap(loginRes.student, loginRes.releases || {}, loginRes.records || {}, activePin);
              } else {
                paintLogin(view, grade, roster, requirePin);
              }
            }).catch(function () {
              paintLogin(view, grade, roster, requirePin);
            });
            return;
          }
        }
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
        try {
          sessionStorage.setItem(SESSION_STUDENT_KEY, JSON.stringify({
            grade: grade, id: res.student.id, pin: activePin
          }));
        } catch (ex) {}
        showMissionMap(res.student, res.releases || {}, res.records || {}, activePin);
      }).catch(function () {
        submit.disabled = false;
        submit.textContent = '進入 15 回任務區';
        err.textContent = '連線失敗，請稍後再試。';
      });
    });

    card.appendChild(form);
    view.body.appendChild(card);
  }

  // === Student 15-Mission Map ===
  function showMissionMap(student, releases, records, pin) {
    if (pin) student.pin = pin;
    var gradeInfo = DATA.grades[student.grade];
    openSGWindow('英文啟航計劃・' + (gradeInfo.icon || '') + ' ' + gradeInfo.label + '｜' + student.name, function (view) {
      var switchBtn = el('button', 'kmzSGSubBtn', '切換學生');
      switchBtn.type = 'button';
      switchBtn.addEventListener('click', function () {
        try { sessionStorage.removeItem(SESSION_STUDENT_KEY); } catch (e) {}
        openStudentPortal(student.grade, true);
      });
      view.bar.appendChild(switchBtn);

      var allDone = 0;
      gradeInfo.missions.forEach(function (m) {
        var r = records[m.id];
        if (r && r.reviewDone && r.examDone && r.clearDone) allDone += 1;
      });

      var banner = el('div', 'kmzSGBanner');
      banner.appendChild(el('div', 'kmzSGBannerTitle', '👋 ' + student.seat + '號 ' + student.name + '｜' + (gradeInfo.termLabel || '115上 第三次段考') + '（已完成 ' + allDone + ' / ' + gradeInfo.missions.length + ' 回）'));
      banner.appendChild(el('div', 'kmzSGMuted', '每回三關：① 📖 背誦本回文章段考單字並驗收 → ② ✍️ 文意選填（10格）＋ 閱讀測驗（4題） → ③ 🔍 原文底線彈跳解析・點星同步進首頁「自訂單字區」'));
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
        top.appendChild(el('span', 'kmzSGPill', 'W' + m.week + ' · ' + m.dayTag));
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

        var lights = el('div', 'kmzSGLights');
        lights.appendChild(el('span', 'kmzSGLight' + (rec.reviewDone ? ' isDone' : ''),
          '📖 單字 ' + (rec.reviewDone ? '✅' : '⬜')));
        lights.appendChild(el('span', 'kmzSGLight' + (rec.examDone ? ' isDone' : ''),
          '✍️ 實戰 ' + (rec.examDone ? (rec.examScore + '分') : '⬜')));
        lights.appendChild(el('span', 'kmzSGLight' + (rec.clearDone ? ' isDone' : ''),
          '🔍 檢討 ' + (rec.clearDone ? '✅' : '⬜')));
        card.appendChild(lights);

        var btn = el('button', canEnter ? 'kmzSGPrimaryBtn' : 'kmzSGDisabledBtn',
          !openInfo.open ? '尚未開放' : (!m.ready ? '題目建置中（敬請期待）' : (rec.clearDone ? '查看／複習本回' : (rec.examDone ? '繼續第 3 關：深度檢討' : (rec.reviewDone ? '進入第 2 關：文意選填＋閱測' : '開始第 1 關：背誦單字')))));
        btn.type = 'button';
        btn.disabled = !canEnter;
        if (canEnter) {
          btn.addEventListener('click', function () {
            openMission(student, m, rec, false, function (updatedRec) {
              if (updatedRec) records[m.id] = updatedRec;
              showMissionMap(student, releases, records, pin);
            });
          });
        }
        card.appendChild(btn);
        grid.appendChild(card);
      });
      view.body.appendChild(grid);
    });
  }

  // === Mission Runner: 3 Stages (單字背誦 → 文意選填＋閱讀測驗 → 四維深度檢討) ===
  function openMission(student, mission, initialRecord, isTeacherPreview, onBack) {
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
  function openTeacherAdmin() {
    if (!DATA) return;
    openSGWindow('教師後台｜進度監控與開放控制', function (view) {
      var card = el('div', 'kmzSGCard');
      card.appendChild(el('h3', '', '🔐 教師身分驗證'));
      card.appendChild(el('p', 'kmzSGMuted', '請輸入教師密碼以進入後台管理進度與任務開放。'));
      var form = el('form', 'kmzSGLoginForm');
      var inp = el('input', 'kmzSGInput');
      inp.type = 'password';
      inp.placeholder = '請輸入教師密碼';
      var err = el('p', 'kmzSGError', '');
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
          renderAdminDashboard(pin, 'g1', 'matrix', res);
        }).catch(function () {
          btn.disabled = false;
          btn.textContent = '進入教師後台';
          err.textContent = '連線失敗，請確認試算表網址是否正確。';
        });
      });
      card.appendChild(form);
      view.body.appendChild(card);
    });
  }

  function renderAdminDashboard(pin, grade, activeTab, stateData) {
    var gradeInfo = DATA.grades[grade];
    openSGWindow('英文啟航計劃・教師後台｜' + (gradeInfo.icon || '') + ' ' + gradeInfo.label, function (view) {
      var g1Btn = el('button', 'kmzSGSubBtn' + (grade === 'g1' ? ' isOn' : ''), '⛵ 高一起航');
      var g2Btn = el('button', 'kmzSGSubBtn' + (grade === 'g2' ? ' isOn' : ''), '🌊 高二破浪');
      var g3Btn = el('button', 'kmzSGSubBtn' + (grade === 'g3' ? ' isOn' : ''), '🏝️ 高三登岸');
      var refBtn = el('button', 'kmzSGSubBtn', '🔄 重新同步');
      g1Btn.type = g2Btn.type = g3Btn.type = refBtn.type = 'button';

      function reload(nextGrade, nextTab) {
        api.adminFetch(pin, nextGrade).then(function (res) {
          if (res && res.ok) renderAdminDashboard(pin, nextGrade, nextTab || activeTab, res);
        });
      }
      g1Btn.addEventListener('click', function () { reload('g1', activeTab); });
      g2Btn.addEventListener('click', function () { reload('g2', activeTab); });
      g3Btn.addEventListener('click', function () { reload('g3', activeTab); });
      refBtn.addEventListener('click', function () { reload(grade, activeTab); });
      view.bar.append(g1Btn, g2Btn, g3Btn, refBtn);

      var tabs = el('div', 'kmzSGAdminTabs');
      [
        { id: 'matrix', label: '📊 全組進度總表' },
        { id: 'analytics', label: '🔥 錯題・不熟字・講評' },
        { id: 'release', label: '🔓 任務開放控制' },
        { id: 'sheets', label: '☁️ Google 試算表連線' }
      ].forEach(function (t) {
        var b = el('button', 'kmzSGTabBtn' + (activeTab === t.id ? ' isOn' : ''), t.label);
        b.type = 'button';
        b.addEventListener('click', function () {
          renderAdminDashboard(pin, grade, t.id, stateData);
        });
        tabs.appendChild(b);
      });
      view.body.appendChild(tabs);

      var content = el('div', '');
      view.body.appendChild(content);

      if (activeTab === 'matrix') renderAdminMatrix(content, grade, stateData);
      else if (activeTab === 'analytics') renderAdminAnalytics(content, grade, stateData);
      else if (activeTab === 'release') renderAdminRelease(content, pin, grade, stateData, function () { reload(grade, 'release'); });
      else renderAdminSheets(content, pin, function () { reload(grade, 'sheets'); });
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

    var kpis = el('div', 'kmzSGKpiGrid');
    [
      { label: '目前開放回數', val: openMissions.length + ' / 15 回' },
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
    var toggleBtn = el('button', 'kmzSGMiniBtn', '目前僅顯示已開放回次（點此切換顯示全部 15 回）');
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
        hr.appendChild(el('th', '', '第' + m.num + '回 ' + (open ? '🔓' : '🔒')));
      });
      thead.appendChild(hr);
      table.appendChild(thead);

      var tbody = document.createElement('tbody');
      roster.forEach(function (stu) {
        var tr = document.createElement('tr');
        tr.appendChild(el('th', 'isSticky', stu.seat + ' ' + stu.name));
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
      toggleBtn.textContent = showAll ? '目前顯示全部 15 回（點此只看已開放）' : '目前僅顯示已開放回次（點此切換顯示全部 15 回）';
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

    var card = el('div', 'kmzSGCard');
    card.appendChild(el('h3', '', '🔓 15 回任務開放控制（' + gradeInfo.label + '）'));
    card.appendChild(el('p', 'kmzSGMuted', '可設定「立即開放」、「鎖定」或「定時自動開放」，改完按下方「儲存開放設定」即會同步至 Google 試算表。'));

    gradeInfo.missions.forEach(function (m) {
      var cur = Object.assign({}, m.defaultRelease || { mode: 'locked', unlockAt: '' }, releases[m.id] || {});
      draft[m.id] = cur;

      var row = el('div', 'kmzSGReleaseRow');
      var info = el('div', 'kmzSGReleaseInfo');
      info.append(
        el('strong', '', m.title + (m.ready ? ' ✅' : ' （待補題目）')),
        el('small', 'kmzSGMuted', 'W' + m.week + ' · ' + m.dayTag)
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
      { grade: 'g1', icon: '⛵', title: '高一起航', sub: '同步 115上 第三次段考・15回實戰', cls: 'isG1' },
      { grade: 'g2', icon: '🌊', title: '高二破浪', sub: '同步 115上 第三次段考・15回實戰', cls: 'isG2' },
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

    panel.append(header, folders);
    anchor.insertAdjacentElement('afterend', panel);
    refreshStatusBadge();
  }

  fetch(dataUrl()).then(function (r) { return r.json(); }).then(function (json) {
    DATA = json;
    registerDataVocabIntoGloss(DATA);
    mountStudyGroup();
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

    '.kmzSGInner{max-width:980px!important}',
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
    '.kmzSGCode{background:#0b1220;border:1px solid #22c55e;color:#86efac;padding:10px 12px;border-radius:8px;overflow-x:auto;font-size:13px;margin:0}'
  ].join('');
  document.head.appendChild(style);

  function onGlossReady() {
    hydrateExtraGloss();
    if (DATA) registerDataVocabIntoGloss(DATA);
    mountStudyGroup();
  }
  new MutationObserver(mountStudyGroup).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('kmz-retake-ready', onGlossReady);
  onGlossReady();
})();
