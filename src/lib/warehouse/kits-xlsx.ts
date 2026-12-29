/** Справочник наборов из Excel: какой товар СРМ из чего состоит. Покрыто тестами */
import ExcelJS from "exceljs";
import { lineOf, mainLine } from "./channels";
import { kitParts, lineKey, type KitRow, type Part } from "./crm";
import { GoodsFileError } from "./goods-xlsx";

export interface Kit {
  id: number;
  name: string;
  /** null — состав указан не полностью или с ошибкой */
  parts: Part[] | null;
  /** линейка: ЗДР-1, ПП-2… */
  line: string | null;
}

const HEADS = { id: /^id товара/, name: /^название товара/, first: /^первый товар/, firstQty: /^уп\. в наборе/, second: /^второй товар/, secondQty: /^уп\. второй/, third: /^третий товар/, thirdQty: /^уп\. трет/, type: /^тип строки/, line: /^линейка/ } as const;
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
    const series = new Map<number, string | null>();
    for (let i = 2; i <= ws.rowCount; i++) {
      const r = ws.getRow(i);
      const get = (h: Head) => (cols[h] ? cellText(r.getCell(cols[h]!).value) : "");
      const id = Number(get("id"));
      if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647 || !get("name") || rows.has(id)) continue;
      series.set(id, lineOf(get("line")));
      rows.set(id, { id, name: get("name").slice(0, 300), type: get("type"), first: get("first"), firstQty: count(get("firstQty")), second: get("second"), secondQty: count(get("secondQty")), third: get("third"), thirdQty: count(get("thirdQty")) });
    }
    if (!rows.size) continue;
    const list = [...rows.values()];
    const lines = [...new Set(list.flatMap((r) => (r.type === "Служебный" ? [] : [r.first, r.second, r.third ?? ""])).filter(Boolean))];
    // «Амокардин Актив 4 уп.» записан на обычный Амокардин, и линейка в строке — его: берём ту, что у строк самого «Актива»
    const own = new Map<string, Map<string, number>>();
    for (const r of list) {
      const line = series.get(r.id);
      if (!line || r.second) continue;
      const votes = own.get(lineKey(r.first)) ?? new Map<string, number>();
      own.set(lineKey(r.first), votes.set(line, (votes.get(line) ?? 0) + 1));
    }
    const lineFor = (r: KitRow, parts: Part[] | null) => {
      const votes = parts?.length === 1 && parts[0].key !== lineKey(r.first) ? own.get(parts[0].key) : undefined;
      return votes ? mainLine([...votes].map(([line, n]) => ({ line, n }))) : (series.get(r.id) ?? null);
    };
    return list.map((r) => {
      const parts = kitParts(r, lines);
      return { id: r.id, name: r.name, parts, line: lineFor(r, parts) };
    });
  }
  throw new GoodsFileError("В файле нет листа со столбцами «ID товара», «Название товара», «Первый товар» и «Уп. в наборе»");
}
