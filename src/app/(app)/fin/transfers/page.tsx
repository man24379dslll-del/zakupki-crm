import { ActionForm, SubmitButton } from "@/components/client";
import { FilterBar, FSelect, pageParams, Pagination, qp, type SP } from "@/components/list";
import { Card, Empty, Field, Input, PageHeader, Select, Table, Td, Th } from "@/components/ui";
import { nextTransfer, TRANSFER_LABEL, transferNo } from "@/lib/fin/rules";
import { fmtDate, fmtMoney, today } from "@/lib/format";
import { can, PERMS } from "@/lib/permissions";
import { activeDesks, deskRows, listTransfers, writableDesks } from "@/lib/services/fin";
import { finPage } from "@/lib/services/fin-access";
import { createTransferAction, transferStepAction } from "../actions";
import { TestBadge, TransferBadge } from "../parts";

export const metadata = { title: "Переводы" };
const BASE = "/fin/transfers";

export default async function TransfersPage({ searchParams }: { searchParams: Promise<SP> }) {
  const u = await finPage();
  const sp = await searchParams;
  const { page, limit, offset } = pageParams(sp);
  const [res, desks, mine, all] = await Promise.all([listTransfers(u, { desk: qp(sp, "desk"), status: qp(sp, "status") }, limit, offset), deskRows(u), writableDesks(u), activeDesks()]);
  const manage = can(u, PERMS.finManage);
  const opt = (l: { id: string; name: string }[]) => l.map((d) => ({ value: d.id, label: d.name }));
  return (
    <>
      <PageHeader help="fin-transfers" title={<>Переводы<TestBadge /></>} subtitle="Деньги между кассами. Из одной уходят сразу, в другой появляются, когда получатель подтвердит" />
      {mine.length > 0 && all.length > 1 && (
        <Card title="Новый перевод" className="mb-4">
          <ActionForm action={createTransferAction} resetOnOk>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <Field label="Из кассы" required><Select name="fromId" required placeholder="Выберите" searchable={mine.length > 8} defaultValue={mine.length === 1 ? mine[0].id : ""} options={opt(mine)} /></Field>
              <Field label="В кассу" required><Select name="toId" required placeholder="Выберите" searchable={all.length > 8} defaultValue="" options={opt(all)} /></Field>
              <Field label="Сумма, ₽" required><Input name="amount" inputMode="decimal" required /></Field>
              <Field label="Когда отправили" required><Input type="date" name="sentOn" required max={today()} defaultValue={today()} /></Field>
              <Field label="Комментарий"><Input name="comment" maxLength={300} /></Field>
            </div>
            <div className="mt-3"><SubmitButton>Отправить деньги</SubmitButton></div>
          </ActionForm>
        </Card>
      )}
      <FilterBar base={BASE} sp={sp}>
        {desks.length > 1 && <FSelect name="desk" sp={sp} options={opt(desks)} placeholder="Все кассы" searchable={desks.length > 8} auto />}
        <FSelect name="status" sp={sp} options={Object.entries(TRANSFER_LABEL).map(([value, label]) => ({ value, label }))} placeholder="Все" auto />
      </FilterBar>
      <Card pad={false}>
        {res.rows.length ? (
          <Table>
            <thead><tr><Th>№</Th><Th>Этап</Th><Th>Откуда</Th><Th>Куда</Th><Th right>Сумма</Th><Th>Отправлено</Th><Th>Получено</Th><Th>Комментарий</Th><Th /></tr></thead>
            <tbody>
              {res.rows.map((t) => {
                const who = { from: t.from_mine, to: t.to_mine, manage };
                return (
                  <tr key={t.id} className="hover:bg-slate-50">
                    <Td className="whitespace-nowrap font-medium">{transferNo(t.number)}</Td>
                    <Td><TransferBadge s={t.status} /></Td>
                    <Td>{t.from_name}</Td>
                    <Td>{t.to_name}</Td>
                    <Td right>{fmtMoney(t.amount, 2)}</Td>
                    <Td>{fmtDate(t.sent_on)}<div className="text-xs text-slate-500">{t.created_by}</div></Td>
                    <Td>{t.received_on ? fmtDate(t.received_on) : "—"}<div className="text-xs text-slate-500">{t.received_by}</div></Td>
                    <Td className="max-w-56 break-words">{t.comment ?? "—"}</Td>
                    <Td>
                      <div className="flex flex-col items-start gap-2">
                        {nextTransfer(t.status, "receive", who) && <ActionForm action={transferStepAction} className="flex items-center gap-1.5"><input type="hidden" name="id" value={t.id} /><input type="hidden" name="action" value="receive" /><input type="date" name="receivedOn" aria-label="Когда получили" required min={t.sent_on} max={today()} defaultValue={today()} className="rounded-lg border border-slate-300 px-2 py-1 text-xs" /><SubmitButton size="sm">Получено</SubmitButton></ActionForm>}
                        {nextTransfer(t.status, "cancel", who) && <details className="text-xs"><summary className="cursor-pointer text-slate-500">Отменить…</summary><ActionForm action={transferStepAction} className="mt-1"><input type="hidden" name="id" value={t.id} /><input type="hidden" name="action" value="cancel" /><div className="mb-1 text-slate-600">{t.status === "DONE" ? "Деньги вернутся в первую кассу." : "Деньги вернутся в кассу отправителя."}</div><SubmitButton size="sm" variant="danger">Да, отменить</SubmitButton></ActionForm></details>}
                      </div>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        ) : <Empty>{qp(sp, "desk") || qp(sp, "status") ? "Ничего не найдено" : "Переводов пока нет"}</Empty>}
        <Pagination base={BASE} sp={sp} total={res.total} page={page} size={limit} />
      </Card>
    </>
  );
}
