import "server-only";
import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { logActivity } from "@/lib/audit";
import { fmtMoney, fmtQty, orderNo } from "@/lib/format";
import { UserError } from "@/lib/forms";
import { effectivePerms, PERMS } from "@/lib/permissions";
import { planTransfer, quoted, type Keep, type TransferMove } from "@/lib/transfer";
import { itemProgress, recalcOrderStatus } from "./orders";

/** Что выбрал сотрудник в форме переноса (хранится в запросе — order_transfers.params) */
export interface TransferParams {
  scope: "all" | "part";
  qtys: Record<string, number>;
  deliveries: Keep | null;
  payments: Keep | "pick" | null;
  payIds: string[];
  invoiceNumber: string | null;
  invoiceDate: string | null;
}

type Q = Tx | typeof db;

export async function transferContext(tx: Q, orderId: string) {
  const [order] = await tx.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, orderId));
  if (!order || order.deletedAt) throw new UserError("Заказ не найден или удалён");
  const progress = await itemProgress(tx, [orderId]);
  const names = new Map(
    (await tx.select({ id: schema.purchaseOrderItems.id, name: schema.products.name, unit: schema.products.unit, sort: schema.purchaseOrderItems.sortOrder }).from(schema.purchaseOrderItems).innerJoin(schema.products, eq(schema.products.id, schema.purchaseOrderItems.productId)).where(eq(schema.purchaseOrderItems.orderId, orderId))).map((r) => [r.id, r]),
  );
  const items = progress
    .map((p) => ({ id: p.id, name: names.get(p.id)?.name ?? "товар", unit: names.get(p.id)?.unit || "шт", sort: names.get(p.id)?.sort ?? 0, qty: p.qty, delivered: p.delivered, isClosed: p.isClosed, price: p.price }))
    .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, "ru"));
  const payments = (await tx.execute(sql`SELECT id, amount::float AS amount, date::text AS date, doc_number, method FROM payments WHERE order_id = ${orderId} AND deleted_at IS NULL ORDER BY date NULLS LAST, created_at`)).rows as { id: string; amount: number; date: string | null; doc_number: string | null; method: string }[];
  const deliveries = (await tx.execute(sql`SELECT count(DISTINCT d.id)::int AS n, COALESCE(SUM(di.qty * COALESCE(di.price, poi.price)), 0)::float AS amount
    FROM deliveries d LEFT JOIN delivery_items di ON di.delivery_id = d.id LEFT JOIN purchase_order_items poi ON poi.id = di.order_item_id WHERE d.order_id = ${orderId} AND d.deleted_at IS NULL`)).rows[0] as { n: number; amount: number };
  return { order, items, payments, deliveries };
}

/** Отпечаток сводки: подтверждение действует только для того, что человек видел на экране */
export const seenKey = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);

export const legalName = (l: { name: string; shortName: string | null }) => l.shortName || l.name;

/** Проверяет выбор на текущих данных и описывает словами, что произойдёт. Ничего не меняет */
export async function resolveTransfer(tx: Q, orderId: string, toLegalId: string, p: TransferParams) {
  const ctx = await transferContext(tx, orderId);
  const { order, items, payments, deliveries } = ctx;
  if (order.status === "CANCELLED") throw new UserError("Заказ отменён — переносить его нельзя");
  if (!order.legalEntityId) throw new UserError("У заказа не указано наше юрлицо — просто укажите его через «Редактировать»");
  if (order.legalEntityId === toLegalId) throw new UserError("Заказ уже оформлен на это юрлицо");
  const legals = await tx.select().from(schema.legalEntities).where(inArray(schema.legalEntities.id, [order.legalEntityId, toLegalId]));
  const from = legals.find((l) => l.id === order.legalEntityId)!;
  const to = legals.find((l) => l.id === toLegalId);
  if (!to) throw new UserError("Выберите юрлицо, на которое переносим");
  const plan = planTransfer(items, p);
  if ("error" in plan) throw new UserError(plan.error);
  if (payments.length && !p.payments) throw new UserError("По заказу уже есть оплаты — выберите, что с ними делать");
  const movedPays = p.payments === "move" ? payments : p.payments === "pick" ? payments.filter((x) => p.payIds.includes(x.id)) : [];
  if (p.payments === "pick" && !movedPays.length) throw new UserError("Отметьте оплаты, которые нужно перенести, или выберите «Оставить оплаты»");

  const A = quoted(legalName(from));
  const B = quoted(legalName(to));
  const byId = new Map(items.map((i) => [i.id, i]));
  const list = plan.moves.map((m) => `${byId.get(m.itemId)!.name} — ${fmtQty(m.qty)} ${byId.get(m.itemId)!.unit}.`).join("; ");
  const sum = (xs: { amount: number }[]) => xs.reduce((s, x) => s + x.amount, 0);
  const stayPays = payments.filter((x) => !movedPays.includes(x));
  const lines: string[] = [];
  if (plan.mode === "relabel") {
    lines.push(`Заказ ${orderNo(order.number)} целиком перейдёт с ${A} на ${B}.`);
    if (deliveries.n) lines.push(`Поставки (${deliveries.n}, на ${fmtMoney(deliveries.amount)}) перейдут вместе с заказом на ${B}.`);
  } else {
    lines.push(`На ${B} будет создан новый заказ: ${list}`);
    lines.push(`Остальное останется в заказе ${orderNo(order.number)} на ${A}.`);
    const withDeliv = plan.moves.some((m) => m.kind === "full" && byId.get(m.itemId)!.delivered > 0);
    if (deliveries.n) lines.push(withDeliv ? `Поставки по позициям, которые уходят целиком, перейдут в новый заказ; остальные останутся на ${A}.` : `Принятые поставки (${deliveries.n}, на ${fmtMoney(deliveries.amount)}) останутся на ${A}.`);
  }
  if (movedPays.length) lines.push(`Оплаты перейдут на ${B}: ${fmtMoney(sum(movedPays))} (${movedPays.length}).`);
  if (stayPays.length) lines.push(`Оплаты останутся на ${A}: ${fmtMoney(sum(stayPays))} (${stayPays.length}).`);
  return { ...ctx, from, to, plan, movedPays, stayPays, list, lines };
}

/** Выполнить перенос. Возвращает id нового заказа, если он создан */
export async function executeTransfer(tx: Tx, orderId: string, toLegalId: string, p: TransferParams, reason: string, actorId: string): Promise<{ newOrderId: string | null; lines: string[]; buyerId: string | null; number: number }> {
  // заказ блокируется до конца переноса: параллельная поставка или оплата не вклинится между расчётом и записью
  await tx.execute(sql`SELECT id FROM purchase_orders WHERE id = ${orderId} FOR UPDATE`);
  const r = await resolveTransfer(tx, orderId, toLegalId, p);
  const { order, from, to, plan, movedPays } = r;
  const why = { Причина: [null, reason] as [unknown, unknown] };
  const legalChange = { "Наше юрлицо": [legalName(from), legalName(to)] as [unknown, unknown] };
  // договор заключён с одним нашим юрлицом: на другое он не переходит
  const [contract] = order.contractId ? await tx.select({ legal: schema.supplierContracts.legalEntityId }).from(schema.supplierContracts).where(eq(schema.supplierContracts.id, order.contractId)) : [];
  const contractId = contract && (!contract.legal || contract.legal === to.id) ? order.contractId : null;
  const invoice = p.invoiceNumber || p.invoiceDate ? { invoiceNumber: p.invoiceNumber, invoiceDate: p.invoiceDate } : {};

  if (plan.mode === "relabel") {
    // оплаты, которые остаются, закрепляем за старым юрлицом явно: пустое поле означало бы «как у заказа»
    await tx.execute(sql`UPDATE payments SET legal_entity_id = ${from.id} WHERE order_id = ${orderId} AND legal_entity_id IS NULL`);
    if (movedPays.length) await tx.update(schema.payments).set({ legalEntityId: to.id }).where(inArray(schema.payments.id, movedPays.map((x) => x.id)));
    await tx.update(schema.purchaseOrders).set({ legalEntityId: to.id, contractId, ...invoice, updatedAt: new Date() }).where(eq(schema.purchaseOrders.id, orderId));
    await logActivity(tx, { userId: actorId, action: "update", entityType: "order", entityId: orderId, summary: `Заказ перенесён на другое юрлицо: ${legalName(from)} → ${legalName(to)}`, changes: { ...legalChange, ...why, "Что сделано": [null, r.lines.join(" ")] } });
    return { newOrderId: null, lines: r.lines, buyerId: order.buyerId, number: order.number };
  }

  const [no] = await tx
    .insert(schema.purchaseOrders)
    .values({
      orderDate: order.orderDate,
      buyerId: order.buyerId,
      createdById: actorId,
      supplierId: order.supplierId,
      legalEntityId: to.id,
      contractId,
      directionId: order.directionId,
      invoiceNumber: p.invoiceNumber,
      invoiceDate: p.invoiceDate,
      plannedDeliveryDate: order.plannedDeliveryDate,
      paymentMethod: order.paymentMethod,
      status: order.status === "PARTIAL" || order.status === "DELIVERED" ? "AWAITING" : order.status,
      comment: `Перенос с ${quoted(legalName(from))} из заказа ${orderNo(order.number)}: ${reason}`,
      source: "manual",
    })
    .returning();

  const full = plan.moves.filter((m) => m.kind === "full").map((m) => m.itemId);
  await moveFullItems(tx, orderId, no.id, full);
  await splitPartItems(tx, no.id, plan.moves.filter((m) => m.kind === "part"));
  if (movedPays.length) await tx.update(schema.payments).set({ orderId: no.id, legalEntityId: to.id }).where(inArray(schema.payments.id, movedPays.map((x) => x.id)));
  // старый заказ стал меньше — «наличными (план)» не может быть больше его суммы
  await tx.execute(sql`UPDATE purchase_orders o SET updated_at = now(), cash_planned = LEAST(o.cash_planned, (SELECT COALESCE(SUM(qty * COALESCE(price, 0)), 0) FROM purchase_order_items WHERE order_id = o.id)) WHERE o.id = ${orderId}`);
  // закупку по задаче подтверждают оба заказа
  await tx.execute(sql`INSERT INTO task_orders (task_id, order_id, linked_by_id) SELECT task_id, ${no.id}, ${actorId} FROM task_orders WHERE order_id = ${orderId} ON CONFLICT DO NOTHING`);
  await recalcOrderStatus(tx, orderId);
  await recalcOrderStatus(tx, no.id);

  await logActivity(tx, { userId: actorId, action: "update", entityType: "order", entityId: orderId, summary: `Часть заказа перенесена на ${quoted(legalName(to))} → заказ ${orderNo(no.number)}: ${r.list}`, changes: { ...why, "Что сделано": [null, r.lines.join(" ")] } });
  await logActivity(tx, { userId: actorId, action: "create", entityType: "order", entityId: no.id, summary: `Создан переносом из заказа ${orderNo(order.number)} (${quoted(legalName(from))}): ${r.list}`, changes: { ...legalChange, ...why } });
  return { newOrderId: no.id, lines: r.lines, buyerId: order.buyerId, number: order.number };
}

/** Позиции уходят целиком: переезжают сами строки, их поставки — в новый заказ (смешанная поставка делится на две с той же накладной) */
async function moveFullItems(tx: Tx, fromOrder: string, toOrder: string, itemIds: string[]) {
  if (!itemIds.length) return;
  const lines = (await tx.execute(sql`SELECT di.id, di.delivery_id, di.order_item_id, d.deleted_at IS NOT NULL AS deleted FROM delivery_items di JOIN deliveries d ON d.id = di.delivery_id WHERE d.order_id = ${fromOrder}`)).rows as { id: string; delivery_id: string; order_item_id: string; deleted: boolean }[];
  const moving = new Set(itemIds);
  for (const deliveryId of new Set(lines.filter((l) => moving.has(l.order_item_id)).map((l) => l.delivery_id))) {
    const own = lines.filter((l) => l.delivery_id === deliveryId);
    const go = own.filter((l) => moving.has(l.order_item_id));
    if (go.length === own.length) {
      await tx.update(schema.deliveries).set({ orderId: toOrder }).where(eq(schema.deliveries.id, deliveryId));
      continue;
    }
    // удалённые поставки делим так же: при восстановлении каждая часть вернётся в свой заказ
    const [d] = await tx.select().from(schema.deliveries).where(eq(schema.deliveries.id, deliveryId));
    const [copy] = await tx.insert(schema.deliveries).values({ ...d, id: undefined, orderId: toOrder, importBatchId: null }).returning();
    await tx.update(schema.deliveryItems).set({ deliveryId: copy.id }).where(inArray(schema.deliveryItems.id, go.map((l) => l.id)));
  }
  await tx.update(schema.purchaseOrderItems).set({ orderId: toOrder }).where(and(inArray(schema.purchaseOrderItems.id, itemIds), eq(schema.purchaseOrderItems.orderId, fromOrder)));
}

/** Уходит только часть количества: в новом заказе — копия строки, в старом количество уменьшается */
async function splitPartItems(tx: Tx, toOrder: string, moves: TransferMove[]) {
  for (const m of moves) {
    const [src] = await tx.select().from(schema.purchaseOrderItems).where(eq(schema.purchaseOrderItems.id, m.itemId));
    await tx.insert(schema.purchaseOrderItems).values({ orderId: toOrder, productId: src.productId, directionId: src.directionId, qty: String(m.qty), price: src.price, plannedDeliveryDate: src.plannedDeliveryDate, note: src.note, sortOrder: src.sortOrder });
    await tx.execute(sql`UPDATE purchase_order_items SET qty = qty - ${String(m.qty)}::numeric WHERE id = ${m.itemId}`);
  }
}

/** Активные сотрудники, которые могут подтверждать переносы */
export async function transferApprovers(tx: Q): Promise<string[]> {
  const rows = (await tx.execute(sql`SELECT u.id, r.permissions, u.extra_permissions, u.revoked_permissions FROM users u JOIN roles r ON r.id = u.role_id WHERE u.is_active AND u.deleted_at IS NULL`)).rows as { id: string; permissions: string[]; extra_permissions: string[]; revoked_permissions: string[] }[];
  return rows.filter((x) => effectivePerms(x.permissions, x.extra_permissions, x.revoked_permissions).has(PERMS.ordersTransfer)).map((x) => x.id);
}
