/**
 * 基隆市立中山高中｜高中英文科學習網
 * ⛵「英文啟航計劃」（高一起航／高二破浪／高三登岸）單一 Google 試算表後端
 *
 * 只需建「一份」Google 試算表，即可一路紀錄三組學生從高一到高三畢業的所有進度！
 *
 * 使用方式：
 * 1. 新建一份 Google 試算表（例如「中山英文啟航計劃總表」）→ 擴充功能 → Apps Script
 * 2. 將本檔完整貼上並儲存
 * 3. 點右上角「部署」→「新增部署作業」→ 類型選「網頁應用程式」
 *    - 執行身分：我
 *    - 誰可以存取：所有人
 * 4. 複製部署後的 /exec 網址，到網站「⛵ 英文啟航計劃 → 🛠️ 教師後台 → ☁️ Google 試算表連線」貼上並點測試初始化
 */

var SHEET_ROSTER = '名單';
var SHEET_RELEASE = '任務開放';
var SHEET_RECORDS = '作答紀錄';
var SHEET_SETTINGS = '系統設定';
var DEFAULT_TEACHER_PIN = '1153';
var DEFAULT_TERM = '115-1-3';

function normalizeGrade(g) {
  if (g === 'g2' || g === 'g3') return g;
  return 'g1';
}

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
    sSet.getRange(2, 1, 3, 3).setValues([
      ['teacherPin', DEFAULT_TEACHER_PIN, '教師後台登入密碼（建議初始化後立刻改成您自己的專屬密碼）'],
      ['currentTerm', DEFAULT_TERM, '目前同步的學期段考期別（例如 115-1-3）'],
      ['requireStudentPin', 'FALSE', '是否要求學生輸入密碼（測試期填 FALSE 直接選名字進入；正式給學生用改 TRUE）']
    ]);
    styleHeader(sSet, 3, '#182234');
  }

  // 2. 名單（高一起航 14 人 + 高二破浪 14 人 + 高三登岸 14 人預留）
  var sRos = ss.getSheetByName(SHEET_ROSTER);
  if (!sRos) {
    sRos = ss.insertSheet(SHEET_ROSTER);
    sRos.getRange(1, 1, 1, 7).setValues([['組別代碼', '組別名稱', '座號', '學生編號', '姓名', '4碼密碼', '啟用']]);
    var rows = [];
    var groups = [
      { code: 'g1', label: '高一起航', basePin: 1000, active: true },
      { code: 'g2', label: '高二破浪', basePin: 2000, active: true },
      { code: 'g3', label: '高三登岸', basePin: 3000, active: true }
    ];
    groups.forEach(function (grp) {
      for (var i = 1; i <= 14; i++) {
        var seat = (i < 10 ? '0' : '') + i;
        rows.push([grp.code, grp.label, seat, grp.code + '-' + seat, grp.label + ' ' + seat, String(grp.basePin + i), grp.active]);
      }
    });
    sRos.getRange(2, 1, rows.length, 7).setValues(rows);
    sRos.getRange(2, 3, rows.length, 1).setNumberFormat('@');
    sRos.getRange(2, 6, rows.length, 1).setNumberFormat('@');
    styleHeader(sRos, 7, '#15325b');
  }

  // 3. 任務開放（含學期段考欄，方便未來每學期接著往下新增）
  var sRel = ss.getSheetByName(SHEET_RELEASE);
  if (!sRel) {
    sRel = ss.insertSheet(SHEET_RELEASE);
    sRel.getRange(1, 1, 1, 7).setValues([['組別代碼', '學期段考', '回次', '任務ID', '開放模式(open/locked/auto)', '自動開放時間(YYYY-MM-DD HH:mm)', '備註']]);
    var relRows = [];
    ['g1', 'g2'].forEach(function (g) {
      for (var m = 1; m <= 15; m++) {
        var mm = (m < 10 ? '0' : '') + m;
        relRows.push([
          g,
          DEFAULT_TERM,
          m,
          g.toUpperCase() + '-M' + mm,
          m === 1 ? 'open' : 'locked',
          '',
          m === 1 ? '第1回預設開放' : ''
        ]);
      }
    });
    sRel.getRange(2, 1, relRows.length, 7).setValues(relRows);
    sRel.getRange(2, 6, relRows.length, 1).setNumberFormat('@');
    styleHeader(sRel, 7, '#163d34');
  }

  // 4. 作答紀錄（含學期段考欄，三年累積不覆蓋舊資料）
  var sRec = ss.getSheetByName(SHEET_RECORDS);
  if (!sRec) {
    sRec = ss.insertSheet(SHEET_RECORDS);
    sRec.getRange(1, 1, 1, 22).setValues([[
      '更新時間', '學期段考', '組別代碼', '學生編號', '姓名', '任務ID',
      '複習完成', '複習分鐘', '複習正確率',
      '考試完成', '考試分數', '考試秒數', '答對題數', '總題數',
      '檢討完成', '清倉次數', '錯題ID清單', '錯因統計JSON', '詳細作答JSON',
      '讀前不熟字JSON', '文章點查字JSON', '帶走筆記'
    ]]);
    styleHeader(sRec, 22, '#533b20');
  }

  return { ok: true, message: '英文啟航計劃 4 個分頁已就緒（含高一起航／高二破浪／高三登岸）' };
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
  var sh = getSS().getSheetByName(SHEET_SETTINGS);
  if (!sh) return DEFAULT_TEACHER_PIN;
  var values = sh.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][0]).trim() === 'teacherPin') {
      return String(values[i][1]).trim() || DEFAULT_TEACHER_PIN;
    }
  }
  return DEFAULT_TEACHER_PIN;
}

function isStudentPinRequired() {
  var sh = getSS().getSheetByName(SHEET_SETTINGS);
  if (!sh) return false;
  var values = sh.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][0]).trim() === 'requireStudentPin') {
      var val = values[i][1];
      return val === true || String(val).trim().toUpperCase() === 'TRUE';
    }
  }
  return false;
}

function readRoster(grade, includePin) {
  var sh = getSS().getSheetByName(SHEET_ROSTER);
  if (!sh) return [];
  var rows = sh.getDataRange().getValues();
  var list = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    if (String(r[0]).trim() !== grade) continue;
    if (r[6] === false || String(r[6]).toUpperCase() === 'FALSE') continue;
    var item = {
      id: String(r[3]).trim(),
      seat: String(r[2]).trim(),
      name: String(r[4]).trim()
    };
    if (includePin) item.pin = String(r[5]).trim();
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
    var mid = String(r[3]).trim();
    map[mid] = {
      mode: String(r[4] || 'locked').trim(),
      unlockAt: String(r[5] || '').trim()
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
    if (String(r[2]).trim() !== grade) continue;
    if (studentIdFilter && String(r[3]).trim() !== studentIdFilter) continue;
    list.push({
      updatedAt: r[0] ? String(r[0]) : '',
      term: String(r[1] || DEFAULT_TERM).trim(),
      grade: String(r[2]).trim(),
      studentId: String(r[3]).trim(),
      studentName: String(r[4]).trim(),
      missionId: String(r[5]).trim(),
      reviewDone: r[6] === true || String(r[6]).toUpperCase() === 'TRUE',
      reviewMin: Number(r[7]) || 0,
      reviewAccuracy: Number(r[8]) || 0,
      examDone: r[9] === true || String(r[9]).toUpperCase() === 'TRUE',
      examScore: r[10] === '' || r[10] === null ? null : Number(r[10]),
      examSeconds: Number(r[11]) || 0,
      correctCount: Number(r[12]) || 0,
      totalCount: Number(r[13]) || 0,
      clearDone: r[14] === true || String(r[14]).toUpperCase() === 'TRUE',
      clearAttempts: Number(r[15]) || 0,
      wrongIds: parseJsonSafe(r[16], []),
      errorReasons: parseJsonSafe(r[17], {}),
      answers: parseJsonSafe(r[18], {}),
      unknownVocab: parseJsonSafe(r[19], []),
      clickedVocab: parseJsonSafe(r[20], []),
      takeaway: r[21] ? String(r[21]) : ''
    });
  }
  return list;
}

function doGet(e) {
  try {
    var params = (e && e.parameter) || {};
    var action = params.action || 'ping';
    if (action === 'ping') {
      return jsonOut({ ok: true, service: 'KMZSSHS-English 英文啟航計劃 API' });
    }
    if (action === 'bootstrap') {
      var grade = normalizeGrade(params.grade);
      return jsonOut({
        ok: true,
        mode: 'cloud',
        requireStudentPin: isStudentPinRequired(),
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
  lock.waitLock(25000);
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
      var grade = normalizeGrade(body.grade);
      var requirePin = isStudentPinRequired();
      var roster = readRoster(grade, true);
      var found = null;
      for (var i = 0; i < roster.length; i++) {
        if (roster[i].id === body.studentId) { found = roster[i]; break; }
      }
      if (!found || (requirePin && String(found.pin) !== String(body.pin || '').trim())) {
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
      var gradeKey = normalizeGrade(body.grade);
      var requireSavePin = isStudentPinRequired();
      // 安全鎖：當系統設定 requireStudentPin = TRUE 時，每次寫入進度都必須重新驗證該學生的 4 碼密碼
      if (requireSavePin) {
        var rosterCheck = readRoster(gradeKey, true);
        var verifiedStu = null;
        for (var cIdx = 0; cIdx < rosterCheck.length; cIdx++) {
          if (rosterCheck[cIdx].id === String(body.studentId || '').trim()) {
            verifiedStu = rosterCheck[cIdx];
            break;
          }
        }
        if (!verifiedStu || String(verifiedStu.pin) !== String(body.pin || '').trim()) {
          return jsonOut({ ok: false, error: '學生身分驗證失敗，請重新登入後再存檔。' });
        }
      }
      var sh = getSS().getSheetByName(SHEET_RECORDS);
      var rows = sh.getDataRange().getValues();
      var term = String(body.term || DEFAULT_TERM).trim();
      var targetRow = -1;
      var prev = {
        reviewDone: false, reviewMin: 0, reviewAccuracy: 0,
        examDone: false, examScore: '', examSeconds: 0, correctCount: 0, totalCount: 0,
        clearDone: false, clearAttempts: 0, wrongIds: [], errorReasons: {}, answers: {},
        unknownVocab: [], clickedVocab: [], takeaway: ''
      };
      for (var rIdx = 1; rIdx < rows.length; rIdx++) {
        if (String(rows[rIdx][1]).trim() === term &&
            String(rows[rIdx][3]).trim() === String(body.studentId).trim() &&
            String(rows[rIdx][5]).trim() === String(body.missionId).trim()) {
          targetRow = rIdx + 1;
          var r = rows[rIdx];
          prev = {
            reviewDone: r[6] === true || String(r[6]).toUpperCase() === 'TRUE',
            reviewMin: Number(r[7]) || 0,
            reviewAccuracy: Number(r[8]) || 0,
            examDone: r[9] === true || String(r[9]).toUpperCase() === 'TRUE',
            examScore: r[10] === '' ? '' : Number(r[10]),
            examSeconds: Number(r[11]) || 0,
            correctCount: Number(r[12]) || 0,
            totalCount: Number(r[13]) || 0,
            clearDone: r[14] === true || String(r[14]).toUpperCase() === 'TRUE',
            clearAttempts: Number(r[15]) || 0,
            wrongIds: parseJsonSafe(r[16], []),
            errorReasons: parseJsonSafe(r[17], {}),
            answers: parseJsonSafe(r[18], {}),
            unknownVocab: parseJsonSafe(r[19], []),
            clickedVocab: parseJsonSafe(r[20], []),
            takeaway: r[21] ? String(r[21]) : ''
          };
          break;
        }
      }
      var patch = body.patch || {};
      Object.keys(patch).forEach(function (k) { prev[k] = patch[k]; });
      var nowStr = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd HH:mm:ss');
      var rowValues = [
        nowStr,
        term,
        gradeKey,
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
      prev.term = term;
      prev.grade = gradeKey;
      prev.studentId = body.studentId;
      prev.studentName = body.studentName;
      prev.missionId = body.missionId;
      return jsonOut({ ok: true, record: prev });
    }

    if (action === 'adminBootstrap') {
      if (String(body.pin || '').trim() !== getTeacherPin()) {
        return jsonOut({ ok: false, error: '教師密碼錯誤' });
      }
      var g = normalizeGrade(body.grade);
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
      var g2 = normalizeGrade(body.grade);
      var relMap = body.releases || {};
      var sRel = getSS().getSheetByName(SHEET_RELEASE);
      var data = sRel.getDataRange().getValues();
      for (var k = 1; k < data.length; k++) {
        if (String(data[k][0]).trim() !== g2) continue;
        var mid = String(data[k][3]).trim();
        if (relMap[mid]) {
          sRel.getRange(k + 1, 5, 1, 2).setValues([[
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
