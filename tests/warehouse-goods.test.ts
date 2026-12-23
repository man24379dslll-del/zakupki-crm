import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { normKey } from "../src/lib/normalize";
import { ledger, parseGoodsCell } from "../src/lib/warehouse/goods";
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
  assert.deepEqual(r.cells, [{ goodsId: A, field: "returned", qty: 1 }, { goodsId: A, field: "shipped", qty: 15 }]);
  assert.equal(r.unknown.length, 0);
  await assert.rejects(parseGoodsBlank("moves", "2026-01-05", await book([["Товар", "Приход"], ["Капли Образец", -3]]), goods), /строка 2/);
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
    { name: "Капли Образец", category: "зрение", channel: "Поля", mark: "СНЯТО" },
    { name: "Второй", category: null, channel: "СНЯТО Замена", mark: "СНЯТО" },
  ]);
});

const real = process.env.TEST_WH_XLSX;
test("настоящая таблица склада", { skip: !real }, async () => {
  const { readFileSync } = await import("node:fs");
  const list = await parseGoodsList(readFileSync(real!));
  assert.equal(list.length, 506);
});
