import type { Remote } from './sync';
import type { Entry, Member } from './types';

export const OFFERING_TYPES = ['선교헌금', '목적헌금', '십일조', '감사헌금', '절기헌금', '건축헌금'] as const;

export interface State {
  roster: Member[];
  rosterSource: string;
  type: string;
  date: string;
  speakBack: boolean;
  remote: Remote | null; // 구글 시트 공유 저장소
  // data[헌금종류][날짜] = 입력 목록
  data: Record<string, Record<string, Entry[]>>;
}

const KEY = 'offering:v1';

export function load(defaultDate: string): State {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw) as State;
      return { ...s, remote: s.remote ?? null, date: defaultDate };
    }
  } catch {
    /* 손상된 데이터는 무시 */
  }
  return { roster: [], rosterSource: '', type: OFFERING_TYPES[0], date: defaultDate, speakBack: true, remote: null, data: {} };
}

export function save(s: State): void {
  localStorage.setItem(KEY, JSON.stringify(s));
}

export function entriesOf(s: State): Entry[] {
  s.data[s.type] ??= {};
  s.data[s.type][s.date] ??= [];
  return s.data[s.type][s.date];
}
