/** Учёт товара на складе Балашихи. Чистые функции, покрыты тестами */
import { parseCount } from "./month";

export type GoodsSheet = "moves" | "count" | "transfer";

/**
 * Виды движения. good и defect — как меняются годный остаток и брак на складе.
 * «В брак» — товар остался на складе, но продавать его нельзя; «Списан брак» — его выбросили или вернули поставщику.
 */
export const MOVES = {
  income: { label: "Приход", good: 1, defect: 0 },
  returned: { label: "Возвраты", good: 1, defect: 0 },
  shipped: { label: "Отправлено", good: -1, defect: 0 },
  sent: { label: "На др. склады", good: -1, defect: 0 },
  defect: { label: "В брак", good: -1, defect: 1 },
  scrapped: { label: "Списан брак", good: 0, defect: -1 },
} as const;
export type MoveKind = keyof typeof MOVES;
export const MOVE_KINDS = Object.keys(MOVES) as MoveKind[];

/** Что вносят во «Внести за день»: приход и отправку на другие склады ведут «Перемещения» */
export const DAY_KINDS: MoveKind[] = ["shipped", "returned", "defect", "scrapped"];

/** С дня начала списания по заказам СРМ эти столбцы не вносят */
export const CRM_KINDS: MoveKind[] = ["shipped", "returned"];
export const dayKinds = (date: string, crmStart: string | null) => (crmStart && date >= crmStart ? DAY_KINDS.filter((k) => !CRM_KINDS.includes(k)) : DAY_KINDS);

export const COUNTS = { qty: "Годный, шт.", defect: "Брак, шт." } as const;
export type CountField = keyof typeof COUNTS;
export const COUNT_FIELDS = Object.keys(COUNTS) as CountField[];

export const LINES = { sent: "Отправлено", received: "Пришло", defect: "Из них брак" } as const;
export type LineField = keyof typeof LINES;
export const LINE_FIELDS = Object.keys(LINES) as LineField[];

/** Столбцы перемещения: брак отмечают только у себя, на чужом складе это их учёт */
export const lineFields = (d: Direction): Record<string, string> => (d === "in" ? LINES : { sent: LINES.sent, received: LINES.received });

/** Столбцы таблицы ввода и бланка */
export const fieldsOf = (s: GoodsSheet): Record<string, string> => (s === "count" ? COUNTS : s === "transfer" ? LINES : Object.fromEntries(DAY_KINDS.map((k) => [k, MOVES[k].label])));

/** Ячейка: в пересчёте и перемещении пусто — «не считали» (null), 0 — «товара нет»; в движении пусто и 0 — одно и то же. Ошибка — undefined */
export function parseGoodsCell(s: GoodsSheet, v: string): { text: string; value: number | null } | undefined {
  if (!v.trim()) return { text: "", value: null };
  const n = parseCount(v);
  if (n === null) return undefined;
  return s === "moves" && !n ? { text: "", value: null } : { text: String(n), value: n };
}

export interface Move {
  date: string;
  kind: MoveKind;
  qty: number;
}
export interface Count {
  date: string;
  qty: number | null;
  defect: number | null;
}
export interface LedgerDay {
  date: string;
  moves: Partial<Record<MoveKind, number>>;
  /** на конец дня */
  good: number;
  defect: number;
  count: Count | null;
  /** пересчёт минус учёт; null — сравнивать не с чем (первый пересчёт) или не считали */
  goodDiff: number | null;
  defectDiff: number | null;
}

/** История товара по дням. Пересчёт — на конец дня: заменяет остаток, посчитанный по движению */
export function ledger(moves: Move[], counts: Count[]): LedgerDay[] {
  const dates = [...new Set([...moves, ...counts].map((x) => x.date))].sort();
  let good = 0;
  let defect = 0;
  let seenGood = false;
  let seenDefect = false;
  return dates.map((date) => {
    const day: LedgerDay["moves"] = {};
    for (const m of moves) {
      if (m.date !== date) continue;
      day[m.kind] = (day[m.kind] ?? 0) + m.qty;
      good += MOVES[m.kind].good * m.qty;
      defect += MOVES[m.kind].defect * m.qty;
    }
    const count = counts.find((c) => c.date === date) ?? null;
    let goodDiff: number | null = null;
    let defectDiff: number | null = null;
    if (count && count.qty !== null) {
      if (seenGood) goodDiff = count.qty - good;
      good = count.qty;
      seenGood = true;
    }
    if (count && count.defect !== null) {
      if (seenDefect) defectDiff = count.defect - defect;
      defect = count.defect;
      seenDefect = true;
    }
    return { date, moves: day, good, defect, count, goodDiff, defectDiff };
  });
}

export interface DayLine {
  date: string;
  text: string;
  /** остаток на конец дня; в этот день остаток не менялся — null */
  good: number | null;
}
/** Последние дни товара словами, новые сверху. crm — заказы СРМ до дня начала списания: их показываем, но остаток они не меняют */
export function dayLines(days: LedgerDay[], crm: { date: string; shipped: number; returned: number }[], limit = 14): DayLine[] {
  const num = (n: number) => n.toLocaleString("ru-RU");
  const dates = [...new Set([...days, ...crm].map((d) => d.date))].sort().reverse().slice(0, limit);
  return dates.map((date) => {
    const d = days.find((x) => x.date === date);
    const c = crm.find((x) => x.date === date);
    const own = d ? MOVE_KINDS.filter((k) => d.moves[k]).map((k) => `${MOVES[k].label.toLowerCase()} ${num(d.moves[k]!)}`) : [];
    if (d?.count && d.count.qty !== null) own.push(`пересчёт ${num(d.count.qty)}${d.goodDiff ? ` (${d.goodDiff > 0 ? "+" : ""}${num(d.goodDiff)})` : ""}`);
    if (d?.count && d.count.defect !== null) own.push(`брак по пересчёту ${num(d.count.defect)}`);
    const orders = c ? [c.shipped && `отправлено ${num(c.shipped)}`, c.returned && `вернулось ${num(c.returned)}`].filter(Boolean) : [];
    return { date, text: [own.join(", "), orders.length ? `по заказам СРМ: ${orders.join(", ")}` : ""].filter(Boolean).join("; "), good: d ? d.good : null };
  });
}

// ---------- перемещения ----------
export const DIRECTION = { in: "К нам", out: "От нас" } as const;
export type Direction = keyof typeof DIRECTION;
/** Подсказки названий складов — из таблицы склада */
export const PARTNERS = ["РЦ", "ВБ", "ОЗОН", "СД МСК", "Сергиев Посад"];

export interface Line {
  sent: number | null;
  received: number | null;
  defect: number | null;
}
/** Пришло минус отправлено; null — ещё не указали, сколько пришло */
export const lineDiff = (l: Line) => (l.received === null ? null : l.received - (l.sent ?? 0));
/** Отправлено, но не указано, сколько пришло: такую строку принять нельзя */
export const notReceived = <T extends Line>(lines: T[]) => lines.filter((l) => l.sent && l.received === null);

/** Как перемещение меняет остаток: к нам — в день приёмки и на столько, сколько пришло; от нас — в день отправки */
export function transferMoves(t: { direction: Direction; sentOn: string; receivedOn: string | null }, l: Line): Move[] {
  if (t.direction === "out") return l.sent ? [{ date: t.sentOn, kind: "sent", qty: l.sent }] : [];
  if (!t.receivedOn) return [];
  const out: Move[] = [];
  if (l.received) out.push({ date: t.receivedOn, kind: "income", qty: l.received });
  if (l.defect) out.push({ date: t.receivedOn, kind: "defect", qty: l.defect });
  return out;
}
