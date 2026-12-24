/**
 * Текст договора из Word: сверка с внесёнными условиями, цифры и пропись, скрытие названий и ФИО.
 * Чистые функции (tests/contract-approval.test.ts). Текст никуда не отправляется — всё считается в самой программе.
 */
import type { Finding } from "./contract-approval";
import type { ContractDoc } from "./contracts";
import { fmtDate, fmtPrice, fmtQty } from "./format";

const SP = "[ \\u00a0\\u202f]";
const NUM = `(?<![\\d.,])(\\d{1,3}(?:${SP}\\d{3})+|\\d+)(?:[.,](\\d+))?`;
const L = "а-яёА-ЯЁa-zA-Z";

/** Все числа текста: «5 300,00» → 5300 */
export function numbersIn(text: string): Set<number> {
  const out = new Set<number>();
  for (const m of text.matchAll(new RegExp(NUM, "g"))) out.add(Number(m[1].replace(/\D/g, "") + (m[2] ? `.${m[2]}` : "")));
  return out;
}

const WORDS = new Map<string, number>();
const words = (n: number, s: string) => s.split(" ").forEach((w) => WORDS.set(w, n));
"ноль нуля|один одна одно одного одной|два две двух|три трех|четыре четырех|пять пяти|шесть шести|семь семи|восемь восьми|девять девяти|десять десяти|одиннадцать одиннадцати|двенадцать двенадцати|тринадцать тринадцати|четырнадцать четырнадцати|пятнадцать пятнадцати|шестнадцать шестнадцати|семнадцать семнадцати|восемнадцать восемнадцати|девятнадцать девятнадцати"
  .split("|").forEach((s, i) => words(i, s));
"двадцать двадцати|тридцать тридцати|сорок сорока|пятьдесят пятидесяти|шестьдесят шестидесяти|семьдесят семидесяти|восемьдесят восьмидесяти|девяносто девяноста"
  .split("|").forEach((s, i) => words((i + 2) * 10, s));
"сто ста|двести двухсот|триста трехсот|четыреста четырехсот|пятьсот пятисот|шестьсот шестисот|семьсот семисот|восемьсот восьмисот|девятьсот девятисот"
  .split("|").forEach((s, i) => words((i + 1) * 100, s));

/** Число прописью в начале фразы; null — не число или дробь */
export function wordsToNumber(phrase: string): number | null {
  let total = 0, cur = 0, seen = false;
  for (const w of phrase.toLowerCase().replace(/ё/g, "е").match(/[а-я]+/g) ?? []) {
    const v = WORDS.get(w);
    const big = /^тысяч/.test(w) ? 1e3 : /^миллион/.test(w) ? 1e6 : /^миллиард/.test(w) ? 1e9 : 0;
    if (v !== undefined) cur += v;
    else if (big) { total += (cur || 1) * big; cur = 0; }
    else if (/^цел|^десят|^сот(ая|ых)/.test(w)) return null;
    else break;
    seen = true;
  }
  return seen ? total + cur : null;
}

/** «90% (восемьдесят) процентов»: цифры и пропись не совпали */
export function numeralMismatches(text: string): { digits: string; words: string; quote: string }[] {
  const out: { digits: string; words: string; quote: string }[] = [];
  for (const m of text.matchAll(new RegExp(`${NUM}${SP}*(?:%|₽|[${L}]{1,12}\\.?)?${SP}*\\(([^()\\n]{3,200})\\)`, "g"))) {
    const w = wordsToNumber(m[3]);
    if (w === null || w === Number(m[1].replace(/\D/g, ""))) continue;
    const at = m.index;
    const quote = text.slice(Math.max(0, at - 60), at + m[0].length + 30).replace(/\s+/g, " ").trim();
    out.push({ digits: m[1], words: m[3].trim(), quote });
  }
  return out;
}

const GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
function hasDate(text: string, ymd: string) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new RegExp(`(?<!\\d)0?${d}\\s*(?:\\.0?${m}\\.\\s*(?:${y}|${y % 100}(?!\\d))|${GEN[m - 1]}\\s+${y})`, "i").test(text.replace(/[«»"“”„]/g, " "));
}

/** Сверка внесённого с текстом Word: чего из формы в файле нет, и где в самом файле цифры расходятся с прописью */
export function checkText(d: ContractDoc, text: string): Finding[] {
  const out: Finding[] = numeralMismatches(text).slice(0, 10).map((x, i) => ({
    key: `words:${i}`, level: "bad", title: "Цифры и пропись не совпадают", detail: `«…${x.quote}…». Цифрами ${x.digits}, прописью «${x.words}».`,
  }));
  const nums = numbersIn(text);
  const near = (n: number) => nums.has(Math.round(n * 1e4) / 1e4);
  const miss: string[] = [];
  const need = (ok: boolean, what: string) => { if (!ok && !miss.includes(what)) miss.push(what); };
  if (d.number) need(text.toLowerCase().includes(d.number.toLowerCase()), `номер ${d.number}`);
  if (d.date) need(hasDate(text, d.date), `дата документа ${fmtDate(d.date)}`);
  if (d.validUntil && !d.keepsTerm) need(hasDate(text, d.validUntil), `срок до ${fmtDate(d.validUntil)}`);
  for (const s of d.stages) {
    if (s.price !== null) need(near(s.price), `цена ${fmtPrice(s.price)}`);
    if (s.advancePercent > 0) need(near(s.advancePercent), `аванс ${fmtQty(s.advancePercent)}%`);
    if (s.advanceDue && s.advancePercent > 0) need(hasDate(text, s.advanceDue), `срок аванса ${fmtDate(s.advanceDue)}`);
    for (const w of s.weeks) if (w.qty > 0) need(near(w.qty), `количество ${fmtQty(w.qty)}`);
  }
  if (miss.length) out.push({ key: "missing", level: "warn", title: "Не нашли в тексте файла", detail: `${miss.slice(0, 12).join(", ")}${miss.length > 12 ? ` и ещё ${miss.length - 12}` : ""}. Проверьте: опечатка в форме или в файле.` });
  return out;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const FORM = "(?:ООО|ОАО|ЗАО|ПАО|НАО|АО|общество\\S*\\s+с\\s+ограниченной\\s+ответственностью|(?:публичн|непубличн|закрыт|открыт)?\\S*\\s*акционерн\\S+\\s+обществ\\S+|ИП|индивидуальн\\S+\\s+предпринимател\\S+)";
const UP = "[А-ЯЁ]";
const NAME = `${UP}(?:[а-яё]+|${UP}+)(?:-${UP}(?:[а-яё]+|${UP}+))?`;
const PATR = `${UP}(?:[а-яё]+|${UP}+)(?:[оеё]вич|ьич|[оеё]вн|ичн|[ОЕЁ]ВИЧ|ЬИЧ|[ОЕЁ]ВН|ИЧН)(?:[а-яё]{0,2}|${UP}{0,2})`;

/**
 * Скрыть стороны: названия, реквизиты, адреса, телефоны, ФИО. known — имена из программы (поставщик, наши юрлица, контакты).
 * Полной гарантии нет, поэтому перед отправкой куда-либо результат обязательно смотрит человек.
 */
export function maskParties(text: string, known: { name: string; as: string }[]): string {
  let t = text;
  const sub = (re: RegExp, to: string) => { t = t.replace(re, to); };
  // полные ФИО — первыми: иначе известная фамилия заменится, а имя с отчеством останутся
  sub(new RegExp(`(?<![${L}])${NAME}\\s+${NAME}\\s+${PATR}(?![${L}])`, "g"), "[ФИО]");
  for (const k of [...known].sort((a, b) => b.name.length - a.name.length)) {
    const core = k.name.replace(new RegExp(`(?<![${L}])${FORM}(?![${L}])`, "gi"), "").replace(/[«»"“”„]/g, "").trim();
    for (const n of new Set([k.name.trim(), core])) if (n.length >= 3) sub(new RegExp(`(?<![${L}\\d])${esc(n).replace(/\s+/g, "\\s+")}(?![${L}\\d])`, "gi"), `[${k.as}]`);
  }
  sub(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[почта]");
  sub(/(?:https?:\/\/|www\.)\S+/gi, "[сайт]");
  // телефоны и паспорта — до адресов: шесть цифр подряд похожи на индекс
  sub(/(?<!\d)(?:\+7|8)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}(?!\d)/g, "[телефон]");
  sub(/(?<!\d)\d{2}\s?\d{2}(?:\s*(?:№|номер)\s*|\s+)\d{6}(?!\d)/g, "[паспорт]");
  sub(/((?:адрес|место\s+нахождения|зарегистрирован\S*\s+по|прожива\S+\s+по)[^:\n]{0,40}:)[^\n]+/gi, "$1 [адрес]");
  sub(new RegExp(`(?<!\\d)\\d{6},?[ \\u00a0]+(?=(?:г\\.|город|РФ|Росси|[${L}]+\\s+(?:обл|край|респ)|(?:обл|респ))|${UP})[^\\n]+`, "g"), "[адрес]");
  sub(new RegExp(`(?<![${L}])(?:ул\\.|улица|пр-т|проспект|пер\\.|переулок|шоссе|б-р|бульвар|наб\\.|набережная)\\s+[^,;.\\n]+(?:,\\s*(?:д|дом|стр|корп|к|кв|оф|офис|помещ|пом)\\.?\\s*\\d[\\d/${L}-]{0,8})*`, "gi"), "[адрес]");
  sub(/(?<!\d)\d{9,20}(?!\d)/g, "[номер]");
  sub(new RegExp(`(?<![${L}])${FORM}\\s*[«"“„][^»"”\\n\\[]{1,120}[»"”]+`, "gi"), "[организация]");
  sub(new RegExp(`${NAME}\\s+${UP}\\.\\s?${UP}\\.`, "g"), "[ФИО]");
  sub(new RegExp(`(?<![${L}])${UP}\\.\\s?${UP}\\.\\s?${NAME}`, "g"), "[ФИО]");
  sub(new RegExp(`((?:договор|соглашени|доверенност)[${L}]*(?:\\s+[${L}]+){0,3}\\s*№\\s*)[^\\s,;]+`, "gi"), "$1[номер]");
  return t;
}
