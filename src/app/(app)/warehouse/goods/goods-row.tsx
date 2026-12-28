"use client";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/components/ui";
import { goodsDaysAction } from "./actions";

type Days = Awaited<ReturnType<typeof goodsDaysAction>>;

/** Строка товара: нажали — под ней последние дни. Дни читаются при открытии: в списке сотни товаров */
export function GoodsRow({ id, name, extra, cells }: { id: string; name: string; extra?: ReactNode; cells: ReactNode[] }) {
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState<Days | "wait">("wait");
  const toggle = async () => {
    setOpen(!open);
    if (open) return;
    setDays("wait");
    setDays(await goodsDaysAction(id).catch(() => null));
  };
  return (
    <>
      <tr className={cn("hover:bg-slate-50", open && "bg-slate-50")}>
        <td className="min-w-56 max-w-sm border-b border-slate-100 px-3 py-2 align-top text-slate-700">
          <button type="button" onClick={toggle} aria-expanded={open} className="text-left font-medium text-brand-700 hover:underline">
            <span aria-hidden className={cn("mr-1.5 inline-block text-slate-400 transition", open && "rotate-90")}>▸</span>
            {name}
          </button>{" "}
          {extra}
        </td>
        {cells.map((c, i) => (
          <td key={i} className="whitespace-nowrap border-b border-slate-100 px-3 py-2 text-right align-top tabular-nums text-slate-700">{c}</td>
        ))}
      </tr>
      {open && (
        <tr>
          <td colSpan={cells.length + 1} className="border-b border-slate-200 bg-slate-50 px-3 pb-3 pt-1 text-sm text-slate-600">
            <div aria-live="polite">
              {days === "wait" ? "Загружается…" : days === null ? "Не удалось загрузить. Закройте строку и откройте снова." : (
                <>
                  {days.lines.length ? (
                    <ul className="space-y-0.5">
                      {days.lines.map((l) => (
                        <li key={l.day}>
                          <span className="inline-block w-20 tabular-nums text-slate-500">{l.day}</span> {l.text}
                          {l.good !== null && <span className="text-slate-500"> → остаток {l.good}</span>}
                        </li>
                      ))}
                    </ul>
                  ) : <p>Движения и пересчётов ещё не было.</p>}
                  <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                    <span>Последний пересчёт: {days.counted ?? "не было"}</span>
                    <Link href={`/warehouse/goods/p/${id}`} className="font-medium text-brand-700 hover:underline">Вся история</Link>
                  </p>
                </>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
