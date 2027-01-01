import { test } from "node:test";
import assert from "node:assert/strict";
import { CHANGELOG, releasesFor, type Release } from "../src/lib/changelog";
import { effectivePerms, PERMS, ROLE_DEFAULTS, type Role } from "../src/lib/permissions";

const user = (role: Role, ...extra: string[]) => ({ role, perms: effectivePerms(ROLE_DEFAULTS[role].perms, extra) });
const list: Release[] = [
  { version: "w", date: "2026-12-28", module: "warehouse", title: "w", items: ["общее", { text: "зарплата", need: [PERMS.whPay] }] },
  { version: "wp", date: "2026-12-28", module: "warehouse", title: "wp", items: [{ text: "только зарплата", need: [PERMS.whPay] }] },
  { version: "s", date: "2026-12-28", module: "stock", title: "s", items: ["остатки"] },
  { version: "u", date: "2026-12-28", module: "users", title: "u", items: ["пользователи"] },
  { version: "set", date: "2026-12-28", module: "settings", title: "set", items: ["настройки"] },
  { version: "f", date: "2026-12-28", module: "fin", title: "f", items: ["кассы"] },
  { version: "p", date: "2026-12-28", title: "p", items: ["закупки"] },
];
const seen = (u: ReturnType<typeof user>) => releasesFor(u, list).map((r) => r.version).join(" ");

test("обновления: каждый видит только свои модули и права", () => {
  assert.equal(seen(user("BUYER")), "p");
  assert.equal(seen(user("BUYER", PERMS.stockView)), "s p");
  assert.equal(seen(user("ADMIN")), "u set p", "модули по галочке не выданы");
  assert.equal(seen(user("ADMIN", PERMS.stockEdit, PERMS.whPay)), "w wp s u set p");
  assert.equal(seen(user("WAREHOUSE")), "", "без галочек склада показывать нечего");
  assert.equal(seen(user("WAREHOUSE", PERMS.whReturns, PERMS.stockView)), "w", "роли склада — только «Склады»");
  assert.equal(seen(user("FIN", PERMS.stockView, PERMS.whReturns)), "f", "роль «Фин СРМ» — только свой модуль");
  assert.equal(seen(user("BUYER", PERMS.finAll)), "f p");
  assert.deepEqual(releasesFor(user("WAREHOUSE_HEAD"), list), [{ version: "w", date: "2026-12-28", title: "w", module: "warehouse", items: ["общее"] }]);
});

test("обновления: номера версий не повторяются, новые сверху", () => {
  assert.equal(new Set(CHANGELOG.map((r) => r.version)).size, CHANGELOG.length);
  assert.ok(CHANGELOG.every((r, i) => !i || CHANGELOG[i - 1].date >= r.date));
});
