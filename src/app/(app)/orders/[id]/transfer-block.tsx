import Link from "next/link";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { can, PERMS, type SessionUser } from "@/lib/permissions";
import { resolveTransfer, seenKey, type TransferParams } from "@/lib/services/transfer";
import { quoted } from "@/lib/transfer";
import { UserError } from "@/lib/forms";
import { fmtDateTime, orderNo } from "@/lib/format";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/client";
import { Input } from "@/components/ui";
import { approveTransferAction, closeTransferAction } from "../transfer-actions";

type Row = { id: string; order_id: string; new_order_id: string | null; to_legal_id: string; params: TransferParams; reason: string; status: string; requested_by_id: string; who: string; created_at: string; decided_at: string | null; decided: string | null; from_name: string; to_name: string; old_no: number; new_no: number | null };

/** В карточке заказа: запрос на перенос (с решением руководителя) и связь с заказом на другом юрлице */
export async function TransferBlock({ orderId, u }: { orderId: string; u: SessionUser }) {
  const rows = (await db.execute(sql`SELECT t.*, ru.name AS who, du.name AS decided, COALESCE(lf.short_name, lf.name) AS from_name, COALESCE(lt.short_name, lt.name) AS to_name, oo.number AS old_no, no.number AS new_no
    FROM order_transfers t JOIN users ru ON ru.id = t.requested_by_id LEFT JOIN users du ON du.id = t.decided_by_id
    JOIN legal_entities lf ON lf.id = t.from_legal_id JOIN legal_entities lt ON lt.id = t.to_legal_id
    JOIN purchase_orders oo ON oo.id = t.order_id LEFT JOIN purchase_orders no ON no.id = t.new_order_id
    WHERE (t.order_id = ${orderId} OR t.new_order_id = ${orderId}) AND t.status IN ('PENDING','DONE') ORDER BY t.created_at`)).rows as unknown as Row[];
  if (!rows.length) return null;
  const pending = rows.find((r) => r.status === "PENDING");
  let lines: string[] = [];
  let problem: string | null = null;
  if (pending) {
    try {
      lines = (await resolveTransfer(db, orderId, pending.to_legal_id, pending.params)).lines;
    } catch (e) {
      if (!(e instanceof UserError)) throw e;
      problem = e.message;
    }
  }
  const boss = can(u, PERMS.ordersTransfer);
  const own = pending?.requested_by_id === u.id;
  return (
    <>
      {rows.filter((r) => r.status === "DONE").map((r) => (
        <div key={r.id} className="mb-3 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-sm text-violet-900">
          {r.new_order_id === null ? (
            <>Заказ перенесён с {quoted(r.from_name)} на {quoted(r.to_name)}</>
          ) : r.order_id === orderId ? (
            <>Часть заказа перенесена на {quoted(r.to_name)}: <Link href={`/orders/${r.new_order_id}`} className="font-medium hover:underline">заказ {orderNo(r.new_no!)}</Link></>
          ) : (
            <>Перенесён с {quoted(r.from_name)} из <Link href={`/orders/${r.order_id}`} className="font-medium hover:underline">заказа {orderNo(r.old_no)}</Link></>
          )}
          {" "}· {fmtDateTime(r.decided_at)}, {r.decided}. Причина: {r.reason}
        </div>
      ))}
      {pending && (
        <section className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <h2 className="font-semibold">Запрос на перенос: {quoted(pending.from_name)} → {quoted(pending.to_name)}</h2>
          <p className="mt-1 text-xs text-amber-800">{pending.who}, {fmtDateTime(pending.created_at)}. Причина: {pending.reason}</p>
          {problem ? (
            <p className="mt-2 font-medium text-rose-700">Выполнить уже нельзя: {problem}. Отклоните запрос — закупщик отправит новый.</p>
          ) : (
            <ul className="mt-2 list-disc space-y-0.5 pl-5">{lines.map((l) => <li key={l}>{l}</li>)}</ul>
          )}
          <div className="mt-3 flex flex-wrap items-start gap-3">
            {boss && !problem && (
              <ConfirmButton action={approveTransferAction} question="Перенести заказ?" variant="primary" size="md" hidden={{ id: pending.id, seen: seenKey(lines) }}>Подтвердить перенос</ConfirmButton>
            )}
            {boss && !own && (
              <ActionForm action={closeTransferAction} className="flex flex-wrap items-center gap-2">
                <input type="hidden" name="id" value={pending.id} />
                <div className="w-64"><Input name="note" placeholder="Почему отклоняете" /></div>
                <SubmitButton variant="danger">Отклонить</SubmitButton>
              </ActionForm>
            )}
            {own && <ConfirmButton action={closeTransferAction} question="Отозвать запрос?" variant="secondary" size="md" hidden={{ id: pending.id }}>Отозвать запрос</ConfirmButton>}
            {!boss && <span className="self-center text-xs text-amber-800">Ждёт подтверждения руководителя</span>}
          </div>
        </section>
      )}
    </>
  );
}
