/** 주일 날짜(YYYY-MM-DD) → 엑셀 열 이름 "11월5주" (그 달 몇 번째 주일인지) */
export function weekLabel(isoDate: string): string {
  const [, m, d] = isoDate.split('-').map(Number);
  return `${m}월${Math.floor((d - 1) / 7) + 1}주`;
}

/** 오늘 또는 가장 최근 주일 */
export function lastSunday(today = new Date()): string {
  const d = new Date(today);
  d.setDate(d.getDate() - d.getDay());
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
