import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import ExcelJS from "exceljs";
import { goodsMatcher, insoleSize, isCancelled, isReturned, isSingle, kitParts, lineKey, orderNumber, packLine, packsInName, SENT, statusDay, suggestKit, toOrder, type KitRow } from "../src/lib/warehouse/crm";
import { parseKits } from "../src/lib/warehouse/kits-xlsx";

const LINES = ["Пример", "Пример АКТИВ", "Хвоя", "Хвоя плюс", "Образец"];
const row = (x: Partial<KitRow>): KitRow => ({ id: 1, name: "Пример 4 уп. + подарок", type: "Набор", first: "Пример", firstQty: 4, second: "", secondQty: null, ...x });
const short = (r: KitRow) => kitParts(r, LINES)?.map((p) => [p.name, p.qty]) ?? null;

test("набор раскладывается на упаковки", () => {
  assert.deepEqual(short(row({})), [["Пример", 4]]);
  assert.deepEqual(short(row({ name: "Купон Пример полный 4 уп." })), [["Пример", 4]]);
  assert.deepEqual(short(row({ name: "Пример + Образец 4 уп. + 3 уп.", second: "Образец", secondQty: 3 })), [["Пример", 4], ["Образец", 3]]);
  assert.deepEqual(short(row({ name: "Пример, 30 капсул", type: "Товар", firstQty: null })), [["Пример", 1]]);
  assert.deepEqual(short(row({ name: "Газета №5", type: "Служебный", first: "", firstQty: null })), [["Газета №5", 1]]);
});

test("стельки делятся по размерам", () => {
  const name = (size: string) => `Стельки пробные с зонами (пара, р. ${size})`;
  assert.equal(insoleSize(name("39-42")), "39 42");
  assert.equal(insoleSize("Стельки пробные ТТ 01-05р. 37"), "37");
  assert.equal(insoleSize("Стельки пробные, р.41-46"), "41 46");
  assert.equal(insoleSize("Стельки пробные"), null);
  assert.equal(insoleSize("Тапки пробные, р.41"), null, "только стельки");
  const kit = (size: string) => kitParts(row({ name: name(size), type: "Товар", first: "Стельки пробные", firstQty: 1 }), [...LINES, "Стельки пробные"])!;
  assert.deepEqual(kit("35-38").map((p) => [p.name, p.qty]), [[name("35-38"), 1]]);
  assert.notEqual(kit("35-38")[0].key, kit("39-42")[0].key);
  const find = goodsMatcher(["35-38", "39-42"].map((s) => ({ id: s, name: name(s), mark: null, isActive: true })));
  assert.equal(find(kit("35-38")[0].key), "35-38");
  assert.equal(find(kit("41-46")[0].key), null, "такого размера на складе нет");
  const one = goodsMatcher([{ id: "1", name: name("35-38"), mark: null, isActive: true }]);
  assert.equal(one(lineKey("Стельки пробные с зонами")), null, "без размера не угадываем");
});

test("набор с более точной линейкой в названии относится к ней", () => {
  assert.deepEqual(short(row({ name: "Пример Актив эффективный 4 уп. + подарок" })), [["Пример АКТИВ", 4]]);
});

test("справочнику не верим: состав укажет человек", () => {
  assert.equal(short(row({ firstQty: null })), null);
  assert.equal(short(row({ firstQty: 1 })), null, "в названии 4 уп., в справочнике 1");
  assert.equal(short(row({ name: "(ошибка состава) Пример 4 уп." })), null);
  assert.equal(short(row({ name: "Пример + Образец 4 уп.", second: "Образец" })), null);
  assert.equal(short(row({ name: "Хвоя базовый 3 уп.", first: "Хвоя плюс", firstQty: 3 })), null, "в названии другая линейка");
});

test("число упаковок в названии", () => {
  assert.equal(packsInName("Пример (4 уп) + подарок"), 4);
  assert.equal(packsInName("Пример 2+2 уп."), null);
  assert.equal(packsInName("Напиток, упаковка из 20 саше"), null);
  assert.equal(packsInName("Пример + Образец 4 уп. + 3 уп."), null);
});

test("новый товар: подсказка и обычный товар", () => {
  assert.deepEqual(suggestKit("Пример Актив ласт колл 3 уп. + подарок", LINES), { line: "Пример АКТИВ", qty: 3 });
  assert.equal(suggestKit("Совсем другое 3 уп.", LINES), null);
  assert.equal(isSingle("Пример, 30 капсул"), true);
  assert.equal(isSingle("Пример 3 уп. + подарок"), false);
});

test("товар склада узнаётся по названию линейки", () => {
  const g = (id: string, name: string, mark: string | null = null, isActive = true) => ({ id, name, mark, isActive });
  const find = goodsMatcher([g("1", "Пример, 30 капсул"), g("2", "Sample (Образец) капсулы, 60 шт."), g("3", "Хвоя, 100 мл"), g("4", "Хвоя, 50 мл", "СНЯТО"), g("5", "Двойной, 1 уп."), g("6", "Двойной, 2 уп."), g("7", "Скрытый", null, false)]);
  assert.equal(find(lineKey("Пример капсулы")), "1");
  assert.equal(find(lineKey("Образец")), "2");
  assert.equal(find(lineKey("Хвоя")), "3", "из двух берётся не снятый с продажи");
  assert.equal(find(lineKey("Двойной")), null, "подходят два — решает человек");
  assert.equal(find(lineKey("Скрытый")), null);
});

test("из заказа берутся только номер, даты и товары", () => {
  const raw = { id: 7, created_at: "2026-01-02 10:00", handed_to_shipment_at: null, receiver_name: "Имя", address: "Адрес", products: [{ product_id: "5", name: "Пример", quantity: 2, price: 10 }, { product_id: 5, name: "Пример", quantity: "1" }, { product_id: 6, name: "Газета", quantity: 0 }] };
  assert.deepEqual(toOrder(raw), { id: 7, createdOn: "2026-01-02", handedOn: null, items: [{ id: 5, name: "Пример", qty: 3 }] });
});

test("день статуса по истории", () => {
  const h = [["Упакован", "2026-01-02 18:00"], [SENT, "2026-01-03 08:00"], ["Проблемный заказ", "2026-01-04 08:00"], [SENT, "2026-01-05 08:00"], ["Не доставлен | Вернулся с почты", "2026-01-20 14:00"]].map(([to, changed_at]) => ({ to, changed_at }));
  assert.equal(statusDay(h, (s) => s === SENT, "first"), "2026-01-03");
  assert.equal(statusDay(h, isReturned, "last"), "2026-01-20");
  assert.equal(statusDay(h, isCancelled, "last"), null);
});

test("справочник наборов из Excel", async () => {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Инструкция").addRow(["Как заполнять"]);
  const ws = wb.addWorksheet("Товары");
  ws.addRow(["ID товара", "Название товара (CRM)", "Сумма, ₽", "Первый товар (для комбо) ✎", "Уп. в наборе ✎", "Второй товар (для комбо) ✎", "Уп. второй линейки ✎", "Тип строки ✎", "Линейка"]);
  ws.addRow([11, "Пример", 100, "Пример", 1, null, null, "Товар", "здр-3"]);
  ws.addRow([12, "Пример 4 уп. + подарок", 100, "Пример", 4, null, null, "Набор", { formula: "NA()", result: { error: "#N/A" } }]);
  ws.addRow([13, "Пример 3 уп.", 100, "Пример", null, null, null, "Набор"]);
  ws.addRow(["итого", null, 300]);
  const kits = await parseKits(Buffer.from(await wb.xlsx.writeBuffer()));
  assert.deepEqual(kits.map((k) => [k.id, k.parts?.[0].qty ?? null]), [[11, 1], [12, 4], [13, null]]);
  assert.deepEqual(kits.map((k) => k.line), ["ЗДР-3", null, null]);
  // набор «Актива» записан на обычный товар: линейка берётся у самого «Актива»
  ws.addRow([14, "Пример Актив", 100, "Пример Актив", 1, null, null, "Товар", "ЗДР-Премиум"]);
  ws.addRow([15, "Пример Актив 2 уп.", 100, "Пример", 2, null, null, "Набор", "ЗДР-3"]);
  assert.deepEqual((await parseKits(Buffer.from(await wb.xlsx.writeBuffer()))).filter((k) => k.id > 13).map((k) => k.line), ["ЗДР-Премиум", "ЗДР-Премиум"]);
  const other = new ExcelJS.Workbook();
  other.addWorksheet("Лист").addRow(["Товар", "Цена"]);
  await assert.rejects(parseKits(Buffer.from(await other.xlsx.writeBuffer())), /нет листа/);
});

test("настоящий справочник наборов", { skip: !process.env.TEST_KITS_XLSX }, async () => {
  const kits = await parseKits(fs.readFileSync(process.env.TEST_KITS_XLSX!));
  const bad = kits.filter((k) => !k.parts);
  assert.ok(kits.length > 2000 && bad.length < 60, `${kits.length} / ${bad.length}`);
  for (const k of kits.filter((k) => /^амокардин актив/i.test(k.name))) assert.deepEqual(k.parts!.map((p) => p.key), ["амокардин актив"], k.name);
  if (process.env.SHOW) console.log(kits.length, bad.map((k) => `${k.id} ${k.name}`).join("\n"));
});

test("разные упаковки — разные товары склада: коллаген и детокс-патчи", () => {
  const lines = [...LINES, " Морской коллаген", "Mi ri ne детокс патчи"];
  const kit = (name: string, first: string, firstQty: number) => kitParts(row({ name, type: "Набор", first, firstQty }), lines)?.map((p) => [p.key, p.qty]) ?? null;
  assert.deepEqual(kit("Морской коллаген №30 ласт колл эффективный 4 уп. + подарок", " Морской коллаген", 4), [["морской коллаген 30", 4]]);
  assert.deepEqual(kit("Купон Морской коллаген №120 полный 2 уп.", " Морской коллаген", 2), [["морской коллаген 120", 2]]);
  assert.deepEqual(kit("Морской коллаген базовый 2 уп.", " Морской коллаген", 2), [["морской коллаген", 2]], "упаковка не названа — остаётся общая линейка");
  const box = lineKey("Mi-Ri-Ne ДЕТОКС-патчи 1 КОРОБКА из 5 пар");
  const bag = lineKey("Mi-Ri-Ne ДЕТОКС-ПАТЧИ для ног с лавандой, 16 г");
  assert.notEqual(box, bag);
  assert.deepEqual(kit("Mi-Ri-Ne ДЕТОКС - патчи эффективный КОРОБКА 2 шт. + подарок", "Mi ri ne детокс патчи", 2), [[box, 2]]);
  assert.deepEqual(kit("Mi-Ri-Ne Детокс - патчи эффективный 2 уп. (10 фиолет пакетик) + подарок", "Mi ri ne детокс патчи", 2), [[bag, 2]]);
  assert.deepEqual(kit("Морской коллаген №30 4 уп. + подарок", " Морской коллаген", 3), null, "число упаковок не сходится с названием");
  assert.equal(packLine("VitaMeal, морской коллаген базовый 2 уп.", "Vitameal"), null, "другая линейка");
});

test("поиск заказа по номеру не путается с названием товара", () => {
  assert.equal(orderNumber(" № 32894201 "), "32894201");
  assert.equal(orderNumber("328942"), "328942", "начало номера");
  assert.equal(orderNumber("60"), null);
  assert.equal(orderNumber("№8"), null);
  assert.equal(orderNumber("Пример 32894201"), null);
});

test("набор из трёх товаров: списываются все три или состав неизвестен", () => {
  const trio = { name: "Трио для пробы (2 Пример + Образец + Хвоя)", type: "Набор", first: "Пример", firstQty: 2, second: "Образец", secondQty: 1, third: "Хвоя", thirdQty: 1 };
  assert.deepEqual(short(row(trio)), [["Пример", 2], ["Образец", 1], ["Хвоя", 1]]);
  assert.equal(short(row({ ...trio, thirdQty: null })), null, "у третьего не указаны упаковки");
  assert.equal(short(row({ ...trio, third: "Образец" })), null, "товар записан дважды");
});
