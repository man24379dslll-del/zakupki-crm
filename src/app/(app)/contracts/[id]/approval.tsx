import Link from "next/link";
import { can, PERMS, type SessionUser } from "@/lib/permissions";
import { APPROVAL_ROUTE, DOC_STATE, type Finding } from "@/lib/contract-approval";
import { docTitle } from "@/lib/contracts";
import { fmtDate, fmtDateTime, today } from "@/lib/format";
import { approvalRules, reviewDoc, type ApprovalRound } from "@/lib/services/contract-approval";
import type { ContractView, DocView } from "@/lib/services/contracts";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/client";
import { Badge, Card, cn, Field, Input, Textarea } from "@/components/ui";
import { decideApprovalAction, signContractAction, submitApprovalAction, withdrawApprovalAction } from "../actions";

const Mark = ({ f }: { f: Finding }) => (
  <div>
    <span className={cn("font-medium", f.level === "bad" ? "text-rose-700" : "text-amber-700")}>{f.level === "bad" ? "Серьёзно" : "Обратите внимание"}: {f.title}</span>
    <div className="text-slate-600">{f.detail}</div>
  </div>
);

/** Согласование неподписанного документа: замечания, решение, подпись, история */
export async function ApprovalCard({ c, doc, u, rounds }: { c: ContractView; doc: DocView; u: SessionUser; rounds: ApprovalRound[] }) {
  const st = doc.state;
  const canEdit = can(u, PERMS.suppliersEdit);
  const last = rounds[0];
  const waits = st === "pending";
  const role = waits ? APPROVAL_ROUTE[last?.steps.length ?? 0] : undefined;
  const mine = !!role && can(u, role.perm);
  // отправленное показываем с теми замечаниями, которые были при отправке
  const frozen = waits || st === "approved";
  const [findings, rules] = await Promise.all([frozen && last ? last.findings : reviewDoc(c, doc), approvalRules()]);
  const bad = findings.filter((f) => f.level === "bad");
  const warn = findings.filter((f) => f.level === "warn");
  const answers = st === "approved" ? Object.assign({}, ...(last?.steps ?? []).map((s) => s.answers)) as Record<string, string> : {};
  const returned = st === "returned" ? last?.steps.find((s) => s.decision === "RETURNED") : undefined;
  return (
    <Card title={<span className="flex flex-wrap items-center gap-2">Согласование: {docTitle(doc)} <Badge tone={DOC_STATE[st].tone}>{DOC_STATE[st].label}</Badge></span>}>
      <div className="space-y-4 text-sm">
        {waits && last && <p>Отправил(а) {last.by}, {fmtDateTime(last.submittedAt)}. {mine ? "Нужно ваше решение." : `Ждём: ${role?.title.toLowerCase() ?? "согласующий"}.`}{last.comment && <span className="mt-1 block whitespace-pre-wrap text-slate-600">«{last.comment}»</span>}</p>}
        {returned && <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-900">Вернул(а) {returned.by}, {fmtDateTime(returned.decidedAt)}: <span className="whitespace-pre-wrap">{returned.comment}</span></p>}
        {st === "changed" && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">После отправки изменились условия или файлы. Прежнее решение больше не действует — отправьте документ ещё раз.</p>}
        {st === "approved" && last && <p>Согласовал(а) {last.steps.map((s) => s.by).join(", ")}, {fmtDateTime(last.finishedAt)}. Осталось подписать и приложить скан.</p>}

        <div>
          <h3 className="mb-1 font-medium text-slate-800">Проверка программы</h3>
          {findings.length === 0 ? <p className="text-emerald-700">По правилам замечаний нет.</p> : (
            <ul className="space-y-2">
              {(mine ? warn : [...bad, ...warn]).map((f) => <li key={f.key}><Mark f={f} />{answers[f.key] && <div className="text-slate-500">Почему принято: {answers[f.key]}</div>}</li>)}
              {mine && bad.length > 0 && <li className="text-slate-500">Серьёзные замечания — ниже, рядом с решением.</li>}
            </ul>
          )}
          <p className="mt-2 text-xs text-slate-500">Программа проверяет внесённые цифры и сверяет их с Word. Смысл условий она не оценивает: договор всё равно нужно прочитать.{doc.fileIds.length > 0 && <> <Link href={`/contracts/${doc.id}/text`} className="text-brand-700 hover:underline">Текст без названий и ФИО</Link></>}</p>
        </div>

        {(mine || (canEdit && !frozen)) && rules.text.length > 0 && (
          <details open={mine}>
            <summary className="cursor-pointer font-medium text-slate-800">Проверьте в тексте сами ({rules.text.length})</summary>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-slate-600">{rules.text.map((t, i) => <li key={i}>{t}</li>)}</ul>
          </details>
        )}

        {waits && last && <p>Согласуются файлы: {last.files.map((f, i) => <span key={f.id}>{i > 0 && ", "}<a href={`/api/documents/${f.id}`} target="_blank" className="text-brand-700 hover:underline">{f.name}</a></span>)}</p>}

        {mine && last && (
          <ActionForm action={decideApprovalAction} className="rounded-lg border border-slate-200 p-3">
            <input type="hidden" name="approvalId" value={last.id} />
            {bad.map((f) => (
              <div key={f.key} className="mb-3">
                <Mark f={f} />
                <Input name={`why:${f.key}`} maxLength={1000} placeholder="Почему это можно принять" aria-label={`Почему принято: ${f.title}`} className="mt-1" />
              </div>
            ))}
            <Field label="Комментарий" hint="Обязателен, если возвращаете: что исправить">
              <Textarea name="comment" rows={2} maxLength={2000} />
            </Field>
            <div className="mt-3 flex flex-wrap gap-2">
              <SubmitButton name="decision" value="approve">Согласовать</SubmitButton>
              <SubmitButton name="decision" value="return" variant="secondary">Вернуть на доработку</SubmitButton>
            </div>
          </ActionForm>
        )}
        {waits && canEdit && <ConfirmButton action={withdrawApprovalAction} variant="secondary" question="Отозвать с согласования? После этого документ можно будет изменить." hidden={{ id: doc.id }}>Отозвать</ConfirmButton>}

        {canEdit && !frozen && (doc.fileIds.length === 0 ? <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">Чтобы отправить на согласование, прикрепите файл договора: блок «Документы» → «Добавить файл».</p> : (
          <ActionForm action={submitApprovalAction}>
            <input type="hidden" name="id" value={doc.id} />
            <Field label="Комментарий для руководителя"><Textarea name="comment" rows={2} maxLength={2000} placeholder="Например, почему поднялась цена" /></Field>
            <div className="mt-3"><SubmitButton>Отправить на согласование</SubmitButton></div>
          </ActionForm>
        ))}

        {canEdit && st === "approved" && <SignForm id={doc.id} agreed />}
        {canEdit && !frozen && can(u, PERMS.contractsApprove) && (
          <details className="border-t border-slate-100 pt-3">
            <summary className="cursor-pointer text-brand-700">Документ уже подписан без согласования</summary>
            <SignForm id={doc.id} agreed={false} />
          </details>
        )}

        {rounds.length > (waits ? 1 : 0) && (
          <details className="border-t border-slate-100 pt-3">
            <summary className="cursor-pointer text-brand-700">Прошлые решения</summary>
            <ul className="mt-2 space-y-2 text-slate-600">
              {rounds.slice(waits ? 1 : 0).map((r) => (
                <li key={r.id}>
                  {fmtDateTime(r.submittedAt)} — отправил(а) {r.by}{r.status === "WITHDRAWN" && ", отозвано"}
                  {r.steps.map((s) => <div key={s.step} className="pl-4">{s.decision === "APPROVED" ? "Согласовал(а)" : "Вернул(а)"} {s.by}, {fmtDateTime(s.decidedAt)}{s.comment && `: ${s.comment}`}</div>)}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </Card>
  );
}

function SignForm({ id, agreed }: { id: string; agreed: boolean }) {
  return (
    <ActionForm action={signContractAction} className="mt-3 rounded-lg border border-slate-200 p-3">
      <input type="hidden" name="id" value={id} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Дата подписания" required><Input type="date" name="signedOn" required max={today()} /></Field>
        <Field label="Скан с подписями" required><input type="file" name="file" multiple required className="text-sm file:mr-2 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm" /></Field>
        {!agreed && <Field label="Почему подписан без согласования" required className="sm:col-span-2"><Input name="why" required maxLength={500} /></Field>}
      </div>
      {agreed && <label className="mt-3 flex items-start gap-2"><input type="checkbox" name="same" value="1" className="mt-0.5" /><span>Я сверил(а) скан с согласованным текстом: отличий нет</span></label>}
      <div className="mt-3"><SubmitButton>Подписан</SubmitButton></div>
    </ActionForm>
  );
}
