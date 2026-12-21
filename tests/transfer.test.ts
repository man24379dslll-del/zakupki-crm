import { test } from "node:test";
import assert from "node:assert/strict";
import { planTransfer, type TransferItem } from "../src/lib/transfer";

const it = (id: string, qty: number, delivered = 0, isClosed = false): TransferItem => ({ id, name: id, unit: "шт", qty, delivered, isClosed });
const all = (deliveries: "stay" | "move" | null = null) => ({ scope: "all" as const, deliveries, qtys: {} });
const part = (qtys: Record<string, number>, deliveries: "stay" | "move" | null = null) => ({ scope: "part" as const, deliveries, qtys });
const err = (p: ReturnType<typeof planTransfer>) => ("error" in p ? p.error : "");

test("перенос целиком: без поставок — меняется юрлицо; с поставками нужно выбрать", () => {
  const p = planTransfer([it("a", 100), it("b", 50)], all());
  assert.ok("mode" in p && p.mode === "relabel" && p.moves.length === 2);
  assert.match(err(planTransfer([it("a", 100, 40)], all())), /выберите/);
  const moved = planTransfer([it("a", 100, 40)], all("move"));
  assert.ok("mode" in moved && moved.mode === "relabel");
});

test("перенос целиком, поставки остаются: на новое юрлицо уходит только остаток", () => {
  const p = planTransfer([it("a", 100, 40), it("b", 50), it("c", 10, 10), it("d", 20, 5, true)], all("stay"));
  assert.deepEqual(p, { mode: "split", moves: [{ itemId: "a", kind: "part", qty: 60 }, { itemId: "b", kind: "full", qty: 50 }] });
  assert.match(err(planTransfer([it("a", 100, 100)], all("stay"))), /переносить нечего/);
});

test("часть заказа: количество ни с одной стороны не теряется", () => {
  const items = [it("a", 100, 40), it("b", 50)];
  assert.deepEqual(planTransfer(items, part({ a: 60, b: 20 }, "stay")), { mode: "split", moves: [{ itemId: "a", kind: "part", qty: 60 }, { itemId: "b", kind: "part", qty: 20 }] });
  assert.match(err(planTransfer(items, part({ a: 61 }, "stay"))), /до 60/, "принятое делить нельзя");
  assert.match(err(planTransfer(items, part({ a: 80 }, "move"))), /до 60/);
  assert.match(err(planTransfer(items, part({ a: 100 }, "stay"))), /Перенести поставки/);
  assert.deepEqual(planTransfer(items, part({ a: 100 }, "move")), { mode: "split", moves: [{ itemId: "a", kind: "full", qty: 100 }] });
  assert.match(err(planTransfer(items, part({ b: 51 }))), /больше нельзя/);
  assert.match(err(planTransfer(items, part({}))), /хотя бы по одной/);
  assert.match(err(planTransfer(items, part({ b: NaN }))), /неверное/);
});

test("часть заказа, но выбраны все позиции полностью — второй заказ не нужен", () => {
  const p = planTransfer([it("a", 100), it("b", 50)], part({ a: 100, b: 50 }));
  assert.ok("mode" in p && p.mode === "relabel");
});
