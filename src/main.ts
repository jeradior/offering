import './style.css';
import { formatWon } from './amount';
import { exportWeek, findRosterSheets, readRoster, readWorkbook } from './excel';
import { isConfident, rankMembers } from './matcher';
import { parseUtterance } from './parse';
import { Listener, speak, speechSupported } from './speech';
import { OFFERING_TYPES, entriesOf, load, save, type State } from './store';
import type { Entry, Member } from './types';
import { lastSunday, weekLabel } from './week';

const state: State = load(lastSunday());
let byId = new Map<string, Member>(state.roster.map((m) => [m.id, m]));
let interim = '';
let statusMsg = '';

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
    persist();
    render();
    if (fromVoice && state.speakBack && removed) say(`${removed.name} 취소`);
    return;
  }
  const added: Entry[] = cmd.items.map((it) => makeEntry(it.name, it.amount, it.raw));
  if (!added.length) return;
  list.push(...added);
  persist();
  render();
  if (fromVoice && state.speakBack) {
    say(added.map((e) => (e.needsCheck ? `${e.nameHeard || '이름'} 확인 필요` : `${e.name.replace(/[A-Za-z?]+$/, '')} ${formatWon(e.amount)}`)).join(', '));
  }
}

function say(text: string) {
  listener.suspend();
  speak(text, () => listener.resume());
}

function rowHtml(e: Entry, i: number): string {
  const opts = e.candidates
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

  <section class="voice">
    <button id="mic" class="mic ${listener.listening ? 'on' : ''}" ${supported ? '' : 'disabled'}>
      ${listener.listening ? '■ 듣는 중 (누르면 멈춤)' : '🎤 음성 입력 시작'}
    </button>
    <p class="hint">"강나영 삼만 원", "양덕 김경미 오만 원"처럼 이름과 금액을 말하세요. 여러 명을 이어서 말해도 됩니다. "취소"는 방금 입력을 지웁니다.</p>
    <p id="interim" class="interim">${esc(interim)}</p>
    ${statusMsg ? `<p class="error">${esc(statusMsg)}</p>` : ''}
    <form id="manual" class="row">
      <input id="text" placeholder="직접 입력: 강나영 3만" autocomplete="off" />
      <button>추가</button>
    </form>
    <label class="small"><input id="speak" type="checkbox" ${state.speakBack ? 'checked' : ''}/> 입력 내용을 소리로 확인</label>
  </section>

  <section class="summary">
    <div><span>${list.length}</span>건</div>
    <div class="total">${formatWon(total)}</div>
    ${checks ? `<div class="warn">확인 필요 ${checks}건</div>` : ''}
  </section>

  <ol class="entries">${list.map(rowHtml).join('')}</ol>

  <footer class="row">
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
  if (t.id === 'type') { state.type = t.value; persist(); render(); return; }
  if (t.id === 'date') { state.date = t.value; persist(); render(); return; }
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
  persist();
  render();
});

app.addEventListener('click', async (ev) => {
  const t = ev.target as HTMLElement;
  if (t.id === 'mic') {
    if (listener.listening) listener.stop();
    else listener.start();
    render();
  } else if (t.dataset.act === 'del') {
    const id = t.closest<HTMLLIElement>('li.entry')!.dataset.id;
    const list = entriesOf(state);
    list.splice(list.findIndex((x) => x.id === id), 1);
    persist();
    render();
  } else if (t.id === 'export') {
    const blob = await exportWeek(`${state.date} (${weekLabel(state.date)}) ${state.type} 내역`, entriesOf(state));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${state.type}_${state.date}.xlsx`;
    a.click();
    URL.revokeObjectURL(a.href);
  } else if (t.id === 'print') {
    window.print();
  } else if (t.id === 'clear') {
    if (confirm(`${state.date} ${state.type} 입력 ${entriesOf(state).length}건을 모두 지울까요?`)) {
      state.data[state.type][state.date] = [];
      persist();
      render();
    }
  }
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
    statusMsg = '';
    persist();
  } catch (err) {
    statusMsg = `명단을 읽지 못했습니다: ${(err as Error).message}`;
  }
  render();
}

render();
