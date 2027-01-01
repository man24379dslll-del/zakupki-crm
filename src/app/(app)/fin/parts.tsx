import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/client";
import { Alert, Badge, Field, Input, Select, Textarea } from "@/components/ui";
import { REQUEST_LABEL, REQUEST_TONE, TRANSFER_LABEL, TRANSFER_TONE, type RequestStatus, type TransferStatus } from "@/lib/fin/rules";
import { fmtDateTime, fmtMoney, today } from "@/lib/format";
import { can, PERMS, type SessionUser } from "@/lib/permissions";
import { articles, writableDesks, type RequestRow } from "@/lib/services/fin";
import type { finSyncStatus } from "@/lib/services/fin-sync";
import { monthOf } from "@/lib/warehouse/month";
import { refreshFinAction, saveRequestAction } from "./actions";
import { DirectionArticle } from "./pick";

export { TestBadge } from "../stock/parts";
export const RequestBadge = ({ s }: { s: RequestStatus }) => <Badge tone={REQUEST_TONE[s]}>{REQUEST_LABEL[s]}</Badge>;
export const TransferBadge = ({ s }: { s: TransferStatus }) => <Badge tone={TRANSFER_TONE[s]}>{TRANSFER_LABEL[s]}</Badge>;
/** «+1 200,00» зелёным, расход — со знаком минус */
export const Signed = ({ n }: { n: number }) => <span className={n > 0 ? "text-emerald-700" : n < 0 ? "text-rose-700" : ""}>{n > 0 ? "+" : n < 0 ? "−" : ""}{fmtMoney(Math.abs(n), 2)}</span>;

/** Новая заявка и правка */
export async function RequestForm({ u, r, desk }: { u: SessionUser; r?: RequestRow; desk?: string }) {
  const [desks, all] = await Promise.all([writableDesks(u), articles()]);
  const now = today();
  if (!desks.length) return <NoDesk u={u} />;
  return (
    <ActionForm action={saveRequestAction}>
      {r && <><input type="hidden" name="id" value={r.id} /><input type="hidden" name="version" value={r.version} /></>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Касса" required><Select name="deskId" required searchable={desks.length > 8} placeholder={desks.length > 1 ? "Выберите" : undefined} defaultValue={r?.desk_id ?? desk ?? (desks.length === 1 ? desks[0].id : "")} options={desks.map((d) => ({ value: d.id, label: d.name }))} /></Field>
        <DirectionArticle articles={all.filter((a) => a.isActive || a.id === r?.article_id)} direction={r?.direction ?? "OUT"} articleId={r?.article_id} dueOn={r?.due_on ?? now} isNew={!r} />
        <Field label="Сумма, ₽" required><Input name="amount" inputMode="decimal" required defaultValue={r ? Number(r.amount).toFixed(2).replace(".", ",") : ""} /></Field>
        <Field label="За какой месяц" required hint="Например, аренда за январь, оплаченная в декабре, — январь"><Input type="month" name="period" required defaultValue={r?.period ?? monthOf(now)} /></Field>
        <Field label="Кому или от кого" className="lg:col-span-2"><Input name="counterparty" maxLength={200} defaultValue={r?.counterparty ?? ""} placeholder="Магазин, арендодатель, сотрудник" /></Field>
        {!r && <Field label="Чек, счёт или фото"><input type="file" name="file" multiple className="w-full text-sm file:mr-2 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm" /></Field>}
        <Field label="Комментарий" className="sm:col-span-2 lg:col-span-3" hint="Номера карт, счетов и паспортов сюда не пишите"><Textarea name="comment" rows={2} maxLength={1000} defaultValue={r?.comment ?? ""} /></Field>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <SubmitButton name="send" value="1">Отправить на согласование</SubmitButton>
        <SubmitButton variant="secondary">{r ? "Сохранить" : "Сохранить черновик"}</SubmitButton>
      </div>
    </ActionForm>
  );
}

/** Кассы ещё нет или она не назначена: что делать дальше */
export const NoDesk = ({ u }: { u: SessionUser }) => (
  <Alert tone="blue">
    {can(u, PERMS.finManage) ? <>Касс пока нет. Создайте их в <Link href="/fin/setup" className="font-medium underline">«Настройке»</Link>.</> : can(u, PERMS.finWork) ? "Вам ещё не назначили кассу. Попросите руководителя: «Фин СРМ» → «Настройка» → касса → «Кто ведёт»." : "У вас доступ только на просмотр."}
  </Alert>
);

/** Когда читали заказы из СРМ и что не так */
export function SyncNote({ s }: { s: Awaited<ReturnType<typeof finSyncStatus>> }) {
  if (!s.configured) return <div className="mb-4"><Alert>Заказы из СРМ не подключены, поэтому «Деньги по заказам» не обновляются.</Alert></div>;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 text-sm text-slate-500">
      <span>{s.running ? "Заказы читаются из СРМ…" : s.at ? `Заказы из СРМ на ${fmtDateTime(s.at)}` : "Заказы из СРМ ещё не читались"}</span>
      {s.error && !s.running && <span className="text-amber-800">{s.error}</span>}
      <ActionForm action={refreshFinAction} className="flex items-center gap-2 [&>div]:mt-0"><SubmitButton size="sm" variant="secondary">Обновить из СРМ</SubmitButton></ActionForm>
    </div>
  );
}
