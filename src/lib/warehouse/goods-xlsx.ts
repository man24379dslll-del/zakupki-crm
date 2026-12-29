/** Файлы Excel для учёта товара: список товаров, бланки пересчёта и движения. Покрыто тестами */
import ExcelJS from "exceljs";
import { channelOf, groupOf, lineOf } from "./channels";
import { normKey } from "@/lib/normalize";
import { parseQty } from "@/lib/stock/count";
import { fieldsOf, MOVES, type GoodsSheet } from "./goods";
import { isDate } from "./month";

export class GoodsFileError extends Error {}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
function plain(v: unknown): unknown {
  if (v && typeof v === "object" && !(v instanceof Date)) {
    if ("result" in v) return plain((v as { result: unknown }).result);
    if ("richText" in v) return (v as { richText: { text: string }[] }).richText.map((t) => t.text).join("");
    if ("text" in v) return plain((v as { text: unknown }).text);
    return null; // ошибка формулы (#REF!) и прочее
  }
  return v;
}
const text = (r: ExcelJS.Row, c: number) => (c ? clean(String(plain(r.getCell(c).value) ?? "")) : "");

async function firstSheet(buf: Buffer) {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
  } catch {
    throw new GoodsFileError("Не удалось прочитать файл. Нужен файл Excel в формате .xlsx");
  }
  if (!wb.worksheets[0]) throw new GoodsFileError("В файле нет листов");
  return wb.worksheets[0];
}

/** Строка заголовков — в первых 10 строках: в ней есть столбец с названием товара */
function findHeader(ws: ExcelJS.Worksheet) {
  for (let i = 1; i <= Math.min(10, ws.rowCount); i++) {
    const r = ws.getRow(i);
    const heads: string[] = [""];
    for (let c = 1; c <= Math.min(40, ws.columnCount); c++) heads.push(text(r, c).toLowerCase());
    const name = heads.findIndex((h) => h === "товар" || h.includes("наименование") || h.startsWith("название"));
    if (name > 0) return { row: i, heads, name };
  }
  throw new GoodsFileError("В первых строках файла не найден столбец «Товар» или «Наименование»");
}

export interface ListedGoods {
  name: string;
  category: string | null;
  channel: string | null;
  line: string | null;
  mark: string | null;
}

/** Список товаров из файла: таблица склада как есть или любая таблица со столбцом «Товар». Количество не читается */
export async function parseGoodsList(buf: Buffer): Promise<ListedGoods[]> {
  const ws = await firstSheet(buf);
  const h = findHeader(ws);
  const col = (re: RegExp) => Math.max(0, h.heads.findIndex((x) => re.test(x)));
  const category = col(/направленность|категория/);
  const channel = col(/канал|направление/);
  const line = col(/^линейка/);
  const mark = col(/пометка|статус/) || (h.name !== 1 && !h.heads[1] ? 1 : 0); // в таблице склада пометка — в первом столбце без заголовка
  const out = new Map<string, ListedGoods>();
  for (let i = h.row + 1; i <= ws.rowCount; i++) {
    const r = ws.getRow(i);
    const name = text(r, h.name).slice(0, 300);
    if (!name || /^(нед|итого|всего)$/i.test(name) || /^шаблон/i.test(name) || out.has(normKey(name))) continue;
    const ch = text(r, channel);
    const group = groupOf(channelOf(ch), lineOf(text(r, line)));
    const m = `${text(r, mark)} ${ch}`;
    out.set(normKey(name), { name, category: text(r, category) || null, channel: group.channel, line: group.line, mark: /снято/i.test(m) ? "СНЯТО" : /тест/i.test(m) ? "ТЕСТ" : null });
  }
  if (!out.size) throw new GoodsFileError("В файле нет ни одного товара");
  return [...out.values()];
}

const DATE_LABEL = "Дата (не менять)";
const DOC_LABEL = "Перемещение (не менять)";
const ruDate = (iso: string) => iso.split("-").reverse().join(".");
/** Подпись, для чего бланк: tag — день или номер перемещения. По ней бланк не загрузить не туда */
const tagText = (tag: string) => `${isDate(tag) ? DATE_LABEL : DOC_LABEL} ${tag}`;

/** Бланк: пересчёт, движение за день или перемещение (tag — его номер). Код товара — в скрытом столбце */
export async function goodsBlankXlsx(kind: GoodsSheet, tag: string, goods: { id: string; name: string; category: string | null; values?: Record<string, number | null> }[], title?: string, columns = fieldsOf(kind)) {
  const fields = Object.values(columns);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(kind === "count" ? "Пересчёт" : kind === "transfer" ? "Перемещение" : "Движение");
  ws.getCell("A1").value = title ?? `${kind === "count" ? "Пересчёт товара на конец дня" : "Движение товара за"} ${ruDate(tag)}`;
  ws.getCell("A1").font = { bold: true, size: 13 };
  ws.getCell("A2").value = kind === "count" ? "Впишите, сколько штук на складе. Нет товара — 0. Не считали — оставьте пусто. Товар, которого нет в списке, впишите внизу." : kind === "transfer" ? "«Отправлено» — по документам, «Пришло» — сколько насчитали при приёмке, вместе с браком. Не пришло — 0. Товар, которого нет в списке, впишите внизу." : "Впишите количество. Пустые ячейки программа не трогает. Товар, которого нет в списке, впишите внизу.";
  ws.getCell("A2").font = { color: { argb: "FF475569" } };
  const h = ws.getRow(4);
  h.values = ["Товар", "Категория", ...fields, "Код (не менять)"];
  h.font = { bold: true };
  h.eachCell((c) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
    c.border = { bottom: { style: "thin" } };
  });
  goods.forEach((g, i) => {
    const r = ws.getRow(5 + i);
    r.values = [g.name, g.category, ...Object.keys(columns).map((f) => g.values?.[f] ?? null), g.id];
    for (let c = 3; c < 3 + fields.length; c++) r.getCell(c).border = { bottom: { style: "hair" }, left: { style: "hair" }, right: { style: "hair" } };
  });
  ws.getColumn(1).width = 58;
  ws.getColumn(2).width = 20;
  fields.forEach((_, i) => (ws.getColumn(3 + i).width = 14));
  ws.getColumn(3 + fields.length).hidden = true;
  ws.getColumn(4 + fields.length).hidden = true;
  ws.getCell(1, 4 + fields.length).value = tagText(tag);
  ws.views = [{ state: "frozen", ySplit: 4, xSplit: 1 }];
  ws.pageSetup = { orientation: kind === "count" ? "portrait" : "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "4:4" };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export interface BlankData {
  /** «товар|поле» → количество; повторы одного товара сложены */
  cells: { goodsId: string; field: string; qty: number }[];
  /** товары, которых нет в списке */
  unknown: { name: string; values: Record<string, number> }[];
}

/** Заполненный бланк или любая таблица со столбцом «Товар» и столбцами с такими же названиями, как в программе */
export async function parseGoodsBlank(kind: GoodsSheet, tag: string, buf: Buffer, goods: { id: string; key: string }[]): Promise<BlankData> {
  const ws = await firstSheet(buf);
  for (let c = 1; c <= Math.min(40, ws.columnCount); c++) {
    const t = text(ws.getRow(1), c);
    if ((!t.startsWith(DATE_LABEL) && !t.startsWith(DOC_LABEL)) || t === tagText(tag)) continue;
    const d = t.slice(DATE_LABEL.length).trim();
    if (t.startsWith(DATE_LABEL) && isDate(d) && isDate(tag)) throw new GoodsFileError(`Это бланк за ${ruDate(d)}, а на странице открыт день ${ruDate(tag)}. Выберите на странице нужный день`);
    throw new GoodsFileError("Это бланк от другой страницы или другого перемещения. Скачайте бланк здесь и заполните его");
  }
  const h = findHeader(ws);
  const fields = fieldsOf(kind);
  const cols = Object.entries(fields).flatMap(([f, label]) => {
    let c = h.heads.findIndex((x) => x && normKey(x) === normKey(label));
    // до 28.12.2026 столбец «Отправлено» назывался «Отгружено»: старые бланки и таблицы должны загружаться
    if (c < 0 && kind === "moves" && f === "shipped") c = h.heads.indexOf("отгружено");
    // в накладных обычно один столбец «Количество»
    if (c < 0 && kind === "transfer" && f === "sent") c = h.heads.findIndex((x) => /^(количество|кол-во)/.test(x));
    return c > 0 ? [[f, c] as const] : [];
  });
  const foreign = kind === "moves" ? [MOVES.income.label, MOVES.sent.label].map((l) => h.heads.findIndex((x) => x && normKey(x) === normKey(l))).filter((c) => c > 0) : [];
  if (!cols.length && foreign.length) throw new GoodsFileError("Приход и отправку на другие склады вносят на странице «Перемещения»");
  if (!cols.length) throw new GoodsFileError(`В файле нет ни одного из столбцов: ${Object.values(fields).map((l) => `«${l}»`).join(", ")}`);
  const idCol = h.heads.findIndex((x) => x.startsWith("код (не менять)"));
  const byId = new Set(goods.map((g) => g.id));
  const byKey = new Map(goods.map((g) => [g.key, g.id]));
  const sums = new Map<string, number>();
  const unknown = new Map<string, BlankData["unknown"][number]>();
  const errors: string[] = [];
  for (let i = h.row + 1; i <= ws.rowCount; i++) {
    const r = ws.getRow(i);
    const name = text(r, h.name).slice(0, 300);
    const code = idCol > 0 ? text(r, idCol) : "";
    const id = byId.has(code) ? code : byKey.get(normKey(name));
    if (foreign.some((c) => Number(plain(r.getCell(c).value)) > 0)) throw new GoodsFileError(`В файле заполнены «${MOVES.income.label}» или «${MOVES.sent.label}». Их вносят на странице «Перемещения»: уберите эти столбцы из файла`);
    const vals: Record<string, number> = {};
    for (const [f, c] of cols) {
      const q = parseQty(plain(r.getCell(c).value));
      if (q === "bad" || (q !== null && q > 999_999)) errors.push(`строка ${i}${name ? ` («${name}»)` : ""}, ${fields[f]}: нужно целое число от 0`);
      else if (q !== null && (kind !== "moves" || q > 0)) vals[f] = q;
    }
    if (!Object.keys(vals).length || /^(итого|всего)$/i.test(name)) continue;
    if (id) for (const [f, q] of Object.entries(vals)) sums.set(`${id}|${f}`, (sums.get(`${id}|${f}`) ?? 0) + q);
    else if (!normKey(name)) errors.push(`строка ${i}: есть количество, но нет названия товара`);
    else {
      const u = unknown.get(normKey(name)) ?? { name, values: {} };
      for (const [f, q] of Object.entries(vals)) u.values[f] = (u.values[f] ?? 0) + q;
      unknown.set(normKey(name), u);
    }
  }
  if (errors.length) throw new GoodsFileError(`В файле ошибки: ${errors.slice(0, 5).join("; ")}${errors.length > 5 ? ` и ещё ${errors.length - 5}` : ""}`);
  if (!sums.size && !unknown.size) throw new GoodsFileError("В файле нет заполненных количеств");
  return { cells: [...sums].map(([k, qty]) => ({ goodsId: k.slice(0, 36), field: k.slice(37), qty })), unknown: [...unknown.values()] };
}

