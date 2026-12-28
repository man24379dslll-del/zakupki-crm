import assert from "node:assert/strict";
import { test } from "node:test";
import { crmLate, morning, NO_BELL, type Morning } from "../src/lib/warehouse/notices";

const M: Morning = { day: "2026-12-28", returns: [], goods: [], unknown: [] };
const ret = (n: number, days: number) => ({ id: `r${n}`, no: `В-${n}`, owner: "ИП Пример", receivedOn: "2026-12-25", days });

test("возврат: в последний день и когда просрочен, каждый раз один раз", () => {
  const a = morning(NO_BELL, { ...M, returns: [ret(1, 0), ret(2, 2)] });
  assert.deepEqual(a.notices.map((n) => [n.to, n.title, n.link]), [["returns", "Сегодня последний день обработать возврат В-1", "/warehouse/returns/r1"]]);
  assert.equal(morning(a.state, { ...M, returns: [ret(1, 0), ret(2, 2)] }).notices.length, 0, "второй раз не пишем");
  const b = morning(a.state, { ...M, returns: [ret(1, -1), ret(3, -5)] });
  assert.deepEqual(b.notices.map((n) => [n.title, n.link]), [["Просрочены возвраты: 2", "/warehouse/returns?show=overdue"]]);
  assert.deepEqual(morning(b.state, M).state.returns, {}, "обработанные не копим");
});

test("товар заканчивается: снова пишем, только если его пополняли", () => {
  const g = (good: number) => ({ ...M, goods: [{ id: "g", name: "Пример", good, low: 100 }] });
  const a = morning(NO_BELL, g(99));
  assert.deepEqual(a.notices.map((n) => [n.to, n.title, n.body]), [["goods", "Заканчивается товар: Пример", "Пример: осталось 99, держать от 100"]]);
  const b = morning(a.state, g(105));
  assert.equal(morning(b.state, g(98)).notices.length, 0, "остаток колеблется у предела");
  const c = morning(b.state, g(300));
  assert.equal(morning(c.state, g(50)).notices.length, 1);
  assert.equal(morning(NO_BELL, g(100)).notices.length, 0, "ровно на пределе — ещё в норме");
});

test("несвязанный товар: только новый, длинный список обрезается", () => {
  const u = (n: number) => ({ ...M, unknown: Array.from({ length: n }, (_, i) => ({ key: `k${i}`, name: `Товар ${i}` })) });
  const a = morning(NO_BELL, u(12));
  assert.equal(a.notices[0].title, "Товар из СРМ не связан со складом: 12");
  assert.equal(a.notices[0].body.split("\n").pop(), "и ещё 2");
  const b = morning(a.state, u(13));
  assert.deepEqual(b.notices.map((n) => n.body), ["Товар 12"]);
});

test("СРМ не обновляется: один раз за поломку", () => {
  const at = "2026-12-28T10:00:00Z";
  const on = (h: number) => new Date(Date.parse(at) + h * 3_600_000);
  const say = () => "28.12.2026, 13:00";
  assert.equal(crmLate(NO_BELL, at, on(2), say).notices.length, 0);
  assert.equal(crmLate(NO_BELL, null, on(9), say).notices.length, 0, "не подключено");
  const a = crmLate(NO_BELL, at, on(4), say);
  assert.equal(a.notices.length, 1);
  assert.equal(crmLate(a.state, at, on(5), say).notices.length, 0);
  assert.equal(crmLate(a.state, on(5).toISOString(), on(5), say).state.crm, false, "заработало");
});
