import { test } from "node:test";
import assert from "node:assert/strict";
import { calcPay, type PayInput, type Tariffs } from "../src/lib/warehouse/pay";
import { affectedClosed, daysOf, effective, fmtTime, isDate, isMonth, nextCode, parseCount, parseTime, shiftMonth, worksIn } from "../src/lib/warehouse/month";

// условные ставки и сотрудники
const T: Tariffs = { hour: 100, overtime: 150, normHours: 100, retail: 2, wholesale: 0.5, ft: null, catalog: 1, bonus: 1000, piecesPerComplaint: 1200, minShifts: 15 };
const I = (p: Partial<PayInput> = {}, o: Partial<PayInput["output"]> = {}): PayInput => ({ minutes: 0, shifts: 20, complaints: 0, advance: 0, ...p, output: { retail: 0, wholesale: 0, ft: 0, catalog: 0, ...o } });

test("зарплата: часы, переработка, выработка, премия, аванс", () => {
  const r = calcPay(I({ minutes: 110 * 60 + 30, advance: 500, complaints: 1 }, { retail: 1300, wholesale: 101, catalog: 3 }), T);
  assert.equal(r.hoursPay, 10000);
  assert.equal(r.overtimeMinutes, 630);
  assert.equal(r.overtimePay, 1575);
  assert.equal(r.outputPay, 2653.5);
  assert.equal(r.bonus, 1000);
  assert.equal(r.accrued, 15228.5);
  assert.equal(r.toPay, 14728.5);
});

test("часы ровно по норме — без переработки; копейки округляются", () => {
  assert.equal(calcPay(I({ minutes: 6000 }), T).overtimePay, 0);
  assert.equal(calcPay(I({ minutes: 500, shifts: 1 }), T).toPay, 833.33); // 8:20
});

test("премия: жалоб не больше, чем розница ÷ 1200 вниз, и не меньше 15 смен", () => {
  assert.equal(calcPay(I({ complaints: 1 }, { retail: 1199 }), T).bonus, 0);
  assert.equal(calcPay(I({ complaints: 1 }, { retail: 1200 }), T).bonus, 1000);
  assert.equal(calcPay(I({ complaints: 2 }, { retail: 2399 }), T).bonus, 0);
  assert.equal(calcPay(I({ complaints: 2 }, { retail: 2400 }), T).bonus, 1000);
  assert.match(calcPay(I({ shifts: 14 }), T).noBonus ?? "", /смен 14/);
  assert.equal(calcPay(I({ shifts: 15 }, { wholesale: 100 }), T).bonus, 1000, "сборщик опта без розницы и жалоб премию получает");
});

test("тариф не задан: сумма не выдумывается, видно, чего не хватает", () => {
  const r = calcPay(I({ shifts: 0 }, { ft: 10, retail: 1 }), T);
  assert.deepEqual(r.missing, ["ft"]);
  assert.equal(r.outputPay, 2);
  assert.deepEqual(calcPay(I(), T).missing, []);
});

test("аванс больше начисленного — к выплате минус, не ноль", () => assert.equal(calcPay(I({ shifts: 1, minutes: 60, advance: 300 }), T).toPay, -200));

test("ввод часов", () => {
  for (const [s, m] of [["8:30", 510], ["8,5", 510], ["8.5", 510], ["8", 480], ["", 0], ["0:45", 45], ["24", 1440]] as const) assert.equal(parseTime(s), m, s);
  for (const s of ["8:60", "25", "24:01", "абв", "-1", "830", "8:3"]) assert.equal(parseTime(s), null, s);
  assert.equal(fmtTime(500), "8:20");
  assert.equal(fmtTime(0), "");
});

test("ввод количества", () => {
  assert.equal(parseCount("1 200"), 1200);
  assert.equal(parseCount(""), 0);
  for (const s of ["1,5", "-3", "1e3", "12345678"]) assert.equal(parseCount(s), null, s);
});

test("месяцы и даты", () => {
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2027-01", -1), "2026-12");
  assert.equal(daysOf("2028-02").length, 29);
  assert.ok(isMonth("2026-12") && !isMonth("2026-13") && !isMonth(""));
  assert.ok(isDate("2026-12-31") && !isDate("2026-02-30"));
});

test("график по клику", () => assert.deepEqual(["", "Р", "В", "О", "Б"].map(nextCode), ["Р", "В", "О", "Б", ""]));

test("тарифы действуют с месяца; закрытые месяцы изменить нельзя", () => {
  const rows = [{ month: "2027-03", v: 2 }, { month: "2027-01", v: 1 }];
  assert.equal(effective(rows, "2027-02")?.v, 1);
  assert.equal(effective(rows, "2027-05")?.v, 2);
  assert.equal(effective(rows, "2026-12"), null);
  assert.deepEqual(affectedClosed("2027-01", ["2027-01", "2027-03"], ["2027-02", "2027-03"]), ["2027-02"]);
  assert.deepEqual(affectedClosed("2027-04", ["2027-01"], ["2027-02", "2027-03"]), []);
});

test("уволенный виден в месяце увольнения, но не позже", () => {
  const e = { hiredOn: "2026-12-10", firedOn: "2027-01-15" };
  assert.ok(worksIn(e, "2027-01-01", "2027-01-31") && worksIn(e, "2026-12-01", "2026-12-31"));
  assert.ok(!worksIn(e, "2027-02-01", "2027-02-28") && !worksIn(e, "2026-11-01", "2026-11-30"));
});
