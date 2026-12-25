/**
 * Поиск пунктов договора и опасных слов в тексте Word — по словам, без ИИ, всё в самой программе (tests/contract-clauses.test.ts).
 * Смысл условия не оценивается: программа показывает место, решает человек.
 */
import type { ApprovalRules, Finding } from "./contract-approval";

export interface Quote { before: string; hit: string; after: string }
export interface Clause {
  /** строка из правил */
  rule: string;
  quotes: Quote[];
  /** сколько ещё мест не показано */
  more: number;
  /** знаем, какими словами это пишут в договорах: «не нашли» значит, что пункта, скорее всего, нет */
  sure: boolean;
}

const B = "(?<![а-я])";
const IN = "[^.;\\n]";
/** rule — как узнать тему в строке правил, find — как о ней пишут в договорах. Текст перед поиском: строчные, ё → е */
const TOPICS: { rule: RegExp; find: string }[] = [
  { rule: /штраф|неустойк|(?<![а-я])пен[яией]/, find: `неустойк|${B}штраф|${B}пен(?:я|и|ю|е|ей|ями)(?![а-я])` },
  { rule: /расторж|расторг|отказ\S* от договор/, find: `расторг|расторж|отказ[а-я]*\\s+от\\s+(?:исполнения|договора|настоящего)|прекра(?:щ|т)[а-я]*\\s+(?:действи[а-я]*\\s+)?(?:настоящ[а-я]*\\s+)?договор` },
  { rule: /выбер|выбир|невыбор|выкуп|весь объем/, find: `невыбор|невыбран|${B}не\\s+(?:выбер|выбир|выбра|выкуп)|${B}выборк|недобор|минимальн[а-я]*\\s+(?:объем|парти|закуп)|(?:обязуется|обязан[а-я]*)${IN}{0,80}(?:выбрать|выкупить)` },
  { rule: /(?:мен|повы|увелич)\S*\s+цен|цен\S*\s+(?:мен|изм|фикс)|рост\S* цен/, find: `(?:измен|увелич|повыс|повыш|пересм|пересч|индекс|фиксир|корректир)[а-я]*${IN}{0,60}${B}(?:цен[аыуе]?(?![а-я])|стоимост)|${B}(?:цен[аыуе]?(?![а-я])|стоимост[а-я]*)${IN}{0,80}(?:измен|увелич|повыс|повыш|пересм|индекс|фиксир|корректир)` },
  { rule: /приемк|брак|качеств/, find: `${B}приемк|${B}принят[а-я]*\\s+товар|недостатк|${B}брак(?:а|у|ом|е|ованн[а-я]*)?(?![а-я])|ненадлежащ[а-я]*\\s+качеств|рекламац` },
  { rule: /спор|(?<![а-я])суд|подсудн/, find: `арбитражн|подсудн|третейск|${B}спор(?:ы|ов|а|ам|ах)?(?![а-я])${IN}{0,120}${B}суд|${B}суд(?:е|ом|у)?(?![а-я])${IN}{0,60}по\\s+месту` },
  { rule: /прав\S* подписи|подписыва|доверенност/, find: `на\\s+основании\\s+(?:устава|доверенност|огрнип|свидетельств|листа\\s+записи|государственн)|${B}в\\s+лице\\s` },
];

const low = (s: string) => s.toLowerCase().replace(/ё/g, "е");
const ENDING = /(?:аются|яются|ается|яется|уются|уется|ются|ется|ится|ятся|ыми|ими|ами|ями|ого|его|ому|ему|ая|яя|ое|ее|ые|ие|ый|ий|ой|ом|ем|ым|им|ых|их|ую|юю|ах|ях|ов|ев|ей|ам|ям|ию|ии|ия|а|я|о|е|ы|и|у|ю|й|ь)$/;
/** Слово в любом падеже: «одностороннем» найдёт и «одностороннего»; короткие («не», «без», «в») — как написаны */
function anyForm(w: string) {
  if (/\d/.test(w) || w.length < 4) return `${w}(?![а-яa-z\\d])`;
  const stem = w.replace(ENDING, "");
  return `${stem.length >= 3 ? stem : w}[а-яa-z]*`;
}
const GAP = `[ \\u00a0\\u202f\\t,«»"“”()–—-]+`;
/** Фраза из правил; между словами может стоять ещё до двух других */
function phraseRe(phrase: string): RegExp | null {
  const w = low(phrase).match(/[а-яa-z\d]+/g);
  if (!w || w.join("").length < 4) return null;
  return new RegExp(`(?<![а-яa-z\\d])${w.map(anyForm).join(`${GAP}(?:[а-яa-z\\d]+${GAP}){0,2}`)}`, "g");
}

const MAX = 420;
function quoteAt(line: string, at: number, len: number): Quote {
  len += line.slice(at + len).match(/^[а-яёa-z]*/i)![0].length; // подсветить слово целиком
  let from = 0, to = line.length;
  if (line.length > MAX) {
    from = Math.max(0, at - 160);
    to = Math.min(line.length, at + len + 240);
    if (from) from = Math.min(at, from + Math.max(0, line.slice(from, at).search(/\s/)) + 1);
    if (to < line.length) to = Math.max(at + len, line.lastIndexOf(" ", to));
  }
  return { before: (from ? "…" : "") + line.slice(from, at), hit: line.slice(at, at + len), after: line.slice(at + len, to) + (to < line.length ? "…" : "") };
}
const plain = (q: Quote) => `${q.before}${q.hit}${q.after}`.replace(/\s+/g, " ").trim();

/** Места в тексте: по одному на абзац. Заголовки разделов — в конце, они сами по себе ничего не говорят */
function places(lines: string[], re: RegExp): Quote[] {
  const body: Quote[] = [], heads: Quote[] = [];
  for (const line of lines) {
    re.lastIndex = 0;
    const m = re.exec(low(line));
    if (m) (line.length > 45 ? body : heads).push(quoteAt(line, m.index, m[0].length));
  }
  return body.length ? body : heads;
}
const linesOf = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);

/** Где в договоре сказано о каждом пункте правил */
export function findClauses(text: string, rules: string[], show = 3): Clause[] {
  const lines = linesOf(text);
  return rules.map((rule) => {
    const r = low(rule);
    const topic = TOPICS.find((t) => t.rule.test(r));
    let q: Quote[] = [];
    if (topic) q = places(lines, new RegExp(topic.find, "g"));
    else {
      // своя строка: ищем слова до двоеточия, они обычно и есть название пункта
      const words = (r.split(":")[0].match(/[а-я]{5,}/g) ?? []).slice(0, 4);
      if (words.length) q = places(lines, new RegExp(words.map((w) => B + anyForm(w)).join("|"), "g"));
    }
    return { rule, quotes: q.slice(0, show), more: Math.max(0, q.length - show), sure: !!topic };
  });
}

/** Опасные слова и пункты, которых в договоре нет. В допсоглашении молчание — не ошибка: действует основной договор */
export function checkClauses(text: string, rules: Pick<ApprovalRules, "text" | "risky">, isAddendum: boolean): Finding[] {
  const out: Finding[] = [];
  const lines = linesOf(text);
  rules.risky.forEach((phrase, i) => {
    const re = phraseRe(phrase);
    const q = re ? places(lines, re) : [];
    if (q.length) out.push({ key: `risk:${i}`, level: "warn", title: `В тексте есть «${phrase}»`, detail: q.slice(0, 2).map((x) => `«${plain(x)}»`).join(" ") + (q.length > 2 ? ` И ещё мест: ${q.length - 2}.` : "") });
  });
  if (!isAddendum) {
    const none = findClauses(text, rules.text).filter((c) => c.sure && !c.quotes.length);
    if (none.length) out.push({ key: "clauses", level: "warn", title: "Не нашли важные пункты", detail: `${none.map((c) => `«${c.rule.split(":")[0]}»`).join(", ")}. Проверьте, есть ли эти пункты: если о них не договориться сейчас, при споре будет действовать только закон.` });
  }
  return out;
}
