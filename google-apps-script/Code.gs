/**
 * 基隆市立中山高中｜高中英文科學習網
 * 115-1 第三次段考「額外學習群組專區」Google 試算表後端（Apps Script）
 *
 * 使用方式：
 * 1. 新建一份 Google 試算表 → 擴充功能 → Apps Script
 * 2. 將本檔完整貼上並儲存
 * 3. 可先執行一次 setupSheets()，或在網站教師後台按「測試連線並初始化試算表」
 * 4. 點右上角「部署」→「新增部署作業」→ 類型選「網頁應用程式」
 *    - 執行身分：我
 *    - 誰可以存取：所有人
 * 5. 複製部署後的 /exec 網址貼到網站教師後台（或 study-group-patch.js 第 3 行）
 */

var SHEET_ROSTER = '名單';
var SHEET_RELEASE = '任務開放';
var SHEET_RECORDS = '作答紀錄';
var SHEET_SETTINGS = '系統設定';
var DEFAULT_TEACHER_PIN = '1153';

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getSS() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function setupSheets() {
  var ss = getSS();

  // 1. 系統設定
  var sSet = ss.getSheetByName(SHEET_SETTINGS);
  if (!sSet) {
    sSet = ss.insertSheet(SHEET_SETTINGS);
    sSet.getRange(1, 1, 1, 3).setValues([['設定鍵', '設定值', '說明']]);
    sSet.getRange(2, 1, 1, 3).setValues([['teacherPin', DEFAULT_TEACHER_PIN, '教師後台登入密碼（可直接在此修改）']]);
    styleHeader(sSet, 3, '#182234');
  }

  // 2. 名單（高一 14 人 + 高二 14 人）
  var sRos = ss.getSheetByName(SHEET_ROSTER);
  if (!sRos) {
    sRos = ss.insertSheet(SHEET_ROSTER);
    sRos.getRange(1, 1, 1, 6).setValues([['年級', '座號', '學生編號', '姓名', '4碼密碼', '啟用']]);
    var rows = [];
    for (var i = 1; i <= 14; i++) {
      var seat = (i < 10 ? '0' : '') + i;
      rows.push(['g1', seat, 'g1-' + seat, '高一學生 ' + seat, String(1000 + i), true]);
    }
    for (var j = 1; j <= 14; j++) {
      var seat2 = (j < 10 ? '0' : '') + j;
      rows.push(['g2', seat2, 'g2-' + seat2, '高二學生 ' + seat2, String(2000 + j), true]);
    }
    sRos.getRange(2, 1, rows.length, 6).setValues(rows);
    sRos.getRange(2, 2, rows.length, 1).setNumberFormat('@');
    sRos.getRange(2, 5, rows.length, 1).setNumberFormat('@');
    styleHeader(sRos, 6, '#15325b');
  }

  // 3. 任務開放（高一 15 回 + 高二 15 回）
  var sRel = ss.getSheetByName(SHEET_RELEASE);
  if (!sRel) {
    sRel = ss.insertSheet(SHEET_RELEASE);
    sRel.getRange(1, 1, 1, 6).setValues([['年級', '回次', '任務ID', '開放模式(open/locked/auto)', '自動開放時間(YYYY-MM-DD HH:mm)', '備註']]);
    var relRows = [];
    ['g1', 'g2'].forEach(function (g) {
      for (var m = 1; m <= 15; m++) {
        var mm = (m < 10 ? '0' : '') + m;
        relRows.push([
          g,
          m,
          g.toUpperCase() + '-M' + mm,
          m === 1 ? 'open' : 'locked',
          '',
          m === 1 ? '第1回預設開放試跑' : ''
        ]);
      }
    });
    sRel.getRange(2, 1, relRows.length, 6).setValues(relRows);
    sRel.getRange(2, 5, relRows.length, 1).setNumberFormat('@');
    styleHeader(sRel, 6, '#163d34');
  }

  // 4. 作答紀錄
  var sRec = ss.getSheetByName(SHEET_RECORDS);
  if (!sRec) {
    sRec = ss.insertSheet(SHEET_RECORDS);
    sRec.getRange(1, 1, 1, 21).setValues([[
      '更新時間', '年級', '學生編號', '姓名', '任務ID',
      '複習完成', '複習分鐘', '複習正確率',
      '考試完成', '考試分數', '考試秒數', '答對題數', '總題數',
      '檢討完成', '清倉次數', '錯題ID清單', '錯因統計JSON', '詳細作答JSON',
      '讀前不熟字JSON', '文章點查字JSON', '帶走筆記'
    ]]);
    styleHeader(sRec, 21, '#533b20');
  }

  return { ok: true, message: '試算表 4 個分頁已就緒' };
}

function styleHeader(sheet, cols, bgHex) {
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, cols)
    .setBackground(bgHex)
    .setFontColor('#ffffff')
    .setFontWeight('bold');
  sheet.autoResizeColumns(1, cols);
}

function getTeacherPin() {
  var ss = getSS();
  var sh = ss.getSheetByName(SHEET_SETTINGS);
  if (!sh) return DEFAULT_TEACHER_PIN;
  var values = sh.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][0]).trim() === 'teacherPin') {
      return String(values[i][1]).trim() || DEFAULT_TEACHER_PIN;
    }
  }
  return DEFAULT_TEACHER_PIN;
}

function readRoster(grade, includePin) {
  var sh = getSS().getSheetByName(SHEET_ROSTER);
  if (!sh) return [];
  var rows = sh.getDataRange().getValues();
  var list = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (String(r[0]).trim() !== grade) continue;
    if (r[5] === false || String(r[5]).toUpperCase() === 'FALSE') continue;
    var item = {
      id: String(r[2]).trim(),
      seat: String(r[1]).trim(),
      name: String(r[3]).trim()
    };
    if (includePin) item.pin = String(r[4]).trim();
    list.push(item);
  }
  return list;
}

function readReleases(grade) {
  var sh = getSS().getSheetByName(SHEET_RELEASE);
  if (!sh) return {};
  var rows = sh.getDataRange().getValues();
  var map = {};
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (String(r[0]).trim() !== grade) continue;
    var mid = String(r[2]).trim();
    map[mid] = {
      mode: String(r[3] || 'locked').trim(),
      unlockAt: String(r[4] || '').trim()
    };
  }
  return map;
}

function parseJsonSafe(str, fallback) {
  try {
    if (!str) return fallback;
    return JSON.parse(String(str));
  } catch (e) {
    return fallback;
  }
}

function readRecords(grade, studentIdFilter) {
  var sh = getSS().getSheetByName(SHEET_RECORDS);
  if (!sh) return [];
  var rows = sh.getDataRange().getValues();
  var list = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (String(r[1]).trim() !== grade) continue;
    if (studentIdFilter && String(r[2]).trim() !== studentIdFilter) continue;
    list.push({
      updatedAt: r[0] ? String(r[0]) : '',
      grade: String(r[1]).trim(),
      studentId: String(r[2]).trim(),
      studentName: String(r[3]).trim(),
      missionId: String(r[4]).trim(),
      reviewDone: r[5] === true || String(r[5]).toUpperCase() === 'TRUE',
      reviewMin: Number(r[6]) || 0,
      reviewAccuracy: Number(r[7]) || 0,
      examDone: r[8] === true || String(r[8]).toUpperCase() === 'TRUE',
      examScore: r[9] === '' || r[9] === null ? null : Number(r[9]),
      examSeconds: Number(r[10]) || 0,
      correctCount: Number(r[11]) || 0,
      totalCount: Number(r[12]) || 0,
      clearDone: r[13] === true || String(r[13]).toUpperCase() === 'TRUE',
      clearAttempts: Number(r[14]) || 0,
      wrongIds: parseJsonSafe(r[15], []),
      errorReasons: parseJsonSafe(r[16], {}),
      answers: parseJsonSafe(r[17], {}),
      unknownVocab: parseJsonSafe(r[18], []),
      clickedVocab: parseJsonSafe(r[19], []),
      takeaway: r[20] ? String(r[20]) : ''
    });
  }
  return list;
}

function doGet(e) {
  try {
    var params = (e && e.parameter) || {};
    var action = params.action || 'ping';
    if (action === 'ping') {
      return jsonOut({ ok: true, service: 'KMZSSHS-English Study Group API' });
    }
    if (action === 'bootstrap') {
      var grade = params.grade === 'g2' ? 'g2' : 'g1';
      return jsonOut({
        ok: true,
        mode: 'cloud',
        roster: readRoster(grade, false),
        releases: readReleases(grade)
      });
    }
    return jsonOut({ ok: false, error: 'Unknown GET action' });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var action = body.action || '';

    if (action === 'initSheets') {
      var expectedPin = getTeacherPin();
      if (String(body.pin || '').trim() !== expectedPin) {
        return jsonOut({ ok: false, error: '教師密碼錯誤' });
      }
      return jsonOut(setupSheets());
    }

    if (action === 'loginStudent') {
      var grade = body.grade === 'g2' ? 'g2' : 'g1';
      var roster = readRoster(grade, true);
      var found = null;
      for (var i = 0; i < roster.length; i++) {
        if (roster[i].id === body.studentId) { found = roster[i]; break; }
      }
      if (!found || String(found.pin) !== String(body.pin || '').trim()) {
        return jsonOut({ ok: false, error: '密碼錯誤，請確認你的 4 碼專屬密碼。' });
      }
      var list = readRecords(grade, found.id);
      var recMap = {};
      list.forEach(function (r) { recMap[r.missionId] = r; });
      return jsonOut({
        ok: true,
        student: { id: found.id, seat: found.seat, name: found.name, grade: grade },
        releases: readReleases(grade),
        records: recMap
      });
    }

    if (action === 'saveProgress') {
      setupSheets();
      var sh = getSS().getSheetByName(SHEET_RECORDS);
      var rows = sh.getDataRange().getValues();
      var targetRow = -1;
      var prev = {
        reviewDone: false, reviewMin: 0, reviewAccuracy: 0,
        examDone: false, examScore: '', examSeconds: 0, correctCount: 0, totalCount: 0,
        clearDone: false, clearAttempts: 0, wrongIds: [], errorReasons: {}, answers: {},
        unknownVocab: [], clickedVocab: [], takeaway: ''
      };
      for (var rIdx = 1; rIdx < rows.length; rIdx++) {
        if (String(rows[rIdx][2]).trim() === String(body.studentId).trim() &&
            String(rows[rIdx][4]).trim() === String(body.missionId).trim()) {
          targetRow = rIdx + 1;
          var r = rows[rIdx];
          prev = {
            reviewDone: r[5] === true || String(r[5]).toUpperCase() === 'TRUE',
            reviewMin: Number(r[6]) || 0,
            reviewAccuracy: Number(r[7]) || 0,
            examDone: r[8] === true || String(r[8]).toUpperCase() === 'TRUE',
            examScore: r[9] === '' ? '' : Number(r[9]),
            examSeconds: Number(r[10]) || 0,
            correctCount: Number(r[11]) || 0,
            totalCount: Number(r[12]) || 0,
            clearDone: r[13] === true || String(r[13]).toUpperCase() === 'TRUE',
            clearAttempts: Number(r[14]) || 0,
            wrongIds: parseJsonSafe(r[15], []),
            errorReasons: parseJsonSafe(r[16], {}),
            answers: parseJsonSafe(r[17], {}),
            unknownVocab: parseJsonSafe(r[18], []),
            clickedVocab: parseJsonSafe(r[19], []),
            takeaway: r[20] ? String(r[20]) : ''
          };
          break;
        }
      }
      var patch = body.patch || {};
      Object.keys(patch).forEach(function (k) { prev[k] = patch[k]; });
      var nowStr = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd HH:mm:ss');
      var rowValues = [
        nowStr,
        body.grade,
        body.studentId,
        body.studentName,
        body.missionId,
        !!prev.reviewDone,
        Number(prev.reviewMin) || 0,
        Number(prev.reviewAccuracy) || 0,
        !!prev.examDone,
        prev.examScore === null || prev.examScore === undefined ? '' : prev.examScore,
        Number(prev.examSeconds) || 0,
        Number(prev.correctCount) || 0,
        Number(prev.totalCount) || 0,
        !!prev.clearDone,
        Number(prev.clearAttempts) || 0,
        JSON.stringify(prev.wrongIds || []),
        JSON.stringify(prev.errorReasons || {}),
        JSON.stringify(prev.answers || {}),
        JSON.stringify(prev.unknownVocab || []),
        JSON.stringify(prev.clickedVocab || []),
        String(prev.takeaway || '')
      ];
      if (targetRow === -1) sh.appendRow(rowValues);
      else sh.getRange(targetRow, 1, 1, rowValues.length).setValues([rowValues]);

      prev.updatedAt = nowStr;
      prev.grade = body.grade;
      prev.studentId = body.studentId;
      prev.studentName = body.studentName;
      prev.missionId = body.missionId;
      return jsonOut({ ok: true, record: prev });
    }

    if (action === 'adminBootstrap') {
      if (String(body.pin || '').trim() !== getTeacherPin()) {
        return jsonOut({ ok: false, error: '教師密碼錯誤' });
      }
      var g = body.grade === 'g2' ? 'g2' : 'g1';
      return jsonOut({
        ok: true,
        mode: 'cloud',
        roster: readRoster(g, false),
        releases: readReleases(g),
        records: readRecords(g, null)
      });
    }

    if (action === 'saveReleases') {
      if (String(body.pin || '').trim() !== getTeacherPin()) {
        return jsonOut({ ok: false, error: '教師密碼錯誤' });
      }
      setupSheets();
      var g2 = body.grade === 'g2' ? 'g2' : 'g1';
      var relMap = body.releases || {};
      var sRel = getSS().getSheetByName(SHEET_RELEASE);
      var data = sRel.getDataRange().getValues();
      for (var k = 1; k < data.length; k++) {
        if (String(data[k][0]).trim() !== g2) continue;
        var mid = String(data[k][2]).trim();
        if (relMap[mid]) {
          sRel.getRange(k + 1, 4, 1, 2).setValues([[
            String(relMap[mid].mode || 'locked'),
            String(relMap[mid].unlockAt || '')
          ]]);
        }
      }
      return jsonOut({ ok: true });
    }

    return jsonOut({ ok: false, error: 'Unknown POST action: ' + action });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}
