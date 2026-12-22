import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { allocate, buildPlan, DEFAULT_NORMS, pickNorm, shortage, weeksLeft, type CalcProduct, type CalcWarehouse } from "../src/lib/stock/calc";
import ExcelJS from "exceljs";
import { byName, guessBox, guessWarehouse, warehouseShort } from "../src/lib/stock/refs";
import { boxCount, contactName, invoiceXlsx, longDate, parseInvoiceTemplate } from "../src/lib/stock/invoice";
import { buildStock } from "../src/lib/stock/api";

const N = { min: 2, target: 3 };
const wh = (id: string, kind: CalcWarehouse["kind"], parentId: string | null = null): CalcWarehouse => ({ id, name: id, kind, parentId, min: null, target: null });
const pr = (boxQty: number | null = null, ordered = 0): CalcProduct => ({ id: "p", name: "p", boxQty, min: null, target: null, ordered });
const row = (warehouseId: string, qty: number, avgDaily: number, inTransit = 0) => ({ warehouseId, productId: "p", qty, inTransit, avgDaily });

test("норма: меньше 2 недель — довезти до 3, ровно 2 — уже хватает", () => {
  assert.equal(shortage(13, 1, N), 8);
  assert.equal(shortage(14, 1, N), 0);
  assert.equal(shortage(0, 0, N), 0, "нет продаж — не заказываем");
  assert.equal(weeksLeft(10, 0), null);
  assert.deepEqual(pickNorm(N, { min: 5, target: null }), { min: 5, target: 5 }, "верх не меньше низа");
  assert.deepEqual(pickNorm(N, { min: 4, target: 6 }, { min: 1, target: null }), { min: 1, target: 6 });
});

test("делёж остатка РЦ: хватает — коробками, не хватает — поровну по потребности и не больше остатка", () => {
  assert.deepEqual(allocate([3, 25], 100, 10), [10, 30]);
  assert.deepEqual(allocate([50, 50], 0, 10), [0, 0]);
  for (const [needs, av, box] of [[[60, 30, 10], 50, 10], [[7, 5, 3], 11, null], [[100, 80], 95, 30], [[5, 5], 7, 10]] as [number[], number, number | null][]) {
    const r = allocate(needs, av, box);
    assert.equal(r.reduce((a, x) => a + x, 0), av, JSON.stringify(r));
    assert.ok(r.every((x) => x >= 0));
  }
});

test("ХАБ просит за себя и за свои склады, сначала раздаёт свой запас", () => {
  const W = [wh("rc", "RC"), wh("hub", "HUB"), wh("a", "STORE", "hub"), wh("b", "STORE", "hub"), wh("d", "STORE")];
  // a: нужно 21; b: хватает; у ХАБа 100 при расходе 1/день — после раздачи 79, с РЦ ничего не нужно
  let p = buildPlan([row("rc", 1000, 0), row("hub", 100, 1), row("a", 0, 1), row("b", 50, 1)], W, [pr()], DEFAULT_NORMS);
  assert.equal(p.shipments.length, 0);
  assert.deepEqual(p.fromHubs.map((s) => [s.warehouseId, s.hubId, s.lines[0].need, s.lines[0].ship]), [["a", "hub", 21, 21]], "ХАБ отправляет складу из своего запаса");
  // у ХАБа 20: после раздачи −1 → 21 себе + 1
  p = buildPlan([row("rc", 1000, 0), row("hub", 20, 1), row("a", 0, 1), row("d", 7, 1)], W, [pr(10)], DEFAULT_NORMS);
  const hub = p.shipments.find((s) => s.warehouseId === "hub")!.lines[0];
  assert.equal(hub.need, 22);
  assert.equal(hub.ship, 30, "целыми коробками");
  assert.equal(p.fromHubs[0].lines[0].ship, 20, "сейчас — только то, что есть на ХАБе");
  assert.deepEqual(hub.stores, [{ warehouseId: "a", need: 21 }]);
  assert.equal(p.shipments.find((s) => s.warehouseId === "d")!.lines[0].need, 14, "склад без ХАБа — напрямую с РЦ");
  assert.equal(p.products[0].rcLeft, 1000 - 30 - 20);
});

test("закупка: учитывает уже заказанное и то, что склады недополучили", () => {
  const W = [wh("rc", "RC"), wh("d", "STORE")];
  const rows = [row("rc", 10, 0), row("d", 0, 1)];
  // нужно 21, отправили 10, не хватило 11; запас на 8 недель = 56 → 67
  assert.equal(buildPlan(rows, W, [pr()], DEFAULT_NORMS).products[0].buy, 67);
  assert.equal(buildPlan(rows, W, [pr(null, 100)], DEFAULT_NORMS).products[0].buy, 0, "100 шт. уже едут от поставщика");
  assert.equal(buildPlan(rows, W, [pr(50)], DEFAULT_NORMS).products[0].buy, 100);
});

test("склады и коробки узнаются по названию", () => {
  assert.equal(warehouseShort("(FG) склад фасовки Нижний Новгород"), "Нижний Новгород");
  assert.deepEqual(guessWarehouse("(FG)Склад РЦ Москва"), { kind: "RC", hub: null });
  assert.deepEqual(guessWarehouse("(FG)Склад фасовки Уфа"), { kind: "HUB", hub: null });
  assert.deepEqual(guessWarehouse("(FG)Склад фасовки Ростов-на-Дону"), { kind: "STORE", hub: "Краснодар" });
  assert.deepEqual(guessWarehouse("(FG)Склад фасовки Калуга"), { kind: "STORE", hub: null });
  assert.equal(guessBox("Амокардин"), 54);
  assert.equal(guessBox("Нет такого товара"), null);
});

test("данные из СРМ: остаток, в пути — получателю, продажи = списано по заказам − возвраты, транзитный склад не в счёт", () => {
  const r = buildStock(
    [
      { name_store: "(FG)Склад РЦ Москва", name_product_stock: "Адмирал", balance: 500 },
      { name_store: "(FG)Склад фасовки Калуга", name_product_stock: "Адмирал", balance: "12" },
      { name_store: "(FG)Склад фасовки Калуга", name_product_stock: "Адмирал ", balance: 3 },
      { name_store: "Транзитный склад для перемещения", name_product_stock: "Адмирал", balance: 40 },
    ],
    [{ name_store_to: "(FG)Склад фасовки Калуга", products: [{ name_product_stock: "Адмирал", quantity: 90 }, { name_product_stock: "Лимозор", quantity: 54 }] }],
    [
      { name_store: "(FG)Склад фасовки Калуга", name_product_stock: "Адмирал", id_type_doc: "complect", income: 0, outcome: 30 },
      { name_store: "(FG)Склад фасовки Калуга", name_product_stock: "Адмирал", id_type_doc: "sales", income: 0, outcome: 2 },
      { name_store: "(FG)Склад фасовки Калуга", name_product_stock: "Адмирал", id_type_doc: "return", income: 4, outcome: 0 },
      { name_store: "(FG)Склад фасовки Калуга", name_product_stock: "Адмирал", id_type_doc: "loses", income: 0, outcome: 100 },
      { name_store: "(FG)Склад фасовки Тула", name_product_stock: "Адмирал", id_type_doc: "return", income: 5, outcome: 0 },
    ],
    14,
  );
  assert.equal(r.salesDays, 14);
  assert.deepEqual(r.warehouses.map((w) => w.name), ["(FG)Склад РЦ Москва", "(FG)Склад фасовки Калуга", "(FG)Склад фасовки Тула"]);
  const k = r.warehouses[1].items;
  assert.deepEqual(k.find((i) => i.name === "Адмирал"), { name: "Адмирал", qty: 15, inTransit: 90, avgDaily: 2 }, "списание (не по заказу) — не продажа");
  assert.deepEqual(k.find((i) => i.name === "Лимозор"), { name: "Лимозор", qty: 0, inTransit: 54, avgDaily: 0 });
  assert.equal(r.warehouses[2].items[0].avgDaily, 0, "вернули больше, чем продали, — не минус");
});

test("накладная: коробки, дата, имя получателя", async () => {
  assert.equal(boxCount(90, 60), 1.5);
  assert.equal(boxCount(90, null), null);
  assert.match(longDate("2026-12-21"), /^21 декабря 2026/);
  assert.equal(contactName("Калуга / г. Калуга, ул. Мира / Иванов И. И., тел."), "Калуга");
  assert.equal(byName([["А, капли", 1], ["А, гель", 2]], "А"), null, "разные значения — не угадываем");
  const buf = await invoiceXlsx({ number: 7, date: "2026-12-21", senderText: "РЦ / адрес", recipientText: "Калуга / адрес", delivery: "TK", note: "Инструкции — в ассортименте", items: [{ name: "Амокардин", boxQty: 54, qty: 108, shelfLife: "24 мес.", note: null }, { name: "Новый", boxQty: null, qty: 5, shelfLife: null, note: "хрупкое" }] });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  assert.match(String(ws.getCell("A1").value), /№ 7 от 21 декабря 2026/);
  assert.equal(ws.getCell("C7").result, 2);
  assert.equal(ws.getCell("D9").result, 113);
  // собственный файл читается как шаблон — столбцы на тех же местах
  assert.deepEqual((await parseInvoiceTemplate(buf)).goods.map((g) => [g.name, g.box, g.shelf]), [["Амокардин", 54, "24 мес."], ["Новый", null, null]]);
});

const TPL = process.env.TEST_INVOICE_XLSX;
test("шаблон накладной читается целиком", { skip: !TPL || !existsSync(TPL) }, async () => {
  const t = await parseInvoiceTemplate(readFileSync(TPL!));
  assert.equal(t.contacts.length, 29);
  assert.equal(t.goods.length, 104);
  assert.equal(byName(t.goods.map((g) => [g.name, g.box] as const), "AlfaPlay 60 капс."), 108);
});
