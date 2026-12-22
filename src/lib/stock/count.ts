/**
 * Инвентаризация: сличение факта с учётом, повторный пересчёт, пересортица, акт списания.
 * Чистые функции — покрыты тестами (tests/stock-count.test.ts).
 */
import ExcelJS from "exceljs";
import { normKey } from "@/lib/normalize";

export type CountStatus = "PLANNED" | "COUNTING" | "RECOUNT" | "REVIEW" | "APPROVED" | "CANCELLED";
export const COUNT_STATUS: Record<CountStatus, { label: string; tone: string }> = {
  PLANNED: { label: "Назначена", tone: "blue" },
  COUNTING: { label: "Идёт пересчёт", tone: "amber" },
  RECOUNT: { label: "Повторный пересчёт", tone: "amber" },
  REVIEW: { label: "На проверке", tone: "violet" },
  APPROVED: { label: "Утверждена", tone: "green" },
  CANCELLED: { label: "Отменена", tone: "gray" },
};

export interface CountLine {
  id: string;
  name: string;
  book: number;
  cost: number | null;
  counted: number | null;
  recounted: number | null;
  defect: number;
  isExtra: boolean;
  /// причина расхождения — пишет руководитель на проверке
  reason?: string | null;
}
export interface Regrade {
  id?: string;
  shortLineId: string;
  surplusLineId: string;
  qty: number;
}

/** Факт: повторный пересчёт, если был, иначе первый */
export const factOf = (l: Pick<CountLine, "counted" | "recounted">) => l.recounted ?? l.counted;

/** Что пересчитать ещё раз: всё, где первый пересчёт не совпал с учётом (считающий не знает, в какую сторону) */
export function needRecount(lines: CountLine[]): string[] {
  return lines.filter((l) => l.counted !== null && l.counted !== l.book).map((l) => l.id);
}

/** Пустые строки пересчёта (не заполнено ни число, ни 0) */
export const unfilled = (lines: CountLine[], phase: "COUNTING" | "RECOUNT", recountIds?: Set<string>) =>
  lines.filter((l) => (phase === "COUNTING" ? l.counted === null : recountIds?.has(l.id) && l.recounted === null));

const r2 = (v: number) => Math.round(v * 100) / 100;

export interface CompareRow extends CountLine {
  fact: number;
  /** факт − учёт, до пересортицы */
  diff: number;
  /** сколько закрыто пересортицей: у недостачи — плюс, у излишка — минус */
  regrade: number;
  surplus: number;
  shortage: number;
  surplusSum: number | null;
  shortageSum: number | null;
  defectSum: number | null;
}

/** Сличительная ведомость: излишки и недостачи после зачёта пересортицы, в штуках и по себестоимости */
export function compare(lines: CountLine[], regrades: Regrade[] = []) {
  const reg = new Map<string, number>();
  for (const g of regrades) {
    reg.set(g.shortLineId, (reg.get(g.shortLineId) ?? 0) + g.qty);
    reg.set(g.surplusLineId, (reg.get(g.surplusLineId) ?? 0) - g.qty);
  }
  const rows: CompareRow[] = lines.map((l) => {
    const fact = factOf(l) ?? 0;
    const diff = fact - l.book;
    const regrade = reg.get(l.id) ?? 0;
    const net = diff + regrade;
    const surplus = Math.max(0, net);
    const shortage = Math.max(0, -net);
    const sum = (q: number) => (q && l.cost !== null ? r2(q * l.cost) : q ? null : 0);
    return { ...l, fact, diff, regrade, surplus, shortage, surplusSum: sum(surplus), shortageSum: sum(shortage), defectSum: sum(l.defect) };
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  // пересортица в рублях: недостающий товар дороже — разница остаётся недостачей
  const regradeSum = r2(regrades.reduce((a, g) => a + g.qty * ((byId.get(g.shortLineId)?.cost ?? 0) - (byId.get(g.surplusLineId)?.cost ?? 0)), 0));
  const add = (f: (r: CompareRow) => number | null) => r2(rows.reduce((a, r) => a + (f(r) ?? 0), 0));
  return {
    rows,
    totals: {
      book: add((r) => r.book),
      fact: add((r) => r.fact),
      surplus: add((r) => r.surplus),
      surplusSum: add((r) => r.surplusSum),
      shortage: add((r) => r.shortage),
      shortageSum: add((r) => r.shortageSum),
      defect: add((r) => r.defect),
      defectSum: add((r) => r.defectSum),
      regrade: r2(regrades.reduce((a, g) => a + g.qty, 0)),
      regradeSum,
      /** строк, где сумма неизвестна (нет себестоимости в СРМ) */
      noCost: rows.filter((r) => (r.surplus || r.shortage || r.defect) && r.cost === null).length,
    },
  };
}

/** Можно ли зачесть пересортицу: недостача у одного, излишек у другого, и количество не больше оставшегося */
export function checkRegrade(lines: CountLine[], regrades: Regrade[], add: Regrade): string | null {
  if (add.shortLineId === add.surplusLineId) return "Выберите два разных товара";
  if (!(add.qty > 0)) return "Количество — больше нуля";
  const { rows } = compare(lines, regrades);
  const s = rows.find((r) => r.id === add.shortLineId);
  const p = rows.find((r) => r.id === add.surplusLineId);
  if (!s || !p) return "Товар не найден";
  if (s.shortage < add.qty) return `У «${s.name}» недостача ${s.shortage} шт. — зачесть ${add.qty} нельзя`;
  if (p.surplus < add.qty) return `У «${p.name}» излишек ${p.surplus} шт. — зачесть ${add.qty} нельзя`;
  return null;
}

const firstWord = (name: string) => normKey(name).split(" ")[0] ?? "";

/** Подсказка пересортицы: недостача и излишек у товаров с одинаковым первым словом («Тензактив 30» и «Тензактив 60») */
export function suggestRegrades(lines: CountLine[], regrades: Regrade[] = []): Regrade[] {
  const { rows } = compare(lines, regrades);
  const short = rows.filter((r) => r.shortage > 0).map((r) => ({ ...r, left: r.shortage }));
  const surplus = rows.filter((r) => r.surplus > 0).map((r) => ({ ...r, left: r.surplus }));
  const out: Regrade[] = [];
  for (const s of short)
    for (const p of surplus) {
      if (!s.left || !p.left || firstWord(s.name) !== firstWord(p.name) || firstWord(s.name).length < 3) continue;
      const q = Math.min(s.left, p.left);
      out.push({ shortLineId: s.id, surplusLineId: p.id, qty: q });
      s.left -= q;
      p.left -= q;
    }
  return out;
}

export const WRITEOFF_REASONS = ["Бой", "Брак", "Истёк срок годности", "Порча", "Недостача при инвентаризации"] as const;

/** Строки акта списания по итогам инвентаризации: недостача после пересортицы и найденный брак/просрочка */
export function writeoffFromCount(rows: CompareRow[]) {
  const out: { productId?: string | null; lineId: string; name: string; qty: number; cost: number | null; reason: string }[] = [];
  for (const r of rows) {
    if (r.shortage > 0) out.push({ lineId: r.id, name: r.name, qty: r.shortage, cost: r.cost, reason: "Недостача при инвентаризации" });
    if (r.defect > 0) out.push({ lineId: r.id, name: r.name, qty: r.defect, cost: r.cost, reason: "Брак / истёк срок годности (инвентаризация)" });
  }
  return out;
}

/** Целое неотрицательное число из поля; пусто — null */
export function parseQty(v: unknown): number | null | "bad" {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Number.isInteger(v) && v >= 0 && v < 1e9 ? v : "bad";
  const s = String(v).replace(/\s/g, "").replace(",", ".");
  if (!s) return null;
  const n = Number(s);
  return Number.isInteger(n) && n >= 0 && n < 1e9 ? n : "bad";
}

// ---------- бланк пересчёта в Excel ----------
const ID_COL = 7;
const FIRST = 6;

/** Бланк для склада без входа в программу: товары без учётного количества («вслепую») */
export async function countBlankXlsx(c: { number: number; warehouse: string; date: string; responsible: string | null; recount: boolean }, lines: { id: string; name: string }[]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(c.recount ? "Повторный пересчёт" : "Пересчёт");
  ws.getColumn(1).width = 6;
  ws.getColumn(2).width = 58;
  ws.getColumn(3).width = 14;
  ws.getColumn(4).width = 16;
  ws.getColumn(5).width = 30;
  ws.getColumn(ID_COL).hidden = true;
  ws.getCell("A1").value = `${c.recount ? "Повторный пересчёт" : "Инвентаризация"} № ${c.number} — ${c.warehouse}, ${c.date}`;
  ws.getCell("A1").font = { bold: true, size: 13 };
  ws.getCell("A2").value = `Ответственный: ${c.responsible ?? "________________"}`;
  ws.getCell("A3").value = c.recount
    ? "Пересчитайте эти товары ещё раз, заново, не глядя на прошлый счёт. Впишите, сколько штук на складе."
    : "Впишите, сколько штук каждого товара на складе. Нет товара — 0. Собранные, но не отданные курьеру заказы и непринятые возвраты не считайте — отложите их отдельно.";
  ws.getCell("A4").value = "Товар, которого нет в списке, впишите внизу: название и количество. Строки и столбцы не удаляйте.";
  for (const a of ["A3", "A4"]) ws.getCell(a).font = { color: { argb: "FF475569" } };
  const h = ws.getRow(FIRST - 1);
  h.values = ["№", "Товар", "Факт, шт.", "Из них брак / просрочка", "Примечание"];
  h.font = { bold: true };
  h.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
    cell.border = { bottom: { style: "thin" } };
  });
  lines.forEach((l, i) => {
    const r = ws.getRow(FIRST + i);
    r.getCell(1).value = i + 1;
    r.getCell(2).value = l.name;
    r.getCell(ID_COL).value = l.id;
    for (const col of [3, 4]) r.getCell(col).border = { bottom: { style: "hair" }, left: { style: "hair" }, right: { style: "hair" } };
  });
  for (let i = 0; i < 15; i++) ws.getRow(FIRST + lines.length + i).getCell(1).value = lines.length + i + 1;
  ws.views = [{ state: "frozen", ySplit: FIRST - 1 }];
  const end = FIRST + lines.length + 17;
  ws.getCell(`B${end}`).value = "Пересчитал(а): ____________________ / ____________________ /   «___» __________ 20__ г.";
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export class BlankError extends Error {}

/** Читает заполненный бланк: по строкам с кодом — факт и брак, ниже — найденные товары не из списка */
export async function parseCountBlank(buf: Buffer, ids: Set<string>) {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
  } catch {
    throw new BlankError("Не удалось прочитать файл. Нужен бланк пересчёта в формате .xlsx, скачанный из программы");
  }
  const ws = wb.worksheets[0];
  if (!ws) throw new BlankError("В файле нет листов");
  const cell = (r: ExcelJS.Row, c: number) => {
    const v = r.getCell(c).value as unknown;
    if (v && typeof v === "object" && "result" in (v as object)) return (v as { result: unknown }).result;
    return v;
  };
  const known: { id: string; counted: number | null; defect: number | null; note: string | null }[] = [];
  const extra: { name: string; counted: number; defect: number | null }[] = [];
  const errors: string[] = [];
  ws.eachRow((r, i) => {
    if (i < FIRST) return;
    const id = String(cell(r, ID_COL) ?? "").trim();
    const name = String(cell(r, 2) ?? "").replace(/\s+/g, " ").trim();
    const q = parseQty(cell(r, 3));
    const d = parseQty(cell(r, 4));
    const note = String(cell(r, 5) ?? "").trim() || null;
    if (q === "bad" || d === "bad") return void errors.push(`строка ${i}${name ? ` («${name}»)` : ""}: количество — целое число от 0`);
    if (id) {
      if (!ids.has(id)) return;
      if (d !== null && q !== null && d > q) return void errors.push(`строка ${i} («${name}»): брака больше, чем всего`);
      known.push({ id, counted: q, defect: d, note });
    } else if (name && /^[^\d]/.test(name) && !/^Пересчитал/i.test(name)) {
      if (q === null) return void errors.push(`строка ${i} («${name}»): укажите количество`);
      extra.push({ name: name.slice(0, 300), counted: q, defect: d });
    }
  });
  if (errors.length) throw new BlankError(`В бланке ошибки: ${errors.slice(0, 5).join("; ")}${errors.length > 5 ? ` и ещё ${errors.length - 5}` : ""}`);
  if (!known.length) throw new BlankError("В файле не найдено строк этой инвентаризации. Скачайте бланк заново из программы и заполните его");
  return { known, extra };
}

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/ё/g, "е")
    .split(/[\s.]+/)
    .filter((w) => w.length > 1);
/** Сотрудник с тем же ФИО: все слова его имени есть в ФИО получателя (порядок и отчество не важны) */
export function samePerson(fio: string, userName: string) {
  const f = new Set(words(fio));
  const u = words(userName);
  return u.length >= 2 && u.every((w) => f.has(w));
}
