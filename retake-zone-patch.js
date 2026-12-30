(function () {
  var WRONG_KEY = 'kmz-exam3-wrongs-v1';
  function exam3Url() {
    var scripts = document.getElementsByTagName('script');
    for (var i = 0; i < scripts.length; i++) {
      var src = scripts[i].getAttribute('src') || '';
      if (src.indexOf('retake-zone-patch.js') !== -1) return src.replace(/retake-zone-patch\.js.*$/, 'exam3-1151.json');
    }
    return 'exam3-1151.json';
  }
  function shuffle(list) {
    var copy = list.slice();
    for (var i = copy.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }
  function describeItem(item) {
    var gloss = window.__KMZ_GLOSS || {};
    if (typeof item === 'string') {
      var entry = gloss[item];
      if (!entry || !entry.meanings || !entry.meanings.length) return null;
      var word = entry.word || item;
      return { en: word, zh: entry.meanings.join('；'), pos: entry.pos || '', phr: /phr/i.test(entry.pos || '') || /\s/.test(word) };
    }
    if (!item || !item.w || !item.z) return null;
    var known = gloss[String(item.w).toLowerCase()];
    return {
      en: item.w,
      zh: item.z,
      pos: item.phr ? '片語' : ((known && known.pos) || ''),
      phr: !!item.phr
    };
  }
  function resolvePool(items) {
    var pool = [];
    items.forEach(function (item) {
      var described = describeItem(item);
      if (described) pool.push(described);
    });
    return pool;
  }
  function distractorsFor(answer, pool) {
    function usable(item) { return item !== answer && item.zh !== answer.zh && item.en !== answer.en; }
    function unique(list) {
      var seen = {};
      return list.filter(function (item) {
        if (seen[item.zh]) return false;
        seen[item.zh] = true;
        return true;
      });
    }
    var same = unique(pool.filter(function (item) { return usable(item) && item.phr === answer.phr; }));
    var source = same.length >= 3 ? same : unique(pool.filter(usable));
    return shuffle(source).slice(0, 3);
  }
  function buildQuestions(pool, countValue) {
    var usable = shuffle(pool).filter(function (item) { return distractorsFor(item, pool).length === 3; });
    var count = countValue === 'all' ? usable.length : Math.min(usable.length, Number(countValue) || 20);
    var picked = usable.slice(0, count);
    var positions = shuffle(picked.map(function (_, index) { return index % 4; }));
    return picked.map(function (answer, index) {
      var wrong = distractorsFor(answer, pool);
      var options = [];
      var cursor = 0;
      for (var slot = 0; slot < 4; slot++) {
        var source = slot === positions[index] ? answer : wrong[cursor++];
        options[slot] = { zh: source.zh, en: source.en, ok: source === answer };
      }
      return { en: answer.en, zh: answer.zh, pos: answer.pos, phr: !!answer.phr, options: options, answer: 'ABCD'[positions[index]] };
    });
  }
  function loadWrongs() {
    try {
      var list = JSON.parse(localStorage.getItem(WRONG_KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (error) { return []; }
  }
  function saveWrongs(list) {
    localStorage.setItem(WRONG_KEY, JSON.stringify(list));
  }
  function wrongKey(item) { return item.en + '\n' + item.zh; }
  function recordWrongs(setLabel, questions) {
    var map = {};
    loadWrongs().forEach(function (item) { map[wrongKey(item)] = item; });
    questions.forEach(function (question) {
      var key = wrongKey(question);
      var prev = map[key];
      map[key] = {
        en: question.en,
        zh: question.zh,
        pos: question.pos || (prev && prev.pos) || '',
        phr: !!question.phr,
        set: setLabel,
        misses: (prev ? prev.misses : 0) + 1,
        at: Date.now()
      };
    });
    var next = Object.keys(map).map(function (key) { return map[key]; });
    next.sort(function (a, b) { return b.at - a.at; });
    saveWrongs(next);
    return next;
  }
  function closeWindow() {
    var win = document.getElementById('kmz-e3-window');
    if (win) win.remove();
    document.body.classList.remove('kmzE3Lock');
    document.removeEventListener('keydown', onWindowKey);
    var zone = document.getElementById('retake-zone');
    if (zone) zone.scrollIntoView({ block: 'start' });
    var wrongBtn = document.getElementById('kmz-e3-wrongs');
    if (wrongBtn) wrongBtn.textContent = '錯題本（' + loadWrongs().length + '）';
  }
  function onWindowKey(event) {
    if (event.key === 'Escape') closeWindow();
  }
  function openWindow(title, render) {
    closeWindow();
    document.body.classList.add('kmzE3Lock');
    document.addEventListener('keydown', onWindowKey);
    var win = document.createElement('div');
    win.id = 'kmz-e3-window';
    win.className = 'kmzE3Window';
    win.setAttribute('role', 'dialog');
    win.setAttribute('aria-modal', 'true');
    var inner = document.createElement('div');
    inner.className = 'kmzE3WindowInner';
    var bar = document.createElement('div');
    bar.className = 'kmzE3WindowBar';
    var home = document.createElement('button');
    home.type = 'button';
    home.className = 'kmzE3Home';
    home.textContent = '回主頁';
    home.addEventListener('click', closeWindow);
    var heading = document.createElement('h2');
    heading.textContent = title;
    bar.append(home, heading);
    var body = document.createElement('div');
    body.className = 'kmzE3WindowBody';
    inner.append(bar, body);
    win.appendChild(inner);
    document.body.appendChild(win);
    render({ body: body, bar: bar, heading: heading });
    home.focus();
  }
  function countValue() {
    var countSel = document.getElementById('kmz-e3-count');
    return countSel ? countSel.value : '20';
  }
  function fillChoice(button, letter, option, revealed) {
    button.replaceChildren();
    var main = document.createElement('span');
    main.textContent = letter + '. ' + option.zh;
    button.appendChild(main);
    if (!revealed) return;
    button.appendChild(document.createTextNode('　'));
    var en = document.createElement('span');
    en.className = 'kmzE3OptEn';
    en.textContent = option.en;
    button.appendChild(en);
  }
  function formatScore(value) {
    var rounded = Math.round(value * 10) / 10;
    if (Math.abs(rounded - Math.round(rounded)) < 0.05) return String(Math.round(rounded));
    return rounded.toFixed(1);
  }
  function totalScore(correct, total) {
    if (!total || correct <= 0) return 0;
    if (correct >= total) return 100;
    return Math.round(correct * 1000 / total) / 10;
  }
  function showWords(title, pool, back) {
    openWindow(title + '　單字', function (view) {
      if (back) {
        var backBtn = document.createElement('button');
        backBtn.type = 'button';
        backBtn.textContent = '回這一回';
        backBtn.addEventListener('click', back);
        view.bar.appendChild(backBtn);
      }
      var filter = document.createElement('input');
      filter.className = 'kmzE3Filter';
      filter.type = 'search';
      filter.placeholder = '搜尋英文或中文';
      var count = document.createElement('p');
      var list = document.createElement('div');
      function paint() {
        var query = filter.value.trim().toLowerCase();
        var shown = pool.filter(function (item) {
          if (!query) return true;
          return (item.en + ' ' + item.zh + ' ' + item.pos).toLowerCase().indexOf(query) !== -1;
        });
        count.textContent = '共 ' + shown.length + ' / ' + pool.length + ' 項';
        list.replaceChildren();
        shown.forEach(function (item) {
          var row = document.createElement('div');
          row.className = 'kmzE3Word';
          var en = document.createElement('b');
          en.textContent = item.en;
          var pos = document.createElement('span');
          pos.className = 'pos';
          pos.textContent = item.pos || (item.phr ? '片語' : '');
          var zh = document.createElement('span');
          zh.textContent = item.zh;
          row.append(en, pos, zh);
          list.appendChild(row);
        });
      }
      filter.addEventListener('input', paint);
      view.body.append(filter, count, list);
      paint();
    });
  }
  function startQuiz(title, pool, count, back) {
    if (pool.length < 4) {
      openWindow(title, function (view) {
        var note = document.createElement('p');
        note.textContent = '這一回可用的項目不足 4 個，沒辦法組成四選一。';
        view.body.appendChild(note);
      });
      return;
    }
    var questions = buildQuestions(pool, count || '20');
    if (!questions.length) {
      openWindow(title, function (view) {
        var note = document.createElement('p');
        note.textContent = '這一回無法組成題目。';
        view.body.appendChild(note);
      });
      return;
    }
    var each = 100 / questions.length;
    var cursor = 0;
    var answers = [];
    function paintResult(view) {
      var correct = questions.filter(function (question, index) { return answers[index] === question.answer; }).length;
      var wrong = questions.filter(function (question, index) { return answers[index] !== question.answer; });
      view.heading.textContent = title + '　成績';
      view.body.replaceChildren();
      var summary = document.createElement('p');
      summary.className = 'kmzE3Score';
      summary.textContent = '得分 ' + formatScore(totalScore(correct, questions.length)) + ' / 100';
      var detail = document.createElement('p');
      detail.textContent = '答對 ' + correct + ' / ' + questions.length + '　每題 ' + formatScore(each) + ' 分';
      view.body.append(summary, detail);
      var saved = document.createElement('p');
      if (!wrong.length) {
        saved.textContent = '全部答對。';
      } else {
        try {
          recordWrongs(title, wrong);
          saved.textContent = '這次答錯的 ' + wrong.length + ' 題已記到錯題本。';
        } catch (error) {
          saved.textContent = '這次答錯 ' + wrong.length + ' 題。這台瀏覽器沒有把錯題存下來。';
        }
        var table = document.createElement('table');
        table.className = 'kmzWrongTable';
        wrong.forEach(function (question) {
          var row = document.createElement('tr');
          var head = document.createElement('th');
          head.scope = 'row';
          head.textContent = question.en;
          var cell = document.createElement('td');
          cell.textContent = question.zh;
          row.append(head, cell);
          table.appendChild(row);
        });
        view.body.appendChild(table);
      }
      view.body.appendChild(saved);
      var actions = document.createElement('div');
      actions.className = 'kmzE3WindowActions';
      var again = document.createElement('button');
      again.type = 'button';
      again.textContent = '再測一次';
      again.addEventListener('click', function () { startQuiz(title, pool, count, back); });
      var book = document.createElement('button');
      book.type = 'button';
      book.textContent = '打開錯題本';
      book.addEventListener('click', showWrongBook);
      var words = document.createElement('button');
      words.type = 'button';
      words.textContent = back ? '回這一回' : '看這一回的單字';
      words.addEventListener('click', function () { if (back) back(); else showWords(title, pool); });
      actions.append(again, book, words);
      view.body.appendChild(actions);
    }
    function paint(view) {
      if (cursor >= questions.length) return paintResult(view);
      var question = questions[cursor];
      view.heading.textContent = title + '　英選中';
      view.body.replaceChildren();
      var progress = document.createElement('p');
      progress.textContent = (cursor + 1) + ' / ' + questions.length;
      var prompt = document.createElement('p');
      prompt.className = 'kmzE3Prompt';
      prompt.textContent = question.en;
      view.body.append(progress, prompt);
      question.options.forEach(function (option, index) {
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'kmzE3Choice';
        fillChoice(button, 'ABCD'[index], option, false);
        button.addEventListener('click', function () {
          if (answers.length > cursor) return;
          answers[cursor] = 'ABCD'[index];
          Array.from(view.body.querySelectorAll('.kmzE3Choice')).forEach(function (choice, choiceIndex) {
            choice.disabled = true;
            fillChoice(choice, 'ABCD'[choiceIndex], question.options[choiceIndex], true);
            if (question.options[choiceIndex].ok) choice.classList.add('isCorrect');
            else if (choiceIndex === index) choice.classList.add('isWrong');
          });
          var correctSoFar = answers.filter(function (answer, answerIndex) { return answer === questions[answerIndex].answer; }).length;
          var earned = answers[cursor] === question.answer ? each : 0;
          var now = document.createElement('p');
          now.className = 'kmzE3Now' + (earned ? ' isHit' : ' isMiss');
          now.textContent = '這題得 ' + formatScore(earned) + ' 分　目前 ' + formatScore(totalScore(correctSoFar, questions.length)) + ' / 100';
          view.body.appendChild(now);
          var next = document.createElement('button');
          next.type = 'button';
          next.textContent = cursor + 1 === questions.length ? '看成績' : '下一題';
          next.addEventListener('click', function () { cursor += 1; paint(view); });
          view.body.appendChild(next);
        });
        view.body.appendChild(button);
      });
    }
    openWindow(title + '　英選中', paint);
  }
  function showWrongBook() {
    openWindow('錯題本', function (view) {
      function paint() {
        var items = loadWrongs();
        view.body.replaceChildren();
        var count = document.createElement('p');
        count.textContent = items.length ? '目前記下 ' + items.length + ' 題。' : '還沒有記下的錯題。考完英選中後，答錯的題會出現在這裡。';
        view.body.appendChild(count);
        if (items.length >= 4) {
          var quiz = document.createElement('button');
          quiz.type = 'button';
          quiz.textContent = '用錯題本考英選中';
          quiz.addEventListener('click', function () { startQuiz('錯題本', items, 'all', showWrongBook); });
          view.body.appendChild(quiz);
        } else if (items.length) {
          var need = document.createElement('p');
          need.textContent = '錯題要湊滿 4 個不同的意思，才能組成四選一。';
          view.body.appendChild(need);
        }
        items.forEach(function (item) {
          var row = document.createElement('div');
          row.className = 'kmzE3WrongRow';
          var en = document.createElement('b');
          en.textContent = item.en;
          var zh = document.createElement('span');
          zh.textContent = item.zh;
          var meta = document.createElement('small');
          meta.textContent = (item.set || '') + '　錯 ' + (item.misses || 1) + ' 次';
          var remove = document.createElement('button');
          remove.type = 'button';
          remove.className = 'kmzE3Remove';
          remove.textContent = '移出';
          remove.addEventListener('click', function () {
            saveWrongs(loadWrongs().filter(function (saved) { return wrongKey(saved) !== wrongKey(item); }));
            paint();
          });
          row.append(en, zh, meta, remove);
          view.body.appendChild(row);
        });
        if (items.length) {
          var clear = document.createElement('button');
          clear.type = 'button';
          clear.className = 'kmzE3Remove';
          clear.textContent = '清空錯題本';
          clear.addEventListener('click', function () {
            if (!window.confirm('要把錯題本全部清掉嗎？')) return;
            saveWrongs([]);
            paint();
          });
          view.body.appendChild(clear);
        }
      }
      paint();
    });
  }
  function setupExam3(root) {
    root.innerHTML = '<div class="kmzE3Grades"><button type="button" id="kmz-e3-g1">高一</button><button type="button" id="kmz-e3-g2">高二</button></div><p id="kmz-e3-msg"></p>';
    var msg = root.querySelector('#kmz-e3-msg');
    var data = null;
    function scopeTitle(group, set) {
      return set.label.indexOf(group.label) === 0 ? set.label : group.label + ' ' + set.label;
    }
    function flatSets() {
      var list = [];
      if (!data) return list;
      data.groups.forEach(function (group) {
        group.sets.forEach(function (set) {
          list.push({ title: scopeTitle(group, set), items: set.items });
        });
      });
      return list;
    }
    function poolFor(set) {
      if (!window.__KMZ_GLOSS) return { error: '字庫還在載入，請再按一次。' };
      var pool = resolvePool(set.items);
      if (!pool.length) return { error: '這一回還沒有可用的單字。' };
      return { pool: pool };
    }
    function showRange(set) {
      openWindow(set.title, function (view) {
        var backList = document.createElement('button');
        backList.type = 'button';
        backList.textContent = '回高二';
        backList.addEventListener('click', showGrade2);
        view.bar.appendChild(backList);
        var ready = poolFor(set);
        if (ready.error) {
          var note = document.createElement('p');
          note.textContent = ready.error;
          view.body.appendChild(note);
          return;
        }
        var words = document.createElement('button');
        words.type = 'button';
        words.textContent = '看單字';
        words.addEventListener('click', function () { showWords(set.title, ready.pool, function () { showRange(set); }); });
        var quizBox = document.createElement('div');
        quizBox.className = 'kmzE3QuizBox';
        var quizTitle = document.createElement('h3');
        quizTitle.textContent = '測驗';
        var counts = document.createElement('div');
        counts.className = 'kmzE3Counts';
        var chosen = '20';
        var hint = document.createElement('p');
        function usableCount(value) {
          if (value === 'all') return ready.pool.length;
          return Math.min(ready.pool.length, Number(value) || 20);
        }
        function paintHint() {
          var n = usableCount(chosen);
          hint.textContent = '選 ' + (chosen === 'all' ? '全部 ' + n : n) + ' 題，每題 ' + formatScore(100 / n) + ' 分，滿分 100。';
        }
        ['10', '20', '30', '50', 'all'].forEach(function (value) {
          var button = document.createElement('button');
          button.type = 'button';
          button.textContent = value === 'all' ? '全部' : value;
          button.className = value === chosen ? 'isOn' : '';
          button.addEventListener('click', function () {
            chosen = value;
            Array.from(counts.children).forEach(function (item) { item.classList.toggle('isOn', item === button); });
            paintHint();
          });
          counts.appendChild(button);
        });
        paintHint();
        var start = document.createElement('button');
        start.type = 'button';
        start.textContent = '開始測驗';
        start.addEventListener('click', function () {
          if (ready.pool.length < 4) {
            hint.textContent = '這一回可用的項目不足 4 個。';
            return;
          }
          startQuiz(set.title, ready.pool, chosen, function () { showRange(set); });
        });
        quizBox.append(quizTitle, counts, hint, start);
        view.body.append(words, quizBox);
      });
    }
    function showGrade1() {
      openWindow('高一', function (view) {
        var note = document.createElement('p');
        note.textContent = '高一這一區還沒有內容。';
        view.body.appendChild(note);
      });
    }
    function showGrade2() {
      if (!data) { msg.textContent = '題庫還在載入，請再按一次。'; return; }
      msg.textContent = '';
      openWindow('高二', function (view) {
        var book = document.createElement('button');
        book.type = 'button';
        book.textContent = '錯題本（' + loadWrongs().length + '）';
        book.addEventListener('click', showWrongBook);
        view.bar.appendChild(book);
        var grid = document.createElement('div');
        grid.className = 'kmzE3ScopeGrid';
        flatSets().forEach(function (set) {
          var button = document.createElement('button');
          button.type = 'button';
          button.textContent = set.title;
          button.addEventListener('click', function () { showRange(set); });
          grid.appendChild(button);
        });
        view.body.appendChild(grid);
      });
    }
    fetch(exam3Url()).then(function (response) { return response.json(); }).then(function (json) {
      data = json;
    }).catch(function () {
      msg.textContent = '第三次段考題庫載入失敗。';
    });
    root.querySelector('#kmz-e3-g1').addEventListener('click', showGrade1);
    root.querySelector('#kmz-e3-g2').addEventListener('click', showGrade2);
  }
  // 「115-1補充教材 / 第三次段考」區塊已移除；僅保留共用視窗樣式與首頁區塊隱藏規則。
  var style = document.createElement('style');
  style.textContent = '#retake-zone,#vocabulary .roundGrid button:nth-child(n+14){display:none!important}';
  style.textContent += 'body.kmzE3Lock{overflow:hidden}.kmzE3Window{position:fixed;inset:0;z-index:1000;background:#0b1220;color:#f3f6ff;overflow:auto;padding:18px 16px 56px}.kmzE3WindowInner{max-width:920px;margin:0 auto}.kmzE3WindowBar{display:flex;flex-wrap:wrap;gap:12px;align-items:center;position:sticky;top:0;background:#0b1220;padding:4px 0 14px;z-index:2}.kmzE3WindowBar h2{margin:0;font-size:28px;flex:1 1 200px}.kmzE3Window button{font:inherit;cursor:pointer;border-radius:12px;border:1px solid #d99f45;background:#fff5dc;color:#533b20;font-weight:700}.kmzE3Home{background:#182234!important;color:#f3f6ff!important;border-color:#7f93b8!important;min-height:52px;padding:10px 18px;font-size:18px}.kmzE3WindowBar>button:not(.kmzE3Home){min-height:52px;padding:10px 18px;font-size:18px}.kmzE3WindowBody{display:flex;flex-direction:column;gap:12px}.kmzE3WindowBody>button,.kmzE3WindowActions button{min-height:56px;padding:12px 16px;font-size:18px}.kmzE3WindowActions{display:flex;flex-wrap:wrap;gap:12px}.kmzE3WindowActions button{flex:1 1 180px}.kmzWrongTable{width:100%;border-collapse:collapse}.kmzWrongTable th,.kmzWrongTable td{padding:12px 8px;border-bottom:1px solid #445578;text-align:left;vertical-align:top;overflow-wrap:anywhere}.kmzE3Window .kmzWrongTable th{color:#ffb6c8;font-size:18px}#midterm-practice,#quick-scan,#gsat-practice,#writing-exemplars,#official-gsat-archive{display:none!important}';
  document.head.appendChild(style);
})();
