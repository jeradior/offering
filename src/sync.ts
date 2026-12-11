// 구글 시트(Apps Script 웹 앱)와 명단·입력 내용을 주고받습니다.
import type { Entry, Member } from './types';

export interface Remote {
  url: string;
  token: string;
}

export interface RemoteData {
  roster: Member[];
  rosterSource: string;
  data: Record<string, Record<string, Entry[]>>;
}

async function call<T>(remote: Remote, body: Record<string, unknown>): Promise<T> {
  // text/plain 으로 보내야 브라우저가 사전 요청(CORS preflight)을 하지 않습니다
  const res = await fetch(remote.url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...body, token: remote.token }),
  });
  if (!res.ok) throw new Error(`연결 실패 (${res.status})`);
  const json = await res.json();
  if (!json.ok) throw new Error(json.error ?? '알 수 없는 오류');
  return json as T;
}

export const loadRemote = (r: Remote) => call<RemoteData>(r, { action: 'load' });

export const saveRoster = (r: Remote, roster: Member[], rosterSource: string) =>
  call(r, { action: 'saveRoster', roster, rosterSource });

export const saveWeek = (r: Remote, type: string, date: string, week: string, entries: Entry[]) =>
  call(r, { action: 'saveWeek', type, date, week, entries });

/** 휴대폰에서 열면 바로 연결되는 링크. # 뒤의 값은 서버로 전송되지 않습니다. */
export function connectLink(r: Remote): string {
  const payload = btoa(unescape(encodeURIComponent(JSON.stringify(r))));
  return `${location.origin}${location.pathname}#connect=${payload}`;
}

export function readConnectHash(): Remote | null {
  const m = location.hash.match(/connect=([^&]+)/);
  if (!m) return null;
  try {
    const r = JSON.parse(decodeURIComponent(escape(atob(m[1])))) as Remote;
    history.replaceState(null, '', location.pathname + location.search);
    return r.url && r.token ? r : null;
  } catch {
    return null;
  }
}

export const finalizeWeek = (r: Remote, type: string, date: string, week: string, entries: Entry[]) =>
  call<{ ok: true; sheet: string }>(r, { action: 'finalize', type, date, week, entries });
