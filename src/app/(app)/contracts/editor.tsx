"use client";
import { useMemo, useRef, useState } from "react";
import { Combobox, type ComboOption } from "@/components/combobox";
import { btnClass, cn, Field, Input, inputClass } from "@/components/ui";
import { monthLabel, monthWeeks, stagePayments, type Stage } from "@/lib/contracts";
import { addMonths, fmtDate, fmtMoney, fmtQty } from "@/lib/format";

/** Месяц графика: количество и начало каждой недели. Пустая клетка — недели в графике нет, 0 — объём отменён */
type Month = { month: string; qty: string[]; start: string[] };
type Row = { k: number; productId: string; price: string; advancePercent: string; advanceDue: string; restDays: string; months: Month[] };

const n = (s: string) => {
  const v = Number(s.replace(/\s/g, "").replace(",", "."));
  return s.trim() && Number.isFinite(v) ? v : null;
};
const str = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));
const emptyMonth = (month: string): Month => ({ month, qty: monthWeeks(month).map(() => ""), start: monthWeeks(month) });

function toMonths(s: Pick<Stage, "weeks">): Month[] {
  const out = new Map<string, Month>();
  for (const w of s.weeks) {
    const m = out.get(w.month) ?? emptyMonth(w.month);
    m.qty[w.week - 1] = str(w.qty);
    m.start[w.week - 1] = w.start;
    out.set(w.month, m);
  }
  return [...out.values()].sort((a, b) => a.month.localeCompare(b.month));
}

/**
 * Условия договора: товар, цена, аванс и график «месяцы × недели». В форму уходит st_product (по одному на блок)
 * и stages — остальное в JSON; проверка — на сервере (contracts/actions.ts).
 */
export function StagesEditor({ products, initial, firstMonth, amendment, canCreate }: { products: ComboOption[]; initial: Stage[]; firstMonth: string; amendment: boolean; canCreate: boolean }) {
  const key = useRef(0);
  const fresh = (productId = "", price = "", month = firstMonth): Row => ({ k: key.current++, productId, price, advancePercent: "", advanceDue: "", restDays: "", months: [emptyMonth(month)] });
  const [rows, setRows] = useState<Row[]>(() =>
    initial.map((s) => ({ k: key.current++, productId: s.productId, price: str(s.price), advancePercent: s.advancePercent ? str(s.advancePercent) : "", advanceDue: s.advanceDue ?? "", restDays: s.restDays ? str(s.restDays) : "", months: s.weeks.length ? toMonths(s) : [emptyMonth(firstMonth)] })),
  );
  const patch = (k: number, p: Partial<Row>) => setRows((x) => x.map((r) => (r.k === k ? { ...r, ...p } : r)));
  const json = JSON.stringify(
    rows.map(({ price, advancePercent, advanceDue, restDays, months }) => ({
      price, advancePercent, advanceDue, restDays,
      weeks: months.flatMap((m) => m.qty.flatMap((q, i) => (q.trim() ? [{ month: m.month, week: i + 1, start: m.start[i], qty: q }] : []))),
    })),
  );
  const last = rows.at(-1);
  return (
    <>
    <input type="hidden" name="stages" value={json} />
    <div className="space-y-4">
      {rows.map((r, i) => (
        <StageCard key={r.k} r={r} index={i} products={products} canCreate={canCreate} onChange={(p) => patch(r.k, p)} onRemove={() => setRows((x) => x.filter((y) => y.k !== r.k))} />
      ))}
      {rows.length === 0 && <p className="text-sm text-slate-500">Условия не заполнены. Договор сохранится как документ: без графика, платежей и напоминаний о них.</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={btnClass("secondary", "sm")}
          onClick={() => setRows((x) => [...x, fresh(last?.productId, last?.price, last?.months.length ? addMonths(last.months.at(-1)!.month, 1) : firstMonth)])}
        >
          + {rows.length ? "Ещё условия" : "Добавить условия"}
        </button>
        <span className="text-xs text-slate-500">Другой товар, другая цена или другой аванс — отдельным блоком.</span>
      </div>
      {amendment && rows.length > 0 && (
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
          Месяц из этого доп. соглашения заменяет такой же месяц в договоре целиком. Месяцы, которых здесь нет, остаются прежними. Чтобы отменить объём месяца, поставьте в нём 0.
        </p>
      )}
    </div>
    </>
  );
}

function StageCard({ r, index, products, canCreate, onChange, onRemove }: { r: Row; index: number; products: ComboOption[]; canCreate: boolean; onChange: (p: Partial<Row>) => void; onRemove: () => void }) {
  const [shift, setShift] = useState(() => r.months.some((m) => m.start.some((d, i) => d !== monthWeeks(m.month)[i])));
  const price = n(r.price);
  const pct = n(r.advancePercent) ?? 0;
  const weeks = r.months.flatMap((m) => m.qty.map((q, i) => ({ month: m.month, week: i + 1, start: m.start[i], qty: n(q) ?? 0 })).filter((w) => w.qty > 0));
  const total = weeks.reduce((s, w) => s + w.qty, 0);
  const pays = stagePayments({ product: "", price, advancePercent: pct, advanceDue: r.advanceDue || null, restDays: 0, weeks });
  const advance = pays.find((p) => p.kind === "advance")?.amount ?? 0;
  const cols = Math.max(4, ...r.months.map((m) => m.qty.length));
  const months = useMemo(() => {
    const now = `${new Date().getFullYear()}-01-01`;
    const xs = new Set(Array.from({ length: 60 }, (_, i) => addMonths(now, i - 24)));
    for (const m of r.months) xs.add(m.month);
    return [...xs].sort();
  }, [r.months]);
  const setMonth = (i: number, m: Partial<Month>) => onChange({ months: r.months.map((x, j) => (j === i ? { ...x, ...m } : x)) });
  const addMonth = () => {
    // чаще всего месяцы одинаковые — переносим числа предыдущего, их остаётся поправить
    const prev = r.months.at(-1);
    const next = emptyMonth(prev ? addMonths(prev.month, 1) : months[24]);
    if (prev) next.qty = next.qty.map((_, i) => prev.qty[i] ?? "");
    onChange({ months: [...r.months, next] });
  };
  return (
    <div className="rounded-xl border border-slate-200 p-3 sm:p-4" data-stage={index}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-800">Условия {index + 1}</h3>
        <button type="button" className="text-xs text-slate-500 hover:text-rose-600" onClick={onRemove}>Убрать</button>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        {/* div, а не label: иначе нажатие на пункт списка снова открывает его */}
        <div className="col-span-2">
          <div className="mb-1 text-xs font-medium text-slate-600">Товар <span className="text-rose-500">*</span></div>
          <Combobox name="st_product" options={products} defaultValue={r.productId} placeholder="Начните вводить название" createPrefix={canCreate ? "new:" : undefined} createLabel="Новый товар" onPick={(v) => onChange({ productId: v })} inputClassName="py-2" />
        </div>
        <Field label="Цена за ед., ₽">
          <Input inputMode="decimal" value={r.price} onChange={(e) => onChange({ price: e.target.value })} data-f="price" />
        </Field>
        <Field label="Аванс, %">
          <Input inputMode="decimal" value={r.advancePercent} placeholder="0" onChange={(e) => onChange({ advancePercent: e.target.value })} data-f="pct" />
        </Field>
        <Field label="Аванс до">
          <Input type="date" value={r.advanceDue} disabled={!pct} onChange={(e) => onChange({ advanceDue: e.target.value })} data-f="due" />
        </Field>
        <Field label="Остаток: отсрочка, дней">
          <Input inputMode="numeric" value={r.restDays} placeholder="0" onChange={(e) => onChange({ restDays: e.target.value })} data-f="rest" />
        </Field>
      </div>
      <p className="mt-1 text-xs text-slate-500">Остаток платится по неделям: в первый рабочий день недели поставки или позже, если есть отсрочка.</p>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[560px] border-collapse text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500">
              <th className="w-40 py-1 pr-2 font-medium">Месяц</th>
              {Array.from({ length: cols }, (_, i) => <th key={i} className="px-1 py-1 font-medium">{i + 1}-я неделя</th>)}
              <th className="px-2 py-1 text-right font-medium">За месяц</th>
              <th className="w-6" />
            </tr>
          </thead>
          <tbody>
            {r.months.map((m, mi) => {
              const sum = m.qty.reduce((s, q) => s + (n(q) ?? 0), 0);
              const twice = r.months.some((x, j) => j < mi && x.month === m.month);
              return (
                <tr key={mi} className="align-top">
                  <td className="py-1 pr-2">
                    <select value={m.month} aria-label="Месяц" className={cn(inputClass, "px-2 py-1.5", twice && "border-rose-400")} onChange={(e) => { const x = emptyMonth(e.target.value); setMonth(mi, { ...x, qty: x.qty.map((_, i) => m.qty[i] ?? "") }); }}>
                      {months.map((x) => <option key={x} value={x}>{monthLabel(x)}</option>)}
                    </select>
                    {twice && <div className="mt-0.5 text-xs text-rose-600">уже есть выше</div>}
                  </td>
                  {Array.from({ length: cols }, (_, i) => (
                    <td key={i} className="px-1 py-1">
                      {i < m.qty.length && (
                        <>
                          <input
                            inputMode="decimal"
                            aria-label={`${monthLabel(m.month)}, ${i + 1}-я неделя`}
                            value={m.qty[i]}
                            onChange={(e) => setMonth(mi, { qty: m.qty.map((q, j) => (j === i ? e.target.value : q)) })}
                            className={cn(inputClass, "px-2 py-1.5 text-right tabular-nums", m.qty[i].trim() && n(m.qty[i]) === null && "border-rose-400")}
                          />
                          {shift ? (
                            <input type="date" aria-label="Начало недели" value={m.start[i]} onChange={(e) => setMonth(mi, { start: m.start.map((d, j) => (j === i ? e.target.value : d)) })} className="mt-1 w-full rounded border border-slate-200 px-1 py-0.5 text-xs text-slate-600" />
                          ) : (
                            <div className="mt-0.5 text-center text-[11px] text-slate-400">с {fmtDate(m.start[i]).slice(0, 5)}</div>
                          )}
                        </>
                      )}
                    </td>
                  ))}
                  <td className="px-2 py-2.5 text-right font-medium tabular-nums text-slate-800">{fmtQty(sum)}</td>
                  <td className="py-2.5">
                    <button type="button" aria-label={`Убрать ${monthLabel(m.month)}`} className="text-slate-400 hover:text-rose-600" onClick={() => onChange({ months: r.months.filter((_, j) => j !== mi) })}>✕</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button type="button" className={btnClass("secondary", "sm")} onClick={addMonth}>+ Следующий месяц</button>
        <button type="button" className="text-xs font-medium text-brand-700 hover:underline" onClick={() => { if (shift) onChange({ months: r.months.map((m) => ({ ...m, start: monthWeeks(m.month) })) }); setShift(!shift); }}>
          {shift ? "Вернуть недели с понедельника" : "Сдвинуть даты недель"}
        </button>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm sm:grid-cols-4" data-totals>
        <Total label="Количество" value={fmtQty(total)} />
        <Total label="Сумма" value={price === null ? "нет цены" : fmtMoney(total * price)} />
        <Total label="Аванс" value={price === null ? "—" : fmtMoney(advance)} />
        <Total label="Остаток по неделям" value={price === null ? "—" : fmtMoney(total * price - advance)} />
      </div>
      <p className="mt-1 text-xs text-slate-500">Сверьте итоги с договором: если они совпали, условия внесены верно.</p>
    </div>
  );
}

const Total = ({ label, value }: { label: string; value: string }) => (
  <div>
    <div className="text-xs text-slate-500">{label}</div>
    <div className="font-semibold tabular-nums text-slate-900">{value}</div>
  </div>
);

/** Важные даты: «до 30.03 согласовать график». Уходят полями date_date / date_text */
export function DatesEditor({ initial }: { initial: { date: string; text: string }[] }) {
  const key = useRef(0);
  const [rows, setRows] = useState(() => initial.map((d) => ({ ...d, k: key.current++ })));
  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.k} className="flex items-center gap-2">
          <Input type="date" name="date_date" defaultValue={r.date} aria-label="Дата" className="!w-40 shrink-0" />
          <Input name="date_text" defaultValue={r.text} aria-label="Что сделать" placeholder="что сделать до этой даты" maxLength={300} />
          <button type="button" aria-label="Убрать дату" className="text-slate-400 hover:text-rose-600" onClick={() => setRows((x) => x.filter((y) => y.k !== r.k))}>✕</button>
        </div>
      ))}
      <button type="button" className={btnClass("secondary", "sm")} onClick={() => setRows((x) => [...x, { k: key.current++, date: "", text: "" }])}>+ Добавить дату</button>
    </div>
  );
}

/** Срок: у допсоглашения сначала выбирают, меняет ли оно срок */
export function TermField({ amendment, keepsTerm, until, current }: { amendment: boolean; keepsTerm: boolean; until: string | null; current?: string }) {
  const [keep, setKeep] = useState(amendment && keepsTerm);
  return (
    <>
      {amendment && (
        <Field label="Срок договора" hint={keep && current ? `Сейчас: ${current}` : undefined}>
          <select name="term" value={keep ? "keep" : "new"} onChange={(e) => setKeep(e.target.value === "keep")} className={cn(inputClass, "pr-8")}>
            <option value="keep">Не меняется</option>
            <option value="new">Новый срок</option>
          </select>
        </Field>
      )}
      {!keep && (
        <Field label="Действует до" hint="Пусто — бессрочный">
          <Input type="date" name="validUntil" defaultValue={until ?? ""} />
        </Field>
      )}
    </>
  );
}

