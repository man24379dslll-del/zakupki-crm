"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { clientIp, requirePerm } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { logActivity } from "@/lib/audit";
import { fdate, fnum, fstr, safe, UserError } from "@/lib/forms";
import { assertOrderAccess, checkOverDelivery, itemProgress, recalcOrderStatus } from "@/lib/services/orders";
import { fmtDate, fmtPrice, fmtQty, ORDER_STATUS_LABEL, orderNo, today } from "@/lib/format";
import type { ActionResult } from "@/components/client";

/**
 * Исправить принятую поставку: дата, накладная, комментарий, количество и цена по товарам.
 * Строка формы — либо существующая строка поставки (ed_line = id), либо позиция заказа, которой в поставке не было.
 */
export async function updateDeliveryAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  let goto = "";
  const r = await safe(async () => {
    const u = await requirePerm(PERMS.deliveriesEdit);
    const id = String(fd.get("id"));
    const [d0] = await db.select().from(schema.deliveries).where(and(eq(schema.deliveries.id, id), isNull(schema.deliveries.deletedAt)));
    if (!d0) throw new UserError("Поставка не найдена или удалена");
    const o = await assertOrderAccess(u, d0.orderId, true);
    if (o.status === "CANCELLED") throw new UserError("Заказ отменён — поставки по нему не исправляются");
    const date = fdate(fd.get("date"));
    if (!date) throw new UserError("Укажите дату фактической поставки");
    if (date > today()) throw new UserError("Дата поставки не может быть в будущем");
    const lineIds = fd.getAll("ed_line").map(String);
    const itemIds = fd.getAll("ed_item").map(String);
    const qtys = fd.getAll("ed_qty");
    const prices = fd.getAll("ed_price");

    const res = await db.transaction(async (tx): Promise<ActionResult> => {
      // пока сохраняем, по этому заказу не пройдёт ни другая правка, ни перенос на другое юрлицо
      await tx.execute(sql`SELECT id FROM purchase_orders WHERE id = ${d0.orderId} FOR UPDATE`);
      const [d] = await tx.select().from(schema.deliveries).where(and(eq(schema.deliveries.id, id), eq(schema.deliveries.orderId, d0.orderId), isNull(schema.deliveries.deletedAt)));
      if (!d) throw new UserError("Поставка только что изменилась. Обновите страницу.");
      const old = await tx.select().from(schema.deliveryItems).where(eq(schema.deliveryItems.deliveryId, id));
      const progress = await itemProgress(tx, [d.orderId]);
      const names = new Map(
        (await tx.select({ id: schema.purchaseOrderItems.id, name: schema.products.name }).from(schema.purchaseOrderItems).innerJoin(schema.products, eq(schema.products.id, schema.purchaseOrderItems.productId)).where(eq(schema.purchaseOrderItems.orderId, d.orderId))).map((x) => [x.id, x.name]),
      );
      if (old.some((l) => !lineIds.includes(l.id))) throw new UserError("Состав поставки только что изменился. Обновите страницу.");

      const changes: Record<string, [unknown, unknown]> = {};
      const waybillNumber = fstr(fd.get("waybillNumber"));
      const comment = fstr(fd.get("comment"));
      if (date !== d.date) changes["Дата"] = [fmtDate(d.date), fmtDate(date)];
      if (waybillNumber !== d.waybillNumber) changes["Накладная"] = [d.waybillNumber, waybillNumber];
      if (comment !== d.comment) changes["Комментарий"] = [d.comment, comment];

      const removed: string[] = [];
      const updated: { id: string; qty: number; price: number | null }[] = [];
      const added: { itemId: string; productId: string; qty: number; price: number | null }[] = [];
      const delta = new Map<string, number>();
      let left = 0;
      itemIds.forEach((itemId, i) => {
        const it = progress.find((x) => x.id === itemId);
        const line = lineIds[i] ? old.find((l) => l.id === lineIds[i]) : undefined;
        if (!it || (lineIds[i] && line?.orderItemId !== itemId)) throw new UserError("Состав заказа только что изменился. Обновите страницу.");
        const name = names.get(itemId) ?? "товар";
        const q = fnum(qtys[i]) ?? 0;
        const p = fnum(prices[i]);
        if (Number.isNaN(q) || q < 0) throw new UserError(`«${name}»: количество должно быть положительным числом`);
        if (p !== null && (Number.isNaN(p) || p < 0)) throw new UserError(`«${name}»: неверная цена`);
        const was = line ? Number(line.qty) : 0;
        if (q > 0) left++;
        if (q !== was) {
          delta.set(itemId, (delta.get(itemId) ?? 0) + q - was);
          changes[`${name} — количество`] = [fmtQty(was), fmtQty(q)];
        }
        if (!line) {
          if (q > 0) added.push({ itemId, productId: it.productId, qty: q, price: p ?? it.price });
          return;
        }
        if (q === 0) return void removed.push(line.id);
        // цена не указана → остаётся «не указана», ноль не подставляем
        const wasPrice = line.price === null ? null : Number(line.price);
        if (p !== wasPrice) changes[`${name} — цена`] = [wasPrice === null ? null : fmtPrice(wasPrice), p === null ? null : fmtPrice(p)];
        if (q !== was || p !== wasPrice) updated.push({ id: line.id, qty: q, price: p });
      });
      if (!left) throw new UserError("В поставке не осталось товаров. Чтобы удалить её целиком, нажмите ✕ в блоке «Поставки»");
      if (!Object.keys(changes).length) return { ok: "Изменений нет" };

      // превышение проверяем только там, где количество выросло
      const over = checkOverDelivery(progress.map((x) => ({ ...x, name: names.get(x.id) })), new Map([...delta].filter(([, n]) => n > 0)));
      if (over.length) {
        const text = over.map((x) => `«${x.name}»: заказано ${fmtQty(x.ordered)}, будет ${fmtQty(x.total)}`).join("; ");
        if (!can(u, PERMS.overDeliveryApprove)) throw new UserError(`Превышение заказанного количества: ${text}. Разрешить его может руководитель`);
        if (!fd.get("confirm")) return { needConfirm: `Превышение заказанного количества: ${text}. Подтвердить как руководитель?` };
        await tx.update(schema.purchaseOrderItems).set({ overDeliveryApproved: true }).where(inArray(schema.purchaseOrderItems.id, over.map((x) => x.itemId)));
      }

      await tx.update(schema.deliveries).set({ date, waybillNumber, comment, dateAssumed: date === d.date ? d.dateAssumed : false }).where(eq(schema.deliveries.id, id));
      if (removed.length) await tx.delete(schema.deliveryItems).where(inArray(schema.deliveryItems.id, removed));
      for (const l of updated) await tx.update(schema.deliveryItems).set({ qty: String(l.qty), price: l.price === null ? null : String(l.price) }).where(eq(schema.deliveryItems.id, l.id));
      for (const l of added) await tx.insert(schema.deliveryItems).values({ deliveryId: id, orderItemId: l.itemId, productId: l.productId, qty: String(l.qty), price: l.price === null ? null : String(l.price) });
      const [was, now] = await recalcOrderStatus(tx, d.orderId);
      if (was !== now) changes["Статус заказа"] = [ORDER_STATUS_LABEL[was], ORDER_STATUS_LABEL[now]];
      const ip = await clientIp();
      await logActivity(tx, { userId: u.id, action: "update", entityType: "delivery", entityId: id, summary: `Исправлена поставка от ${fmtDate(d.date)} · заказ ${orderNo(o.number)}`, changes, ip });
      await logActivity(tx, { userId: u.id, action: "update", entityType: "order", entityId: d.orderId, summary: `Исправлена поставка от ${fmtDate(d.date)}`, changes, ip });
      goto = `/orders/${d.orderId}`;
    });
    if (goto) revalidatePath(goto);
    return res;
  });
  if (goto) redirect(goto);
  return r;
}
