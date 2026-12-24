/**
 * Договоры: какие условия действуют, график, платежи, напоминания. Чистые функции (tests/contracts.test.ts).
 * База — services/contracts.ts. Ничего из посчитанного здесь не хранится.
 */
import { addDays, addMonths, fmtDate, fmtMoney, fmtQty } from "./format";
import { isWorkday } from "./workdays";

/** За сколько дней до окончания договора предупреждать */
export const CONTRACT_WARN_DAYS = 30;
/** За сколько дней напоминать о платеже, важной дате и невыбранном объёме месяца */
export const PAY_WARN_DAYS = 3;
export const DATE_WARN_DAYS = 7;

export interface Week {
  /** первое число месяца, к которому объём отнесён в договоре */
  month: string;
  week: number;
  start: string;
  qty: number;
}
export interface Stage {
  productId: string;
  product: string;
  unit: string;
  price: number | null;
  advancePercent: number;
  advanceDue: string | null;
  restDays: number;
  weeks: Week[];
}
export interface ContractDoc {
  id: string;
  parentId: string | null;
  number: string | null;
  date: string | null;
  validUntil: string | null;
  keepsTerm: boolean;
  /** для порядка документов без даты */
  createdAt: string;
  stages: Stage[];
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const MONTHS = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

/** Понедельники недель месяца. Первая неделя — та, на которую приходится 1-е число (она может начаться в прошлом месяце) */
export function monthWeeks(month: string): string[] {
  const first = `${month.slice(0, 7)}-01`;
  const wd = (new Date(first + "T00:00:00Z").getUTCDay() + 6) % 7;
  const next = addMonths(first, 1);
  const out: string[] = [];
  for (let d = addDays(first, -wd); d < next; d = addDays(d, 7)) out.push(d);
  return out;
}

export const docTitle = (d: Pick<ContractDoc, "parentId" | "number" | "date">) =>
  `${d.parentId ? "Доп. соглашение" : "Договор"}${d.number ? ` № ${d.number}` : ""}${d.date ? ` от ${fmtDate(d.date)}` : ""}`;

/** Основной договор, затем допсоглашения по дате (без даты — последними, как только что внесённые) */
export function sortDocs<T extends Pick<ContractDoc, "parentId" | "date" | "createdAt">>(docs: T[]): T[] {
  return [...docs].sort((a, b) => Number(!!a.parentId) - Number(!!b.parentId) || (a.date ?? "9999").localeCompare(b.date ?? "9999") || a.createdAt.localeCompare(b.createdAt));
}

/** До какого числа действует договор с учётом допсоглашений; null — бессрочный */
export function contractTerm(docs: ContractDoc[]): string | null {
  return sortDocs(docs).filter((d) => !d.parentId || !d.keepsTerm).at(-1)?.validUntil ?? null;
}

export interface Line extends Week {
  docId: string;
  productId: string;
  product: string;
  unit: string;
  price: number | null;
  ordered: number;
  delivered: number;
}
export interface PlanPayment {
  due: string;
  amount: number;
  paid: number;
  kind: "advance" | "week";
  product: string;
  percent: number;
  /** за какой период: месяцы аванса или неделя */
  from: string;
  to: string;
}
export interface Facts {
  /** позиции заказов договора; due — плановая дата */
  items: { productId: string; due: string | null; ordered: number; delivered: number }[];
  paid: number;
}

/**
 * Действующие условия: месяц товара берётся из последнего документа, в котором он есть.
 * Нули (объём отменён) перекрывают прежний месяц, но сами в график не входят.
 */
export function effectiveStages(docs: ContractDoc[]): (Stage & { docId: string })[] {
  const owner = new Map<string, string>();
  const sorted = sortDocs(docs);
  for (const d of sorted) for (const s of d.stages) for (const w of s.weeks) owner.set(`${s.productId}|${w.month}`, d.id);
  return sorted
    .flatMap((d) => d.stages.map((s) => ({ ...s, docId: d.id, weeks: s.weeks.filter((w) => w.qty > 0 && owner.get(`${s.productId}|${w.month}`) === d.id) })))
    .filter((s) => s.weeks.length);
}

/** Первый рабочий день недели поставки; с отсрочкой — первый рабочий день после неё */
export function restDue(start: string, days: number) {
  let d = addDays(start, days);
  while (!isWorkday(d)) d = addDays(d, 1);
  return d;
}

/** Аванс считается от суммы этапа, остаток недели = её сумма − процент аванса */
export function stagePayments(s: Pick<Stage, "product" | "price" | "advancePercent" | "advanceDue" | "restDays" | "weeks">): PlanPayment[] {
  if (s.price === null || !s.weeks.length) return [];
  const weeks = [...s.weeks].sort((a, b) => a.start.localeCompare(b.start));
  const out: PlanPayment[] = [];
  const total = round2(weeks.reduce((x, w) => x + w.qty, 0) * s.price);
  const advance = round2((total * s.advancePercent) / 100);
  const months = weeks.map((w) => w.month).sort();
  if (advance > 0) out.push({ due: s.advanceDue ?? restDue(weeks[0].start, 0), amount: advance, paid: 0, kind: "advance", product: s.product, percent: s.advancePercent, from: months[0], to: months.at(-1)! });
  // копейки округления — в последней неделе, чтобы сумма сошлась с договором
  let left = round2(total - advance);
  weeks.forEach((w, i) => {
    const amount = i === weeks.length - 1 ? left : round2((w.qty * s.price! * (100 - s.advancePercent)) / 100);
    left = round2(left - amount);
    if (amount > 0) out.push({ due: restDue(w.start, s.restDays), amount, paid: 0, kind: "week", product: s.product, percent: round2(100 - s.advancePercent), from: w.start, to: addDays(w.start, 6) });
  });
  return out;
}

export interface ContractPlan {
  lines: Line[];
  payments: PlanPayment[];
  /** есть условия без цены — платежи по ним не посчитать */
  noPrice: boolean;
  /** заказано и поставлено сверх графика по товарам договора */
  extra: { product: string; unit: string; ordered: number }[];
  paidExtra: number;
}

/**
 * График с фактом. Позиция со сроком, равным началу недели (заказ создан из графика), закрывает свою неделю;
 * всё остальное заказанное и поставленное — по порядку, начиная с самых ранних недель. Оплаченное — с самых ранних платежей.
 */
export function buildPlan(docs: ContractDoc[], f: Facts): ContractPlan {
  const stages = effectiveStages(docs);
  const lines: Line[] = stages
    .flatMap((s) => s.weeks.map((w) => ({ ...w, docId: s.docId, productId: s.productId, product: s.product, unit: s.unit, price: s.price, ordered: 0, delivered: 0 })))
    .sort((a, b) => a.month.localeCompare(b.month) || a.start.localeCompare(b.start) || a.product.localeCompare(b.product, "ru"));
  const extra: ContractPlan["extra"] = [];
  for (const id of new Set(lines.map((l) => l.productId))) {
    const own = lines.filter((l) => l.productId === id);
    /** заполнить недели и вернуть остаток */
    const fill = (k: "ordered" | "delivered", to: Line[], amount: number) => {
      for (const l of to) {
        const take = Math.min(amount, l.qty - l[k]);
        l[k] += take;
        amount -= take;
      }
      return amount;
    };
    let [o, d] = [0, 0];
    for (const i of f.items.filter((x) => x.productId === id)) {
      const week = own.filter((l) => l.start === i.due);
      o += fill("ordered", week, i.ordered);
      d += fill("delivered", week, i.delivered);
    }
    o = fill("ordered", own, o);
    fill("delivered", own, d);
    if (o > 0.0005) extra.push({ product: own[0].product, unit: own[0].unit, ordered: o });
  }
  const payments = stages.flatMap(stagePayments).sort((a, b) => a.due.localeCompare(b.due) || a.kind.localeCompare(b.kind) || a.from.localeCompare(b.from));
  let paid = f.paid;
  for (const p of payments) {
    p.paid = round2(Math.max(0, Math.min(paid, p.amount)));
    paid = round2(paid - p.paid);
  }
  return { lines, payments, noPrice: stages.some((s) => s.price === null), extra, paidExtra: Math.max(0, paid) };
}

export const payLeft = (p: PlanPayment) => round2(p.amount - p.paid);
/** Меньше рубля — округление, а не долг */
export const isPaid = (p: PlanPayment) => payLeft(p) < 1;
export const payFor = (p: PlanPayment) =>
  p.kind === "advance"
    ? `аванс ${fmtQty(p.percent)}% за ${p.from === p.to ? monthLabel(p.from) : `${monthLabel(p.from)} – ${monthLabel(p.to)}`}`
    : `${p.percent < 100 ? `${fmtQty(p.percent)}% ` : ""}за неделю с ${fmtDate(p.from)}`;

export interface MonthRow {
  month: string;
  productId: string;
  product: string;
  unit: string;
  qty: number;
  ordered: number;
  delivered: number;
  lines: Line[];
}
export function monthRows(lines: Line[]): MonthRow[] {
  const m = new Map<string, MonthRow>();
  for (const l of lines) {
    const k = `${l.month}|${l.productId}`;
    const r = m.get(k) ?? { month: l.month, productId: l.productId, product: l.product, unit: l.unit, qty: 0, ordered: 0, delivered: 0, lines: [] };
    r.qty += l.qty;
    r.ordered += l.ordered;
    r.delivered += l.delivered;
    r.lines.push(l);
    m.set(k, r);
  }
  return [...m.values()].sort((a, b) => a.month.localeCompare(b.month) || a.product.localeCompare(b.product, "ru"));
}

/** Месяц в графике заканчивается с последним числом, даже если последняя неделя заходит в следующий */
export const monthEnd = (month: string) => addDays(addMonths(month, 1), -1);

export function planState(p: ContractPlan, today: string) {
  const unpaid = p.payments.filter((x) => !isPaid(x));
  const late = unpaid.filter((x) => x.due < today);
  const next = unpaid.find((x) => x.due >= today) ?? null;
  const months = monthRows(p.lines);
  return {
    late,
    lateSum: round2(late.reduce((s, x) => s + payLeft(x), 0)),
    next,
    nextSum: next ? round2(unpaid.filter((x) => x.due === next.due).reduce((s, x) => s + payLeft(x), 0)) : 0,
    /** прошедшие месяцы, где заказано меньше обязательного объёма */
    missed: months.filter((m) => monthEnd(m.month) < today && m.ordered < m.qty),
    /** текущий месяц */
    now: months.filter((m) => m.month <= today && monthEnd(m.month) >= today),
  };
}

export interface Notice {
  key: string;
  type: "contract_due" | "contract_expiring";
  title: string;
  body: string;
}

/**
 * О чём напомнить сегодня. Каждый key отправляется один раз. since — когда договор последний раз правили в программе:
 * о том, что прошло раньше, не напоминаем (на странице договора это видно), а о платежах и объёме — со следующего дня,
 * чтобы успели привязать заказы и оплаты.
 */
export function contractNotices(
  c: { title: string; supplier: string; until: string | null; dates: { date: string; text: string }[]; since: string },
  plan: ContractPlan,
  today: string,
): Notice[] {
  const out: Notice[] = [];
  const recent = (d: string) => d >= c.since && d >= addDays(today, -DATE_WARN_DAYS);
  const byDue = new Map<string, PlanPayment[]>();
  for (const p of plan.payments) if (!isPaid(p)) byDue.set(p.due, [...(byDue.get(p.due) ?? []), p]);
  if (today > c.since) for (const [due, ps] of byDue) {
    const what = `${fmtMoney(ps.reduce((s, p) => s + payLeft(p), 0))} — ${ps.map(payFor).join(", ")}`;
    if (due >= today && due <= addDays(today, PAY_WARN_DAYS)) out.push({ key: `pay:${due}`, type: "contract_due", title: `${due === today ? "Сегодня" : `До ${fmtDate(due)}`} платёж: ${c.supplier}`, body: `${c.title}. ${what}` });
    if (due < today && recent(due)) out.push({ key: `late:${due}`, type: "contract_due", title: `Просрочен платёж: ${c.supplier}`, body: `${c.title}. Срок был ${fmtDate(due)}: ${what}` });
  }
  if (today > c.since) for (const m of monthRows(plan.lines)) {
    if (m.ordered >= m.qty) continue;
    const end = monthEnd(m.month);
    const left = `${m.product}: заказано ${fmtQty(m.ordered)} из ${fmtQty(m.qty)} ${m.unit}`;
    if (today <= end && today >= addDays(end, -DATE_WARN_DAYS)) out.push({ key: `vol:${m.month}:${m.productId}`, type: "contract_due", title: `Не выбран объём за ${monthLabel(m.month)}: ${c.supplier}`, body: `${c.title}. ${left}. До конца месяца осталось заказать ${fmtQty(m.qty - m.ordered)}` });
    if (today > end && recent(end)) out.push({ key: `short:${m.month}:${m.productId}`, type: "contract_due", title: `Объём за ${monthLabel(m.month)} не выбран: ${c.supplier}`, body: `${c.title}. ${left}. Проверьте, что за это предусмотрено в договоре` });
  }
  for (const d of c.dates) {
    if (d.date < today || d.date > addDays(today, DATE_WARN_DAYS)) continue;
    const last = d.date === today;
    out.push({ key: `date:${d.date}:${last ? "day" : "week"}:${d.text}`.slice(0, 300), type: "contract_due", title: `${last ? "Сегодня" : `До ${fmtDate(d.date)}`}: ${d.text}`, body: `${c.title}, ${c.supplier}` });
  }
  if (c.until && c.until <= addDays(today, CONTRACT_WARN_DAYS))
    out.push({ key: `end:${c.until}`, type: "contract_expiring", title: c.until < today ? "Истёк договор с поставщиком" : "Скоро истекает договор с поставщиком", body: `${c.supplier}: ${c.title[0].toLowerCase()}${c.title.slice(1)} действует до ${fmtDate(c.until)}` });
  return out;
}

// ---------- состояние срока (метки в списках) ----------

export type ContractState = "none" | "ok" | "expiring" | "expired";
export const CONTRACT_TONE: Record<ContractState, string> = { none: "gray", ok: "green", expiring: "amber", expired: "red" };

/** until: undefined — договора нет, null — бессрочный */
export function termState(until: string | null | undefined, today: string): ContractState {
  if (until === undefined) return "none";
  if (until === null) return "ok";
  if (until < today) return "expired";
  return until <= addDays(today, CONTRACT_WARN_DAYS) ? "expiring" : "ok";
}
export const termLabel = (until: string | null | undefined, today: string) =>
  ({ none: "нет", ok: until ? `до ${fmtDate(until)}` : "бессрочный", expiring: `истекает ${fmtDate(until)}`, expired: `истёк ${fmtDate(until)}` })[termState(until, today)];
