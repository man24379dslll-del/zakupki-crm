import { test } from "node:test";
import assert from "node:assert/strict";
import { actionsFor, canEditRequest, deskFinder, handTable, hasBankNumber, nextStatus, nextTransfer, suggestDesk, sumMoney } from "../src/lib/fin/rules";
import { toFinOrder } from "../src/lib/fin/orders";
import { effectivePerms, FIN_PERMS, isWarehouseRole, onlyModule, PERMS, permsFor, ROLE_DEFAULTS, seesAllFin, seesFin } from "../src/lib/permissions";

const work = { work: true, manage: false };
const boss = { work: false, manage: true };
const none = { work: false, manage: false };

test("заявка на расход: черновик → согласование → к оплате → выполнена", () => {
  const r = (status: Parameters<typeof nextStatus>[0]["status"]) => ({ status, direction: "OUT" as const });
  assert.equal(nextStatus(r("DRAFT"), "send", work), "REVIEW");
  assert.equal(nextStatus(r("REVIEW"), "approve", work), null, "кто ведёт кассу, сам себе не согласует");
  assert.equal(nextStatus(r("REVIEW"), "approve", boss), "TO_PAY");
  assert.equal(nextStatus(r("TO_PAY"), "pay", work), "DONE");
  assert.equal(nextStatus(r("REVIEW"), "pay", work), null, "без согласования не оплатить");
  assert.equal(nextStatus(r("DONE"), "pay", work), null, "дважды не оплатить");
  assert.equal(nextStatus(r("DONE"), "cancel", work), null);
  assert.equal(nextStatus(r("DONE"), "cancel", boss), "CANCELLED");
  assert.deepEqual(actionsFor(r("CANCELLED"), boss), []);
  assert.deepEqual(actionsFor(r("REVIEW"), none), []);
  assert.equal(canEditRequest("RETURNED", work), true);
  assert.equal(canEditRequest("TO_PAY", boss), false, "согласованную сумму не меняют");
});

test("приход после согласования сразу в кассе", () => {
  assert.equal(nextStatus({ status: "REVIEW", direction: "IN" }, "approve", boss), "DONE");
  assert.equal(nextStatus({ status: "TO_PAY", direction: "IN" }, "pay", work), null);
});

test("перевод: подтверждает получатель, проведённый отменяет только согласующий", () => {
  const from = { from: true, to: false, manage: false };
  const to = { from: false, to: true, manage: false };
  const manage = { from: false, to: false, manage: true };
  assert.equal(nextTransfer("PATH", "receive", from), null);
  assert.equal(nextTransfer("PATH", "receive", to), "DONE");
  assert.equal(nextTransfer("PATH", "cancel", from), "CANCELLED");
  assert.equal(nextTransfer("PATH", "cancel", to), null);
  assert.equal(nextTransfer("DONE", "cancel", from), null);
  assert.equal(nextTransfer("DONE", "cancel", manage), "CANCELLED");
  assert.equal(nextTransfer("CANCELLED", "receive", manage), null);
});

test("номера карт и счетов узнаются, суммы и телефоны — нет", () => {
  assert.equal(hasBankNumber("карта 0000 0000 0000 0000"), true);
  assert.equal(hasBankNumber("счёт 00000000000000000000"), true);
  assert.equal(hasBankNumber("заказы 2218300, 2218301 на 15 400 руб."), false);
  assert.equal(hasBankNumber("+7 900 000-00-00"), false);
  assert.equal(hasBankNumber(null), false);
});

test("касса заказа: город важнее области", () => {
  const find = deskFinder([{ region: "Кемеровская область", city: "", deskId: "nk" }, { region: "Кемеровская область", city: "Белово", deskId: "bel" }]);
  assert.equal(find("Кемеровская область", "г. Белово"), "bel");
  assert.equal(find("Кемеровская  область", "Кемерово"), "nk");
  assert.equal(find("Омская область", "Омск"), null);
});

test("подсказка кассы по области", () => {
  const desks = ["Саратов", "Самара", "Москва", "Нижний Новгород", "Нижний Тагил", "Екатеринбург", "Уфа", "Тольятти", "Томск", "Пенза", "Ростов-на-Дону", "Донецк"].map((name) => ({ id: name, name }));
  for (const [region, desk] of [["Саратовская область", "Саратов"], ["Самарская область", "Самара"], ["Москва", "Москва"], ["Московская область", "Москва"], ["Нижегородская область", "Нижний Новгород"], ["Свердловская область", "Екатеринбург"], ["респ. Башкортостан", "Уфа"], ["Томская область", "Томск"], ["Пензенская область", "Пенза"], ["респ. Донецкая Народная", "Донецк"], ["Омская  область", null], ["Тульская область", null]] as const)
    assert.equal(suggestDesk(region, desks), desk, region);
});

test("сдача денег: по дням, старые невнесённые — в «Раньше»", () => {
  const [a, b] = handTable(
    [
      { deskId: "a", day: "2026-12-30", channel: "ZDR", handed: false, orders: 2, sum: 100 },
      { deskId: "a", day: "2026-12-30", channel: "LAKI", handed: false, orders: 1, sum: 50 },
      { deskId: "a", day: "2026-12-31", channel: "ZDR", handed: true, orders: 3, sum: 300 },
      { deskId: "a", day: "2026-12-01", channel: "ZDR", handed: false, orders: 1, sum: 10 },
      { deskId: "a", day: "2026-12-01", channel: "ZDR", handed: true, orders: 9, sum: 900 },
      { deskId: null, day: "2026-12-31", channel: "LAKI", handed: false, orders: 1, sum: 7 },
    ],
    ["2026-12-30", "2026-12-31"],
  );
  assert.deepEqual(a.days["2026-12-30"], { left: 150, leftOrders: 3, handed: 0, handedOrders: 0 });
  assert.equal(a.older.left, 10);
  assert.deepEqual(a.total, { left: 160, leftOrders: 4, handed: 300, handedOrders: 3 });
  assert.equal(a.channels.LAKI.left, 50);
  assert.equal(b.deskId, null);
});

test("копейки складываются точно", () => assert.equal(sumMoney(["0.10", 0.2, null, "15000.70"]), 15001));

test("из заказа СРМ берутся только номер, область, город и сумма", () => {
  const raw = { id: 1, total_price: 8450, currency: "₽", region: "Омская  область", city: "Омск", warehouse: { code: "ru400" }, receiver_name: "Вымышленный Клиент", phone_masked: "***" };
  assert.deepEqual(toFinOrder(raw), { id: 1, channel: "LAKI", region: "Омская область", city: "Омск", amount: 8450 });
  assert.equal(toFinOrder({ ...raw, warehouse: { code: "ru200" } })?.channel, "ZDR");
  assert.equal(toFinOrder({ ...raw, warehouse: { code: "ru5" } }), null, "ПП не берём");
  assert.equal(toFinOrder({ ...raw, total_price: null })?.amount, null, "нет суммы — не ноль");
  assert.equal(toFinOrder({ ...raw, currency: "₴" })?.amount, null);
});

test("роль «Фин СРМ»: только свой модуль, чужие права не действуют", () => {
  assert.deepEqual(ROLE_DEFAULTS.FIN.perms, [PERMS.finWork]);
  assert.equal(onlyModule("FIN"), "fin");
  assert.equal(onlyModule("WAREHOUSE"), "warehouse");
  assert.equal(onlyModule("BUYER"), null);
  assert.ok(!isWarehouseRole("FIN"));
  const all = Object.values(PERMS);
  assert.deepEqual(permsFor("FIN", all), FIN_PERMS, "даже если отмечено всё");
  assert.equal(permsFor("BUYER", all).length, all.length);
  const fin = { id: "1", name: "К", login: "k", role: "FIN" as const, perms: effectivePerms(ROLE_DEFAULTS.FIN.perms) };
  assert.ok(seesFin(fin) && !seesAllFin(fin), "модуль открыт, чужие кассы — нет");
});
