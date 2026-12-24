import assert from "node:assert/strict";
import { test } from "node:test";
import JSZip from "jszip";
import { checkTerms, DEFAULT_RULES, docState, termsKey } from "../src/lib/contract-approval";
import { checkText, maskParties, numbersIn, numeralMismatches, wordsToNumber } from "../src/lib/contract-text";
import { monthWeeks, type ContractDoc, type Stage } from "../src/lib/contracts";
import { docxText } from "../src/lib/docx";

/** Все названия, реквизиты и люди вымышлены */
const stage = (price: number | null, adv: number, due: string | null, month: string, q = [100, 150]): Stage => ({
  productId: "p1", product: "Прибор", unit: "шт", price, advancePercent: adv, advanceDue: due, restDays: 0,
  weeks: q.map((qty, i) => ({ month: `${month}-01`, week: i + 2, start: monthWeeks(month)[i + 1], qty })),
});
const doc = (o: Partial<ContractDoc> = {}): ContractDoc => ({ id: "d", parentId: null, number: "7", date: "2026-12-01", validUntil: "2027-12-31", keepsTerm: false, createdAt: "2026-12-01", stages: [stage(5300, 10, "2027-01-15", "2027-02")], ...o });
const opts = { hasLegal: true, signed: [], avg: new Map<string, number>(), rules: DEFAULT_RULES, today: "2026-12-24" };
const keys = (d: ContractDoc, o = {}) => checkTerms(d, { ...opts, ...o }).map((f) => `${f.level} ${f.key}`);

test("правила: хороший договор без замечаний, нарушения — серьёзные", () => {
  assert.deepEqual(keys(doc()), []);
  assert.deepEqual(keys(doc({ stages: [stage(5300, 30, "2027-01-15", "2027-02")] })), ["bad advance:0"]);
  assert.deepEqual(keys(doc({ stages: [stage(5300, 30, "2027-01-15", "2027-02")] }), { rules: { ...DEFAULT_RULES, maxAdvance: null } }), []);
  assert.deepEqual(keys(doc({ stages: [stage(5300, 20, "2026-11-19", "2027-02")] })), ["bad advanceLate:0"]);
  assert.deepEqual(keys(doc({ stages: [stage(null, 0, null, "2027-02")] })), ["bad price:0"]);
  assert.deepEqual(keys(doc({ validUntil: "2027-02-05" })), ["bad after:0"]);
  assert.deepEqual(keys(doc({ stages: [], number: null }), { hasLegal: false }), ["warn requisites", "warn legal", "bad empty"]);
  assert.deepEqual(keys(doc(), { rules: { ...DEFAULT_RULES, minRestDays: 14 } }), ["bad rest:0"]);
});

test("рост цены: внутри документа, к прежнему договору, к средней закупочной", () => {
  const two = doc({ stages: [stage(5800, 0, null, "2027-04"), stage(5300, 0, null, "2027-02")] });
  const [f] = checkTerms(two, opts);
  assert.equal(f.title, "Цена выросла на 9,4%");
  const signed = [doc({ id: "main" })];
  const ds = doc({ id: "ds", parentId: "main", keepsTerm: true, validUntil: null, stages: [stage(5600, 0, null, "2027-03")] });
  assert.deepEqual(keys(ds, { signed }), ["bad growth:0"]);
  assert.deepEqual(keys({ ...ds, stages: [stage(5565, 0, null, "2027-03")] }, { signed }), []); // ровно 5%
  // тот же месяц и месяц раньше графика договора
  for (const m of ["2027-02", "2027-01"]) assert.deepEqual(keys({ ...ds, stages: [stage(5600, 0, null, m)] }, { signed }), ["bad growth:0"]);
  assert.deepEqual(keys(doc(), { avg: new Map([["p1", 4000]]) }), ["bad growth:0"]);
  // прежняя цена в договоре важнее средней
  assert.deepEqual(keys({ ...ds, stages: [stage(5300, 0, null, "2027-03")] }, { signed, avg: new Map([["p1", 4000]]) }), []);
});

test("согласие действует только для отправленных условий и файлов", () => {
  const d = { isDraft: true, termsHash: "a", fileIds: ["1", "2"] };
  const ap = { status: "APPROVED", termsHash: "a", files: [{ id: "2" }, { id: "1" }] };
  assert.equal(docState(d, null), "draft");
  assert.equal(docState(d, ap), "approved");
  assert.equal(docState(d, { ...ap, status: "PENDING" }), "pending");
  assert.equal(docState({ ...d, termsHash: "b" }, ap), "changed");
  assert.equal(docState({ ...d, fileIds: ["1", "3"] }, ap), "changed");
  assert.equal(docState({ ...d, fileIds: ["1", "2", "3"] }, ap), "changed");
  assert.equal(docState({ ...d, fileIds: ["1"] }, { ...ap, status: "PENDING" }), "changed");
  assert.equal(docState(d, { ...ap, status: "RETURNED" }), "returned");
  assert.equal(docState({ ...d, isDraft: false }, null), "signed");
  const t = (x: Partial<ContractDoc>) => termsKey({ ...doc(x), note: null, dates: [] }, "s", "l");
  assert.equal(t({}), t({}));
  assert.notEqual(t({}), t({ stages: [stage(5301, 10, "2027-01-15", "2027-02")] }));
  assert.notEqual(t({}), t({ validUntil: "2028-01-01" }));
});

test("число прописью", () => {
  assert.equal(wordsToNumber("Тринадцать миллионов пятьсот пятнадцать тысяч рублей 00 копеек"), 13_515_000);
  assert.equal(wordsToNumber("пять тысяч триста"), 5300);
  assert.equal(wordsToNumber("тридцати трёх"), 33);
  assert.equal(wordsToNumber("далее — Товар"), null);
  assert.equal(wordsToNumber("ноль целых одна десятая"), null);
});

test("цифры и пропись: находим расхождение, верное и скобки с текстом не трогаем", () => {
  const t = "Остаток 90% (восемьдесят) процентов.\nЦена 5 300,00 (Пять тысяч триста) рублей 00 копеек. Срок 10 (десять) дней, 3 (трёх) штук. Товар 2027 (далее — Товар). В 2027 100 (сто) шт. Пеня 0,1 (ноль целых одна десятая) %.";
  const m = numeralMismatches(t);
  assert.deepEqual(m.map((x) => [x.digits, x.words]), [["90", "восемьдесят"]]);
});

test("сверка условий с текстом", () => {
  const t = "Договор № 7 от «01» декабря 2026 г.\nЦена 5 300 руб., аванс 10% до 15.01.2027.\n100\n150\nДействует до 31 декабря 2027 года";
  assert.ok(numbersIn(t).has(5300));
  assert.deepEqual(checkText(doc(), t), []);
  const [f] = checkText(doc({ validUntil: "2028-12-31", stages: [stage(5400, 10, "2027-01-15", "2027-02", [100, 160])] }), t);
  assert.equal(f.key, "missing");
  for (const s of ["31.12.2028", "5 400", "160"]) assert.ok(f.detail.replace(/\s/g, " ").includes(s), s);
});

test("скрытие сторон: названий, реквизитов и людей не остаётся, условия на месте", () => {
  const t = `Договор поставки № ВК-12/3 от 01.12.2026
Общество с ограниченной ответственностью «Ромашка Плюс», в лице директора Иванова Петра Сергеевича, и ИП Ветров Олег Ильич, действующий на основании ОГРНИП 312345678901234, заключили договор.
ООО "РОМАШКА ПЛЮС" поставляет товар по 5 300 рублей, аванс 20% до 19.11.2026, 1 500 штук.
ИНН 7701234567 КПП 770101001 р/с 40702810000000012345 в АО «Вымышленный банк», БИК 044525000
Адрес: 101000, г. Москва, ул. Садовая, д. 5, оф. 12
125009, г. Тверь, ул. Лесная, д. 1
Склад на ул. Полевая, д. 7. Тел. +7 (900) 123-45-67, 8 900 765 43 21, info@example.com
Паспорт 45 10 № 123456
Директор ________ Иванов П.С.
Предприниматель О. И. Ветров`;
  const m = maskParties(t, [{ name: "ООО «Ромашка Плюс»", as: "Поставщик" }, { name: "Ветров", as: "Покупатель" }]);
  for (const s of ["омашк", "ОМАШК", "Иванов", "Ветров", "Сергеев", "Ильич", "77012", "770101", "40702", "04452", "Вымышл", "Садов", "Лесная", "Полев", "Тверь", "123-45", "765", "example", "123456", "3123", "ВК-12"]) assert.ok(!m.includes(s), `осталось «${s}»:\n${m}`);
  for (const s of ["5 300 рублей", "аванс 20% до 19.11.2026", "1 500 штук", "[Поставщик]", "[Покупатель]"]) assert.ok(m.includes(s), `пропало «${s}»:\n${m}`);
});

test("Word: текст, ячейки отдельно, непринятые правки видны", async () => {
  const make = async (body: string) => { const z = new JSZip(); z.file("word/document.xml", `<w:document><w:body>${body}</w:body></w:document>`); return z.generateAsync({ type: "nodebuffer" }); };
  const cell = (s: string) => `<w:tc><w:p><w:r><w:t xml:space="preserve">${s}</w:t></w:r></w:p></w:tc>`;
  const a = await docxText(await make(`<w:p><w:r><w:t>Цена 5</w:t></w:r><w:r><w:t xml:space="preserve"> 300 &amp; НДС</w:t></w:r></w:p>${cell("100")}${cell("150")}`));
  assert.deepEqual(a, { text: "Цена 5 300 & НДС\n100\n150", revisions: false });
  const b = await docxText(await make(`<w:p><w:del w:id="1"><w:r><w:delText>старое</w:delText></w:r></w:del><w:ins w:id="2"><w:r><w:t>новое</w:t></w:r></w:ins></w:p>`));
  assert.deepEqual(b, { text: "новое", revisions: true });
  assert.equal(await docxText(Buffer.from("не архив")), null);
});
