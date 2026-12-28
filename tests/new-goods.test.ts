import { test } from "node:test";
import assert from "node:assert/strict";
import { matchCards, newGoodsNotice } from "../src/lib/stock/new-goods";
import { normKey } from "../src/lib/normalize";
import { canReviewGoods } from "../src/lib/permissions";
import { stockMatrix } from "../src/lib/stock/matrix";
import { DEFAULT_NORMS } from "../src/lib/stock/calc";

const k = (id: string, name: string, crmId: number | null = null) => ({ id, name, key: normKey(name), crmId });
const names = (r: ReturnType<typeof matchCards>) => r.fresh.map((c) => c.name);

test("новые товары: первая сверка только запоминает номера карточек", () => {
  const r = matchCards([k("a", "Крем")], [{ id: 10, name: "Крем" }, { id: 11, name: "Старый без остатка" }], null);
  assert.deepEqual(r.link, [{ id: "a", crmId: 10 }]);
  assert.deepEqual(names(r), [], "то, что уже было в СРМ, новым не считается");
});

test("новые товары: карточка с номером больше прежних — новая, даже без остатка", () => {
  const known = [k("a", "Крем", 10)];
  const cards = [{ id: 10, name: "Крем" }, { id: 11, name: "Старый без остатка" }, { id: 12, name: "  Новый   бальзам " }];
  assert.deepEqual(names(matchCards(known, cards, 11)), ["Новый бальзам"]);
  assert.deepEqual(names(matchCards([...known, k("b", "Новый бальзам", 12)], cards, 12)), [], "второй раз не сообщаем");
  assert.deepEqual(names(matchCards([...known, k("b", "Новый бальзам")], cards, 11)), [], "такой товар уже завели у нас");
});

test("новые товары: переименование в СРМ — тот же товар, а не новый", () => {
  const known = [k("a", "Крем", 10), k("b", "Гель", 11)];
  const r = matchCards(known, [{ id: 10, name: "Крем, 75 мл" }, { id: 11, name: "Гель" }], 11);
  assert.deepEqual(r.rename, [{ id: "a", from: "Крем", name: "Крем, 75 мл", key: normKey("Крем, 75 мл") }]);
  assert.deepEqual(names(r), []);
  // название занято другим товаром или прежнее осталось у другой карточки
  assert.equal(matchCards(known, [{ id: 10, name: "Гель" }, { id: 11, name: "Гель" }], 11).rename.length, 0);
  assert.equal(matchCards(known, [{ id: 10, name: "Крем 2" }, { id: 12, name: "Крем" }], 12).rename.length, 0);
});

test("новые товары: уведомление и кто подтверждает", () => {
  assert.equal(newGoodsNotice(["Бальзам"]).title, "Новый товар в СРМ: Бальзам");
  const n = newGoodsNotice(["1", "2", "3", "4", "5", "6", "7"]);
  assert.equal(n.title, "Новые товары в СРМ: 7");
  assert.match(n.body, /^1; 2; 3; 4; 5 и ещё 2\./);
  assert.equal(canReviewGoods({ role: "ADMIN", perms: new Set(["stock.edit"]) }), true);
  assert.equal(canReviewGoods({ role: "ADMIN", perms: new Set() }), false);
  assert.equal(canReviewGoods({ role: "BUYER", perms: new Set(["stock.edit"]) }), false);
});

test("таблица: неподтверждённый товар виден с пометкой и без цвета", () => {
  const w = { id: "w", name: "Склад", kind: "STORE" as const, parentId: null, min: null, target: null };
  const p = (id: string, isNew: boolean) => ({ id, name: id, min: null, target: null, isNew });
  const row = (productId: string) => ({ warehouseId: "w", productId, qty: 1, inTransit: 0, avgDaily: 5 });
  const m = stockMatrix({ warehouses: [w], products: [p("a", false), p("b", true)], norms: DEFAULT_NORMS, rows: [row("a"), row("b")] });
  assert.deepEqual(m.rows.map((r) => [r.productId, !!r.isNew, r.cells[0]!.v, r.cells[0]!.tone]), [["a", false, 1, "red"], ["b", true, 1, null]]);
});
