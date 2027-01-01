import { test } from "node:test";
import assert from "node:assert/strict";
import { moduleOf, withModule } from "../src/lib/modules";

test("модуль: общие страницы остаются в том модуле, из которого открыты", () => {
  assert.equal(moduleOf("/warehouse/goods"), "warehouse");
  assert.equal(moduleOf("/stock"), "stock");
  assert.equal(moduleOf("/fin/requests"), "fin");
  assert.equal(moduleOf("/orders"), "purchases");
  assert.equal(moduleOf("/orders", "stock"), "purchases", "у своих страниц модуль из адреса не берётся");
  assert.equal(moduleOf("/notifications", "warehouse"), "warehouse");
  assert.equal(moduleOf("/notifications"), "purchases");
  assert.equal(moduleOf("/notifications", "чужое"), "purchases");
  assert.equal(withModule("/notifications", "warehouse"), "/notifications?module=warehouse");
  assert.equal(withModule("/notifications", "purchases"), "/notifications");
  assert.equal(withModule("/whats-new#v-5", "stock"), "/whats-new?module=stock#v-5");
  assert.equal(withModule("/tasks/1", "stock"), "/tasks/1", "уведомление о задаче открывает задачу в её модуле");
});
