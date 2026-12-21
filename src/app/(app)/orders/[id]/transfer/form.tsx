"use client";
import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/client";
import { Card, cn, Field, Input, Select } from "@/components/ui";
import { quoted } from "@/lib/transfer";
import { submitTransferAction } from "../../transfer-actions";

export interface FormItem { id: string; name: string; unit: string; qty: number; delivered: number; rest: number }
export interface FormPay { id: string; label: string; sum: string }

const f = (n: number) => n.toLocaleString("ru-RU", { maximumFractionDigits: 3 });

function Choice({ name, value, checked, onChange, title, hint }: { name: string; value: string; checked: boolean; onChange: () => void; title: string; hint: string }) {
  return (
    <label className={cn("flex cursor-pointer gap-2.5 rounded-lg border p-3 text-sm", checked ? "border-brand-600 bg-brand-50" : "border-slate-200 hover:bg-slate-50")}>
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} className="mt-0.5" />
      <span>
        <span className="font-medium text-slate-900">{title}</span>
        <span className="mt-0.5 block text-xs text-slate-600">{hint}</span>
      </span>
    </label>
  );
}

/** Форма переноса: юрлицо → что переносим → что делать с поставками и оплатами → причина. Перед выполнением сервер показывает, что произойдёт */
export function TransferForm({ orderId, from, legals, items, pays, deliveries, direct }: { orderId: string; from: string; legals: { value: string; label: string; hint?: string | null }[]; items: FormItem[]; pays: FormPay[]; deliveries: string | null; direct: boolean }) {
  const [to, setTo] = useState("");
  const [scope, setScope] = useState("");
  const [deliv, setDeliv] = useState("");
  const [pay, setPay] = useState("");
  const target = legals.find((l) => l.value === to)?.label;
  const B = target ? quoted(target) : "новое юрлицо";
  return (
    <ActionForm action={submitTransferAction} className="space-y-4">
      <input type="hidden" name="orderId" value={orderId} />
      <Card title="1. На какое юрлицо">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Сейчас"><div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">{from}</div></Field>
          <Field label="Переносим на" required>
            <Select name="toLegalId" value={to} onChange={(e) => setTo(e.target.value)} placeholder="Выберите юрлицо" options={legals.map((l) => ({ value: l.value, label: l.label }))} />
          </Field>
        </div>
      </Card>

      <Card title="2. Что переносим">
        <div className="grid gap-2 sm:grid-cols-2">
          <Choice name="scope" value="all" checked={scope === "all"} onChange={() => setScope("all")} title="Заказ целиком" hint="Все позиции заказа." />
          <Choice name="scope" value="part" checked={scope === "part"} onChange={() => setScope("part")} title="Часть заказа" hint={`На ${B} создастся второй заказ, остальное останется здесь.`} />
        </div>
        {scope === "part" && (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500">
                  <th className="py-1 pr-3 font-medium">Товар</th>
                  <th className="py-1 pr-3 text-right font-medium">Заказано</th>
                  {deliveries && <th className="py-1 pr-3 text-right font-medium">Принято</th>}
                  <th className="py-1 text-right font-medium">Перенести</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.id} className="border-t border-slate-100">
                    <td className="py-1.5 pr-3">{i.name}</td>
                    <td className="whitespace-nowrap py-1.5 pr-3 text-right tabular-nums">{f(i.qty)} {i.unit}.</td>
                    {deliveries && <td className="py-1.5 pr-3 text-right tabular-nums">{f(i.delivered)}</td>}
                    <td className="py-1.5 text-right">
                      <input type="hidden" name="tr_item" value={i.id} />
                      <input name="tr_qty" inputMode="decimal" aria-label={`Перенести: ${i.name}`} placeholder={i.rest > 0 ? `до ${f(i.rest)}` : "всё принято"} className="w-28 rounded-lg border border-slate-300 px-3 py-1.5 text-right text-sm" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-slate-500">Пусто — позиция остаётся здесь.{deliveries && " Принятое делить нельзя: переносится либо остаток, либо вся позиция вместе с поставками."}</p>
          </div>
        )}
      </Card>

      {deliveries && (
        <Card title="3. Что делать с принятыми поставками">
          <p className="mb-2 text-sm text-slate-600">По заказу уже принято: {deliveries}.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Choice name="deliveries" value="stay" checked={deliv === "stay"} onChange={() => setDeliv("stay")} title={`Оставить на ${quoted(from)}`} hint={`Накладные оформлены на него. На ${B} уйдёт только то, что ещё не пришло.`} />
            <Choice name="deliveries" value="move" checked={deliv === "move"} onChange={() => setDeliv("move")} title="Перенести поставки" hint="Как будто заказ сразу был на новом юрлице: например, его указали по ошибке." />
          </div>
        </Card>
      )}

      {pays.length > 0 && (
        <Card title={`${deliveries ? 4 : 3}. Что делать с оплатами`}>
          <div className="grid gap-2 sm:grid-cols-3">
            <Choice name="payments" value="stay" checked={pay === "stay"} onChange={() => setPay("stay")} title={`Оставить на ${quoted(from)}`} hint="Деньги платило это юрлицо." />
            <Choice name="payments" value="move" checked={pay === "move"} onChange={() => setPay("move")} title="Перенести все" hint={`Все оплаты перейдут на ${B}.`} />
            <Choice name="payments" value="pick" checked={pay === "pick"} onChange={() => setPay("pick")} title="Выбрать отдельные" hint="Отметить, какие перенести." />
          </div>
          <ul className="mt-3 space-y-1 text-sm">
            {pays.map((p) => (
              <li key={p.id}>
                <label className="flex items-center gap-2">
                  {pay === "pick" && <input type="checkbox" name="payId" value={p.id} />}
                  <span className="text-slate-600">{p.label}</span>
                  <b className="tabular-nums">{p.sum}</b>
                </label>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Причина и новый счёт">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Причина переноса" required className="sm:col-span-2"><Input name="reason" placeholder="например: поставщик перевыставил счёт" /></Field>
          <Field label="№ нового счёта" hint="если поставщик уже выставил"><Input name="invoiceNumber" /></Field>
          <Field label="Дата счёта"><Input type="date" name="invoiceDate" /></Field>
        </div>
        {!direct && <p className="mt-3 text-sm text-slate-600">Перенос выполнится после подтверждения руководителя. До этого заказ не изменится.</p>}
        <div className="mt-4"><SubmitButton>{direct ? "Проверить и перенести" : "Проверить и отправить руководителю"}</SubmitButton></div>
      </Card>
    </ActionForm>
  );
}
