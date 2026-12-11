import ExcelJS from 'exceljs';
import type { Entry, Member } from './types';

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('text' in v) return String(v.text);
    if (v instanceof Date) return v.toISOString();
  }
  return String(v).trim();
}

function cellNum(v: ExcelJS.CellValue): number | null {
  if (typeof v === 'number') return v;
  if (v && typeof v === 'object' && 'result' in v && typeof v.result === 'number') return v.result;
  const n = Number(cellText(v).replace(/,/g, ''));
  return Number.isFinite(n) && n !== 0 ? n : null;
}

export interface SheetInfo {
  name: string;
  headerRow: number;
  cols: { name: number; district: number; pledge: number };
}

export async function readWorkbook(file: ArrayBuffer): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(file);
  return wb;
}

/** '이름'·'구역' 머리글이 있는 시트를 찾습니다 */
export function findRosterSheets(wb: ExcelJS.Workbook): SheetInfo[] {
  const out: SheetInfo[] = [];
  wb.eachSheet((ws) => {
    if (/인쇄|출력/.test(ws.name)) return; // 매주 인쇄용 시트는 명단이 아님
    for (let r = 1; r <= Math.min(20, ws.rowCount); r++) {
      const row = ws.getRow(r);
      let name = 0, district = 0, pledge = 0;
      row.eachCell((cell, c) => {
        const t = cellText(cell.value).replace(/\s/g, '');
        if (t === '이름' || t === '성명') name ||= c;
        else if (t === '구역') district ||= c;
        else if (t.includes('작정')) pledge ||= c;
      });
      if (name && district) {
        out.push({ name: ws.name, headerRow: r, cols: { name, district, pledge } });
        break;
      }
    }
  });
  return out;
}

export function readRoster(wb: ExcelJS.Workbook, info: SheetInfo): Member[] {
  const ws = wb.getWorksheet(info.name)!;
  const members: Member[] = [];
  const seen = new Set<string>();
  for (let r = info.headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const nameVal = row.getCell(info.cols.name).value;
    if (typeof nameVal === 'number') continue; // 합계 행
    const name = cellText(nameVal);
    if (!name || !/[가-힣]/.test(name) || /합계|총액|헌금\s*\(/.test(name)) continue;
    const district = cellText(row.getCell(info.cols.district).value);
    // 목적헌금 시트의 선교사 묶음 제목 행
    if (!district && /선교사|목사님$/.test(name)) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    members.push({
      id: name,
      name,
      district,
      pledge: info.cols.pledge ? cellNum(row.getCell(info.cols.pledge).value) : null,
    });
  }
  return members;
}

export async function exportWeek(title: string, entries: Entry[]): Promise<Blob> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('헌금내역');
  ws.addRow([title]).font = { bold: true, size: 14 };
  const header = ws.addRow(['순번', '성명', '구역', '금액', '비고']);
  header.font = { bold: true };
  entries.forEach((e, i) => ws.addRow([i + 1, e.name, e.district, e.amount, e.note]));
  const total = entries.reduce((s, e) => s + e.amount, 0);
  ws.addRow(['', '합계', `${entries.length}건`, total, '']).font = { bold: true };
  ws.getColumn(2).width = 22;
  ws.getColumn(3).width = 10;
  ws.getColumn(4).width = 12;
  ws.getColumn(4).numFmt = '#,##0';
  ws.getColumn(5).width = 20;
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
