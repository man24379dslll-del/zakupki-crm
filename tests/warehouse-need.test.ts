import assert from "node:assert/strict";
import { test } from "node:test";
import { byUrgency, daysLeft, lastDays, level, limits, perDay, readStockDays, STOCK_DAYS, stockState, trend } from "../src/lib/warehouse/need";

test("период — последние полные дни, сегодня не входит", () => {
  assert.deepEqual(lastDays("2026-12-29", 28, "2026-11-01"), { from: "2026-12-01", to: "2026-12-28", days: 28 });
  assert.deepEqual(lastDays("2026-12-29", 28, "2026-12-27"), { from: "2026-12-27", to: "2026-12-28", days: 2 }, "данных меньше — делим на столько дней, сколько есть");
  assert.equal(lastDays("2026-12-29", 28, "2026-12-29"), null);
});

test("расход: отправлено минус вернулось, дни без отправок тоже считаются", () => {
  const p = lastDays("2026-12-29", 7, "2026-01-01")!;
  const r = perDay([{ date: "2026-12-21", shipped: 999, returned: 0 }, { date: "2026-12-22", shipped: 70, returned: 7 }, { date: "2026-12-28", shipped: 70, returned: 0 }, { date: "2026-12-29", shipped: 999, returned: 0 }], p);
  assert.deepEqual(r, { shipped: 20, returned: 1, net: 19 });
});

test("пределы запаса", () => {
  assert.deepEqual(limits(10, { min: 14, max: 30 }), { low: 140, high: 300 });
  assert.deepEqual(limits(0.1, { min: 14, max: 30 }), { low: 2, high: 3 }, "вверх до целой штуки, но без ошибки округления");
  assert.deepEqual(limits(-5, { min: 14, max: 30 }), { low: 0, high: 0 }, "возвращается больше, чем уходит");
});

test("спрос растёт или падает только при заметной разнице", () => {
  assert.equal(trend(130, 100), "up");
  assert.equal(trend(110, 100), null);
  assert.equal(trend(70, 100), "down");
  assert.equal(trend(1.2, 0.5), null, "меньше штуки в день — случайность");
});

test("сравнение с остатком", () => {
  const l = { low: 140, high: 300 };
  assert.deepEqual([139, 140, 300, 301].map((n) => level(n, l)), ["low", "ok", "ok", "high"]);
  assert.equal(daysLeft(145, 10), 14);
  assert.equal(daysLeft(-20, 10), 0);
  assert.equal(daysLeft(100, 0), null);
});

test("настройка дней: испорченная не применяется", () => {
  assert.deepEqual(readStockDays({ min: 7, max: 14 }), { min: 7, max: 14 });
  for (const bad of [null, {}, { min: 30, max: 14 }, { min: 0, max: 14 }, { min: 1.5, max: 3 }, { min: 1, max: 9999 }]) assert.deepEqual(readStockDays(bad), STOCK_DAYS);
});

test("состояние: без расхода пределов нет, без остатка не сравниваем", () => {
  const l = { low: 140, high: 300 };
  assert.equal(stockState(139, 10, l), "low");
  assert.equal(stockState(140, 10, l), "ok");
  assert.equal(stockState(301, 10, l), "high");
  assert.equal(stockState(null, 10, l), null);
  assert.equal(stockState(500, 0, { low: 0, high: 0 }), "still", "лежит и не уходит — это не «много»");
  assert.equal(stockState(500, -2, { low: 0, high: 0 }), "still");
});

test("порядок: что закончится раньше — сверху, без сравнения — по расходу", () => {
  const r = (id: string, left: number | null, net: number, good: number | null) => ({ id, left, net, good });
  const order = (l: ReturnType<typeof r>[]) => [...l].sort(byUrgency).map((x) => x.id).join("");
  assert.equal(order([r("c", null, 0, 900), r("b", 23, 178, 4100), r("a", 9, 558, 5020), r("d", null, 0, 10)]), "abcd");
  assert.equal(order([r("b", null, 5, 1000), r("a", null, 50, 1000), r("c", null, 0, 1000)]), "abc");
});
