"use client";
import { useMemo, useState } from "react";
import { Field, Input, inputClass } from "@/components/ui";
import { CHANNEL_LABEL, DIRECTION_LABEL, sumMoney, type Channel, type Direction } from "@/lib/fin/rules";
import { fmtDate, fmtMoney } from "@/lib/format";

/** Приход или расход — и статьи только этого вида */
export function DirectionArticle({ articles, direction, articleId, dueOn, isNew }: { articles: { id: string; name: string; direction: Direction }[]; direction: Direction; articleId?: string; dueOn: string; isNew: boolean }) {
  const [dir, setDir] = useState<Direction>(direction);
  return (
    <>
      <div>
        <span className="mb-1 block text-xs font-medium text-slate-600">Вид <span className="text-rose-500">*</span></span>
        <div className="flex gap-4 py-2 text-sm">
          {(["OUT", "IN"] as const).map((d) => (
            <label key={d} className="flex items-center gap-1.5"><input type="radio" name="direction" value={d} checked={dir === d} onChange={() => setDir(d)} />{DIRECTION_LABEL[d]}</label>
          ))}
        </div>
      </div>
      <Field label="Статья" required>
        <select key={dir} name="articleId" required defaultValue={dir === direction ? (articleId ?? "") : ""} className={inputClass}>
          <option value="">Выберите</option>
          {articles.filter((a) => a.direction === dir).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </Field>
      <Field label={dir === "IN" ? "Когда получили" : "Когда нужно оплатить"} required hint={isNew && dir === "IN" ? "После согласования деньги появятся в кассе этим днём" : undefined}>
        <Input type="date" name="dueOn" required defaultValue={dueOn} />
      </Field>
    </>
  );
}

export interface PickOrder {
  id: number;
  channel: Channel;
  day: string;
  city: string;
  amount: number | null;
}
/** Список заказов с галочками; итог виден сразу и уходит в форме для сверки */
export function OrdersPick({ orders }: { orders: PickOrder[] }) {
  const able = useMemo(() => orders.filter((o) => o.amount !== null), [orders]);
  const [on, setOn] = useState(() => new Set<number>());
  const [q, setQ] = useState("");
  const shown = orders.filter((o) => !q.trim() || `${o.id} ${o.city}`.toLowerCase().includes(q.trim().toLowerCase()));
  const sum = sumMoney(able.filter((o) => on.has(o.id)).map((o) => o.amount));
  const flip = (ids: number[], v: boolean) => setOn((was) => { const s = new Set(was); for (const i of ids) if (v) s.add(i); else s.delete(i); return s; });
  const free = shown.filter((o) => o.amount !== null).map((o) => o.id);
  const all = free.length > 0 && free.every((i) => on.has(i));
  return (
    <>
      <input type="hidden" name="sum" value={sum} />
      {[...on].map((i) => <input key={i} type="hidden" name="order" value={i} />)}
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} placeholder="Номер заказа или город" aria-label="Найти заказ" className="w-56 rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={all} onChange={(e) => flip(free, e.target.checked)} />Выбрать все</label>
        <span className="ml-auto text-sm text-slate-600">Выбрано {on.size}: <b className="text-slate-900">{fmtMoney(sum, 2)}</b></span>
      </div>
      <div className="max-h-96 overflow-auto rounded-lg border border-slate-200">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-500"><tr><th className="w-8 px-3 py-2" /><th className="px-3 py-2">Заказ</th><th className="px-3 py-2">Доставлен</th><th className="px-3 py-2">Город</th><th className="px-3 py-2">Канал</th><th className="px-3 py-2 text-right">Сумма</th></tr></thead>
          <tbody>
            {shown.map((o) => (
              <tr key={o.id} className="border-t border-slate-100 hover:bg-slate-50">
                <td className="px-3 py-1.5"><input type="checkbox" aria-label={`Заказ ${o.id}`} disabled={o.amount === null} checked={on.has(o.id)} onChange={(e) => flip([o.id], e.target.checked)} /></td>
                <td className="px-3 py-1.5 tabular-nums">{o.id}</td>
                <td className="px-3 py-1.5">{fmtDate(o.day)}</td>
                <td className="px-3 py-1.5">{o.city || "—"}</td>
                <td className="px-3 py-1.5">{CHANNEL_LABEL[o.channel]}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{o.amount === null ? <span className="text-amber-700">нет в СРМ</span> : fmtMoney(o.amount, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
