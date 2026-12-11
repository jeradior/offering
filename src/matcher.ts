import { similarity } from './hangul';
import type { Member } from './types';

/** 한 행의 이름에서 부를 수 있는 이름들: "강홍구(박정옥)" → [강홍구박정옥, 강홍구, 박정옥] */
export function nameVariants(raw: string): string[] {
  const base = raw.replace(/[A-Za-z?]+$/, '').trim();
  const out = new Set<string>();
  out.add(base.replace(/[^가-힣]/g, ''));
  for (const part of base.split(/[,()\s/·]+/)) {
    const p = part.replace(/[^가-힣]/g, '').replace(/외$/, '');
    if (p.length >= 2) out.add(p);
  }
  return [...out].filter(Boolean);
}

export interface Candidate {
  member: Member;
  score: number;
}

export function rankMembers(heard: string, roster: Member[], limit = 5): Candidate[] {
  const words = heard.split(/\s+/).filter(Boolean);
  const compact = heard.replace(/[^가-힣]/g, '');
  if (!compact) return [];
  const scored: Candidate[] = [];
  for (const member of roster) {
    let best = 0;
    let districtBonus = 0;
    const variants = nameVariants(member.name);
    // 한 사람 이름으로 된 줄("김동순")을 부부·공동 줄("구본철 김동순")보다 우선
    const whole = variants[0];
    const single = variants.length === 1;
    const exactWhole = single && (compact === whole || words.some((w) => w.replace(/[^가-힣]/g, '') === whole));
    for (const v of variants) {
      best = Math.max(best, similarity(compact, v));
      // 구역을 같이 말한 경우("양덕 김경미") 이름 부분만 떼어 비교
      for (const w of words) best = Math.max(best, similarity(w.replace(/[^가-힣]/g, ''), v));
    }
    if (member.district) {
      const d = member.district.replace(/[0-9]/g, '');
      if (d && words.some((w) => w.startsWith(d))) districtBonus = 0.05;
    }
    scored.push({ member, score: best + districtBonus + (exactWhole ? 0.1 : 0) });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

/** 자동으로 확정해도 될 만큼 확실한지 */
export function isConfident(c: Candidate[]): boolean {
  if (c.length === 0) return false;
  const [first, second] = c;
  if (first.score < 0.75) return false;
  if (second && first.score - second.score < 0.08) return false;
  return true;
}
