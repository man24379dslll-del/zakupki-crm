import test from "node:test";
import assert from "node:assert/strict";
import { expenses, missing, returnState, sameName } from "../src/lib/warehouse/returns";
import { effectivePerms, isWarehouseRole, PERM_GROUPS, PERMS, ROLE_DEFAULTS } from "../src/lib/permissions";

const at = (processedOn: string | null, now: string) => returnState({ receivedOn: "2026-02-27", processedOn }, now);

test("срок возврата: 3 дня со дня получения, последний день ещё не просрочен", () => {
  assert.deepEqual(at(null, "2026-02-27"), { state: "open", last: "2026-03-02", days: 3 });
  assert.deepEqual(at(null, "2026-03-02"), { state: "open", last: "2026-03-02", days: 0 });
  assert.deepEqual(at(null, "2026-03-03"), { state: "overdue", last: "2026-03-02", days: -1 });
});

test("обработанный: вовремя или с опозданием, сегодняшний день не важен", () => {
  assert.equal(at("2026-03-02", "2026-05-01").state, "done");
  assert.equal(at("2026-03-03", "2026-03-03").state, "late");
});

test("расходы — без денег клиенту; пустые суммы не мешают", () => {
  assert.equal(expenses({ refund: "1500.00", shipping: "300.50", commission: null, backShipping: "200.00" }), 500.5);
  assert.equal(expenses({ refund: null, shipping: null, commission: null, backShipping: null }), 0);
});

test("обработать можно, только когда понятно, что сделали", () => {
  const base = { scenario: null, quality: null, refund: null, newOrder: null, note: null };
  assert.match(missing(base)!, /что сделали/);
  assert.match(missing({ ...base, scenario: "refund" })!, /качество/);
  assert.match(missing({ ...base, scenario: "refund", quality: "good" })!, /сколько денег/);
  assert.equal(missing({ ...base, scenario: "refund", quality: "good", refund: 0 }), null, "ноль — это указанная сумма");
  assert.match(missing({ ...base, scenario: "exchange", quality: "defect" })!, /нового заказа/);
  assert.match(missing({ ...base, scenario: "other", quality: "mixed" })!, /примечании/);
  assert.equal(missing({ ...base, scenario: "back", quality: "good" }), null);
});

test("одно ИП — одно написание", () => {
  assert.equal(sameName("ип пример", ["ИП Пример", "ИП Образец"]), "ИП Пример");
  assert.equal(sameName("ИП Другой", ["ИП Пример"]), undefined);
});

test("роль «Склад» без галочек не может ничего, с галочкой — только её", () => {
  assert.equal(effectivePerms(ROLE_DEFAULTS.WAREHOUSE.perms).size, 0);
  assert.deepEqual([...effectivePerms(ROLE_DEFAULTS.WAREHOUSE.perms, [PERMS.whReturns])], [PERMS.whReturns]);
  assert.ok(!ROLE_DEFAULTS.ADMIN.perms.includes(PERMS.whReturns), "возвраты — только галочкой, даже руководителю");
  assert.ok(PERM_GROUPS.some((g) => g.perms.includes(PERMS.whReturns)), "галочка есть на экране «Пользователи»");
});

test("начальник склада: весь склад без зарплаты и без закупок", () => {
  const p = effectivePerms(ROLE_DEFAULTS.WAREHOUSE_HEAD.perms);
  assert.deepEqual([...p].sort(), [PERMS.whGoods, PERMS.whPlan, PERMS.whReturns, PERMS.whStaff].sort());
  assert.ok(isWarehouseRole("WAREHOUSE_HEAD") && isWarehouseRole("WAREHOUSE"));
  assert.ok(!isWarehouseRole("ADMIN") && !isWarehouseRole("BUYER") && !isWarehouseRole("VIEWER"));
});
