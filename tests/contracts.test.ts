import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPlan, contractNotices, contractTerm, effectiveStages, isPaid, monthRows, monthWeeks, planState, termState, type ContractDoc, type Stage } from "../src/lib/contracts";

/** Пример по образцу настоящего договора и допсоглашения: те же сроки, проценты и объёмы, названия вымышлены */
const stage = (price: number | null, adv: number, due: string | null, months: Record<string, (number | null)[]>, productId = "p1"): Stage => ({
  productId, product: productId === "p1" ? "Прибор" : "Кабель", unit: "шт", price, advancePercent: adv, advanceDue: due, restDays: 0,
  weeks: Object.entries(months).flatMap(([m, qs]) => qs.flatMap((q, i) => (q === null ? [] : [{ month: `${m}-01`, week: i + 1, start: monthWeeks(m)[i], qty: q }]))),
});
const main: ContractDoc = {
  id: "main", parentId: null, number: "35", date: "2026-06-02", validUntil: "2027-12-31", keepsTerm: false, createdAt: "2026-12-24",
  stages: [
    stage(5300, 0, null, { "2026-06": [84, 72, 72, 72], "2026-07": [84, 72, 72, 72], "2026-08": [84, 72, 72, 72], "2026-09": [84, 72, 72, 72] }),
    stage(5300, 10, "2026-10-05", { "2026-10": [120, 120, 120, 90], "2026-11": [120, 120, 120, 90], "2026-12": [120, 120, 120, 90] }),
  ],
};
const ds: ContractDoc = {
  id: "ds1", parentId: "main", number: "1", date: "2026-11-06", validUntil: "2028-06-30", keepsTerm: false, createdAt: "2026-12-24",
  stages: [
    stage(5300, 20, "2026-11-19", { "2027-01": [null, null, 100, 150, 150], "2027-02": [250, 250, 250, 250], "2027-03": [250, 250, 250, 250] }),
    stage(5800, 10, "2027-04-01", { "2027-04": [null, 100, 100, 100, 100], "2027-05": [null, 100, 100, 100, 100], "2027-06": [100, 100, 100, 100] }),
  ],
};
const facts = (ordered = 0, delivered = 0, paid = 0) => ({ items: [{ productId: "p1", due: null, ordered, delivered }], paid });
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

test("недели месяца: первая — с 1-м числом", () => {
  assert.deepEqual(monthWeeks("2027-01"), ["2026-12-28", "2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25"]);
  assert.deepEqual(monthWeeks("2027-02-01"), ["2027-02-01", "2027-02-08", "2027-02-15", "2027-02-22"]);
  assert.equal(monthWeeks("2027-04")[1], "2027-04-05");
  assert.equal(monthWeeks("2027-05").length, 6);
});

test("суммы и авансы сходятся с договором до рубля", () => {
  const p = buildPlan([main, ds], facts());
  assert.equal(sum(p.lines.map((l) => l.qty)), 2550 + 3600);
  assert.equal(sum(p.payments.map((x) => x.amount)), 13_515_000 + 12_720_000 + 6_960_000);
  const adv = p.payments.filter((x) => x.kind === "advance").map((x) => [x.due, x.amount]);
  assert.deepEqual(adv, [["2026-10-05", 715_500], ["2026-11-19", 2_544_000], ["2027-04-01", 696_000]]);
  const w = (from: string) => p.payments.find((x) => x.kind === "week" && x.from === from)!;
  assert.deepEqual([w("2027-01-11").due, w("2027-01-11").amount], ["2027-01-11", 100 * 5300 * 0.8]);
  // 22 и 23 февраля — выходные: первый рабочий день недели — среда
  assert.equal(w("2027-02-22").due, "2027-02-24");
});

test("срок берётся из последнего документа, который его меняет", () => {
  assert.equal(contractTerm([ds, main]), "2028-06-30");
  assert.equal(contractTerm([main, { ...ds, keepsTerm: true, validUntil: null }]), "2027-12-31");
  assert.equal(contractTerm([main, { ...ds, validUntil: null }]), null);
  assert.equal(termState("2027-01-20", "2026-12-24"), "expiring");
  assert.equal(termState(null, "2026-12-24"), "ok");
  assert.equal(termState(undefined, "2026-12-24"), "none");
});

test("допсоглашение перекрывает месяц целиком, ноль отменяет объём", () => {
  const ds2: ContractDoc = { ...ds, id: "ds2", number: "2", date: "2027-01-15", stages: [stage(5500, 0, null, { "2027-02": [500], "2027-03": [0] })] };
  const s = effectiveStages([main, ds2, ds]);
  const months = monthRows(buildPlan([main, ds2, ds], facts()).lines);
  assert.equal(months.find((m) => m.month === "2027-02-01")!.qty, 500);
  assert.equal(months.find((m) => m.month === "2027-03-01"), undefined);
  assert.equal(months.find((m) => m.month === "2027-01-01")!.qty, 400);
  assert.equal(s.find((x) => x.docId === "ds2")!.price, 5500);
});

test("факт закрывает график с самых ранних недель", () => {
  const p = buildPlan([main], facts(400, 84, 84 * 5300 + 1000));
  assert.deepEqual(p.lines.slice(0, 6).map((l) => l.ordered), [84, 72, 72, 72, 84, 16]);
  assert.deepEqual(p.lines.slice(0, 2).map((l) => l.delivered), [84, 0]);
  assert.equal(isPaid(p.payments[0]), true);
  assert.equal(p.payments[1].paid, 1000);
  const over = buildPlan([main], facts(2600, 0, 0));
  assert.equal(over.extra[0].ordered, 50);
});

test("заказ из графика закрывает свою неделю, остальное — самые ранние", () => {
  const item = (due: string | null, ordered: number, delivered = 0) => ({ productId: "p1", due, ordered, delivered });
  const p = buildPlan([main, ds], { items: [item("2027-01-11", 100, 60), item("2027-01-18", 170), item(null, 80, 80)], paid: 0 });
  const jan = p.lines.filter((l) => l.month === "2027-01-01").map((l) => [l.ordered, l.delivered]);
  assert.deepEqual(jan, [[100, 60], [150, 0], [0, 0]]);
  // лишние 20 и заказ без срока ушли в июнь
  assert.deepEqual(p.lines.slice(0, 2).map((l) => l.ordered), [84, 16]);
  assert.equal(p.lines[0].delivered, 80);
});

test("цена не указана: объём есть, платежей нет", () => {
  const p = buildPlan([{ ...main, stages: [stage(null, 0, null, { "2027-01": [10] })] }], facts());
  assert.equal(p.lines.length, 1);
  assert.equal(p.payments.length, 0);
  assert.equal(p.noPrice, true);
});

test("копейки не теряются", () => {
  const p = buildPlan([{ ...main, stages: [stage(33.33, 33.33, "2027-01-01", { "2027-01": [1, 1, 1] })] }], facts());
  assert.equal(Math.round(sum(p.payments.map((x) => x.amount)) * 100), 9999);
});

test("состояние: просрочка, ближайший платёж, невыбранный месяц", () => {
  const p = buildPlan([main, ds], facts(2550, 2550, 13_515_000));
  const s = planState(p, "2026-12-24");
  assert.equal(s.lateSum, 2_544_000);
  assert.equal(s.next!.due, "2027-01-11");
  assert.equal(s.missed.length, 0);
  assert.equal(planState(buildPlan([main], facts(2500, 0, 0)), "2027-01-02").missed.at(-1)!.month, "2026-12-01");
});

test("напоминания: вовремя, один ключ — одно событие, старое не вспоминаем", () => {
  const c = { title: "Договор № 35 от 02.06.2026", supplier: "Завод", until: "2028-06-30", since: "2026-12-24", dates: [{ date: "2027-03-30", text: "согласовать график на второе полугодие" }] };
  const all = buildPlan([main, ds], facts(2550, 2550, 13_515_000));
  const keys = (day: string, p = all, x: Parameters<typeof contractNotices>[0] = c) => contractNotices(x, p, day).map((n) => n.key.split(":").slice(0, 3).join(":"));
  // аванс со сроком 19.11 был до внесения договора — не напоминаем
  assert.deepEqual(keys("2026-12-24"), []);
  assert.deepEqual(keys("2027-01-08"), ["pay:2027-01-11"]);
  assert.deepEqual(keys("2027-01-12"), ["late:2027-01-11"]);
  assert.ok(keys("2027-01-25").includes("vol:2027-01-01:p1"));
  assert.ok(keys("2027-02-02").includes("short:2027-01-01:p1"));
  assert.ok(keys("2027-03-23").includes("date:2027-03-30:week"));
  assert.ok(keys("2027-03-30").includes("date:2027-03-30:day"));
  const paid = buildPlan([main, ds], facts(6150, 0, 99_000_000));
  assert.deepEqual(keys("2027-01-25", paid), []);
  assert.deepEqual(keys("2028-06-10", paid), ["end:2028-06-30"]);
  assert.deepEqual(keys("2027-01-25", buildPlan([], facts()), { ...c, until: null }), []);
});
