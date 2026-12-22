import { test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { checkRegrade, compare, countBlankXlsx, needRecount, parseCountBlank, parseQty, suggestRegrades, writeoffFromCount, BlankError, type CountLine } from "../src/lib/stock/count";
import { torg16Xlsx, writeoffTotals, countActXlsx } from "../src/lib/stock/acts";

const L = (id: string, name: string, book: number, counted: number | null, extra: Partial<CountLine> = {}): CountLine => ({ id, name, book, cost: 10, counted, recounted: null, defect: 0, isExtra: false, ...extra });

test("инвентаризация: повторный пересчёт — всё, что не сошлось с учётом; факт — по повторному", () => {
  const lines = [L("a", "Адмирал", 10, 10), L("b", "Тензактив 30 капс.", 5, 3), L("c", "Тензактив 60 капс.", 7, 9), L("d", "Лимозор", 0, 2)];
  assert.deepEqual(needRecount(lines), ["b", "c", "d"]);
  lines[1].recounted = 4;
  const { rows, totals } = compare(lines);
  assert.equal(rows[1].fact, 4, "факт — повторный пересчёт");
  assert.deepEqual([rows[1].shortage, rows[2].surplus, rows[3].surplus], [1, 2, 2]);
  assert.deepEqual([totals.surplus, totals.shortage, totals.surplusSum, totals.shortageSum], [4, 1, 40, 10]);
});

test("инвентаризация: пересортица закрывает недостачу излишком, разница в цене остаётся", () => {
  const lines = [L("s", "Тензактив 30 капс.", 10, 6, { cost: 100 }), L("p", "Тензактив 60 капс.", 5, 8, { cost: 150 }), L("x", "Адмирал", 3, 1)];
  const sug = suggestRegrades(lines);
  assert.deepEqual(sug, [{ shortLineId: "s", surplusLineId: "p", qty: 3 }], "по первому слову; Адмирал без пары");
  const { rows, totals } = compare(lines, sug);
  assert.deepEqual([rows[0].shortage, rows[1].surplus, rows[0].regrade, rows[1].regrade], [1, 0, 3, -3]);
  assert.equal(totals.regrade, 3);
  assert.equal(totals.regradeSum, -150, "недостающий товар дешевле излишка");
  assert.equal(checkRegrade(lines, sug, { shortLineId: "s", surplusLineId: "p", qty: 1 }), "У «Тензактив 60 капс.» излишек 0 шт. — зачесть 1 нельзя");
  assert.equal(checkRegrade(lines, [], { shortLineId: "x", surplusLineId: "x", qty: 1 }), "Выберите два разных товара");
  assert.equal(checkRegrade(lines, [], { shortLineId: "x", surplusLineId: "p", qty: 2 }), null);
});

test("инвентаризация: акт списания — недостача после пересортицы и брак; нет себестоимости — сумма пустая", () => {
  const lines = [L("a", "Адмирал", 10, 7, { defect: 2 }), L("b", "Лимозор", 4, 4, { cost: null, defect: 1 }), L("c", "Ампулы", 3, 3)];
  const { rows, totals } = compare(lines);
  assert.deepEqual(writeoffFromCount(rows).map((x) => [x.name, x.qty, x.reason.split(" ")[0]]), [["Адмирал", 3, "Недостача"], ["Адмирал", 2, "Брак"], ["Лимозор", 1, "Брак"]]);
  assert.equal(rows[1].defectSum, null);
  assert.equal(totals.noCost, 1);
  assert.deepEqual(writeoffTotals([{ name: "a", qty: 3, cost: 10.5, reason: "" }, { name: "b", qty: 1, cost: null, reason: "" }]), { qty: 4, sum: 31.5, noCost: 1 });
});

test("инвентаризация: количество — целое от 0", () => {
  assert.deepEqual([parseQty(""), parseQty(" 1 200 "), parseQty("0"), parseQty("2,5"), parseQty("-1"), parseQty(7)], [null, 1200, 0, "bad", "bad", 7]);
});

test("инвентаризация: бланк Excel без учётных количеств, обратно читается факт, брак и найденное", async () => {
  const buf = await countBlankXlsx({ number: 5, warehouse: "Калуга", date: "22.12.2026", responsible: "Иванов", recount: false }, [{ id: "11111111-1111-1111-1111-111111111111", name: "Адмирал" }, { id: "22222222-2222-2222-2222-222222222222", name: "Лимозор" }]);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  const text = JSON.stringify(ws.getSheetValues());
  assert.ok(!/По учёту/.test(text), "учётного количества в бланке нет");
  ws.getCell("C6").value = 12;
  ws.getCell("D6").value = 1;
  ws.getCell("C7").value = 0;
  ws.getCell("B8").value = "Новый товар";
  ws.getCell("C8").value = 3;
  const filled = Buffer.from(await wb.xlsx.writeBuffer());
  const r = await parseCountBlank(filled, new Set(["11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"]));
  assert.deepEqual(r.known.map((k) => [k.counted, k.defect]), [[12, 1], [0, null]]);
  assert.deepEqual(r.extra, [{ name: "Новый товар", counted: 3, defect: null }]);
  ws.getCell("D7").value = 5;
  await assert.rejects(parseCountBlank(Buffer.from(await wb.xlsx.writeBuffer()), new Set(["11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"])), BlankError);
  await assert.rejects(parseCountBlank(Buffer.from("не excel"), new Set()), /Не удалось прочитать/);
});

test("инвентаризация: акт и ТОРГ-16 собираются в Excel", async () => {
  const lines = [L("a", "Адмирал", 10, 7, { defect: 1, reason: null })];
  const act = await countActXlsx({ number: 3, warehouse: "Калуга", plannedDate: "22.12.2026", startedAt: "22.12.2026 09:00", submittedAt: null, approvedAt: null, responsible: "Иванов", approvedBy: null, note: null }, compare(lines), []);
  const t = await torg16Xlsx({ number: 1, date: "2026-12-22", organization: "ООО Ромашка", inn: "7700000000", warehouse: "Склад Калуга", basis: null, commission: ["Директор — Петров", "Кладовщик — Иванов"], items: [{ name: "Адмирал", qty: 3, cost: 10, reason: "Недостача при инвентаризации" }] });
  for (const b of [act, t]) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(b as unknown as ArrayBuffer);
    assert.ok(wb.worksheets[0].rowCount > 10);
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(t as unknown as ArrayBuffer);
  const s = JSON.stringify(wb.worksheets[0].getSheetValues());
  assert.ok(/ТОРГ-16/.test(s) && /0330216/.test(s) && /АКТ О СПИСАНИИ ТОВАРОВ № 1 от «22» декабря 2026 г\./.test(s) && /Петров/.test(s));
});

test("ответственный по складу: ФИО из строки получателя, без паспорта и телефона", async () => {
  const { contactPerson } = await import("../src/lib/stock/invoice");
  const { samePerson } = await import("../src/lib/stock/count");
  assert.equal(contactPerson("Тестоград / г. Тестоград, ул. Вымышленная, д.1 / Петрова Мария Ивановна (паспорт: 00 00 000000), тел.: +7 900 000-00-00"), "Петрова Мария Ивановна");
  assert.equal(contactPerson("Склад / адрес / Сидоров П. П., тел. 8 900 000 00 00"), "Сидоров П. П.");
  assert.equal(contactPerson("Склад / г. Город, ул. Улица, д. 5"), null);
  assert.equal(contactPerson("Склад"), null);
  assert.ok(samePerson("Петрова Мария Ивановна", "Мария Петрова"));
  assert.ok(samePerson("Петрова Мария Ивановна", "петрова мария"));
  assert.ok(!samePerson("Петрова Мария Ивановна", "Мария Иванова"));
  assert.ok(!samePerson("Петрова Мария Ивановна", "Мария"));
});
