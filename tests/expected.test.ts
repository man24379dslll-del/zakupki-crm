import { test } from "node:test";
import assert from "node:assert/strict";
import { byProduct, expectedTotals, filterExpected, type ExpectedLine } from "../src/lib/expected";

const T = "2026-12-23";
const line = (o: Partial<ExpectedLine>): ExpectedLine => ({ orderId: "o1", number: 1, orderDate: "2026-11-01", invoiceNumber: null, supplierId: "s1", supplier: "Поставщик", buyerId: null, productId: "a", product: "Альфа", unit: "шт", qty: 100, delivered: 0, due: null, ...o });

test("По товарам: остаток складывается по всем заказам, просрочка и ближайшая дата отдельно", () => {
  const rows = byProduct([
    line({ qty: 1000, delivered: 400, due: "2026-12-01" }),
    line({ orderId: "o2", number: 2, qty: 500, due: "2026-12-25" }),
    line({ orderId: "o3", number: 3, qty: 300, due: "2026-12-23" }),
    line({ orderId: "o4", number: 4, qty: 50, delivered: 50, due: "2026-11-01" }),
    line({ productId: "b", product: "Бета", qty: 5000, due: null }),
  ], T);
  assert.deepEqual(rows.map((r) => r.product), ["Бета", "Альфа"]);
  const a = rows[1];
  assert.deepEqual([a.ordered, a.delivered, a.left, a.overdue], [1850, 450, 1400, 600]);
  assert.equal(a.overdueSince, "2026-12-01");
  assert.equal(a.nextDue, "2026-12-23"); // срок сегодня — ещё не просрочка
  assert.deepEqual(a.lines.map((l) => l.number), [1, 3, 2, 4]); // пришедшее — в конце
  assert.equal(rows[0].nextDue, null);
});

test("По товарам: поставка сверх заказа не уменьшает ожидание по другому заказу", () => {
  const [a] = byProduct([line({ qty: 100, delivered: 130 }), line({ orderId: "o2", qty: 200 })], T);
  assert.equal(a.left, 200);
});

test("Шапка: осталось, просрочено и ближайшие 7 дней", () => {
  const t = expectedTotals([
    line({ qty: 100, due: "2026-12-22" }),
    line({ orderId: "o2", qty: 40, due: "2026-12-23" }),
    line({ orderId: "o2", productId: "b", qty: 10, due: "2026-12-30" }),
    line({ orderId: "o3", qty: 7, due: "2026-12-31" }),
    line({ orderId: "o4", qty: 5, delivered: 5, due: "2026-12-01" }),
  ], T, "2026-12-30");
  assert.deepEqual(t.left, { qty: 157, products: 2, orders: 3 });
  assert.deepEqual(t.overdue, { qty: 100, products: 1, orders: 1 });
  assert.deepEqual(t.week, { qty: 50, products: 2, orders: 1 });
});

test("Фильтры «По товарам»", () => {
  const l = [line({}), line({ productId: "b", product: "Бета", supplierId: "s2", buyerId: "u1" })];
  assert.equal(filterExpected(l, { q: " бЕТ " }).length, 1);
  assert.equal(filterExpected(l, { supplier: "s1" })[0].product, "Альфа");
  assert.equal(filterExpected(l, { buyer: "u1", product: "a" }).length, 0);
  assert.equal(filterExpected(l, {}).length, 2);
  // поиск — ещё по поставщику и счёту
  const s = [line({ supplier: "ИП Ромашка" }), line({ orderId: "o2", invoiceNumber: "СЧ-77" })];
  assert.equal(filterExpected(s, { q: "ромаш" }).length, 1);
  assert.equal(filterExpected(s, { q: "сч-77" })[0].orderId, "o2");
});
