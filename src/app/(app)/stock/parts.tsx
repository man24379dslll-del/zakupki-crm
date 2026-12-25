import { fmtDateTime } from "@/lib/format";
import { cn, Empty } from "@/components/ui";
import type { StockData } from "@/lib/services/stock";

export const wk = (v: number | null) => (v === null ? "—" : v >= 100 ? "100+" : v.toLocaleString("ru-RU", { maximumFractionDigits: 1 }));

/** На сколько недель хватит: красным — пусто или меньше половины нормы, жёлтым — меньше нормы */
export function Weeks({ value, min }: { value: number | null; min: number }) {
  if (value === null)
    return (
      <span className="text-slate-400" title="За последние дни заказов с этим товаром не собирали">
        нет продаж
      </span>
    );
  return <span className={cn("font-medium", value < min / 2 ? "text-rose-600" : value < min ? "text-amber-700" : "text-emerald-700")}>{wk(value)} нед.</span>;
}

export function reportInfo(d: StockData) {
  const days = d.snapshot.salesDays ? ` · расход — выкупленное за ${d.snapshot.salesDays} дн.` : "";
  if (d.snapshot.at) return `Остатки на конец дня ${d.snapshot.at.split("-").reverse().join(".")} по данным СРМ · расход — выкупленное за ${d.snapshot.salesDays} дн. по этот день · товар в пути на прошлую дату не показывается`;
  if (d.snapshot.source === "file") return `Отчёт из Excel, загружен ${fmtDateTime(d.snapshot.createdAt)}${days}`;
  return `Данные из СРМ на ${fmtDateTime(d.snapshot.createdAt)}${days}`;
}

export const TestBadge = () => <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 align-middle text-xs font-medium text-amber-800">тест</span>;

export const NoReport = () => <Empty>Данных из СРМ пока нет. Откройте «Остатки»: программа заберёт их сама.</Empty>;

export const cellClass = "w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-right text-sm tabular-nums focus:border-brand-500 focus:outline-none disabled:bg-slate-50";
/** Число недель для поля ввода: «2.5» → «2,5», пусто — действует общая норма */
export const weeksInput = (v: string | number | null) => (v === null ? "" : String(Number(v)).replace(".", ","));
