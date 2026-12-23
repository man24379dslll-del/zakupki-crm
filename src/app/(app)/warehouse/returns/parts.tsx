import { today } from "@/lib/format";
import { used, type Return } from "@/lib/services/returns";
import { QUALITY, returnState, SCENARIO } from "@/lib/warehouse/returns";
import { fmtDate } from "@/lib/format";
import { Badge, Field, Input, Select, Textarea } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client";
import { saveReturnAction } from "./actions";

const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));

export function ReturnStatus({ r }: { r: Pick<Return, "receivedOn" | "processedOn" | "deletedAt"> }) {
  if (r.deletedAt) return <Badge>удалён</Badge>;
  const { state, last, days } = returnState(r, today());
  if (state === "done") return <Badge tone="green">обработан</Badge>;
  if (state === "late") return <Badge tone="amber" title={`Срок был до ${fmtDate(last)}`}>обработан с опозданием</Badge>;
  if (state === "overdue") return <Badge tone="red">просрочен на {-days!} дн.</Badge>;
  return <Badge tone={days ? "blue" : "amber"}>{days ? `осталось ${days} дн.` : "последний день"}</Badge>;
}

export function ReturnForm({ r, all }: { r?: Return; all: Return[] }) {
  const money = (name: string, label: string, v: string | null | undefined, hint?: string) => (
    <Field label={`${label}, ₽`} hint={hint}><Input name={name} inputMode="decimal" autoComplete="off" defaultValue={v === null || v === undefined ? "" : String(Number(v)).replace(".", ",")} /></Field>
  );
  return (
    <ActionForm action={saveReturnAction} resetOnOk={!r}>
      {r && <><input type="hidden" name="id" value={r.id} /><input type="hidden" name="version" value={r.version} /></>}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="День получения" required><Input type="date" name="receivedOn" defaultValue={r?.receivedOn ?? today()} max={today()} required /></Field>
        <Field label="ИП" required><Input name="owner" list="wh-ret-owner" defaultValue={r?.owner} required maxLength={100} autoComplete="off" /></Field>
        <Field label="Трек-номер"><Input name="track" defaultValue={r?.track ?? ""} maxLength={100} autoComplete="off" /></Field>
        <Field label="Доставка"><Input name="delivery" list="wh-ret-delivery" defaultValue={r?.delivery ?? ""} placeholder="СДЭК, почта…" autoComplete="off" /></Field>
        <Field label="Причина" className="lg:col-span-2"><Input name="reason" list="wh-ret-reason" defaultValue={r?.reason ?? ""} autoComplete="off" /></Field>
        <Field label="Качество"><Select name="quality" defaultValue={r?.quality ?? ""} placeholder="не проверено" options={opts(QUALITY)} /></Field>
        {!r && <Field label="Примечание"><Input name="note" maxLength={1000} /></Field>}
      </div>
      {(["owner", "delivery", "reason"] as const).map((k) => <datalist key={k} id={`wh-ret-${k}`}>{used(all, k).map((v) => <option key={v} value={v} />)}</datalist>)}
      {r && (
        <>
          <h3 className="mb-3 mt-6 border-t border-slate-100 pt-4 text-sm font-semibold text-slate-800">Обработка</h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="День обработки" hint="Пока пусто, возврат считается необработанным"><Input type="date" name="processedOn" defaultValue={r.processedOn ?? ""} min={r.receivedOn} max={today()} /></Field>
            <Field label="Что сделали"><Select name="scenario" defaultValue={r.scenario ?? ""} placeholder="не выбрано" options={opts(SCENARIO)} /></Field>
            <Field label="Номер нового заказа"><Input name="newOrder" defaultValue={r.newOrder ?? ""} maxLength={100} /></Field>
            {money("refund", "Вернули клиенту", r.refund)}
            {money("shipping", "Стоимость отправки", r.shipping)}
            {money("commission", "Комиссия перевода", r.commission)}
            {money("backShipping", "Обратная отправка", r.backShipping)}
          </div>
          <Field label="Примечание" className="mt-4"><Textarea name="note" rows={2} defaultValue={r.note ?? ""} maxLength={1000} /></Field>
        </>
      )}
      <div className="mt-4"><SubmitButton>{r ? "Сохранить" : "Добавить возврат"}</SubmitButton></div>
    </ActionForm>
  );
}
