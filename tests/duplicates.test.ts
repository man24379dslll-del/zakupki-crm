import { test } from "node:test";
import assert from "node:assert/strict";
import { dupReasons, invoiceKey, isDupPair, type DupOrder } from "../src/lib/duplicates";

const o = (x: Partial<DupOrder> = {}): DupOrder => ({ supplierId: "s", orderDate: "2026-12-18", invoiceNumber: "162", invoiceDate: null, items: [{ productId: "a", qty: 100 }, { productId: "b", qty: 35 }], ...x });

test("номер счёта: запись разная — номер один; без цифр номера нет", () => {
  for (const s of ["162", " № 162 ", "00162", "Счёт 162 от 18.12.2026", "счет №162", "сч. 162"]) assert.equal(invoiceKey(s), "162", s);
  assert.equal(invoiceKey("УТ-0162"), "ут-0162");
  assert.notEqual(invoiceKey("16-2"), invoiceKey("162"));
  for (const s of [null, "", "б/н", "нал", "№"]) assert.equal(invoiceKey(s), null);
});

test("тот же счёт — похож; через полгода и больше или у другого поставщика — нет", () => {
  const other = { items: [{ productId: "c", qty: 1 }] };
  assert.deepEqual(dupReasons(o(), o()), ["invoice", "goods"]);
  assert.deepEqual(dupReasons(o(), o(other)), ["invoice"]);
  assert.deepEqual(dupReasons(o(), o({ ...other, orderDate: "2027-01-10" })), ["invoice"]);
  assert.deepEqual(dupReasons(o(), o({ ...other, orderDate: "2025-12-18" })), []);
  // важна дата счёта, если она указана
  assert.deepEqual(dupReasons(o({ invoiceDate: "2026-12-17" }), o({ ...other, invoiceDate: "2026-01-20" })), []);
  assert.deepEqual(dupReasons(o(), o({ supplierId: "x" })), []);
});

test("те же товары: порядок и разбивка строк не важны, количество и срок в 30 дней — важны", () => {
  const n = { invoiceNumber: null };
  assert.deepEqual(dupReasons(o(n), o({ ...n, items: [{ productId: "b", qty: 35 }, { productId: "a", qty: 60 }, { productId: "a", qty: 40 }] })), ["goods"]);
  assert.deepEqual(dupReasons(o(n), o({ ...n, items: [{ productId: "a", qty: 100 }] })), []);
  assert.deepEqual(dupReasons(o(n), o({ ...n, items: [{ productId: "a", qty: 101 }, { productId: "b", qty: 35 }] })), []);
  assert.deepEqual(dupReasons(o(n), o({ ...n, orderDate: "2026-11-18" })), ["goods"]);
  assert.deepEqual(dupReasons(o(n), o({ ...n, orderDate: "2026-11-17" })), []);
  // товара ещё нет в справочнике или заказ пустой — сравнивать нечего
  assert.deepEqual(dupReasons(o({ ...n, items: [{ productId: null, qty: 1 }] }), o({ ...n, items: [{ productId: null, qty: 1 }] })), []);
  assert.deepEqual(dupReasons(o({ ...n, items: [] }), o({ ...n, items: [] })), []);
});

test("разделённый переносом заказ — не дубль; пометка в списке не ставится при разных счетах", () => {
  assert.deepEqual(dupReasons(o({ group: "g" }), o({ group: "g" })), []);
  assert.equal(isDupPair(o(), o()), true);
  assert.equal(isDupPair(o(), o({ invoiceNumber: null })), true);
  assert.deepEqual(dupReasons(o(), o({ invoiceNumber: "163" })), ["goods"]);
  assert.equal(isDupPair(o(), o({ invoiceNumber: "163" })), false);
});
