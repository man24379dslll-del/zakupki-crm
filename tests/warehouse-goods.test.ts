import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { normKey } from "../src/lib/normalize";
import { dayKinds, dayLines, ledger, lineDiff, lineFields, notReceived, parseGoodsCell, transferMoves } from "../src/lib/warehouse/goods";
import { goodsBlankXlsx, GoodsFileError, parseGoodsBlank, parseGoodsList } from "../src/lib/warehouse/goods-xlsx";

const A = "00000000-0000-4000-8000-000000000001";
const B = "00000000-0000-4000-8000-000000000002";
const goods = [
  { id: A, name: "Бальзам «Пример», 100 мл", key: normKey("Бальзам «Пример», 100 мл"), category: "суставы" },
  { id: B, name: "Капли Образец", key: normKey("Капли Образец"), category: null },
];
const book = async (rows: unknown[][]) => {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Лист").addRows(rows as ExcelJS.CellValue[][]);
  return Buffer.from(await wb.xlsx.writeBuffer());
};

test("ячейка: в пересчёте пусто и ноль — разное, в движении — одно и то же", () => {
  assert.deepEqual(parseGoodsCell("count", ""), { text: "", value: null });
  assert.deepEqual(parseGoodsCell("count", "0"), { text: "0", value: 0 });
  assert.deepEqual(parseGoodsCell("moves", "0"), { text: "", value: null });
  assert.deepEqual(parseGoodsCell("moves", "1 200"), { text: "1200", value: 1200 });
  assert.equal(parseGoodsCell("moves", "-5"), undefined);
  assert.equal(parseGoodsCell("count", "1,5"), undefined);
});

test("с дня списания по заказам СРМ отправки и возвраты не вносят", () => {
  assert.deepEqual(dayKinds("2026-01-04", "2026-01-05"), ["shipped", "returned", "defect", "scrapped"]);
  assert.deepEqual(dayKinds("2026-01-05", "2026-01-05"), ["defect", "scrapped"]);
  assert.deepEqual(dayKinds("2026-01-05", null), ["shipped", "returned", "defect", "scrapped"]);
});

test("остаток: пересчёт + приход + возвраты − отгрузка − отправка − брак", () => {
  const days = ledger(
    [
      { date: "2026-01-02", kind: "income", qty: 50 },
      { date: "2026-01-02", kind: "shipped", qty: 30 },
      { date: "2026-01-03", kind: "returned", qty: 7 },
      { date: "2026-01-03", kind: "sent", qty: 10 },
      { date: "2026-01-03", kind: "defect", qty: 2 },
      { date: "2026-01-04", kind: "scrapped", qty: 1 },
    ],
    [{ date: "2026-01-01", qty: 100, defect: 3 }],
  );
  assert.deepEqual(days.map((d) => [d.good, d.defect]), [[100, 3], [120, 3], [115, 5], [115, 4]]);
  assert.equal(days[0].goodDiff, null, "первый пересчёт сравнивать не с чем");
});

test("пересчёт — на конец дня: заменяет учёт; несчитанный брак не обнуляется", () => {
  const days = ledger(
    [
      { date: "2026-01-02", kind: "shipped", qty: 10 },
      { date: "2026-01-03", kind: "shipped", qty: 5 },
    ],
    [
      { date: "2026-01-01", qty: 100, defect: 4 },
      { date: "2026-01-02", qty: 88, defect: null },
    ],
  );
  assert.deepEqual(days.map((d) => [d.good, d.defect, d.goodDiff]), [[100, 4, null], [88, 4, -2], [83, 4, null]]);
});

test("бланк: заполненный читается обратно, пустое пропускается, ноль в пересчёте остаётся", async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await goodsBlankXlsx("count", "2026-01-05", goods)) as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  ws.getCell("C5").value = 0;
  ws.getCell("A7").value = "Новый товар";
  ws.getCell("C7").value = "1 500";
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const r = await parseGoodsBlank("count", "2026-01-05", buf, goods);
  assert.deepEqual(r.cells, [{ goodsId: A, field: "qty", qty: 0 }]);
  assert.deepEqual(r.unknown, [{ name: "Новый товар", values: { qty: 1500 } }]);
  await assert.rejects(parseGoodsBlank("count", "2026-01-06", buf, goods), /бланк за 05\.01\.2026/);
});

test("свой файл с движением: товар по названию, повторы складываются, ошибки названы", async () => {
  const buf = await book([["Наименование", "Отгружено", "Возвраты"], ["бальзам Пример, 100 мл", 10, 1], ["Бальзам «Пример», 100 мл", 5, null], ["Капли Образец", 0, null], ["Итого", 15, 1]]);
  const r = await parseGoodsBlank("moves", "2026-01-05", buf, goods);
  assert.deepEqual(r.cells, [{ goodsId: A, field: "shipped", qty: 15 }, { goodsId: A, field: "returned", qty: 1 }]);
  assert.equal(r.unknown.length, 0);
  await assert.rejects(parseGoodsBlank("moves", "2026-01-05", await book([["Товар", "Отгружено"], ["Капли Образец", -3]]), goods), /строка 2/);
  // столбец переименован: новое название и старое читаются одинаково
  for (const head of ["Отправлено", "Отгружено"]) assert.deepEqual((await parseGoodsBlank("moves", "2026-01-05", await book([["Товар", head], ["Капли Образец", 3]]), goods)).cells, [{ goodsId: B, field: "shipped", qty: 3 }]);
  await assert.rejects(parseGoodsBlank("moves", "2026-01-05", await book([["Товар", "Сколько"], ["Капли Образец", 3]]), goods), GoodsFileError);
});

test("список товаров: как в таблице склада — пометка в первом столбце, служебные строки и повторы пропускаются", async () => {
  const buf = await book([
    [null, null, "Направленность", "канал сбыта", "Наименование"],
    [null, null, null, null, "НЕД"],
    ["СНЯТО", null, "зрение", "Поля", "Капли  Образец"],
    [null, null, null, "СНЯТО Замена", "Второй"],
    ["ТЕСТ", null, null, "ЗДР", "капли образец"],
    [null, null, null, null, "ШАБЛОН - СТРОКА"],
  ]);
  assert.deepEqual(await parseGoodsList(buf), [
    { name: "Капли Образец", category: "зрение", channel: "ПП", line: null, mark: "СНЯТО" },
    { name: "Второй", category: null, channel: null, line: null, mark: "СНЯТО" },
  ]);
});

test("перемещение: к нам — в день приёмки и сколько пришло, от нас — в день отправки и сколько отправлено", () => {
  const l = { sent: 10, received: 8, defect: 1 };
  assert.deepEqual(transferMoves({ direction: "in", sentOn: "2026-01-02", receivedOn: null }, l), [], "в пути остаток не меняет");
  assert.deepEqual(transferMoves({ direction: "in", sentOn: "2026-01-02", receivedOn: "2026-01-04" }, l), [
    { date: "2026-01-04", kind: "income", qty: 8 },
    { date: "2026-01-04", kind: "defect", qty: 1 },
  ]);
  const out = [{ date: "2026-01-02", kind: "sent", qty: 10 }];
  assert.deepEqual(transferMoves({ direction: "out", sentOn: "2026-01-02", receivedOn: null }, l), out);
  assert.deepEqual(transferMoves({ direction: "out", sentOn: "2026-01-02", receivedOn: "2026-01-04" }, l), out);
  // 8 пришло, из них 1 испорчен: годных 7, брака 1
  const days = ledger(transferMoves({ direction: "in", sentOn: "2026-01-02", receivedOn: "2026-01-04" }, l), []);
  assert.deepEqual([days[0].good, days[0].defect], [7, 1]);
});

test("расхождение: не указали, сколько пришло, — это не ноль", () => {
  assert.equal(lineDiff({ sent: 10, received: null, defect: null }), null);
  assert.equal(lineDiff({ sent: 10, received: 0, defect: null }), -10);
  assert.equal(lineDiff({ sent: null, received: 3, defect: null }), 3, "приехало то, чего не было в накладной");
  const lines = [{ sent: 10, received: null, defect: null }, { sent: 0, received: null, defect: null }, { sent: 5, received: 5, defect: null }];
  assert.deepEqual(notReceived(lines), [lines[0]]);
  assert.deepEqual(parseGoodsCell("transfer", "0"), { text: "0", value: 0 });
});

test("бланк перемещения: с внесёнными числами, чужой не принимается; накладная — столбец «Количество»", async () => {
  const buf = await goodsBlankXlsx("transfer", "П-5", [{ ...goods[0], values: { sent: 10, received: null } }, goods[1]], "П-5", lineFields("out"));
  const r = await parseGoodsBlank("transfer", "П-5", buf, goods);
  assert.deepEqual(r.cells, [{ goodsId: A, field: "sent", qty: 10 }]);
  await assert.rejects(parseGoodsBlank("transfer", "П-6", buf, goods), /другого перемещения/);
  await assert.rejects(parseGoodsBlank("moves", "2026-01-05", buf, goods), /другой страницы/);
  await assert.rejects(parseGoodsBlank("transfer", "П-5", await goodsBlankXlsx("count", "2026-01-05", goods), goods), /другой страницы/);
  const own = await parseGoodsBlank("transfer", "П-5", await book([["Товар", "Количество"], ["Капли Образец", 7]]), goods);
  assert.deepEqual(own.cells, [{ goodsId: B, field: "sent", qty: 7 }]);
});

test("приход и отправку в «Движение за день» не загрузить: их ведут «Перемещения»", async () => {
  const load = async (rows: unknown[][]) => parseGoodsBlank("moves", "2026-01-05", await book(rows), goods);
  await assert.rejects(load([["Товар", "Приход"], ["Капли Образец", 3]]), /Перемещения/);
  await assert.rejects(load([["Товар", "Приход", "Отгружено"], ["Капли Образец", 3, 1]]), /Перемещения/);
  assert.deepEqual((await load([["Товар", "Приход", "Отгружено"], ["Капли Образец", null, 1]])).cells, [{ goodsId: B, field: "shipped", qty: 1 }]);
});

const real = process.env.TEST_WH_XLSX;
test("настоящая таблица склада", { skip: !real }, async () => {
  const { readFileSync } = await import("node:fs");
  const list = await parseGoodsList(readFileSync(real!));
  assert.equal(list.length, 506);
});

test("последние дни товара: новые сверху, заказы СРМ до начала списания отдельно", () => {
  const days = ledger([{ date: "2026-12-26", kind: "income", qty: 2000 }, { date: "2026-12-28", kind: "defect", qty: 6 }], [{ date: "2026-12-25", qty: 1000, defect: null }, { date: "2026-12-28", qty: 2990, defect: null }]);
  const lines = dayLines(days, [{ date: "2026-12-27", shipped: 22, returned: 0 }, { date: "2026-12-28", shipped: 5, returned: 2 }]).map((l) => [l.date.slice(8), l.text.replace(/\s/g, " "), l.good]);
  assert.deepEqual(lines, [
    ["28", "в брак 6, пересчёт 2 990 (-4); по заказам СРМ: отправлено 5, вернулось 2", 2990],
    ["27", "по заказам СРМ: отправлено 22", null],
    ["26", "приход 2 000", 3000],
    ["25", "пересчёт 1 000", 1000],
  ]);
  assert.equal(dayLines(days, [], 2).length, 2);
});
