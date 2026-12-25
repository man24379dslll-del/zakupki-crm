import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BlankError } from "../src/lib/stock/count";
import { isPdf, matchCountPdf, parseCountPdf, readCountPdf, type PdfItem } from "../src/lib/stock/count-pdf";

const it = (s: string, x: number, y: number, w = s.length * 5): PdfItem => ({ s, x, y, w });
const top = (type = "Инвентаризация") => [
  it("№ документа:", 36, 796), it("77", 139, 796), it("Склад источник:", 275, 796), it("(FG)Склад фасовки Тестоград", 378, 796),
  it("Дата документа:", 36, 780), it("25.12.2026 12:14:17", 139, 780), it("Тип документа:", 36, 764), it(type, 139, 764),
  it("Статус документа:", 275, 748), it("Завершен", 378, 748), it("Комментарий:", 36, 716),
  it("№ п.п", 47, 685, 28), it("Наименование товара", 225, 685), it("Количество", 490, 685, 57),
];
const row = (n: number, name: string, q: string, y: number) => [it(String(n), 58, y), it(name, 92, y), it(q, 505, y), it("шт.", 518, y)];

test("PDF инвентаризации: шапка, минус, число в названии, перенос названия, вторая страница с колонтитулом", () => {
  const d = parseCountPdf([
    [...top(), ...row(1, "Виткомплит 30", "5", 663), it("2", 58, 635), it("Длинное название", 92, 642), it("из двух строк", 92, 628), it("1", 500, 635), it("200", 507, 635), it("шт.", 525, 635)],
    [it("25.12.2026, 12:30", 24, 825), it("crm/print_document", 250, 825), ...row(3, "Алкодепс", "-8", 799), it("2/2", 560, 15)],
  ]);
  assert.deepEqual([d.number, d.warehouse, d.date, d.status], ["77", "(FG)Склад фасовки Тестоград", "2026-12-25 12:14:17", "Завершен"]);
  assert.deepEqual(d.rows.map((r) => [r.name, r.qty]), [["Виткомплит 30", 5], ["Длинное название из двух строк", 1200], ["Алкодепс", -8]]);
});

test("PDF инвентаризации: другой документ, скан, пропущенная строка — понятная ошибка", async () => {
  assert.throws(() => parseCountPdf([[...top("Перемещение"), ...row(1, "А", "1", 663)]]), /документ «Перемещение»/);
  assert.throws(() => parseCountPdf([[]]), /скан или фото/);
  assert.throws(() => parseCountPdf([[it("Счёт на оплату", 50, 700)]]), /не документ «Инвентаризация»/);
  assert.throws(() => parseCountPdf([[...top(), ...row(1, "А", "1", 663), ...row(3, "В", "1", 642)]]), /сбой на строке 2/);
  assert.ok(isPdf(Buffer.from("%PDF-1.4 …")) && !isPdf(Buffer.from("PK")));
  await assert.rejects(readCountPdf(Buffer.from("%PDF-1.4 мусор")), BlankError);
});

test("PDF инвентаризации: по названию; минус и повтор — вручную, новое — отдельно, повторный — только свои строки", () => {
  const lines = [{ id: "a", name: "Свето-Зор" }, { id: "b", name: "Глюко-Нова, 60 капс" }, { id: "c", name: "Алкодепс" }, { id: "d", name: "Лимозор" }, { id: "e", name: "Адмирал" }];
  const R = (name: string, qty: number | null) => ({ name, qty, raw: `${qty} шт.` });
  const rows = [R("Светозор", 2), R("Глюко-Нова 60 капс.", 0), R("Алкодепс", -8), R("Адмирал", 1), R("Адмирал", 2), R("Новинка", 3), R("Нет и не было", 0), R("Газета", 100)];
  const m = matchCountPdf(rows, lines, new Set(lines.map((l) => l.id)), new Set(["газета"]));
  assert.deepEqual([...m.values], [["a", 2], ["b", 0]]);
  assert.deepEqual(m.extra, [{ name: "Новинка", counted: 3 }]);
  assert.deepEqual(m.manual, ["Алкодепс (в документе −8 шт.)", "Адмирал (в документе дважды)"]);
  assert.deepEqual(m.missing, ["Лимозор"]);
  const r = matchCountPdf(rows, lines, new Set(["a", "d"]), new Set());
  assert.deepEqual([[...r.values], r.manual, r.missing], [[["a", 2]], [], ["Лимозор"]]);
});

test("PDF инвентаризации: настоящий файл", { skip: !process.env.TEST_COUNT_PDF }, async () => {
  const d = await readCountPdf(readFileSync(process.env.TEST_COUNT_PDF!));
  assert.equal(d.rows.length, 81);
  assert.deepEqual([d.rows[0].qty, d.rows[34].name, d.rows[80].qty], [78, "Mi-Ri-Ne ДЕТОКС-патчи 1 КОРОБКА из 5 пар", -8]);
  assert.equal(d.rows.reduce((a, r) => a + r.qty!, 0), 256);
});
