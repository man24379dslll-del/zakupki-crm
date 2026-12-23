import { today } from "@/lib/format";
import { normKey } from "@/lib/normalize";
import type { TurnoverRow } from "@/lib/services/goods";
import { MOVE_KINDS } from "@/lib/warehouse/goods";
import { isDate } from "@/lib/warehouse/month";

export const SHOW = { "": "Есть остаток или движение", all: "Все товары", minus: "Остаток меньше нуля", defect: "Есть брак", uncounted: "Ещё не считали" } as const;

/** Период: по умолчанию с начала месяца по сегодня */
export function period(from: string, to: string) {
  const now = today();
  const end = isDate(to) && to <= now ? to : now;
  const start = isDate(from) && from <= end ? from : `${end.slice(0, 7)}-01`;
  return { from: start, to: end };
}

/** Одни и те же фильтры для страницы и для Excel */
export function filterRows(rows: TurnoverRow[], f: { q: string; category: string; channel: string; show: string }) {
  const words = normKey(f.q).split(" ").filter(Boolean);
  return rows.filter((r) => {
    if (words.some((w) => !r.g.key.includes(w)) || (f.category && r.g.category !== f.category) || (f.channel && r.g.channel !== f.channel)) return false;
    const live = !!r.end.good || !!r.end.defect || !!r.start.good || !!r.start.defect || !!r.coming || MOVE_KINDS.some((k) => r.moves[k]);
    if (f.show === "all") return r.g.isActive || live;
    if (f.show === "minus") return r.end.good < 0 || r.end.defect < 0;
    if (f.show === "defect") return r.end.defect !== 0;
    if (f.show === "uncounted") return r.g.isActive && !r.end.countedOn;
    return live;
  });
}
