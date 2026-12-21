"use client";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { btnClass, cn } from "@/components/ui";
import { Combobox } from "@/components/combobox";

export interface EditorItem {
  name: string;
  box: number | null;
  qty: number | null;
  shelf: string | null;
  note?: string | null;
}
interface Row {
  k: number;
  name: string;
  box: string;
  boxes: string;
  qty: string;
  shelf: string;
  note: string;
}

const n = (s: string) => {
  const v = Number(s.replace(/\s/g, "").replace(",", "."));
  return s.trim() && Number.isFinite(v) ? v : null;
};
const show = (v: number) => String(Math.round(v * 100) / 100).replace(".", ",");
const toBoxes = (qty: string, box: string) => {
  const q = n(qty);
  const b = n(box);
  return q !== null && b ? show(q / b) : "";
};
const input = "w-full rounded-lg border border-slate-300 px-2 py-2 text-sm focus:border-brand-500 focus:outline-none";
const grid = "sm:grid-cols-[minmax(0,4fr)_5rem_5rem_6rem_6.5rem_minmax(0,1.8fr)_auto]";

/** На телефоне над полем — подпись; на широком экране её заменяет шапка таблицы */
const Cell = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="block">
    <span className="mb-0.5 block text-xs text-slate-500 sm:hidden">{label}</span>
    {children}
  </label>
);

/** Строки накладной: коробки и штуки связаны — меняете одно, второе пересчитывается */
export function InvoiceItems({ goods, initial, shelves }: { goods: { name: string; box: number | null; shelf: string | null }[]; initial: EditorItem[]; shelves: string[] }) {
  const next = useRef(0);
  const make = (i?: EditorItem): Row => {
    const box = i?.box ? String(i.box) : "";
    const qty = i?.qty ? String(i.qty) : "";
    return { k: next.current++, name: i?.name ?? "", box, qty, boxes: toBoxes(qty, box), shelf: i?.shelf ?? "", note: i?.note ?? "" };
  };
  const [rows, setRows] = useState<Row[]>(() => (initial.length ? initial.map((x) => make(x)) : [make(), make(), make()]));
  const byName = useMemo(() => new Map(goods.map((g) => [g.name, g])), [goods]);
  const options = useMemo(() => goods.map((g) => ({ value: g.name, label: g.name, hint: g.box ? `${g.box} шт. в кор.` : null })), [goods]);
  const set = (k: number, f: (r: Row) => Partial<Row>) => setRows((x) => x.map((r) => (r.k === k ? { ...r, ...f(r) } : r)));
  const pick = (k: number, name: string) => {
    const g = byName.get(name);
    set(k, (r) => {
      // тот же товар (просто щёлкнули по полю) — исправленные вручную коробку и срок не сбрасываем
      if (r.name === name) return {};
      if (!g) return { name };
      const box = g.box ? String(g.box) : "";
      return { name, box, shelf: g.shelf ?? "", boxes: toBoxes(r.qty, box) };
    });
  };
  const boxes = rows.reduce((a, r) => a + (n(r.boxes) ?? 0), 0);
  const qty = rows.reduce((a, r) => a + (n(r.qty) ?? 0), 0);
  return (
    <div>
      <datalist id="shelf-options">
        {shelves.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <div className={cn("hidden gap-2 px-1 pb-1 text-xs font-medium text-slate-500 sm:grid", grid)}>
        <div>Товар</div>
        <div>В коробке</div>
        <div>Коробок</div>
        <div>Штук</div>
        <div>Срок годности</div>
        <div>Примечание</div>
        <div className="w-12" />
      </div>
      <div className="space-y-2">
        {rows.map((r) => {
          const part = (n(r.boxes) ?? 0) % 1 !== 0;
          return (
            <div key={r.k} className={cn("grid grid-cols-3 gap-2 rounded-lg border border-slate-100 p-2 sm:border-0 sm:p-0", grid)}>
              <Combobox name="it_name" free options={options} defaultValue={r.name} onPick={(v) => pick(r.k, v)} placeholder="Товар из списка или новый" className="col-span-3 sm:col-span-1" inputClassName="py-2" />
              <Cell label="В коробке">
                <input name="it_box" aria-label="В коробке" inputMode="numeric" placeholder="В кор." value={r.box} onChange={(e) => { const box = e.target.value; set(r.k, (x) => ({ box, boxes: toBoxes(x.qty, box) })); }} className={input} />
              </Cell>
              <Cell label="Коробок">
                <input
                aria-label="Коробок"
                inputMode="decimal"
                placeholder="Кор."
                value={r.boxes}
                disabled={!n(r.box)}
                title={n(r.box) ? undefined : "Укажите, сколько штук в коробке"}
                onChange={(e) => {
                  const v = e.target.value;
                  set(r.k, (x) => {
                    const q = n(v);
                    return { boxes: v, qty: q === null ? "" : String(Math.round(q * (n(x.box) ?? 0))) };
                  });
                }}
                className={cn(input, "disabled:bg-slate-50", part && "border-amber-400 bg-amber-50")}
              />
              </Cell>
              <Cell label="Штук">
                <input name="it_qty" aria-label="Штук" inputMode="numeric" placeholder="Шт." value={r.qty} onChange={(e) => { const q = e.target.value; set(r.k, (x) => ({ qty: q, boxes: toBoxes(q, x.box) })); }} className={input} />
              </Cell>
              <Cell label="Срок годности">
                <input name="it_shelf" aria-label="Срок годности" list="shelf-options" placeholder="Срок" value={r.shelf} onChange={(e) => { const shelf = e.target.value; set(r.k, () => ({ shelf })); }} className={input} />
              </Cell>
              <Cell label="Примечание">
                <input name="it_note" aria-label="Примечание к товару" placeholder="Примечание" value={r.note} onChange={(e) => { const note = e.target.value; set(r.k, () => ({ note })); }} className={input} />
              </Cell>
              <button type="button" className="w-12 self-end py-2 text-sm text-slate-400 sm:self-auto hover:text-rose-600" onClick={() => setRows((x) => x.filter((y) => y.k !== r.k))}>
                Убрать
              </button>
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <button type="button" className={btnClass("secondary", "sm")} onClick={() => setRows((x) => [...x, make()])}>
          + Добавить товар
        </button>
        <div className="text-sm text-slate-600">
          Итого: <b className="tabular-nums">{boxes.toLocaleString("ru-RU", { maximumFractionDigits: 2 })}</b> кор., <b className="tabular-nums">{qty.toLocaleString("ru-RU")}</b> шт.
        </div>
      </div>
    </div>
  );
}
