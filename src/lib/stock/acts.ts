/**
 * Документы в Excel: акт инвентаризации (сличительная ведомость) и акт о списании товаров по форме ТОРГ-16.
 */
import ExcelJS from "exceljs";
import type { CompareRow, compare } from "./count";

const thin: Partial<ExcelJS.Borders> = { top: { style: "thin" }, bottom: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } };
const money = "# ##0.00";
const qtyFmt = "# ##0";

function box(ws: ExcelJS.Worksheet, from: number, to: number, cols: number) {
  for (let r = from; r <= to; r++) for (let c = 1; c <= cols; c++) ws.getCell(r, c).border = thin;
}
function wrapHead(row: ExcelJS.Row) {
  row.font = { bold: true, size: 9 };
  row.alignment = { wrapText: true, vertical: "middle", horizontal: "center" };
}

/** Акт инвентаризации: по учёту, факт, излишки, недостачи, пересортица, брак — в штуках и по себестоимости */
export async function countActXlsx(
  c: { number: number; warehouse: string; plannedDate: string; startedAt: string | null; submittedAt: string | null; approvedAt: string | null; responsible: string | null; approvedBy: string | null; note: string | null },
  cmp: ReturnType<typeof compare>,
  regrades: { short: string; surplus: string; qty: number }[],
) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Акт инвентаризации");
  const widths = [5, 46, 11, 11, 10, 11, 13, 11, 13, 11, 30];
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
  ws.mergeCells(1, 1, 1, 11);
  ws.getCell("A1").value = `Акт инвентаризации № ${c.number}`;
  ws.getCell("A1").font = { bold: true, size: 14 };
  ws.getCell("A1").alignment = { horizontal: "center" };
  const info: [string, string][] = [
    ["Склад", c.warehouse],
    ["Дата инвентаризации", c.plannedDate],
    ["Учётный остаток снят из СРМ", c.startedAt ?? "—"],
    ["Пересчёт сдан", c.submittedAt ?? "—"],
    ["Ответственный", c.responsible ?? "—"],
  ];
  info.forEach(([k, v], i) => {
    ws.getCell(3 + i, 1).value = k;
    ws.mergeCells(3 + i, 1, 3 + i, 2);
    ws.getCell(3 + i, 3).value = v;
    ws.getCell(3 + i, 1).font = { color: { argb: "FF475569" } };
  });
  const H = 9;
  const head = ws.getRow(H);
  head.values = ["№", "Товар", "По учёту, шт.", "Факт, шт.", "Брак, просрочка, шт.", "Излишек, шт.", "Излишек, ₽", "Недостача, шт.", "Недостача, ₽", "Пересортица, шт.", "Причина"];
  wrapHead(head);
  head.height = 42;
  const rows = cmp.rows.filter((r) => r.book || r.fact || r.defect);
  rows.forEach((r: CompareRow, i) => {
    const x = ws.getRow(H + 1 + i);
    x.values = [i + 1, r.name, r.book, r.fact, r.defect || null, r.surplus || null, r.surplus ? r.surplusSum : null, r.shortage || null, r.shortage ? r.shortageSum : null, r.regrade || null, r.reason ?? null];
    [3, 4, 5, 6, 8, 10].forEach((k) => (x.getCell(k).numFmt = qtyFmt));
    [7, 9].forEach((k) => (x.getCell(k).numFmt = money));
    if (r.surplus) x.getCell(6).font = { color: { argb: "FF047857" } };
    if (r.shortage) x.getCell(8).font = { color: { argb: "FFDC2626" } };
    x.getCell(11).alignment = { wrapText: true };
  });
  const T = H + 1 + rows.length;
  const t = cmp.totals;
  ws.getRow(T).values = [null, "Итого", t.book, t.fact, t.defect, t.surplus, t.surplusSum, t.shortage, t.shortageSum, t.regrade, null];
  ws.getRow(T).font = { bold: true };
  [3, 4, 5, 6, 8, 10].forEach((k) => (ws.getRow(T).getCell(k).numFmt = qtyFmt));
  [7, 9].forEach((k) => (ws.getRow(T).getCell(k).numFmt = money));
  box(ws, H, T, 11);
  ws.views = [{ state: "frozen", ySplit: H }];
  let y = T + 2;
  if (regrades.length) {
    ws.getCell(y++, 1).value = "Зачтено как пересортица (недостача одного товара закрыта излишком другого):";
    ws.getCell(y - 1, 1).font = { bold: true };
    for (const g of regrades) ws.getCell(y++, 2).value = `${g.short} ← ${g.surplus}: ${g.qty} шт.`;
    if (t.regradeSum) ws.getCell(y++, 2).value = `Разница в цене по пересортице: ${t.regradeSum.toLocaleString("ru-RU", { minimumFractionDigits: 2 })} ₽ (плюс — недостающий товар дороже)`;
    y++;
  }
  if (t.noCost) ws.getCell(y++, 1).value = `У ${t.noCost} товар(ов) в СРМ нет себестоимости — их суммы не посчитаны.`;
  if (c.note) ws.getCell(y++, 1).value = `Примечание: ${c.note}`;
  y++;
  ws.getCell(y, 2).value = `Ответственный: ____________________ / ${c.responsible ?? "____________________"} /`;
  ws.getCell(y + 2, 2).value = `Утвердил: ____________________ / ${c.approvedBy ?? "____________________"} /${c.approvedAt ? `   ${c.approvedAt}` : ""}`;
  ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export interface WriteoffDoc {
  number: number;
  date: string;
  organization: string | null;
  inn: string | null;
  warehouse: string;
  basis: string | null;
  commission: string[];
  items: { name: string; qty: number; cost: number | null; reason: string }[];
}

const RU_MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
export const longDateRu = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return `«${String(d).padStart(2, "0")}» ${RU_MONTHS[m - 1]} ${y} г.`;
};

export const writeoffTotals = (items: WriteoffDoc["items"]) => ({
  qty: items.reduce((a, x) => a + x.qty, 0),
  sum: Math.round(items.reduce((a, x) => a + (x.cost ?? 0) * x.qty, 0) * 100) / 100,
  noCost: items.filter((x) => x.cost === null).length,
});

/** Акт о списании товаров по унифицированной форме ТОРГ-16 (постановление Госкомстата России от 25.12.98 № 132) */
export async function torg16Xlsx(d: WriteoffDoc) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("ТОРГ-16");
  const widths = [6, 44, 10, 10, 8, 12, 14, 16, 30];
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
  const small = { size: 8, color: { argb: "FF475569" } };
  ws.getCell("G1").value = "Унифицированная форма № ТОРГ-16";
  ws.getCell("G2").value = "Утверждена постановлением Госкомстата России от 25.12.98 № 132";
  ws.getCell("G1").font = small;
  ws.getCell("G2").font = small;
  // коды
  const codes: [string, string][] = [
    ["Форма по ОКУД", "0330216"],
    ["по ОКПО", ""],
    ["Вид деятельности по ОКДП", ""],
    ["Вид операции", ""],
  ];
  codes.forEach(([k, v], i) => {
    ws.getCell(3 + i, 7).value = k;
    ws.getCell(3 + i, 7).alignment = { horizontal: "right" };
    ws.getCell(3 + i, 7).font = { size: 9 };
    ws.getCell(3 + i, 8).value = v;
    ws.getCell(3 + i, 8).border = thin;
    ws.getCell(3 + i, 8).alignment = { horizontal: "center" };
  });
  ws.getCell("A3").value = `${d.organization ?? "____________________________________"}${d.inn ? `, ИНН ${d.inn}` : ""}`;
  ws.getCell("A3").font = { bold: true };
  ws.getCell("A4").value = "организация";
  ws.getCell("A4").font = small;
  ws.getCell("A5").value = d.warehouse;
  ws.getCell("A6").value = "структурное подразделение";
  ws.getCell("A6").font = small;
  ws.getCell("A8").value = `Основание для списания: ${d.basis ?? "приказ, распоряжение № ______ от «___» __________ 20__ г."}`;
  ws.getCell("G8").value = "УТВЕРЖДАЮ";
  ws.getCell("G8").font = { bold: true };
  ws.getCell("G9").value = "Руководитель ______________________";
  ws.getCell("G10").value = "__________  ______________________";
  ws.getCell("G11").value = "подпись           расшифровка подписи";
  ws.getCell("G11").font = small;
  ws.getCell("G12").value = "«___» ______________ 20__ г.";

  ws.mergeCells("A14:I14");
  ws.getCell("A14").value = `АКТ О СПИСАНИИ ТОВАРОВ № ${d.number} от ${longDateRu(d.date)}`;
  ws.getCell("A14").font = { bold: true, size: 13 };
  ws.getCell("A14").alignment = { horizontal: "center" };

  const H = 16;
  ws.mergeCells(H, 2, H, 3);
  ws.mergeCells(H, 4, H, 5);
  const h1 = ws.getRow(H);
  h1.getCell(1).value = "Номер по порядку";
  h1.getCell(2).value = "Товар";
  h1.getCell(4).value = "Единица измерения";
  h1.getCell(6).value = "Количество, шт.";
  h1.getCell(7).value = "Цена (себестоимость), руб. коп.";
  h1.getCell(8).value = "Сумма, руб. коп.";
  h1.getCell(9).value = "Причина списания";
  const h2 = ws.getRow(H + 1);
  h2.values = [null, "наименование", "код", "наименование", "код по ОКЕИ", null, null, null, null];
  for (const c of [1, 6, 7, 8, 9]) ws.mergeCells(H, c, H + 1, c);
  wrapHead(h1);
  wrapHead(h2);
  h1.height = 30;
  const h3 = ws.getRow(H + 2);
  h3.values = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  h3.font = { size: 8 };
  h3.alignment = { horizontal: "center" };
  d.items.forEach((it, i) => {
    const r = ws.getRow(H + 3 + i);
    r.values = [i + 1, it.name, null, "шт", "796", it.qty, it.cost, it.cost === null ? null : Math.round(it.cost * it.qty * 100) / 100, it.reason];
    r.getCell(6).numFmt = qtyFmt;
    r.getCell(7).numFmt = money;
    r.getCell(8).numFmt = money;
    r.getCell(2).alignment = { wrapText: true };
    r.getCell(9).alignment = { wrapText: true };
    for (const c of [1, 4, 5]) r.getCell(c).alignment = { horizontal: "center" };
  });
  const T = H + 3 + d.items.length;
  const tot = writeoffTotals(d.items);
  ws.mergeCells(T, 1, T, 5);
  ws.getCell(T, 1).value = "Итого";
  ws.getCell(T, 1).alignment = { horizontal: "right" };
  ws.getCell(T, 6).value = tot.qty;
  ws.getCell(T, 6).numFmt = qtyFmt;
  ws.getCell(T, 8).value = tot.sum;
  ws.getCell(T, 8).numFmt = money;
  ws.getRow(T).font = { bold: true };
  box(ws, H, T, 9);

  let y = T + 2;
  const line = (text: string, bold = false) => {
    ws.mergeCells(y, 1, y, 9);
    ws.getCell(y, 1).value = text;
    ws.getCell(y, 1).alignment = { wrapText: true };
    if (bold) ws.getCell(y, 1).font = { bold: true };
    y++;
  };
  line(`Всего по акту списано ${d.items.length} наименований, ${tot.qty.toLocaleString("ru-RU")} шт., на сумму ${tot.sum.toLocaleString("ru-RU", { minimumFractionDigits: 2 })} руб.${tot.noCost ? ` (без ${tot.noCost} позиций, у которых нет себестоимости)` : ""}`, true);
  y++;
  line("Члены комиссии предупреждены об ответственности за подписание акта, содержащего данные, не соответствующие действительности.");
  y++;
  const [chair, ...members] = d.commission.length ? d.commission : [""];
  const sign = (role: string, who: string) => {
    ws.getCell(y, 1).value = role;
    ws.mergeCells(y, 1, y, 2);
    ws.getCell(y, 3).value = "______________";
    ws.mergeCells(y, 3, y, 4);
    ws.getCell(y, 5).value = "______________";
    ws.mergeCells(y, 5, y, 6);
    ws.getCell(y, 7).value = who || "______________________";
    ws.mergeCells(y, 7, y, 9);
    y++;
    ws.getCell(y, 3).value = "должность";
    ws.getCell(y, 5).value = "подпись";
    ws.getCell(y, 7).value = "расшифровка подписи";
    for (const c of [3, 5, 7]) ws.getCell(y, c).font = small;
    y++;
  };
  sign("Председатель комиссии", chair);
  (members.length ? members : ["", ""]).forEach((m, i) => sign(i === 0 ? "Члены комиссии" : "", m));
  y++;
  line("Указанные в акте товары списаны и уничтожены (утилизированы) в присутствии членов комиссии.");
  line("Решение руководителя: ______________________________________________________________________________");
  ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
  return Buffer.from(await wb.xlsx.writeBuffer());
}
