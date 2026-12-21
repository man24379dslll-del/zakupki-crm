import ExcelJS from "exceljs";
import { normKey } from "../normalize";

/** Отчёт «Склад – конструктор» в общем виде. Его даёт файл Excel, а позже — API: расчёты от источника не зависят */
export interface StockReport {
  /** за сколько дней продаж посчитан средний расход */
  salesDays: number | null;
  warehouses: { name: string; items: StockReportItem[] }[];
  /** итог по остаткам из самого отчёта — для сверки, что файл прочитан целиком */
  total: number | null;
}
export interface StockReportItem {
  name: string;
  qty: number;
  inTransit: number;
  packed: number;
  returns: number;
  returnsForecast: number;
  avgDaily: number;
}

const COLS: [keyof Omit<StockReportItem, "name">, RegExp, boolean][] = [
  ["qty", /^остатки/, true],
  ["inTransit", /^в процессе перемещения/, false],
  ["packed", /^упаковано/, false],
  ["returns", /^возвраты/, false],
  ["returnsForecast", /^прогноз возвратов/, false],
  ["avgDaily", /^средний расход/, true],
];

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
    if ("result" in v) return String(v.result ?? "");
    if ("text" in v) return String(v.text);
    return "";
  }
  return String(v);
}
function cellNum(v: ExcelJS.CellValue): number {
  const n = Number(cellText(v).replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}

export class ReportError extends Error {}

export async function parseReport(buf: Buffer): Promise<StockReport> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
  } catch {
    throw new ReportError("Файл не открывается. Нужен отчёт «Склад – конструктор», выгруженный в Excel (.xlsx)");
  }
  for (const ws of wb.worksheets) {
    // строка заголовков — в первых десяти: столбцы ищем по названию, порядок и набор полей могут отличаться
    for (let h = 1; h <= Math.min(10, ws.rowCount); h++) {
      const head = new Map<number, string>();
      ws.getRow(h).eachCell((c, i) => head.set(i, cellText(c.value).toLowerCase().replace(/\s+/g, " ").replace(/^\d+\.\s*/, "").trim()));
      const nameCol = [...head].find(([, t]) => t === "склады" || t === "склад")?.[0];
      if (!nameCol) continue;
      const cols = COLS.map(([key, re, required]) => {
        const i = [...head].find(([, t]) => re.test(t))?.[0];
        if (!i && required) throw new ReportError(`В отчёте нет столбца «${key === "qty" ? "Остатки, кол-во" : "Средний расход за день"}». Включите его в «Показать поля» и выгрузите отчёт ещё раз`);
        return [key, i ?? 0] as const;
      });
      const days = [...head.values()].map((t) => t.match(/продажи (\d+) дн/)).find(Boolean);
      return readRows(ws, h, nameCol, cols, days ? Number(days[1]) : null);
    }
  }
  throw new ReportError("Это не похоже на отчёт «Склад – конструктор»: не найден столбец «Склады»");
}

function readRows(ws: ExcelJS.Worksheet, head: number, nameCol: number, cols: (readonly [keyof Omit<StockReportItem, "name">, number])[], salesDays: number | null): StockReport {
  const out: StockReport = { salesDays, warehouses: [], total: null };
  const qtyCol = cols.find(([k]) => k === "qty")![1];
  let byKey = new Map<string, StockReportItem>();
  for (let r = head + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const no = cellText(row.getCell(1).value).trim();
    const name = cellText(row.getCell(nameCol).value).replace(/\s+/g, " ").trim();
    if (!no && !name) {
      if (out.total === null && !out.warehouses.length) out.total = cellNum(row.getCell(qtyCol).value);
      continue;
    }
    if (!name) continue;
    if (/^\d+$/.test(no)) {
      byKey = new Map();
      out.warehouses.push({ name, items: [] });
    } else if (/^\d+-\d+$/.test(no) && out.warehouses.length) {
      const v = Object.fromEntries(cols.map(([k, i]) => [k, i ? cellNum(row.getCell(i).value) : 0])) as Omit<StockReportItem, "name">;
      const k = normKey(name);
      const same = byKey.get(k);
      if (same) for (const [c] of cols) same[c] += v[c];
      else {
        const item = { name, ...v };
        byKey.set(k, item);
        out.warehouses[out.warehouses.length - 1].items.push(item);
      }
    }
  }
  if (!out.warehouses.some((w) => w.items.length))
    throw new ReportError("В отчёте нет товаров по складам. В «Детализации» выберите «Склады», затем «Складские товары»");
  return out;
}
