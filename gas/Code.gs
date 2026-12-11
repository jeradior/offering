/**
 * 헌금 계수 앱의 공유 저장소 (구글 시트 + Apps Script 웹 앱)
 *
 * 설치: 구글 시트 → 확장 프로그램 → Apps Script 에 이 파일 내용을 붙여넣고
 *       TOKEN 을 아무도 모르는 긴 암호로 바꾼 뒤
 *       배포 → 새 배포 → 웹 앱 (실행: 나, 액세스: 모든 사용자) 로 배포합니다.
 * 앱에는 배포 URL 과 TOKEN 을 입력합니다. TOKEN 이 없으면 아무것도 읽거나 쓸 수 없습니다.
 */
const TOKEN = 'CHANGE_ME';

const ROSTER_SHEET = '명단';
const ROSTER_HEAD = ['이름', '구역', '작정/년'];
const ENTRY_SHEET = '입력';
const ENTRY_HEAD = ['헌금종류', '날짜', '주차', '순번', '성명', '구역', '금액', '비고', '들은말', 'id', 'memberId', '확인필요', '이름부분', '후보'];

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return out({ ok: false, error: '잘못된 요청' });
  }
  if (!TOKEN || TOKEN === 'CHANGE_ME' || req.token !== TOKEN) return out({ ok: false, error: '암호가 맞지 않습니다' });
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (req.action === 'load') return out({ ok: true, roster: readRoster(), rosterSource: prop('rosterSource'), data: readEntries() });
    if (req.action === 'saveRoster') {
      writeRoster(req.roster || []);
      PropertiesService.getScriptProperties().setProperty('rosterSource', String(req.rosterSource || ''));
      return out({ ok: true });
    }
    if (req.action === 'saveWeek') {
      writeWeek(String(req.type), String(req.date), String(req.week || ''), req.entries || []);
      return out({ ok: true });
    }
    if (req.action === 'finalize') {
      const name = finalizeWeek(String(req.type), String(req.date), String(req.week || ''), req.entries || []);
      return out({ ok: true, sheet: name });
    }
    return out({ ok: false, error: '알 수 없는 요청' });
  } catch (err) {
    return out({ ok: false, error: String(err) });
  } finally {
    SpreadsheetApp.flush(); // 쓰기를 모두 끝낸 뒤 다음 요청이 읽도록
    lock.releaseLock();
  }
}

function doGet() {
  return out({ ok: true, app: 'offering' });
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function prop(k) {
  return PropertiesService.getScriptProperties().getProperty(k) || '';
}

function sheet(name, head) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function rows(sh, width) {
  const n = sh.getLastRow() - 1;
  if (n <= 0) return [];
  return sh.getRange(2, 1, n, width).getValues();
}

function text(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return v === null || v === undefined ? '' : String(v);
}

function readRoster() {
  return rows(sheet(ROSTER_SHEET, ROSTER_HEAD), ROSTER_HEAD.length)
    .filter((r) => r[0] !== '')
    .map((r) => ({ id: text(r[0]), name: text(r[0]), district: text(r[1]), pledge: r[2] === '' ? null : Number(r[2]) }));
}

function writeRoster(roster) {
  const sh = sheet(ROSTER_SHEET, ROSTER_HEAD);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, ROSTER_HEAD.length).clearContent();
  if (!roster.length) return;
  const values = roster.map((m) => [m.name, m.district || '', m.pledge == null ? '' : m.pledge]);
  sh.getRange(2, 1, values.length, ROSTER_HEAD.length).setValues(values);
}

function readEntries() {
  const data = {};
  rows(sheet(ENTRY_SHEET, ENTRY_HEAD), ENTRY_HEAD.length).forEach((r) => {
    const type = text(r[0]);
    const date = text(r[1]);
    if (!type || !date) return;
    data[type] = data[type] || {};
    data[type][date] = data[type][date] || [];
    data[type][date].push({
      order: Number(r[3]) || 0,
      id: text(r[9]),
      memberId: text(r[10]) || null,
      name: text(r[4]),
      district: text(r[5]),
      amount: Number(r[6]) || 0,
      note: text(r[7]),
      heard: text(r[8]),
      needsCheck: r[11] === true || r[11] === 'TRUE',
      nameHeard: text(r[12]),
      candidates: text(r[13]) ? text(r[13]).split('|') : [],
    });
  });
  Object.keys(data).forEach((t) =>
    Object.keys(data[t]).forEach((d) => {
      data[t][d].sort((a, b) => a.order - b.order);
      data[t][d].forEach((x) => delete x.order);
    }),
  );
  return data;
}

function writeWeek(type, date, week, entries) {
  // 그 주의 행만 지우고 새로 덧붙임 (다른 주의 행은 건드리지 않음)
  const sh = sheet(ENTRY_SHEET, ENTRY_HEAD);
  const width = ENTRY_HEAD.length;
  const n = sh.getLastRow() - 1;
  if (n > 0) {
    // 고정되지 않은 행을 모두 지우면 오류가 나므로 빈 행 하나를 남겨 둠
    if (sh.getMaxRows() <= sh.getLastRow()) sh.insertRowAfter(sh.getMaxRows());
    const keys = sh.getRange(2, 1, n, 2).getValues();
    // 아래에서부터 이어진 구간 단위로 삭제
    let end = -1;
    for (let i = n - 1; i >= -1; i--) {
      const hit = i >= 0 && text(keys[i][0]) === type && text(keys[i][1]) === date;
      if (hit && end < 0) end = i;
      if (!hit && end >= 0) {
        sh.deleteRows(i + 3, end - i);
        end = -1;
      }
    }
  }
  if (!entries.length) return;
  const added = entries.map((e, i) => [
    type, date, week, i + 1, e.name || '', e.district || '', Number(e.amount) || 0, e.note || '', e.heard || '',
    e.id || '', e.memberId || '', !!e.needsCheck, e.nameHeard || '', (e.candidates || []).join('|'),
  ]);
  const start = sh.getLastRow() + 1;
  sh.getRange(start, 2, added.length, 1).setNumberFormat('@'); // 날짜를 글자 그대로
  sh.getRange(start, 1, added.length, width).setValues(added);
}

/**
 * 완료: 헌금종류 이름의 시트(예: "선교헌금")를 원래 엑셀처럼 가로형으로 채움
 *   1행: 성명 | 구역 | 날짜1 | 날짜2 ...
 *   2행: 합계 (날짜별 합계)
 *   3행~: 교인별 금액 (처음 만들 때 명단 전체를 넣고, 명단에 없는 이름은 아래에 추가)
 * 같은 날짜를 다시 완료하면 그 날짜 열만 새로 채움
 * 비운 주를 완료하면 그 날짜 열을 지움
 */
function finalizeWeek(type, date, week, entries) {
  writeWeek(type, date, week, entries);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(type);
  if (!sh) sh = ss.insertSheet(type);
  if (sh.getRange(1, 1).getValue() !== '성명') {
    sh.clear();
    const roster = readRoster();
    sh.getRange(1, 1, 2, 2).setValues([['성명', '구역'], ['합계', '']]);
    if (roster.length) sh.getRange(3, 1, roster.length, 2).setValues(roster.map((m) => [m.name, m.district]));
    sh.setFrozenRows(2);
    sh.setFrozenColumns(2);
    sh.getRange(1, 1, 2, 2).setFontWeight('bold');
    sh.setColumnWidth(1, 170);
  }
  // 날짜 열 찾기 (없으면 날짜순 자리에 끼워 넣음)
  const lastCol = Math.max(sh.getLastColumn(), 2);
  const heads = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(text);
  let col = heads.indexOf(date) + 1;
  // 빈 주를 완료하면 그 날짜 열을 지움
  if (!entries.length) {
    if (col > 2) sh.deleteColumn(col);
    return type;
  }
  if (!col) {
    col = lastCol + 1;
    for (let c = 3; c <= lastCol; c++) {
      if (heads[c - 1] && heads[c - 1] > date) { col = c; break; }
    }
    if (col <= lastCol) sh.insertColumnBefore(col);
    sh.getRange(1, col).setNumberFormat('@').setValue(date).setFontWeight('bold').setNote(week);
  }
  // 성명별 합산 (한 주에 같은 분이 두 번 낸 경우)
  const sums = {};
  const districts = {};
  entries.forEach((e) => {
    const name = e.name || '(이름 없음)';
    sums[name] = (sums[name] || 0) + (Number(e.amount) || 0);
    if (!districts[name]) districts[name] = e.district || '';
  });
  let lastRow = Math.max(sh.getLastRow(), 2);
  const names = lastRow > 2 ? sh.getRange(3, 1, lastRow - 2, 1).getValues().map((r) => text(r[0])) : [];
  Object.keys(sums).forEach((name) => {
    if (names.indexOf(name) === -1) {
      names.push(name);
      lastRow++;
      sh.getRange(lastRow, 1, 1, 2).setValues([[name, districts[name]]]);
    }
  });
  if (names.length) {
    const vals = names.map((n) => [sums[n] ? sums[n] : '']);
    sh.getRange(3, col, names.length, 1).setValues(vals).setNumberFormat('#,##0');
  }
  const colA1 = sh.getRange(3, col).getA1Notation().replace(/[0-9]+$/, '');
  sh.getRange(2, col).setFormula('=SUM(' + colA1 + '3:' + colA1 + ')').setNumberFormat('#,##0').setFontWeight('bold');
  return type;
}
