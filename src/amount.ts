// 한국어 금액 표현("삼만오천", "3만 5천", "30,000", "만원")을 숫자로 바꿉니다.

const DIGITS: Record<string, number> = {
  영: 0, 공: 0, 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 륙: 6, 칠: 7, 팔: 8, 구: 9,
  // 음성인식이 고유어로 내놓는 경우
  한: 1, 두: 2, 세: 3, 네: 4,
};
const SMALL: Record<string, number> = { 십: 10, 백: 100, 천: 1000 };
const BIG: Record<string, number> = { 만: 10_000, 억: 100_000_000 };

/** 금액을 이루는 글자인지 (숫자, 한자어 수사, 단위, 쉼표) */
export function isAmountChar(ch: string): boolean {
  return /[0-9,.]/.test(ch) || ch in DIGITS || ch in SMALL || ch in BIG;
}

/**
 * 금액 문자열을 숫자로. 해석할 수 없으면 null.
 * "원", 공백, 쉼표는 무시합니다.
 */
export function parseAmount(raw: string): number | null {
  const s = raw.replace(/[\s,원]/g, '');
  if (!s) return null;
  let total = 0; // 만/억 단위로 확정된 값
  let section = 0; // 만 미만 구간 값
  let current: number | null = null; // 아직 단위가 붙지 않은 숫자
  let sawSomething = false;
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/[0-9]/.test(ch)) {
      let j = i;
      while (j < s.length && /[0-9.]/.test(s[j])) j++;
      const n = Number(s.slice(i, j));
      if (Number.isNaN(n)) return null;
      current = (current ?? 0) + n;
      sawSomething = true;
      i = j;
      continue;
    }
    if (ch in DIGITS) {
      current = DIGITS[ch];
      sawSomething = true;
    } else if (ch in SMALL) {
      section += (current ?? 1) * SMALL[ch];
      current = null;
      sawSomething = true;
    } else if (ch in BIG) {
      const part = section + (current ?? 0);
      total += (part === 0 ? 1 : part) * BIG[ch];
      section = 0;
      current = null;
      sawSomething = true;
    } else {
      return null;
    }
    i++;
  }
  if (!sawSomething) return null;
  const value = Math.round(total + section + (current ?? 0));
  return value > 0 ? value : null;
}

export function formatWon(n: number): string {
  return n.toLocaleString('ko-KR') + '원';
}
