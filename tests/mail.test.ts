import { test } from "node:test";
import assert from "node:assert/strict";
import { commentsMail, digestMail, isEmail, mskDate, mskHour, noticeMail, refusal, retryIn } from "../src/lib/mail-text";
import { isWorkday, nextWorkday } from "../src/lib/workdays";
import { safePath } from "../src/lib/safe-path";

const B = "https://crm.test";

test("рабочие дни: выходные, праздники и переносы", () => {
  for (const [d, on] of [["2026-12-30", true], ["2026-12-31", false], ["2027-01-08", false], ["2027-01-11", true], ["2027-02-20", true], ["2027-02-22", false], ["2027-05-03", false], ["2027-11-05", false], ["2027-11-08", true]] as const) assert.equal(isWorkday(d), on, d);
  assert.equal(nextWorkday("2026-12-30"), "2027-01-11");
  assert.equal(nextWorkday("2026-12-25"), "2026-12-28");
  let n = 0;
  for (let d = new Date("2027-01-01T00:00:00Z"); d.getUTCFullYear() === 2027; d = new Date(d.getTime() + 864e5)) if (isWorkday(d.toISOString().slice(0, 10))) n++;
  assert.equal(n, 247); // как в производственном календаре на 2027 год
});

test("письмо: одно событие — тема из заголовка, несколько — счёт; текст людей не становится разметкой", () => {
  const one = noticeMail(B, [{ title: "Новая задача: <b>Счёт</b>\nBcc: x@x.ru", body: "От <script>alert(1)</script>", link: "/tasks/1" }]);
  assert.equal(one.subject, "Новая задача: <b>Счёт</b> Bcc: x@x.ru");
  assert.ok(!one.html.includes("<script>") && !one.html.includes("<b>Счёт"));
  assert.ok(one.html.includes("Открыть в программе") && one.html.includes(`${B}/go?to=%2Ftasks%2F1`));
  assert.ok(one.text.includes(`${B}/go?to=%2Ftasks%2F1`));
  assert.equal(noticeMail(B, [{ title: "А" }, { title: "Б" }]).subject, "2 уведомления: А");
  assert.equal(commentsMail(B, [{ title: "А" }, { title: "Б" }, { title: "В" }, { title: "Г" }, { title: "Д" }]).subject, "5 комментариев к вашим задачам");
  assert.ok(noticeMail(B, [{ title: "я".repeat(400) }]).subject.length <= 150);
});

test("сводка: просрочено, сегодня, выходные; нет задач — нет письма", () => {
  const now = new Date("2026-12-25T06:00:00Z"); // пятница, 9:00 по Москве
  assert.equal(mskHour(now), 9);
  assert.equal(mskDate(new Date("2026-12-25T21:30:00Z")), "2026-12-26");
  const m = digestMail(B, [{ id: "3", title: "В субботу", due: new Date("2026-12-26T15:00:00Z") }, { id: "2", title: "Сегодня", due: new Date("2026-12-25T15:00:00Z"), orderNumber: 7 }, { id: "1", title: "Вчера", due: new Date("2026-12-24T15:00:00Z") }], now)!;
  assert.equal(m.subject, "Ваши задачи: на сегодня 1, просрочено 1, на выходные 1");
  assert.ok(m.text.includes("Срок: 25.12, 18:00 · заказ З-00007"));
  assert.ok(m.text.indexOf("Просрочено") < m.text.indexOf("Срок сегодня") && m.text.indexOf("Срок сегодня") < m.text.indexOf("Срок в выходные"));
  assert.equal(digestMail(B, [], now), null);
});

test("адреса, повторы и отказы", () => {
  for (const [a, ok] of [["a@b.ru", true], ["a@b", false], ["a b@c.ru", false], ["a@b.ru, c@d.ru", false], ["", false], [null, false]] as const) assert.equal(isEmail(a), ok, String(a));
  assert.deepEqual([1, 2, 7, 8].map(retryIn), [1, 5, 720, null]);
  assert.equal(refusal("invalid").permanent, true);
  assert.equal(refusal("temporary_unavailable").permanent, false);
});

test("ссылка из письма ведёт только внутрь программы", () => {
  assert.equal(safePath("/tasks/1?x=2"), "/tasks/1?x=2");
  for (const bad of ["//evil.ru", "https://evil.ru", "/\\evil.ru", "javascript:alert(1)", "/a\nb", undefined]) assert.equal(safePath(bad), "/", String(bad));
});
