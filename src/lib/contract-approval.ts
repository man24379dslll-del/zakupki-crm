/**
 * Согласование договоров: состояние документа, правила и проверка условий. Чистые функции (tests/contract-approval.test.ts).
 * База — services/contract-approval.ts. Проверка только подсказывает: решение всегда за человеком.
 */
import { effectiveStages, monthLabel, type ContractDoc, type Stage } from "./contracts";
import { fmtDate, fmtPrice, fmtQty } from "./format";
import { PERMS, type Perm } from "./permissions";

/** Кто согласует и в каком порядке. Новая должность — новая строка с её правом; уже отправленные договоры пройдут и её */
export const APPROVAL_ROUTE: { title: string; perm: Perm }[] = [{ title: "Руководитель", perm: PERMS.contractsApprove }];

export interface Finding {
  key: string;
  /** bad — серьёзное: чтобы согласовать, нужно написать, почему это принято */
  level: "bad" | "warn";
  title: string;
  detail: string;
}

export interface ApprovalRules {
  /** null — не проверять */
  maxAdvance: number | null;
  maxGrowth: number | null;
  minRestDays: number | null;
  /** что согласующий проверяет в тексте; программа находит эти места (contract-clauses.ts) */
  text: string[];
  /** слова и фразы, о которых программа предупреждает */
  risky: string[];
}
/** Черновик: числа и пункты утверждают руководитель и юрист на странице «Правила проверки» */
export const DEFAULT_RULES: ApprovalRules = {
  maxAdvance: 20,
  maxGrowth: 5,
  minRestDays: null,
  text: [
    "Штрафы и неустойка: одинаковы для обеих сторон, есть предел",
    "Расторжение: можно отказаться от договора, предупредив заранее, аванс возвращают",
    "Что будет, если мы не выберем весь объём",
    "Кто и когда может менять цену",
    "Приёмка: сроки проверки, возврат брака за счёт поставщика",
    "Споры рассматривает суд по нашему адресу",
    "Подписывает тот, у кого есть право подписи (устав или доверенность)",
  ],
  risky: [
    "в одностороннем порядке",
    "аванс не возвращается",
    "без возврата аванса",
    "автоматически продлевается",
    "считается продлённым",
    "без согласования с Покупателем",
    "без уведомления Покупателя",
    "Поставщик не несёт ответственности",
    "претензии не принимаются",
    "возврату не подлежит",
    "по месту нахождения Поставщика",
    "доллар США",
  ],
};

export type DocState = "signed" | "draft" | "pending" | "approved" | "returned" | "changed";
export const DOC_STATE: Record<DocState, { label: string; tone: string }> = {
  signed: { label: "подписан", tone: "green" },
  draft: { label: "проект", tone: "gray" },
  pending: { label: "на согласовании", tone: "amber" },
  approved: { label: "согласован, ждёт подписи", tone: "blue" },
  returned: { label: "возвращён", tone: "red" },
  changed: { label: "изменён, согласовать заново", tone: "amber" },
};

export interface ApprovalRef {
  status: string;
  termsHash: string;
  files: { id: string }[];
}
/** Согласие действует только для тех условий и файлов, которые были отправлены: любая замена — согласование заново */
export function docState(d: { isDraft: boolean; termsHash: string; fileIds: string[] }, last: ApprovalRef | null): DocState {
  if (!d.isDraft) return "signed";
  if (!last || last.status === "WITHDRAWN") return "draft";
  if (last.status === "RETURNED") return "returned";
  const same = last.termsHash === d.termsHash && last.files.length === d.fileIds.length && last.files.every((f) => d.fileIds.includes(f.id));
  if (!same) return "changed";
  return last.status === "APPROVED" ? "approved" : "pending";
}

/** Всё, что согласуется, в постоянном порядке — из этого считается отпечаток условий */
export function termsKey(d: ContractDoc & { note: string | null; dates: { date: string; text: string }[] }, supplierId: string, legalId: string | null) {
  return JSON.stringify([
    supplierId, legalId, d.parentId, d.number, d.date, d.validUntil, d.keepsTerm, d.note,
    d.stages.map((s) => [s.productId, s.price, s.advancePercent, s.advanceDue, s.restDays, [...s.weeks].sort((a, b) => a.month.localeCompare(b.month) || a.week - b.week).map((w) => [w.month, w.week, w.start, w.qty])]),
    [...d.dates].sort((a, b) => a.date.localeCompare(b.date) || a.text.localeCompare(b.text)).map((x) => [x.date, x.text]),
  ]);
}

const pct = (n: number) => `${fmtQty(Math.round(n * 10) / 10)}%`;
const firstStart = (s: Stage) => s.weeks.map((w) => w.start).sort()[0] ?? "";

/**
 * Проверка внесённых условий по правилам. signed — подписанные документы договора (для допсоглашения),
 * avg — средняя закупочная цена товара за 6 месяцев: с ней сравнивают, если прежней цены в договоре нет.
 */
export function checkTerms(d: ContractDoc, o: { hasLegal: boolean; signed: ContractDoc[]; avg: Map<string, number>; rules: ApprovalRules; today: string }): Finding[] {
  const out: Finding[] = [];
  const add = (level: Finding["level"], key: string, title: string, detail: string) => out.push({ key, level, title, detail });
  const { rules, today } = o;
  if (!d.number || !d.date) add("warn", "requisites", "Не заполнены реквизиты", `Нет ${[!d.number && "номера", !d.date && "даты"].filter(Boolean).join(" и ")}: впишите, как в документе.`);
  if (!o.hasLegal) add("warn", "legal", "Не выбрано наше юрлицо", "Проверьте, от какого юрлица подписываем договор.");
  if (!d.stages.length && !d.parentId) add("bad", "empty", "Условия не внесены", "Нет товара, цены и графика: проверить цифры договора нельзя.");
  if (d.validUntil && d.validUntil < today) add("bad", "term", "Срок договора уже прошёл", `Действует до ${fmtDate(d.validUntil)}.`);

  const mine = [...d.stages].sort((a, b) => firstStart(a).localeCompare(firstStart(b)));
  // прежние цены: подписанные документы, затем предыдущие этапы этого же
  const known = effectiveStages(o.signed).filter((s) => s.price !== null).map((s) => ({ productId: s.productId, start: firstStart(s), price: s.price! }));
  mine.forEach((s, i) => {
    const weeks = s.weeks.filter((w) => w.qty > 0);
    if (!weeks.length) return;
    const months = weeks.map((w) => w.month).sort();
    const at = `${s.product}, ${months[0] === months.at(-1) ? monthLabel(months[0]) : `${monthLabel(months[0])} – ${monthLabel(months.at(-1)!)}`}`;
    const start = firstStart(s);
    if (s.price === null) add("bad", `price:${i}`, "Не указана цена", `${at}: без цены не посчитать ни сумму, ни платежи.`);
    else {
      // ближайшая прежняя цена; документ может менять и тот же самый месяц, и более ранний
      const same = known.filter((k) => k.productId === s.productId).sort((a, b) => a.start.localeCompare(b.start));
      const prev = same.filter((k) => k.start <= start).at(-1) ?? same[0];
      const base = prev?.price ?? o.avg.get(s.productId);
      if (base && rules.maxGrowth !== null) {
        const growth = (s.price / base - 1) * 100;
        if (growth > rules.maxGrowth + 0.05)
          add("bad", `growth:${i}`, prev ? `Цена выросла на ${pct(growth)}` : `Цена выше средней закупочной на ${pct(growth)}`, `${at}: ${prev ? "было" : "в среднем за 6 месяцев"} ${fmtPrice(base)}, стало ${fmtPrice(s.price)}. По правилам — не больше ${pct(rules.maxGrowth)}.`);
      }
      known.push({ productId: s.productId, start, price: s.price });
    }
    if (rules.maxAdvance !== null && s.advancePercent > rules.maxAdvance) add("bad", `advance:${i}`, `Аванс ${pct(s.advancePercent)}`, `${at}. По правилам — не больше ${pct(rules.maxAdvance)}.`);
    if (s.advancePercent > 0 && !s.advanceDue) add("warn", `advanceDue:${i}`, "Нет срока аванса", `${at}: программа посчитает его к первой поставке.`);
    if (s.advanceDue && s.advancePercent > 0 && s.advanceDue < today) add("bad", `advanceLate:${i}`, "Срок аванса уже прошёл", `${at}: заплатить нужно было до ${fmtDate(s.advanceDue)}.`);
    if (rules.minRestDays !== null && s.restDays < rules.minRestDays) add("bad", `rest:${i}`, `Отсрочка ${s.restDays} дн.`, `${at}. По правилам — не меньше ${rules.minRestDays} дн. после поставки.`);
    const until = d.keepsTerm ? null : d.validUntil;
    const last = weeks.map((w) => w.start).sort().at(-1)!;
    if (until && last > until) add("bad", `after:${i}`, "Поставки после окончания договора", `${at}: последняя неделя начинается ${fmtDate(last)}, а договор действует до ${fmtDate(until)}.`);
    if (d.date && months[0] < `${d.date.slice(0, 7)}-01`) add("warn", `before:${i}`, "Поставки раньше даты документа", `${at}, а документ от ${fmtDate(d.date)}.`);
  });
  return out;
}
