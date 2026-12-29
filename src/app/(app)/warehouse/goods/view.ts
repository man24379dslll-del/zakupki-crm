import { addDays, fmtQty, today } from "@/lib/format";
import { normKey } from "@/lib/normalize";
import type { StockRow } from "@/lib/services/crm-sync";
import type { TurnoverRow } from "@/lib/services/goods";
import { inGroup } from "@/lib/warehouse/channels";
import { MOVE_KINDS } from "@/lib/warehouse/goods";
import { isDate } from "@/lib/warehouse/month";

export const SHOW = { "": "Есть остаток или движение", all: "Все товары", minus: "Остаток меньше нуля", defect: "Есть брак", uncounted: "Ещё не считали" } as const;

/** Период: по умолчанию последние 7 дней */
export function period(from: string, to: string) {
  const now = today();
  const end = isDate(to) && to <= now ? to : now;
  const start = isDate(from) && from <= end ? from : addDays(end, -6);
  return { from: start, to: end };
}

/** Вкладка «Заказы»: по умолчанию сегодня */
export const orderPeriod = (from: string, to: string) => period(from || (to ? "" : today()), to);

/** Одни и те же фильтры для страницы и для Excel */
export function filterRows<T extends TurnoverRow & { crm: { shipped: number; returned: number } }>(rows: T[], f: { q: string; category: string; channel: string; line: string; show: string }) {
  const words = normKey(f.q).split(" ").filter(Boolean);
  return rows.filter((r) => {
    if (words.some((w) => !r.g.key.includes(w)) || (f.category && r.g.category !== f.category) || !inGroup(r.g, f)) return false;
    const live = !!r.end.good || !!r.end.defect || !!r.start.good || !!r.start.defect || !!r.coming || !!r.crm.shipped || !!r.crm.returned || MOVE_KINDS.some((k) => r.moves[k]);
    if (f.show === "all") return r.g.isActive || live;
    if (f.show === "minus") return r.end.good < 0 || r.end.defect < 0;
    if (f.show === "defect") return r.end.defect !== 0;
    if (f.show === "uncounted") return r.g.isActive && !r.end.countedOn;
    return live;
  });
}

/** Меньше десяти в день — с десятыми: 0,4 и 0 это разный товар */
export const perDayText = (n: number) => (Math.abs(n) >= 9.95 ? fmtQty(Math.round(n)) : fmtQty(Math.round(n * 10) / 10));
export const STATE = { low: { label: "мало", tone: "red" }, ok: { label: "в норме", tone: "green" }, high: { label: "много", tone: "amber" }, still: { label: "не расходуется", tone: undefined } } as const;
/** Кнопки над вкладкой «Запас» */
export const STOCK_SHOW: Record<string, { label: string; is: (r: StockRow) => boolean }> = {
  "": { label: "Все", is: () => true },
  low: { label: "Мало", is: (r) => r.state === "low" },
  ok: { label: "В норме", is: (r) => r.state === "ok" },
  high: { label: "Много", is: (r) => r.state === "high" },
  up: { label: "Спрос растёт", is: (r) => r.trend === "up" },
  down: { label: "Спрос падает", is: (r) => r.trend === "down" },
  still: { label: "Не расходуется", is: (r) => r.state === "still" && !!r.good },
};
export function filterStock(rows: StockRow[], f: { q: string; category: string; channel: string; line: string; show: string }) {
  const words = normKey(f.q).split(" ").filter(Boolean);
  const show = STOCK_SHOW[f.show] ?? STOCK_SHOW[""];
  return rows.filter((r) => words.every((w) => r.g.key.includes(w)) && (!f.category || normKey(r.g.category ?? "") === normKey(f.category)) && inGroup(r.g, f) && show.is(r));
}
