/** Учёт товара на складе Балашихи. Чистые функции, покрыты тестами */
import { parseCount } from "./month";

export type GoodsSheet = "moves" | "count";

/**
 * Виды движения. good и defect — как меняются годный остаток и брак на складе.
 * «В брак» — товар остался на складе, но продавать его нельзя; «Списан брак» — его выбросили или вернули поставщику.
 */
export const MOVES = {
  income: { label: "Приход", good: 1, defect: 0 },
  returned: { label: "Возвраты", good: 1, defect: 0 },
  shipped: { label: "Отгружено", good: -1, defect: 0 },
  sent: { label: "На др. склады", good: -1, defect: 0 },
  defect: { label: "В брак", good: -1, defect: 1 },
  scrapped: { label: "Списан брак", good: 0, defect: -1 },
} as const;
export type MoveKind = keyof typeof MOVES;
export const MOVE_KINDS = Object.keys(MOVES) as MoveKind[];

export const COUNTS = { qty: "Годный, шт.", defect: "Брак, шт." } as const;
export type CountField = keyof typeof COUNTS;
export const COUNT_FIELDS = Object.keys(COUNTS) as CountField[];

export const fieldsOf = (s: GoodsSheet): Record<string, string> => (s === "count" ? COUNTS : Object.fromEntries(MOVE_KINDS.map((k) => [k, MOVES[k].label])));

/** Ячейка: в пересчёте пусто — «не считали» (null), 0 — «товара нет»; в движении пусто и 0 — одно и то же. Ошибка — undefined */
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
