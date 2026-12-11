import './style.css';
import { formatWon } from './amount';
import { exportWeek, findRosterSheets, readRoster, readWorkbook } from './excel';
import { isConfident, rankMembers } from './matcher';
import { parseUtterance } from './parse';
import { Listener, isIOS, speak, speechSupported } from './speech';
import { connectLink, finalizeWeek, loadRemote, readConnectHash, saveRoster, saveWeek, type Remote } from './sync';
import { OFFERING_TYPES, entriesOf, load, save, type State } from './store';
import type { Entry, Member } from './types';
import { lastSunday, weekLabel } from './week';

const state: State = load(lastSunday());
let byId = new Map<string, Member>(state.roster.map((m) => [m.id, m]));
let interim = '';
let statusMsg = '';
let syncMsg = '';
let syncOpen = false;
const dirty = new Set<string>(); // 구글 시트에 아직 안 올린 "종류|날짜"
let saveTimer: ReturnType<typeof setTimeout> | undefined;

const app = document.querySelector<HTMLDivElement>('#app')!;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const uid = () => Math.random().toString(36).slice(2, 10);

const listener = new Listener(
  (text) => handleText(text, true),
  (text) => {
    interim = text;
    const el = document.querySelector('#interim');
    if (el) el.textContent = text;
  },
  (_listening, error) => {
    statusMsg = error ?? '';
    render();
  },
);

function persist() {
  save(state);
}

/** 입력 목록이 바뀌었을 때: 기기에 저장하고 잠시 뒤 구글 시트에도 저장 */
function changed() {
  save(state);
  if (!state.remote) return;
  dirty.add(`${state.type}|${state.date}`);
  setSync('저장 대기 중…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 1200);
}

async function flush() {
  const remote = state.remote;
  if (!remote) return;
  for (const key of [...dirty]) {
    const [type, date] = key.split('|');
    try {
      await saveWeek(remote, type, date, weekLabel(date), state.data[type]?.[date] ?? []);
      dirty.delete(key);
    } catch (err) {
      setSync(`구글 시트 저장 실패: ${(err as Error).message} (잠시 뒤 다시 시도)`);
      clearTimeout(saveTimer);
      saveTimer = setTimeout(flush, 10_000);
      return;
    }
  }
  setSync(`구글 시트에 저장됨 ${new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}`);
}

function setSync(msg: string) {
  syncMsg = msg;
  const el = document.querySelector('#sync-status');
  if (el) el.textContent = msg;
}

/** 구글 시트에서 최신 명단·입력 내용을 받아옴 (올리지 않은 변경이 있으면 건너뜀) */
async function pull() {
  const remote = state.remote;
  if (!remote || dirty.size) return;
  setSync('구글 시트에서 불러오는 중…');
  try {
    const r = await loadRemote(remote);
    if (dirty.size) return;
    // 연결 전에 이 기기에서만 입력한 주는 시트로 올림
    for (const [type, byDate] of Object.entries(state.data)) {
      for (const [date, list] of Object.entries(byDate)) {
        if (list.length && !r.data[type]?.[date]?.length) {
          (r.data[type] ??= {})[date] = list;
          dirty.add(`${type}|${date}`);
        }
      }
    }
    state.data = r.data;
    if (r.roster.length) {
      state.roster = r.roster;
      state.rosterSource = r.rosterSource;
    } else if (state.roster.length) {
      await saveRoster(remote, state.roster, state.rosterSource);
    }
    byId = new Map(state.roster.map((m) => [m.id, m]));
    rematchOrphans();
    save(state);
    render();
    if (dirty.size) await flush();
    else setSync(`구글 시트와 맞춤 ${new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}`);
  } catch (err) {
    setSync(`구글 시트 연결 실패: ${(err as Error).message}`);
  }
}

/** 명단이 없을 때 입력한 항목을 명단이 생긴 뒤 다시 맞춤 */
function rematchOrphans() {
  if (!state.roster.length) return;
  for (const [type, byDate] of Object.entries(state.data)) {
    for (const [date, list] of Object.entries(byDate)) {
      let touched = false;
      list.forEach((e, i) => {
        if (e.memberId || e.candidates.length || !e.nameHeard) return;
        const fresh = makeEntry(e.nameHeard, e.amount || null, e.heard);
        list[i] = { ...fresh, id: e.id, note: e.note };
        touched = true;
      });
      if (touched && state.remote) dirty.add(`${type}|${date}`);
    }
  }
}

async function connect(remote: Remote) {
  state.remote = remote;
  save(state);
  syncOpen = true;
  render();
  await pull();
}

function makeEntry(nameHeard: string, amount: number | null, heard: string): Entry {
  const cands = state.roster.length ? rankMembers(nameHeard, state.roster) : [];
  const confident = isConfident(cands);
  const top = cands[0]?.member;
  const member = confident ? top : undefined;
  return {
    id: uid(),
    memberId: member?.id ?? null,
    name: member?.name ?? nameHeard,
    district: member?.district ?? '',
    amount: amount ?? 0,
    heard,
    nameHeard,
    candidates: cands.map((c) => c.member.id),
    needsCheck: !member || amount === null,
    note: '',
  };
}

function handleText(text: string, fromVoice: boolean) {
  const cmd = parseUtterance(text);
  const list = entriesOf(state);
  if (cmd.kind === 'undo') {
    const removed = list.pop();
    changed();
    render();
    if (fromVoice && state.speakBack && !isIOS() && removed) say(`${removed.name} 취소`);
    return;
  }
  const added: Entry[] = cmd.items.map((it) => makeEntry(it.name, it.amount, it.raw));
  if (!added.length) return;
  list.push(...added);
  changed();
  render();
  if (fromVoice && state.speakBack && !isIOS()) {
    say(added.map((e) => (e.needsCheck ? `${e.nameHeard || '이름'} 확인 필요` : `${e.name.replace(/[A-Za-z?]+$/, '')} ${formatWon(e.amount)}`)).join(', '));
  }
}

function say(text: string) {
  listener.suspend();
  speak(text, () => listener.resume());
}

function rowHtml(e: Entry, i: number): string {
  // 선택된 사람은 후보 목록에 없어도 보여 줌 (시트·엑셀에서 불러온 기록 등)
  const ids = e.memberId && !e.candidates.includes(e.memberId) ? [e.memberId, ...e.candidates] : e.candidates;
  const opts = ids
    .map((id) => byId.get(id))
    .filter((m): m is Member => !!m)
    .map((m) => `<option value="${esc(m.id)}" ${m.id === e.memberId ? 'selected' : ''}>${esc(m.name)} (${esc(m.district || '-')})</option>`)
    .join('');
  const pick = !e.memberId && e.needsCheck
    ? `<option value="__pick" selected disabled>▼ 누구인지 선택 (들은 이름: ${esc(e.nameHeard || '없음')})</option>`
    : '';
  const none = `<option value="" ${!e.memberId && !pick ? 'selected' : ''}>명단에 없음: ${esc(e.nameHeard || '(이름 없음)')}</option>`;
  return `
  <li class="entry ${e.needsCheck ? 'check' : ''}" data-id="${e.id}">
    <span class="no">${i + 1}</span>
    <div class="who">
      <select data-act="member">${pick}${opts}${none}</select>
      <small class="heard">들은 말: ${esc(e.heard)}</small>
    </div>
    <input class="amt" data-act="amount" inputmode="numeric" value="${e.amount ? e.amount.toLocaleString('ko-KR') : ''}" placeholder="금액" />
    <button class="del" data-act="del" title="삭제">✕</button>
  </li>`;
}

function render() {
  const list = entriesOf(state);
  const total = list.reduce((s, e) => s + e.amount, 0);
  const checks = list.filter((e) => e.needsCheck).length;
  const supported = speechSupported();
  app.innerHTML = `
  <header>
    <h1>헌금 계수</h1>
    <div class="row">
      <select id="type">${OFFERING_TYPES.map((t) => `<option ${t === state.type ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <input id="date" type="date" value="${state.date}" />
      <span class="week">${weekLabel(state.date)}</span>
    </div>
  </header>

  <section class="roster">
    ${state.roster.length
      ? `<span>명단 <b>${state.roster.length}명</b><br /><small>${esc(state.rosterSource)}</small></span>`
      : '<b>먼저 교인 명단 엑셀을 불러오세요.</b> 파일은 이 기기 안에서만 읽고 어디에도 올리지 않습니다.'}
    <label class="file">명단 불러오기<input id="file" type="file" accept=".xlsx" hidden /></label>
  </section>

  <details class="sync" ${syncOpen ? 'open' : ''}>
    <summary>${state.remote ? '☁️ 구글 시트 연결됨' : '☁️ 구글 시트 연결 (PC·휴대폰 함께 쓰기)'} <small id="sync-status">${esc(syncMsg)}</small></summary>
    ${state.remote
      ? `<p class="small">다른 기기는 아래 링크를 그 기기에서 한 번 열면 연결됩니다. 링크에는 암호가 들어 있으니 담당자에게만 보내세요.</p>
         <div class="row"><button id="share-link">연결 링크 보내기/복사</button><button id="pull">지금 새로고침</button><button id="disconnect" class="danger">연결 해제</button></div>`
      : `<div class="row"><input id="remote-url" placeholder="웹 앱 주소 (https://script.google.com/...)" /><input id="remote-token" placeholder="암호" type="password" /><button id="connect">연결</button></div>`}
  </details>

  <section class="voice">
    <button id="mic" class="mic ${listener.needsTap ? 'tap' : listener.listening ? 'on' : ''}" ${supported ? '' : 'disabled'}>
      ${listener.needsTap ? '🎤 눌러서 이어 말하기' : listener.listening ? '■ 듣는 중 (누르면 멈춤)' : '🎤 음성 입력 시작'}
    </button>
    <p class="hint">새로 입력한 줄이 맨 위에 나옵니다. "강나영 삼만 원", "양덕 김경미 오만 원"처럼 이름과 금액을 말하세요. 여러 명을 이어서 말해도 됩니다. "취소"는 방금 입력을 지웁니다.</p>
    <p id="interim" class="interim">${esc(interim)}</p>
    ${statusMsg ? `<p class="error">${esc(statusMsg)}</p>` : ''}
    <form id="manual" class="row">
      <input id="text" placeholder="직접 입력: 강나영 3만" autocomplete="off" />
      <button>추가</button>
    </form>
    ${isIOS()
      ? '<p class="small">아이폰에서는 소리 확인을 쓰면 마이크가 꺼져서, 화면으로만 확인합니다.</p>'
      : `<label class="small"><input id="speak" type="checkbox" ${state.speakBack ? 'checked' : ''}/> 입력 내용을 소리로 확인</label>`}
  </section>

  <section class="summary">
    <div><span>${list.length}</span>건</div>
    <div class="total">${formatWon(total)}</div>
    ${checks ? `<div class="warn">확인 필요 ${checks}건</div>` : ''}
  </section>

  <ol class="entries">${list.map(rowHtml).reverse().join('')}</ol>

  <footer class="row">
    ${state.remote ? `<button id="finalize" class="primary">완료</button>` : ''}
    <button id="export" ${list.length ? '' : 'disabled'}>엑셀 내려받기</button>
    <button id="print" ${list.length ? '' : 'disabled'}>인쇄</button>
    <button id="clear" class="danger" ${list.length ? '' : 'disabled'}>이 주 비우기</button>
  </footer>

  <div class="print-only">
    <h2>${state.date.slice(5).replace('-', '월 ')}일 ${state.type} 내역</h2>
    <table><thead><tr><th>성명</th><th>구역</th><th>금액</th><th>비고</th></tr></thead>
    <tbody>${list.map((e) => `<tr><td>${esc(e.name)}</td><td>${esc(e.district)}</td><td class="num">${e.amount.toLocaleString('ko-KR')}</td><td>${esc(e.note)}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td>합계</td><td>${list.length}건</td><td class="num">${total.toLocaleString('ko-KR')}</td><td></td></tr></tfoot></table>
  </div>`;
}

app.addEventListener('change', async (ev) => {
  const t = ev.target as HTMLInputElement;
  if (t.id === 'type') { state.type = t.value; persist(); render(); void pull(); return; }
  if (t.id === 'date') { state.date = t.value; persist(); render(); void pull(); return; }
  if (t.id === 'speak') { state.speakBack = t.checked; persist(); return; }
  if (t.id === 'file' && t.files?.[0]) { await importRoster(t.files[0]); return; }
  const li = t.closest<HTMLLIElement>('li.entry');
  if (!li) return;
  const e = entriesOf(state).find((x) => x.id === li.dataset.id);
  if (!e) return;
  if (t.dataset.act === 'member') {
    const m = byId.get(t.value);
    e.memberId = m?.id ?? null;
    e.name = m?.name ?? e.nameHeard;
    e.district = m?.district ?? '';
  } else if (t.dataset.act === 'amount') {
    const n = Number(t.value.replace(/[^0-9]/g, ''));
    e.amount = Number.isFinite(n) ? n : 0;
  }
  e.needsCheck = e.amount <= 0;
  changed();
  render();
});

app.addEventListener('click', async (ev) => {
  const t = ev.target as HTMLElement;
  if (t.id === 'mic') {
    if (listener.needsTap) listener.tapResume();
    else if (listener.listening) listener.stop();
    else listener.start();
    render();
  } else if (t.dataset.act === 'del') {
    const id = t.closest<HTMLLIElement>('li.entry')!.dataset.id;
    const list = entriesOf(state);
    list.splice(list.findIndex((x) => x.id === id), 1);
    changed();
    render();
  } else if (t.id === 'export') {
    const blob = await exportWeek(`${state.date} (${weekLabel(state.date)}) ${state.type} 내역`, entriesOf(state));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${state.type}_${state.date}.xlsx`;
    a.click();
    URL.revokeObjectURL(a.href);
  } else if (t.id === 'connect') {
    const url = document.querySelector<HTMLInputElement>('#remote-url')!.value.trim();
    const token = document.querySelector<HTMLInputElement>('#remote-token')!.value.trim();
    if (url && token) await connect({ url, token });
  } else if (t.id === 'disconnect') {
    if (confirm('이 기기에서 구글 시트 연결을 해제할까요? (시트의 데이터는 그대로 남습니다)')) {
      state.remote = null;
      syncMsg = '';
      persist();
      render();
    }
  } else if (t.id === 'pull') {
    await pull();
  } else if (t.id === 'share-link' && state.remote) {
    const link = connectLink(state.remote);
    if (navigator.share) {
      navigator.share({ title: '헌금 계수 연결', url: link }).catch(() => {});
    } else {
      await navigator.clipboard.writeText(link);
      setSync('연결 링크를 복사했습니다. 카카오톡 나와의 채팅 등에 붙여넣어 휴대폰에서 여세요.');
    }
  } else if (t.id === 'finalize' && state.remote) {
    const list = entriesOf(state);
    const checks = list.filter((e) => e.needsCheck).length;
    const name = state.type;
    const total = list.reduce((sum, e) => sum + e.amount, 0);
    const msg = !list.length
      ? `${state.date} 입력이 비어 있습니다.\n구글 시트 "${name}" 시트에서 ${state.date} 열을 지울까요?`
      : (checks ? `확인 필요 ${checks}건이 남아 있습니다.\n` : '') +
        `${state.date} ${list.length}건 ${formatWon(total)}을 구글 시트 "${name}" 시트에 저장할까요?\n(같은 날짜를 이미 저장했다면 새 내용으로 바꿉니다)`;
    if (!confirm(msg)) return;
    const btn = t as HTMLButtonElement;
    btn.disabled = true;
    btn.textContent = '저장 중…';
    try {
      clearTimeout(saveTimer);
      dirty.delete(`${state.type}|${state.date}`);
      const r = await finalizeWeek(state.remote, state.type, state.date, weekLabel(state.date), list);
      const done = list.length
        ? `"${r.sheet}" 시트에 ${state.date} 내역을 저장했습니다`
        : `"${r.sheet}" 시트에서 ${state.date} 열을 지웠습니다`;
      setSync(done);
      alert(`구글 시트 ${done}.`);
    } catch (err) {
      setSync(`완료 저장 실패: ${(err as Error).message}`);
      alert(`저장하지 못했습니다: ${(err as Error).message}`);
    }
    btn.disabled = false;
    btn.textContent = '완료';
  } else if (t.id === 'print') {
    window.print();
  } else if (t.id === 'clear') {
    if (confirm(`${state.date} ${state.type} 입력 ${entriesOf(state).length}건을 모두 지울까요?`)) {
      state.data[state.type][state.date] = [];
      changed();
      render();
    }
  }
});

app.addEventListener('toggle', (ev) => {
  if ((ev.target as HTMLElement).classList.contains('sync')) syncOpen = (ev.target as HTMLDetailsElement).open;
}, true);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void pull();
});

app.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const input = document.querySelector<HTMLInputElement>('#text')!;
  const text = input.value.trim();
  if (!text) return;
  handleText(text, false);
  document.querySelector<HTMLInputElement>('#text')?.focus();
});

async function importRoster(file: File) {
  try {
    const wb = await readWorkbook(await file.arrayBuffer());
    const sheets = findRosterSheets(wb);
    if (!sheets.length) {
      statusMsg = '"이름"과 "구역" 머리글이 있는 시트를 찾지 못했습니다.';
      render();
      return;
    }
    // 여러 시트의 명단을 합침 (같은 이름은 한 번만)
    const merged = new Map<string, Member>();
    for (const s of sheets) for (const m of readRoster(wb, s)) if (!merged.has(m.id)) merged.set(m.id, m);
    state.roster = [...merged.values()];
    state.rosterSource = sheets.map((s) => s.name).join(', ');
    byId = new Map(state.roster.map((m) => [m.id, m]));
    rematchOrphans();
    statusMsg = '';
    persist();
    if (state.remote) {
      saveRoster(state.remote, state.roster, state.rosterSource)
        .then(() => setSync('명단을 구글 시트에 저장했습니다'))
        .catch((err) => setSync(`명단 저장 실패: ${(err as Error).message}`));
    }
  } catch (err) {
    statusMsg = `명단을 읽지 못했습니다: ${(err as Error).message}`;
  }
  render();
}

render();
const linked = readConnectHash();
if (linked) void connect(linked);
else void pull();
