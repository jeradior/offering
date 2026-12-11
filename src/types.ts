export interface Member {
  id: string; // 엑셀의 이름 그대로 (A/B 구분 포함)
  name: string;
  district: string; // 구역
  pledge: number | null; // 작정액/년
}

export interface Entry {
  id: string;
  memberId: string | null; // 명단에 없으면 null
  name: string; // 표시용 이름 (명단에 없으면 들은 그대로)
  district: string;
  amount: number;
  heard: string; // 음성인식 원문
  nameHeard: string; // 원문 중 이름 부분
  candidates: string[]; // 명단 후보 id (가까운 순)
  needsCheck: boolean; // 이름이 확실하지 않거나 금액을 못 들은 경우
  note: string;
}
