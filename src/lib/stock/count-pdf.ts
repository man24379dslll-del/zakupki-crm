/**
 * Пересчёт из PDF: документ «Инвентаризация», распечатанный из СРМ (№, товар, количество).
 * Разбор и сопоставление — чистые функции, покрыты тестами (tests/stock-count-pdf.test.ts; настоящий файл — TEST_COUNT_PDF).
 */
import { normKey } from "@/lib/normalize";
import { BlankError } from "./count";

/** Кусок текста на странице: x — слева, y — снизу вверх, w — ширина */
export interface PdfItem {
  s: string;
  x: number;
  y: number;
  w: number;
}
export interface PdfDoc {
  number: string | null;
  warehouse: string | null;
  /** «YYYY-MM-DD HH:mm:ss», время СРМ (московское) */
  date: string | null;
  type: string | null;
  status: string | null;
  /** qty null — количество не целое, прочитать как штуки нельзя */
  rows: { name: string; qty: number | null; raw: string }[];
}

const MAX_PAGES = 100;
export const isPdf = (buf: Buffer) => buf.subarray(0, 1024).includes("%PDF-");

const NOT_CRM = "Это не документ «Инвентаризация» из СРМ. Откройте документ в СРМ, распечатайте его в PDF и загрузите этот файл";
const LABELS = ["№ документа", "Склад источник", "Склад получатель", "Дата документа", "Тип документа", "Основание", "Статус документа", "Комментарий"];
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

export async function readCountPdf(buf: Buffer): Promise<PdfDoc> {
  const { getDocumentProxy } = await import("unpdf");
  const pages: PdfItem[][] = [];
  try {
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    try {
      if (pdf.numPages > MAX_PAGES) throw new BlankError(`В файле больше ${MAX_PAGES} страниц — это не документ инвентаризации`);
      for (let p = 1; p <= pdf.numPages; p++) {
        const t = await (await pdf.getPage(p)).getTextContent();
        pages.push(t.items.flatMap((i) => ("str" in i && i.str.trim() ? [{ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width }] : [])));
      }
    } finally {
      await pdf.loadingTask.destroy();
    }
  } catch (e) {
    if (e instanceof BlankError) throw e;
    throw new BlankError("Не удалось прочитать PDF: файл повреждён или закрыт паролем");
  }
  return parseCountPdf(pages);
}

/** Таблица разбирается по положению столбцов; название в несколько строк собирается вокруг строки с номером */
export function parseCountPdf(pages: PdfItem[][]): PdfDoc {
  if (!pages.some((p) => p.length)) throw new BlankError("В PDF нет текста — похоже, это скан или фото. Нужен PDF, сохранённый из СРМ, либо заполненный бланк Excel");
  const head = pages[0].find((i) => /^№\s*п/.test(clean(i.s)));
  const same = (a: PdfItem, b: PdfItem) => Math.abs(a.y - b.y) <= 3;
  const qtyHead = head && pages[0].find((i) => same(i, head) && /^Количество/.test(clean(i.s)));
  if (!head || !qtyHead) throw new BlankError(NOT_CRM);

  const top = clean(
    pages[0]
      .filter((i) => i.y > head.y + 3)
      .map((i) => i.s)
      .join(" "),
  );
  const field = (label: string) => {
    const at = top.indexOf(`${label}:`);
    if (at < 0) return null;
    const rest = top.slice(at + label.length + 1);
    const end = Math.min(...LABELS.map((l) => rest.indexOf(`${l}:`)).filter((x) => x >= 0), rest.length);
    return clean(rest.slice(0, end)) || null;
  };
  const type = field("Тип документа");
  if (type === null || !/^инвентаризация/i.test(type)) throw new BlankError(type ? `В файле документ «${type}», а нужен «Инвентаризация»` : NOT_CRM);
  const d = field("Дата документа")?.match(/(\d\d)\.(\d\d)\.(\d{4})(?:\s+(\d\d:\d\d(?::\d\d)?))?/);

  const numEnd = head.x + head.w + 5;
  const qtyStart = qtyHead.x - 5;
  const rows: PdfDoc["rows"] = [];
  for (const items of pages) {
    const h = items.find((i) => /^№\s*п/.test(clean(i.s)));
    const body = items.filter((i) => !h || i.y < h.y - 3);
    const anchors = body.filter((i) => i.x < numEnd && /^\d+$/.test(clean(i.s)) && body.some((q) => same(q, i) && q.x >= qtyStart)).sort((a, b) => b.y - a.y);
    const names = new Map<PdfItem, PdfItem[]>(anchors.map((a) => [a, []]));
    for (const i of body) {
      if (i.x < numEnd || i.x >= qtyStart || !anchors.length) continue;
      const a = anchors.reduce((m, c) => (Math.abs(c.y - i.y) < Math.abs(m.y - i.y) ? c : m));
      // дальше — не название, а колонтитул браузера
      if (Math.abs(a.y - i.y) <= 18) names.get(a)!.push(i);
    }
    for (const a of anchors) {
      const name = clean(
        names
          .get(a)!
          .sort((p, q) => (same(p, q) ? p.x - q.x : q.y - p.y))
          .reduce<{ t: string; prev: PdfItem | null }>(({ t, prev }, i) => ({ t: t + (prev && (!same(prev, i) || i.x - (prev.x + prev.w) > 1) ? " " : "") + i.s, prev: i }), { t: "", prev: null }).t,
      );
      const raw = clean(
        body
          .filter((q) => same(q, a) && q.x >= qtyStart)
          .sort((p, q) => p.x - q.x)
          .map((q) => q.s)
          .join(" "),
      );
      const m = raw.replace(/\s/g, "").replace(/[−–]/g, "-").match(/^(-?\d{1,9})(?:[.,]0+)?(?:шт\.?)?$/);
      if (Number(clean(a.s)) !== rows.length + 1 || !name) throw new BlankError(`Не удалось прочитать таблицу: сбой на строке ${rows.length + 1}. Сохраните PDF из СРМ заново или внесите пересчёт бланком Excel`);
      rows.push({ name: name.slice(0, 300), qty: m ? Number(m[1]) : null, raw });
    }
  }
  if (!rows.length) throw new BlankError("В документе нет ни одного товара");
  return { number: field("№ документа"), warehouse: field("Склад источник"), date: d ? `${d[3]}-${d[2]}-${d[1]} ${(d[4] ?? "00:00:00").padEnd(8, ":00")}` : null, type, status: field("Статус документа"), rows };
}

const loose = (s: string) => normKey(s).replace(/[^\p{L}\p{N}]/gu, "");

/**
 * Строки документа → строки инвентаризации по названию. ids — какие строки сейчас заполняются
 * (на повторном пересчёте — только они), ignored — ключи товаров с пометкой «не учитывать».
 */
export function matchCountPdf(rows: PdfDoc["rows"], lines: { id: string; name: string }[], ids: Set<string>, ignored: Set<string>) {
  const exact = new Map(lines.map((l) => [normKey(l.name), l]));
  const near = new Map<string, { id: string; name: string } | null>();
  for (const l of lines) near.set(loose(l.name), near.has(loose(l.name)) ? null : l);
  const values = new Map<string, number>();
  const seen = new Set<string>();
  const extra = new Map<string, { name: string; counted: number }>();
  /** в документе минус, не целое или товар дважды — количество не подставляется */
  const manual = new Map<string, string>();
  for (const r of rows) {
    const line = exact.get(normKey(r.name)) ?? near.get(loose(r.name)) ?? null;
    const key = line?.id ?? normKey(r.name);
    if (!line && (ignored.has(key) || r.qty === 0)) continue;
    if (line && !ids.has(line.id)) continue;
    const name = line?.name ?? r.name;
    if (seen.has(key)) {
      manual.set(key, `${name} (в документе дважды)`);
      values.delete(key);
      extra.delete(key);
      continue;
    }
    seen.add(key);
    if (r.qty === null || r.qty < 0) manual.set(key, `${name} (в документе ${r.raw.replace(/^-/, "−")})`);
    else if (line) values.set(line.id, r.qty);
    else extra.set(key, { name, counted: r.qty });
  }
  return { values, extra: [...extra.values()], manual: [...manual.values()], missing: lines.filter((l) => ids.has(l.id) && !seen.has(l.id)).map((l) => l.name) };
}
