import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { channelOf, groupOf, inGroup, lineOf, mainLine, NOT_SET } from "../src/lib/warehouse/channels";

test("канал из таблицы склада: остаются только четыре", () => {
  const want: Record<string, string[]> = {
    ПП: ["Поля", "поля", "ПП - Поля", "Поля (ЗДР)", "ПП доп", "ПП допАКТ", "ПП осн", "ПП тест", "ПП", "ПП-2"],
    ЗДР: ["ЗДР", "ЗДР (Замена Допакт)", "ФТ-ЗДР", "ФТ-ЗДР (Замена\nДопакт)", "ЗДР-Премиум"],
    ФТ: ["ФИТОТРЕЙД", "ФИТОТРЕЙД (Замена Допакт)", "ФТ", "ФТ-1"],
    Лаки: ["Лаки", " лаки "],
    "": ["ВБ", "каталог", "СНЯТО Бывший Допакт (замена)", "СНЯТО Бывший Допакт (не берем)", "Тест", "", "Полярный", "ППР"],
  };
  for (const [channel, list] of Object.entries(want)) for (const s of list) assert.equal(channelOf(s) ?? "", channel, s);
  assert.equal(channelOf(null), null);
});

test("перевод старых каналов в базе повторяет правило программы", () => {
  const sql = fs.readFileSync("drizzle/0025_wh_goods_line.sql", "utf8");
  const rules = [...sql.split("-- правило")[1].split("INSERT")[0].matchAll(/~ '([^']+)' THEN '([^']+)'/g)].map((m) => [new RegExp(m[1]), m[2]] as const);
  assert.equal(rules.length, 4);
  for (const s of ["Поля", "поля", "ПП - Поля", "Поля (ЗДР)", "ПП доп", "ПП допАКТ", "ПП осн", "ПП тест", "ЗДР", "ЗДР (Замена Допакт)", "ФТ-ЗДР", "ФТ-ЗДР (Замена Допакт)", "ФИТОТРЕЙД", "Лаки", "ВБ", "каталог", "СНЯТО Бывший Допакт (замена)", "ПП", "ФТ"]) assert.equal(rules.find(([re]) => re.test(s))?.[1] ?? null, channelOf(s), s);
});

test("линейка: одинаковое написание, лишнее отбрасывается", () => {
  assert.deepEqual(["здр-3", "ПП - 1", "ЗДР-ПРЕМИУМ", "тест", "Лаки", "ФТ-1"].map(lineOf), ["ЗДР-3", "ПП-1", "ЗДР-Премиум", "Тест", "Лаки", "ФТ-1"]);
  assert.deepEqual(["", "#N/A", "ПП", "Амокардин", null].map(lineOf), [null, null, null, null, null]);
});

test("канал берётся по линейке, разные не проходят", () => {
  assert.deepEqual(groupOf(null, "ЗДР-2"), { channel: "ЗДР", line: "ЗДР-2", wrong: null });
  assert.deepEqual(groupOf("ПП", "Тест"), { channel: "ПП", line: "Тест", wrong: null });
  assert.deepEqual(groupOf("ФТ", null), { channel: "ФТ", line: null, wrong: null });
  assert.equal(groupOf("Лаки", null).line, "Лаки", "у Лаков линейка одна");
  assert.equal(groupOf("ПП", "ЗДР-2").wrong, "ЗДР");
});

test("линейка товара — самая частая среди его наборов", () => {
  assert.equal(mainLine([{ line: "ЗДР-Премиум", n: 2 }, { line: "ЗДР-1", n: 7 }]), "ЗДР-1");
  assert.equal(mainLine([]), null);
});

test("фильтр по каналу и линейке", () => {
  const g = { channel: "ЗДР", line: null };
  assert.ok(inGroup(g, { channel: "", line: "" }) && inGroup(g, { channel: "ЗДР", line: NOT_SET }));
  assert.ok(!inGroup(g, { channel: "ПП", line: "" }) && !inGroup(g, { channel: NOT_SET, line: "" }) && !inGroup(g, { channel: "", line: "ЗДР-1" }));
});
