import { test } from "node:test";
import assert from "node:assert/strict";
import { isNewYear, newYearGreeting } from "../src/lib/season";

test("новогоднее оформление: с 16.12.2026 по 01.01.2027 включительно", () => {
  for (const [d, on] of [["2026-12-15", false], ["2026-12-16", true], ["2026-12-31", true], ["2027-01-01", true], ["2027-01-02", false], ["2027-12-20", false]] as const) assert.equal(isNewYear(d), on, d);
});

test("отсчёт до Нового года", () => {
  assert.equal(newYearGreeting("2026-12-16").title, "До Нового года 16 дней");
  assert.equal(newYearGreeting("2026-12-30").title, "До Нового года 2 дня");
  assert.equal(newYearGreeting("2026-12-31").title, "С наступающим Новым годом!");
  assert.equal(newYearGreeting("2027-01-01").title, "С Новым 2027 годом!");
});

test("Открытка есть в каждом модуле, отсчёт общий, пожелание своё", () => {
  const all = (["purchases", "stock", "warehouse", "fin", "users", "settings"] as const).map((m) => newYearGreeting("2026-12-23", m));
  assert.deepEqual(new Set(all.map((g) => g.title)), new Set(["До Нового года 9 дней"]));
  assert.equal(new Set(all.map((g) => g.text)).size, 6);
  assert.equal(newYearGreeting("2026-12-31", "stock").text, "Пусть в новом году товара хватает на каждом складе.");
  assert.equal(newYearGreeting("2027-01-01", "warehouse").text, "Пусть пересчёт сходится с первого раза.");
});
