import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { buildPlan, shareOut, DEFAULT_NORMS, pickNorm, shortage, weeksLeft, type CalcProduct, type CalcWarehouse } from "../src/lib/stock/calc";
import ExcelJS from "exceljs";
import { byName, guessBox, guessWarehouse, warehouseShort } from "../src/lib/stock/refs";
import { boxCount, contactName, invoiceXlsx, longDate, parseInvoiceTemplate } from "../src/lib/stock/invoice";
import { buildBuyout, buildMovement, buildStock, MAX_QTY } from "../src/lib/stock/api";
import { moveMatrix, stockMatrix, warehouseGroups } from "../src/lib/stock/matrix";
import { parseView, withView } from "../src/lib/stock/view";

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

const cl = (need: number, have: number, rate = 1, target = 3) => ({ need, pool: 0, members: [{ have, rate, target }] });

test("делёж остатка РЦ: хватает всем — целыми коробками, лишнее в коробке — только из свободного товара", () => {
  assert.deepEqual(shareOut([cl(3, 18), cl(21, 0)], 100, 10), { ship: [10, 30], held: 0, weeks: null });
  assert.deepEqual(shareOut([cl(3, 18), cl(21, 0)], 24, 10), { ship: [3, 21], held: 0, weeks: null }, "свободного нет — ровно сколько нужно");
  // третьему пока хватает (16 дней), но до нормы ему нужно 5: коробка первого не должна забрать его долю
  assert.deepEqual(shareOut([cl(3, 18), cl(0, 16)], 12, 10), { ship: [3, 0], held: 5, weeks: null });
  assert.deepEqual(shareOut([cl(50, 0)], 0, 10), { ship: [0], held: 0, weeks: null });
});

test("делёж нехватки: одна коробка не уходит одному складу, всем — на одинаковый срок", () => {
  const r = shareOut([cl(20, 1), cl(13, 8), cl(9, 12)], 27, 54);
  assert.deepEqual(r, { ship: [15, 8, 4], held: 0, weeks: r.weeks }, "у всех становится по 16 шт. при расходе 1 в день");
  assert.ok(Math.abs(r.weeks! - 16 / 7) < 1e-6);
  // первым — тот, у кого закончится раньше, а не тот, кто просит больше
  assert.deepEqual(shareOut([cl(21, 0), cl(100, 110, 10)], 7, null).ship, [7, 0]);
  // кому пока хватает — его доля остаётся на РЦ
  const h = shareOut([cl(21, 0), cl(0, 15)], 15, 10);
  assert.equal(h.ship[0] + h.held, 15);
  assert.equal(h.ship[1], 0);
  for (const [claims, av] of [[[cl(5, 16), cl(5, 16)], 7], [[cl(1, 20), cl(1, 20), cl(1, 20)], 1], [[cl(40, 2, 2), cl(0, 30, 2), cl(17, 4)], 33]] as [ReturnType<typeof cl>[], number][]) {
    const x = shareOut(claims, av, 10);
    assert.equal(x.ship.reduce((a, b) => a + b, 0) + x.held, av, "роздано и придержано ровно столько, сколько есть");
    assert.ok(x.ship.every((s, i) => s >= 0 && s <= claims[i].need));
  }
});

test("доли при нехватке — по расходу за 14 дней, ХАБ делит присланное со своими складами", () => {
  const W = [wh("rc", "RC"), wh("hub", "HUB"), wh("a", "STORE", "hub"), wh("b", "STORE", "hub"), wh("d", "STORE"), wh("e", "STORE")];
  // d и e просят поровну, но за 14 дней у d расход втрое больше
  let p = buildPlan([row("rc", 20, 0), { ...row("d", 0, 1), avgLong: 3 }, { ...row("e", 0, 1), avgLong: 1 }], W, [pr(10)], DEFAULT_NORMS);
  const got = (id: string) => p.shipments.find((s) => s.warehouseId === id)?.lines[0].ship ?? 0;
  assert.deepEqual([got("d"), got("e")], [15, 5]);
  assert.equal(p.products[0].rcLeft, 0);
  // ХАБ пуст, его складам a и b и ему самому нужно по 21, прислали 30 — каждому по 10
  p = buildPlan([row("rc", 30, 0), row("hub", 0, 1), row("a", 0, 1), row("b", 0, 1)], W, [pr(30)], DEFAULT_NORMS);
  const l = p.shipments[0].lines[0];
  assert.deepEqual([l.need, l.ship, l.stores], [63, 30, [{ warehouseId: "a", need: 21, later: 10 }, { warehouseId: "b", need: 21, later: 10 }]]);
  assert.deepEqual(p.fromHubs.map((s) => [s.lines[0].ship, s.lines[0].later]), [[0, 10], [0, 10]]);
  // на РЦ пусто: ХАБ делит то, что есть у него, и оставляет себе
  p = buildPlan([row("rc", 0, 0), row("hub", 20, 1), row("a", 0, 1)], W, [pr()], DEFAULT_NORMS);
  assert.deepEqual([p.fromHubs[0].lines[0].ship, p.fromHubs[0].lines[0].later], [10, 0]);
  assert.equal(p.products[0].evenWeeks, null);
  // складу b пока хватает: в заявке его нет, но доля придержана на РЦ
  p = buildPlan([row("rc", 10, 0), row("d", 7, 1), row("e", 15, 1)], W, [pr(10)], DEFAULT_NORMS);
  assert.deepEqual([got("d"), got("e"), p.products[0].held, p.products[0].rcLeft], [9, 0, 1, 1]);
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
  assert.deepEqual(hub.stores, [{ warehouseId: "a", need: 21, later: 1 }]);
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

test("данные из СРМ: остаток, в пути — получателю, расход = собрано × доля выкупа, транзитный склад — как есть", () => {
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
    4,
    (store) => (/Калуга/.test(store) ? 0.6 : 1),
  );
  assert.equal(r.salesDays, 4);
  assert.deepEqual(r.warehouses.map((w) => w.name), ["(FG)Склад РЦ Москва", "(FG)Склад фасовки Калуга", "Транзитный склад для перемещения"], "склад, где только возврат, расхода не даёт");
  assert.equal(r.warehouses[2].items[0].qty, 40, "транзитный склад приходит как есть: в заявки он не попадает — его склад помечен «не учитывать»");
  const k = r.warehouses[1].items;
  assert.deepEqual(k.find((i) => i.name === "Адмирал"), { name: "Адмирал", qty: 15, inTransit: 90, avgDaily: 5 }, "(30 × 0,6 + 2) ÷ 4: свежий возврат уже учтён долей, списание — не продажа");
  assert.deepEqual(k.find((i) => i.name === "Лимозор"), { name: "Лимозор", qty: 0, inTransit: 54, avgDaily: 0 });
  const store = "(FG)Склад фасовки Калуга";
  const two = buildStock([{ name_store: store, name_product_stock: "Адмирал", balance: 1 }], [], [], 3, () => 0.5, [{ name_store: store, name_product_stock: "Адмирал", id_type_doc: "complect", income: 0, outcome: 56 }]);
  assert.deepEqual(two.warehouses[0].items[0], { name: "Адмирал", qty: 1, inTransit: 0, avgDaily: 0, avgLong: 2 }, "расход за 14 дней считается отдельно и тоже по выкупу");
});

test("условный остаток газет в триллионы не мешает сохранить остальные товары", () => {
  const b = (name_product_stock: string, balance: number | string) => ({ name_store: "Склад", name_product_stock, balance });
  const r = buildStock([b("Газета", "100000000000000"), b("Купон", -1e14), b("Каталог", 1_000_000), b("Адмирал", 12.5)], [], [], 14, () => 1);
  assert.deepEqual(r.warehouses[0].items.map((i) => i.qty), [MAX_QTY, -MAX_QTY, 1_000_000, 12.5], "обычные числа не меняются");
  assert.ok(MAX_QTY < 1e12, "помещается и в количество, и в расход: numeric(16,3) и numeric(16,4)");
});

test("доля выкупа: собрано и не вернулось по тому же заказу, склад × товар, мало заказов — ближе к общей", () => {
  const m = (store: string, product: string, id_order: number | null, quantity: number) => ({ name_store: store, name_product_stock: product, id_order, quantity });
  // А: из 1000 вернулось 500, Б: из 1000 — 100; товар везде один, общая доля 70%
  const packed = [m("А", "Адмирал", 1, 1000), m("Б", "Адмирал", 2, 1000)];
  const b = buildBuyout(packed, [m("А", "Адмирал ", 1, 500), m("Б", "Адмирал", 2, 100), m("Б", "Адмирал", 99, 300), m("Б", "Лимозор", 2, 5)]);
  assert.ok(Math.abs(b("А", "Адмирал") - 0.504) < 0.001 && Math.abs(b("Б", "Адмирал") - 0.896) < 0.001, "чужой заказ и другой товар не вычитаются");
  assert.ok(Math.abs(b("Новый склад", "Новый товар") - 0.7) < 1e-9, "нет данных — общая доля");
  const one = buildBuyout([...packed, m("В", "Адмирал", 3, 1)], [m("А", "Адмирал", 1, 500), m("Б", "Адмирал", 2, 100), m("В", "Адмирал", 3, 1)]);
  assert.ok(one("В", "Адмирал") > 0.6, "один возврат на складе — ещё не 0%");
  assert.equal(buildBuyout([m("А", "Адмирал", 1, 5)], [m("А", "Адмирал", 1, 9)])("А", "Адмирал"), 1, "данных нет — без поправки");
  assert.equal(buildBuyout([m("А", "X", 1, 100), m("Б", "Y", 2, 100)], [m("Б", "X", 2, 0), m("Б", "Y", 2, 50)])("А", "X"), 1, "не больше 100%");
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

test("дата и период в адресе: сегодня — текущие данные, будущее и перевёрнутый период — ошибка", () => {
  const T = "2026-12-22";
  assert.deepEqual(parseView({}, T), { view: { mode: "now" } });
  assert.deepEqual(parseView({ date: T }, T), { view: { mode: "now" } });
  assert.deepEqual(parseView({ date: "2026-12-15" }, T), { view: { mode: "date", date: "2026-12-15" } });
  assert.equal(parseView({ date: "2026-12-23" }, T).error, "Дата не может быть в будущем");
  assert.equal(parseView({ date: "2026-02-30" }, T).error, "Неверная дата");
  assert.deepEqual(parseView({ from: "2026-12-01" }, T), { view: { mode: "period", from: "2026-12-01", to: T } }, "без «по» — по сегодня");
  assert.equal(parseView({ from: "2026-12-10", to: "2026-12-01" }, T).error, "Начало периода позже конца");
  assert.equal(parseView({ from: "2025-01-01", to: "2026-12-01" }, T).error, "Период больше 366 дней");
  assert.equal(withView("/stock?tab=table", { mode: "period", from: "2026-12-01", to: "2026-12-07" }), "/stock?tab=table&from=2026-12-01&to=2026-12-07");
  assert.equal(withView("/stock", { mode: "now" }), "/stock");
});

test("движение за период: столбцы по типам операций, прочее — до сходимости с остатком на конец", () => {
  const S = "(FG)Склад фасовки Калуга";
  const r = buildMovement(
    [{ name_store: S, name_product_stock: "Адмирал", balance: 100 }, { name_store: "Транзитный склад для перемещения", name_product_stock: "Адмирал", balance: 5 }],
    [{ name_store: S, name_product_stock: "Адмирал", balance: 117 }],
    [
      { name_store: S, name_product_stock: "Адмирал", id_type_doc: "moveposting", income: 60, outcome: 0 },
      { name_store: S, name_product_stock: "Адмирал", id_type_doc: "complect", income: 0, outcome: 30 },
      { name_store: S, name_product_stock: "Адмирал", id_type_doc: "return", income: 4, outcome: 0 },
      { name_store: S, name_product_stock: "Адмирал", id_type_doc: "moveloses", income: 0, outcome: 10 },
      { name_store: S, name_product_stock: "Адмирал", id_type_doc: "loses", income: 0, outcome: 2 },
      { name_store: S, name_product_stock: "Адмирал", id_type_doc: "align", income: 0, outcome: 5 },
    ],
  );
  assert.equal(r.warehouses.length, 2, "транзитный склад тоже приходит — для таблицы");
  assert.deepEqual(r.warehouses[0].items[0], { name: "Адмирал", start: 100, income: 60, returned: 4, sold: 30, movedOut: 10, written: 2, other: -5, end: 117 });
});

test("таблица «товары × склады»: столбцы по ХАБам, цвет по запасу, у РЦ без цвета", () => {
  const warehouses = [
    { id: "s2", name: "Тула", kind: "STORE" as const, parentId: null, min: null, target: null },
    { id: "s1", name: "Калуга", kind: "STORE" as const, parentId: "h", min: null, target: null },
    { id: "h", name: "Москва-ХАБ", kind: "HUB" as const, parentId: null, min: null, target: null },
    { id: "rc", name: "РЦ", kind: "RC" as const, parentId: null, min: null, target: null },
  ];
  assert.deepEqual(warehouseGroups(warehouses).map((g) => [g.title, g.cols.map((c) => c.id)]), [["Центральный склад", ["rc"]], ["ХАБ Москва-ХАБ", ["h", "s1"]], ["Напрямую с РЦ", ["s2"]]]);
  const products = [{ id: "b", name: "Бета", min: null, target: null }, { id: "a", name: "Альфа", min: null, target: null }];
  const m = stockMatrix(
    {
      warehouses,
      products,
      norms: { store: { min: 2, target: 3 }, buy: { min: 4, target: 8 } },
      rows: [
        { warehouseId: "rc", productId: "a", qty: 500, inTransit: 0, avgDaily: 0 },
        { warehouseId: "h", productId: "a", qty: 5, inTransit: 0, avgDaily: 1 },
        { warehouseId: "s1", productId: "a", qty: 10, inTransit: 0, avgDaily: 1 },
        { warehouseId: "s2", productId: "a", qty: 30, inTransit: 0, avgDaily: 1 },
        { warehouseId: "s2", productId: "b", qty: 3, inTransit: 0, avgDaily: 0 },
      ],
    },
    "",
  );
  assert.deepEqual(m.rows.map((r) => r.name), ["Альфа", "Бета"]);
  assert.deepEqual(m.rows[0].cells.map((c) => c && [c.v, c.tone]), [[500, null], [5, "red"], [10, "amber"], [30, "green"]]);
  assert.equal(m.rows[0].total, 545);
  assert.deepEqual(m.rows[1].cells, [null, null, null, { v: 3, tone: null }], "без продаж — без цвета");
  assert.equal(stockMatrix({ warehouses, products, norms: { store: { min: 2, target: 3 }, buy: { min: 4, target: 8 } }, rows: [{ warehouseId: "s2", productId: "b", qty: 3, inTransit: 0, avgDaily: 0 }] }, "альф").rows.length, 0, "поиск по названию");
  const mv = moveMatrix({ warehouses, products, rows: [{ warehouseId: "s1", productId: "b", start: 0, income: 5, returned: 0, sold: 2, movedOut: 0, written: 0, other: 0, end: 3 }] }, "sold");
  assert.deepEqual(mv.rows[0].cells, [null, null, { v: 2, tone: null }, null]);

  // не учитываются (транзитный склад, газеты) — в конце, без цвета
  const tr = { id: "t", name: "Транзит", kind: "STORE" as const, parentId: null, min: null, target: null };
  const paper = { id: "g", name: "Газета", min: null, target: null };
  const h = stockMatrix(
    {
      warehouses,
      products,
      norms: { store: { min: 2, target: 3 }, buy: { min: 4, target: 8 } },
      rows: [{ warehouseId: "s2", productId: "a", qty: 1, inTransit: 0, avgDaily: 1 }],
      hidden: { warehouses: [tr], products: [paper], rows: [{ warehouseId: "t", productId: "a", qty: 40, inTransit: 0, avgDaily: 0 }, { warehouseId: "s2", productId: "g", qty: 1000000, inTransit: 0, avgDaily: 5 }] },
    },
    "",
  );
  assert.deepEqual(h.groups.map((g) => g.title), ["Центральный склад", "ХАБ Москва-ХАБ", "Напрямую с РЦ", "Не учитываются"]);
  assert.deepEqual(h.rows.map((r) => [r.name, r.ignored, r.total]), [["Альфа", false, 41], ["Газета", true, 1000000]]);
  assert.deepEqual(h.rows[0].cells.at(-1), { v: 40, tone: null });
  assert.deepEqual(h.rows[1].cells[3], { v: 1000000, tone: null }, "газета без цвета, даже с продажами");
});

test("примеры из инструкции «Как всё считается» — те же числа, что даёт расчёт", async () => {
  const { STOCK_HELP } = await import("../src/lib/help-stock");
  const { helpText } = await import("../src/lib/help");
  const { compare } = await import("../src/lib/stock/count");
  const says = (id: string, ...parts: string[]) => {
    const t = helpText(STOCK_HELP.find((s) => s.id === id)!);
    for (const p of parts) assert.ok(t.includes(p), `${id}: нет «${p}»`);
  };
  const one = (r: ReturnType<typeof buildPlan>, id: string) => r.shipments.find((s) => s.warehouseId === id)!.lines[0];
  // расход
  const s = "Склад";
  const r = buildStock([{ name_store: s, name_product_stock: "Т", balance: 1 }], [], [{ name_store: s, name_product_stock: "Т", id_type_doc: "complect", income: 0, outcome: 420 }], 14, () => 0.7);
  assert.ok(Math.abs(r.warehouses[0].items[0].avgDaily - 21) < 1e-9);
  assert.equal(Math.round((60 * 80) / 70), 69);
  says("stock-calc-sales", "= 21 шт. в день", "147 в неделю", "около 69%");
  // сколько нужно складу и ХАБу
  const W = [wh("rc", "RC"), wh("hub", "HUB"), wh("a", "STORE", "hub"), wh("d", "STORE"), wh("e", "STORE"), wh("f", "STORE")];
  let l = one(buildPlan([row("rc", 5000, 0), row("d", 50, 6, 20)], W, [pr(54)], DEFAULT_NORMS), "d");
  assert.deepEqual([l.stock, Math.round(l.weeks! * 10) / 10, l.need, l.ship], [70, 1.7, 56, 108]);
  says("stock-calc-need", "1,7 недели", "это 56 шт.", "2 коробки — 108 шт.");
  l = one(buildPlan([row("rc", 5000, 0), row("hub", 200, 10), row("a", 5, 5)], W, [pr(54)], DEFAULT_NORMS), "hub");
  assert.deepEqual([l.stores[0].need, l.need, l.ship], [100, 110, 3 * 54]);
  says("stock-calc-need", "210 − 100 = 110 шт.", "3 коробки по 54");
  // делёж
  let p = buildPlan([row("rc", 27, 0), row("d", 1, 1), row("e", 8, 1), row("f", 12, 1)], W, [pr(54)], DEFAULT_NORMS);
  assert.deepEqual(["d", "e", "f"].map((x) => [one(p, x).need, one(p, x).ship]), [[20, 15], [13, 8], [9, 4]]);
  assert.equal(Math.round(p.products[0].evenWeeks! * 10) / 10, 2.3);
  says("stock-calc-share", "Первый 1 20 15 16", "Второй 8 13 8 16", "Третий 12 9 4 16", "2,3 недели");
  p = buildPlan([row("rc", 10, 0), row("d", 7, 1), row("e", 15, 1)], W, [pr()], DEFAULT_NORMS);
  assert.deepEqual([one(p, "d").need, one(p, "d").ship, p.products[0].held], [14, 9, 1]);
  says("stock-calc-share", "ему нужно 14", "Первый получит 9, а 1 шт. останется");
  // закупка
  const b = buildPlan([row("rc", 1500, 0), row("d", 3000, 100)], W, [pr(54, 500)], DEFAULT_NORMS).products[0];
  assert.deepEqual([b.shipped, Math.round(b.weeks! * 10) / 10, b.buy], [0, 2.9, 67 * 54]);
  says("stock-calc-buy", "2,9 недели", "67 коробок, 3 618 шт.");
  // инвентаризация
  const line = (id: string, book: number, counted: number, cost: number) => ({ id, productId: null, name: id, book, cost, counted, recounted: null, defect: 0, isExtra: false });
  const c = compare([line("x", 120, 112, 90), line("y", 10, 15, 90)], [{ shortLineId: "x", surplusLineId: "y", qty: 5 }]).rows[0];
  assert.deepEqual([c.diff, c.shortage, c.shortageSum], [-8, 3, 270]);
  says("stock-calc-count", "недостача 8 шт.", "недостача 3 шт.", "270 ₽");
});
