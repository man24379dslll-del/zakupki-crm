/** Справочник наборов из Excel: какой товар СРМ из чего состоит. Покрыто тестами */
import ExcelJS from "exceljs";
import { kitParts, type KitRow, type Part } from "./crm";
import { GoodsFileError } from "./goods-xlsx";

export interface Kit {
  id: number;
  name: string;
  /** null — состав указан не полностью или с ошибкой */
  parts: Part[] | null;
}

const HEADS = { id: /^id товара/, name: /^название товара/, first: /^первый товар/, firstQty: /^уп\. в наборе/, second: /^второй товар/, secondQty: /^уп\. второй/, third: /^третий товар/, thirdQty: /^уп\. трет/, type: /^тип строки/ } as const;
type Head = keyof typeof HEADS;

const cellText = (v: ExcelJS.CellValue): string => {
  if (v && typeof v === "object" && !(v instanceof Date)) {
    if ("result" in v) return cellText(v.result as ExcelJS.CellValue);
    if ("richText" in v) return v.richText.map((t) => t.text).join("");
    if ("text" in v) return String(v.text);
    return "";
  }
  return String(v ?? "").replace(/\s+/g, " ").trim();
};
const count = (s: string) => (/^\d{1,3}([.,]0+)?$/.test(s) && parseFloat(s) > 0 ? Math.round(parseFloat(s)) : null);

export async function parseKits(buf: Buffer): Promise<Kit[]> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
  } catch {
    throw new GoodsFileError("Не удалось прочитать файл. Нужен файл Excel в формате .xlsx");
  }
  for (const ws of wb.worksheets) {
    const cols: Partial<Record<Head, number>> = {};
    const top = ws.getRow(1);
    for (let c = 1; c <= Math.min(40, ws.columnCount); c++) {
      const t = cellText(top.getCell(c).value).toLowerCase();
      for (const h of Object.keys(HEADS) as Head[]) if (!cols[h] && HEADS[h].test(t)) cols[h] = c;
    }
    if (!cols.id || !cols.name || !cols.first || !cols.firstQty) continue;
    const rows = new Map<number, KitRow>();
    for (let i = 2; i <= ws.rowCount; i++) {
      const r = ws.getRow(i);
      const get = (h: Head) => (cols[h] ? cellText(r.getCell(cols[h]!).value) : "");
      const id = Number(get("id"));
      if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647 || !get("name") || rows.has(id)) continue;
      rows.set(id, { id, name: get("name").slice(0, 300), type: get("type"), first: get("first"), firstQty: count(get("firstQty")), second: get("second"), secondQty: count(get("secondQty")), third: get("third"), thirdQty: count(get("thirdQty")) });
    }
    if (!rows.size) continue;
    const list = [...rows.values()];
    const lines = [...new Set(list.flatMap((r) => (r.type === "Служебный" ? [] : [r.first, r.second, r.third ?? ""])).filter(Boolean))];
    return list.map((r) => ({ id: r.id, name: r.name, parts: kitParts(r, lines) }));
  }
  throw new GoodsFileError("В файле нет листа со столбцами «ID товара», «Название товара», «Первый товар» и «Уп. в наборе»");
}
