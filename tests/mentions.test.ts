import { test } from "node:test";
import assert from "node:assert/strict";
import { findMentions, mentionParts, mentionQuery, suggestPeople } from "../src/lib/mentions";
import { watcherNotice } from "../src/lib/task-flow";

const P = [
  { id: "1", name: "Анна" },
  { id: "2", name: "Анна Петрова" },
  { id: "3", name: "Семён Орлов" },
];

test("@: находит людей по имени, регистр и ё не важны, длинное имя важнее короткого", () => {
  assert.deepEqual(findMentions("@Анна Петрова, посмотрите", P), ["2"]);
  assert.deepEqual(findMentions("Позвать @анна и @семен орлов! @Анна", P), ["1", "3"]);
  assert.deepEqual(findMentions("Анна Петрова без собаки", P), []);
});

test("@: адрес почты и продолжение слова — не обращение", () => {
  assert.deepEqual(findMentions("почта@Анна и @Аннабель", P), []);
  assert.deepEqual(findMentions("пустая @ и @кто-то", P), []);
});

test("@: текст после разбивки собирается обратно без потерь", () => {
  const s = "Привет, @Семён Орлов: нужен счёт от @Анна.";
  const parts = mentionParts(s, P);
  assert.equal(parts.map((x) => x.text).join(""), s);
  assert.deepEqual(parts.filter((x) => x.person).map((x) => x.text), ["@Семён Орлов", "@Анна"]);
});

test("@: подсказка по имени и фамилии, после вставки закрывается", () => {
  assert.deepEqual(mentionQuery("Привет @Пет"), { at: 7, q: "Пет" });
  assert.equal(mentionQuery("a@Пет"), null);
  assert.equal(mentionQuery("@Анна, спасибо"), null);
  assert.equal(suggestPeople("", P).length, 3);
  assert.deepEqual(suggestPeople("пет", P).map((p) => p.id), ["2"]);
  assert.equal(suggestPeople("Семён Орлов ", P).length, 0);
});

test("Наблюдателю сообщают только о главных шагах", () => {
  for (const s of ["submit", "approve", "done", "return", "cancel", "reopen"] as const) assert.match(watcherNotice(s, "Задача") ?? "", /«Задача»/);
  for (const s of ["start", "wait", "resume"] as const) assert.equal(watcherNotice(s, "Задача"), null);
  assert.doesNotMatch(watcherNotice("submit", "Задача")!, /вашего/);
});
