import { notFound } from "next/navigation";
import { DocumentsBlock, HistoryBlock } from "@/components/blocks";
import { ActionForm, SubmitButton } from "@/components/client";
import { Alert, Card, DL, Field, Input, PageHeader, Table, Td, Th } from "@/components/ui";
import { FIN_LOG } from "@/lib/audit";
import { ACTION_LABEL, actionsFor, canEditRequest, CHANNEL_LABEL, DIRECTION_LABEL, requestNo, type RequestAction } from "@/lib/fin/rules";
import { fmtDate, fmtDateTime, fmtMoney, today } from "@/lib/format";
import { getRequest, requestOrders } from "@/lib/services/fin";
import { finPage, whoFor } from "@/lib/services/fin-access";
import { monthLabel } from "@/lib/warehouse/month";
import { requestStepAction } from "../../actions";
import { RequestBadge, RequestForm, TestBadge } from "../../parts";

export const metadata = { title: "Заявка" };

export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const u = await finPage();
  const r = await getRequest((await params).id);
  const who = r && (await whoFor(u, r.desk_id));
  if (!r || !who?.see) notFound();
  const orders = r.source === "orders" ? await requestOrders(r.id) : [];
  const edit = canEditRequest(r.status, who);
  // у черновика «Отправить» уже есть под формой
  const steps = actionsFor(r, who).filter((a) => !(edit && a === "send"));
  const go: RequestAction[] = steps.filter((a) => a === "send" || a === "approve" || a === "pay");
  // с причиной — одна форма на все отказы: поле общее, кнопки разные
  const stop = steps.filter((a) => !go.includes(a));
  const tone = (a: RequestAction) => (a === "return" ? "secondary" : "danger");
  const form = (a: RequestAction) => (
    <ActionForm key={a} action={requestStepAction} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="id" value={r.id} />
      <input type="hidden" name="version" value={r.version} />
      <input type="hidden" name="action" value={a} />
      {a === "pay" && <Field label="Когда оплатили"><Input type="date" name="paidOn" required max={today()} defaultValue={today()} /></Field>}
      <SubmitButton>{ACTION_LABEL[a]}</SubmitButton>
    </ActionForm>
  );
  return (
    <>
      <PageHeader help="fin-requests" back={{ href: "/fin/requests", label: "Заявки" }} title={<>Заявка {requestNo(r.number)}<TestBadge /></>} subtitle={<RequestBadge s={r.status} />} />
      {r.note && <div className="mb-4"><Alert tone={r.status === "RETURNED" ? "amber" : "red"}>{r.status === "RETURNED" ? "Вернули на доработку" : "Причина"}: {r.note}</Alert></div>}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title={`${DIRECTION_LABEL[r.direction]} ${fmtMoney(r.amount, 2)}`}>
            {edit ? <RequestForm key={r.version} u={u} r={r} /> : (
              <DL items={[["Касса", r.desk], ["Статья", r.article], [r.direction === "IN" ? "Когда получили" : "Когда нужно оплатить", fmtDate(r.due_on)], ["За месяц", monthLabel(r.period)], [r.source === "orders" ? "Кто сдал деньги" : "Кому или от кого", r.counterparty], ["Комментарий", r.comment], ["Создал", `${r.created_by ?? "—"}, ${fmtDateTime(r.created_at)}`], ["Решение принял", r.decided_by], ...(r.paid_on ? ([[r.direction === "IN" ? "В кассе с" : "Оплачено", `${fmtDate(r.paid_on)}, ${r.paid_by ?? ""}`]] as [string, string][]) : [])]} />
            )}
          </Card>
          {orders.length > 0 && (
            <Card pad={false} title={`Заказы (${orders.length})`}>
              <Table className="max-h-96 overflow-y-auto">
                <thead><tr><Th>Заказ</Th><Th>Доставлен</Th><Th>Город</Th><Th>Канал</Th><Th right>Сумма</Th></tr></thead>
                <tbody>{orders.map((o) => <tr key={o.id}><Td>{o.id}</Td><Td>{fmtDate(o.day)}</Td><Td>{o.city || "—"}</Td><Td>{CHANNEL_LABEL[o.channel]}</Td><Td right>{fmtMoney(o.amount, 2)}</Td></tr>)}</tbody>
              </Table>
            </Card>
          )}
          <DocumentsBlock entityType="fin_request" entityId={r.id} title="Чеки и счета" canEdit={(who.work || who.manage) && r.status !== "CANCELLED" && r.status !== "REJECTED"} />
        </div>
        <div className="space-y-4">
          {steps.length > 0 && <Card title="Что сделать">
              <div className="space-y-4">
                {go.map(form)}
                {stop.length > 0 && (
                  <ActionForm action={requestStepAction} className={go.length ? "border-t border-slate-100 pt-4" : undefined}>
                    <input type="hidden" name="id" value={r.id} />
                    <input type="hidden" name="version" value={r.version} />
                    {/* у выполненной заявки действие одно, и оно может переспросить — тогда кнопка «Подтвердить» его не передаёт */}
                    {stop.length === 1 && <input type="hidden" name="action" value={stop[0]} />}
                    {r.status !== "DRAFT" && <Field label="Причина" required><Input name="note" required maxLength={300} /></Field>}
                    <div className="mt-2 flex flex-wrap gap-2">{stop.map((a) => <SubmitButton key={a} size="sm" variant={tone(a)} {...(stop.length > 1 ? { name: "action", value: a } : {})}>{ACTION_LABEL[a]}</SubmitButton>)}</div>
                  </ActionForm>
                )}
              </div>
            </Card>}
          <HistoryBlock entityType={FIN_LOG.request} entityId={r.id} />
        </div>
      </div>
    </>
  );
}
