import { isAmountChar, parseAmount } from './amount';

export interface Spoken {
  name: string; // 이름(+구역) 부분
  amount: number | null;
  raw: string;
}

export type Command = { kind: 'undo' } | { kind: 'items'; items: Spoken[] };

const UNDO = /^(취소|삭제|지워|방금\s*(거|것)?\s*(취소|삭제))/;
const HAS_UNIT = /[0-9십백천만억]/;

function isAmountToken(tok: string): boolean {
  return tok.length > 0 && [...tok].every(isAmountChar) && HAS_UNIT.test(tok);
}

/**
 * 한 번 말한 내용을 "이름 금액" 묶음으로 나눕니다.
 * 예) "강나영 삼만원 김광길 오만 원" → [강나영 30000, 김광길 50000]
 * 이름 속 "원"(신원혁 등)은 금액 뒤가 아니면 나누지 않습니다.
 */
export function parseUtterance(text: string): Command {
  const t = text.trim().replace(/[.!?]/g, ' ');
  if (UNDO.test(t)) return { kind: 'undo' };
  const segments: string[] = [];
  let start = 0;
  for (let i = 0; i < t.length; i++) {
    if (t[i] !== '원') continue;
    const next = t[i + 1];
    if (next !== undefined && next !== ' ' && next !== ',') continue;
    // 바로 앞이 금액이어야 구분점으로 인정
    const before = t.slice(start, i).trimEnd();
    const lastTok = before.split(/\s+/).pop() ?? '';
    if (!HAS_UNIT.test(lastTok.slice(-1)) && !/[일이삼사오육칠팔구]$/.test(lastTok)) continue;
    segments.push(t.slice(start, i));
    start = i + 1;
  }
  segments.push(t.slice(start));
  const items: Spoken[] = [];
  for (const seg of segments) {
    const item = splitSegment(seg.trim());
    if (item) items.push(item);
  }
  return { kind: 'items', items };
}

export function splitSegment(seg: string): Spoken | null {
  if (!seg) return null;
  const tokens = seg.split(/[\s,]+/).filter(Boolean);
  let j = tokens.length;
  while (j > 1 && isAmountToken(tokens[j - 1])) j--;
  let nameTokens = tokens.slice(0, j);
  let amountText = tokens.slice(j).join('');
  if (j === tokens.length) {
    // 마지막 단어에 이름과 금액이 붙어 있는 경우("이소영삼만") 또는 금액만 말한 경우
    const last = tokens[tokens.length - 1];
    let k = last.length;
    while (k > 0 && isAmountChar(last[k - 1])) k--;
    // 금액은 0(영/공)으로 시작하지 않으므로 "강나영삼만"의 '영'은 이름에 남김
    while (k < last.length && /[영공]/.test(last[k])) k++;
    const suffix = last.slice(k);
    if (isAmountToken(suffix) && (parseAmount(suffix) ?? 0) >= 100) {
      amountText = suffix;
      nameTokens = [...tokens.slice(0, -1), last.slice(0, k)].filter(Boolean);
    }
  }
  const amount = amountText ? parseAmount(amountText) : null;
  const name = nameTokens.join(' ').trim();
  if (!name && amount === null) return null;
  return { name, amount: amount !== null && amount >= 100 ? amount : null, raw: seg };
}
