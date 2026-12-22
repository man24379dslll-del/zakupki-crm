/** Что показывать в «Остатках»: сейчас, на конец выбранного дня или движение за период. Параметры — в адресе страницы */
export type StockView = { mode: "now" } | { mode: "date"; date: string } | { mode: "period"; from: string; to: string };

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const valid = (v: string) => ISO.test(v) && !Number.isNaN(Date.parse(v + "T00:00:00Z")) && new Date(v + "T00:00:00Z").toISOString().slice(0, 10) === v;
/** СРМ отдаёт движение не больше чем за 366 дней */
export const MAX_PERIOD_DAYS = 366;

export function parseView(p: { date?: string; from?: string; to?: string }, today: string): { view: StockView; error?: string } {
  const now = { view: { mode: "now" as const } };
  const from = p.from?.trim() ?? "";
  const to = p.to?.trim() || (from ? today : "");
  if (from || to) {
    if (!from) return { ...now, error: "Укажите начало периода" };
    if (!valid(from) || !valid(to)) return { ...now, error: "Неверная дата" };
    if (to > today) return { ...now, error: "Период не может заканчиваться в будущем" };
    if (from > to) return { ...now, error: "Начало периода позже конца" };
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
    if (days > MAX_PERIOD_DAYS) return { ...now, error: `Период больше ${MAX_PERIOD_DAYS} дней` };
    return { view: { mode: "period", from, to } };
  }
  const date = p.date?.trim() ?? "";
  if (!date || date === today) return now;
  if (!valid(date)) return { ...now, error: "Неверная дата" };
  if (date > today) return { ...now, error: "Дата не может быть в будущем" };
  return { view: { mode: "date", date } };
}

/** Параметры адреса для выбранного вида: добавляются к ссылкам, чтобы при переходах дата не терялась */
export function viewQuery(v: StockView): string {
  if (v.mode === "date") return `date=${v.date}`;
  if (v.mode === "period") return `from=${v.from}&to=${v.to}`;
  return "";
}
export function withView(href: string, v: StockView): string {
  const q = viewQuery(v);
  return q ? `${href}${href.includes("?") ? "&" : "?"}${q}` : href;
}

const ru = (iso: string) => iso.split("-").reverse().join(".");
export function viewTitle(v: StockView): string {
  if (v.mode === "date") return `на конец дня ${ru(v.date)}`;
  if (v.mode === "period") return v.from === v.to ? `за ${ru(v.from)}` : `с ${ru(v.from)} по ${ru(v.to)}`;
  return "сейчас";
}
