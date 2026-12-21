"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requirePerm, requireUser } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { logActivity, notify } from "@/lib/audit";
import { fdate, fnum, fstr, safe, UserError } from "@/lib/forms";
import { orderNo } from "@/lib/format";
import { assertOrderAccess } from "@/lib/services/orders";
import { executeTransfer, legalName, resolveTransfer, seenKey, transferApprovers, type TransferParams } from "@/lib/services/transfer";
import { quoted } from "@/lib/transfer";
import type { ActionResult } from "@/components/client";

const oneOf = <T extends string>(v: string | null, xs: readonly T[]): T | null => (xs.includes(v as T) ? (v as T) : null);

const CHANGED = "Данные заказа только что изменились (поставка, оплата или количество). Обновите страницу и проверьте перенос ещё раз.";

function refresh(...ids: (string | null)[]) {
  for (const id of ids) if (id) revalidatePath(`/orders/${id}`);
  revalidatePath("/orders");
  revalidatePath("/payments");
  revalidatePath("/");
}

/**
 * Перенос заказа на другое наше юрлицо. С правом «Подтверждать перенос…» выполняется сразу,
 * закупщик по своему заказу отправляет запрос руководителю.
 */
export async function submitTransferAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  let goto = "";
  const r = await safe(async () => {
    const u = await requireUser();
    const orderId = String(fd.get("orderId"));
    const o = await assertOrderAccess(u, orderId, true);
    const toLegalId = fstr(fd.get("toLegalId"));
    if (!toLegalId) throw new UserError("Выберите юрлицо, на которое переносим");
    const scope = oneOf(fstr(fd.get("scope")), ["all", "part"] as const);
    if (!scope) throw new UserError("Выберите, что переносим: заказ целиком или часть");
    const ids = fd.getAll("tr_item").map(String);
    const qs = fd.getAll("tr_qty");
    const params: TransferParams = {
      scope,
      qtys: scope === "part" ? Object.fromEntries(ids.map((id, i) => [id, fnum(qs[i]) ?? 0])) : {},
      deliveries: oneOf(fstr(fd.get("deliveries")), ["stay", "move"] as const),
      payments: oneOf(fstr(fd.get("payments")), ["stay", "move", "pick"] as const),
      payIds: fd.getAll("payId").map(String),
      invoiceNumber: fstr(fd.get("invoiceNumber")),
      invoiceDate: fdate(fd.get("invoiceDate")),
    };
    const reason = fstr(fd.get("reason"));
    if (!reason) throw new UserError("Укажите причину переноса");
    const [pending] = await db.select().from(schema.orderTransfers).where(and(eq(schema.orderTransfers.orderId, orderId), eq(schema.orderTransfers.status, "PENDING")));
    if (pending) throw new UserError("По заказу уже есть запрос на перенос — дождитесь решения или отзовите его в карточке заказа");
    const direct = can(u, PERMS.ordersTransfer);
    const plan = await resolveTransfer(db, orderId, toLegalId, params);
    // поля или данные заказа изменились после показа сводки — показываем новую, а не выполняем молча
    const seen = seenKey(toLegalId, params, plan.lines);
    if (fd.get("confirm") !== seen) return { confirmValue: seen, needConfirm: `${plan.lines.join("\n")}\n\n${direct ? "Перенести?" : "Отправить руководителю на подтверждение?"}` };

    goto = await db.transaction(async (tx) => {
      const base = { orderId, fromLegalId: plan.from.id, toLegalId, params, reason, requestedById: u.id };
      if (direct) {
        const x = await executeTransfer(tx, orderId, toLegalId, params, reason, u.id);
        if (seenKey(toLegalId, params, x.lines) !== seen) throw new UserError(CHANGED);
        await tx.insert(schema.orderTransfers).values({ ...base, status: "DONE", newOrderId: x.newOrderId, decidedById: u.id, decidedAt: new Date() });
        if (o.buyerId && o.buyerId !== u.id) await notify(tx, { userId: o.buyerId, type: "order_transfer", title: `Заказ ${orderNo(o.number)} перенесён на ${quoted(legalName(plan.to))}`, body: `${u.name}: ${reason}`, link: `/orders/${x.newOrderId ?? orderId}` });
        return x.newOrderId ?? orderId;
      }
      await tx.insert(schema.orderTransfers).values({ ...base, status: "PENDING" });
      await logActivity(tx, { userId: u.id, action: "update", entityType: "order", entityId: orderId, summary: `Запрос на перенос: ${legalName(plan.from)} → ${legalName(plan.to)}`, changes: { Причина: [null, reason], "Что будет": [null, plan.lines.join(" ")] } });
      for (const id of await transferApprovers(tx)) await notify(tx, { userId: id, type: "order_transfer", title: `Запрос на перенос заказа ${orderNo(o.number)}: ${legalName(plan.from)} → ${legalName(plan.to)}`, body: `${u.name}: ${reason}`, link: `/orders/${orderId}` });
      return orderId;
    });
    refresh(orderId, goto);
  });
  if (r && ("error" in r || "needConfirm" in r)) return r;
  redirect(`/orders/${goto}`);
}

/** Решение по запросу: забирает его из ожидания — второй раз подтвердить нельзя */
async function take(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], id: string, set: Partial<typeof schema.orderTransfers.$inferInsert>) {
  const [t] = await tx.update(schema.orderTransfers).set({ ...set, decidedAt: new Date() }).where(and(eq(schema.orderTransfers.id, id), eq(schema.orderTransfers.status, "PENDING"))).returning();
  if (!t) throw new UserError("Этот запрос уже рассмотрен или отозван. Обновите страницу.");
  return t;
}

export async function approveTransferAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  let goto = "";
  const r = await safe(async () => {
    const u = await requirePerm(PERMS.ordersTransfer);
    const [t0] = await db.select().from(schema.orderTransfers).where(eq(schema.orderTransfers.id, String(fd.get("id"))));
    if (!t0) throw new UserError("Запрос не найден");
    await assertOrderAccess(u, t0.orderId);
    goto = await db.transaction(async (tx) => {
      const t = await take(tx, t0.id, { status: "DONE", decidedById: u.id });
      // пересчитывается на сегодняшних данных: с момента запроса могли прийти поставка или оплата
      const x = await executeTransfer(tx, t.orderId, t.toLegalId, t.params as TransferParams, t.reason, u.id);
      if (seenKey(x.lines) !== fd.get("seen")) throw new UserError(CHANGED);
      await tx.update(schema.orderTransfers).set({ newOrderId: x.newOrderId }).where(eq(schema.orderTransfers.id, t.id));
      for (const id of new Set([t.requestedById, x.buyerId])) if (id && id !== u.id) await notify(tx, { userId: id, type: "order_transfer", title: `Перенос заказа ${orderNo(x.number)} подтверждён`, body: `${u.name}. ${x.lines[0]}`, link: `/orders/${x.newOrderId ?? t.orderId}` });
      return x.newOrderId ?? t.orderId;
    });
    refresh(t0.orderId, goto);
  });
  if (r && "error" in r) return r;
  redirect(`/orders/${goto}`);
}

/** Отклонить (руководитель, с причиной) или отозвать (автор запроса) */
export async function closeTransferAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requireUser();
    const [t0] = await db.select().from(schema.orderTransfers).where(eq(schema.orderTransfers.id, String(fd.get("id"))));
    if (!t0) throw new UserError("Запрос не найден");
    const o = await assertOrderAccess(u, t0.orderId);
    const own = t0.requestedById === u.id;
    if (!own && !can(u, PERMS.ordersTransfer)) throw new UserError("Отклонить запрос может руководитель");
    const note = fstr(fd.get("note"));
    if (!own && !note) throw new UserError("Напишите, почему отклоняете");
    await db.transaction(async (tx) => {
      await take(tx, t0.id, { status: own ? "WITHDRAWN" : "REJECTED", decidedById: u.id, decisionNote: note });
      await logActivity(tx, { userId: u.id, action: "update", entityType: "order", entityId: t0.orderId, summary: own ? "Запрос на перенос отозван" : "Запрос на перенос отклонён", changes: note ? { Причина: [null, note] } : null });
      if (!own) await notify(tx, { userId: t0.requestedById, type: "order_transfer", title: `Перенос заказа ${orderNo(o.number)} отклонён`, body: `${u.name}: ${note}`, link: `/orders/${t0.orderId}` });
    });
    refresh(t0.orderId);
    return { ok: own ? "Запрос отозван" : "Запрос отклонён" };
  });
}
