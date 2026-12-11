import { describe, expect, it } from 'vitest';
import { parseAmount } from '../src/amount';
import { parseUtterance } from '../src/parse';
import { rankMembers, isConfident, nameVariants } from '../src/matcher';
import { weekLabel } from '../src/week';

describe('parseAmount', () => {
  it.each([
    ['삼만', 30000], ['삼만 원', 30000], ['3만', 30000], ['3만 5천', 35000], ['삼만오천', 35000],
    ['만원', 10000], ['만 오천', 15000], ['십만', 100000], ['오십만', 500000], ['백만', 1000000],
    ['30,000원', 30000], ['30000', 30000], ['천원', 1000], ['이십만', 200000], ['12만', 120000],
    ['십이만', 120000], ['백오십만', 1500000], ['5천', 5000], ['두 만', 20000],
  ])('%s → %d', (s, n) => expect(parseAmount(s)).toBe(n));
  it('rejects text', () => expect(parseAmount('강나영')).toBeNull());
});

describe('parseUtterance', () => {
  const items = (t: string) => {
    const r = parseUtterance(t);
    return r.kind === 'items' ? r.items.map((i) => [i.name, i.amount]) : r.kind;
  };
  it('single', () => expect(items('강나영 삼만원')).toEqual([['강나영', 30000]]));
  it('digits from engine', () => expect(items('강나영 3만 원')).toEqual([['강나영', 30000]]));
  it('multiple', () =>
    expect(items('강나영 삼만원 김광길 오만 원')).toEqual([['강나영', 30000], ['김광길', 50000]]));
  it('name starting with number char', () => expect(items('이소영 오만원')).toEqual([['이소영', 50000]]));
  it('name containing 원', () => expect(items('신원혁 십만원')).toEqual([['신원혁', 100000]]));
  it('no 원', () => expect(items('구자원 5만')).toEqual([['구자원', 50000]]));
  it('with district', () => expect(items('양덕 김경미 삼만원')).toEqual([['양덕 김경미', 30000]]));
  it('stuck together', () => expect(items('강나영삼만원')).toEqual([['강나영', 30000]]));
  it('amount with space', () => expect(items('김광길 삼만 오천원')).toEqual([['김광길', 35000]]));
  it('undo', () => expect(items('취소')).toBe('undo'));
  it('name only', () => expect(items('강나영')).toEqual([['강나영', null]]));
});

describe('matcher', () => {
  const roster = ['강나영', '강홍구(박정옥)', '김경미A', '김경미B', '이소영', '권준,하은경', '신원혁이지현'].map((n, i) => ({
    id: n, name: n, district: ['연일', '이동5', '양덕1', '지곡2', '장성1', '이동1', ''][i], pledge: null,
  }));
  it('variants', () => expect(nameVariants('강홍구(박정옥)')).toEqual(['강홍구박정옥', '강홍구', '박정옥']));
  it('exact', () => {
    const c = rankMembers('강나영', roster);
    expect(c[0].member.name).toBe('강나영');
    expect(isConfident(c)).toBe(true);
  });
  it('spouse name', () => expect(rankMembers('박정옥', roster)[0].member.name).toBe('강홍구(박정옥)'));
  it('misheard', () => expect(rankMembers('강나연', roster)[0].member.name).toBe('강나영'));
  it('ambiguous duplicates not confident', () => expect(isConfident(rankMembers('김경미', roster))).toBe(false));
  it('single-person row wins over joint row', () => {
    const r = [...roster, { id: '김동순', name: '김동순', district: '흥해2', pledge: null }, { id: '구본철 김동순', name: '구본철 김동순', district: '', pledge: null }];
    const c = rankMembers('김동순', r);
    expect(c[0].member.id).toBe('김동순');
    expect(isConfident(c)).toBe(true);
  });
  it('district disambiguates', () => {
    const c = rankMembers('지곡 김경미', roster);
    expect(c[0].member.name).toBe('김경미B');
  });
});

describe('weekLabel', () => {
  it('2026-11-29 is 11월5주', () => expect(weekLabel('2026-11-29')).toBe('11월5주'));
  it('2026-11-01 is 11월1주', () => expect(weekLabel('2026-11-01')).toBe('11월1주'));
  it('2026-12-06 is 12월1주', () => expect(weekLabel('2026-12-06')).toBe('12월1주'));
});
