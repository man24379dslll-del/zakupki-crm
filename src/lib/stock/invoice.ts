import ExcelJS from "exceljs";
import { normKey } from "../normalize";

/** Накладная: общие правила, чтение шаблона и Excel в том же виде. Без базы — покрыто тестами (tests/stock.test.ts) */
export const DELIVERY_LABEL = { AVIA: "АВИА", TK: "ТК" } as const;
export type Delivery = keyof typeof DELIVERY_LABEL;
export const SHELF_OPTIONS = ["6 мес.", "12 мес.", "18 мес.", "24 мес.", "36 мес.", "48 мес.", "60 мес.", "72 мес.", "-"];

/** Коробок: 90 шт. по 60 → 1,5. Коробка не указана — null */
export const boxCount = (qty: number, box: number | null) => (box ? Math.round((qty / box) * 100) / 100 : null);

export function longDate(iso: string) {
  return new Date(iso + "T00:00:00Z").toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** «Калуга / г. Калуга, ул. … / ФИО …» → «Калуга» */
export const contactName = (details: string) => details.split("/")[0].replace(/\s+/g, " ").trim();
/** Для подсказки в списках: только адрес, без ФИО и паспорта */
export const contactAddress = (details: string) => (details.split("/")[1] ?? "").trim();
/**
 * ФИО из строки «Название / адрес / ФИО (паспорт …), тел. …» — без паспорта и телефона.
 * Ищем с конца часть, похожую на ФИО: 2–3 слова с заглавной буквы (инициалы допускаются).
 */
export function contactPerson(details: string): string | null {
  const parts = details.split("/").slice(1).reverse();
  for (const raw of parts) {
    const t = raw
      .replace(/\([^)]*\)?/g, " ")
      .replace(/,?\s*(тел|телефон|т)\.?\s*:?[\s\d+()-]*$/i, " ")
      .replace(/[\d+]+/g, " ")
      .replace(/[,;]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (/^[А-ЯЁ][а-яё-]+(\s+([А-ЯЁ][а-яё-]+|[А-ЯЁ]\.\s?([А-ЯЁ]\.)?)){1,2}$/.test(t)) return t;
  }
  return null;
}

export class TemplateError extends Error {}
export interface InvoiceTemplate {
  contacts: { name: string; details: string }[];
  goods: { name: string; box: number | null; shelf: string | null }[];
}

const cell = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") return "richText" in v ? v.richText.map((r) => r.text).join("") : "result" in v ? String(v.result ?? "") : "text" in v ? String(v.text) : "";
  return String(v);
};
const clean = (v: ExcelJS.CellValue) => cell(v).replace(/\s+/g, " ").trim();

/** Шаблон «Расходная накладная»: получатели — лист «Контрагенты», коробки и сроки годности — таблица первого листа */
export async function parseInvoiceTemplate(buf: Buffer): Promise<InvoiceTemplate> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
  } catch {
    throw new TemplateError("Файл не открывается. Нужен шаблон накладной в Excel (.xlsx)");
  }
  const out: InvoiceTemplate = { contacts: [], goods: [] };
  const people = wb.worksheets.find((w) => /контрагент/i.test(w.name));
  const seen = new Set<string>();
  people?.eachRow((r) => {
    const details = clean(r.getCell(1).value);
    const name = contactName(details);
    if (!details.includes("/") || !name || seen.has(normKey(name))) return;
    seen.add(normKey(name));
    out.contacts.push({ name, details });
  });
  for (const ws of wb.worksheets) {
    let head = 0;
    for (let i = 1; i <= Math.min(20, ws.rowCount) && !head; i++) if (/^наименование/i.test(clean(ws.getCell(i, 1).value))) head = i;
    if (!head) continue;
    for (let i = head + 1; i <= ws.rowCount; i++) {
      const name = clean(ws.getCell(i, 1).value);
      // в шаблоне «ИТОГО» стоит во втором столбце; ниже — подписи и примечание
      if (/^итого/i.test(name) || /^итого/i.test(clean(ws.getCell(i, 2).value))) break;
      if (!name) continue;
      const box = Number(cell(ws.getCell(i, 2).value));
      out.goods.push({ name, box: Number.isInteger(box) && box > 0 ? box : null, shelf: clean(ws.getCell(i, 5).value) || null });
    }
    break;
  }
  if (!out.contacts.length && !out.goods.length) throw new TemplateError("Это не похоже на шаблон накладной: нет листа «Контрагенты» и таблицы товаров");
  return out;
}

export interface InvoiceDoc {
  number: number;
  date: string;
  senderText: string;
  recipientText: string;
  delivery: Delivery | null;
  note: string | null;
  items: { name: string; boxQty: number | null; qty: number; shelfLife: string | null; note: string | null }[];
}

/** Накладная в Excel — тот же вид, что у шаблона; в таблице только товары, которые едут */
export async function invoiceXlsx(d: InvoiceDoc): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "CRM закупок";
  const ws = wb.addWorksheet("Расходная накладная", {
    pageSetup: { orientation: "portrait", paperSize: 11 as ExcelJS.PaperSize, fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.25, right: 0.25, top: 0.31, bottom: 0.31, header: 0, footer: 0 } },
  });
  const notes = d.items.some((i) => i.note);
  const last = notes ? 6 : 5;
  ws.columns = [{ width: 42.7 }, { width: 13 }, { width: 13 }, { width: 13 }, { width: 15.6 }, ...(notes ? [{ width: 26 }] : [])];
  const font = (o: Partial<ExcelJS.Font> = {}): Partial<ExcelJS.Font> => ({ name: "Arial Cyr", size: 10, ...o });
  const thin: Partial<ExcelJS.Borders> = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };
  const grey: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9D9D9" } };
  const wide = (row: number, from: number, text: string, f: Partial<ExcelJS.Font>, height: number) => {
    ws.mergeCells(row, from, row, last);
    const c = ws.getCell(row, from);
    c.value = text;
    c.font = f;
    c.alignment = { vertical: "middle", wrapText: true };
    ws.getRow(row).height = height;
  };
  wide(1, 1, `Расходная накладная № ${d.number} от ${longDate(d.date)}`, font({ size: 16, bold: true }), 23.5);
  ws.getCell(1, 1).alignment = { horizontal: "center", vertical: "middle" };
  for (const [row, label, text] of [[3, "Отправитель:", d.senderText], [4, "Получатель:", d.recipientText]] as const) {
    wide(row, 2, text, font({ size: 9, italic: true }), 40);
    ws.getCell(row, 1).value = label;
    ws.getCell(row, 1).font = font({ bold: true, italic: true, underline: true });
    ws.getCell(row, 1).alignment = { vertical: "middle" };
  }
  if (d.delivery) {
    ws.getCell(5, 1).value = "Вид отправки:";
    ws.getCell(5, 1).font = font({ bold: true, italic: true, underline: true });
    ws.getCell(5, 2).value = DELIVERY_LABEL[d.delivery];
    ws.getCell(5, 2).font = font({ bold: true });
  }
  const H = 6;
  ws.getRow(H).values = ["Наименование товарно-материальных ценностей", "Ед. изм.\n(кр. уп.)", "Кол-во\n(кор.)", "Кол-во\n(шт.)", "Срок годности\n(мес.)", ...(notes ? ["Примечание"] : [])];
  ws.getRow(H).height = 36;
  for (let c = 1; c <= last; c++) Object.assign(ws.getCell(H, c), { font: font({ bold: true }), fill: grey, border: thin, alignment: { horizontal: "center", vertical: "middle", wrapText: true } });
  d.items.forEach((it, i) => {
    const r = H + 1 + i;
    ws.getCell(r, 1).value = it.name;
    ws.getCell(r, 2).value = it.boxQty;
    // формула, как в шаблоне: поправили количество в Excel — коробки пересчитаются
    ws.getCell(r, 3).value = it.boxQty ? { formula: `ROUND(D${r}/B${r},2)`, result: boxCount(it.qty, it.boxQty) ?? 0 } : null;
    ws.getCell(r, 4).value = it.qty;
    ws.getCell(r, 5).value = it.shelfLife;
    if (notes) ws.getCell(r, 6).value = it.note;
    for (let c = 1; c <= last; c++) {
      const x = ws.getCell(r, c);
      x.border = thin;
      x.font = font({ bold: c === 1 || c === 3 });
      x.alignment = { horizontal: c === 1 || c === 6 ? "left" : "center", vertical: "middle", wrapText: true };
      if (c === 1 || c === 3 || c === 5) x.fill = grey;
    }
    ws.getRow(r).height = it.name.length > 42 || (it.note?.length ?? 0) > 26 ? 27 : 24.95;
  });
  const end = H + d.items.length;
  const t = end + 1;
  ws.getCell(t, 1).value = "ИТОГО";
  ws.getCell(t, 3).value = { formula: `SUM(C${H + 1}:C${end})`, result: Math.round(d.items.reduce((a, i) => a + (boxCount(i.qty, i.boxQty) ?? 0), 0) * 100) / 100 };
  ws.getCell(t, 4).value = { formula: `SUM(D${H + 1}:D${end})`, result: d.items.reduce((a, i) => a + i.qty, 0) };
  for (let c = 1; c <= last; c++) Object.assign(ws.getCell(t, c), { font: font({ bold: true }), border: thin, alignment: { horizontal: c === 1 ? "left" : "center", vertical: "middle" } });
  ws.getRow(t).height = 20;
  let r = t + 3;
  ws.getCell(r, 1).value = "Отпустил    ____________________________";
  ws.getCell(r, 3).value = "Получил    ______________________________";
  ws.getCell(r, 1).font = ws.getCell(r, 3).font = font({ bold: true });
  if (d.note) {
    r += 3;
    ws.getCell(r, 1).value = "Примечание:";
    ws.getCell(r, 1).font = font({ bold: true });
    for (const line of d.note.split(/\r?\n/).filter((x) => x.trim())) wide(++r, 1, line.trim(), font(), line.length > 90 ? 26 : 13);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
