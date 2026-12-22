"use client";
import { useMemo, useRef, useState } from "react";
import { btnClass, cn } from "@/components/ui";
import { Combobox } from "@/components/combobox";

export interface WriteoffItem {
  name: string;
  qty: number | null;
  cost: number | null;
  reason: string;
}
interface Row extends Omit<WriteoffItem, "qty" | "cost"> {
  k: number;
  qty: string;
  cost: string;
}
const input = "w-full rounded-lg border border-slate-300 px-2 py-2 text-sm focus:border-brand-500 focus:outline-none";
const grid = "sm:grid-cols-[minmax(0,4fr)_6rem_8rem_minmax(0,2fr)_auto]";
const num = (s: string) => {
  const v = Number(s.replace(/\s/g, "").replace(",", "."));
  return s.trim() && Number.isFinite(v) ? v : null;
};

/** Строки акта списания: товар, сколько, цена (пусто — возьмётся из СРМ), причина */
export function WriteoffItems({ goods, initial, reasons }: { goods: string[]; initial: WriteoffItem[]; reasons: readonly string[] }) {
  const next = useRef(0);
  const make = (i?: WriteoffItem): Row => ({
    k: next.current++,
    name: i?.name ?? "",
    qty: i?.qty ? String(i.qty) : "",
    cost: i?.cost !== null && i?.cost !== undefined ? String(i.cost).replace(".", ",") : "",
    reason: i?.reason ?? "",
  });
  const [rows, setRows] = useState<Row[]>(() => (initial.length ? initial.map((x) => make(x)) : [make(), make()]));
  const options = useMemo(() => goods.map((g) => ({ value: g, label: g })), [goods]);
  const set = (k: number, p: Partial<Row>) => setRows((x) => x.map((r) => (r.k === k ? { ...r, ...p } : r)));
  const sum = rows.reduce((a, r) => a + (num(r.qty) ?? 0) * (num(r.cost) ?? 0), 0);
  return (
    <div>
      <datalist id="writeoff-reasons">
        {reasons.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <div className={cn("hidden gap-2 px-1 pb-1 text-xs font-medium text-slate-500 sm:grid", grid)}>
        <div>Товар</div>
        <div>Штук</div>
        <div>Цена, ₽</div>
        <div>Причина списания</div>
        <div className="w-12" />
      </div>
      <div className="space-y-2">
        {rows.map((r) => (
          <div key={r.k} className={cn("grid grid-cols-2 gap-2 rounded-lg border border-slate-100 p-2 sm:border-0 sm:p-0", grid)}>
            <Combobox name="w_name" free options={options} defaultValue={r.name} onPick={(v) => set(r.k, { name: v })} placeholder="Товар" className="col-span-2 sm:col-span-1" inputClassName="py-2" />
            <input name="w_qty" aria-label="Штук" inputMode="numeric" placeholder="Шт." value={r.qty} onChange={(e) => set(r.k, { qty: e.target.value })} className={input} />
            <input
              name="w_cost"
              aria-label="Цена"
              inputMode="decimal"
              placeholder="авто"
              title="Себестоимость за штуку. Пусто — программа возьмёт из закупок или из СРМ"
              value={r.cost}
              onChange={(e) => set(r.k, { cost: e.target.value })}
              className={input}
            />
            <input
              name="w_reason"
              aria-label="Причина"
              list="writeoff-reasons"
              placeholder="Бой, брак, просрочка…"
              value={r.reason}
              onChange={(e) => set(r.k, { reason: e.target.value })}
              className={cn(input, "col-span-2 sm:col-span-1")}
            />
            <button type="button" className="w-12 text-sm text-slate-400 hover:text-rose-600" onClick={() => setRows((x) => x.filter((y) => y.k !== r.k))}>
              Убрать
            </button>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <button type="button" className={btnClass("secondary", "sm")} onClick={() => setRows((x) => [...x, make()])}>
          + Добавить товар
        </button>
        <div className="text-sm text-slate-600">
          Итого: <b className="tabular-nums">{sum.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₽</b>
          <span className="text-xs text-slate-400"> (без строк без цены)</span>
        </div>
      </div>
    </div>
  );
}
