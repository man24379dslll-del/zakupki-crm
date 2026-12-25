import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_RULES } from "../src/lib/contract-approval";
import { checkClauses, findClauses } from "../src/lib/contract-clauses";

// вымышленный договор
const FULL = `6. ОТВЕТСТВЕННОСТЬ. ШТРАФЫ
ООО «Ромашка», именуемое «Поставщик», в лице директора, действующего на основании Устава, и Покупатель заключили договор
За просрочку поставки Поставщик уплачивает неустойку 0,1% за каждый день, но не более 10% от суммы
Договор может быть расторгнут по инициативе любой стороны с уведомлением за 30 дней
Покупатель обязуется в период с января по июнь 2027 года выкупить не менее 1 000 единиц
Цена может быть увеличена Поставщиком при росте курса доллара США более чем на 10%
Приёмка по качеству проводится в течение 10 дней, товар с недостатками возвращается за счёт Поставщика
Споры рассматриваются в Арбитражном суде по месту нахождения истца, спортивный инвентарь не поставляется`;
const by = (text: string, part: string, rules = DEFAULT_RULES.text) => findClauses(text, rules).find((c) => c.rule.includes(part))!;

test("пункты из правил: все найдены, заголовок раздела не подменяет условие, слово подсвечено целиком", () => {
  for (const c of findClauses(FULL, DEFAULT_RULES.text)) assert.ok(c.sure && c.quotes.length, c.rule);
  const f = by(FULL, "Штрафы");
  assert.equal(f.quotes.length, 1);
  assert.equal(f.quotes[0].hit, "неустойку");
  assert.match(by(FULL, "Расторжение").quotes[0].hit, /^расторгнут$/);
  assert.match(by(FULL, "Приёмка").quotes[0].before + by(FULL, "Приёмка").quotes[0].hit, /^Приёмка/);
  assert.deepEqual(checkClauses(FULL, { ...DEFAULT_RULES, risky: [] }, false), []);
});

test("нет пункта — предупреждение в договоре, в допсоглашении молчим; похожие слова не считаются", () => {
  const t = "Компенсация и пенька, брак зарегистрирован, оценка спорта, выборы, цены указаны в приложении к настоящему документу";
  const [f] = checkClauses(t, { ...DEFAULT_RULES, risky: [] }, false);
  assert.equal(f.level, "warn");
  for (const s of ["Штрафы", "Расторжение", "не выберем", "менять цену", "Споры"]) assert.ok(f.detail.includes(s), s);
  assert.deepEqual(checkClauses(t, DEFAULT_RULES, true), []);
});

test("опасные слова: любой падеж, слова между, ё; через точку и внутри чужих слов — нет", () => {
  const risk = (t: string, risky = DEFAULT_RULES.risky) => checkClauses(t, { text: [], risky }, false).map((f) => f.title);
  assert.deepEqual(risk("Поставщик вправе отказаться от поставки в одностороннем внесудебном порядке."), ["В тексте есть «в одностороннем порядке»"]);
  assert.deepEqual(risk("Уплаченный аванс Покупателю не возвращается"), ["В тексте есть «аванс не возвращается»"]);
  assert.deepEqual(risk("Договор считается продленным на год"), ["В тексте есть «считается продлённым»"]);
  assert.deepEqual(risk("Стоимость привязана к доллару США"), ["В тексте есть «доллар США»"]);
  assert.deepEqual(risk("Оплачен аванс. Не возвращается тара"), []);
  assert.deepEqual(risk("Аванс возвращается за 5 дней"), []);
  assert.deepEqual(risk("текст", ["", "а", "((", "* +"]), []);
});

test("своя строка правил ищется по словам до двоеточия, длинный абзац обрезается", () => {
  const long = `${"Начало абзаца. ".repeat(60)}Гарантийный срок двенадцать месяцев. ${"Конец абзаца. ".repeat(60)}`;
  const c = by(long, "Гарант", ["Гарантия: не меньше года"]);
  assert.equal(c.sure, false);
  const q = c.quotes[0];
  assert.match(q.hit, /^Гарантийный$/);
  assert.ok(q.before.startsWith("…") && q.after.endsWith("…") && (q.before + q.hit + q.after).length < 450);
  const many = findClauses(Array(6).fill(`Штраф за нарушение срока поставки составляет один процент`).join("\n"), ["Штрафы"]);
  assert.deepEqual([many[0].quotes.length, many[0].more], [3, 3]);
});
